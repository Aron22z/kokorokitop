import { readFile } from 'node:fs/promises';
import pg from 'pg';

/**
 * Adaptador de base de datos.
 * - Producción: PostgreSQL en la nube (DATABASE_URL).
 * - Desarrollo y pruebas: PGlite (PostgreSQL en WebAssembly), en memoria o en una carpeta.
 * Ambos exponen: query(sql, params), exec(sql), tx(fn), close().
 */
export async function createDb({ url = process.env.DATABASE_URL, dataDir = process.env.PGLITE_DIR } = {}) {
  if (url) return createPg(url);
  return createLite(dataDir);
}

function sslFor(url) {
  if (process.env.DATABASE_SSL === 'false') return false;
  if (process.env.DATABASE_SSL === 'true') return { rejectUnauthorized: false };
  if (/sslmode=/.test(url)) return undefined; // la cadena de conexión decide
  const host = new URL(url).hostname;
  // Hosts internos (p. ej. Render "dpg-xxxx-a") y localhost no usan SSL.
  if (host === 'localhost' || host === '127.0.0.1' || !host.includes('.')) return false;
  return { rejectUnauthorized: false };
}

function createPg(url) {
  pg.types.setTypeParser(20, (v) => Number(v)); // bigint → number (conteos)
  pg.types.setTypeParser(1082, (v) => v); // date → texto
  const pool = new pg.Pool({ connectionString: url, ssl: sslFor(url), max: 10, idleTimeoutMillis: 30_000 });
  pool.on('error', (err) => console.error('[db] error en conexión inactiva:', err.message));
  return {
    kind: 'postgres',
    query: (text, params) => pool.query(text, params),
    exec: (text) => pool.query(text),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({ query: (t, p) => client.query(t, p) });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function createLite(dataDir) {
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = dataDir ? new PGlite(dataDir) : new PGlite();
  await lite.waitReady;
  const wrap = (r) => ({ rows: r.rows, rowCount: r.affectedRows ?? r.rows.length });
  return {
    kind: 'pglite',
    query: async (t, p) => wrap(await lite.query(t, p)),
    exec: (t) => lite.exec(t),
    tx: (fn) => lite.transaction(async (tx) => fn({ query: async (t, p) => wrap(await tx.query(t, p)) })),
    close: () => lite.close(),
  };
}

export async function migrate(db) {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.exec(sql);
}
