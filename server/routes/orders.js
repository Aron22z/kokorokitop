import express from 'express';
import { MESAS } from '../config.js';
import { hasRole, requireAuth } from '../auth.js';
import { badRequest, conflict, forbidden, cleanText, assertInt, constraintOf } from '../util.js';
import { audit } from '../audit.js';
import {
  requireOpenSession, getOpenSession, lockOrder, logChange, recomputeTotal, loadOrders, loadOrder,
} from '../services/orders.js';

const NEXT_PREP = {
  RECIBIDO: ['EN_PREPARACION'],
  EN_PREPARACION: ['LISTO', 'RECIBIDO'],
  LISTO: ['EN_PREPARACION'],
};

function parseItems(raw) {
  if (!Array.isArray(raw)) throw badRequest('Lista de productos inválida');
  if (raw.length > 100) throw badRequest('Demasiados productos en un pedido');
  return raw.map((it) => ({
    id: it?.id == null ? null : assertInt(Number(it.id), 'Producto', 1, 2 ** 31 - 1),
    productId: assertInt(Number(it?.productId), 'Producto', 1, 2 ** 31 - 1),
    quantity: assertInt(Number(it?.quantity), 'Cantidad', 1, 999),
    notes: cleanText(it?.notes ?? '', 'La observación del producto', { max: 120 }),
  }));
}

const idOf = (req) => assertInt(Number(req.params.id), 'id', 1, 2 ** 31 - 1);

// Lo ya servido al cliente solo lo puede quitar o anular el cajero.
const DELIVERED_MSG = 'El pedido ya fue entregado: solo el cajero puede anular o quitar lo ya servido';
const wasDelivered = (o, item) => o.delivered_at != null && (!item || (item.sent_at != null && item.sent_at <= o.delivered_at));

function assertEditable(o) {
  if (o.origen !== 'NORMAL') throw conflict('Las ventas de contingencia no se modifican', 'ORDER_CLOSED');
  if (!o.is_open || o.pay_status === 'PAGADO' || o.prep_status === 'ANULADO') {
    throw conflict('El pedido ya está cerrado o cobrado; no se puede modificar', 'ORDER_CLOSED');
  }
}

