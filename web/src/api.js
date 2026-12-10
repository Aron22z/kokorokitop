// Cliente HTTP del sistema: siempre envía la cabecera anti-CSRF y la cookie de sesión.
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `Error ${status}`);
    this.status = status;
    this.code = body?.code ?? null;
    this.body = body || {};
  }
}

let authHandler = null;
/** Se llama cuando la sesión venció (401) o se exige cambiar la contraseña. */
export function setAuthHandler(fn) {
  authHandler = fn;
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'x-requested-with': 'kokorokito',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, { error: 'Sin conexión con el servidor. Revise el internet e intente de nuevo.', code: 'NETWORK' });
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = new ApiError(res.status, data);
    const isLogin = path.startsWith('/auth/login') || path.startsWith('/setup') || path.startsWith('/auth/recover');
    if (!isLogin && authHandler && (res.status === 401 || err.code === 'MUST_CHANGE_PASSWORD')) authHandler(err);
    throw err;
  }
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  patch: (p, b = {}) => request('PATCH', p, b),
};

/** Clave única por operación: evita cobros o ventas duplicadas por doble clic o reintentos. */
export function newKey() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
