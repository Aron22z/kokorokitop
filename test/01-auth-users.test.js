import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, login, SETUP_KEY } from './helpers.js';

let srv;
let gerencia;
let codes;
const ids = {};

before(async () => {
  srv = await startServer();
  gerencia = srv.client();
});
after(async () => srv.close());

test('S0 instalación: exige clave y crea la cuenta de gerencia con códigos de recuperación', async () => {
  const anon = srv.client();
  let r = await anon.get('/api/setup/status');
  assert.equal(r.status, 200);
  assert.equal(r.data.needsSetup, true);
  assert.equal(r.data.needsGerencia, true);

  r = await anon.post('/api/setup', { setupKey: 'mala', fullName: 'Ana Caja', username: 'ana', password: 'cajera123' });
  assert.equal(r.status, 403);

  r = await gerencia.post('/api/setup', { setupKey: SETUP_KEY, fullName: 'Ana Caja', username: 'Ana', password: 'cajera123' });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.role, 'GERENCIA');
  assert.equal(r.data.user.username, 'ana');
  assert.equal(r.data.recoveryCodes.length, 10);
  codes = r.data.recoveryCodes;

  r = await anon.post('/api/setup', { setupKey: SETUP_KEY, fullName: 'Otro', username: 'otro', password: 'cajera123' });
  assert.equal(r.status, 409);
  r = await anon.get('/api/setup/status');
  assert.equal(r.data.needsSetup, false);

  r = await gerencia.get('/api/me');
  assert.equal(r.status, 200);
  assert.equal(r.data.user.username, 'ana');
});

test('S0 las contraseñas y los códigos se guardan con hash, nunca en texto', async () => {
  const { rows } = await srv.db.query('SELECT password_hash FROM users');
  assert.match(rows[0].password_hash, /^scrypt\$/);
  assert.ok(!rows[0].password_hash.includes('cajera123'));
  const rc = await srv.db.query('SELECT code_hash FROM recovery_codes');
  assert.equal(rc.rows.length, 10);
  assert.ok(rc.rows.every((x) => !codes.includes(x.code_hash)));
});

