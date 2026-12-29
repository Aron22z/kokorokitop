import express from 'express';
import { ADMIN, BUSINESS_NAME, MESAS, RECOVERY_CODES, ROLES } from '../config.js';
import { HttpError, badRequest, conflict, forbidden, cleanText } from '../util.js';
import {
  hashPassword, verifyPassword, dummyVerify, validatePassword, normalizeUsername, createSession,
  setSessionCookie, clearSessionCookie, revokeUserSessions, publicUser, requireAuth, safeEqual,
  newRecoveryCode, hashCode,
} from '../auth.js';
import { audit } from '../audit.js';

const tooMany = () => new HttpError(429, 'Demasiados intentos. Espere 15 minutos e intente de nuevo.', 'RATE_LIMIT');

async function insertRecoveryCodes(q, userId, now) {
  const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
  for (const c of codes) {
    await q.query('INSERT INTO recovery_codes (user_id, code_hash, created_at) VALUES ($1, $2, $3)', [userId, hashCode(c), now]);
  }
  return codes;
}

export function authRoutes(ctx) {
  const r = express.Router();
  const { db } = ctx;
  const GERENCIA_COUNT = "SELECT count(*)::int AS n FROM users WHERE role = 'GERENCIA'";
  const gerenciaCount = async (q = db) => (await q.query(GERENCIA_COUNT)).rows[0].n;
  const userCount = async () => (await db.query('SELECT count(*)::int AS n FROM users')).rows[0].n;

  // ---------- Instalación: cuenta de GERENCIA ----------
  // Sirve para la primera instalación y para sistemas instalados antes de existir gerencia
  // (tienen cajero y datos, pero ninguna cuenta de GERENCIA). Una sola vez, con la clave de instalación.
  // needsSetup: sistema vacío (se muestra la instalación). needsGerencia: ya hay personal que sigue
  // ingresando con normalidad, y el ingreso ofrece crear la cuenta de gerencia.
  r.get('/setup/status', async (_req, res) => {
    res.json({
      needsSetup: (await userCount()) === 0,
      needsGerencia: (await gerenciaCount()) === 0,
      businessName: BUSINESS_NAME,
      mesas: MESAS,
    });
  });

  r.post('/setup', async (req, res) => {
    if (!ctx.limiter.check(`setup:${req.ip}`)) throw tooMany();
    if ((await gerenciaCount()) > 0) throw conflict('El sistema ya fue configurado');
    const { setupKey } = req.body ?? {};
    if (!ctx.setupKey || typeof setupKey !== 'string' || !safeEqual(setupKey.trim(), ctx.setupKey)) {
      throw forbidden('Clave de instalación incorrecta');
    }
    const fullName = cleanText(req.body.fullName, 'El nombre', { required: true, max: 80 });
    const username = normalizeUsername(req.body.username);
    const password = validatePassword(req.body.password);
    const hash = await hashPassword(password);
    const now = ctx.now();

    const { user, codes, token } = await db.tx(async (q) => {
      // Una instalación a la vez: se bloquea y se vuelve a contar dentro de la transacción.
      await q.query('SELECT pg_advisory_xact_lock(4207001)');
      if ((await gerenciaCount(q)) > 0) throw conflict('El sistema ya fue configurado');
      await q.query("INSERT INTO app_meta (key, value) VALUES ('setup_done', $1) ON CONFLICT (key) DO NOTHING", [now.toISOString()]);
      const u = (await q.query(
        `INSERT INTO users (username, full_name, role, password_hash, created_at, updated_at)
         VALUES ($1, $2, 'GERENCIA', $3, $4, $4) RETURNING *`,
        [username, fullName, hash, now],
      )).rows[0];
      const c = await insertRecoveryCodes(q, u.id, now);
      await audit(q, { userId: u.id, action: 'SETUP', entity: 'user', entityId: u.id, details: { username }, ip: req.ip, at: now });
      const t = await createSession(q, u.id, req.get('user-agent'), now);
      return { user: u, codes: c, token: t };
    });
    setSessionCookie(res, token, ctx.production);
    res.status(201).json({ user: publicUser(user), recoveryCodes: codes });
  });

  // ---------- Ingreso ----------
  r.post('/auth/login', async (req, res) => {
    const { role, password } = req.body ?? {};
    if (!ROLES.includes(role) && role !== ADMIN) throw badRequest('Seleccione un perfil');
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    if (!username || typeof password !== 'string') throw badRequest('Ingrese usuario y contraseña');
    const key = `login:${req.ip}:${username}`;
    if (!ctx.limiter.check(key) || !ctx.ipLimiter.check(`login-ip:${req.ip}`)) throw tooMany();

    const now = ctx.now();
    const user = (await db.query('SELECT * FROM users WHERE username = $1', [username])).rows[0];
    if (!user) {
      await dummyVerify(password);
      throw new HttpError(401, 'Usuario o contraseña incorrectos', 'BAD_CREDENTIALS');
    }
    if (!(await verifyPassword(password, user.password_hash))) {
      await audit(db, { userId: user.id, action: 'LOGIN_FAILED', entity: 'user', entityId: user.id, ip: req.ip, at: now });
      throw new HttpError(401, 'Usuario o contraseña incorrectos', 'BAD_CREDENTIALS');
    }
    if (!user.active) throw forbidden('Usuario desactivado. Consulte a gerencia.', 'INACTIVE');
    if (user.role !== role) {
      throw forbidden(`Este usuario no tiene el perfil de ${role}. Su perfil es ${user.role}.`, 'WRONG_ROLE');
    }
    ctx.limiter.reset(key);
    const token = await createSession(db, user.id, req.get('user-agent'), now);
    await audit(db, { userId: user.id, action: 'LOGIN', entity: 'user', entityId: user.id, details: { role }, ip: req.ip, at: now });
    setSessionCookie(res, token, ctx.production);
    res.json({ user: publicUser(user) });
  });

  r.post('/auth/logout', async (req, res) => {
    if (req.sessionId) {
      await db.query('UPDATE sessions SET revoked_at = $2 WHERE id = $1', [req.sessionId, ctx.now()]);
    }
    clearSessionCookie(res, ctx.production);
    res.json({ ok: true });
  });

  r.get('/me', requireAuth([], { allowMustChange: true }), (req, res) => {
    res.json({ user: req.user, businessName: BUSINESS_NAME, mesas: MESAS });
  });

  r.post('/auth/change-password', requireAuth([], { allowMustChange: true }), async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    await ctx.confirmPassword(req, currentPassword, 'La contraseña actual no es correcta');
    validatePassword(newPassword, 'La nueva contraseña');
    if (newPassword === currentPassword) throw badRequest('La nueva contraseña debe ser distinta a la actual');
    const hash = await hashPassword(newPassword);
    const now = ctx.now();
    await db.tx(async (q) => {
      await q.query(
        'UPDATE users SET password_hash = $2, must_change_password = FALSE, updated_at = $3 WHERE id = $1',
        [req.user.id, hash, now],
      );
      await revokeUserSessions(q, req.user.id, now, req.sessionId);
      await audit(q, { userId: req.user.id, action: 'PASSWORD_CHANGE', entity: 'user', entityId: req.user.id, ip: req.ip, at: now });
    });
    res.json({ ok: true, user: { ...req.user, mustChangePassword: false } });
  });

  // ---------- Recuperación de la contraseña de GERENCIA con código de un solo uso ----------
  r.post('/auth/recover', async (req, res) => {
    if (!ctx.limiter.check(`recover:${req.ip}`)) throw tooMany();
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const { code, newPassword } = req.body ?? {};
    const invalid = badRequest('Usuario o código de recuperación incorrectos');
    const user = (await db.query("SELECT * FROM users WHERE username = $1 AND role IN ('GERENCIA', 'ADMIN') AND active", [username])).rows[0];
    // Sin pistas: mismo mensaje y mismo trabajo (scrypt) exista o no el usuario o el código.
    const usable = user && typeof code === 'string'
      ? (await db.query(
        'SELECT 1 FROM recovery_codes WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL AND revoked_at IS NULL',
        [user.id, hashCode(code)],
      )).rows.length > 0
      : false;
    if (!usable) {
      await dummyVerify(String(newPassword ?? ''));
      throw invalid;
    }
    validatePassword(newPassword, 'La nueva contraseña');
    const hash = await hashPassword(newPassword);
    const now = ctx.now();
    const remaining = await db.tx(async (q) => {
      const rc = (await q.query(
        `UPDATE recovery_codes SET used_at = $3
          WHERE id = (SELECT id FROM recovery_codes
                       WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL AND revoked_at IS NULL
                       LIMIT 1)
          RETURNING id`,
        [user.id, hashCode(code), now],
      )).rows[0];
      if (!rc) throw invalid;
      await q.query(
        'UPDATE users SET password_hash = $2, must_change_password = FALSE, updated_at = $3 WHERE id = $1',
        [user.id, hash, now],
      );
      await revokeUserSessions(q, user.id, now);
      await audit(q, { userId: user.id, action: 'PASSWORD_RECOVER', entity: 'user', entityId: user.id, ip: req.ip, at: now });
      return (await q.query(
        'SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL',
        [user.id],
      )).rows[0].n;
    });
    res.json({ ok: true, remaining });
  });

  r.get('/auth/recovery-codes', requireAuth(['GERENCIA']), async (req, res) => {
    const n = (await db.query(
      'SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL',
      [req.user.id],
    )).rows[0].n;
    res.json({ remaining: n });
  });

  r.post('/auth/recovery-codes', requireAuth(['GERENCIA']), async (req, res) => {
    await ctx.confirmPassword(req, req.body?.password, 'La contraseña no es correcta');
    const now = ctx.now();
    const codes = await db.tx(async (q) => {
      await q.query(
        'UPDATE recovery_codes SET revoked_at = $2 WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL',
        [req.user.id, now],
      );
      const c = await insertRecoveryCodes(q, req.user.id, now);
      await audit(q, { userId: req.user.id, action: 'RECOVERY_CODES_REGENERATE', entity: 'user', entityId: req.user.id, ip: req.ip, at: now });
      return c;
    });
    res.json({ recoveryCodes: codes });
  });

  // ---------- Tiempo real ----------
  r.get('/events', requireAuth(), (req, res) => {
    ctx.bus.subscribe(req, res);
  });

  return r;
}
