import express from 'express';
import { requireAuth } from '../auth.js';
import { PAYMENT_KINDS } from '../config.js';
import { badRequest, conflict, notFound, cleanText, assertCents, assertInt, limaDate } from '../util.js';
import { audit } from '../audit.js';
import { getOpenSession, logChange, orderLabel } from '../services/orders.js';
import { computeReport } from '../services/report.js';
import { buildWhatsappText } from '../services/whatsapp.js';

function serializeSession(s) {
  return {
    id: s.id,
    jornada: s.jornada,
    status: s.status,
    openedAt: s.opened_at,
    openedBy: { id: s.opened_by, name: s.opened_by_name },
    cashInitialCents: s.cash_initial_cents,
    yapeInitialCents: s.yape_initial_cents,
    prices: s.prices_snapshot,
    closedAt: s.closed_at,
    closedBy: s.closed_by ? { id: s.closed_by, name: s.closed_by_name } : null,
    sharedAt: s.shared_at,
    shareCount: s.share_count,
  };
}

const SESSION_SELECT = `
  SELECT cs.*, uo.full_name AS opened_by_name, uc.full_name AS closed_by_name
    FROM caja_sessions cs JOIN users uo ON uo.id = cs.opened_by LEFT JOIN users uc ON uc.id = cs.closed_by`;

