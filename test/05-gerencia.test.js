// Perfil GERENCIA: administra carta, precios, usuarios, auditoría e historial; el cajero solo opera la caja.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, bootstrapStaff, priceAll, login, SETUP_KEY } from './helpers.js';
import { migrate } from '../server/db.js';

let srv;
let st;
const ids = {};

before(async () => {
  srv = await startServer();
  st = await bootstrapStaff(srv);
  const r = await st.gerencia.get('/api/users');
  for (const u of r.data.users) ids[u.username] = u.id;
});
after(async () => srv.close());

test('la instalación crea la cuenta de GERENCIA, que entra con su propio perfil', async () => {
  const me = await st.gerencia.get('/api/me');
  assert.equal(me.data.user.role, 'GERENCIA');
  assert.equal(st.recoveryCodes.length, 10);
  const c = srv.client();
  let r = await c.post('/api/auth/login', { role: 'CAJERO', username: 'gina', password: 'gerencia123' });
  assert.equal(r.status, 403);
  r = await c.post('/api/auth/login', { role: 'GERENCIA', username: 'gina', password: 'gerencia123' });
  assert.equal(r.status, 200);
  r = await c.post('/api/auth/login', { role: 'ADMIN', username: 'gina', password: 'gerencia123' });
  assert.equal(r.status, 400);
  r = await srv.client().get('/api/setup/status');
  assert.equal(r.data.needsSetup, false);
  assert.equal(r.data.needsGerencia, false);
});

test('solo gerencia administra usuarios, auditoría y la carta', async () => {
  for (const c of [st.cajero, st.luis, st.pedro]) {
    assert.equal((await c.get('/api/users')).status, 403);
    assert.equal((await c.get('/api/audit')).status, 403);
    assert.equal((await c.post('/api/users', { username: 'zz', role: 'MOZO', fullName: 'Z', password: 'temp123' })).status, 403);
    assert.equal((await c.post(`/api/users/${ids.luis}/reset-password`, { tempPassword: 'hack123' })).status, 403);
    assert.equal((await c.post('/api/products', { name: 'Papas', categoryName: 'Extras', priceCents: 900 })).status, 403);
  }
  assert.equal((await st.gerencia.get('/api/users')).status, 200);
  assert.equal((await st.gerencia.get('/api/audit')).status, 200);
  assert.equal((await st.gerencia.get('/api/price-changes')).status, 200);
  const r = await st.gerencia.post('/api/products', { name: 'Papas fritas', categoryName: 'Extras', priceCents: 900 });
  assert.equal(r.status, 201);
});

test('gerencia crea al cajero y a otra cuenta de gerencia; siempre queda una gerencia activa', async () => {
  let r = await st.gerencia.post('/api/users', { username: 'beto', role: 'CAJERO', fullName: 'Beto Caja', password: 'temp123' });
  assert.equal(r.status, 201);
  r = await st.gerencia.post('/api/users', { username: 'juan', role: 'GERENCIA', fullName: 'Juan Dueño', password: 'temp123' });
  assert.equal(r.status, 201);
  const juan = r.data.user.id;
  r = await st.gerencia.post(`/api/users/${ids.gina}/active`, { active: false });
  assert.equal(r.status, 400, 'no puede desactivarse a sí misma');
  r = await st.gerencia.post(`/api/users/${juan}/active`, { active: false });
  assert.equal(r.status, 200);
  r = await st.gerencia.patch(`/api/users/${ids.gina}`, { role: 'CAJERO' });
  assert.equal(r.status, 400);
  r = await st.gerencia.post(`/api/users/${juan}/active`, { active: true });
  assert.equal(r.status, 200);
  const j = await login(srv, 'GERENCIA', 'juan', 'temp123');
  r = await j.post('/api/auth/change-password', { currentPassword: 'temp123', newPassword: 'juan1234' });
  assert.equal(r.status, 200);
  r = await j.post(`/api/users/${ids.gina}/active`, { active: false });
  assert.equal(r.status, 200, 'con otra gerencia activa sí se puede');
  r = await j.post(`/api/users/${ids.gina}/active`, { active: true });
  assert.equal(r.status, 200);
  r = await st.gerencia.get('/api/me');
  assert.equal(r.status, 401, 'al desactivarla se cerraron sus sesiones');
  st.gerencia = await login(srv, 'GERENCIA', 'gina', 'gerencia123');
});

