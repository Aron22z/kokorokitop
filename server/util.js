import { TIME_ZONE, LIMA_OFFSET, MAX_MONEY_CENTS } from './config.js';

export class HttpError extends Error {
  constructor(status, message, code, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const badRequest = (msg, code) => new HttpError(400, msg, code);
export const conflict = (msg, code, extra) => new HttpError(409, msg, code, extra);
export const notFound = (msg = 'No encontrado') => new HttpError(404, msg);
export const forbidden = (msg = 'No tiene permiso para esta acción', code) => new HttpError(403, msg, code);

const dateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', hourCycle: 'h23' });
const timeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Fecha de Lima en formato YYYY-MM-DD. */
export const limaDate = (d = new Date()) => dateFmt.format(new Date(d));
/** Hora (0–23) de Lima. */
export const limaHour = (d) => Number(hourFmt.format(new Date(d)));
/** HH:MM de Lima. */
export const limaTime = (d) => timeFmt.format(new Date(d));
/** Convierte fecha y hora locales de Lima a un instante UTC. */
export const limaToDate = (date, time) => new Date(`${date}T${time}:00${LIMA_OFFSET}`);
/** DD/MM/YYYY */
export const formatDateEs = (ymd) => {
  const [y, m, d] = String(ymd).split('-');
  return `${d}/${m}/${y}`;
};

/** S/ 1,234.50 — montos siempre en céntimos enteros. */
export function money(cents) {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const soles = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cts = String(abs % 100).padStart(2, '0');
  return `S/ ${neg ? '-' : ''}${soles}.${cts}`;
}

/** Hora en formato peruano: 7:00 p. m. */
export function hourLabel(h) {
  const hh = ((h % 24) + 24) % 24;
  const suffix = hh < 12 ? 'a. m.' : 'p. m.';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:00 ${suffix}`;
}

export function assertCents(value, field, { allowZero = false } = {}) {
  if (!Number.isInteger(value)) throw badRequest(`${field}: importe inválido`);
  if (value < 0 || (!allowZero && value === 0)) throw badRequest(`${field}: el importe debe ser mayor a cero`);
  if (value > MAX_MONEY_CENTS) throw badRequest(`${field}: importe demasiado alto`);
  return value;
}

export function cleanText(value, field, { max = 200, required = false, min = 0 } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (required && !s) throw badRequest(`${field} es obligatorio`);
  if (s && s.length < min) throw badRequest(`${field} debe tener al menos ${min} caracteres`);
  if (s.length > max) throw badRequest(`${field} es demasiado largo (máx. ${max})`);
  return s;
}

export function assertInt(value, field, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw badRequest(`${field} debe ser un número entre ${min} y ${max}`);
  }
  return value;
}

/** Extrae el nombre de la restricción de un error de Postgres/PGlite. */
export function constraintOf(err) {
  if (err?.constraint) return err.constraint;
  const m = /constraint "([^"]+)"/.exec(err?.message || '');
  return m ? m[1] : null;
}
