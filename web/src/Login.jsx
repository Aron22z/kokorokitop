import { useState } from 'react';
import { api } from './api.js';
import { Brand, ErrorBox, Field, Icon, Notice, PasswordFields, checkNewPassword, useSession, useToast } from './ui.jsx';

const ROLES = [
  { role: 'MOZO', title: 'MOZO', sub: 'Toma pedidos desde el celular', icon: 'list' },
  { role: 'HORNERO', title: 'HORNERO', sub: 'Pantalla de cocina', icon: 'fire' },
  { role: 'CAJERO', title: 'CAJERO', sub: 'Apertura, cobros y cierre de caja', icon: 'cash' },
  { role: 'GERENCIA', title: 'GERENCIA', sub: 'Carta y precios, usuarios, historial y auditoría', icon: 'chart' },
];
const ADMIN = { role: 'ADMIN', title: 'ADMINISTRADOR' };

function Shell({ businessName, children }) {
  return (
    <main className="login-screen">
      <div className="login-card">
        <Brand name={businessName} size="lg" />
        {children}
      </div>
    </main>
  );
}

export function Login({ businessName, expired, needsGerencia, onCreateGerencia, onLogin }) {
  const [role, setRole] = useState(() => localStorage.getItem('kk_role') || null);
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ username: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.post('/auth/login', { role, username: form.username, password: form.password });
      localStorage.setItem('kk_role', role);
      onLogin(user);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  if (!role) {
    return (
      <Shell businessName={businessName}>
        <h2>¿Con qué perfil va a ingresar?</h2>
        {expired && <div style={{ marginBottom: 12 }}><Notice type="warn">Su sesión terminó. Ingrese nuevamente.</Notice></div>}
        {ROLES.map((r) => (
          <button key={r.role} type="button" className="role-btn" onClick={() => setRole(r.role)}>
            <span className="ico"><Icon name={r.icon} size={22} /></span>
            <span>{r.title}<small>{r.sub}</small></span>
          </button>
        ))}
        {needsGerencia && (
          <div style={{ marginTop: 12 }}>
            <Notice type="info" title="Falta la cuenta de gerencia">
              Créela con la clave de instalación para administrar la carta, los precios y los usuarios.
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-gold btn-sm" onClick={onCreateGerencia}>Crear cuenta de gerencia</button>
              </div>
            </Notice>
          </div>
        )}
        <p className="login-foot">
          Sistema de pedidos, cocina y caja<br />
          <button type="button" className="btn-link" onClick={() => setRole(ADMIN.role)}>Acceso de administrador</button>
        </p>
      </Shell>
    );
  }

  if (mode === 'recover') {
    return (
      <Shell businessName={businessName}>
        <Recover onBack={() => setMode('login')} />
      </Shell>
    );
  }

  const canRecover = role === 'GERENCIA' || role === ADMIN.role;
  const current = role === ADMIN.role ? ADMIN : ROLES.find((r) => r.role === role);
  return (
    <Shell businessName={businessName}>
      <h2>Ingreso de {current.title.toLowerCase()}</h2>
      {expired && <div style={{ marginBottom: 12 }}><Notice type="warn">Su sesión terminó. Ingrese nuevamente.</Notice></div>}
      <form className="stack" onSubmit={submit}>
        <Field label="Usuario">
          <input className="input" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck="false"
            value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoFocus required />
        </Field>
        <Field label="Contraseña">
          <input className="input" type="password" autoComplete="current-password" value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })} required />
        </Field>
        <ErrorBox error={error} />
        <button type="submit" className="btn btn-gold btn-lg btn-block" disabled={busy}>
          {busy ? 'Ingresando…' : 'Ingresar'}
        </button>
        <div className="row between">
          <button type="button" className="btn-link" onClick={() => { setRole(null); setError(null); }}>
            Cambiar de perfil
          </button>
          {canRecover && (
            <button type="button" className="btn-link" onClick={() => setMode('recover')}>¿Olvidó su contraseña?</button>
          )}
        </div>
      </form>
      {!canRecover && <p className="login-foot">¿Olvidó su contraseña? Pida a gerencia que la restablezca.</p>}
    </Shell>
  );
}

