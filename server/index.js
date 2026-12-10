import crypto from 'node:crypto';
import { createDb, migrate } from './db.js';
import { seed } from './seed.js';
import { createApp } from './app.js';

process.env.TZ ||= 'America/Lima';
const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT) || 3000;

if (production && !process.env.DATABASE_URL) {
  console.error('[inicio] Falta DATABASE_URL. En producción la base de datos debe estar en la nube.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  process.env.PGLITE_DIR ||= './.data/pglite';
  console.warn(`[db] Sin DATABASE_URL: usando PostgreSQL local (PGlite) en ${process.env.PGLITE_DIR} — solo para desarrollo.`);
}

const db = await createDb();
await migrate(db);
await seed(db);

let setupKey = process.env.SETUP_KEY?.trim();
const users = (await db.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
if (users === 0 && !setupKey) {
  setupKey = crypto.randomBytes(9).toString('base64url');
  console.log('──────────────────────────────────────────────────────────');
  console.log(' INSTALACIÓN INICIAL: no hay usuarios todavía.');
  console.log(` Clave de instalación temporal: ${setupKey}`);
  console.log(' (Configure SETUP_KEY en el hosting para fijar su propia clave.)');
  console.log('──────────────────────────────────────────────────────────');
}

const { app, bus } = createApp({ db, setupKey, production });
const server = app.listen(port, () => {
  console.log(`[inicio] Kokorokito escuchando en el puerto ${port}${production ? ' (producción)' : ''}`);
});

async function shutdown(signal) {
  console.log(`[fin] ${signal} recibido, cerrando…`);
  bus.closeAll();
  server.close(async () => {
    await db.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
