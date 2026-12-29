import { useState } from 'react';
import { api } from './api.js';
import { useLive } from './live.jsx';
import {
  Icon, Loading, ErrorBox, Empty, Notice, Modal, MoneyInput, Field, ConfirmModal, ChangePasswordModal, useSession, useToast,
} from './ui.jsx';
import { money, fmtDateTime, ROLE_LABEL, KIND_LABEL } from './format.js';
import { useCaja, PageHead } from './CajeroShared.jsx';
import { RecoveryCodes } from './Login.jsx';

// ---------------------------------------------------------------------------
// CARTA Y PRECIOS — solo gerencia agrega platos (sin límite) y cambia precios.
// ---------------------------------------------------------------------------
export function CartaPage() {
  const toast = useToast();
  const { catalog, caja } = useCaja();
  const [edit, setEdit] = useState(null);
  const [history, setHistory] = useState(null);
  const [newMethod, setNewMethod] = useState(false);
  if (!catalog.data) return catalog.error ? <ErrorBox error={catalog.error} onRetry={catalog.reload} /> : <Loading />;
  const { categories, products, paymentMethods } = catalog.data;
  const open = Boolean(caja.data?.session);

  const toggle = async (p) => {
    try {
      await api.patch(`/products/${p.id}`, { active: !p.active });
      toast(`${p.name}: ${p.active ? 'no disponible' : 'disponible'}`);
    } catch (e) {
      toast(e.message, 'error');
      if (!p.active) setEdit(p);
    }
  };
  const toggleMethod = async (m) => {
    try {
      await api.patch(`/payment-methods/${m.id}`, { active: !m.active });
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <>
      <PageHead title="Carta y precios" sub="Agregue todos los platos y tamaños que necesite. El cajero abre la caja con estos precios y no puede cambiarlos.">
        <button type="button" className="btn btn-gold" onClick={() => setEdit({})}><Icon name="plus" /> Agregar plato</button>
      </PageHead>
      {open && <Notice type="info">La caja está abierta: un cambio de precio aplica solo a pedidos nuevos y queda registrado en el reporte del día.</Notice>}
      {!open && products.some((p) => p.active && p.priceCents == null) && (
        <Notice type="warn" title="Hay productos disponibles sin precio">
          El cajero no podrá abrir la caja hasta que tengan precio o se marquen como no disponibles:{' '}
          {products.filter((p) => p.active && p.priceCents == null).map((p) => p.name).join(', ')}.
        </Notice>
      )}
      {categories.map((c) => {
        const list = products.filter((p) => p.categoryId === c.id);
        if (!list.length) return null;
        return (
          <div key={c.id} className="panel">
            <div className="panel-head"><h2>{c.name}</h2><span className="muted small">{list.length} productos</span></div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Plato</th><th className="r">Precio actual</th><th>Disponible</th><th /></tr></thead>
                <tbody>
                  {list.map((p) => (
                    <tr key={p.id} style={!p.active ? { opacity: 0.6 } : undefined}>
                      <td className="strong">{p.name}</td>
                      <td className="r strong">{p.priceCents != null ? money(p.priceCents) : <span className="chip danger">Sin precio</span>}</td>
                      <td><label className="check"><input type="checkbox" checked={p.active} onChange={() => toggle(p)} /> {p.active ? 'Sí' : 'No'}</label></td>
                      <td className="r nowrap">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHistory(p)}><Icon name="clock" size={16} /> Precios</button>{' '}
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(p)}><Icon name="edit" size={16} /> Editar</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      <div className="panel">
        <div className="panel-head">
          <h2>Medios de pago</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNewMethod(true)}><Icon name="plus" size={16} /> Agregar medio</button>
        </div>
        <table className="table">
          <tbody>
            {paymentMethods.map((m) => (
              <tr key={m.id}>
                <td className="strong">{m.name}</td>
                <td className="muted">{KIND_LABEL[m.kind]}</td>
                <td>
                  <label className="check">
                    <input type="checkbox" checked={m.active} disabled={m.kind === 'EFECTIVO'} onChange={() => toggleMethod(m)} />
                    {m.active ? 'Activo' : 'Inactivo'}
                  </label>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {edit && <ProductModal product={edit.id ? edit : null} categories={categories} onClose={() => setEdit(null)} />}
      {history && <PriceHistoryModal product={history} onClose={() => setHistory(null)} />}
      {newMethod && <MethodModal onClose={() => setNewMethod(false)} />}
    </>
  );
}

export function ProductModal({ product = null, categories, onClose }) {
  const toast = useToast();
  const [name, setName] = useState(product?.name || '');
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? categories[0]?.id ?? 'new');
  const [newCat, setNewCat] = useState('');
  const [price, setPrice] = useState(product?.priceCents ?? null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return setError('Escriba el nombre del plato');
    if (categoryId === 'new' && !newCat.trim()) return setError('Escriba el nombre de la nueva categoría');
    if (price != null && (Number.isNaN(price) || price <= 0)) return setError('El precio no es válido');
    setBusy(true);
    setError(null);
    const cat = categoryId === 'new' ? { categoryName: newCat.trim() } : { categoryId: Number(categoryId) };
    try {
      if (product) {
        await api.patch(`/products/${product.id}`, { name: name.trim(), priceCents: price, ...cat });
        toast(`${name.trim()} actualizado`);
      } else {
        await api.post('/products', { name: name.trim(), priceCents: price, ...cat });
        toast(`${name.trim()} agregado a la carta`);
      }
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
    return null;
  };

  return (
    <Modal title={product ? `Editar ${product.name}` : 'Agregar plato a la carta'} onClose={busy ? undefined : onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Nombre del plato"><input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Ej.: 1/8 de pollo con papas" /></Field>
        <Field label="Categoría">
          <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value === 'new' ? 'new' : Number(e.target.value))}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="new">+ Nueva categoría…</option>
          </select>
        </Field>
        {categoryId === 'new' && (
          <Field label="Nombre de la nueva categoría"><input className="input" maxLength={40} value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="Ej.: Platos a la carta" /></Field>
        )}
        <Field label="Precio" hint="Puede dejarlo vacío y fijarlo en la apertura de caja.">
          <MoneyInput value={price} onChange={setPrice} ariaLabel="Precio del plato" placeholder="sin precio" />
        </Field>
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </Modal>
  );
}

const CONTEXT_LABEL = { CREACION: 'Al crear', APERTURA: 'En la apertura', JORNADA: 'Durante la jornada', FUERA_DE_JORNADA: 'Fuera de jornada' };

function PriceHistoryModal({ product, onClose }) {
  const data = useLive(() => api.get(`/products/${product.id}/price-history`).then((r) => r.changes), ['catalog'], [product.id]);
  return (
    <Modal title={`Historial de precios · ${product.name}`} onClose={onClose}>
      {data.loading && !data.data ? <Loading /> : !(data.data || []).length ? <Empty title="Sin cambios de precio registrados" /> : (
        <table className="table">
          <thead><tr><th>Fecha</th><th>Cambio</th><th>Cuándo</th><th>Usuario</th></tr></thead>
          <tbody>
            {data.data.map((c) => (
              <tr key={c.id}>
                <td className="nowrap">{fmtDateTime(c.createdAt)}</td>
                <td className="nowrap">{c.oldPriceCents != null ? money(c.oldPriceCents) : '—'} → <b>{c.newPriceCents != null ? money(c.newPriceCents) : '—'}</b></td>
                <td>{CONTEXT_LABEL[c.context] || c.context}</td>
                <td>{c.userName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

function MethodModal({ onClose }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/payment-methods', { name: name.trim() });
      toast(`Medio de pago ${name.trim()} agregado`);
      onClose();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <Modal title="Agregar medio de pago" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Nombre" hint="Se reportará dentro de “Otros medios”."><input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Ej.: Transferencia BCP" required /></Field>
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary">Agregar</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// USUARIOS
// ---------------------------------------------------------------------------
export function UsuariosPage() {
  const { user: me } = useSession();
  const toast = useToast();
  const users = useLive(() => api.get('/users').then((r) => r.users), ['users']);
  const [edit, setEdit] = useState(null);
  const [reset, setReset] = useState(null);
  const [toggle, setToggle] = useState(null);
  const rows = users.data || [];
  const canEdit = (u) => u.role !== 'ADMIN' || me.isAdmin;
  return (
    <>
      <PageHead title="Usuarios" sub="Cree las cuentas de mozos, horneros, cajeros y gerencia. Cada persona usa su propio usuario.">
        <button type="button" className="btn btn-gold" onClick={() => setEdit({})}><Icon name="plus" /> Nuevo usuario</button>
      </PageHead>
      <ErrorBox error={users.error} onRetry={users.reload} />
      <div className="panel">
        {users.loading && !users.data ? <Loading /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Nombre</th><th>Usuario</th><th>Perfil</th><th>Estado</th><th>Último uso</th><th /></tr></thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id} style={!u.active ? { opacity: 0.6 } : undefined}>
                    <td className="strong">{u.fullName}{u.id === me.id && <span className="chip green" style={{ marginLeft: 6 }}>Usted</span>}</td>
                    <td>{u.username}</td>
                    <td><span className="chip wood">{ROLE_LABEL[u.role]}</span></td>
                    <td>
                      {u.active ? <span className="chip green">Activo</span> : <span className="chip danger">Inactivo</span>}
                      {u.mustChangePassword && <span className="chip gold" style={{ marginLeft: 6 }}>Clave temporal</span>}
                    </td>
                    <td className="small">{u.lastSeenAt ? fmtDateTime(u.lastSeenAt) : '—'}</td>
                    <td className="r nowrap">
                      {canEdit(u) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(u)}><Icon name="edit" size={16} /> Editar</button>}{' '}
                      {canEdit(u) && u.id !== me.id && (
                        <>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReset(u)}><Icon name="key" size={16} /> Clave</button>{' '}
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setToggle(u)}>{u.active ? 'Desactivar' : 'Activar'}</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {edit && <UserModal user={edit.id ? edit : null} isSelf={edit.id === me.id} onClose={() => setEdit(null)} />}
      {reset && <ResetModal user={reset} onClose={() => setReset(null)} />}
      {toggle && (
        <ConfirmModal
          title={`${toggle.active ? 'Desactivar' : 'Activar'} a ${toggle.fullName}`}
          confirmLabel={toggle.active ? 'Desactivar' : 'Activar'}
          danger={toggle.active}
          onClose={() => setToggle(null)}
          onConfirm={async () => {
            await api.post(`/users/${toggle.id}/active`, { active: !toggle.active });
            toast(`${toggle.fullName} ${toggle.active ? 'desactivado' : 'activado'}`);
            setToggle(null);
          }}
        >
          <p>{toggle.active
            ? 'No podrá ingresar al sistema y se cerrarán sus sesiones abiertas. Su historial se conserva.'
            : 'Podrá volver a ingresar con su contraseña.'}</p>
        </ConfirmModal>
      )}
    </>
  );
}

function UserModal({ user, isSelf, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState({ fullName: user?.fullName || '', username: user?.username || '', role: user?.role || 'MOZO', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (user) {
        await api.patch(`/users/${user.id}`, { fullName: form.fullName, username: form.username, ...(isSelf ? {} : { role: form.role }) });
        toast('Usuario actualizado');
      } else {
        await api.post('/users', form);
        toast(`Usuario ${form.username} creado. Deberá cambiar su contraseña al ingresar.`);
      }
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title={user ? `Editar ${user.fullName}` : 'Nuevo usuario'} onClose={busy ? undefined : onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Nombre completo"><input className="input" maxLength={80} value={form.fullName} onChange={set('fullName')} autoFocus required /></Field>
        <Field label="Usuario" hint="De 3 a 30 caracteres: letras minúsculas, números, punto o guion."><input className="input" autoCapitalize="none" maxLength={30} value={form.username} onChange={set('username')} required /></Field>
        <Field label="Perfil">
          <select className="input" value={form.role} onChange={set('role')} disabled={isSelf}>
            <option value="MOZO">Mozo</option><option value="HORNERO">Hornero</option><option value="CAJERO">Cajero</option><option value="GERENCIA">Gerencia</option>
            {user?.role === 'ADMIN' && <option value="ADMIN">Administrador</option>}
          </select>
        </Field>
        {!user && (
          <Field label="Contraseña inicial" hint="Mínimo 6 caracteres. La persona la cambiará en su primer ingreso.">
            <input className="input" type="text" autoComplete="off" value={form.password} onChange={set('password')} required />
          </Field>
        )}
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ResetModal({ user, onClose }) {
  const toast = useToast();
  const [temp, setTemp] = useState('');
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/users/${user.id}/reset-password`, { tempPassword: temp });
      toast(`Contraseña temporal asignada a ${user.fullName}`);
      onClose();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <Modal title={`Restablecer contraseña de ${user.fullName}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p>Asigne una contraseña temporal y entréguesela en persona. Se cerrarán sus sesiones y deberá cambiarla al ingresar.</p>
        <Field label="Contraseña temporal" hint="Mínimo 6 caracteres."><input className="input" type="text" autoComplete="off" value={temp} onChange={(e) => setTemp(e.target.value)} autoFocus required /></Field>
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary">Restablecer</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// AUDITORÍA
// ---------------------------------------------------------------------------
const ACTION_LABEL = {
  SETUP: 'Instalación del sistema', LOGIN: 'Ingreso', LOGIN_FAILED: 'Intento de ingreso fallido', PASSWORD_CHANGE: 'Cambio de contraseña',
  PASSWORD_RECOVER: 'Recuperación de contraseña', PASSWORD_CONFIRM_FAILED: 'Contraseña de confirmación incorrecta', PASSWORD_RESET: 'Contraseña restablecida', RECOVERY_CODES_REGENERATE: 'Nuevos códigos de recuperación',
  USER_CREATE: 'Usuario creado', USER_UPDATE: 'Usuario modificado', USER_ACTIVATE: 'Usuario activado', USER_DEACTIVATE: 'Usuario desactivado',
  CAJA_OPEN: 'Apertura de caja', CAJA_CLOSE: 'Cierre de caja', CASH_MOVEMENT: 'Movimiento de caja', CLOSE_SHARED: 'Cierre compartido por WhatsApp',
  ORDER_ANNUL: 'Pedido anulado', PAYMENT_ANNUL: 'Cobro anulado', CONTINGENCY_CREATE: 'Venta por talonario',
  PRODUCT_CREATE: 'Plato agregado', PRODUCT_UPDATE: 'Plato modificado', CATEGORY_CREATE: 'Categoría creada',
  PAYMENT_METHOD_CREATE: 'Medio de pago agregado', PAYMENT_METHOD_UPDATE: 'Medio de pago modificado',
};

function describe(d) {
  if (!d || typeof d !== 'object') return '';
  const parts = [];
  for (const [k, v] of Object.entries(d)) {
    if (v == null || typeof v === 'object') continue;
    parts.push(/Cents$/.test(k) && typeof v === 'number' ? `${k.replace(/Cents$/, '')}: ${money(v)}` : `${k}: ${v}`);
  }
  if (d.before && d.after) {
    if (d.before.priceCents !== d.after.price) parts.push(`precio: ${money(d.before.priceCents)} → ${money(d.after.price)}`);
    if (d.before.active !== d.after.active) parts.push(`disponible: ${d.after.active ? 'sí' : 'no'}`);
    if (d.before.name !== d.after.name) parts.push(`nombre: ${d.after.name}`);
  }
  return parts.join(' · ');
}

export function AuditoriaPage() {
  const data = useLive(() => api.get('/audit?limit=500').then((r) => r.entries), ['users', 'caja', 'catalog', 'orders']);
  const [q, setQ] = useState('');
  const rows = (data.data || []).filter((e) => {
    if (!q) return true;
    const t = `${ACTION_LABEL[e.action] || e.action} ${e.userName || ''} ${describe(e.details)}`.toLowerCase();
    return t.includes(q.toLowerCase());
  });
  return (
    <>
      <PageHead title="Auditoría" sub="Registro de accesos y operaciones sensibles. No se puede modificar ni borrar.">
        <input className="input" style={{ width: 260 }} placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar en auditoría" />
      </PageHead>
      <ErrorBox error={data.error} onRetry={data.reload} />
      <div className="panel">
        {data.loading && !data.data ? <Loading /> : !rows.length ? <Empty title="Sin registros" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td className="nowrap small">{fmtDateTime(e.createdAt)}</td>
                    <td>{e.userName || '—'}</td>
                    <td><b>{ACTION_LABEL[e.action] || e.action}</b></td>
                    <td className="small">{describe(e.details)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// MI CUENTA: contraseña y códigos de recuperación
// ---------------------------------------------------------------------------
export function CuentaPage() {
  const { user } = useSession();
  const isGerencia = user.role === 'GERENCIA';
  const rc = useLive(() => (isGerencia ? api.get('/auth/recovery-codes') : Promise.resolve(null)), [], [isGerencia]);
  const [pwd, setPwd] = useState(false);
  const [regen, setRegen] = useState(false);
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState(null);
  const [error, setError] = useState(null);
  const generate = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const r = await api.post('/auth/recovery-codes', { password });
      setCodes(r.recoveryCodes);
      setRegen(false);
      setPassword('');
      rc.reload();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <>
      <PageHead title="Mi cuenta" sub={`${user.fullName} · usuario ${user.username}`} />
      <div className="grid-2">
        <div className="panel panel-pad stack">
          <h2>Contraseña</h2>
          <p className="muted">Cámbiela si cree que alguien más la conoce. Se cerrarán sus sesiones en otros equipos.</p>
          <div><button type="button" className="btn btn-primary" onClick={() => setPwd(true)}><Icon name="key" /> Cambiar mi contraseña</button></div>
        </div>
        {!isGerencia && (
          <div className="panel panel-pad stack">
            <h2>¿Olvidó su contraseña?</h2>
            <p className="muted">Pida a gerencia que la restablezca. Recibirá una contraseña temporal para entrar y crear una nueva.</p>
          </div>
        )}
        {isGerencia && (
        <div className="panel panel-pad stack">
          <h2>Códigos de recuperación</h2>
          <p className="muted">Le permiten entrar si olvida su contraseña. Cada código sirve una vez.</p>
          {rc.data && (
            <p>Códigos disponibles: <b>{rc.data.remaining}</b> {rc.data.remaining <= 3 && <span className="chip danger">Genere nuevos</span>}</p>
          )}
          {codes ? (
            <>
              <Notice type="warn" title="Guarde estos códigos ahora">No se volverán a mostrar. Los códigos anteriores ya no sirven.</Notice>
              <RecoveryCodes codes={codes} />
            </>
          ) : regen ? (
            <form className="stack" onSubmit={generate}>
              <Field label="Su contraseña actual"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus required /></Field>
              <ErrorBox error={error} />
              <div className="row">
                <button type="submit" className="btn btn-primary">Generar 10 códigos nuevos</button>
                <button type="button" className="btn btn-ghost" onClick={() => setRegen(false)}>Cancelar</button>
              </div>
            </form>
          ) : (
            <div><button type="button" className="btn btn-ghost" onClick={() => setRegen(true)}>Generar códigos nuevos</button></div>
          )}
        </div>
        )}
      </div>
      {pwd && <ChangePasswordModal onClose={() => setPwd(false)} />}
    </>
  );
}
