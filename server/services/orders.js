import { conflict, notFound, badRequest, assertCents, money } from '../util.js';

export const KITCHEN_CHANGE_TYPES = ['ADICIONAL', 'CANTIDAD', 'ELIMINADO', 'OBSERVACION', 'ANULADO'];

export function orderLabel(o) {
  if (o.origen === 'CONTINGENCIA') {
    const where = o.tipo === 'MESA' ? `Mesa ${o.mesa}` : 'Para llevar';
    return `Talonario ${o.contingency_ref} · ${where}`;
  }
  if (o.tipo === 'MESA') return `Mesa ${o.mesa}`;
  return o.llevar_numero ? `Para llevar #${o.llevar_numero}` : 'Para llevar (borrador)';
}

// lock: true → FOR UPDATE (abrir/cerrar caja, movimientos).
// lock: 'write' → FOR NO KEY UPDATE: toda escritura de pedidos o cobros espera a que
// termine un cierre en curso y, si la caja se cerró, ya no la ve abierta.
const LOCK_SQL = { true: ' FOR UPDATE', write: ' FOR NO KEY UPDATE' };

export async function getOpenSession(q, { lock = false } = {}) {
  const { rows } = await q.query(`SELECT * FROM caja_sessions WHERE status = 'ABIERTA'${LOCK_SQL[lock] ?? ''}`);
  return rows[0] || null;
}

/** Caja abierta, bloqueada para escritura. Llamar ANTES de bloquear pedidos (mismo orden que el cierre). */
export async function requireOpenSession(q, opts = { lock: 'write' }) {
  const s = await getOpenSession(q, opts);
  if (!s) throw conflict('La caja no está abierta. El cajero debe realizar la apertura del día.', 'CAJA_CERRADA');
  return s;
}

export async function lockOrder(q, id) {
  const o = (await q.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!o) throw notFound('Pedido no encontrado');
  return o;
}

