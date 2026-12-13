import express from 'express';
import { requireAuth } from '../auth.js';
import { badRequest, forbidden, notFound, cleanText, assertCents, assertInt } from '../util.js';
import { audit } from '../audit.js';
import { getOpenSession } from '../services/orders.js';

export const serializeProduct = (p) => ({
  id: p.id,
  categoryId: p.category_id,
  categoryName: p.category_name,
  name: p.name,
  priceCents: p.price_cents,
  active: p.active,
  sortOrder: p.sort_order,
});

const PRODUCT_SELECT = `
  SELECT p.*, c.name AS category_name, c.sort_order AS category_sort
    FROM products p JOIN categories c ON c.id = p.category_id`;

export async function loadCatalog(q) {
  const categories = (await q.query('SELECT * FROM categories ORDER BY sort_order, name')).rows;
  const products = (await q.query(`${PRODUCT_SELECT} ORDER BY c.sort_order, c.name, p.sort_order, p.name`)).rows;
  const methods = (await q.query('SELECT * FROM payment_methods ORDER BY sort_order, name')).rows;
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sort_order })),
    products: products.map(serializeProduct),
    paymentMethods: methods.map((m) => ({ id: m.id, name: m.name, kind: m.kind, active: m.active })),
  };
}

async function findOrCreateCategory(q, { categoryId, categoryName }) {
  if (categoryId != null) {
    const c = (await q.query('SELECT * FROM categories WHERE id = $1', [Number(categoryId)])).rows[0];
    if (!c) throw badRequest('Categoría inválida');
    return c;
  }
  const name = cleanText(categoryName, 'La categoría', { required: true, max: 40 });
  const existing = (await q.query('SELECT * FROM categories WHERE lower(name) = lower($1)', [name])).rows[0];
  if (existing) return existing;
  const max = (await q.query('SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM categories')).rows[0].m;
  return (await q.query('INSERT INTO categories (name, sort_order) VALUES ($1, $2) RETURNING *', [name, max + 10])).rows[0];
}

/**
 * Carta: todos la consultan; solo GERENCIA agrega platos (sin límite), cambia precios y medios de pago.
 * El CAJERO solo marca un producto como agotado o disponible.
 */
