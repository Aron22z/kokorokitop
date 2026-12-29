import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api.js';
import { PREP_LABEL, PAY_LABEL, ROLE_LABEL, parseMoney, centsToInput } from './format.js';
import { useNow } from './live.jsx';

// ---------- Sesión ----------
export const SessionContext = createContext(null);
export const useSession = () => useContext(SessionContext);

// ---------- Iconos (trazos simples, 24x24) ----------
const PATHS = {
  back: 'M19 12H5M12 19l-7-7 7-7',
  x: 'M18 6 6 18M6 6l12 12',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  check: 'M20 6 9 17l-5-5',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  key: 'M15 7a4 4 0 1 1-3.9 4.9L3 20v-3h2v-2h2l1.6-1.6A4 4 0 0 1 15 7zM16 10h.01',
  bell: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  trash: 'M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4h6v2',
  cash: 'M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 12h.01M18 12h.01',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  chart: 'M18 20V10M12 20V4M6 20v-6',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  unlock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 7.8-1.2',
  swap: 'M7 16V4M3 8l4-4 4 4M17 8v12M21 16l-4 4-4-4',
  fire: 'M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3 0-4 1-6 1-9z',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  bag: 'M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  chat: 'M21 11.5a8.4 8.4 0 0 1-12.6 7.3L3 21l2.2-5.3A8.4 8.4 0 1 1 21 11.5z',
  copy: 'M9 9h13v13H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
  printer: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
  alert: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01',
  home: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 22V12h6v10',
  expand: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
  volume: 'M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14',
  mute: 'M11 5 6 9H2v6h4l5 4zM23 9l-6 6M17 9l6 6',
  receipt: 'M4 2v20l3-2 3 2 3-2 3 2 3-2V2l-3 2-3-2-3 2-3-2-3 2zM8 8h8M8 12h8M8 16h5',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  undo: 'M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8',
};

export function Icon({ name, size = 20, className = '' }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}

// ---------- Marca ----------
export function LogoMark({ className = 'brand-mark' }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <circle cx="32" cy="32" r="30.5" fill="#123327" stroke="#e0a52e" strokeWidth="3" />
      <path d="M24.5 16.5c-1.4-4.4 3-6.4 5.2-3.3 2-4.4 7.8-3.6 7.6.8 3.4-1.3 5.6 2.4 3.2 4.6H26.2c-1.6 0-2-1-1.7-2.1z" fill="#d93a2b" />
      <ellipse cx="32" cy="45" rx="16.5" ry="12.5" fill="#f2b92a" />
      <path d="M18 43c4 3 9 4 14 4s10-1 14-4c-1 7-7 11-14 11s-13-4-14-11z" fill="#d99a1d" />
      <circle cx="32" cy="29.5" r="12" fill="#f9cf3f" />
      <circle cx="27.4" cy="28" r="2.3" fill="#2a1d14" />
      <circle cx="36.6" cy="28" r="2.3" fill="#2a1d14" />
      <circle cx="28" cy="27.3" r=".7" fill="#fff" />
      <circle cx="37.2" cy="27.3" r=".7" fill="#fff" />
      <path d="M29 32.2 32 36.8l3-4.6z" fill="#f08a24" />
      <path d="M31 36.4c-.4 2.4.6 3.8 2 3.6 1.2-.2 1.2-2 .2-3.6z" fill="#d93a2b" />
    </svg>
  );
}

export function Brand({ name, size }) {
  return (
    <div className={`brand ${size || ''}`}>
      <LogoMark />
      <div className="brand-word">
        <span className="brand-name">{name || 'Kokorokito'}</span>
        <span className="brand-sub">POLLERÍA</span>
      </div>
    </div>
  );
}

function Clock() {
  const now = useNow(15000);
  return (
    <span className="clock" aria-label="Hora actual">
      {new Date(now).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit' })}
    </span>
  );
}

export function Topbar({ children, showClock = true }) {
  const { user, businessName, logout } = useSession();
  const [pwd, setPwd] = useState(false);
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Brand name={businessName} />
        {children}
        <div className="spacer" />
        {showClock && <Clock />}
        <div className="who">
          <b>{user.fullName}</b>
          <span>{user.isAdmin ? ROLE_LABEL.ADMIN : ROLE_LABEL[user.role]}</span>
        </div>
        <button type="button" className="icon-btn" onClick={() => setPwd(true)} aria-label="Cambiar mi contraseña" title="Cambiar mi contraseña">
          <Icon name="key" />
        </button>
        <button type="button" className="icon-btn" onClick={logout} aria-label="Salir" title="Salir">
          <Icon name="logout" />
        </button>
      </div>
      {pwd && <ChangePasswordModal onClose={() => setPwd(false)} />}
    </header>
  );
}

