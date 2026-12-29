import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { ADMIN, SESSION_COOKIE, SESSION_DAYS, MIN_PASSWORD } from './config.js';
import { HttpError, badRequest, forbidden } from './util.js';

const scrypt = promisify(crypto.scrypt);
const PARAMS = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;
const MAXMEM = 64 * 1024 * 1024;

/** Hash de contraseña con scrypt y sal aleatoria: scrypt$N$r$p$sal$hash */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, KEYLEN, { ...PARAMS, maxmem: MAXMEM });
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: MAXMEM,
  });
  return crypto.timingSafeEqual(actual, expected);
}

let dummyHashPromise;
/** Iguala el tiempo de respuesta cuando el usuario no existe. */
export async function dummyVerify(password) {
  dummyHashPromise ??= hashPassword('kokorokito-dummy-password');
  await verifyPassword(String(password ?? ''), await dummyHashPromise);
  return false;
}

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const newToken = () => crypto.randomBytes(32).toString('base64url');

export function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Códigos de recuperación: 10 caracteres sin letras confusas (0/O, 1/I).
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newRecoveryCode() {
  const bytes = crypto.randomBytes(10);
  let s = '';
  for (const b of bytes) s += CODE_ALPHABET[b & 31];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}
export const normalizeCode = (c) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const hashCode = (c) => sha256(`kk-recovery:${normalizeCode(c)}`);

export function validatePassword(pw, field = 'La contraseña') {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) {
    throw badRequest(`${field} debe tener al menos ${MIN_PASSWORD} caracteres`);
  }
  if (pw.length > 128) throw badRequest(`${field} es demasiado larga`);
  return pw;
}

export function normalizeUsername(u) {
  const s = String(u ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(s)) {
    throw badRequest('El usuario debe tener de 3 a 30 caracteres (letras, números, punto o guion, sin espacios)');
  }
  return s;
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[k] = '';
    }
  }
  return out;
}

export function setSessionCookie(res, token, secure) {
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`,
  );
}

export function clearSessionCookie(res, secure) {
  res.append('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
}

export async function createSession(q, userId, userAgent, now) {
  const token = newToken();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  await q.query(
    `INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at, user_agent)
     VALUES ($1, $2, $3, $3, $4, $5)`,
    [sha256(token), userId, now, expires, String(userAgent ?? '').slice(0, 200)],
  );
  return token;
}

export async function revokeUserSessions(q, userId, now, exceptSessionId = null) {
  await q.query(
    `UPDATE sessions SET revoked_at = $2
     WHERE user_id = $1 AND revoked_at IS NULL AND ($3::int IS NULL OR id <> $3)`,
    [userId, now, exceptSessionId],
  );
}

export const publicUser = (u) => ({
  id: u.id,
  username: u.username,
  fullName: u.full_name,
  role: u.role,
  mustChangePassword: u.must_change_password,
  active: u.active,
});

/** Carga el usuario de la cookie de sesión (si es válida) en req.user. */
export function sessionLoader(ctx) {
  return async (req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return next();
    const now = ctx.now();
    const { rows } = await ctx.db.query(
      `SELECT s.id AS session_id, s.last_seen_at, u.id, u.username, u.full_name, u.role,
              u.must_change_password, u.active
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2`,
      [sha256(token), now],
    );
    const row = rows[0];
    if (row && row.active) {
      req.user = publicUser(row);
      req.sessionId = row.session_id;
      // Sesión deslizante: se renueva con el uso.
      if (now - new Date(row.last_seen_at) > 5 * 60_000) {
        ctx.db
          .query('UPDATE sessions SET last_seen_at = $1, expires_at = $2 WHERE id = $3', [
            now, new Date(now.getTime() + SESSION_DAYS * 86_400_000), row.session_id,
          ])
          .catch(() => {});
      }
    }
    next();
  };
}

/** ¿El usuario puede actuar con este perfil? ADMIN puede con todos. */
export const hasRole = (user, role) => user.role === role || user.role === ADMIN;

export function requireAuth(roles = [], { allowMustChange = false } = {}) {
  return (req, _res, next) => {
    if (!req.user) throw new HttpError(401, 'Sesión no iniciada o vencida', 'UNAUTHENTICATED');
    if (req.user.mustChangePassword && !allowMustChange) {
      throw forbidden('Debe cambiar su contraseña antes de continuar', 'MUST_CHANGE_PASSWORD');
    }
    if (roles.length && !roles.some((role) => hasRole(req.user, role))) throw forbidden();
    next();
  };
}

/** Limitador en memoria para intentos de ingreso y recuperación. */
export function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  return {
    check(key, now = Date.now()) {
      const e = hits.get(key);
      if (!e || now - e.start > windowMs) {
        hits.set(key, { start: now, count: 1 });
        if (hits.size > 5000) {
          for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k);
        }
        return true;
      }
      e.count += 1;
      return e.count <= max;
    },
    reset(key) {
      hits.delete(key);
    },
  };
}