function Recover({ onBack }) {
  const toast = useToast();
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const problem = checkNewPassword(pw);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/auth/recover', { username, code, newPassword: pw.next });
      toast(`Contraseña restablecida. Le quedan ${r.remaining} códigos de recuperación.`);
      onBack();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
    return null;
  };
  return (
    <form className="stack" onSubmit={submit}>
      <h2>Recuperar acceso</h2>
      <p className="small" style={{ color: 'var(--beige-300)' }}>
        Use uno de los códigos de recuperación que guardó al instalar el sistema. Cada código sirve una sola vez.
      </p>
      <Field label="Usuario">
        <input className="input" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required />
      </Field>
      <Field label="Código de recuperación">
        <input className="input" placeholder="XXXXX-XXXXX" autoCapitalize="characters" value={code}
          onChange={(e) => setCode(e.target.value)} required />
      </Field>
      <PasswordFields state={pw} setState={setPw} requireCurrent={false} />
      <ErrorBox error={error} />
      <button type="submit" className="btn btn-gold btn-lg btn-block" disabled={busy}>
        {busy ? 'Verificando…' : 'Restablecer contraseña'}
      </button>
      <button type="button" className="btn-link" onClick={onBack}>Volver al ingreso</button>
    </form>
  );
}

export function RecoveryCodes({ codes }) {
  return (
    <>
      <div className="codes">{codes.map((c) => <code key={c}>{c}</code>)}</div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>
        <Icon name="copy" size={16} /> Copiar códigos
      </button>
    </>
  );
}

export function Setup({ businessName, onDone, onCancel }) {
  const [form, setForm] = useState({ setupKey: '', fullName: '', username: '' });
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [codes, setCodes] = useState(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const problem = checkNewPassword(pw);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/setup', { ...form, password: pw.next });
      setCodes(r.recoveryCodes);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
    return null;
  };

  if (codes) {
    return (
      <Shell businessName={businessName}>
        <div className="stack">
          <h2>Guarde sus códigos de recuperación</h2>
          <p className="small" style={{ color: 'var(--beige-200)' }}>
            Si olvida la contraseña de gerencia, podrá entrar con uno de estos códigos (cada uno sirve una sola vez).
            Anótelos o imprímalos y guárdelos en un lugar seguro. No se volverán a mostrar.
          </p>
          <RecoveryCodes codes={codes} />
          <label className="check">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
            Ya guardé mis códigos
          </label>
          <button type="button" className="btn btn-gold btn-lg btn-block" disabled={!saved} onClick={onDone}>
            Continuar
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell businessName={businessName}>
      <form className="stack" onSubmit={submit}>
        <h2>Instalación: cree la cuenta de gerencia</h2>
        <p className="small" style={{ color: 'var(--beige-200)' }}>
          Gerencia define la carta y los precios, y crea los usuarios del cajero, los mozos y el hornero.
        </p>
        <Field label="Clave de instalación" hint="La indica quien instaló el sistema (variable SETUP_KEY).">
          <input className="input" autoComplete="off" value={form.setupKey} onChange={(e) => setForm({ ...form, setupKey: e.target.value })} required />
        </Field>
        <Field label="Nombre completo">
          <input className="input" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
        </Field>
        <Field label="Usuario" hint="De 3 a 30 caracteres: letras, números, punto, guion.">
          <input className="input" autoCapitalize="none" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
        </Field>
        <PasswordFields state={pw} setState={setPw} requireCurrent={false} />
        <ErrorBox error={error} />
        <button type="submit" className="btn btn-gold btn-lg btn-block" disabled={busy}>
          {busy ? 'Creando…' : 'Crear cuenta de gerencia'}
        </button>
        {onCancel && <button type="button" className="btn-link" onClick={onCancel}>Volver al ingreso</button>}
      </form>
    </Shell>
  );
}

export function ForcedPasswordChange({ onDone }) {
  const { user, businessName, logout } = useSession();
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const problem = checkNewPassword(pw);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/auth/change-password', { currentPassword: pw.current, newPassword: pw.next });
      onDone(r.user);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
    return null;
  };
  return (
    <Shell businessName={businessName}>
      <form className="stack" onSubmit={submit}>
        <h2>Hola, {user.fullName}. Cree su contraseña personal</h2>
        <p className="small" style={{ color: 'var(--beige-200)' }}>
          Por seguridad, cambie la contraseña temporal que le dio gerencia antes de continuar.
        </p>
        <PasswordFields state={pw} setState={setPw} />
        <ErrorBox error={error} />
        <button type="submit" className="btn btn-gold btn-lg btn-block" disabled={busy}>
          {busy ? 'Guardando…' : 'Guardar y continuar'}
        </button>
        <button type="button" className="btn-link" onClick={logout}>Salir</button>
      </form>
    </Shell>
  );
}