export function cajaRoutes(ctx) {
  const r = express.Router();
  const { db } = ctx;
  const cajero = requireAuth(['CAJERO']);

  async function sessionById(q, id) {
    const s = (await q.query(`${SESSION_SELECT} WHERE cs.id = $1`, [id])).rows[0];
    if (!s) throw notFound('Caja no encontrada');
    return s;
  }

  r.get('/caja/current', requireAuth(), async (_req, res) => {
    const today = limaDate(ctx.now());
    const open = (await db.query(`${SESSION_SELECT} WHERE cs.status = 'ABIERTA'`)).rows[0] || null;
    const todayRow = (await db.query('SELECT status FROM caja_sessions WHERE jornada = $1', [today])).rows[0];
    res.json({
      today,
      todayStatus: todayRow ? todayRow.status : 'SIN_ABRIR',
      session: open ? serializeSession(open) : null,
    });
  });

  // ---------- APERTURA DE CAJA ----------
  r.post('/caja/open', cajero, async (req, res) => {
    const b = req.body ?? {};
    const cash = assertCents(b.cashInitialCents, 'Efectivo inicial', { allowZero: true });
    const yape = assertCents(b.yapeInitialCents, 'Yape inicial', { allowZero: true });
    if (!Array.isArray(b.prices)) throw badRequest('Indique los precios del día');
    const payload = new Map();
    for (const p of b.prices) {
      const pid = assertInt(Number(p?.productId), 'Producto', 1, 2 ** 31 - 1);
      payload.set(pid, {
        price: p.priceCents == null || p.priceCents === '' ? null : assertCents(p.priceCents, 'Precio'),
        active: p.active === undefined ? undefined : Boolean(p.active),
      });
    }
    const now = ctx.now();
    const today = limaDate(now);
    const id = await db.tx(async (q) => {
      const existing = (await q.query('SELECT status FROM caja_sessions WHERE jornada = $1', [today])).rows[0];
      if (existing) {
        throw conflict(existing.status === 'ABIERTA' ? 'La caja de hoy ya está abierta' : 'La caja de hoy ya fue cerrada; no se puede abrir otra vez', 'DUPLICATE_OPEN');
      }
      const open = await getOpenSession(q);
      if (open) throw conflict(`Hay una caja abierta de la jornada ${open.jornada}. Ciérrela antes de abrir otra.`, 'DUPLICATE_OPEN');

      const products = (await q.query(
        `SELECT p.*, c.name AS category_name FROM products p JOIN categories c ON c.id = p.category_id
          ORDER BY c.sort_order, c.name, p.sort_order, p.name FOR UPDATE OF p`,
      )).rows;
      const plan = products.map((p) => {
        const e = payload.get(p.id);
        return {
          p,
          active: e?.active ?? p.active,
          price: e && e.price !== undefined ? (e.price ?? (e.active === false ? p.price_cents : null)) : p.price_cents,
        };
      });
      const missing = plan.filter((x) => x.active && x.price == null).map((x) => x.p.name);
      if (missing.length) throw badRequest(`Falta el precio de: ${missing.join(', ')}`);

      const snapshot = plan.filter((x) => x.active).map((x) => ({
        productId: x.p.id, name: x.p.name, categoryName: x.p.category_name, priceCents: x.price,
      }));
      const s = (await q.query(
        `INSERT INTO caja_sessions (jornada, status, opened_by, opened_at, cash_initial_cents, yape_initial_cents, prices_snapshot)
         VALUES ($1, 'ABIERTA', $2, $3, $4, $5, $6::jsonb) RETURNING id`,
        [today, req.user.id, now, cash, yape, JSON.stringify(snapshot)],
      )).rows[0];
      for (const x of plan) {
        if (x.price !== x.p.price_cents || x.active !== x.p.active) {
          await q.query('UPDATE products SET price_cents = $2, active = $3, updated_at = $4 WHERE id = $1', [x.p.id, x.price, x.active, now]);
        }
        if (x.price !== x.p.price_cents) {
          await q.query(
            `INSERT INTO price_changes (product_id, product_name, old_price_cents, new_price_cents, context, caja_session_id, user_id, created_at)
             VALUES ($1, $2, $3, $4, 'APERTURA', $5, $6, $7)`,
            [x.p.id, x.p.name, x.p.price_cents, x.price, s.id, req.user.id, now],
          );
        }
      }
      await audit(q, { userId: req.user.id, action: 'CAJA_OPEN', entity: 'caja', entityId: s.id, details: { jornada: today, cashInitialCents: cash, yapeInitialCents: yape, prices: snapshot }, ip: req.ip, at: now });
      return s.id;
    });
    ctx.bus.emit('caja');
    ctx.bus.emit('catalog');
    res.status(201).json({ session: serializeSession(await sessionById(db, id)) });
  });

  // ---------- MOVIMIENTOS DE DINERO (retiros, salidas, ingresos) ----------
  r.get('/caja/movements', cajero, async (_req, res) => {
    const s = await getOpenSession(db);
    const rows = s
      ? (await db.query(
        `SELECT m.*, u.full_name AS user_name FROM cash_movements m JOIN users u ON u.id = m.created_by
          WHERE m.caja_session_id = $1 ORDER BY m.id DESC`,
        [s.id],
      )).rows
      : [];
    res.json({
      movements: rows.map((m) => ({
        id: m.id, direction: m.direction, kind: m.method_kind, amountCents: m.amount_cents, reason: m.reason,
        userName: m.user_name, createdAt: m.created_at,
      })),
    });
  });

  r.post('/caja/movements', cajero, async (req, res) => {
    const b = req.body ?? {};
    if (!['INGRESO', 'SALIDA'].includes(b.direction)) throw badRequest('Indique si es ingreso o salida');
    if (!PAYMENT_KINDS.includes(b.methodKind)) throw badRequest('Medio inválido');
    const amount = assertCents(b.amountCents, 'Importe');
    const reason = cleanText(b.reason, 'El motivo', { required: true, min: 3, max: 200 });
    const now = ctx.now();
    const id = await db.tx(async (q) => {
      const s = await getOpenSession(q, { lock: true });
      if (!s) throw conflict('La caja no está abierta', 'CAJA_CERRADA');
      const m = (await q.query(
        `INSERT INTO cash_movements (caja_session_id, direction, method_kind, amount_cents, reason, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [s.id, b.direction, b.methodKind, amount, reason, req.user.id, now],
      )).rows[0];
      await audit(q, { userId: req.user.id, action: 'CASH_MOVEMENT', entity: 'cash_movement', entityId: m.id, details: { direction: b.direction, kind: b.methodKind, amountCents: amount, reason }, ip: req.ip, at: now });
      return m.id;
    });
    ctx.bus.emit('caja');
    res.status(201).json({ id });
  });

  // ---------- REPORTE DEL DÍA (en vivo) y vista previa del cierre ----------
  r.get('/reports/today', cajero, async (_req, res) => {
    const s = await getOpenSession(db);
    if (!s) throw conflict('No hay una caja abierta', 'CAJA_CERRADA');
    res.json({ report: await computeReport(db, s.id) });
  });

  r.get('/caja/close-preview', cajero, async (_req, res) => {
    const s = await getOpenSession(db);
    if (!s) throw conflict('No hay una caja abierta', 'CAJA_CERRADA');
    const report = await computeReport(db, s.id);
    const drafts = (await db.query("SELECT count(*)::int AS n FROM orders WHERE is_open AND prep_status = 'BORRADOR'")).rows[0].n;
    res.json({ report, pendingOrders: report.pendingOrders, drafts });
  });

  // ---------- CIERRE DE CAJA ----------
  r.post('/caja/close', cajero, async (req, res) => {
    const b = req.body ?? {};
    const cashCounted = assertCents(b.cashCountedCents, 'Efectivo contado', { allowZero: true });
    const yapeFinal = assertCents(b.yapeFinalCents, 'Saldo final de Yape', { allowZero: true });
    const notes = cleanText(b.notes ?? '', 'Las observaciones', { max: 500 });
    let ack = null;
    if (b.pendingAck) {
      const reason = cleanText(b.pendingAck.reason, 'El motivo de la constancia', { required: true, min: 5, max: 300 });
      await ctx.confirmPassword(req, b.pendingAck.password, 'La contraseña no es correcta; no se cerró la caja');
      ack = { reason };
    }
    const now = ctx.now();
    const result = await db.tx(async (q) => {
      const s = await getOpenSession(q, { lock: true });
      if (!s) throw conflict('No hay una caja abierta', 'CAJA_CERRADA');
      const pending = (await q.query(
        `SELECT * FROM orders WHERE is_open AND origen = 'NORMAL' AND pay_status <> 'PAGADO'
            AND prep_status NOT IN ('BORRADOR','ANULADO') ORDER BY id`,
      )).rows;
      const pendingList = pending.map((o) => ({ id: o.id, numero: o.numero, label: orderLabel(o), totalCents: o.total_cents }));
      if (pending.length && !ack) {
        throw conflict(
          `Hay ${pending.length} pedidos pendientes de cobro. Cóbrelos o deje constancia autorizada para cerrar.`,
          'PENDING_ORDERS',
          { pendingOrders: pendingList },
        );
      }
      // Cobrados que seguían en cocina: la jornada terminó, se dan por entregados.
      const paidOpen = (await q.query("SELECT id FROM orders WHERE is_open AND pay_status = 'PAGADO'")).rows;
      for (const po of paidOpen) {
        await q.query(
          `UPDATE orders SET prep_status = 'ENTREGADO', delivered_at = COALESCE(delivered_at, $2), prep_updated_at = $2,
                  is_open = FALSE, closed_at = $2, version = version + 1, updated_at = $2 WHERE id = $1`,
          [po.id, now],
        );
        await logChange(q, { orderId: po.id, type: 'ENTREGADO', detail: 'Cobrado; se cerró con la caja', userId: req.user.id, at: now });
      }
      const drafts = (await q.query("SELECT id FROM orders WHERE is_open AND prep_status = 'BORRADOR'")).rows;
      for (const d of drafts) {
        await q.query(
          `UPDATE orders SET prep_status = 'ANULADO', is_open = FALSE, closed_at = $2,
                  annul_reason = 'Borrador descartado al cerrar caja', version = version + 1, updated_at = $2 WHERE id = $1`,
          [d.id, now],
        );
        await logChange(q, { orderId: d.id, type: 'DESCARTADO', detail: 'Borrador descartado al cerrar caja', userId: req.user.id, at: now });
      }
      const incident = pending.length
        ? { reason: ack.reason, orders: pendingList, authorizedBy: req.user.fullName, at: now.toISOString() }
        : null;
      const report = await computeReport(q, s.id, {
        closing: {
          cashCountedCents: cashCounted, yapeFinalCents: yapeFinal, notes, pendingIncident: incident,
          discardedDrafts: drafts.length, closedAt: now.toISOString(), closedByName: req.user.fullName,
        },
      });
      await q.query(
        `UPDATE caja_sessions SET status = 'CERRADA', closed_by = $2, closed_at = $3, cash_counted_cents = $4,
                yape_final_cents = $5, close_notes = $6, pending_incident = $7::jsonb, report = $8::jsonb
          WHERE id = $1`,
        [s.id, req.user.id, now, cashCounted, yapeFinal, notes, incident ? JSON.stringify(incident) : null, JSON.stringify(report)],
      );
      await audit(q, {
        userId: req.user.id, action: 'CAJA_CLOSE', entity: 'caja', entityId: s.id, ip: req.ip, at: now,
        details: {
          jornada: s.jornada, totalCents: report.sales.totalCents, cashDiffCents: report.closing.cashDiffCents,
          yapeDiffCents: report.closing.yapeDiffCents, pendingOrders: pendingList.length,
        },
      });
      return { id: s.id, report };
    });
    ctx.bus.emit('caja');
    ctx.bus.emit('orders');
    res.json({ session: serializeSession(await sessionById(db, result.id)), report: result.report });
  });

  // ---------- HISTORIAL DE CIERRES ----------
  r.get('/caja/sessions', cajero, async (_req, res) => {
    const rows = (await db.query(`${SESSION_SELECT} ORDER BY cs.jornada DESC LIMIT 400`)).rows;
    res.json({
      sessions: rows.map((s) => ({
        ...serializeSession(s),
        prices: undefined,
        totalSalesCents: s.report?.sales?.totalCents ?? null,
        ordersCount: s.report?.sales?.ordersCount ?? null,
        cashDiffCents: s.report?.closing?.cashDiffCents ?? null,
        yapeDiffCents: s.report?.closing?.yapeDiffCents ?? null,
      })),
    });
  });

  r.get('/caja/sessions/:id', cajero, async (req, res) => {
    const s = await sessionById(db, assertInt(Number(req.params.id), 'id', 1, 2 ** 31 - 1));
    const report = s.status === 'CERRADA' ? s.report : await computeReport(db, s.id);
    res.json({ session: serializeSession(s), report });
  });

  r.get('/caja/sessions/:id/whatsapp', cajero, async (req, res) => {
    const s = await sessionById(db, assertInt(Number(req.params.id), 'id', 1, 2 ** 31 - 1));
    const report = s.status === 'CERRADA' ? s.report : await computeReport(db, s.id);
    res.json({ text: buildWhatsappText(report) });
  });

  // El cajero confirma que sí envió el mensaje (no se afirma el envío antes).
  r.post('/caja/sessions/:id/shared', cajero, async (req, res) => {
    const id = assertInt(Number(req.params.id), 'id', 1, 2 ** 31 - 1);
    const now = ctx.now();
    const row = await db.tx(async (q) => {
      const s = (await q.query('SELECT * FROM caja_sessions WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!s) throw notFound('Caja no encontrada');
      if (s.status !== 'CERRADA') throw conflict('Primero cierre la caja');
      const u = (await q.query(
        'UPDATE caja_sessions SET shared_at = COALESCE(shared_at, $2), share_count = share_count + 1 WHERE id = $1 RETURNING shared_at, share_count',
        [id, now],
      )).rows[0];
      await audit(q, { userId: req.user.id, action: 'CLOSE_SHARED', entity: 'caja', entityId: id, details: { shareCount: u.share_count }, ip: req.ip, at: now });
      return u;
    });
    res.json({ sharedAt: row.shared_at, shareCount: row.share_count });
  });

  return r;
}
