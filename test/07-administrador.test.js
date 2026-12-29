// ADMIN: entra a los cuatro perfiles, solo nace desde la consola y gerencia no puede cambiarlo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, bootstrapStaff, priceAll, login } from './helpers.js';
import { createAdmin } from '../server/create-admin.js';
import { migrate } from '../server/db.js';

let srv;
let st;
let admin;
let adminId;

before(async () => {
  srv = await startServer();
  st = await bootstrapStaff(srv);
  await priceAll(st);
});
after(async () => srv.close());

test('se crea desde la consola, con clave temporal, y queda en la auditoría', async () => {
  const temp = await createAdmin(srv.db, 'patrick', 'Patrick Prueba');
  await assert.rejects(createAdmin(srv.db, 'patrick', 'Otro'), /ya existe/);
  admin = await login(srv, 'ADMIN', 'patrick', temp);
  assert.equal((await admin.get('/api/users')).status, 403, 'primero cambia la clave');
  assert.equal((await admin.post('/api/auth/change-password', { currentPassword: temp, newPassword: 'nueva-clave-1' })).status, 200);
  const { users } = (await admin.get('/api/users')).data;
  adminId = users.find((u) => u.username === 'patrick').id;
  assert.equal(users.find((u) => u.id === adminId).role, 'ADMIN');
  const { entries } = (await st.gerencia.get('/api/audit')).data;
  assert.ok(entries.some((e) => e.action === 'USER_CREATE' && e.details.via === 'consola'));
});

test('hace el recorrido completo: caja, pedido, cocina, cobro y gerencia', async () => {
  const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.data)); return r.data; };
  ok(await admin.post('/api/caja/open', { cashInitialCents: 1000, yapeInitialCents: 0 }), 201);
  const { products } = ok(await admin.get('/api/catalog'));
  const p = products.find((x) => x.priceCents > 0);
  let { order } = ok(await admin.post('/api/orders', { tipo: 'MESA', mesa: 3 }), 201);
  ({ order } = ok(await admin.post(`/api/orders/${order.id}/save`, { version: order.version, notes: '', confirm: true, items: [{ productId: p.id, quantity: 1 }] })));
  assert.ok(order.payments, 've los cobros, como el cajero');
  ok(await admin.get('/api/kitchen'));
  const ses = ok(await admin.get('/api/caja/current')).session;
  ok(await admin.get(`/api/caja/sessions/${ses.id}`));
  ok(await admin.get('/api/audit'));
  ok(await admin.get('/api/auth/recovery-codes'));
});

test('gerencia lo ve pero no lo cambia, y nadie se vuelve administrador desde la web', async () => {
  const g = st.gerencia;
  assert.equal((await g.post(`/api/users/${adminId}/reset-password`, { tempPassword: 'hack1234' })).status, 403);
  assert.equal((await g.post(`/api/users/${adminId}/active`, { active: false })).status, 403);
  assert.equal((await g.patch(`/api/users/${adminId}`, { role: 'MOZO' })).status, 403);
  assert.equal((await g.post('/api/users', { username: 'otro', fullName: 'Otro', role: 'ADMIN', password: 'temp1234' })).status, 400);
  const luis = (await g.get('/api/users')).data.users.find((u) => u.username === 'luis');
  assert.equal((await g.patch(`/api/users/${luis.id}`, { role: 'ADMIN' })).status, 400);
  assert.equal((await srv.client().post('/api/auth/login', { role: 'ADMIN', username: 'gina', password: 'gerencia123' })).status, 403);
  assert.equal((await admin.patch(`/api/users/${adminId}`, { role: 'MOZO' })).status, 400, 'ni él mismo cambia su perfil');
});

test('el administrador restablece la clave de gerencia', async () => {
  const gina = (await admin.get('/api/users')).data.users.find((u) => u.username === 'gina');
  assert.equal((await admin.post(`/api/users/${gina.id}/reset-password`, { tempPassword: 'temporal-1' })).status, 200);
  await login(srv, 'GERENCIA', 'gina', 'temporal-1');
});

test('ascender: convierte una cuenta existente, pero no la única gerencia', async () => {
  await assert.rejects(createAdmin(srv.db, 'gina', null, { promote: true }), /única cuenta de gerencia/);
  await createAdmin(srv.db, 'rosa', null, { promote: true });
  await login(srv, 'ADMIN', 'rosa', 'rosa1234');
});

test('una base con la restricción anterior acepta ADMIN al actualizar', async () => {
  const s2 = await startServer();
  try {
    await s2.db.exec("ALTER TABLE users DROP CONSTRAINT users_role_check; ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('MOZO','HORNERO','CAJERO','GERENCIA'));");
    await migrate(s2.db);
    await migrate(s2.db);
    await createAdmin(s2.db, 'patrick', 'Patrick Prueba');
  } finally {
    await s2.close();
  }
});
