// Casos encontrados en la revisión de código y de seguridad.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, bootstrapStaff } from './helpers.js';

let srv;
let st;
const P = {};
const M = {};

const key = () => `k-${Math.random().toString(36).slice(2)}-${Date.now()}`;

async function openCaja() {
  const r = await st.cajero.post('/api/caja/open', {
    cashInitialCents: 0,
    yapeInitialCents: 0,
    prices: Object.values(P).map((id) => ({ productId: id, priceCents: 1000, active: true })),
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.session;
}

async function confirmNew(body, items = [['1/4 de pollo a la brasa', 1]]) {
  const c = await st.luis.post('/api/orders', body);
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const s = await st.luis.post(`/api/orders/${c.data.order.id}/save`, {
    version: c.data.order.version, notes: '', confirm: true,
    items: items.map(([name, quantity]) => ({ productId: P[name], quantity })),
  });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  return s.data.order;
}

const pay = (o) => st.cajero.post(`/api/orders/${o.id}/pay`, {
  idempotencyKey: key(), lines: [{ methodId: M.EFECTIVO, amountCents: o.totalCents }],
});

before(async () => {
  srv = await startServer();
  st = await bootstrapStaff(srv);
  const cat = await st.cajero.get('/api/catalog');
  for (const p of cat.data.products) P[p.name] = p.id;
  for (const m of cat.data.paymentMethods) M[m.kind] = m.id;
  await openCaja();
});
after(async () => srv.close());

test('un pedido cobrado antes de entregarse sigue visible para mozo y cocina hasta la entrega', async () => {
  const o = await confirmNew({ tipo: 'MESA', mesa: 5 });
  let r = await pay(o);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.payStatus, 'PAGADO');
  assert.equal(r.data.order.isOpen, true, 'sigue abierto mientras está en cocina');

  r = await st.luis.get('/api/orders/open');
  assert.ok(r.data.orders.some((x) => x.id === o.id), 'el mozo lo sigue viendo');
  r = await st.luis.post('/api/orders', { tipo: 'MESA', mesa: 5 });
  assert.equal(r.status, 409, 'la mesa sigue ocupada');

  r = await st.cajero.get('/api/caja/close-preview');
  assert.ok(!r.data.pendingOrders.some((x) => x.id === o.id), 'no figura como pendiente de cobro');

  r = await st.luis.post(`/api/orders/${o.id}/save`, { version: o.version + 1, items: [] });
  assert.equal(r.status, 409, 'un pedido cobrado no se modifica');

  await st.pedro.post(`/api/orders/${o.id}/prep`, { status: 'EN_PREPARACION' });
  await st.pedro.post(`/api/orders/${o.id}/prep`, { status: 'LISTO' });
  r = await st.luis.post(`/api/orders/${o.id}/deliver`);
  assert.equal(r.status, 200);
  assert.equal(r.data.order.isOpen, false, 'al entregarse se cierra');
  assert.ok(r.data.order.closedAt);
  r = await st.pedro.get('/api/kitchen');
  assert.ok(!r.data.orders.some((x) => x.id === o.id), 'sale de cocina');
  r = await st.luis.post('/api/orders', { tipo: 'MESA', mesa: 5 });
  assert.equal(r.status, 201, 'la mesa queda libre');
  await st.luis.post(`/api/orders/${r.data.order.id}/discard`);
});

test('un pedido entregado y luego cobrado se cierra al cobrar', async () => {
  const o = await confirmNew({ tipo: 'MESA', mesa: 6 });
  await st.pedro.post(`/api/orders/${o.id}/prep`, { status: 'EN_PREPARACION' });
  await st.pedro.post(`/api/orders/${o.id}/prep`, { status: 'LISTO' });
  await st.luis.post(`/api/orders/${o.id}/deliver`);
  const r = await pay(o);
  assert.equal(r.status, 200);
  assert.equal(r.data.order.isOpen, false);
});

test('mozo y hornero no ven cobros ni historial; el cajero sí', async () => {
  const o = await confirmNew({ tipo: 'LLEVAR' });
  await pay(o);
  let r = await st.luis.get(`/api/orders/${o.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.order.payments, undefined);
  assert.equal(r.data.order.changes, undefined);
  assert.equal(r.data.order.payStatus, 'PAGADO');
  r = await st.pedro.get(`/api/orders/${o.id}`);
  assert.equal(r.data.order.payments, undefined);
  r = await st.pedro.get('/api/orders');
  assert.equal(r.status, 403);
  r = await st.luis.get('/api/orders');
  assert.equal(r.status, 403);
  r = await st.cajero.get(`/api/orders/${o.id}`);
  assert.equal(r.data.order.payments.length, 1);
  assert.ok(r.data.order.changes.length > 0);
});

test('el mozo no anula ni reduce un pedido ya entregado; el cajero sí puede anularlo', async () => {
  const o = await confirmNew({ tipo: 'MESA', mesa: 7 }, [['1/4 de pollo a la brasa', 2]]);
  await st.pedro.post(`/api/orders/${o.id}/prep`, { status: 'EN_PREPARACION' });
  await st.pedro.post(`/api/orders/${o.id}/prep`, { status: 'LISTO' });
  let r = await st.luis.post(`/api/orders/${o.id}/deliver`);
  const delivered = r.data.order;
  const item = delivered.items.find((i) => i.status === 'ACTIVO');

  r = await st.luis.post(`/api/orders/${o.id}/save`, {
    version: delivered.version, items: [{ id: item.id, productId: item.productId, quantity: 1, notes: '' }],
  });
  assert.equal(r.status, 403, 'no reduce lo ya entregado');
  r = await st.luis.post(`/api/orders/${o.id}/save`, { version: delivered.version, items: [] });
  assert.equal(r.status, 403, 'no elimina lo ya entregado');
  r = await st.luis.post(`/api/orders/${o.id}/annul`, { reason: 'cliente se fue' });
  assert.equal(r.status, 403);

  // Un adicional pedido después de la entrega sí se puede quitar.
  r = await st.luis.post(`/api/orders/${o.id}/save`, {
    version: delivered.version,
    items: [{ id: item.id, productId: item.productId, quantity: 2, notes: '' }, { productId: P['Chicha de morada'], quantity: 1, notes: '' }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await st.luis.post(`/api/orders/${o.id}/save`, {
    version: r.data.order.version, items: [{ id: item.id, productId: item.productId, quantity: 2, notes: '' }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));

  r = await st.cajero.post(`/api/orders/${o.id}/annul`, { reason: 'error de registro' });
  assert.equal(r.status, 200);
  assert.equal(r.data.order.prepStatus, 'ANULADO');
});

test('recuperación: el mismo error exista o no el cajero, aunque la nueva clave sea corta', async () => {
  const anon = srv.client();
  const a = await anon.post('/api/auth/recover', { username: 'ana', code: 'XXXX-XXXX', newPassword: 'abc' });
  const b = await anon.post('/api/auth/recover', { username: 'nadie', code: 'XXXX-XXXX', newPassword: 'abc' });
  assert.equal(a.status, 400);
  assert.equal(b.status, 400);
  assert.equal(a.data.error, b.data.error);
});

test('los errores de duplicado no revelan nombres internos', async () => {
  const r = await st.cajero.post('/api/users', { username: 'luis', role: 'MOZO', fullName: 'Otro Luis', password: 'temp1234' });
  assert.equal(r.status, 409);
  assert.equal(r.data.constraint, undefined);
});

test('la contraseña de confirmación tiene límite de intentos', async () => {
  let last;
  for (let i = 0; i < 11; i += 1) {
    last = await st.rosa.post('/api/auth/change-password', { currentPassword: 'mala-clave', newPassword: 'nuevaClave99' });
  }
  assert.equal(last.status, 429);
});

test('mantenimiento: restablecer la contraseña de un usuario desde la consola', async () => {
  const { resetPassword } = await import('../server/reset-password.js');
  const temp = await resetPassword(srv.db, 'pedro', srv.now());
  assert.ok(temp.length >= 10);
  const c = srv.client();
  let r = await c.post('/api/auth/login', { role: 'HORNERO', username: 'pedro', password: temp });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.mustChangePassword, true, 'debe cambiarla al ingresar');
  r = await st.pedro.get('/api/kitchen');
  assert.equal(r.status, 401, 'se cerraron sus sesiones anteriores');
  await assert.rejects(() => resetPassword(srv.db, 'nadie', srv.now()), /no existe/);
});

test('cierre: los cobrados aún en cocina se cierran; un pendiente de ayer cobrado hoy figura en el día', async () => {
  const paidInKitchen = await confirmNew({ tipo: 'MESA', mesa: 1 });
  await pay(paidInKitchen);
  const carried = await confirmNew({ tipo: 'MESA', mesa: 2 });
  await st.luis.post('/api/orders', { tipo: 'MESA', mesa: 3 }); // borrador

  let r = await st.cajero.post('/api/caja/close', {
    cashCountedCents: 0, yapeFinalCents: 0, notes: '',
    pendingAck: { reason: 'Mesa 2 paga mañana', password: 'cajera123' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.report.closing.pendingIncident.orders.map((x) => x.id), [carried.id]);

  r = await st.cajero.get(`/api/orders/${paidInKitchen.id}`);
  assert.equal(r.data.order.isOpen, false, 'el cobrado que seguía en cocina se cerró con la caja');
  assert.equal(r.data.order.prepStatus, 'ENTREGADO');

  srv.clock.offsetMs += 24 * 3600_000;
  await openCaja();
  r = await pay(carried);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await st.cajero.get('/api/orders');
  assert.ok(r.data.orders.some((x) => x.id === carried.id), 'el pedido de ayer cobrado hoy figura en el día');
});