test('S0 login por perfil: el perfil elegido debe coincidir con el del usuario', async () => {
  const c = srv.client();
  let r = await c.post('/api/auth/login', { role: 'GERENCIA', username: 'ana', password: 'incorrecta' });
  assert.equal(r.status, 401);
  r = await c.post('/api/auth/login', { role: 'MOZO', username: 'ana', password: 'cajera123' });
  assert.equal(r.status, 403);
  r = await c.post('/api/auth/login', { role: 'GERENCIA', username: 'ANA', password: 'cajera123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.fullName, 'Ana Caja');
  r = await c.post('/api/auth/logout');
  assert.equal(r.status, 200);
  r = await c.get('/api/me');
  assert.equal(r.status, 401);
});

test('S0 sin sesión no hay acceso y se exige la cabecera anti-CSRF', async () => {
  const anon = srv.client();
  let r = await anon.get('/api/users');
  assert.equal(r.status, 401);
  r = await anon.post('/api/auth/login', { role: 'GERENCIA', username: 'ana', password: 'cajera123' }, { csrf: false });
  assert.equal(r.status, 403);
});

test('S1 gerencia crea mozo y hornero; deben cambiar la contraseña al ingresar', async () => {
  let r = await gerencia.post('/api/users', { username: 'luis', role: 'MOZO', fullName: 'Luis Mozo', password: 'temp123' });
  assert.equal(r.status, 201);
  ids.luis = r.data.user.id;
  r = await gerencia.post('/api/users', { username: 'pedro', role: 'HORNERO', fullName: 'Pedro Horno', password: 'temp123' });
  assert.equal(r.status, 201);
  ids.pedro = r.data.user.id;

  r = await gerencia.post('/api/users', { username: 'Luis', role: 'MOZO', fullName: 'Duplicado', password: 'temp123' });
  assert.equal(r.status, 409);
  r = await gerencia.post('/api/users', { username: 'x', role: 'MOZO', fullName: 'Corta', password: '123' });
  assert.equal(r.status, 400);
  r = await gerencia.post('/api/users', { username: 'admin2', role: 'ADMIN', fullName: 'No', password: 'temp123' });
  assert.equal(r.status, 400);

  const mozo = await login(srv, 'MOZO', 'luis', 'temp123');
  r = await mozo.get('/api/me');
  assert.equal(r.data.user.mustChangePassword, true);
  r = await mozo.get('/api/caja/current');
  assert.equal(r.status, 403);
  assert.equal(r.data.code, 'MUST_CHANGE_PASSWORD');

  r = await mozo.post('/api/auth/change-password', { currentPassword: 'mala', newPassword: 'luis1234' });
  assert.equal(r.status, 400);
  r = await mozo.post('/api/auth/change-password', { currentPassword: 'temp123', newPassword: 'temp123' });
  assert.equal(r.status, 400);
  r = await mozo.post('/api/auth/change-password', { currentPassword: 'temp123', newPassword: 'luis1234' });
  assert.equal(r.status, 200);
  r = await mozo.get('/api/caja/current');
  assert.equal(r.status, 200);
});

test('S1 el mozo y el hornero no administran usuarios', async () => {
  const mozo = await login(srv, 'MOZO', 'luis', 'luis1234');
  let r = await mozo.get('/api/users');
  assert.equal(r.status, 403);
  r = await mozo.post('/api/users', { username: 'z', role: 'MOZO', fullName: 'Z', password: 'temp123' });
  assert.equal(r.status, 403);
  r = await mozo.post(`/api/users/${ids.pedro}/reset-password`, { tempPassword: 'hack123' });
  assert.equal(r.status, 403);
});

test('S1 restablecer contraseña revoca sesiones y obliga a cambiarla', async () => {
  const mozo = await login(srv, 'MOZO', 'luis', 'luis1234');
  let r = await gerencia.post(`/api/users/${ids.luis}/reset-password`, { tempPassword: 'nueva12' });
  assert.equal(r.status, 200);
  r = await mozo.get('/api/me');
  assert.equal(r.status, 401);
  const again = await login(srv, 'MOZO', 'luis', 'nueva12');
  r = await again.get('/api/me');
  assert.equal(r.data.user.mustChangePassword, true);
  r = await again.post('/api/auth/change-password', { currentPassword: 'nueva12', newPassword: 'luis1234' });
  assert.equal(r.status, 200);
});

test('S1 desactivar usuarios: sin ingreso, sin auto-desactivarse, siempre queda una gerencia', async () => {
  let r = await gerencia.post(`/api/users/${ids.pedro}/active`, { active: false });
  assert.equal(r.status, 200);
  const c = srv.client();
  r = await c.post('/api/auth/login', { role: 'HORNERO', username: 'pedro', password: 'temp123' });
  assert.equal(r.status, 403);

  const me = await gerencia.get('/api/me');
  r = await gerencia.post(`/api/users/${me.data.user.id}/active`, { active: false });
  assert.equal(r.status, 400);
  r = await gerencia.patch(`/api/users/${me.data.user.id}`, { role: 'MOZO' });
  assert.equal(r.status, 400);

  r = await gerencia.post(`/api/users/${ids.pedro}/active`, { active: true });
  assert.equal(r.status, 200);
  r = await c.post('/api/auth/login', { role: 'HORNERO', username: 'pedro', password: 'temp123' });
  assert.equal(r.status, 200);
});

test('S1 modificar datos y listar usuarios', async () => {
  let r = await gerencia.patch(`/api/users/${ids.pedro}`, { fullName: 'Pedro Hornero' });
  assert.equal(r.status, 200);
  r = await gerencia.get('/api/users');
  assert.equal(r.status, 200);
  const pedro = r.data.users.find((u) => u.id === ids.pedro);
  assert.equal(pedro.fullName, 'Pedro Hornero');
  assert.equal(pedro.role, 'HORNERO');
  assert.ok(!('passwordHash' in pedro) && !('password_hash' in pedro));
});

test('S1 recuperación de gerencia con código de un solo uso', async () => {
  const anon = srv.client();
  let r = await anon.post('/api/auth/recover', { username: 'luis', code: codes[0], newPassword: 'robado1' });
  assert.equal(r.status, 400);
  r = await anon.post('/api/auth/recover', { username: 'ana', code: codes[0], newPassword: 'otra1234' });
  assert.equal(r.status, 200);
  r = await anon.post('/api/auth/recover', { username: 'ana', code: codes[0], newPassword: 'otra5678' });
  assert.equal(r.status, 400);
  // la sesión anterior de gerencia quedó revocada
  r = await gerencia.get('/api/me');
  assert.equal(r.status, 401);
  gerencia = await login(srv, 'GERENCIA', 'ana', 'otra1234');
});

test('S1 regenerar códigos de recuperación exige la contraseña', async () => {
  let r = await gerencia.post('/api/auth/recovery-codes', { password: 'mala' });
  assert.equal(r.status, 400);
  r = await gerencia.post('/api/auth/recovery-codes', { password: 'otra1234' });
  assert.equal(r.status, 200);
  assert.equal(r.data.recoveryCodes.length, 10);
  const anon = srv.client();
  r = await anon.post('/api/auth/recover', { username: 'ana', code: codes[1], newPassword: 'zzz12345' });
  assert.equal(r.status, 400);
  r = await gerencia.get('/api/auth/recovery-codes');
  assert.equal(r.data.remaining, 10);
});

test('S1 la auditoría registra accesos y administración de usuarios', async () => {
  const r = await gerencia.get('/api/audit?limit=200');
  assert.equal(r.status, 200);
  const actions = new Set(r.data.entries.map((e) => e.action));
  for (const a of ['SETUP', 'LOGIN', 'USER_CREATE', 'PASSWORD_RESET', 'USER_DEACTIVATE', 'USER_ACTIVATE', 'PASSWORD_CHANGE', 'PASSWORD_RECOVER', 'RECOVERY_CODES_REGENERATE']) {
    assert.ok(actions.has(a), `falta ${a}`);
  }
});
