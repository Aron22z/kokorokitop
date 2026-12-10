import { useEffect, useMemo, useRef, useState } from 'react';
import { api, newKey } from './api.js';
import { useLive } from './live.jsx';
import {
  Icon, Loading, ErrorBox, Empty, Notice, PrepChip, PayChip, Modal, MoneyInput, Field, Seg, useToast,
} from './ui.jsx';
import { money, fmtTime, fmtDateTime } from './format.js';
import { useCaja, PageHead } from './CajeroShared.jsx';
import { AnnulModal } from './Mozo.jsx';

// ---------------------------------------------------------------------------
// Medios de pago: pago dividido, vuelto y suma exacta.
// ---------------------------------------------------------------------------
const quickCash = (amount) => {
  if (!(amount > 0)) return [];
  const opts = [amount];
  for (const step of [1000, 2000, 5000, 10000, 20000]) {
    const v = Math.ceil(amount / step) * step;
    if (v > amount && !opts.includes(v)) opts.push(v);
  }
  return opts.slice(0, 4);
};

export function newLine(methods, amount = null) {
  const cash = methods.find((m) => m.kind === 'EFECTIVO') || methods[0];
  return { key: newKey(), methodId: cash?.id ?? null, amount, received: null };
}

export function checkLines(lines, methods, total) {
  const byId = new Map(methods.map((m) => [m.id, m]));
  let sum = 0;
  let problem = null;
  for (const l of lines) {
    const m = byId.get(l.methodId);
    if (!m) problem ||= 'Elija el medio de pago';
    if (l.amount == null || Number.isNaN(l.amount) || l.amount <= 0) problem ||= 'Ingrese el importe de cada medio de pago';
    else sum += l.amount;
    if (m?.kind === 'EFECTIVO' && l.received != null) {
      if (Number.isNaN(l.received)) problem ||= 'El efectivo recibido no es válido';
      else if (l.received < (l.amount || 0)) problem ||= 'El efectivo recibido es menor al importe';
    }
  }
  const remaining = total - sum;
  if (!problem && remaining !== 0) problem = remaining > 0 ? `Falta ${money(remaining)}` : `Excede en ${money(-remaining)}`;
  return {
    ok: !problem,
    problem,
    remaining,
    payload: lines.map((l) => ({
      methodId: l.methodId,
      amountCents: l.amount,
      ...(byId.get(l.methodId)?.kind === 'EFECTIVO' && l.received != null && !Number.isNaN(l.received) ? { receivedCents: l.received } : {}),
    })),
  };
}