test('la recuperación con código es solo para gerencia', async () => {
  assert.equal((await st.cajero.get('/api/auth/recovery-codes')).status, 403);
  assert.equal((await st.cajero.post('/api/auth/recovery-codes', { password: 'cajera123' })).status, 403);
  const r = await st.gerencia.get('/api/auth/recovery-codes');
  assert.equal(r.data.remaining, 10);
});

test('gerencia ve el día en vivo pero no opera la caja', async () => {
  await priceAll(st);
  let r = await st.gerencia.post('/api/caja/open', { cashInitialCents: 0, yapeInitialCents: 0 });
  assert.equal(r.status, 403);
  r = await st.cajero.post('/api/caja/open', { cashInitialCents: 5000, yapeInitialCents: 0 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const sid = r.data.session.id;
  r = await st.gerencia.get('/api/reports/today');
  assert.equal(r.status, 200);
  assert.equal(r.data.report.session.id, sid);
  r = await st.gerencia.get('/api/caja/current');
  assert.equal(r.data.session.id, sid);
  assert.equal(r.data.todaySessionId, sid);
  r = await st.gerencia.get(`/api/caja/sessions/${sid}`);
  assert.equal(r.status, 200);
  for (const [method, path, body] of [
    ['post', '/api/caja/movements', { direction: 'SALIDA', methodKind: 'EFECTIVO', amountCents: 100, reason: 'x' }],
    ['get', '/api/caja/close-preview'],
    ['post', '/api/caja/close', { cashCountedCents: 0, yapeFinalCents: 0 }],
    ['get', '/api/orders'],
  ]) {
    r = await st.gerencia[method](path, body);
    assert.equal(r.status, 403, `${method} ${path}`);
  }
});

test('el cajero puede marcar agotado, pero no cambiar el precio al reactivar', async () => {
  const cat = await st.gerencia.get('/api/catalog');
  const papas = cat.data.products.find((p) => p.name === 'Papas fritas');
  let r = await st.cajero.patch(`/api/products/${papas.id}`, { active: false });
  assert.equal(r.status, 200);
  assert.equal(r.data.product.active, false);
  r = await st.cajero.patch(`/api/products/${papas.id}`, { active: true, priceCents: 1 });
  assert.equal(r.status, 403, 'junto con el estado no puede cambiar el precio');
  r = await st.cajero.patch(`/api/products/${papas.id}`, { active: true, descripcion: 'x' });
  assert.equal(r.status, 403, 'solo el campo de disponibilidad');
  r = await st.cajero.patch(`/api/products/${papas.id}`, { active: true });
  assert.equal(r.status, 200);
});

test('sistema ya instalado sin gerencia: se crea con la clave de instalación, una sola vez', async () => {
  const s2 = await startServer();
  try {
    // Simula una base anterior: restricción vieja de perfiles y un cajero instalado.
    await s2.db.exec(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('MOZO','HORNERO','CAJERO'))`);
    await s2.db.query(`INSERT INTO users (username, full_name, role, password_hash) VALUES ('ana', 'Ana Caja', 'CAJERO', 'x')`);
    await s2.db.query(`INSERT INTO app_meta (key, value) VALUES ('setup_done', 'antes')`);
    await migrate(s2.db);

    const anon = s2.client();
    let r = await anon.get('/api/setup/status');
    assert.equal(r.data.needsSetup, false, 'el personal sigue ingresando con normalidad');
    assert.equal(r.data.needsGerencia, true, 'el ingreso ofrece crear la cuenta de gerencia');
    const c = await login(s2, 'CAJERO', 'ana', 'x').catch((e) => e);
    assert.match(String(c.message), /401/, 'el login sigue funcionando (credenciales malas → 401)');
    r = await anon.post('/api/setup', { setupKey: 'mala', fullName: 'Gina', username: 'gina', password: 'gerencia123' });
    assert.equal(r.status, 403);
    const g = s2.client();
    r = await g.post('/api/setup', { setupKey: SETUP_KEY, fullName: 'Gina Gerente', username: 'gina', password: 'gerencia123' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.user.role, 'GERENCIA');
    r = await anon.post('/api/setup', { setupKey: SETUP_KEY, fullName: 'Otra', username: 'otra', password: 'gerencia123' });
    assert.equal(r.status, 409);
    r = await anon.get('/api/setup/status');
    assert.equal(r.data.needsGerencia, false);
    r = await g.get('/api/users');
    assert.deepEqual(r.data.users.map((u) => u.username).sort(), ['ana', 'gina'], 'los datos anteriores se conservan');
  } finally {
    await s2.close();
  }
});