// ---------- Avisos breves ----------
const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, type = 'ok') => {
    const id = Math.random().toString(36).slice(2);
    setItems((xs) => [...xs.slice(-2), { id, message, type }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), type === 'error' ? 6500 : 3500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite" role="status">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.type}`}>{t.message}</div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// ---------- Modal ----------
export function Modal({ title, onClose, children, footer, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    const onKey = (e) => {
      if (e.key === 'Escape' && onClose) onClose();
    };
    window.addEventListener('keydown', onKey);
    const first = ref.current?.querySelector('[autofocus], input, select, textarea, button.btn');
    first?.focus?.();
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <div className="overlay">
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar">
              <Icon name="x" />
            </button>
          )}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Confirmación simple para acciones que no se deshacen. */
export function ConfirmModal({ title, children, confirmLabel = 'Confirmar', danger = false, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      onClose={busy ? undefined : onClose}
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Volver</button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={go} disabled={busy}>
            {busy ? 'Procesando…' : confirmLabel}
          </button>
        </>
      )}
    >
      <div className="stack">
        {children}
        {error && <ErrorBox error={error} />}
      </div>
    </Modal>
  );
}

// ---------- Estados ----------
export const Loading = ({ label = 'Cargando…' }) => (
  <div className="loading" role="status"><span className="spinner" /> {label}</div>
);

export const Empty = ({ title, children }) => (
  <div className="empty"><b>{title}</b>{children}</div>
);

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  const msg = typeof error === 'string' ? error : error.message;
  return (
    <div className="notice error" role="alert">
      <Icon name="alert" />
      <div style={{ flex: 1 }}>
        <span>{msg}</span>
        {onRetry && (
          <div><button type="button" className="btn-link" onClick={onRetry}>Reintentar</button></div>
        )}
      </div>
    </div>
  );
}

export const Notice = ({ type = 'info', title, children }) => (
  <div className={`notice ${type}`}>
    <Icon name={type === 'info' ? 'bell' : 'alert'} />
    <div>{title && <b>{title}</b>}{children}</div>
  </div>
);

// ---------- Chips ----------
export const PrepChip = ({ status }) => <span className={`chip prep-${status}`}>{PREP_LABEL[status] || status}</span>;
export const PayChip = ({ status }) => <span className={`chip pay-${status}`}>{PAY_LABEL[status] || status}</span>;

// ---------- Formularios ----------
export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** Campo de dinero: el usuario escribe soles ("12.50"); se trabaja en céntimos. */
export function MoneyInput({ value, onChange, autoFocus, id, ariaLabel, placeholder = '0.00', disabled }) {
  const [text, setText] = useState(centsToInput(value));
  const last = useRef(value);
  useEffect(() => {
    if (!Object.is(value, last.current)) {
      last.current = value;
      if (!Object.is(parseMoney(text), value) && !Number.isNaN(value)) setText(centsToInput(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const invalid = Number.isNaN(parseMoney(text));
  return (
    <div className="input-prefix">
      <b>S/</b>
      <input
        id={id}
        className="input money-input"
        inputMode="decimal"
        autoComplete="off"
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        placeholder={placeholder}
        value={text}
        disabled={disabled}
        autoFocus={autoFocus}
        onChange={(e) => {
          setText(e.target.value);
          const c = parseMoney(e.target.value);
          last.current = Number.isNaN(c) ? NaN : c;
          onChange(Number.isNaN(c) ? NaN : c);
        }}
        onBlur={() => {
          const c = parseMoney(text);
          if (c != null && !Number.isNaN(c)) setText(centsToInput(c));
        }}
        style={invalid ? { borderColor: 'var(--red-600)' } : undefined}
      />
    </div>
  );
}

export function Seg({ options, value, onChange, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Cambio de contraseña ----------
export function PasswordFields({ state, setState, requireCurrent = true }) {
  return (
    <div className="stack">
      {requireCurrent && (
        <Field label="Contraseña actual">
          <input className="input" type="password" autoComplete="current-password" value={state.current}
            onChange={(e) => setState({ ...state, current: e.target.value })} />
        </Field>
      )}
      <Field label="Nueva contraseña" hint="Mínimo 6 caracteres.">
        <input className="input" type="password" autoComplete="new-password" value={state.next}
          onChange={(e) => setState({ ...state, next: e.target.value })} />
      </Field>
      <Field label="Repita la nueva contraseña">
        <input className="input" type="password" autoComplete="new-password" value={state.confirm}
          onChange={(e) => setState({ ...state, confirm: e.target.value })} />
      </Field>
    </div>
  );
}

export function checkNewPassword({ next, confirm }) {
  if (next.length < 6) return 'La nueva contraseña debe tener al menos 6 caracteres';
  if (next !== confirm) return 'Las contraseñas nuevas no coinciden';
  return null;
}

export function ChangePasswordModal({ onClose }) {
  const toast = useToast();
  const [state, setState] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const problem = checkNewPassword(state);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/change-password', { currentPassword: state.current, newPassword: state.next });
      toast('Contraseña actualizada. Se cerraron sus otras sesiones.');
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Cambiar mi contraseña" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <PasswordFields state={state} setState={setState} />
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </Modal>
  );
}
