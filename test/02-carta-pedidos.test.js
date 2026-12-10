import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, bootstrapStaff } from './helpers.js';

let srv;
let st;
const P = {};
const O = {};

before(async () => {
  srv = await startServer();
  st = await bootstrapStaff(srv);
});
after(async () => srv.close());

const byName = (list, name) => list.find((x) => x.name === name);

test('S2 carta inicial: pollos (1/4, 1/2, entero), bebidas y medios de pago', async () => {
  const r = await st.luis.get('/api/catalog');
  assert.equal(r.status, 200);
  const names = r.data.products.map((p) => p.name);
  for (const n of ['1/4 de pollo a la brasa', '1/2 pollo a la brasa', 'Pollo entero a la brasa', 'Chicha de morada',
    'Limonada frozen', 'Limonada de hierba luisa', 'Maracuyá', 'Aguaymanto']) {
    assert.ok(names.includes(n), `falta ${n}`);
  }
  assert.equal(byName(r.data.products, '1/4 de pollo a la brasa').priceCents, 1250);
  assert.equal(byName(r.data.products, '1/2 pollo a la brasa').priceCents, null);
  assert.deepEqual(r.data.paymentMethods.map((m) => m.kind), ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA']);
  for (const p of r.data.products) P[p.name] = p.id;
});

test('S2 solo el cajero agrega platos a la carta, sin límite', async () => {
  let r = await st.luis.post('/api/products', { name: 'Arroz chaufa', categoryName: 'Platos', priceCents: 1800 });
  assert.equal(r.status, 403);
  r = await st.cajero.post('/api/products', { name: 'Arroz chaufa', categoryName: 'Platos', priceCents: 1800 });
  assert.equal(r.status, 201);
  assert.equal(r.data.product.categoryName, 'Platos');
  P['Arroz chaufa'] = r.data.product.id;
  for (let i = 1; i <= 30; i += 1) {
    const x = await st.cajero.post('/api/products', { name: `Plato extra ${i}`, categoryName: 'Platos', priceCents: 1000 + i });
    assert.equal(x.status, 201);
  }
  r = await st.cajero.post('/api/products', { name: 'arroz CHAUFA', categoryName: 'Platos', priceCents: 1800 });
  assert.equal(r.status, 409);
  r = await st.cajero.get('/api/catalog');
  assert.ok(r.data.products.length >= 39);
});

test('S2 sin caja abierta no se registran pedidos', async () => {
  const r = await st.luis.post('/api/orders', { tipo: 'MESA', mesa: 1 });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'CAJA_CERRADA');
});

test('S2 la apertura exige precio para cada producto activo', async () => {
  let r = await st.luis.post('/api/caja/open', { cashInitialCents: 0, yapeInitialCents: 0, prices: [] });
  assert.equal(r.status, 403);
  r = await st.cajero.post('/api/caja/open', { cashInitialCents: 10000, yapeInitialCents: 5000, prices: [] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /1\/2 pollo a la brasa/);
});

test('S2 apertura con precios del día: registra cambios y no se duplica', async () => {
  const prices = [
    { productId: P['1/4 de pollo a la brasa'], priceCents: 1300, active: true },
    { productId: P['1/2 pollo a la brasa'], priceCents: 2500, active: true },
    { productId: P['Pollo entero a la brasa'], priceCents: 4800, active: true },
    { productId: P['Chicha de morada'], priceCents: 500, active: true },
    { productId: P['Limonada frozen'], priceCents: 700, active: true },
    { productId: P['Limonada de hierba luisa'], priceCents: 600, active: true },
    { productId: P['Maracuyá'], priceCents: 600, active: true },
    { productId: P.Aguaymanto, priceCents: null, active: false },
  ];
  let r = await st.cajero.post('/api/caja/open', { cashInitialCents: 10000, yapeInitialCents: 5000, prices });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.session.cashInitialCents, 10000);
  assert.equal(r.data.session.openedBy.name, 'Ana Caja');
  assert.ok(!r.data.session.prices.some((p) => p.name === 'Aguaymanto'));
  assert.equal(byName(r.data.session.prices, '1/4 de pollo a la brasa').priceCents, 1300);

  r = await st.cajero.post('/api/caja/open', { cashInitialCents: 1, yapeInitialCents: 1, prices });
  assert.equal(r.status, 409);

  r = await st.cajero.get(`/api/products/${P['1/4 de pollo a la brasa']}/price-history`);
  assert.equal(r.data.changes[0].context, 'APERTURA');
  assert.equal(r.data.changes[0].oldPriceCents, 1250);
  assert.equal(r.data.changes[0].newPriceCents, 1300);
  assert.equal(r.data.changes[0].userName, 'Ana Caja');

  r = await st.luis.get('/api/caja/current');
  assert.equal(r.data.todayStatus, 'ABIERTA');
  assert.ok(r.data.session.id);
});