export function catalogRoutes(ctx) {
  const r = express.Router();
  const { db } = ctx;
  const gerencia = requireAuth(['GERENCIA']);
  const gerenciaOrCajero = requireAuth(['GERENCIA', 'CAJERO']);

  r.get('/catalog', requireAuth(), async (_req, res) => {
    res.json(await loadCatalog(db));
  });

  r.post('/categories', gerencia, async (req, res) => {
    const now = ctx.now();
    const cat = await db.tx(async (q) => {
      const c = await findOrCreateCategory(q, { categoryName: req.body?.name });
      await audit(q, { userId: req.user.id, action: 'CATEGORY_CREATE', entity: 'category', entityId: c.id, details: { name: c.name }, ip: req.ip, at: now });
      return c;
    });
    ctx.bus.emit('catalog');
    res.status(201).json({ category: { id: cat.id, name: cat.name, sortOrder: cat.sort_order } });
  });

  r.post('/products', gerencia, async (req, res) => {
    const name = cleanText(req.body?.name, 'El nombre del plato', { required: true, max: 60 });
    const price = req.body?.priceCents == null ? null : assertCents(req.body.priceCents, 'El precio');
    const now = ctx.now();
    const product = await db.tx(async (q) => {
      const cat = await findOrCreateCategory(q, req.body ?? {});
      const max = (await q.query('SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM products WHERE category_id = $1', [cat.id])).rows[0].m;
      const p = (await q.query(
        `INSERT INTO products (category_id, name, price_cents, sort_order, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING *`,
        [cat.id, name, price, max + 10, req.user.id, now],
      )).rows[0];
      const session = await getOpenSession(q, { lock: 'write' });
      if (price != null) {
        await q.query(
          `INSERT INTO price_changes (product_id, product_name, old_price_cents, new_price_cents, context, caja_session_id, user_id, created_at)
           VALUES ($1, $2, NULL, $3, 'CREACION', $4, $5, $6)`,
          [p.id, name, price, session?.id ?? null, req.user.id, now],
        );
      }
      await audit(q, { userId: req.user.id, action: 'PRODUCT_CREATE', entity: 'product', entityId: p.id, details: { name, category: cat.name, priceCents: price }, ip: req.ip, at: now });
      return { ...p, category_name: cat.name };
    });
    ctx.bus.emit('catalog');
    res.status(201).json({ product: serializeProduct(product) });
  });

  r.patch('/products/:id', gerenciaOrCajero, async (req, res) => {
    const id = assertInt(Number(req.params.id), 'id', 1, 2 ** 31 - 1);
    const body = req.body ?? {};
    if (req.user.role === 'CAJERO' && Object.keys(body).some((k) => k !== 'active')) {
      throw forbidden('Solo gerencia cambia precios y datos de la carta. El cajero puede marcar un producto como agotado o disponible.');
    }
    const now = ctx.now();
    const product = await db.tx(async (q) => {
      const p = (await q.query('SELECT * FROM products WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!p) throw notFound('Producto no encontrado');
      const next = {
        name: body.name !== undefined ? cleanText(body.name, 'El nombre del plato', { required: true, max: 60 }) : p.name,
        active: body.active !== undefined ? Boolean(body.active) : p.active,
        price: body.priceCents !== undefined ? (body.priceCents == null ? null : assertCents(body.priceCents, 'El precio')) : p.price_cents,
        categoryId: p.category_id,
      };
      if (body.categoryId !== undefined || body.categoryName !== undefined) {
        next.categoryId = (await findOrCreateCategory(q, body)).id;
      }
      const session = await getOpenSession(q, { lock: 'write' });
      if (next.active && next.price == null && session) {
        throw badRequest('Este producto no tiene precio: gerencia debe registrarlo antes de ponerlo disponible.');
      }
      const updated = (await q.query(
        `UPDATE products SET name = $2, active = $3, price_cents = $4, category_id = $5, updated_at = $6
          WHERE id = $1 RETURNING *`,
        [id, next.name, next.active, next.price, next.categoryId, now],
      )).rows[0];
      if (next.price !== p.price_cents) {
        await q.query(
          `INSERT INTO price_changes (product_id, product_name, old_price_cents, new_price_cents, context, caja_session_id, user_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, next.name, p.price_cents, next.price, session ? 'JORNADA' : 'FUERA_DE_JORNADA', session?.id ?? null, req.user.id, now],
        );
      }
      await audit(q, {
        userId: req.user.id, action: 'PRODUCT_UPDATE', entity: 'product', entityId: id,
        details: { before: { name: p.name, active: p.active, priceCents: p.price_cents }, after: next }, ip: req.ip, at: now,
      });
      const cat = (await q.query('SELECT name FROM categories WHERE id = $1', [updated.category_id])).rows[0];
      return { ...updated, category_name: cat.name };
    });
    ctx.bus.emit('catalog');
    res.json({ product: serializeProduct(product) });
  });

  r.get('/products/:id/price-history', gerencia, async (req, res) => {
    const id = assertInt(Number(req.params.id), 'id', 1, 2 ** 31 - 1);
    const { rows } = await db.query(
      `SELECT pc.*, u.full_name AS user_name FROM price_changes pc JOIN users u ON u.id = pc.user_id
        WHERE pc.product_id = $1 ORDER BY pc.id DESC LIMIT 200`,
      [id],
    );
    res.json({
      changes: rows.map((c) => ({
        id: c.id, productName: c.product_name, oldPriceCents: c.old_price_cents, newPriceCents: c.new_price_cents,
        context: c.context, userName: c.user_name, createdAt: c.created_at,
      })),
    });
  });

  r.get('/price-changes', gerencia, async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const { rows } = await db.query(
      `SELECT pc.*, u.full_name AS user_name FROM price_changes pc JOIN users u ON u.id = pc.user_id
        ORDER BY pc.id DESC LIMIT $1`,
      [limit],
    );
    res.json({
      changes: rows.map((c) => ({
        id: c.id, productId: c.product_id, productName: c.product_name, oldPriceCents: c.old_price_cents,
        newPriceCents: c.new_price_cents, context: c.context, userName: c.user_name, createdAt: c.created_at,
      })),
    });
  });

  r.post('/payment-methods', gerencia, async (req, res) => {
    const name = cleanText(req.body?.name, 'El nombre del medio de pago', { required: true, max: 30 });
    const now = ctx.now();
    const m = await db.tx(async (q) => {
      const max = (await q.query('SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM payment_methods')).rows[0].m;
      const row = (await q.query(
        "INSERT INTO payment_methods (name, kind, sort_order) VALUES ($1, 'OTRO', $2) RETURNING *",
        [name, max + 10],
      )).rows[0];
      await audit(q, { userId: req.user.id, action: 'PAYMENT_METHOD_CREATE', entity: 'payment_method', entityId: row.id, details: { name }, ip: req.ip, at: now });
      return row;
    });
    ctx.bus.emit('catalog');
    res.status(201).json({ method: { id: m.id, name: m.name, kind: m.kind, active: m.active } });
  });

  r.patch('/payment-methods/:id', gerencia, async (req, res) => {
    const id = assertInt(Number(req.params.id), 'id', 1, 2 ** 31 - 1);
    if (typeof req.body?.active !== 'boolean') throw badRequest('Indique si el medio queda activo');
    const now = ctx.now();
    const m = await db.tx(async (q) => {
      const row = (await q.query('SELECT * FROM payment_methods WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!row) throw notFound('Medio de pago no encontrado');
      if (row.kind === 'EFECTIVO' && !req.body.active) throw badRequest('El efectivo no se puede desactivar');
      const u = (await q.query('UPDATE payment_methods SET active = $2 WHERE id = $1 RETURNING *', [id, req.body.active])).rows[0];
      await audit(q, { userId: req.user.id, action: 'PAYMENT_METHOD_UPDATE', entity: 'payment_method', entityId: id, details: { active: req.body.active }, ip: req.ip, at: now });
      return u;
    });
    ctx.bus.emit('catalog');
    res.json({ method: { id: m.id, name: m.name, kind: m.kind, active: m.active } });
  });

  return r;
}
