import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { useLive, useLiveEvent } from './live.jsx';
import {
  Topbar, Icon, Loading, ErrorBox, Empty, Notice, PrepChip, Modal, ConfirmModal, Field, useSession, useToast,
} from './ui.jsx';
import { money, fmtTime, PREP_LABEL, plural } from './format.js';

const activeItems = (o) => o.items.filter((i) => i.status === 'ACTIVO');
const itemsSig = (o) => activeItems(o).map((i) => `${i.id}:${i.quantity}:${i.notes || ''}`).join('|');

export default function MozoApp() {
  const { mesas, user } = useSession();
  const toast = useToast();
  const [tab, setTab] = useState('mesas');
  const [editingId, setEditingId] = useState(null);
  const [creating, setCreating] = useState(false);
  const orders = useLive(() => api.get('/orders/open').then((r) => r.orders), ['orders']);
  const caja = useLive(() => api.get('/caja/current'), ['caja']);
  const catalog = useLive(() => api.get('/catalog'), ['catalog']);

  const list = orders.data || [];
  const byMesa = new Map(list.filter((o) => o.tipo === 'MESA').map((o) => [o.mesa, o]));
  const llevar = list.filter((o) => o.tipo === 'LLEVAR');
  const sent = list.filter((o) => o.prepStatus !== 'BORRADOR');
  const ready = list.filter((o) => o.prepStatus === 'LISTO');
  const cajaOpen = Boolean(caja.data?.session);

  const create = async (tipo, mesa) => {
    if (creating) return;
    setCreating(true);
    try {
      const { order } = await api.post('/orders', { tipo, mesa });
      setEditingId(order.id);
    } catch (e) {
      if (e.code === 'MESA_OCUPADA' && e.body.orderId) setEditingId(e.body.orderId);
      else toast(e.message, 'error');
    }
    setCreating(false);
  };

  const openMesa = (n) => {
    const o = byMesa.get(n);
    if (o) setEditingId(o.id);
    else if (!cajaOpen) toast('La caja aún no está abierta', 'warn');
    else create('MESA', n);
  };

  const deliver = async (o) => {
    try {
      await api.post(`/orders/${o.id}/deliver`);
      toast(`${o.label} entregado`);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  if (editingId) {
    return (
      <OrderEditor
        id={editingId}
        catalog={catalog.data}
        onClose={() => {
          setEditingId(null);
          orders.reload();
        }}
      />
    );
  }

  return (
    <div className="mozo">
      <Topbar showClock={false} />
      <main className="mozo-main">
        {caja.data && !cajaOpen && (
          <Notice type="warn" title="La caja aún no está abierta">
            Podrá registrar pedidos cuando el cajero haga la apertura del día.
          </Notice>
        )}
        {ready.length > 0 && tab !== 'pedidos' && (
          <button type="button" className="notice info" style={{ cursor: 'pointer', textAlign: 'left' }} onClick={() => setTab('pedidos')}>
            <Icon name="bell" />
            <div><b>{plural(ready.length, 'pedido listo', 'pedidos listos')} para entregar</b>Toque para verlos.</div>
          </button>
        )}
        <ErrorBox error={orders.error} onRetry={orders.reload} />

        {tab === 'mesas' && (
          <>
            <div className="section-title">
              <h2>Mesas</h2>
              <span className="muted small">Hola, {user.fullName.split(' ')[0]}</span>
            </div>
            {orders.loading && !orders.data ? <Loading /> : (
              <div className="mesas">
                {Array.from({ length: mesas }, (_, i) => i + 1).map((n) => (
                  <MesaCard key={n} n={n} order={byMesa.get(n)} onOpen={() => openMesa(n)} disabled={creating} />
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'llevar' && (
          <>
            <div className="section-title"><h2>Para llevar</h2></div>
            <button type="button" className="btn btn-gold btn-lg btn-block" disabled={!cajaOpen || creating} onClick={() => create('LLEVAR')}>
              <Icon name="plus" /> Nuevo pedido para llevar
            </button>
            <div className="llevar-list">
              {llevar.length === 0 && <Empty title="No hay pedidos para llevar abiertos" />}
              {llevar.map((o) => <OrderRow key={o.id} o={o} onOpen={() => setEditingId(o.id)} onDeliver={() => deliver(o)} />)}
            </div>
          </>
        )}

        {tab === 'pedidos' && (
          <>
            <div className="section-title"><h2>Pedidos en curso</h2></div>
            <div className="llevar-list">
              {sent.length === 0 && <Empty title="No hay pedidos enviados a cocina" />}
              {[...sent]
                .sort((a, b) => (a.prepStatus === 'LISTO' ? -1 : 0) - (b.prepStatus === 'LISTO' ? -1 : 0) || a.numero - b.numero)
                .map((o) => <OrderRow key={o.id} o={o} onOpen={() => setEditingId(o.id)} onDeliver={() => deliver(o)} />)}
            </div>
          </>
        )}
      </main>
      <nav className="bottom-nav" aria-label="Secciones">
        <button type="button" aria-current={tab === 'mesas' ? 'page' : undefined} onClick={() => setTab('mesas')}>
          <Icon name="grid" /> Mesas
        </button>
        <button type="button" aria-current={tab === 'llevar' ? 'page' : undefined} onClick={() => setTab('llevar')}>
          <Icon name="bag" /> Para llevar {llevar.length ? `(${llevar.length})` : ''}
        </button>
        <button type="button" aria-current={tab === 'pedidos' ? 'page' : undefined} onClick={() => setTab('pedidos')}>
          <Icon name="list" /> Pedidos {ready.length ? `· ${ready.length} listo${ready.length > 1 ? 's' : ''}` : ''}
        </button>
      </nav>
    </div>
  );
}

function MesaCard({ n, order, onOpen, disabled }) {
  const draft = order?.prepStatus === 'BORRADOR';
  const cls = !order ? '' : draft ? 'draft' : 'busy';
  let state = 'Libre';
  if (draft) state = 'Borrador (sin enviar)';
  else if (order) state = order.prepStatus === 'LISTO' ? '¡Listo para entregar!' : `#${order.numero} · ${PREP_LABEL[order.prepStatus]}`;
  if (order?.payStatus === 'PAGADO') state += ' · Cobrado';
  return (
    <button type="button" className={`mesa ${cls}`} onClick={onOpen} disabled={disabled} aria-label={`Mesa ${n}: ${state}`}>
      <span className="n"><small>Mesa</small>{n}</span>
      <span className="state">{state}</span>
      {order && <span className="total">{money(order.totalCents)}</span>}
      {order?.billRequestedAt && <span className="bill chip gold">Cuenta</span>}
    </button>
  );
}

function OrderRow({ o, onOpen, onDeliver }) {
  const count = activeItems(o).reduce((s, i) => s + i.quantity, 0);
  return (
    <div className="order-row" role="group" aria-label={o.label}>
      <button type="button" className="grow" style={{ all: 'unset', cursor: 'pointer', flex: 1, minWidth: 0 }} onClick={onOpen}>
        <div className="title">{o.numero ? `#${o.numero} · ` : ''}{o.label}</div>
        <div className="meta">
          {plural(count, 'producto', 'productos')} · {money(o.totalCents)}{o.payStatus === 'PAGADO' ? ' · Cobrado' : ''}
          {o.confirmedAt ? ` · ${fmtTime(o.confirmedAt)}` : ''}
        </div>
      </button>
      <PrepChip status={o.prepStatus} />
      {o.prepStatus === 'LISTO' && (
        <button type="button" className="btn btn-primary btn-sm" onClick={onDeliver}><Icon name="check" size={16} /> Entregado</button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Editor de pedido: borrador → confirmar y enviar; luego modificaciones con registro.
// ---------------------------------------------------------------------------
function linesFrom(o) {
  const draft = o.prepStatus === 'BORRADOR';
  const deliveredAt = o.deliveredAt ? new Date(o.deliveredAt).getTime() : null;
  return activeItems(o).map((i) => ({
    key: `i${i.id}`,
    id: i.id,
    productId: i.productId,
    name: i.productName,
    price: i.unitPriceCents,
    quantity: i.quantity,
    sentQty: draft ? null : i.quantity,
    notes: i.notes || '',
    isAdditional: i.isAdditional,
    // Ya servido al cliente: el mozo no puede quitarlo (solo el cajero anula).
    served: deliveredAt != null && i.sentAt != null && new Date(i.sentAt).getTime() <= deliveredAt,
  }));
}

function OrderEditor({ id, catalog, onClose }) {
  const toast = useToast();
  const [order, setOrder] = useState(null);
  const [lines, setLines] = useState([]);
  const [notes, setNotes] = useState('');
  const [dirty, setDirty] = useState(false);
  const [stale, setStale] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [tab, setTab] = useState('carta');
  const [cat, setCat] = useState('all');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [annul, setAnnul] = useState(false);
  const [leave, setLeave] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const orderRef = useRef(null);
  orderRef.current = order;

  const adopt = (o) => {
    setOrder(o);
    setLines(linesFrom(o));
    setNotes(o.notes || '');
    setDirty(false);
    setStale(false);
  };

  const fetchOrder = async (force = false) => {
    try {
      const { order: o } = await api.get(`/orders/${id}`);
      const base = orderRef.current;
      if (force || !base || !dirtyRef.current) adopt(o);
      else if (itemsSig(o) === itemsSig(base) && (o.notes || '') === (base.notes || '') && o.isOpen) setOrder(o);
      // Otro equipo cambió los productos: se conserva la versión base para que el
      // servidor rechace el envío (VERSION_CONFLICT) en vez de pisar esos cambios.
      else setStale(true);
      setLoadError(null);
    } catch (e) {
      setLoadError(e);
    }
  };

  useEffect(() => {
    fetchOrder(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useLiveEvent(['orders'], () => fetchOrder());

  useEffect(() => {
    if (order && order.prepStatus !== 'BORRADOR' && tab === 'carta' && !dirty && lines.length) setTab('pedido');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.id]);

  const products = useMemo(
    () => (catalog?.products || []).filter((p) => p.active && p.priceCents != null),
    [catalog],
  );
  const categories = useMemo(
    () => (catalog?.categories || []).filter((c) => products.some((p) => p.categoryId === c.id)),
    [catalog, products],
  );

  if (loadError && !order) {
    return (
      <div className="editor">
        <div className="editor-body"><ErrorBox error={loadError} onRetry={() => fetchOrder(true)} />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Volver</button>
        </div>
      </div>
    );
  }
  if (!order) return <div className="editor"><Loading /></div>;

  const isDraft = order.prepStatus === 'BORRADOR';
  const editable = order.isOpen && order.payStatus !== 'PAGADO' && order.prepStatus !== 'ANULADO';
  const total = lines.reduce((s, l) => s + l.price * l.quantity, 0);
  const qtyOf = (pid) => lines.filter((l) => l.productId === pid).reduce((s, l) => s + l.quantity, 0);
  const touch = () => setDirty(true);

  const add = (p) => {
    if (!editable) return;
    setLines((ls) => {
      const idx = ls.findIndex((l) => l.productId === p.id && !l.notes && (isDraft || l.id == null));
      if (idx >= 0) return ls.map((l, i) => (i === idx ? { ...l, quantity: Math.min(999, l.quantity + 1) } : l));
      return [...ls, {
        key: `n${Date.now()}${Math.random()}`, id: null, productId: p.id, name: p.name, price: p.priceCents,
        quantity: 1, sentQty: null, notes: '', isAdditional: !isDraft,
      }];
    });
    navigator.vibrate?.(8);
    touch();
  };
  const setQty = (key, q) => {
    setLines((ls) => ls
      .map((l) => (l.key === key ? { ...l, quantity: Math.max(l.served ? l.sentQty : 0, Math.min(999, q)) } : l))
      .filter((l) => l.quantity > 0 || l.sentQty != null));
    touch();
  };
  const setLineNotes = (key, v) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, notes: v.slice(0, 120) } : l)));
    touch();
  };

  const save = async (confirm) => {
    setBusy(true);
    try {
      const { order: o } = await api.post(`/orders/${id}/save`, {
        version: order.version,
        notes,
        confirm,
        items: lines.filter((l) => l.quantity > 0).map((l) => ({
          ...(l.id != null ? { id: l.id } : {}), productId: l.productId, quantity: l.quantity, notes: l.notes,
        })),
      });
      adopt(o);
      setReview(false);
      if (confirm) {
        toast(`Pedido #${o.numero} enviado a cocina`);
        onClose();
      } else if (isDraft) {
        toast('Borrador guardado');
        onClose();
      } else {
        toast('Cambios enviados a cocina');
      }
    } catch (e) {
      setReview(false);
      if (e.code === 'VERSION_CONFLICT') {
        toast('Otro usuario modificó este pedido. Se cargó la versión actual: revise y vuelva a aplicar sus cambios.', 'error');
        fetchOrder(true);
      } else {
        toast(e.message, 'error');
      }
    }
    setBusy(false);
  };

  const simple = async (path, msg, body) => {
    setBusy(true);
    try {
      const { order: o } = await api.post(`/orders/${id}/${path}`, body);
      adopt(o);
      toast(msg);
      return o;
    } catch (e) {
      toast(e.message, 'error');
      return null;
    } finally {
      setBusy(false);
    }
  };

  // Un borrador vacío (en el servidor) no debe dejar la mesa ocupada.
  const close = async () => {
    if (isDraft && order.isOpen && activeItems(order).length === 0) {
      try {
        await api.post(`/orders/${id}/discard`);
      } catch {
        /* si falla, la mesa queda con el borrador y se puede descartar luego */
      }
    }
    onClose();
  };

  const goBack = async () => {
    if (dirty && editable) return setLeave(true);
    await close();
    return null;
  };

  const changes = isDraft ? [] : describeChanges(lines, order, notes);
  // Un pedido cobrado que sigue en cocina también se marca como entregado.
  const canDeliver = order.isOpen && order.prepStatus === 'LISTO' && !dirty;
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  const sentLines = lines.filter((l) => l.sentQty != null);
  const newLines = lines.filter((l) => l.sentQty == null);
  const visibleProducts = cat === 'all' ? products : products.filter((p) => p.categoryId === cat);

  return (
    <div className="editor">
      <header className="editor-head">
        <div className="row">
          <button type="button" className="icon-btn" onClick={goBack} aria-label="Volver"><Icon name="back" /></button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1>{order.label}</h1>
            <div className="sub">
              {isDraft ? 'Borrador · aún no se envía a cocina' : `Pedido #${order.numero} · ${PREP_LABEL[order.prepStatus]}`}
              {order.billRequestedAt ? ` · cuenta pedida ${fmtTime(order.billRequestedAt)}` : ''}
            </div>
          </div>
          {!isDraft && <PrepChip status={order.prepStatus} />}
        </div>
        <div className="editor-tabs" role="group" aria-label="Vista">
          <button type="button" aria-pressed={tab === 'carta'} onClick={() => setTab('carta')}>Carta</button>
          <button type="button" aria-pressed={tab === 'pedido'} onClick={() => setTab('pedido')}>Pedido ({count})</button>
        </div>
      </header>

      <main className="editor-body">
        {!editable && (
          <Notice type="warn" title={order.payStatus === 'PAGADO' ? 'Pedido cobrado' : 'Pedido cerrado'}>
            {order.prepStatus === 'ANULADO' ? `Anulado: ${order.annulReason || ''}` : 'Ya no se puede modificar.'}
          </Notice>
        )}
        {stale && (
          <Notice type="warn" title="Este pedido cambió en otro equipo">
            <div>Sus cambios aún no se guardaron. <button type="button" className="btn-link" onClick={() => fetchOrder(true)}>Cargar la versión actual</button></div>
          </Notice>
        )}

        {tab === 'carta' && (
          <>
            {!products.length && <Empty title="No hay productos disponibles">Gerencia debe registrar los precios en la carta.</Empty>}
            <div className="cat-chips" role="group" aria-label="Categorías">
              <button type="button" aria-pressed={cat === 'all'} onClick={() => setCat('all')}>Todo</button>
              {categories.map((c) => (
                <button key={c.id} type="button" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{c.name}</button>
              ))}
            </div>
            <div className="products">
              {visibleProducts.map((p) => {
                const q = qtyOf(p.id);
                // "Chicha de morada · 1 L" → nombre y tamaño por separado, para leerlo de un vistazo.
                const [base, size] = p.name.split(' · ');
                return (
                  <button key={p.id} type="button" className="product-btn" onClick={() => add(p)} disabled={!editable}
                    aria-label={`Agregar ${p.name}, ${money(p.priceCents)}${q ? `, ${q} en el pedido` : ''}`}>
                    <span className="pname">{base}{size && <span className="psize">{size}</span>}</span>
                    <span className="price">{money(p.priceCents)}</span>
                    {q > 0 && <span className="badge">{q}</span>}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {tab === 'pedido' && (
          <>
            {!lines.length && <Empty title="El pedido está vacío">Agregue productos desde la carta.</Empty>}
            {sentLines.length > 0 && <div className="group-label">Enviado a cocina</div>}
            <div className="lines">
              {sentLines.map((l) => <LineRow key={l.key} l={l} editable={editable} isDraft={isDraft} setQty={setQty} setNotes={setLineNotes} />)}
            </div>
            {newLines.length > 0 && <div className="group-label">{isDraft ? 'Productos' : 'Nuevos · por enviar'}</div>}
            <div className="lines">
              {newLines.map((l) => <LineRow key={l.key} l={l} editable={editable} isDraft={isDraft} setQty={setQty} setNotes={setLineNotes} />)}
            </div>
            <Field label="Observaciones del pedido">
              <textarea className="input" maxLength={300} value={notes} disabled={!editable}
                placeholder="Ej.: cliente apurado, todo para compartir…"
                onChange={(e) => { setNotes(e.target.value); touch(); }} />
            </Field>
            {editable && !isDraft && !dirty && (
              <div className="row between">
                <button type="button" className="btn btn-ghost" disabled={busy || Boolean(order.billRequestedAt)}
                  onClick={() => simple('request-bill', 'Se avisó al cajero que el cliente pide la cuenta')}>
                  <Icon name="receipt" /> {order.billRequestedAt ? 'Cuenta solicitada' : 'Pedir la cuenta'}
                </button>
                {order.deliveredAt ? (
                  <span className="small muted">Ya entregado: para anular, pida al cajero</span>
                ) : (
                  <button type="button" className="btn btn-link" style={{ color: 'var(--red-600)' }} onClick={() => setAnnul(true)}>
                    Anular pedido
                  </button>
                )}
              </div>
            )}
            {editable && isDraft && (
              <button type="button" className="btn btn-link" style={{ color: 'var(--red-600)', alignSelf: 'flex-start' }}
                onClick={async () => { if (await simple('discard', 'Borrador descartado')) onClose(); }}>
                Descartar borrador
              </button>
            )}
          </>
        )}
      </main>

      <div className="action-bar">
        <div className="inner">
          <div className="total"><span>Total</span><b>{money(total)}</b></div>
          {editable && isDraft && (
            <div className="btns">
              <button type="button" className="btn btn-ghost btn-lg" disabled={busy} onClick={() => save(false)}>Guardar borrador</button>
              <button type="button" className="btn btn-gold btn-lg" disabled={busy || !lines.length} onClick={() => setReview(true)}>
                <Icon name="send" /> Confirmar y enviar
              </button>
            </div>
          )}
          {editable && !isDraft && dirty && (
            <div className="btns">
              <button type="button" className="btn btn-ghost btn-lg" disabled={busy} onClick={() => adopt(order)}>
                <Icon name="undo" /> Deshacer
              </button>
              <button type="button" className="btn btn-gold btn-lg" disabled={busy || !changes.length} onClick={() => setReview(true)}>
                <Icon name="send" /> Enviar cambios
              </button>
            </div>
          )}
          {canDeliver && (
            <div className="btns one">
              <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={() => simple('deliver', 'Pedido entregado')}>
                <Icon name="check" /> Marcar como entregado
              </button>
            </div>
          )}
          {!canDeliver && (!editable || (!isDraft && !dirty)) && (
            <div className="btns one">
              <button type="button" className="btn btn-ghost btn-lg" onClick={onClose}>Volver</button>
            </div>
          )}
        </div>
      </div>

      {review && (
        <Modal
          title={isDraft ? 'Confirmar pedido' : 'Confirmar cambios'}
          onClose={busy ? undefined : () => setReview(false)}
          footer={(
            <>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setReview(false)}>Seguir editando</button>
              <button type="button" className="btn btn-gold" disabled={busy} onClick={() => save(isDraft)}>
                {busy ? 'Enviando…' : 'Enviar a cocina'}
              </button>
            </>
          )}
        >
          <div className="stack">
            <h3>{order.label}</h3>
            {isDraft ? (
              <ul className="timeline">
                {lines.map((l) => (
                  <li key={l.key}><b className="num">{l.quantity} ×</b><span>{l.name}{l.notes ? ` — ${l.notes}` : ''} <span className="muted">({money(l.price * l.quantity)})</span></span></li>
                ))}
              </ul>
            ) : (
              <ul className="timeline">
                {changes.map((c, i) => <li key={i}><b>{c.tag}</b><span>{c.text}</span></li>)}
              </ul>
            )}
            {notes && <p><b>Observaciones:</b> {notes}</p>}
            <div className="pay-total"><span>Total</span><b>{money(total)}</b></div>
          </div>
        </Modal>
      )}

      {annul && (
        <AnnulModal
          order={order}
          onClose={() => setAnnul(false)}
          onDone={() => { setAnnul(false); onClose(); }}
        />
      )}

      {leave && (
        <ConfirmModal title="Cambios sin guardar" confirmLabel="Salir sin guardar" danger
          onClose={() => setLeave(false)} onConfirm={async () => { setLeave(false); await close(); }}>
          <p>Tiene cambios que aún no se enviaron. Si sale ahora, se perderán.</p>
        </ConfirmModal>
      )}
    </div>
  );
}

function LineRow({ l, editable, isDraft, setQty, setNotes }) {
  const sent = l.sentQty != null;
  const removed = sent && l.quantity === 0;
  const extra = sent && l.quantity > l.sentQty ? l.quantity - l.sentQty : 0;
  const less = sent && l.quantity < l.sentQty && l.quantity > 0 ? l.sentQty - l.quantity : 0;
  const cls = !sent && !isDraft ? 'new' : less || removed ? 'reduced' : '';
  return (
    <div className={`line ${cls}`}>
      <div style={{ minWidth: 0 }}>
        <div className="lname" style={removed ? { textDecoration: 'line-through', color: 'var(--red-600)' } : undefined}>
          {l.name}
          {l.isAdditional && sent && <span className="chip gold" style={{ marginLeft: 6 }}>Adicional</span>}
        </div>
        <div className="lmeta">
          {money(l.price)} c/u · {money(l.price * l.quantity)}
          {extra > 0 && <b style={{ color: 'var(--gold-600)' }}> · +{extra} adicional</b>}
          {less > 0 && <b style={{ color: 'var(--ember)' }}> · −{less}</b>}
          {removed && <b style={{ color: 'var(--red-600)' }}> · se cancelará</b>}
        </div>
      </div>
      {editable ? (
        <div className="qty">
          <button type="button" onClick={() => setQty(l.key, l.quantity - 1)} disabled={l.quantity === 0 || (l.served && l.quantity <= l.sentQty)} aria-label={`Quitar uno de ${l.name}`}>
            <Icon name={l.quantity === 1 && !sent ? 'trash' : 'minus'} size={18} />
          </button>
          <span className="q" aria-live="polite">{l.quantity}</span>
          <button type="button" onClick={() => setQty(l.key, l.quantity + 1)} aria-label={`Agregar uno de ${l.name}`}>
            <Icon name="plus" size={18} />
          </button>
        </div>
      ) : <span className="q strong">× {l.quantity}</span>}
      <div className="lnote">
        {editable && !sent ? (
          <input className="input" style={{ minHeight: 40 }} maxLength={120} value={l.notes}
            placeholder="Observación (ej.: pierna, sin ensalada)" aria-label={`Observación de ${l.name}`}
            onChange={(e) => setNotes(l.key, e.target.value)} />
        ) : (l.notes ? <span className="small" style={{ fontStyle: 'italic', color: 'var(--wood-700)' }}>“{l.notes}”</span> : null)}
      </div>
    </div>
  );
}

function describeChanges(lines, order, notes) {
  const out = [];
  for (const l of lines) {
    if (l.sentQty == null) out.push({ tag: `+${l.quantity}`, text: `${l.name}${l.notes ? ` — ${l.notes}` : ''} (adicional)` });
    else if (l.quantity === 0) out.push({ tag: 'Quitar', text: `${l.name} (${l.sentQty})` });
    else if (l.quantity > l.sentQty) out.push({ tag: `+${l.quantity - l.sentQty}`, text: `${l.name} (adicional)` });
    else if (l.quantity < l.sentQty) out.push({ tag: `${l.sentQty}→${l.quantity}`, text: l.name });
  }
  if ((notes || '') !== (order.notes || '')) out.push({ tag: 'Nota', text: notes || '(sin observaciones)' });
  return out;
}

export function AnnulModal({ order, onClose, onDone }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (reason.trim().length < 3) return setError('Indique el motivo de la anulación');
    setBusy(true);
    setError(null);
    try {
      await api.post(`/orders/${order.id}/annul`, { reason: reason.trim() });
      toast(`Pedido #${order.numero} anulado`);
      onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
    return null;
  };
  return (
    <Modal
      title={`Anular pedido #${order.numero}`}
      onClose={busy ? undefined : onClose}
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Volver</button>
          <button type="button" className="btn btn-danger" onClick={submit} disabled={busy}>{busy ? 'Anulando…' : 'Anular pedido'}</button>
        </>
      )}
    >
      <div className="stack">
        <p>{order.label} · {money(order.totalCents)}. Cocina recibirá el aviso de anulación. Quedará registrado quién lo anuló y por qué.</p>
        <Field label="Motivo">
          <textarea className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
            placeholder="Ej.: el cliente se retiró antes de recibir su pedido" />
        </Field>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}
