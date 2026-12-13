import { useEffect, useMemo, useRef, useState } from 'react';
import { api, newKey } from './api.js';
import { useLive } from './live.jsx';
import {
  Icon, Loading, ErrorBox, Empty, Notice, MoneyInput, Field, Seg, ConfirmModal, useSession, useToast,
} from './ui.jsx';
import {
  money, fmtDate, fmtTime, fmtDateTime, limaToday, limaNowHM, plural, diffStatus, DIFF_LABEL, KIND_LABEL,
} from './format.js';
import { useCaja, RequireCaja, PageHead, go } from './CajeroShared.jsx';
import { PaymentLines, PayModal, checkLines, newLine } from './CajeroCobros.jsx';

const validMoney = (v, { allowZero = true } = {}) => v != null && !Number.isNaN(v) && (allowZero ? v >= 0 : v > 0);

// ---------------------------------------------------------------------------
// APERTURA DE CAJA
// ---------------------------------------------------------------------------
export function AperturaPage() {
  const { caja, catalog } = useCaja();
  const toast = useToast();
  const [cash, setCash] = useState(null);
  const [yape, setYape] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (!caja.data || !catalog.data) return <Loading />;
  const session = caja.data.session;

  if (session) {
    return (
      <>
        <PageHead title="Apertura de caja" sub={`Caja abierta · jornada ${fmtDate(session.jornada)}`}>
          <button type="button" className="btn btn-wood" onClick={() => go('cierre')}><Icon name="lock" /> Ir al cierre</button>
        </PageHead>
        <div className="kpis">
          <div className="kpi"><div className="label">Abierta por</div><div className="value" style={{ fontSize: '1.25rem' }}>{session.openedBy.name}</div><div className="hint">{fmtDateTime(session.openedAt)}</div></div>
          <div className="kpi wood"><div className="label">Efectivo inicial</div><div className="value">{money(session.cashInitialCents)}</div></div>
          <div className="kpi wood"><div className="label">Yape inicial</div><div className="value">{money(session.yapeInitialCents)}</div></div>
        </div>
        <div className="panel">
          <div className="panel-head"><h2>Precios al abrir la caja</h2><span className="muted small">Los define gerencia</span></div>
          <table className="table">
            <thead><tr><th>Producto</th><th>Categoría</th><th className="r">Precio</th></tr></thead>
            <tbody>
              {(session.prices || []).map((p) => (
                <tr key={p.productId}><td>{p.name}</td><td className="muted">{p.categoryName}</td><td className="r strong">{money(p.priceCents)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  if (caja.data.todayStatus === 'CERRADA') {
    return (
      <>
        <PageHead title="Apertura de caja" />
        <Notice type="warn" title="La caja de hoy ya fue cerrada">
          Una jornada cerrada no se vuelve a abrir para mantener intacto su cuadre. La próxima apertura será mañana.
        </Notice>
      </>
    );
  }

  const missing = catalog.data.products.filter((p) => p.active && p.priceCents == null);

  const submit = async () => {
    setError(null);
    if (!validMoney(cash)) return setError('Ingrese el efectivo inicial (puede ser 0.00)');
    if (!validMoney(yape)) return setError('Ingrese el saldo inicial de Yape (puede ser 0.00)');
    if (missing.length) {
      return setError(`Falta el precio de: ${missing.map((p) => p.name).join(', ')}. Pida a gerencia que lo registre, o márquelo como agotado.`);
    }
    setBusy(true);
    try {
      await api.post('/caja/open', { cashInitialCents: cash, yapeInitialCents: yape });
      toast('Caja abierta. Los mozos ya pueden registrar pedidos.');
      await caja.reload();
      go('resumen');
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
    return null;
  };

  return (
    <>
      <PageHead title="Apertura de caja" sub={`Jornada del ${fmtDate(caja.data.today)}. Registre el dinero con el que empieza el día.`} />
      <div className="grid-2">
        <div className="panel panel-pad stack">
          <h2>Dinero inicial</h2>
          <Field label="Efectivo inicial en caja"><MoneyInput value={cash} onChange={setCash} ariaLabel="Efectivo inicial" autoFocus /></Field>
          <Field label="Saldo inicial de Yape"><MoneyInput value={yape} onChange={setYape} ariaLabel="Saldo inicial de Yape" /></Field>
          <p className="small muted">Estos montos se usan en el cierre para calcular cuánto dinero debería haber.</p>
        </div>
        <div className="panel panel-pad stack">
          <h2>Antes de abrir</h2>
          <ul className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
            <li>Los precios los define <b>gerencia</b>; la caja abre con esos precios.</li>
            <li>Marque como <b>agotado</b> lo que hoy no se venderá.</li>
            <li>Si un producto no tiene precio, pida a gerencia que lo registre o márquelo como agotado.</li>
          </ul>
        </div>
      </div>
      <CartaDelDia />
      <ErrorBox error={error} />
      <div className="form-actions">
        <button type="button" className="btn btn-gold btn-lg" onClick={submit} disabled={busy}><Icon name="unlock" /> {busy ? 'Abriendo…' : 'Abrir caja'}</button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// CARTA DEL DÍA — el cajero ve los precios de gerencia y marca lo agotado
// ---------------------------------------------------------------------------
export function CartaDelDiaPage() {
  return (
    <>
      <PageHead title="Carta del día" sub="Marque como agotado lo que se terminó; los mozos dejan de verlo al instante. Los precios los cambia gerencia." />
      <CartaDelDia />
    </>
  );
}

function CartaDelDia() {
  const { catalog } = useCaja();
  const toast = useToast();
  const [saving, setSaving] = useState(null);
  if (!catalog.data) return catalog.error ? <ErrorBox error={catalog.error} onRetry={catalog.reload} /> : <Loading />;
  const { categories, products } = catalog.data;
  const missing = products.filter((p) => p.active && p.priceCents == null).length;

  const toggle = async (p) => {
    setSaving(p.id);
    try {
      await api.patch(`/products/${p.id}`, { active: !p.active });
      toast(`${p.name}: ${p.active ? 'agotado' : 'disponible'}`);
    } catch (e) {
      toast(e.message, 'error');
    }
    setSaving(null);
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Carta y disponibilidad</h2>
        {missing > 0 && <span className="chip danger">{plural(missing, 'producto sin precio', 'productos sin precio')}</span>}
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Producto</th><th className="r">Precio</th><th>Hoy</th></tr></thead>
          <tbody>
            {categories.map((c) => {
              const list = products.filter((p) => p.categoryId === c.id);
              if (!list.length) return null;
              return [
                <tr key={`c${c.id}`}><td colSpan={3} className="group-label" style={{ background: 'var(--beige-100)' }}>{c.name}</td></tr>,
                ...list.map((p) => (
                  <tr key={p.id} style={!p.active ? { opacity: 0.55 } : undefined}>
                    <td className="strong">{p.name}</td>
                    <td className="r strong">{p.priceCents != null ? money(p.priceCents) : <span className="chip danger">Sin precio</span>}</td>
                    <td>
                      <label className="check">
                        <input type="checkbox" checked={p.active} disabled={saving === p.id} onChange={() => toggle(p)} aria-label={`${p.name}: disponible hoy`} />
                        {p.active ? 'Disponible' : 'Agotado'}
                      </label>
                    </td>
                  </tr>
                )),
              ];
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// MOVIMIENTOS DE DINERO
// ---------------------------------------------------------------------------
const KINDS = ['EFECTIVO', 'YAPE', 'PLIN', 'TARJETA', 'OTRO'];

export function MovimientosPage() {
  return <RequireCaja title="Movimientos de caja"><Movimientos /></RequireCaja>;
}

function Movimientos() {
  const toast = useToast();
  const list = useLive(() => api.get('/caja/movements').then((r) => r.movements), ['caja']);
  const [direction, setDirection] = useState('SALIDA');
  const [kind, setKind] = useState('EFECTIVO');
  const [amount, setAmount] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (!validMoney(amount, { allowZero: false })) return setError('Ingrese un importe válido');
    if (reason.trim().length < 3) return setError('Indique el motivo');
    setBusy(true);
    setError(null);
    try {
      await api.post('/caja/movements', { direction, methodKind: kind, amountCents: amount, reason: reason.trim() });
      toast(`${direction === 'SALIDA' ? 'Salida' : 'Ingreso'} de ${money(amount)} registrado`);
      setAmount(null);
      setReason('');
      list.reload();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
    return null;
  };

  const rows = list.data || [];
  const sum = (dir) => rows.filter((m) => m.direction === dir).reduce((s, m) => s + m.amountCents, 0);
  return (
    <>
      <PageHead title="Movimientos de caja" sub="Retiros, pagos a proveedores, sencillo agregado y otros movimientos fuera de las ventas." />
      <div className="grid-2">
        <form className="panel panel-pad stack" onSubmit={submit}>
          <h2>Registrar movimiento</h2>
          <Seg label="Tipo" value={direction} onChange={setDirection} options={[{ value: 'SALIDA', label: 'Salida / retiro' }, { value: 'INGRESO', label: 'Ingreso' }]} />
          <Field label="Medio">
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </Field>
          <Field label="Importe"><MoneyInput value={amount} onChange={setAmount} ariaLabel="Importe del movimiento" /></Field>
          <Field label="Motivo"><input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: compra de carbón, pago de gas" /></Field>
          <ErrorBox error={error} />
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Registrar'}</button>
          <p className="small muted">Los movimientos no se eliminan. Si se equivocó, registre el movimiento contrario explicando el motivo.</p>
        </form>
        <div className="stack">
          <div className="kpis">
            <div className="kpi ember"><div className="label">Salidas</div><div className="value">{money(sum('SALIDA'))}</div></div>
            <div className="kpi"><div className="label">Ingresos</div><div className="value">{money(sum('INGRESO'))}</div></div>
          </div>
          <div className="panel">
            <div className="panel-head"><h2>Movimientos de la jornada</h2></div>
            {list.loading && !list.data ? <Loading /> : !rows.length ? <Empty title="Sin movimientos registrados" /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Hora</th><th>Tipo</th><th>Medio</th><th>Motivo</th><th className="r">Importe</th></tr></thead>
                  <tbody>
                    {rows.map((m) => (
                      <tr key={m.id}>
                        <td>{fmtTime(m.createdAt)}</td>
                        <td><span className={`chip ${m.direction === 'SALIDA' ? 'danger' : 'green'}`}>{m.direction === 'SALIDA' ? 'Salida' : 'Ingreso'}</span></td>
                        <td>{KIND_LABEL[m.kind]}</td>
                        <td>{m.reason}<div className="small muted">{m.userName}</div></td>
                        <td className="r strong">{m.direction === 'SALIDA' ? '−' : '+'}{money(m.amountCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// CIERRE DE CAJA
// ---------------------------------------------------------------------------
export function CierrePage() {
  return <RequireCaja title="Cierre de caja"><Cierre /></RequireCaja>;
}

function DiffCell({ value }) {
  if (value == null || Number.isNaN(value)) return <span className="muted">—</span>;
  const st = diffStatus(value);
  return <span className={`diff ${st}`}>{money(value)} · {DIFF_LABEL[st]}</span>;
}

function Cierre() {
  const toast = useToast();
  const { user } = useSession();
  const { caja } = useCaja();
  const session = caja.data.session;
  const prev = useLive(() => api.get('/caja/close-preview'), ['orders', 'caja']);
  const [cash, setCash] = useState(null);
  const [yape, setYape] = useState(null);
  const [notes, setNotes] = useState('');
  const [ackReason, setAckReason] = useState('');
  const [ackPassword, setAckPassword] = useState('');
  const [ackOk, setAckOk] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [paying, setPaying] = useState(null);
  const [error, setError] = useState(null);

  if (prev.loading && !prev.data) return <Loading />;
  if (prev.error && !prev.data) return <ErrorBox error={prev.error} onRetry={prev.reload} />;
  const r = prev.data.report;
  const pending = prev.data.pendingOrders || [];
  const drafts = prev.data.drafts || 0;
  const cashDiff = validMoney(cash) ? cash - r.expected.cashCents : null;
  const yapeDiff = validMoney(yape) ? yape - r.expected.yapeCents : null;

  const ask = () => {
    setError(null);
    if (!validMoney(cash)) return setError('Ingrese el efectivo contado');
    if (!validMoney(yape)) return setError('Ingrese el saldo final de Yape');
    if (pending.length) {
      if (ackReason.trim().length < 5) return setError('Escriba el motivo de la constancia de pedidos pendientes');
      if (!ackPassword) return setError('Ingrese su contraseña para autorizar el cierre con pendientes');
      if (!ackOk) return setError('Marque la casilla de autorización');
    }
    setConfirm(true);
    return null;
  };

  const doClose = async () => {
    try {
      const res = await api.post('/caja/close', {
        cashCountedCents: cash,
        yapeFinalCents: yape,
        notes: notes.trim(),
        ...(pending.length ? { pendingAck: { reason: ackReason.trim(), password: ackPassword } } : {}),
      });
      toast('Caja cerrada. Ahora puede compartir el reporte por WhatsApp.');
      sessionStorage.setItem('kk_share', String(res.session.id));
      await caja.reload();
      go('historial', res.session.id);
    } catch (e) {
      if (e.code === 'PENDING_ORDERS') prev.reload();
      setConfirm(false);
      setError(e.message);
    }
  };

  const k = r.sales.byKind;
  return (
    <>
      <PageHead title="Cierre de caja" sub={`Jornada del ${fmtDate(session.jornada)} · abierta por ${session.openedBy.name} a las ${fmtTime(session.openedAt)}`} />
      <div className="steps" aria-hidden="true">
        <span className="done">1. Revisar ventas</span>
        <span className={pending.length ? 'on' : 'done'}>2. Pedidos pendientes</span>
        <span className="on">3. Contar dinero</span>
        <span>4. Cerrar y compartir</span>
      </div>

      <div className="kpis">
        <div className="kpi"><div className="label">Venta total</div><div className="value">{money(r.sales.totalCents)}</div><div className="hint">{plural(r.sales.ordersCount, 'pedido cobrado', 'pedidos cobrados')}</div></div>
        <div className="kpi gold"><div className="label">Ticket promedio</div><div className="value">{money(r.sales.ticketCents)}</div></div>
        <div className="kpi wood"><div className="label">Efectivo</div><div className="value">{money(k.EFECTIVO)}</div></div>
        <div className="kpi wood"><div className="label">Yape</div><div className="value">{money(k.YAPE)}</div></div>
        <div className="kpi"><div className="label">Plin · Tarjeta · Otros</div><div className="value">{money(k.PLIN + k.TARJETA + k.OTRO)}</div><div className="hint">Plin {money(k.PLIN)} · Tarjeta {money(k.TARJETA)} · Otros {money(k.OTRO)}</div></div>
      </div>

      {pending.length > 0 ? (
        <div className="panel">
          <div className="panel-head"><h2>Pedidos pendientes de cobro ({pending.length})</h2><span className="chip danger">Revise antes de cerrar</span></div>
          <div className="panel-pad stack">
            <Notice type="warn">Lo ideal es cobrarlos ahora. Si no es posible, puede cerrar dejando una constancia autorizada; quedarán pendientes para cobrarse en la próxima jornada.</Notice>
            <table className="table">
              <tbody>
                {pending.map((o) => (
                  <tr key={o.id}>
                    <td className="strong">#{o.numero}</td><td>{o.label}</td><td className="r strong">{money(o.totalCents)}</td>
                    <td className="r"><button type="button" className="btn btn-primary btn-sm" onClick={() => setPaying(o.id)}>Cobrar</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <Notice type="info" title="No hay pedidos pendientes de cobro">Todos los pedidos enviados a cocina están cobrados o anulados.</Notice>
      )}
      {drafts > 0 && <Notice type="warn">Hay {plural(drafts, 'borrador', 'borradores')} sin enviar a cocina; se descartarán al cerrar la caja.</Notice>}

      <div className="panel">
        <div className="panel-head"><h2>Cuadre de dinero</h2></div>
        <div className="panel-pad grid-2">
          <div className="stack">
            <h3>Efectivo</h3>
            <table className="table">
              <tbody>
                <tr><td>Efectivo inicial</td><td className="r">{money(r.session.cashInitialCents)}</td></tr>
                <tr><td>+ Ventas en efectivo</td><td className="r">{money(k.EFECTIVO)}</td></tr>
                <tr><td>+ Ingresos registrados</td><td className="r">{money(r.movements.inByKind.EFECTIVO)}</td></tr>
                <tr><td>− Salidas y retiros</td><td className="r">{money(r.movements.outByKind.EFECTIVO)}</td></tr>
              </tbody>
              <tfoot><tr><td>Efectivo esperado</td><td className="r">{money(r.expected.cashCents)}</td></tr></tfoot>
            </table>
            <Field label="Efectivo contado en caja"><MoneyInput value={cash} onChange={setCash} ariaLabel="Efectivo contado" /></Field>
            <div>Diferencia: <DiffCell value={cashDiff} /></div>
          </div>
          <div className="stack">
            <h3>Yape</h3>
            <table className="table">
              <tbody>
                <tr><td>Saldo inicial</td><td className="r">{money(r.session.yapeInitialCents)}</td></tr>
                <tr><td>+ Ventas por Yape</td><td className="r">{money(k.YAPE)}</td></tr>
                <tr><td>+ Ingresos registrados</td><td className="r">{money(r.movements.inByKind.YAPE)}</td></tr>
                <tr><td>− Salidas</td><td className="r">{money(r.movements.outByKind.YAPE)}</td></tr>
              </tbody>
              <tfoot><tr><td>Yape esperado</td><td className="r">{money(r.expected.yapeCents)}</td></tr></tfoot>
            </table>
            <Field label="Saldo final de Yape"><MoneyInput value={yape} onChange={setYape} ariaLabel="Saldo final de Yape" /></Field>
            <div>Diferencia: <DiffCell value={yapeDiff} /></div>
          </div>
        </div>
        <div className="panel-pad" style={{ paddingTop: 0 }}>
          <Field label="Observaciones del cierre (opcional)">
            <textarea className="input" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ej.: faltante por vuelto mal entregado en la mesa 3" />
          </Field>
        </div>
      </div>

      {pending.length > 0 && (
        <div className="panel panel-pad stack">
          <h2>Constancia de pedidos pendientes</h2>
          <Field label="Motivo"><textarea className="input" maxLength={300} value={ackReason} onChange={(e) => setAckReason(e.target.value)} placeholder="Ej.: cliente frecuente pagará mañana" /></Field>
          <Field label={`Contraseña de ${user.fullName} (autorización)`}>
            <input className="input" type="password" autoComplete="current-password" value={ackPassword} onChange={(e) => setAckPassword(e.target.value)} />
          </Field>
          <label className="check"><input type="checkbox" checked={ackOk} onChange={(e) => setAckOk(e.target.checked)} />
            Autorizo cerrar con {plural(pending.length, 'pedido pendiente', 'pedidos pendientes')}; se cobrarán en la próxima jornada.</label>
        </div>
      )}

      <ErrorBox error={error} />
      <div className="form-actions">
        <button type="button" className="btn btn-wood btn-lg" onClick={ask}><Icon name="lock" /> Cerrar caja</button>
      </div>

      {confirm && (
        <ConfirmModal title="¿Cerrar la caja?" confirmLabel="Sí, cerrar caja" onClose={() => setConfirm(false)} onConfirm={doClose}>
          <p>Se cerrará la jornada del <b>{fmtDate(session.jornada)}</b>. Después del cierre no se podrán registrar más ventas en esta caja y el reporte quedará guardado tal cual.</p>
          <table className="table">
            <tbody>
              <tr><td>Venta total</td><td className="r strong">{money(r.sales.totalCents)}</td></tr>
              <tr><td>Efectivo: esperado {money(r.expected.cashCents)} · contado {money(cash)}</td><td className="r"><DiffCell value={cashDiff} /></td></tr>
              <tr><td>Yape: esperado {money(r.expected.yapeCents)} · final {money(yape)}</td><td className="r"><DiffCell value={yapeDiff} /></td></tr>
            </tbody>
          </table>
        </ConfirmModal>
      )}
      {paying && <PayModal orderId={paying} onClose={() => setPaying(null)} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// VENTAS DE CONTINGENCIA (talonarios en papel)
// ---------------------------------------------------------------------------
export function TalonariosPage() {
  return <RequireCaja title="Ventas por talonario"><Talonarios /></RequireCaja>;
}

function Talonarios() {
  const toast = useToast();
  const { mesas } = useSession();
  const { caja, catalog } = useCaja();
  const session = caja.data.session;
  const list = useLive(() => api.get('/contingency').then((r) => r.orders), ['caja', 'orders']);
  const methods = useMemo(() => (catalog.data?.paymentMethods || []).filter((m) => m.active), [catalog.data]);
  const products = catalog.data?.products || [];
  const snapshotPrice = (pid) => (session.prices || []).find((p) => p.productId === pid)?.priceCents
    ?? products.find((p) => p.id === pid)?.priceCents ?? null;

  const blank = () => ({ key: newKey(), productId: '', quantity: 1, price: null });
  const [date, setDate] = useState(session.jornada);
  const [time, setTime] = useState('');
  const [ref, setRef] = useState('');
  const [tipo, setTipo] = useState('MESA');
  const [mesa, setMesa] = useState(1);
  const [items, setItems] = useState([blank()]);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const key = useRef(newKey());

  const total = items.reduce((s, it) => s + (it.productId && it.price > 0 ? it.price * (it.quantity || 0) : 0), 0);
  useEffect(() => {
    if (!methods.length) return;
    setLines((ls) => {
      if (!ls.length) return [newLine(methods, total || null)];
      if (ls.length === 1) return [{ ...ls[0], amount: total || null }];
      return ls;
    });
  }, [total, methods.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const upd = (k, patch) => setItems((xs) => xs.map((x) => (x.key === k ? { ...x, ...patch } : x)));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!ref.trim()) return setError('Ingrese el número del talonario');
    if (!time) return setError('Ingrese la hora original de la venta');
    const valid = items.filter((it) => it.productId);
    if (!valid.length) return setError('Agregue los productos vendidos');
    if (valid.some((it) => !(it.quantity >= 1) || !validMoney(it.price, { allowZero: false }))) return setError('Revise cantidades y precios');
    const check = checkLines(lines, methods, total);
    if (!check.ok) return setError(check.problem);
    setBusy(true);
    try {
      await api.post('/contingency', {
        idempotencyKey: key.current,
        date, time, ref: ref.trim(), tipo, mesa: tipo === 'MESA' ? Number(mesa) : undefined, notes: notes.trim(),
        items: valid.map((it) => ({ productId: Number(it.productId), quantity: Number(it.quantity), unitPriceCents: it.price })),
        lines: check.payload,
      });
      toast(`Venta del talonario ${ref.trim()} registrada`);
      key.current = newKey();
      setRef('');
      setTime('');
      setNotes('');
      setItems([blank()]);
      setLines([]);
      list.reload();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
    return null;
  };

  const rows = list.data || [];
  return (
    <>
      <PageHead title="Ventas por talonario" sub="Registre aquí las ventas anotadas en papel cuando el sistema no estuvo disponible. No se envían a cocina." />
      <form className="panel panel-pad stack" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Fecha original"><input className="input" type="date" value={date} max={limaToday()} onChange={(e) => setDate(e.target.value)} required /></Field>
          <Field label="Hora original"><input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></Field>
          <Field label="N° de talonario / boleta"><input className="input" maxLength={40} value={ref} onChange={(e) => setRef(e.target.value)} required /></Field>
          <Field label="Tipo">
            <Seg label="Tipo de pedido" value={tipo} onChange={setTipo} options={[{ value: 'MESA', label: 'Mesa' }, { value: 'LLEVAR', label: 'Para llevar' }]} />
          </Field>
          {tipo === 'MESA' && (
            <Field label="Mesa">
              <select className="input" value={mesa} onChange={(e) => setMesa(e.target.value)}>
                {Array.from({ length: mesas }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Mesa {n}</option>)}
              </select>
            </Field>
          )}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <span className="small muted">¿Recién ocurrió?</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDate(limaToday()); setTime(limaNowHM()); }}>Usar fecha y hora actual</button>
        </div>

        <h3>Productos vendidos</h3>
        <div className="pay-lines">
          {items.map((it) => (
            <div key={it.key} className="pay-line" style={{ gridTemplateColumns: '2fr 90px 1fr auto' }}>
              <Field label="Producto">
                <select className="input" value={it.productId} onChange={(e) => upd(it.key, { productId: e.target.value, price: e.target.value ? snapshotPrice(Number(e.target.value)) : null })}>
                  <option value="">Elegir…</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? '' : ' (no disponible)'}</option>)}
                </select>
              </Field>
              <Field label="Cant.">
                <input className="input" type="number" min={1} max={999} value={it.quantity} onChange={(e) => upd(it.key, { quantity: Number(e.target.value) })} />
              </Field>
              <Field label="Precio unitario"><MoneyInput value={it.price} onChange={(v) => upd(it.key, { price: v })} ariaLabel="Precio unitario" /></Field>
              <button type="button" className="btn btn-ghost" style={{ minHeight: 46 }} aria-label="Quitar producto" disabled={items.length === 1}
                onClick={() => setItems((xs) => xs.filter((x) => x.key !== it.key))}><Icon name="trash" size={18} /></button>
            </div>
          ))}
          <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => setItems((xs) => [...xs, blank()])}><Icon name="plus" size={16} /> Agregar producto</button></div>
        </div>
        <Field label="Observaciones (opcional)"><input className="input" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="pay-total"><span>Total de la venta</span><b>{money(total)}</b></div>
        <h3>Cobro</h3>
        {methods.length ? <PaymentLines total={total} methods={methods} lines={lines} setLines={setLines} /> : <Loading />}
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="submit" className="btn btn-gold btn-lg" disabled={busy || !total}>{busy ? 'Guardando…' : 'Registrar venta de talonario'}</button>
        </div>
      </form>

      <div className="panel">
        <div className="panel-head"><h2>Ventas por talonario de esta jornada</h2></div>
        {list.loading && !list.data ? <Loading /> : !rows.length ? <Empty title="No hay ventas por talonario registradas" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Talonario</th><th>Fecha y hora</th><th>Pedido</th><th>Productos</th><th>Cobro</th><th className="r">Total</th></tr></thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td className="strong">{o.contingencyRef}</td>
                    <td>{fmtDateTime(o.occurredAt)}</td>
                    <td>{o.tipo === 'MESA' ? `Mesa ${o.mesa}` : 'Para llevar'}</td>
                    <td className="small">{o.items.map((i) => `${i.quantity} ${i.productName}`).join(', ')}</td>
                    <td className="small">{(o.payments?.[0]?.lines || []).map((l) => `${l.methodName} ${money(l.amountCents)}`).join(' + ')}</td>
                    <td className="r strong">{money(o.totalCents)}</td>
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
