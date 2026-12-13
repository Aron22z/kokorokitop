import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, bootstrapStaff, priceAll } from './helpers.js';

let srv;
let st;
const P = {};
const M = {};
const O = {};
let sessionId;
let today;

before(async () => {
  srv = await startServer();
  st = await bootstrapStaff(srv);
  const cat = await st.cajero.get('/api/catalog');
  for (const p of cat.data.products) P[p.name] = p.id;
  for (const m of cat.data.paymentMethods) M[m.kind] = m.id;
  await priceAll(st, { 'Limonada frozen · Vaso': 800, 'Limonada de hierba luisa · Vaso': 600, 'Maracuyá · Vaso': 600, 'Aguaymanto · Vaso': 700 });
  const r = await st.cajero.post('/api/caja/open', { cashInitialCents: 10000, yapeInitialCents: 5000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  sessionId = r.data.session.id;
  today = r.data.session.jornada;

  async function confirmNew(body, items) {
    const c = await st.luis.post('/api/orders', body);
    const s = await st.luis.post(`/api/orders/${c.data.order.id}/save`, {
      version: c.data.order.version, notes: '', confirm: true,
      items: items.map(([name, quantity]) => ({ productId: P[name], quantity })),
    });
    assert.equal(s.status, 200, JSON.stringify(s.data));
    return s.data.order;
  }
  O.A = await confirmNew({ tipo: 'MESA', mesa: 1 }, [['1/4 de pollo a la brasa', 2], ['Chicha de morada · Vaso', 2]]);
  O.B = await confirmNew({ tipo: 'MESA', mesa: 2 }, [['Pollo entero a la brasa', 1], ['Limonada frozen · Vaso', 1]]);
  O.C = await confirmNew({ tipo: 'LLEVAR' }, [['1/2 pollo a la brasa', 1]]);
  O.D = await confirmNew({ tipo: 'MESA', mesa: 4 }, [['1/4 de pollo a la brasa', 1]]);
});
after(async () => srv.close());

const key = () => `k-${Math.random().toString(36).slice(2)}-${Date.now()}`;

test('S4 cobro: solo el cajero y la suma debe coincidir exactamente', async () => {
  assert.equal(O.A.totalCents, 3500);
  let r = await st.luis.post(`/api/orders/${O.A.id}/pay`, { idempotencyKey: key(), lines: [{ methodId: M.EFECTIVO, amountCents: 3500 }] });
  assert.equal(r.status, 403);
  r = await st.cajero.post(`/api/orders/${O.A.id}/pay`, { idempotencyKey: key(), lines: [{ methodId: M.EFECTIVO, amountCents: 3000 }] });
  assert.equal(r.status, 400);
  assert.equal(r.data.code, 'SUM_MISMATCH');
  r = await st.cajero.post(`/api/orders/${O.A.id}/pay`, {
    idempotencyKey: key(), lines: [{ methodId: M.EFECTIVO, amountCents: 3500, receivedCents: 2000 }],
  });
  assert.equal(r.status, 400, 'recibido menor al importe');
});

test('S4 pago dividido con vuelto; la mesa se libera al entregar; no se cobra dos veces', async () => {
  const k = key();
  let r = await st.cajero.post(`/api/orders/${O.A.id}/pay`, {
    idempotencyKey: k,
    lines: [
      { methodId: M.EFECTIVO, amountCents: 2000, receivedCents: 5000 },
      { methodId: M.YAPE, amountCents: 1500 },
    ],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.payStatus, 'PAGADO');
  assert.equal(r.data.order.isOpen, true, 'cobrado pero aún en cocina: sigue abierto');
  const cash = r.data.payment.lines.find((l) => l.kind === 'EFECTIVO');
  assert.equal(cash.changeCents, 3000);
  const paymentId = r.data.payment.id;

  // Reintento con la misma clave (doble clic / red lenta): devuelve el mismo cobro.
  r = await st.cajero.post(`/api/orders/${O.A.id}/pay`, { idempotencyKey: k, lines: [{ methodId: M.EFECTIVO, amountCents: 3500 }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.payment.id, paymentId);
  // Otro intento de cobro: rechazado.
  r = await st.cajero.post(`/api/orders/${O.A.id}/pay`, { idempotencyKey: key(), lines: [{ methodId: M.EFECTIVO, amountCents: 3500 }] });
  assert.equal(r.status, 409);
  // No se modifica un pedido cobrado.
  r = await st.luis.post(`/api/orders/${O.A.id}/save`, { version: r.data.version ?? 99, notes: '', items: [] });
  assert.equal(r.status, 409);
  // Al entregarse, la mesa 1 queda libre.
  await st.pedro.post(`/api/orders/${O.A.id}/prep`, { status: 'EN_PREPARACION' });
  await st.pedro.post(`/api/orders/${O.A.id}/prep`, { status: 'LISTO' });
  r = await st.luis.post(`/api/orders/${O.A.id}/deliver`);
  assert.equal(r.data.order.isOpen, false);
  r = await st.rosa.post('/api/orders', { tipo: 'MESA', mesa: 1 });
  assert.equal(r.status, 201);
  await st.rosa.post(`/api/orders/${r.data.order.id}/discard`, { version: r.data.order.version });
});

test('S4 dos cobros simultáneos del mismo pedido: solo uno se registra', async () => {
  const body = () => ({ idempotencyKey: key(), lines: [{ methodId: M.EFECTIVO, amountCents: 5300 }] });
  const res = await Promise.all([
    st.cajero.post(`/api/orders/${O.B.id}/pay`, body()),
    st.cajero.post(`/api/orders/${O.B.id}/pay`, body()),
  ]);
  assert.deepEqual(res.map((x) => x.status).sort(), [200, 409]);
  const { rows } = await srv.db.query("SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND status = 'VALIDO'", [O.B.id]);
  assert.equal(rows[0].n, 1);
});

test('S4 otros medios configurables y anulación de cobro con autorización', async () => {
  let r = await st.gerencia.post('/api/payment-methods', { name: 'Transferencia' });
  assert.equal(r.status, 201);
  assert.equal(r.data.method.kind, 'OTRO');
  M.TRANSF = r.data.method.id;
  r = await st.cajero.post(`/api/orders/${O.C.id}/pay`, { idempotencyKey: key(), lines: [{ methodId: M.TRANSF, amountCents: 2400 }] });
  assert.equal(r.status, 200);
  const pid = r.data.payment.id;

  r = await st.cajero.post(`/api/payments/${pid}/annul`, { reason: 'Se registró el medio equivocado', password: 'mala' });
  assert.equal(r.status, 400);
  r = await st.cajero.post(`/api/payments/${pid}/annul`, { reason: '', password: 'cajera123' });
  assert.equal(r.status, 400);
  r = await st.cajero.post(`/api/payments/${pid}/annul`, { reason: 'Se registró el medio equivocado', password: 'cajera123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.order.payStatus, 'PENDIENTE');
  r = await st.cajero.post(`/api/orders/${O.C.id}/pay`, { idempotencyKey: key(), lines: [{ methodId: M.TARJETA, amountCents: 2400 }] });
  assert.equal(r.status, 200);

  r = await st.cajero.get('/api/payments');
  const forC = r.data.payments.filter((p) => p.orderId === O.C.id);
  assert.deepEqual(forC.map((p) => p.status).sort(), ['ANULADO', 'VALIDO']);
});

test('S5 contingencia: no va a cocina, no ocupa mesa, sin duplicados', async () => {
  const k = key();
  const body = {
    idempotencyKey: k, date: today, time: '00:05', ref: 'T-001', tipo: 'MESA', mesa: 4, notes: 'Corte de internet',
    items: [
      { productId: P['1/4 de pollo a la brasa'], quantity: 2, unitPriceCents: 1250 },
      { productId: P['Chicha de morada · Vaso'], quantity: 1, unitPriceCents: 500 },
    ],
    lines: [{ methodId: M.EFECTIVO, amountCents: 3000 }],
  };
  let r = await st.luis.post('/api/contingency', body);
  assert.equal(r.status, 403);
  r = await st.cajero.post('/api/contingency', body);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const o = r.data.order;
  assert.equal(o.origen, 'CONTINGENCIA');
  assert.equal(o.payStatus, 'PAGADO');
  assert.equal(o.totalCents, 3000);
  assert.ok(o.occurredAt && o.createdAt);

  r = await st.cajero.post('/api/contingency', body);
  assert.equal(r.status, 200, 'misma clave = mismo registro');
  assert.equal(r.data.order.id, o.id);
  r = await st.cajero.post('/api/contingency', { ...body, idempotencyKey: key() });
  assert.equal(r.status, 409, 'mismo talonario no se registra dos veces');
  r = await st.cajero.post('/api/contingency', { ...body, idempotencyKey: key(), ref: 'T-999', time: '23:59', date: '2099-01-01' });
  assert.equal(r.status, 400, 'no se aceptan fechas futuras');

  r = await st.pedro.get('/api/kitchen');
  assert.ok(!r.data.orders.some((x) => x.id === o.id));
  r = await st.cajero.get('/api/orders/open');
  assert.ok(r.data.orders.some((x) => x.id === O.D.id && x.mesa === 4), 'la mesa 4 sigue con su pedido');
});

test('S5 movimientos de dinero auditados', async () => {
  let r = await st.cajero.post('/api/caja/movements', { direction: 'SALIDA', methodKind: 'EFECTIVO', amountCents: 1000, reason: 'Compra de carbón' });
  assert.equal(r.status, 201);
  r = await st.cajero.post('/api/caja/movements', { direction: 'INGRESO', methodKind: 'YAPE', amountCents: 200, reason: 'Ajuste de saldo' });
  assert.equal(r.status, 201);
  r = await st.cajero.post('/api/caja/movements', { direction: 'SALIDA', methodKind: 'EFECTIVO', amountCents: 0, reason: 'x' });
  assert.equal(r.status, 400);
  r = await st.cajero.post('/api/caja/movements', { direction: 'SALIDA', methodKind: 'EFECTIVO', amountCents: 100, reason: '' });
  assert.equal(r.status, 400);
  r = await st.luis.post('/api/caja/movements', { direction: 'SALIDA', methodKind: 'EFECTIVO', amountCents: 100, reason: 'robo' });
  assert.equal(r.status, 403);
  r = await st.cajero.get('/api/caja/movements');
  assert.equal(r.data.movements.length, 2);
});

let report;

test('S5 cierre: advierte pendientes, exige constancia y cuadra el dinero', async () => {
  // Un borrador sin enviar se descarta al cerrar.
  const draft = await st.rosa.post('/api/orders', { tipo: 'MESA', mesa: 7 });
  assert.equal(draft.status, 201);

  let r = await st.cajero.get('/api/caja/close-preview');
  assert.equal(r.status, 200);
  assert.ok(r.data.pendingOrders.some((x) => x.id === O.D.id));
  assert.equal(r.data.report.expected.cashCents, 19300);

  const close = { cashCountedCents: 19000, yapeFinalCents: 6700, notes: 'Faltan 3 soles' };
  r = await st.cajero.post('/api/caja/close', close);
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'PENDING_ORDERS');
  r = await st.cajero.post('/api/caja/close', { ...close, pendingAck: { reason: 'Mesa 4 pagará mañana', password: 'mala' } });
  assert.equal(r.status, 400);
  r = await st.cajero.post('/api/caja/close', { ...close, pendingAck: { reason: 'Mesa 4 pagará mañana', password: 'cajera123' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  report = r.data.report;

  assert.equal(report.session.cashInitialCents, 10000);
  assert.equal(report.session.yapeInitialCents, 5000);
  assert.equal(report.session.openedBy, 'Ana Caja');
  assert.ok(report.session.closedAt);
  assert.equal(report.sales.totalCents, 14200);
  assert.equal(report.sales.ordersCount, 4);
  assert.equal(report.sales.ticketCents, 3550);
  assert.deepEqual(report.sales.byKind, { EFECTIVO: 10300, YAPE: 1500, PLIN: 0, TARJETA: 2400, OTRO: 0 });
  assert.equal(report.movements.totalOutCents, 1000);
  assert.equal(report.movements.totalInCents, 200);
  assert.equal(report.expected.cashCents, 19300);
  assert.equal(report.expected.yapeCents, 6700);
  assert.equal(report.closing.cashDiffCents, -300);
  assert.equal(report.closing.cashStatus, 'FALTANTE');
  assert.equal(report.closing.yapeDiffCents, 0);
  assert.equal(report.closing.yapeStatus, 'COINCIDE');
  assert.equal(report.closing.pendingIncident.reason, 'Mesa 4 pagará mañana');
  assert.ok(report.closing.pendingIncident.orders.some((x) => x.id === O.D.id));

  const q = Object.fromEntries(report.rankingByQuantity.map((p) => [p.name, p]));
  assert.equal(q['1/4 de pollo a la brasa'].quantity, 4);
  assert.equal(q['1/4 de pollo a la brasa'].revenueCents, 5000);
  assert.equal(q['Chicha de morada · Vaso'].quantity, 3);
  assert.deepEqual(report.rankingByQuantity.slice(0, 3).map((p) => p.name),
    ['1/4 de pollo a la brasa', 'Chicha de morada · Vaso', 'Pollo entero a la brasa']);
  assert.deepEqual(report.rankingByRevenue.map((p) => p.name),
    ['1/4 de pollo a la brasa', 'Pollo entero a la brasa', '1/2 pollo a la brasa', 'Chicha de morada · Vaso', 'Limonada frozen · Vaso']);
  assert.equal(report.bands.reduce((s, b) => s + b.salesCents, 0), 14200);
  assert.equal(report.bands.reduce((s, b) => s + b.ordersCount, 0), 4);
  const night = report.bands.find((b) => b.startHour === 23);
  assert.ok(night && night.salesCents >= 3000, 'la venta de talonario usa su hora original (00:05)');
  assert.equal(report.contingency.count, 1);
  assert.equal(report.contingency.totalCents, 3000);
  assert.equal(report.annulled.paymentsCount, 1);
  const text = report.analysis.join(' ');
  assert.match(text, /4 pedidos/);
  assert.match(text, /S\/ 142\.00/);
  assert.match(text, /S\/ 35\.50/);
  assert.match(text, /1\/4 de pollo a la brasa/);

  r = await st.rosa.get(`/api/orders/${draft.data.order.id}`);
  assert.equal(r.data.order.isOpen, false, 'el borrador se descartó al cerrar');
  r = await st.luis.post('/api/orders', { tipo: 'MESA', mesa: 6 });
  assert.equal(r.status, 409, 'sin caja abierta no hay ventas');
});

test('S5 mensaje de WhatsApp y volver a compartir sin duplicar', async () => {
  let r = await st.cajero.get(`/api/caja/sessions/${sessionId}/whatsapp`);
  assert.equal(r.status, 200);
  const t = r.data.text;
  for (const s of ['CIERRE DIARIO - KOKOROKITO', 'APERTURA DE CAJA', 'Efectivo inicial: S/ 100.00', 'Yape inicial: S/ 50.00',
    'Pedidos cobrados: 4', 'Venta total: S/ 142.00', 'VENTAS POR MEDIO DE PAGO', 'Efectivo: S/ 103.00', 'Tarjeta: S/ 24.00',
    'CUADRE DE DINERO', 'Efectivo esperado: S/ 193.00', 'Efectivo contado: S/ 190.00', 'Diferencia: S/ -3.00',
    'Yape esperado: S/ 67.00', 'PRODUCTOS VENDIDOS', '1/4 de pollo a la brasa: 4 unidades - S/ 50.00.',
    'PRODUCTOS MÁS VENDIDOS', 'HORARIOS DE MAYOR VENTA', 'TICKET PROMEDIO', 'S/ 35.50', 'ANÁLISIS DEL DÍA',
    'Ventas registradas mediante talonarios: 1.', 'Fin del reporte.']) {
    assert.ok(t.includes(s), `falta "${s}" en el mensaje`);
  }
  r = await st.cajero.get(`/api/caja/sessions/${sessionId}`);
  assert.equal(r.data.session.shareCount, 0, 'no se afirma el envío hasta que el cajero lo confirme');
  r = await st.cajero.post(`/api/caja/sessions/${sessionId}/shared`);
  assert.equal(r.data.shareCount, 1);
  r = await st.cajero.post(`/api/caja/sessions/${sessionId}/shared`);
  assert.equal(r.data.shareCount, 2);
  r = await st.cajero.get('/api/caja/sessions');
  assert.equal(r.status, 403, 'el historial completo es de gerencia');
  r = await st.gerencia.get('/api/caja/sessions');
  assert.equal(r.data.sessions.length, 1);
  assert.equal(r.data.sessions[0].totalSalesCents, 14200);
});

test('S5 el cierre es inmutable y no se reabre la misma jornada', async () => {
  let r = await st.cajero.post('/api/caja/open', { cashInitialCents: 0, yapeInitialCents: 0 });
  assert.equal(r.status, 409);
  await assert.rejects(srv.db.query("UPDATE caja_sessions SET report = '{}'::jsonb WHERE id = $1", [sessionId]));
  await assert.rejects(srv.db.query('DELETE FROM orders WHERE id = $1', [O.A.id]));
  await assert.rejects(srv.db.query('DELETE FROM payments'));
});

test('S5 nueva jornada: se cobra el pendiente y el historial anterior no cambia', async () => {
  srv.clock.offsetMs = 24 * 3600 * 1000;
  let r = await st.cajero.get('/api/caja/current');
  assert.equal(r.data.todayStatus, 'SIN_ABRIR');
  r = await st.cajero.post('/api/caja/open', { cashInitialCents: 19000, yapeInitialCents: 6700 });
  assert.equal(r.status, 201, 'los precios de gerencia siguen vigentes');
  const s2 = r.data.session.id;
  r = await st.cajero.post(`/api/orders/${O.D.id}/pay`, { idempotencyKey: key(), lines: [{ methodId: M.EFECTIVO, amountCents: 1250 }] });
  assert.equal(r.status, 200);
  r = await st.cajero.get('/api/reports/today');
  assert.equal(r.data.report.sales.totalCents, 1250);
  assert.equal(r.data.report.session.id, s2);
  r = await st.cajero.get(`/api/caja/sessions/${sessionId}`);
  assert.equal(r.status, 403, 'el cajero solo ve la última caja; lo anterior lo revisa gerencia');
  r = await st.cajero.get(`/api/caja/sessions/${sessionId}/whatsapp`);
  assert.equal(r.status, 403);
  r = await st.cajero.get(`/api/caja/sessions/${s2}`);
  assert.equal(r.status, 200, 'la caja en curso sí la ve');
  r = await st.gerencia.get(`/api/caja/sessions/${sessionId}`);
  assert.equal(r.data.report.sales.totalCents, 14200);
  assert.equal(r.data.session.status, 'CERRADA');
});