test('S3 mesa: borrador libre, una mesa = un pedido, confirmar asigna correlativo', async () => {
  let r = await st.luis.post('/api/orders', { tipo: 'MESA', mesa: 3 });
  assert.equal(r.status, 201);
  const o = r.data.order;
  assert.equal(o.prepStatus, 'BORRADOR');
  assert.equal(o.numero, null);

  r = await st.rosa.post('/api/orders', { tipo: 'MESA', mesa: 3 });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'MESA_OCUPADA');
  assert.equal(r.data.orderId, o.id);
  r = await st.luis.post('/api/orders', { tipo: 'MESA', mesa: 9 });
  assert.equal(r.status, 400);

  r = await st.luis.post(`/api/orders/${o.id}/save`, {
    version: o.version,
    items: [{ productId: P.Aguaymanto, quantity: 1 }],
    notes: '',
  });
  assert.equal(r.status, 400, 'producto desactivado no se vende');

  r = await st.luis.post(`/api/orders/${o.id}/save`, {
    version: o.version,
    notes: 'Cliente apurado',
    items: [
      { productId: P['1/4 de pollo a la brasa'], quantity: 2, notes: 'sin ensalada' },
      { productId: P['Chicha de morada'], quantity: 1 },
    ],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let d = r.data.order;
  assert.equal(d.totalCents, 3100);
  assert.equal(d.numero, null);
  assert.equal(d.prepStatus, 'BORRADOR');

  r = await st.pedro.get('/api/kitchen');
  assert.ok(!r.data.orders.some((x) => x.id === o.id), 'el borrador no va a cocina');

  r = await st.luis.post(`/api/orders/${o.id}/save`, {
    version: d.version,
    notes: d.notes,
    items: d.items.filter((i) => i.status === 'ACTIVO').map((i) => ({ id: i.id, productId: i.productId, quantity: i.quantity, notes: i.notes })),
    confirm: true,
  });
  assert.equal(r.status, 200);
  d = r.data.order;
  assert.equal(d.numero, 1);
  assert.equal(d.prepStatus, 'RECIBIDO');
  assert.equal(d.payStatus, 'PENDIENTE');
  assert.equal(d.confirmedBy.name, 'Luis Mozo');
  assert.ok(d.confirmedAt);
  O.mesa3 = d;

  r = await st.pedro.get('/api/kitchen');
  const k = r.data.orders.find((x) => x.id === o.id);
  assert.ok(k, 'aparece en cocina');
  assert.equal(k.label, 'Mesa 3');
  assert.equal(k.items.length, 2);

  r = await st.cajero.get('/api/orders/open');
  const c = r.data.orders.find((x) => x.id === o.id);
  assert.equal(c.payStatus, 'PENDIENTE');
  assert.equal(c.totalCents, 3100);
});

async function confirmNew(mozo, body, items) {
  const c = await mozo.post('/api/orders', body);
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const r = await mozo.post(`/api/orders/${c.data.order.id}/save`, {
    version: c.data.order.version, notes: '', items, confirm: true,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.order;
}

test('S3 para llevar: correlativo propio y sin ocupar mesa', async () => {
  const a = await confirmNew(st.rosa, { tipo: 'LLEVAR' }, [{ productId: P['1/2 pollo a la brasa'], quantity: 1 }]);
  assert.equal(a.llevarNumero, 1);
  assert.equal(a.numero, 2);
  assert.equal(a.mesa, null);
  assert.equal(a.label, 'Para llevar #1');
  const b = await confirmNew(st.rosa, { tipo: 'LLEVAR' }, [{ productId: P['Limonada frozen'], quantity: 2 }]);
  assert.equal(b.llevarNumero, 2);
  assert.equal(b.numero, 3);
  O.llevar1 = a;
  O.llevar2 = b;
});

test('S3 cambio de precio en la jornada: lo anterior conserva su precio', async () => {
  let r = await st.cajero.patch(`/api/products/${P['1/4 de pollo a la brasa']}`, { priceCents: 1400 });
  assert.equal(r.status, 200);
  r = await st.cajero.get(`/api/products/${P['1/4 de pollo a la brasa']}/price-history`);
  assert.equal(r.data.changes[0].context, 'JORNADA');
  assert.equal(r.data.changes[0].oldPriceCents, 1300);

  r = await st.luis.get(`/api/orders/${O.mesa3.id}`);
  const o = r.data.order;
  assert.ok(o.items.filter((i) => i.productName === '1/4 de pollo a la brasa').every((i) => i.unitPriceCents === 1300));

  const items = o.items.filter((i) => i.status === 'ACTIVO').map((i) => ({ id: i.id, productId: i.productId, quantity: i.quantity }));
  items.push({ productId: P['1/4 de pollo a la brasa'], quantity: 1 });
  r = await st.luis.post(`/api/orders/${o.id}/save`, { version: o.version, notes: o.notes, items });
  assert.equal(r.status, 200);
  const added = r.data.order.items.find((i) => i.isAdditional);
  assert.equal(added.unitPriceCents, 1400);
  assert.equal(r.data.order.totalCents, 3100 + 1400);
  O.mesa3 = r.data.order;
});

test('S3 modificar un pedido enviado deja registro y avisa a cocina', async () => {
  const o = O.mesa3;
  const cuarto = o.items.find((i) => i.productName === '1/4 de pollo a la brasa' && !i.isAdditional);
  const extra = o.items.find((i) => i.isAdditional);
  // Baja el 1/4 de 2 a 1 y quita la chicha.
  let r = await st.rosa.post(`/api/orders/${o.id}/save`, {
    version: o.version,
    notes: o.notes,
    items: [
      { id: cuarto.id, productId: cuarto.productId, quantity: 1 },
      { id: extra.id, productId: extra.productId, quantity: 1 },
    ],
  });
  assert.equal(r.status, 200);
  const d = r.data.order;
  assert.equal(d.totalCents, 1300 + 1400);
  assert.equal(d.hasUpdates, true);

  r = await st.cajero.get(`/api/orders/${o.id}`);
  const ch = r.data.order.changes;
  const types = ch.map((c) => c.type);
  for (const t of ['CONFIRMADO', 'ADICIONAL', 'CANTIDAD', 'ELIMINADO']) assert.ok(types.includes(t), `falta ${t}`);
  const qty = ch.find((c) => c.type === 'CANTIDAD');
  assert.equal(qty.qtyBefore, 2);
  assert.equal(qty.qtyAfter, 1);
  assert.equal(qty.userName, 'Rosa Moza');
  assert.equal(qty.productName, '1/4 de pollo a la brasa');
  assert.ok(qty.createdAt);
  const del = ch.find((c) => c.type === 'ELIMINADO');
  assert.equal(del.productName, 'Chicha de morada');
  assert.equal(del.qtyBefore, 1);
  assert.equal(del.qtyAfter, 0);

  r = await st.pedro.get('/api/kitchen');
  const k = r.data.orders.find((x) => x.id === o.id);
  assert.ok(k.items.some((i) => i.status === 'CANCELADO' && i.productName === 'Chicha de morada'));
  assert.ok(k.pendingChanges.length >= 2);
  assert.equal(k.hasUpdates, true);

  r = await st.pedro.post(`/api/orders/${o.id}/seen`);
  assert.equal(r.status, 200);
  assert.equal(r.data.order.hasUpdates, false);
  O.mesa3 = r.data.order;
});

test('S3 una versión desactualizada no sobrescribe cambios de otro mozo', async () => {
  const r = await st.luis.post(`/api/orders/${O.mesa3.id}/save`, { version: 1, notes: '', items: [] });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'VERSION_CONFLICT');
});

test('S3 cocina: estados en orden, solo hornero; entregado lo marca el mozo', async () => {
  const id = O.mesa3.id;
  let r = await st.luis.post(`/api/orders/${id}/prep`, { status: 'EN_PREPARACION' });
  assert.equal(r.status, 403);
  r = await st.pedro.post(`/api/orders/${O.llevar1.id}/prep`, { status: 'LISTO' });
  assert.equal(r.status, 400, 'no se salta estados');
  r = await st.pedro.post(`/api/orders/${id}/prep`, { status: 'EN_PREPARACION' });
  assert.equal(r.status, 200);
  r = await st.pedro.post(`/api/orders/${id}/prep`, { status: 'LISTO' });
  assert.equal(r.data.order.prepStatus, 'LISTO');
  r = await st.pedro.get('/api/kitchen');
  assert.ok(r.data.orders.some((x) => x.id === id && x.prepStatus === 'LISTO'), 'los listos no desaparecen solos');

  r = await st.luis.post(`/api/orders/${id}/deliver`);
  assert.equal(r.data.order.prepStatus, 'ENTREGADO');
  assert.equal(r.data.order.payStatus, 'PENDIENTE', 'entregado no significa pagado');

  const o = r.data.order;
  const items = o.items.filter((i) => i.status === 'ACTIVO').map((i) => ({ id: i.id, productId: i.productId, quantity: i.quantity }));
  items.push({ productId: P['Maracuyá'], quantity: 2, notes: 'con hielo' });
  r = await st.luis.post(`/api/orders/${id}/save`, { version: o.version, notes: o.notes, items });
  assert.equal(r.data.order.prepStatus, 'RECIBIDO', 'vuelve a cocina por el adicional');
  assert.equal(r.data.order.hasUpdates, true);
  O.mesa3 = r.data.order;
});

test('S3 solicitar la cuenta', async () => {
  const r = await st.luis.post(`/api/orders/${O.mesa3.id}/request-bill`);
  assert.equal(r.status, 200);
  assert.ok(r.data.order.billRequestedAt);
});

test('S3 descartar borrador y anular pedido enviado', async () => {
  let r = await st.rosa.post('/api/orders', { tipo: 'MESA', mesa: 5 });
  const draft = r.data.order;
  r = await st.rosa.post(`/api/orders/${draft.id}/discard`, { version: draft.version });
  assert.equal(r.status, 200);
  assert.equal(r.data.order.isOpen, false);
  r = await st.rosa.post('/api/orders', { tipo: 'MESA', mesa: 5 });
  assert.equal(r.status, 201, 'la mesa quedó libre');
  await st.rosa.post(`/api/orders/${r.data.order.id}/discard`, { version: r.data.order.version });

  r = await st.rosa.post(`/api/orders/${O.llevar2.id}/annul`, { reason: '' });
  assert.equal(r.status, 400);
  r = await st.rosa.post(`/api/orders/${O.llevar2.id}/annul`, { reason: 'El cliente se fue' });
  assert.equal(r.status, 200);
  assert.equal(r.data.order.prepStatus, 'ANULADO');
  assert.equal(r.data.order.totalCents, 0);
  r = await st.pedro.get('/api/kitchen');
  const k = r.data.orders.find((x) => x.id === O.llevar2.id);
  assert.ok(k && k.prepStatus === 'ANULADO', 'cocina ve el aviso de anulación');
  await st.pedro.post(`/api/orders/${O.llevar2.id}/seen`);
  r = await st.pedro.get('/api/kitchen');
  assert.ok(!r.data.orders.some((x) => x.id === O.llevar2.id));
});

test('S3 tiempo real: un cambio en un pedido emite un evento', async () => {
  const ac = new AbortController();
  const res = await fetch(`${srv.base}/api/events`, { headers: { cookie: st.pedro.cookie }, signal: ac.signal });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const got = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return false;
      buffer += decoder.decode(value);
      if (buffer.includes('event: orders')) return true;
    }
  })();
  await new Promise((r) => setTimeout(r, 50));
  await st.luis.post(`/api/orders/${O.mesa3.id}/request-bill`);
  const timeout = new Promise((r) => setTimeout(() => r(false), 3000));
  const ok = await Promise.race([got, timeout]);
  ac.abort();
  assert.equal(ok, true);
});
