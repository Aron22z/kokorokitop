export const TZ = 'America/Lima';

const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Céntimos → "S/ 1,234.50" (negativos: "S/ -3.00"). */
export function money(cents) {
  if (cents == null || Number.isNaN(cents)) return '—';
  return `S/ ${cents < 0 ? '-' : ''}${nf.format(Math.abs(cents) / 100)}`;
}

/** Texto ingresado ("12.5", "12,50", "S/ 12") → céntimos. Vacío → null. Inválido → NaN. */
export function parseMoney(value) {
  if (value == null) return null;
  const s = String(value).trim().replace(/^s\/\s*/i, '').replace(/\s/g, '').replace(/,/g, '.');
  if (s === '') return null;
  if (!/^\d{1,7}(\.\d{0,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.');
  return Number(i) * 100 + Number(`${d}00`.slice(0, 2));
}

export const centsToInput = (c) => (c == null || Number.isNaN(c) ? '' : (c / 100).toFixed(2));

export function fmtTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('es-PE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
}

export function fmtDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-PE', {
    timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

/** "2026-12-10" → "10/12/2026" */
export function fmtDate(ymd) {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

export function fmtDateLong(ymd) {
  if (!ymd) return '';
  const s = new Date(`${ymd}T12:00:00-05:00`).toLocaleDateString('es-PE', {
    timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function limaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function limaNowHM() {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
}

export function minutesSince(iso, nowMs = Date.now()) {
  if (!iso) return 0;
  return Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 60000));
}

export const PREP_LABEL = {
  BORRADOR: 'Borrador',
  RECIBIDO: 'Recibido',
  EN_PREPARACION: 'En preparación',
  LISTO: 'Listo',
  ENTREGADO: 'Entregado',
  ANULADO: 'Anulado',
};

export const PAY_LABEL = { PENDIENTE: 'Por cobrar', PAGADO: 'Cobrado' };

export const ROLE_LABEL = { MOZO: 'Mozo', HORNERO: 'Hornero', CAJERO: 'Cajero', GERENCIA: 'Gerencia', ADMIN: 'Administrador' };

export const KIND_LABEL = { EFECTIVO: 'Efectivo', YAPE: 'Yape', PLIN: 'Plin', TARJETA: 'Tarjeta', OTRO: 'Otros medios' };

export const DIFF_LABEL = { SOBRANTE: 'Sobrante', FALTANTE: 'Faltante', COINCIDE: 'Coincide' };

export const diffStatus = (d) => (d > 0 ? 'SOBRANTE' : d < 0 ? 'FALTANTE' : 'COINCIDE');

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
