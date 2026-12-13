import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { createDb, migrate } from '../server/db.js';
import { seed } from '../server/seed.js';

export const SETUP_KEY = 'TEST-SETUP-KEY';

/** Levanta la app completa con PGlite en memoria y un reloj controlable. */
export async function startServer() {
  const db = await createDb({ url: '', dataDir: null });
  await migrate(db);
  await seed(db);
  const clock = { offsetMs: 0 };
  const now = () => new Date(Date.now() + clock.offsetMs);
  const ctx = createApp({ db, setupKey: SETUP_KEY, now, production: false });
  const server = ctx.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    db,
    base,
    clock,
    now,
    client: () => makeClient(base),
    async close() {
      ctx.bus.closeAll();
      server.closeAllConnections?.();
      server.close();
      await db.close();
    },
  };
}

export function makeClient(base) {
  let cookie = '';
  async function req(method, path, body, { csrf = true } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (csrf) headers['x-requested-with'] = 'kokorokito';
    if (cookie) headers.cookie = cookie;
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx);
      const val = pair.slice(idx + 1);
      if (name === 'kk_session') cookie = val ? `kk_session=${val}` : '';
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }
  return {
    get: (p) => req('GET', p),
    post: (p, b = {}, o) => req('POST', p, b, o),
    patch: (p, b = {}) => req('PATCH', p, b),
    get cookie() {
      return cookie;
    },
  };
}

/** Inicia sesión con el perfil indicado; falla la prueba si no responde 200. */
export async function login(srv, role, username, password) {
  const c = srv.client();
  const r = await c.post('/api/auth/login', { role, username, password });
  if (r.status !== 200) throw new Error(`login ${username} → ${r.status} ${JSON.stringify(r.data)}`);
  return c;
}

/**
 * Instala el sistema (la instalación crea la cuenta de GERENCIA) y gerencia deja creados
 * un cajero, dos mozos y un hornero listos para usar.
 */
export async function bootstrapStaff(srv) {
  const gerencia = srv.client();
  const s = await gerencia.post('/api/setup', {
    setupKey: SETUP_KEY, fullName: 'Gina Gerente', username: 'gina', password: 'gerencia123',
  });
  if (s.status !== 201) throw new Error(`setup → ${s.status} ${JSON.stringify(s.data)}`);
  const staff = { gerencia, recoveryCodes: s.data.recoveryCodes };
  for (const [username, role, fullName, key, password] of [
    ['ana', 'CAJERO', 'Ana Caja', 'cajero', 'cajera123'],
    ['luis', 'MOZO', 'Luis Mozo'],
    ['rosa', 'MOZO', 'Rosa Moza'],
    ['pedro', 'HORNERO', 'Pedro Horno'],
  ]) {
    const r = await gerencia.post('/api/users', { username, role, fullName, password: 'temp123' });
    if (r.status !== 201) throw new Error(`crear ${username} → ${r.status}`);
    const c = await login(srv, role, username, 'temp123');
    const ch = await c.post('/api/auth/change-password', { currentPassword: 'temp123', newPassword: password ?? `${username}1234` });
    if (ch.status !== 200) throw new Error(`cambiar clave ${username} → ${ch.status}`);
    staff[key ?? username] = c;
  }
  return staff;
}

/** Gerencia fija los precios (en céntimos) por nombre de producto. */
export async function setPrices(st, prices) {
  const cat = await st.gerencia.get('/api/catalog');
  for (const [name, priceCents] of Object.entries(prices)) {
    const p = cat.data.products.find((x) => x.name === name);
    if (!p) throw new Error(`no existe el producto ${name}`);
    const r = await st.gerencia.patch(`/api/products/${p.id}`, { priceCents });
    if (r.status !== 200) throw new Error(`precio ${name} → ${r.status} ${JSON.stringify(r.data)}`);
  }
}

export const DRINKS = ['Chicha de morada', 'Limonada frozen', 'Limonada de hierba luisa', 'Maracuyá', 'Aguaymanto'];
export const DRINK_SIZES = ['Vaso', '1 L', '1.5 L'];

/** Precios de gerencia para toda la carta inicial (pollos y bebidas en sus tres tamaños). */
export async function priceAll(st, base = {}) {
  const prices = {
    '1/4 de pollo a la brasa': 1250, '1/2 pollo a la brasa': 2400, 'Pollo entero a la brasa': 4500,
  };
  for (const d of DRINKS) {
    DRINK_SIZES.forEach((s, i) => { prices[`${d} · ${s}`] = [500, 1000, 1400][i]; });
  }
  await setPrices(st, { ...prices, ...base });
}
