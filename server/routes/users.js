import express from 'express';
import { ADMIN, ROLES } from '../config.js';
import { badRequest, forbidden, notFound, cleanText, assertInt } from '../util.js';
import { hashPassword, validatePassword, normalizeUsername, revokeUserSessions, requireAuth } from '../auth.js';
import { audit } from '../audit.js';

const toUser = (u) => ({
  id: u.id,
  username: u.username,
  fullName: u.full_name,
  role: u.role,
  active: u.active,
  mustChangePassword: u.must_change_password,
  createdAt: u.created_at,
  lastSeenAt: u.last_seen_at ?? null,
});

function parseRole(role) {
  if (!ROLES.includes(role)) throw badRequest('Perfil inválido: use MOZO, HORNERO, CAJERO o GERENCIA');
  return role;
}

async function activeGerencias(q, excludeId) {
  // Serializa los cambios de cuentas de gerencia: dos gerencias no pueden desactivarse a la vez.
  await q.query('SELECT pg_advisory_xact_lock(4207002)');
  return (await q.query(
    "SELECT count(*)::int AS n FROM users WHERE role = 'GERENCIA' AND active AND id <> $1",
    [excludeId],
  )).rows[0].n;
}

/** ADMINISTRAR USUARIOS y AUDITORÍA — solo GERENCIA. */
export function userRoutes(ctx) {
  const r = express.Router();
  const { db } = ctx;
  const gerencia = requireAuth(['GERENCIA']);

  async function loadUser(q, id) {
    const u = (await q.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!u) throw notFound('Usuario no encontrado');
    return u;
  }
  // Al administrador del sistema solo lo cambia un administrador; gerencia lo ve en la lista.
  function protectAdmin(req, u) {
    if (u.role === ADMIN && req.user.role !== ADMIN) throw forbidden('La cuenta del administrador del sistema no se cambia desde gerencia', 'ADMIN_ONLY');
  }
  const idParam = (req) => assertInt(Number(req.params.id), 'id', 1, 2 ** 31 - 1);

  r.get('/users', gerencia, async (_req, res) => {
    const { rows } = await db.query(
      `SELECT u.*, (SELECT max(last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at
         FROM users u ORDER BY u.active DESC, u.role, u.full_name`,
    );
    res.json({ users: rows.map(toUser) });
  });

  r.post('/users', gerencia, async (req, res) => {
    const username = normalizeUsername(req.body?.username);
    const fullName = cleanText(req.body?.fullName, 'El nombre', { required: true, max: 80 });
    const role = parseRole(req.body?.role);
    const password = validatePassword(req.body?.password, 'La contraseña inicial');
    const hash = await hashPassword(password);
    const now = ctx.now();
    const user = await db.tx(async (q) => {
      const u = (await q.query(
        `INSERT INTO users (username, full_name, role, password_hash, must_change_password, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, TRUE, $5, $6, $6) RETURNING *`,
        [username, fullName, role, hash, req.user.id, now],
      )).rows[0];
      await audit(q, { userId: req.user.id, action: 'USER_CREATE', entity: 'user', entityId: u.id, details: { username, role, fullName }, ip: req.ip, at: now });
      return u;
    });
    ctx.bus.emit('users');
    res.status(201).json({ user: toUser(user) });
  });

  r.patch('/users/:id', gerencia, async (req, res) => {
    const id = idParam(req);
    const now = ctx.now();
    const user = await db.tx(async (q) => {
      const u = await loadUser(q, id);
      protectAdmin(req, u);
      const next = {
        fullName: req.body?.fullName !== undefined ? cleanText(req.body.fullName, 'El nombre', { required: true, max: 80 }) : u.full_name,
        username: req.body?.username !== undefined ? normalizeUsername(req.body.username) : u.username,
        role: req.body?.role !== undefined && req.body.role !== u.role ? parseRole(req.body.role) : u.role,
      };
      if (next.role !== u.role) {
        if (u.id === req.user.id) throw badRequest('No puede cambiar su propio perfil');
        if (u.role === 'GERENCIA' && u.active && (await activeGerencias(q, u.id)) === 0) {
          throw badRequest('Debe quedar al menos una cuenta de gerencia activa');
        }
      }
      const updated = (await q.query(
        'UPDATE users SET full_name = $2, username = $3, role = $4, updated_at = $5 WHERE id = $1 RETURNING *',
        [id, next.fullName, next.username, next.role, now],
      )).rows[0];
      if (next.role !== u.role) await revokeUserSessions(q, id, now);
      await audit(q, {
        userId: req.user.id, action: 'USER_UPDATE', entity: 'user', entityId: id,
        details: { before: { fullName: u.full_name, username: u.username, role: u.role }, after: next }, ip: req.ip, at: now,
      });
      return updated;
    });
    ctx.bus.emit('users');
    res.json({ user: toUser(user) });
  });

  r.post('/users/:id/reset-password', gerencia, async (req, res) => {
    const id = idParam(req);
    if (id === req.user.id) throw badRequest('Para cambiar su propia contraseña use "Mi perfil"');
    const temp = validatePassword(req.body?.tempPassword, 'La contraseña temporal');
    const hash = await hashPassword(temp);
    const now = ctx.now();
    await db.tx(async (q) => {
      const u = await loadUser(q, id);
      protectAdmin(req, u);
      await q.query(
        'UPDATE users SET password_hash = $2, must_change_password = TRUE, updated_at = $3 WHERE id = $1',
        [id, hash, now],
      );
      await revokeUserSessions(q, id, now);
      await audit(q, { userId: req.user.id, action: 'PASSWORD_RESET', entity: 'user', entityId: id, details: { username: u.username }, ip: req.ip, at: now });
    });
    res.json({ ok: true });
  });

  r.post('/users/:id/active', gerencia, async (req, res) => {
    const id = idParam(req);
    const active = req.body?.active;
    if (typeof active !== 'boolean') throw badRequest('Indique si el usuario queda activo o inactivo');
    if (id === req.user.id && !active) throw badRequest('No puede desactivar su propia cuenta');
    const now = ctx.now();
    const user = await db.tx(async (q) => {
      const u = await loadUser(q, id);
      protectAdmin(req, u);
      if (!active && u.role === 'GERENCIA' && (await activeGerencias(q, u.id)) === 0) {
        throw badRequest('Debe quedar al menos una cuenta de gerencia activa');
      }
      const updated = (await q.query('UPDATE users SET active = $2, updated_at = $3 WHERE id = $1 RETURNING *', [id, active, now])).rows[0];
      if (!active) await revokeUserSessions(q, id, now);
      await audit(q, {
        userId: req.user.id, action: active ? 'USER_ACTIVATE' : 'USER_DEACTIVATE', entity: 'user', entityId: id,
        details: { username: u.username }, ip: req.ip, at: now,
      });
      return updated;
    });
    ctx.bus.emit('users');
    res.json({ user: toUser(user) });
  });

  r.get('/audit', gerencia, async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const { rows } = await db.query(
      `SELECT a.id, a.action, a.entity, a.entity_id, a.details, a.created_at, u.full_name AS user_name
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
        ORDER BY a.id DESC LIMIT $1`,
      [limit],
    );
    res.json({
      entries: rows.map((e) => ({
        id: e.id, action: e.action, entity: e.entity, entityId: e.entity_id, details: e.details,
        createdAt: e.created_at, userName: e.user_name,
      })),
    });
  });

  return r;
}
