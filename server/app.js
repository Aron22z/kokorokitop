import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { HttpError, badRequest, constraintOf } from './util.js';
import { sessionLoader, createRateLimiter, verifyPassword } from './auth.js';
import { audit } from './audit.js';
import { createBus } from './events.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { cajaRoutes } from './routes/caja.js';
import { catalogRoutes } from './routes/catalog.js';
import { orderRoutes } from './routes/orders.js';
import { paymentRoutes } from './routes/payments.js';

const UNIQUE_MESSAGES = {
  app_meta_pkey: 'El sistema ya fue configurado',
  users_username_key: 'Ese nombre de usuario ya existe',
  products_name_uq: 'Ya existe un producto con ese nombre',
  categories_name_uq: 'Ya existe una categoría con ese nombre',
  payment_methods_name_uq: 'Ya existe un medio de pago con ese nombre',
  caja_jornada_uq: 'La caja de esta jornada ya fue abierta',
  caja_one_open_uq: 'Ya hay una caja abierta',
  orders_mesa_open_uq: 'La mesa ya tiene un pedido abierto',
  payments_one_valid_uq: 'El pedido ya fue cobrado',
  payments_idem_uq: 'Este cobro ya fue registrado',
  orders_contingency_uq: 'Ese número de talonario ya fue registrado en esta jornada',
};

const distDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist');

function securityHeaders(production) {
  return (_req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
        "connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}

/** Las peticiones que cambian datos deben venir de la propia app (protección CSRF). */
function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'kokorokito') {
    throw new HttpError(403, 'Solicitud no permitida', 'CSRF');
  }
  next();
}

function errorHandler(err, _req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra || {}) });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Datos inválidos (JSON)' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Datos demasiado grandes' });
  if (err?.code === '23505') {
    const c = constraintOf(err);
    return res.status(409).json({ error: UNIQUE_MESSAGES[c] || 'Registro duplicado', code: 'DUPLICATE' });
  }
  if (err?.code === '23514' || err?.code === '22003' || err?.code === '22P02') {
    return res.status(400).json({ error: 'Dato fuera de rango o inválido' });
  }
  if (err?.code === 'P0001') return res.status(409).json({ error: err.message });
  console.error('[error]', err);
  res.status(500).json({ error: 'Error interno del servidor. Intente nuevamente.' });
}

export function createApp({ db, setupKey, now = () => new Date(), production = process.env.NODE_ENV === 'production' }) {
  const app = express();
  const bus = createBus();
  const ctx = {
    db,
    bus,
    now,
    setupKey,
    production,
    limiter: createRateLimiter({ windowMs: 15 * 60_000, max: 10 }),
    ipLimiter: createRateLimiter({ windowMs: 15 * 60_000, max: 100 }),
  };

  // Confirmación con la contraseña propia (anular cobro, constancia de cierre, cambiar clave,
  // códigos de recuperación): límite de intentos por usuario y registro de cada fallo.
  ctx.confirmPassword = async (req, password, message) => {
    const k = `pw:${req.user.id}`;
    if (!ctx.limiter.check(k)) {
      throw new HttpError(429, 'Demasiados intentos. Espere 15 minutos e intente de nuevo.', 'RATE_LIMIT');
    }
    const row = (await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id])).rows[0];
    if (!row || !(await verifyPassword(String(password ?? ''), row.password_hash))) {
      await audit(db, { userId: req.user.id, action: 'PASSWORD_CONFIRM_FAILED', entity: 'user', entityId: req.user.id, ip: req.ip, at: now() });
      throw badRequest(message);
    }
    ctx.limiter.reset(k);
  };

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders(production));
  if (production) {
    app.use((req, res, next) => {
      if (req.get('x-forwarded-proto') === 'http') return res.redirect(301, `https://${req.get('host')}${req.originalUrl}`);
      next();
    });
  }
  app.get('/healthz', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true });
  });

  const api = express.Router();
  api.use(express.json({ limit: '200kb' }));
  api.use(csrfGuard);
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use(sessionLoader(ctx));
  api.use(authRoutes(ctx));
  api.use(userRoutes(ctx));
  api.use(cajaRoutes(ctx));
  api.use(catalogRoutes(ctx));
  api.use(orderRoutes(ctx));
  api.use(paymentRoutes(ctx));
  api.use((_req, _res) => {
    throw new HttpError(404, 'Ruta no encontrada');
  });
  app.use('/api', api);

  // Aplicación web compilada (React). Los archivos con hash se cachean un año.
  if (existsSync(distDir)) {
    app.use('/assets', express.static(path.join(distDir, 'assets'), { maxAge: '365d', immutable: true }));
    app.use(express.static(distDir, { index: false, maxAge: 0 }));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(errorHandler);
  return { app, bus, ctx };
}