export function orderRoutes(ctx) {
  const r = express.Router();
  const { db } = ctx;
  const anyStaff = requireAuth();
  const mozo = requireAuth(['MOZO']);
  const mozoOrCajero = requireAuth(['MOZO', 'CAJERO']);
  const kitchenRoles = requireAuth(['HORNERO', 'CAJERO']);

  const cajero = requireAuth(['CAJERO']);

  // Cobros e historial completo solo para el cajero.
  const respond = async (req, res, id, status = 200) => {
    const full = hasRole(req.user, 'CAJERO');
    res.status(status).json({ order: await loadOrder(db, id, { changes: full, payments: full }) });
  };
  const changed = () => ctx.bus.emit('orders');

  // ---------- Consultas ----------
  r.get('/orders/open', anyStaff, async (_req, res) => {
    const orders = await loadOrders(db, "o.is_open AND o.origen = 'NORMAL'", [], { orderBy: 'o.created_at' });
    res.json({ orders });
  });

  // Pedidos de la jornada: abiertos de cualquier día + todos los de la caja abierta
  // + los de días anteriores cobrados en esta caja.
  r.get('/orders', cajero, async (_req, res) => {
    const s = await getOpenSession(db);
    const orders = await loadOrders(
      db,
      `(o.is_open AND o.origen = 'NORMAL')
       OR (o.caja_session_id = $1 AND NOT (o.prep_status = 'ANULADO' AND o.confirmed_at IS NULL))
       OR EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.caja_session_id = $1)`,
      [s?.id ?? -1],
      { orderBy: 'o.created_at DESC', payments: true },
    );
    res.json({ orders });
  });

  r.get('/orders/:id', anyStaff, async (req, res) => {
    await respond(req, res, idOf(req));
  });

  r.get('/kitchen', anyStaff, async (req, res) => {
    const s = await getOpenSession(db);
    const withDelivered = req.query.delivered === '1';
    const orders = await loadOrders(
      db,
      `o.origen = 'NORMAL' AND o.confirmed_at IS NOT NULL AND (
         o.prep_status IN ('RECIBIDO','EN_PREPARACION','LISTO')
         OR (o.prep_status = 'ANULADO' AND o.has_updates)
         OR ($1 AND o.prep_status = 'ENTREGADO' AND o.caja_session_id = $2)
       )`,
      [withDelivered, s?.id ?? -1],
      { kitchen: true, orderBy: 'o.confirmed_at' },
    );
    res.json({ orders, serverTime: ctx.now() });
  });

  // ---------- Crear pedido (borrador) ----------
  r.post('/orders', mozo, async (req, res) => {
    const tipo = req.body?.tipo;
    if (!['MESA', 'LLEVAR'].includes(tipo)) throw badRequest('Tipo de pedido inválido');
    const mesa = tipo === 'MESA' ? assertInt(Number(req.body?.mesa), 'La mesa', 1, MESAS) : null;
    const now = ctx.now();
    let id;
    try {
      id = await db.tx(async (q) => {
        const s = await requireOpenSession(q);
        if (mesa) {
          const ex = (await q.query('SELECT id FROM orders WHERE mesa = $1 AND is_open', [mesa])).rows[0];
          if (ex) throw conflict(`La mesa ${mesa} ya tiene un pedido abierto`, 'MESA_OCUPADA', { orderId: ex.id });
        }
        const o = (await q.query(
          `INSERT INTO orders (caja_session_id, tipo, mesa, prep_status, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, 'BORRADOR', $4, $5, $5) RETURNING id`,
          [s.id, tipo, mesa, req.user.id, now],
        )).rows[0];
        await logChange(q, { orderId: o.id, type: 'CREADO', detail: 'Borrador creado', userId: req.user.id, at: now });
        return o.id;
      });
    } catch (err) {
      if (err?.code === '23505' && constraintOf(err) === 'orders_mesa_open_uq') {
        const ex = (await db.query('SELECT id FROM orders WHERE mesa = $1 AND is_open', [mesa])).rows[0];
        throw conflict(`La mesa ${mesa} ya tiene un pedido abierto`, 'MESA_OCUPADA', { orderId: ex?.id });
      }
      throw err;
    }
    changed();
    await respond(req, res, id, 201);
  });

  // ---------- Guardar borrador / confirmar y enviar / modificar pedido enviado ----------
  r.post('/orders/:id/save', mozo, async (req, res) => {
    const id = idOf(req);
    const body = req.body ?? {};
    const items = parseItems(body.items ?? []);
    const now = ctx.now();
    const uid = req.user.id;

    await db.tx(async (q) => {
      const s = await requireOpenSession(q);
      const o = await lockOrder(q, id);
      assertEditable(o);
      if (body.version !== o.version) {
        throw conflict('Otro usuario modificó este pedido. Revise los cambios e intente de nuevo.', 'VERSION_CONFLICT');
      }
      const notes = cleanText(body.notes ?? o.notes, 'Las observaciones', { max: 300 });
      const isDraft = o.prep_status === 'BORRADOR';
      const current = (await q.query("SELECT * FROM order_items WHERE order_id = $1 AND status = 'ACTIVO'", [id])).rows;
      const byId = new Map(current.map((i) => [i.id, i]));

      const productIds = [...new Set([...items.map((i) => i.productId), ...current.map((i) => i.product_id)])];
      const products = new Map((await q.query(
        `SELECT p.*, c.name AS category_name FROM products p JOIN categories c ON c.id = p.category_id
          WHERE p.id = ANY($1::int[])`,
        [`{${productIds.join(',')}}`],
      )).rows.map((p) => [p.id, p]));
      const sellable = (pid) => {
        const p = products.get(pid);
        if (!p || !p.active || p.price_cents == null) {
          throw badRequest(`El producto ${p ? `"${p.name}" ` : ''}no está disponible hoy`);
        }
        return p;
      };
      const insertItem = async (p, quantity, itemNotes) => {
        const row = (await q.query(
          `INSERT INTO order_items (order_id, product_id, product_name, category_name, unit_price_cents, quantity, notes,
                                    is_additional, added_by, added_at, sent_at, sale_time, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $10) RETURNING id`,
          [id, p.id, p.name, p.category_name, p.price_cents, quantity, itemNotes, !isDraft, uid, now, isDraft ? null : now],
        )).rows[0];
        if (!isDraft) {
          await logChange(q, { orderId: id, itemId: row.id, productName: p.name, type: 'ADICIONAL', before: 0, after: quantity, detail: itemNotes || null, userId: uid, at: now });
        }
      };

      let kitchenChanged = false;
      let added = false;
      const seen = new Set();
      for (const it of items) {
        if (it.id != null) {
          const cur = byId.get(it.id);
          if (!cur) throw conflict('El pedido cambió. Recárguelo e intente de nuevo.', 'VERSION_CONFLICT');
          if (seen.has(it.id)) throw badRequest('Producto repetido en la lista');
          seen.add(it.id);
          if (isDraft) {
            if (cur.quantity !== it.quantity || cur.notes !== it.notes) {
              await q.query('UPDATE order_items SET quantity = $2, notes = $3, updated_at = $4 WHERE id = $1', [cur.id, it.quantity, it.notes, now]);
            }
          } else if (it.quantity < cur.quantity) {
            if (wasDelivered(o, cur)) throw forbidden(DELIVERED_MSG, 'DELIVERED');
            await q.query('UPDATE order_items SET quantity = $2, updated_at = $3 WHERE id = $1', [cur.id, it.quantity, now]);
            await logChange(q, { orderId: id, itemId: cur.id, productName: cur.product_name, type: 'CANTIDAD', before: cur.quantity, after: it.quantity, userId: uid, at: now });
            kitchenChanged = true;
          } else if (it.quantity > cur.quantity) {
            // Más unidades de algo ya enviado = producto adicional, al precio vigente.
            await insertItem(sellable(cur.product_id), it.quantity - cur.quantity, cur.notes);
            kitchenChanged = true;
            added = true;
          }
        } else {
          await insertItem(sellable(it.productId), it.quantity, it.notes);
          if (!isDraft) {
            kitchenChanged = true;
            added = true;
          }
        }
      }
      for (const cur of current) {
        if (seen.has(cur.id)) continue;
        if (!isDraft && wasDelivered(o, cur)) throw forbidden(DELIVERED_MSG, 'DELIVERED');
        await q.query("UPDATE order_items SET status = 'CANCELADO', cancelled_at = $2, updated_at = $2 WHERE id = $1", [cur.id, now]);
        if (!isDraft) {
          await logChange(q, { orderId: id, itemId: cur.id, productName: cur.product_name, type: 'ELIMINADO', before: cur.quantity, after: 0, userId: uid, at: now });
          kitchenChanged = true;
        }
      }
      if (!isDraft && notes !== o.notes) {
        await logChange(q, { orderId: id, type: 'OBSERVACION', detail: notes || '(sin observaciones)', userId: uid, at: now });
        kitchenChanged = true;
      }

      let prep = o.prep_status;
      let numero = o.numero;
      let llevar = o.llevar_numero;
      let confirmedAt = o.confirmed_at;
      let confirmedBy = o.confirmed_by;
      let sessionId = o.caja_session_id;
      if (isDraft && body.confirm === true) {
        const active = (await q.query("SELECT count(*)::int AS n FROM order_items WHERE order_id = $1 AND status = 'ACTIVO'", [id])).rows[0].n;
        if (!active) throw badRequest('Agregue al menos un producto antes de enviar el pedido');
        numero = (await q.query(
          'UPDATE caja_sessions SET next_order_numero = next_order_numero + 1 WHERE id = $1 RETURNING next_order_numero - 1 AS n',
          [s.id],
        )).rows[0].n;
        if (o.tipo === 'LLEVAR') {
          llevar = (await q.query(
            'UPDATE caja_sessions SET next_llevar_numero = next_llevar_numero + 1 WHERE id = $1 RETURNING next_llevar_numero - 1 AS n',
            [s.id],
          )).rows[0].n;
        }
        await q.query("UPDATE order_items SET sent_at = $2, sale_time = $2 WHERE order_id = $1 AND status = 'ACTIVO'", [id, now]);
        prep = 'RECIBIDO';
        confirmedAt = now;
        confirmedBy = uid;
        sessionId = s.id;
        await logChange(q, { orderId: id, type: 'CONFIRMADO', detail: `Pedido #${numero} enviado a cocina`, userId: uid, at: now });
      }
      if (!isDraft && added && ['LISTO', 'ENTREGADO'].includes(prep)) {
        await logChange(q, { orderId: id, type: 'ESTADO', detail: `${prep} → RECIBIDO (productos adicionales)`, userId: uid, at: now });
        prep = 'RECIBIDO';
      }
      const total = await recomputeTotal(q, id);
      await q.query(
        `UPDATE orders SET notes = $2, prep_status = $3, numero = $4, llevar_numero = $5, confirmed_at = $6, confirmed_by = $7,
                caja_session_id = $8, total_cents = $9, has_updates = has_updates OR $10, version = version + 1,
                prep_updated_at = CASE WHEN $3 <> prep_status THEN $11 ELSE prep_updated_at END, updated_at = $11
          WHERE id = $1`,
        [id, notes, prep, numero, llevar, confirmedAt, confirmedBy, sessionId, total, kitchenChanged, now],
      );
    });
    changed();
    await respond(req, res, id);
  });

  r.post('/orders/:id/discard', mozoOrCajero, async (req, res) => {
    const id = idOf(req);
    const now = ctx.now();
    await db.tx(async (q) => {
      const o = await lockOrder(q, id);
      if (o.prep_status !== 'BORRADOR' || !o.is_open) throw conflict('Solo se descartan borradores no enviados');
      await q.query(
        `UPDATE orders SET prep_status = 'ANULADO', is_open = FALSE, closed_at = $2, annul_reason = 'Borrador descartado',
                version = version + 1, updated_at = $2 WHERE id = $1`,
        [id, now],
      );
      await logChange(q, { orderId: id, type: 'DESCARTADO', detail: 'Borrador descartado', userId: req.user.id, at: now });
    });
    changed();
    await respond(req, res, id);
  });

  r.post('/orders/:id/annul', mozoOrCajero, async (req, res) => {
    const id = idOf(req);
    const reason = cleanText(req.body?.reason, 'El motivo', { required: true, min: 3, max: 200 });
    const now = ctx.now();
    await db.tx(async (q) => {
      const o = await lockOrder(q, id);
      assertEditable(o);
      if (o.prep_status === 'BORRADOR') throw conflict('Un borrador se descarta, no se anula');
      if (!hasRole(req.user, 'CAJERO') && wasDelivered(o)) throw forbidden(DELIVERED_MSG, 'DELIVERED');
      const items = (await q.query("SELECT * FROM order_items WHERE order_id = $1 AND status = 'ACTIVO'", [id])).rows;
      for (const it of items) {
        await q.query("UPDATE order_items SET status = 'CANCELADO', cancelled_at = $2, updated_at = $2 WHERE id = $1", [it.id, now]);
        await logChange(q, { orderId: id, itemId: it.id, productName: it.product_name, type: 'ELIMINADO', before: it.quantity, after: 0, userId: req.user.id, at: now });
      }
      await q.query(
        `UPDATE orders SET prep_status = 'ANULADO', is_open = FALSE, closed_at = $2, annul_reason = $3, total_cents = 0,
                has_updates = TRUE, version = version + 1, prep_updated_at = $2, updated_at = $2 WHERE id = $1`,
        [id, now, reason],
      );
      await logChange(q, { orderId: id, type: 'ANULADO', detail: reason, userId: req.user.id, at: now });
      await audit(q, { userId: req.user.id, action: 'ORDER_ANNUL', entity: 'order', entityId: id, details: { numero: o.numero, reason, totalCents: o.total_cents }, ip: req.ip, at: now });
    });
    changed();
    await respond(req, res, id);
  });

  // ---------- Cocina ----------
  r.post('/orders/:id/prep', kitchenRoles, async (req, res) => {
    const id = idOf(req);
    const status = req.body?.status;
    const now = ctx.now();
    await db.tx(async (q) => {
      const o = await lockOrder(q, id);
      if (o.origen !== 'NORMAL' || !NEXT_PREP[o.prep_status]?.includes(status)) {
        throw badRequest(`No se puede pasar de ${o.prep_status} a ${status ?? '?'}`);
      }
      await q.query(
        `UPDATE orders SET prep_status = $2, prep_updated_at = $3, prep_updated_by = $4, version = version + 1, updated_at = $3
          WHERE id = $1`,
        [id, status, now, req.user.id],
      );
      await logChange(q, { orderId: id, type: 'ESTADO', detail: `${o.prep_status} → ${status}`, userId: req.user.id, at: now });
    });
    changed();
    await respond(req, res, id);
  });

  r.post('/orders/:id/seen', kitchenRoles, async (req, res) => {
    const id = idOf(req);
    const now = ctx.now();
    await db.query('UPDATE orders SET has_updates = FALSE, kitchen_seen_at = $2 WHERE id = $1', [id, now]);
    changed();
    await respond(req, res, id);
  });

  r.post('/orders/:id/deliver', mozoOrCajero, async (req, res) => {
    const id = idOf(req);
    const now = ctx.now();
    await db.tx(async (q) => {
      const o = await lockOrder(q, id);
      if (o.prep_status !== 'LISTO') throw badRequest('Solo se entrega un pedido que cocina marcó como LISTO');
      // Si ya estaba cobrado, al entregarse queda cerrado y la mesa se libera.
      await q.query(
        `UPDATE orders SET prep_status = 'ENTREGADO', delivered_at = $2, prep_updated_at = $2, version = version + 1, updated_at = $2,
                is_open = is_open AND pay_status <> 'PAGADO',
                closed_at = CASE WHEN pay_status = 'PAGADO' THEN $2::timestamptz ELSE closed_at END
          WHERE id = $1`,
        [id, now],
      );
      await logChange(q, { orderId: id, type: 'ENTREGADO', detail: 'LISTO → ENTREGADO', userId: req.user.id, at: now });
    });
    changed();
    await respond(req, res, id);
  });

  r.post('/orders/:id/request-bill', mozo, async (req, res) => {
    const id = idOf(req);
    const now = ctx.now();
    await db.tx(async (q) => {
      const o = await lockOrder(q, id);
      assertEditable(o);
      if (o.prep_status === 'BORRADOR') throw conflict('Primero confirme y envíe el pedido');
      await q.query('UPDATE orders SET bill_requested_at = $2, version = version + 1, updated_at = $2 WHERE id = $1', [id, now]);
      await logChange(q, { orderId: id, type: 'CUENTA', detail: 'El cliente solicitó la cuenta', userId: req.user.id, at: now });
    });
    changed();
    await respond(req, res, id);
  });

  return r;
}
