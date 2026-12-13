// Mantenimiento: restablecer la contraseña de un usuario desde la consola del hosting
// (por ejemplo, si la única cuenta de gerencia perdió su contraseña y sus códigos de recuperación).
//
//   npm run reset-password -- <usuario>
//
// Genera una contraseña temporal, la muestra una sola vez, obliga a cambiarla en el
// siguiente ingreso, reactiva al usuario si estaba desactivado, cierra sus sesiones
// abiertas y deja constancia en la auditoría.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { hashPassword, revokeUserSessions, normalizeUsername } from './auth.js';
import { audit } from './audit.js';

export async function resetPassword(db, rawUsername, now = new Date()) {
  const username = normalizeUsername(rawUsername);
  const temp = crypto.randomBytes(9).toString('base64url');
  const hash = await hashPassword(temp);
  await db.tx(async (q) => {
    const u = (await q.query('SELECT id FROM users WHERE username = $1 FOR UPDATE', [username])).rows[0];
    if (!u) throw new Error(`El usuario "${username}" no existe`);
    await q.query(
      'UPDATE users SET password_hash = $2, must_change_password = TRUE, active = TRUE, updated_at = $3 WHERE id = $1',
      [u.id, hash, now],
    );
    await revokeUserSessions(q, u.id, now);
    await audit(q, { action: 'PASSWORD_RESET', entity: 'user', entityId: u.id, details: { via: 'consola' }, at: now });
  });
  return temp;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const username = process.argv[2];
  if (!username) {
    console.error('Uso: npm run reset-password -- <usuario>');
    process.exit(1);
  }
  const { createDb, migrate } = await import('./db.js');
  const db = await createDb();
  try {
    await migrate(db);
    const temp = await resetPassword(db, username);
    console.log(`Contraseña temporal de "${username}": ${temp}`);
    console.log('Entréguela a la persona: deberá cambiarla al ingresar.');
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