export async function logChange(q, { orderId, itemId = null, productName = null, type, before = null, after = null, detail = null, userId, at }) {
  await q.query(
    `INSERT INTO order_changes (order_id, item_id, product_name, change_type, qty_before, qty_after, detail, user_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [orderId, itemId, productName, type, before, after, detail, userId, at],
  );
}

export async function recomputeTotal(q, orderId) {
  const { rows } = await q.query(
    `SELECT COALESCE(SUM(quantity * unit_price_cents), 0)::int AS total
       FROM order_items WHERE order_id = $1 AND status = 'ACTIVO'`,
    [orderId],
  );
  return rows[0].total;
}

const serializeItem = (i) => ({
  id: i.id,
  productId: i.product_id,
  productName: i.product_name,
  categoryName: i.category_name,
  unitPriceCents: i.unit_price_cents,
  quantity: i.quantity,
  subtotalCents: i.status === 'ACTIVO' ? i.quantity * i.unit_price_cents : 0,
  notes: i.notes,
  status: i.status,
  isAdditional: i.is_additional,
  addedAt: i.added_at,
  addedBy: i.added_by_name,
  sentAt: i.sent_at,
  cancelledAt: i.cancelled_at,
});

const serializeChange = (c) => ({
  id: c.id,
  itemId: c.item_id,
  productName: c.product_name,
  type: c.change_type,
  qtyBefore: c.qty_before,
  qtyAfter: c.qty_after,
  detail: c.detail,
  userName: c.user_name,
  createdAt: c.created_at,
});

export const serializePayment = (p, lines) => ({
  id: p.id,
  orderId: p.order_id,
  totalCents: p.total_cents,
  status: p.status,
  createdAt: p.created_at,
  createdBy: p.created_by_name ?? null,
  annulReason: p.annul_reason,
  annulledAt: p.annulled_at,
  annulledBy: p.annulled_by_name ?? null,
  cajaSessionId: p.caja_session_id,
  lines: lines.map((l) => ({
    methodId: l.method_id,
    methodName: l.method_name,
    kind: l.method_kind,
    amountCents: l.amount_cents,
    receivedCents: l.received_cents,
    changeCents: l.change_cents,
  })),
});

const ORDER_SELECT = `
  SELECT o.*, uc.full_name AS created_by_name, uf.full_name AS confirmed_by_name
    FROM orders o
    JOIN users uc ON uc.id = o.created_by
    LEFT JOIN users uf ON uf.id = o.confirmed_by`;

const intArray = (ids) => `{${ids.map((n) => Number(n)).join(',')}}`;

/**
 * Carga pedidos con sus productos. Opciones:
 * - changes: historial de modificaciones
 * - payments: cobros (con sus medios)
 * - kitchen: solo productos enviados a cocina + cambios pendientes de ver
 */
export async function loadOrders(q, where, params = [], { changes = false, payments = false, kitchen = false, orderBy = 'o.id' } = {}) {
  const rows = (await q.query(`${ORDER_SELECT} WHERE ${where} ORDER BY ${orderBy}`, params)).rows;
  if (!rows.length) return [];
  const ids = intArray(rows.map((r) => r.id));
  const items = (await q.query(
    `SELECT i.*, u.full_name AS added_by_name FROM order_items i JOIN users u ON u.id = i.added_by
      WHERE i.order_id = ANY($1::int[]) ORDER BY i.id`,
    [ids],
  )).rows;
  const changeRows = changes || kitchen
    ? (await q.query(
      `SELECT c.*, u.full_name AS user_name FROM order_changes c JOIN users u ON u.id = c.user_id
        WHERE c.order_id = ANY($1::int[]) ORDER BY c.id`,
      [ids],
    )).rows
    : [];
  let payRows = [];
  let lineRows = [];
  if (payments) {
    payRows = (await q.query(
      `SELECT p.*, u.full_name AS created_by_name, ua.full_name AS annulled_by_name
         FROM payments p JOIN users u ON u.id = p.created_by LEFT JOIN users ua ON ua.id = p.annulled_by
        WHERE p.order_id = ANY($1::int[]) ORDER BY p.id`,
      [ids],
    )).rows;
    if (payRows.length) {
      lineRows = (await q.query('SELECT * FROM payment_lines WHERE payment_id = ANY($1::int[]) ORDER BY id', [
        intArray(payRows.map((p) => p.id)),
      ])).rows;
    }
  }

  return rows.map((o) => {
    // Los productos quitados de un borrador nunca llegaron a cocina: no se muestran.
    let its = items.filter((i) => i.order_id === o.id && !(i.status === 'CANCELADO' && !i.sent_at));
    if (kitchen) its = its.filter((i) => i.sent_at);
    const out = {
      id: o.id,
      numero: o.numero,
      origen: o.origen,
      tipo: o.tipo,
      mesa: o.mesa,
      llevarNumero: o.llevar_numero,
      label: orderLabel(o),
      prepStatus: o.prep_status,
      payStatus: o.pay_status,
      isOpen: o.is_open,
      notes: o.notes,
      totalCents: o.total_cents,
      version: o.version,
      hasUpdates: o.has_updates,
      kitchenSeenAt: o.kitchen_seen_at,
      billRequestedAt: o.bill_requested_at,
      createdAt: o.created_at,
      createdBy: { id: o.created_by, name: o.created_by_name },
      confirmedAt: o.confirmed_at,
      confirmedBy: o.confirmed_by ? { id: o.confirmed_by, name: o.confirmed_by_name } : null,
      prepUpdatedAt: o.prep_updated_at,
      deliveredAt: o.delivered_at,
      paidAt: o.paid_at,
      closedAt: o.closed_at,
      annulReason: o.annul_reason,
      contingencyRef: o.contingency_ref,
      occurredAt: o.occurred_at,
      cajaSessionId: o.caja_session_id,
      items: its.map(serializeItem),
    };
    const oc = changeRows.filter((c) => c.order_id === o.id);
    if (changes) out.changes = oc.map(serializeChange);
    if (kitchen) {
      const since = o.kitchen_seen_at ? new Date(o.kitchen_seen_at) : null;
      out.pendingChanges = oc
        .filter((c) => KITCHEN_CHANGE_TYPES.includes(c.change_type) && (!since || new Date(c.created_at) > since))
        .map(serializeChange);
    }
    if (payments) {
      out.payments = payRows
        .filter((p) => p.order_id === o.id)
        .map((p) => serializePayment(p, lineRows.filter((l) => l.payment_id === p.id)));
    }
    return out;
  });
}

export async function loadOrder(q, id, opts = { changes: true, payments: true }) {
  const [o] = await loadOrders(q, 'o.id = $1', [id], opts);
  if (!o) throw notFound('Pedido no encontrado');
  return o;
}

/** Valida los medios de pago: la suma debe ser exactamente el total; en efectivo calcula el vuelto. */
export async function validatePaymentLines(q, rawLines, totalCents) {
  if (!Array.isArray(rawLines) || rawLines.length === 0) throw badRequest('Indique al menos un medio de pago');
  if (rawLines.length > 8) throw badRequest('Demasiados medios de pago en un solo cobro');
  const methods = new Map(
    (await q.query('SELECT * FROM payment_methods WHERE active')).rows.map((m) => [m.id, m]),
  );
  const lines = rawLines.map((l) => {
    const m = methods.get(Number(l?.methodId));
    if (!m) throw badRequest('Medio de pago inválido o desactivado');
    const amount = assertCents(l.amountCents, `Importe en ${m.name}`);
    let received = null;
    let change = null;
    if (m.kind === 'EFECTIVO' && l.receivedCents != null && l.receivedCents !== '') {
      received = assertCents(l.receivedCents, 'Efectivo recibido');
      if (received < amount) throw badRequest('El efectivo recibido es menor al importe en efectivo');
      change = received - amount;
    }
    return { method: m, amount, received, change };
  });
  const sum = lines.reduce((s, l) => s + l.amount, 0);
  if (sum !== totalCents) {
    throw badRequest(`La suma de los pagos (${money(sum)}) no coincide con el total (${money(totalCents)})`, 'SUM_MISMATCH');
  }
  return lines;
}

export async function insertPayment(q, { orderId, sessionId, totalCents, lines, idempotencyKey, userId, at }) {
  const p = (await q.query(
    `INSERT INTO payments (order_id, caja_session_id, total_cents, idempotency_key, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [orderId, sessionId, totalCents, idempotencyKey, userId, at],
  )).rows[0];
  for (const l of lines) {
    await q.query(
      `INSERT INTO payment_lines (payment_id, method_id, method_name, method_kind, amount_cents, received_cents, change_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [p.id, l.method.id, l.method.name, l.method.kind, l.amount, l.received, l.change],
    );
  }
  return p;
}

export async function loadPaymentById(q, id) {
  const p = (await q.query(
    `SELECT p.*, u.full_name AS created_by_name, ua.full_name AS annulled_by_name
       FROM payments p JOIN users u ON u.id = p.created_by LEFT JOIN users ua ON ua.id = p.annulled_by
      WHERE p.id = $1`,
    [id],
  )).rows[0];
  if (!p) throw notFound('Cobro no encontrado');
  const lines = (await q.query('SELECT * FROM payment_lines WHERE payment_id = $1 ORDER BY id', [id])).rows;
  return serializePayment(p, lines);
}

export function parseIdempotencyKey(k) {
  if (typeof k !== 'string' || k.length < 8 || k.length > 100) throw badRequest('Falta la clave de operación (recargue la página)');
  return k;
}