export function PaymentLines({ total, methods, lines, setLines }) {
  const byId = new Map(methods.map((m) => [m.id, m]));
  const check = checkLines(lines, methods, total);
  const update = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <div className="pay-lines">
      {lines.map((l, idx) => {
        const m = byId.get(l.methodId);
        const isCash = m?.kind === 'EFECTIVO';
        const change = isCash && l.received != null && !Number.isNaN(l.received) && l.amount > 0 ? l.received - l.amount : null;
        return (
          <div key={l.key} className="pay-line">
            <Field label={lines.length > 1 ? `Medio ${idx + 1}` : 'Medio de pago'}>
              <select className="input" value={l.methodId ?? ''} onChange={(e) => update(l.key, { methodId: Number(e.target.value), received: null })}>
                {methods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </Field>
            <Field label="Importe">
              <MoneyInput value={l.amount} onChange={(v) => update(l.key, { amount: v })} ariaLabel={`Importe en ${m?.name || 'medio'}`} />
            </Field>
            {lines.length > 1 ? (
              <button type="button" className="btn btn-ghost" style={{ minHeight: 46 }} aria-label="Quitar este medio"
                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Icon name="trash" size={18} /></button>
            ) : <span />}
            {isCash && (
              <div className="cash">
                <Field label="Efectivo recibido (para calcular el vuelto)">
                  <MoneyInput value={l.received} onChange={(v) => update(l.key, { received: v })} ariaLabel="Efectivo recibido" placeholder="opcional" />
                </Field>
                <div className="stack" style={{ gap: 6 }}>
                  <div className="row" style={{ gap: 6 }}>
                    {quickCash(l.amount).map((v, i) => (
                      <button key={v} type="button" className="btn btn-ghost btn-sm" onClick={() => update(l.key, { received: v })}>
                        {i === 0 ? 'Exacto' : money(v).replace('.00', '')}
                      </button>
                    ))}
                  </div>
                  <div className="strong" aria-live="polite">
                    {change != null && change >= 0 ? <>Vuelto: <span style={{ color: 'var(--green-700)', fontSize: '1.2rem' }}>{money(change)}</span></> : ' '}
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}
      <div className="row between">
        <button type="button" className="btn btn-ghost btn-sm" disabled={lines.length >= 8}
          onClick={() => setLines((ls) => [...ls, { ...newLine(methods, check.remaining > 0 ? check.remaining : null), methodId: methods.find((x) => x.kind !== 'EFECTIVO')?.id ?? methods[0]?.id }])}>
          <Icon name="plus" size={16} /> Dividir pago (agregar otro medio)
        </button>
        <div className={`pay-status ${check.remaining === 0 ? 'ok' : 'bad'}`} aria-live="polite">
          {check.remaining === 0 ? '✓ Monto completo' : check.remaining > 0 ? `Falta ${money(check.remaining)}` : `Excede ${money(-check.remaining)}`}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cobrar un pedido
// ---------------------------------------------------------------------------
export function PayModal({ orderId, onClose }) {
  const toast = useToast();
  const { catalog } = useCaja();
  const methods = useMemo(() => (catalog.data?.paymentMethods || []).filter((m) => m.active), [catalog.data]);
  const order = useLive(() => api.get(`/orders/${orderId}`).then((r) => r.order), ['orders'], [orderId]);
  const key = useRef(newKey());
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const o = order.data;
  const total = o?.totalCents ?? 0;

  useEffect(() => {
    if (!o || !methods.length) return;
    setLines((ls) => {
      if (!ls.length) return [newLine(methods, total)];
      if (ls.length === 1 && ls[0].amount !== total) return [{ ...ls[0], amount: total, received: null }];
      return ls;
    });
  }, [o?.totalCents, methods.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const check = checkLines(lines, methods, total);

  const submit = async () => {
    if (!check.ok) return setError(check.problem);
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/orders/${orderId}/pay`, { idempotencyKey: key.current, lines: check.payload });
      setDone({ ...r.payment, order: r.order });
      toast(`${r.order.label} cobrado: ${money(r.payment.totalCents)}`);
    } catch (e) {
      setError(e.message);
      if (e.code === 'SUM_MISMATCH') order.reload();
    }
    setBusy(false);
    return null;
  };

  if (done) {
    const change = done.lines.reduce((s, l) => s + (l.changeCents || 0), 0);
    return (
      <Modal title="Cobro registrado" onClose={onClose}
        footer={<button type="button" className="btn btn-primary btn-lg" onClick={onClose} autoFocus>Listo</button>}>
        <div className="stack">
          <div className="pay-total"><span>Total cobrado</span><b>{money(done.totalCents)}</b></div>
          <ul className="timeline">
            {done.lines.map((l, i) => (
              <li key={i}><b>{l.methodName}</b><span>{money(l.amountCents)}{l.receivedCents != null ? ` · recibido ${money(l.receivedCents)}` : ''}</span></li>
            ))}
          </ul>
          {change > 0 && <div className="notice info" style={{ fontSize: '1.3rem' }}><b>Vuelto a entregar: {money(change)}</b></div>}
          <p className="muted small">
            {done.order?.isOpen
              ? 'El pedido sigue en cocina: el mozo lo verá como cobrado y se cerrará al entregarlo.'
              : done.order?.tipo === 'MESA' ? 'La mesa quedó libre.' : 'Pedido cerrado.'}
          </p>
        </div>
      </Modal>
    );
  }

  const payable = o && o.isOpen && o.payStatus === 'PENDIENTE' && !['BORRADOR', 'ANULADO'].includes(o.prepStatus);
  return (
    <Modal
      title={o ? `Cobrar · ${o.numero ? `#${o.numero} ` : ''}${o.label}` : 'Cobrar'}
      onClose={busy ? undefined : onClose}
      wide
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="button" className="btn btn-gold btn-lg" onClick={submit} disabled={busy || !payable || !check.ok}>
            {busy ? 'Registrando…' : `Registrar cobro ${money(total)}`}
          </button>
        </>
      )}
    >
      {!o ? (order.error ? <ErrorBox error={order.error} /> : <Loading />) : (
        <div className="grid-2">
          <div className="stack">
            <div className="row between"><PrepChip status={o.prepStatus} /><span className="muted small">Mozo: {o.createdBy.name}</span></div>
            <table className="table">
              <tbody>
                {o.items.filter((i) => i.status === 'ACTIVO').map((i) => (
                  <tr key={i.id}>
                    <td className="num strong">{i.quantity}</td>
                    <td>{i.productName}{i.notes ? <div className="small muted">{i.notes}</div> : null}</td>
                    <td className="r num">{money(i.subtotalCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="pay-total"><span>Total a cobrar</span><b>{money(total)}</b></div>
            {!payable && <Notice type="warn" title="Este pedido no se puede cobrar">{o.payStatus === 'PAGADO' ? 'Ya fue cobrado.' : 'Está anulado, cerrado o es un borrador.'}</Notice>}
          </div>
          <div className="stack">
            {methods.length ? <PaymentLines total={total} methods={methods} lines={lines} setLines={setLines} /> : <Loading />}
            <ErrorBox error={error} />
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Pedidos por cobrar
// ---------------------------------------------------------------------------
export function CobrarPage() {
  const { pending, open } = useCaja();
  const [paying, setPaying] = useState(null);
  const [detail, setDetail] = useState(null);
  const list = [...pending].sort((a, b) => (b.billRequestedAt ? 1 : 0) - (a.billRequestedAt ? 1 : 0) || (a.numero || 0) - (b.numero || 0));
  return (
    <>
      <PageHead title="Cobrar pedidos" sub="Pedidos enviados a cocina que aún no se cobran. Los que piden la cuenta aparecen primero." />
      <div className="panel">
        {open.loading && !open.data ? <Loading /> : !list.length ? <Empty title="No hay pedidos pendientes de cobro" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>N°</th><th>Pedido</th><th>Mozo</th><th>Hora</th><th>Cocina</th><th className="r">Total</th><th /></tr></thead>
              <tbody>
                {list.map((o) => (
                  <tr key={o.id}>
                    <td className="strong">#{o.numero}</td>
                    <td>{o.label} {o.billRequestedAt && <span className="chip gold">Pide cuenta {fmtTime(o.billRequestedAt)}</span>}</td>
                    <td>{o.createdBy.name}</td>
                    <td>{fmtTime(o.confirmedAt)}</td>
                    <td><PrepChip status={o.prepStatus} /></td>
                    <td className="r strong">{money(o.totalCents)}</td>
                    <td className="r nowrap">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDetail(o.id)}>Ver</button>{' '}
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => setPaying(o.id)}><Icon name="cash" size={16} /> Cobrar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {paying && <PayModal orderId={paying} onClose={() => setPaying(null)} />}
      {detail && <OrderDetailModal id={detail} onClose={() => setDetail(null)} onPay={(id) => { setDetail(null); setPaying(id); }} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Pedidos del día
// ---------------------------------------------------------------------------
const FILTERS = [
  { value: 'all', label: 'Todos' },
  { value: 'curso', label: 'En curso' },
  { value: 'pendiente', label: 'Por cobrar' },
  { value: 'pagado', label: 'Cobrados' },
  { value: 'anulado', label: 'Anulados' },
];

export function PedidosPage() {
  const orders = useLive(() => api.get('/orders').then((r) => r.orders), ['orders', 'caja']);
  const [filter, setFilter] = useState('all');
  const [detail, setDetail] = useState(null);
  const [paying, setPaying] = useState(null);
  const list = (orders.data || []).filter((o) => {
    if (filter === 'curso') return o.isOpen && !['BORRADOR', 'ANULADO'].includes(o.prepStatus) && o.prepStatus !== 'ENTREGADO';
    if (filter === 'pendiente') return o.isOpen && o.payStatus === 'PENDIENTE' && !['BORRADOR', 'ANULADO'].includes(o.prepStatus);
    if (filter === 'pagado') return o.payStatus === 'PAGADO';
    if (filter === 'anulado') return o.prepStatus === 'ANULADO';
    return true;
  });
  return (
    <>
      <PageHead title="Pedidos del día" sub="Todos los pedidos de la jornada abierta y los pendientes de días anteriores.">
        <Seg options={FILTERS} value={filter} onChange={setFilter} label="Filtrar pedidos" />
      </PageHead>
      <ErrorBox error={orders.error} onRetry={orders.reload} />
      <div className="panel">
        {orders.loading && !orders.data ? <Loading /> : !list.length ? <Empty title="No hay pedidos para mostrar" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>N°</th><th>Pedido</th><th>Mozo</th><th>Hora</th><th>Cocina</th><th>Cobro</th><th className="r">Total</th><th /></tr></thead>
              <tbody>
                {list.map((o) => (
                  <tr key={o.id} className="clickable" onClick={() => setDetail(o.id)}>
                    <td className="strong">{o.numero ? `#${o.numero}` : '—'}</td>
                    <td>{o.label}{o.origen === 'CONTINGENCIA' && <span className="chip wood" style={{ marginLeft: 6 }}>Talonario</span>}</td>
                    <td>{o.createdBy.name}</td>
                    <td>{fmtTime(o.occurredAt || o.confirmedAt || o.createdAt)}</td>
                    <td><PrepChip status={o.prepStatus} /></td>
                    <td>{o.prepStatus === 'ANULADO' ? '—' : <PayChip status={o.payStatus} />}</td>
                    <td className="r strong">{money(o.totalCents)}</td>
                    <td className="r">
                      {o.isOpen && o.payStatus === 'PENDIENTE' && !['BORRADOR', 'ANULADO'].includes(o.prepStatus) && (
                        <button type="button" className="btn btn-primary btn-sm" onClick={(e) => { e.stopPropagation(); setPaying(o.id); }}>Cobrar</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {detail && <OrderDetailModal id={detail} onClose={() => setDetail(null)} onPay={(id) => { setDetail(null); setPaying(id); }} />}
      {paying && <PayModal orderId={paying} onClose={() => setPaying(null)} />}
    </>
  );
}

const CHANGE_LABEL = {
  CREADO: 'Creado', CONFIRMADO: 'Enviado a cocina', ADICIONAL: 'Adicional', CANTIDAD: 'Cantidad', ELIMINADO: 'Quitado',
  OBSERVACION: 'Observación', ESTADO: 'Cocina', ENTREGADO: 'Entregado', CUENTA: 'Pidió la cuenta', PAGADO: 'Cobrado',
  COBRO_ANULADO: 'Cobro anulado', ANULADO: 'Pedido anulado', DESCARTADO: 'Descartado', CONTINGENCIA: 'Talonario',
};

function changeDetail(c) {
  if (c.type === 'ADICIONAL') return `+${c.qtyAfter} ${c.productName}${c.detail ? ` (${c.detail})` : ''}`;
  if (c.type === 'CANTIDAD') return `${c.productName}: ${c.qtyBefore} → ${c.qtyAfter}`;
  if (c.type === 'ELIMINADO') return `${c.productName} (${c.qtyBefore})`;
  return c.detail || '';
}

export function OrderDetailModal({ id, onClose, onPay }) {
  const { caja } = useCaja();
  const order = useLive(() => api.get(`/orders/${id}`).then((r) => r.order), ['orders'], [id]);
  const [annulPay, setAnnulPay] = useState(null);
  const [annulOrder, setAnnulOrder] = useState(false);
  const o = order.data;
  const sessionId = caja.data?.session?.id;
  return (
    <Modal title={o ? `${o.numero ? `Pedido #${o.numero} · ` : ''}${o.label}` : 'Pedido'} onClose={onClose} wide
      footer={o && (
        <>
          {o.isOpen && o.origen === 'NORMAL' && !['BORRADOR', 'ANULADO'].includes(o.prepStatus) && o.payStatus === 'PENDIENTE' && (
            <button type="button" className="btn btn-ghost" style={{ color: 'var(--red-600)', marginRight: 'auto' }} onClick={() => setAnnulOrder(true)}>Anular pedido</button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cerrar</button>
          {o.isOpen && o.payStatus === 'PENDIENTE' && !['BORRADOR', 'ANULADO'].includes(o.prepStatus) && (
            <button type="button" className="btn btn-primary" onClick={() => onPay(o.id)}><Icon name="cash" /> Cobrar {money(o.totalCents)}</button>
          )}
        </>
      )}>
      {!o ? (order.error ? <ErrorBox error={order.error} /> : <Loading />) : (
        <div className="grid-2">
          <div className="stack">
            <div className="row"><PrepChip status={o.prepStatus} />{o.prepStatus !== 'ANULADO' && <PayChip status={o.payStatus} />}{o.origen === 'CONTINGENCIA' && <span className="chip wood">Talonario {o.contingencyRef}</span>}</div>
            {o.annulReason && <Notice type="warn" title="Motivo de anulación">{o.annulReason}</Notice>}
            <table className="table">
              <tbody>
                {o.items.map((i) => (
                  <tr key={i.id} style={i.status === 'CANCELADO' ? { color: 'var(--red-600)', textDecoration: 'line-through' } : undefined}>
                    <td className="num strong">{i.quantity}</td>
                    <td>{i.productName}{i.isAdditional && <span className="chip gold" style={{ marginLeft: 6 }}>Adicional</span>}{i.notes ? <div className="small muted">{i.notes}</div> : null}</td>
                    <td className="r num">{money(i.quantity * i.unitPriceCents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td /><td>Total</td><td className="r">{money(o.totalCents)}</td></tr></tfoot>
            </table>
            {o.notes && <p><b>Observaciones:</b> {o.notes}</p>}
            {(o.payments || []).map((p) => (
              <div key={p.id} className="panel panel-pad stack" style={{ gap: 6 }}>
                <div className="row between">
                  <b>Cobro {fmtDateTime(p.createdAt)} · {p.createdBy}</b>
                  <span className={`chip ${p.status === 'VALIDO' ? 'green' : 'danger'}`}>{p.status === 'VALIDO' ? 'Válido' : 'Anulado'}</span>
                </div>
                {p.lines.map((l, i) => (
                  <div key={i} className="small">{l.methodName}: {money(l.amountCents)}{l.receivedCents != null ? ` (recibido ${money(l.receivedCents)}, vuelto ${money(l.changeCents)})` : ''}</div>
                ))}
                {p.status === 'ANULADO' && <div className="small muted">Anulado por {p.annulledBy} · {p.annulReason}</div>}
                {p.status === 'VALIDO' && p.cajaSessionId === sessionId && o.origen === 'NORMAL' && (
                  <div><button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--red-600)' }} onClick={() => setAnnulPay(p)}>Anular este cobro</button></div>
                )}
              </div>
            ))}
          </div>
          <div className="stack">
            <h3>Historial del pedido</h3>
            <ul className="timeline">
              {(o.changes || []).map((c) => (
                <li key={c.id}>
                  <time>{fmtTime(c.createdAt)}</time>
                  <span><b>{CHANGE_LABEL[c.type] || c.type}</b> {changeDetail(c)} <span className="muted">· {c.userName}</span></span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {annulPay && <AnnulPaymentModal payment={annulPay} onClose={() => setAnnulPay(null)} />}
      {annulOrder && o && <AnnulModal order={o} onClose={() => setAnnulOrder(false)} onDone={() => setAnnulOrder(false)} />}
    </Modal>
  );
}

function AnnulPaymentModal({ payment, onClose }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (reason.trim().length < 5) return setError('Escriba el motivo (mínimo 5 caracteres)');
    setBusy(true);
    setError(null);
    try {
      await api.post(`/payments/${payment.id}/annul`, { reason: reason.trim(), password });
      toast('Cobro anulado. El pedido volvió a quedar pendiente de cobro.');
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
    return null;
  };
  return (
    <Modal title={`Anular cobro de ${money(payment.totalCents)}`} onClose={busy ? undefined : onClose}>
      <form className="stack" onSubmit={submit}>
        <Notice type="warn">El pedido volverá a quedar pendiente de cobro. Quedará registrado quién lo anuló, cuándo y por qué.</Notice>
        <Field label="Motivo"><textarea className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
        <Field label="Su contraseña de cajero (autorización)">
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Volver</button>
          <button type="submit" className="btn btn-danger" disabled={busy}>{busy ? 'Anulando…' : 'Anular cobro'}</button>
        </div>
      </form>
    </Modal>
  );
}
