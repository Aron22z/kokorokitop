import express from 'express';
import { MESAS } from '../config.js';
import { requireAuth } from '../auth.js';
import { badRequest, conflict, cleanText, assertInt, assertCents, limaToDate, limaDate } from '../util.js';
import { audit } from '../audit.js';
import {
  requireOpenSession, getOpenSession, lockOrder, logChange, loadOrder, loadOrders, validatePaymentLines,
  insertPayment, loadPaymentById, parseIdempotencyKey, serializePayment, orderLabel,
} from '../services/orders.js';

const idOf = (req) => assertInt(Number(req.params.id), 'id', 1, 2 ** 31 - 1);

export function paymentRoutes(ctx) {
  const r = express.Router();
  const { db } = ctx;
  const cajero = requireAuth(['CAJERO']);

  async function replay(key, orderId) {
    const p = (await db.query('SELECT id, order_id FROM payments WHERE idempotency_key = $1', [key])).rows[0];
    if (!p) return null;
    if (orderId != null && p.order_id !== orderId) throw conflict('Clave de operación repetida');
    return p;
  }

  // ---------- COBRAR un pedido (pagos divididos, vuelto, sin duplicados) ----------
  r.post('/orders/:id/pay', cajero, async (req, res) => {
    const id = idOf(req);
    const key = parseIdempotencyKey(req.body?.idempotencyKey);
    const previous = await replay(key, id);
    if (previous) {
      return res.json({ order: await loadOrder(db, id), payment: await loadPaymentById(db, previous.id), replayed: true });
    }
    const now = ctx.now();
    let paymentId;
    try {
      paymentId = await db.tx(async (q) => {
        const s = await requireOpenSession(q);
        const o = await lockOrder(q, id);
        if (o.pay_status === 'PAGADO') throw conflict('Este pedido ya fue cobrado', 'ALREADY_PAID');
        if (!o.is_open || o.origen !== 'NORMAL' || ['BORRADOR', 'ANULADO'].includes(o.prep_status)) {
          throw conflict('Este pedido no se puede cobrar (borrador, anulado o cerrado)');
        }
        if (o.total_cents <= 0) throw conflict('El pedido no tiene importe; anúlelo en lugar de cobrarlo');
        const lines = await validatePaymentLines(q, req.body?.lines, o.total_cents);
        const p = await insertPayment(q, {
          orderId: id, sessionId: s.id, totalCents: o.total_cents, lines, idempotencyKey: key, userId: req.user.id, at: now,
        });
        // Cobrado pero aún en cocina: sigue abierto (mozo y cocina lo ven) hasta que se entregue.
        await q.query(
          `UPDATE orders SET pay_status = 'PAGADO', paid_at = $2,
                  is_open = prep_status <> 'ENTREGADO',
                  closed_at = CASE WHEN prep_status = 'ENTREGADO' THEN $2::timestamptz ELSE NULL END,
                  version = version + 1, updated_at = $2 WHERE id = $1`,
          [id, now],
        );
        await logChange(q, {
          orderId: id, type: 'PAGADO', userId: req.user.id, at: now,
          detail: lines.map((l) => `${l.method.name} ${(l.amount / 100).toFixed(2)}`).join(' + '),
        });
        return p.id;
      });
    } catch (err) {
      // Dos clics simultáneos con la misma clave: devolver el cobro ya registrado.
      if (err?.code === '23505') {
        const p = await replay(key, id);
        if (p) return res.json({ order: await loadOrder(db, id), payment: await loadPaymentById(db, p.id), replayed: true });
        throw conflict('Este pedido ya fue cobrado', 'ALREADY_PAID');
      }
      throw err;
    }
    ctx.bus.emit('orders');
    ctx.bus.emit('caja');
    res.json({ order: await loadOrder(db, id), payment: await loadPaymentById(db, paymentId) });
  });

  // ---------- ANULAR un cobro: solo con la contraseña del cajero y un motivo ----------
  r.post('/payments/:id/annul', cajero, async (req, res) => {
    const id = idOf(req);
    const reason = cleanText(req.body?.reason, 'El motivo', { required: true, min: 5, max: 200 });
    await ctx.confirmPassword(req, req.body?.password, 'La contraseña no es correcta; no se anuló el cobro');
    const now = ctx.now();
    const orderId = await db.tx(async (q) => {
      const s = await requireOpenSession(q);
      const p = (await q.query('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!p || p.status !== 'VALIDO') throw conflict('El cobro no existe o ya fue anulado');
      if (p.caja_session_id !== s.id) throw conflict('Solo se pueden anular cobros de la caja abierta');
      const o = await lockOrder(q, p.order_id);
      if (o.origen !== 'NORMAL') throw conflict('Las ventas de contingencia no se anulan desde aquí');
      await q.query("UPDATE payments SET status = 'ANULADO', annulled_by = $2, annulled_at = $3, annul_reason = $4 WHERE id = $1", [id, req.user.id, now, reason]);
      // Vuelve a quedar pendiente (si la mesa ya tiene otro pedido abierto, la base de datos lo impide).
      await q.query(
        `UPDATE orders SET pay_status = 'PENDIENTE', paid_at = NULL, is_open = TRUE, closed_at = NULL,
                version = version + 1, updated_at = $2 WHERE id = $1`,
        [o.id, now],
      );
      await logChange(q, { orderId: o.id, type: 'COBRO_ANULADO', detail: reason, userId: req.user.id, at: now });
      await audit(q, { userId: req.user.id, action: 'PAYMENT_ANNUL', entity: 'payment', entityId: id, details: { orderId: o.id, numero: o.numero, totalCents: p.total_cents, reason }, ip: req.ip, at: now });
      return o.id;
    });
    ctx.bus.emit('orders');
    ctx.bus.emit('caja');
    res.json({ order: await loadOrder(db, orderId) });
  });

  // ---------- COBROS de la jornada ----------
  r.get('/payments', cajero, async (_req, res) => {
    const s = await getOpenSession(db);
    if (!s) return res.json({ payments: [] });
    const rows = (await db.query(
      `SELECT p.*, u.full_name AS created_by_name, ua.full_name AS annulled_by_name,
              o.numero, o.tipo, o.mesa, o.llevar_numero, o.origen, o.contingency_ref
         FROM payments p JOIN users u ON u.id = p.created_by LEFT JOIN users ua ON ua.id = p.annulled_by
         JOIN orders o ON o.id = p.order_id
        WHERE p.caja_session_id = $1 ORDER BY p.id DESC`,
      [s.id],
    )).rows;
    const lines = rows.length
      ? (await db.query('SELECT * FROM payment_lines WHERE payment_id = ANY($1::int[]) ORDER BY id', [`{${rows.map((p) => p.id).join(',')}}`])).rows
      : [];
    res.json({
      payments: rows.map((p) => ({
        ...serializePayment(p, lines.filter((l) => l.payment_id === p.id)),
        numero: p.numero,
        origen: p.origen,
        orderLabel: orderLabel(p),
      })),
    });
  });

  // ---------- VENTAS DE CONTINGENCIA (talonarios) ----------
  r.post('/contingency', cajero, async (req, res) => {
    const b = req.body ?? {};
    const key = parseIdempotencyKey(b.idempotencyKey);
    const previous = await replay(key, null);
    if (previous) {
      return res.json({ order: await loadOrder(db, previous.order_id), payment: await loadPaymentById(db, previous.id), replayed: true });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '') || !/^\d{2}:\d{2}$/.test(b.time ?? '')) {
      throw badRequest('Indique la fecha y la hora originales de la venta');
    }
    const occurred = limaToDate(b.date, b.time);
    if (Number.isNaN(occurred.getTime()) || limaDate(occurred) !== b.date) throw badRequest('Fecha u hora inválida');
    const now = ctx.now();
    if (occurred.getTime() > now.getTime() + 5 * 60_000) throw badRequest('La fecha y hora de la venta no pueden ser futuras');
    const ref = cleanText(b.ref, 'El número de talonario', { required: true, max: 40 });
    const tipo = b.tipo;
    if (!['MESA', 'LLEVAR'].includes(tipo)) throw badRequest('Indique mesa o para llevar');
    const mesa = tipo === 'MESA' ? assertInt(Number(b.mesa), 'La mesa', 1, MESAS) : null;
    const notes = cleanText(b.notes ?? '', 'Las observaciones', { max: 300 });
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 100) throw badRequest('Agregue los productos vendidos');

    const orderId = await db.tx(async (q) => {
      const s = await requireOpenSession(q);
      if (b.date !== s.jornada && occurred < new Date(s.opened_at)) {
        const other = (await q.query('SELECT status FROM caja_sessions WHERE jornada = $1', [b.date])).rows[0];
        if (other?.status === 'CERRADA') throw conflict(`La caja del ${b.date} ya fue cerrada; no se pueden agregar ventas a esa fecha`);
        throw conflict(`La venta debe corresponder a la jornada abierta (${s.jornada})`);
      }
      const products = new Map((await q.query(
        `SELECT p.*, c.name AS category_name FROM products p JOIN categories c ON c.id = p.category_id`,
      )).rows.map((p) => [p.id, p]));
      const items = b.items.map((it) => {
        const p = products.get(Number(it?.productId));
        if (!p) throw badRequest('Producto inválido');
        return {
          p,
          quantity: assertInt(Number(it.quantity), 'Cantidad', 1, 999),
          price: assertCents(it.unitPriceCents, `Precio de ${p.name}`),
        };
      });
      const total = items.reduce((sum, it) => sum + it.quantity * it.price, 0);
      const lines = await validatePaymentLines(q, b.lines, total);
      const o = (await q.query(
        `INSERT INTO orders (caja_session_id, origen, tipo, mesa, prep_status, pay_status, is_open, notes, total_cents,
                             created_by, created_at, delivered_at, paid_at, closed_at, contingency_ref, occurred_at, updated_at)
         VALUES ($1, 'CONTINGENCIA', $2, $3, 'ENTREGADO', 'PAGADO', FALSE, $4, $5, $6, $7, $8, $7, $7, $9, $8, $7)
         RETURNING id`,
        [s.id, tipo, mesa, notes, total, req.user.id, now, occurred, ref],
      )).rows[0];
      for (const it of items) {
        await q.query(
          `INSERT INTO order_items (order_id, product_id, product_name, category_name, unit_price_cents, quantity,
                                    added_by, added_at, sale_time, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $8)`,
          [o.id, it.p.id, it.p.name, it.p.category_name, it.price, it.quantity, req.user.id, now, occurred],
        );
      }
      await insertPayment(q, { orderId: o.id, sessionId: s.id, totalCents: total, lines, idempotencyKey: key, userId: req.user.id, at: now });
      await logChange(q, { orderId: o.id, type: 'CONTINGENCIA', detail: `Talonario ${ref} (${b.date} ${b.time})`, userId: req.user.id, at: now });
      await audit(q, { userId: req.user.id, action: 'CONTINGENCY_CREATE', entity: 'order', entityId: o.id, details: { ref, date: b.date, time: b.time, totalCents: total }, ip: req.ip, at: now });
      return o.id;
    });
    ctx.bus.emit('caja');
    const order = await loadOrder(db, orderId);
    res.status(201).json({ order, payment: order.payments[0] });
  });

  r.get('/contingency', cajero, async (_req, res) => {
    const s = await getOpenSession(db);
    const orders = s
      ? await loadOrders(db, "o.origen = 'CONTINGENCIA' AND o.caja_session_id = $1", [s.id], { payments: true, orderBy: 'o.occurred_at DESC' })
      : [];
    res.json({ orders });
  });

  return r;
}
