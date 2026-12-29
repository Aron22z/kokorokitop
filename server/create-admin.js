// Mantenimiento: crear la cuenta de ADMINISTRADOR del sistema desde la consola del hosting.
//
//   npm run create-admin -- <usuario> "<Nombre completo>"
//   npm run create-admin -- <usuario> --ascender      (convierte una cuenta que ya existe)
//
// El administrador entra a los cuatro perfiles. Se ve en la lista de usuarios y cada operación
// suya queda en la auditoría, como la de cualquier otra cuenta. No toca las demás cuentas.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { ADMIN } from './config.js';
import { hashPassword, normalizeUsername, revokeUserSessions } from './auth.js';
import { audit } from './audit.js';
import { cleanText } from './util.js';

export async function createAdmin(db, rawUsername, rawFullName, { promote = false, now = new Date() } = {}) {
  const username = normalizeUsername(rawUsername);
  const fullName = promote ? null : cleanText(rawFullName, 'El nombre', { required: true, max: 80 });
  const temp = promote ? null : crypto.randomBytes(9).toString('base64url');
  const hash = promote ? null : await hashPassword(temp);
  await db.tx(async (q) => {
    const u = (await q.query('SELECT id, role FROM users WHERE username = $1 FOR UPDATE', [username])).rows[0];
    if (promote) {
      if (!u) throw new Error(`El usuario "${username}" no existe`);
      if (u.role === ADMIN) throw new Error(`El usuario "${username}" ya es administrador`);
      if (u.role === 'GERENCIA') {
        const n = (await q.query("SELECT count(*)::int AS n FROM users WHERE role = 'GERENCIA' AND active AND id <> $1", [u.id])).rows[0].n;
        if (n === 0) throw new Error('Es la única cuenta de gerencia activa: cree otra antes de convertirla');
      }
      await q.query('UPDATE users SET role = $2, updated_at = $3 WHERE id = $1', [u.id, ADMIN, now]);
      await revokeUserSessions(q, u.id, now);
      await audit(q, { action: 'USER_UPDATE', entity: 'user', entityId: u.id, details: { before: { role: u.role }, after: { role: ADMIN }, via: 'consola' }, at: now });
      return;
    }
    if (u) throw new Error(`El usuario "${username}" ya existe. No se cambió nada`);
    const created = (await q.query(
      `INSERT INTO users (username, full_name, role, password_hash, must_change_password, created_at, updated_at)
       VALUES ($1, $2, $3, $4, TRUE, $5, $5) RETURNING id`,
      [username, fullName, ADMIN, hash, now],
    )).rows[0];
    await audit(q, { action: 'USER_CREATE', entity: 'user', entityId: created.id, details: { username, role: ADMIN, fullName, via: 'consola' }, at: now });
  });
  return temp;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const promote = args.includes('--ascender');
  const [username, fullName] = args.filter((a) => a !== '--ascender');
  if (!username || (!promote && !fullName)) {
    console.error('Uso: npm run create-admin -- <usuario> "<Nombre completo>"');
    process.exit(1);
  }
  const { createDb, migrate } = await import('./db.js');
  const db = await createDb();
  try {
    await migrate(db);
    const temp = await createAdmin(db, username, fullName, { promote });
    if (promote) console.log(`Listo: "${username}" ahora es administrador. Entra con su misma contraseña.`);
    else console.log(`Administrador "${username}" creado. Contraseña temporal: ${temp}\nDeberá cambiarla al ingresar.`);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
