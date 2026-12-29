// Configuración central. El nombre del negocio vive solo aquí.
export const BUSINESS_NAME = process.env.BUSINESS_NAME || 'Kokorokito';
export const TIME_ZONE = 'America/Lima'; // Perú: UTC-5 fijo, sin horario de verano
export const LIMA_OFFSET = '-05:00';
export const MESAS = 8;
export const ROLES = ['MOZO', 'HORNERO', 'CAJERO', 'GERENCIA'];
// Administrador del sistema: entra a los cuatro perfiles. Solo se crea desde la consola del hosting.
export const ADMIN = 'ADMIN';
export const SESSION_DAYS = 7;
export const SESSION_COOKIE = 'kk_session';
export const MIN_PASSWORD = 6;
export const RECOVERY_CODES = 10;
// Franjas horarias de 2 horas que empiezan en hora impar: 11–13, 13–15 … 19–21.
export const BAND_HOURS = 2;
export const BAND_OFFSET = 1;
export const PAYMENT_KINDS = ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA', 'OTRO'];
export const MAX_MONEY_CENTS = 10_000_000; // S/ 100,000.00 por operación
