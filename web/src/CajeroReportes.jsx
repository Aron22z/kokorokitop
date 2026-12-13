import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useLive } from './live.jsx';
import { Icon, Loading, ErrorBox, Empty, Notice, Modal, useSession, useToast } from './ui.jsx';
import { money, fmtDate, fmtTime, fmtDateTime, fmtDateLong, plural, KIND_LABEL, DIFF_LABEL } from './format.js';
import { PageHead, go } from './CajeroShared.jsx';

// ---------------------------------------------------------------------------
// Historial de cierres
// ---------------------------------------------------------------------------
export function HistorialPage() {
  const list = useLive(() => api.get('/caja/sessions').then((r) => r.sessions), ['caja']);
  const rows = list.data || [];
  return (
    <>
      <PageHead title="Historial de cierres" sub="Cada jornada guarda su reporte tal como quedó al cerrar la caja." />
      <ErrorBox error={list.error} onRetry={list.reload} />
      <div className="panel">
        {list.loading && !list.data ? <Loading /> : !rows.length ? <Empty title="Aún no hay jornadas registradas" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Jornada</th><th>Estado</th><th>Apertura</th><th>Cierre</th><th className="r">Ventas</th><th className="r">Pedidos</th><th className="r">Dif. efectivo</th><th className="r">Dif. Yape</th><th>WhatsApp</th></tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className="clickable" onClick={() => go('historial', s.id)}>
                    <td className="strong">{fmtDate(s.jornada)}</td>
                    <td><span className={`chip ${s.status === 'ABIERTA' ? 'gold' : 'green'}`}>{s.status === 'ABIERTA' ? 'Abierta' : 'Cerrada'}</span></td>
                    <td>{s.openedBy.name}<div className="small muted">{fmtTime(s.openedAt)}</div></td>
                    <td>{s.closedBy ? <>{s.closedBy.name}<div className="small muted">{fmtDateTime(s.closedAt)}</div></> : '—'}</td>
                    <td className="r strong">{s.totalSalesCents != null ? money(s.totalSalesCents) : '—'}</td>
                    <td className="r">{s.ordersCount ?? '—'}</td>
                    <td className="r"><Diff v={s.cashDiffCents} /></td>
                    <td className="r"><Diff v={s.yapeDiffCents} /></td>
                    <td>{s.shareCount ? <span className="chip green">✓ {s.shareCount}</span> : s.status === 'CERRADA' ? <span className="chip danger">Pendiente</span> : '—'}</td>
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

function Diff({ v }) {
  if (v == null) return <span className="muted">—</span>;
  const st = v > 0 ? 'SOBRANTE' : v < 0 ? 'FALTANTE' : 'COINCIDE';
  return <span className={`diff ${st}`}>{v === 0 ? 'Coincide' : money(v)}</span>;
}

// ---------------------------------------------------------------------------
// Reporte de una jornada (en vivo si está abierta; guardado si está cerrada)
// ---------------------------------------------------------------------------
export function SessionReportPage({ id }) {
  const { user } = useSession();
  const data = useLive(() => api.get(`/caja/sessions/${id}`), ['caja', 'orders'], [id]);
  const [share, setShare] = useState(false);
  useEffect(() => {
    if (sessionStorage.getItem('kk_share') === String(id)) {
      sessionStorage.removeItem('kk_share');
      setShare(true);
    }
  }, [id]);

  if (data.loading && !data.data) return <Loading />;
  if (data.error && !data.data) return <ErrorBox error={data.error} onRetry={data.reload} />;
  const { session, report } = data.data;
  const closed = session.status === 'CERRADA';
  return (
    <>
      <PageHead
        title={closed ? `Cierre del ${fmtDate(session.jornada)}` : `Reporte en vivo · ${fmtDate(session.jornada)}`}
        sub={closed
          ? `Cerrado por ${session.closedBy?.name} el ${fmtDateTime(session.closedAt)}${session.shareCount ? ` · compartido ${plural(session.shareCount, 'vez', 'veces')}` : ''}`
          : 'La caja sigue abierta: las cifras cambian con cada cobro.'}
      >
        {user.role === 'GERENCIA'
          ? <button type="button" className="btn btn-ghost" onClick={() => go('historial')}><Icon name="back" /> Historial</button>
          : <button type="button" className="btn btn-ghost" onClick={() => go('resumen')}><Icon name="back" /> Resumen</button>}
        <button type="button" className="btn btn-ghost" onClick={() => window.print()}><Icon name="printer" /> Imprimir</button>
        {closed && <button type="button" className="btn btn-primary" onClick={() => setShare(true)}><Icon name="chat" /> Compartir por WhatsApp</button>}
      </PageHead>
      <ReportView report={report} />
      {share && <WhatsAppModal session={session} onClose={() => { setShare(false); data.reload(); }} />}
    </>
  );
}

export function ReportView({ report: r }) {
  const maxBand = Math.max(1, ...r.bands.map((b) => b.salesCents));
  const maxProd = Math.max(1, ...r.products.map((p) => p.revenueCents));
  const c = r.closing;
  return (
    <div className="stack" style={{ gap: 18 }}>
      <p className="muted">{fmtDateLong(r.session.jornada)} · apertura {fmtTime(r.session.openedAt)} por {r.session.openedBy}</p>
      <div className="kpis">
        <div className="kpi"><div className="label">Venta total</div><div className="value">{money(r.sales.totalCents)}</div></div>
        <div className="kpi"><div className="label">Pedidos cobrados</div><div className="value">{r.sales.ordersCount}</div></div>
        <div className="kpi gold"><div className="label">Ticket promedio</div><div className="value">{money(r.sales.ticketCents)}</div></div>
        <div className="kpi wood"><div className="label">Ventas por talonario</div><div className="value">{r.contingency.count}</div><div className="hint">{money(r.contingency.totalCents)}</div></div>
      </div>

      <div className="analysis">
        <h3>Análisis del día</h3>
        {r.analysis.map((s, i) => <p key={i}>{s}</p>)}
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-head"><h2>Ventas por medio de pago</h2></div>
          <table className="table">
            <tbody>
              {Object.entries(r.sales.byKind).map(([k, v]) => (
                <tr key={k}><td>{KIND_LABEL[k]}</td><td style={{ width: '40%' }}><div className="bar"><i style={{ width: `${r.sales.totalCents ? (v / r.sales.totalCents) * 100 : 0}%` }} /></div></td><td className="r strong">{money(v)}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><td>Total</td><td /><td className="r">{money(r.sales.totalCents)}</td></tr></tfoot>
          </table>
        </div>
        <div className="panel">
          <div className="panel-head"><h2>Cuadre de dinero</h2>{!c && <span className="chip gold">Caja abierta</span>}</div>
          <table className="table">
            <thead><tr><th /><th className="r">Efectivo</th><th className="r">Yape</th></tr></thead>
            <tbody>
              <tr><td>Inicial</td><td className="r">{money(r.session.cashInitialCents)}</td><td className="r">{money(r.session.yapeInitialCents)}</td></tr>
              <tr><td>+ Ventas</td><td className="r">{money(r.sales.byKind.EFECTIVO)}</td><td className="r">{money(r.sales.byKind.YAPE)}</td></tr>
              <tr><td>+ Ingresos</td><td className="r">{money(r.movements.inByKind.EFECTIVO)}</td><td className="r">{money(r.movements.inByKind.YAPE)}</td></tr>
              <tr><td>− Salidas</td><td className="r">{money(r.movements.outByKind.EFECTIVO)}</td><td className="r">{money(r.movements.outByKind.YAPE)}</td></tr>
              <tr><td className="strong">Esperado</td><td className="r strong">{money(r.expected.cashCents)}</td><td className="r strong">{money(r.expected.yapeCents)}</td></tr>
              {c && <tr><td className="strong">Contado / final</td><td className="r strong">{money(c.cashCountedCents)}</td><td className="r strong">{money(c.yapeFinalCents)}</td></tr>}
              {c && (
                <tr>
                  <td className="strong">Diferencia</td>
                  <td className="r"><span className={`diff ${c.cashStatus}`}>{money(c.cashDiffCents)} · {DIFF_LABEL[c.cashStatus]}</span></td>
                  <td className="r"><span className={`diff ${c.yapeStatus}`}>{money(c.yapeDiffCents)} · {DIFF_LABEL[c.yapeStatus]}</span></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-head"><h2>Productos vendidos</h2></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Producto</th><th className="r">Unidades</th><th className="r">Importe</th><th /></tr></thead>
              <tbody>
                {r.products.map((p) => (
                  <tr key={`${p.productId}-${p.name}`} style={!p.quantity ? { color: 'var(--ink-3)' } : undefined}>
                    <td>{p.name}<div className="small muted">{p.category}</div></td>
                    <td className="r strong">{p.quantity}</td>
                    <td className="r">{money(p.revenueCents)}</td>
                    <td style={{ width: '22%' }}><div className="bar"><i style={{ width: `${(p.revenueCents / maxProd) * 100}%` }} /></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="stack">
          <div className="panel">
            <div className="panel-head"><h2>Más vendidos</h2></div>
            {!r.rankingByQuantity.length ? <Empty title="Sin ventas" /> : (
              <table className="table">
                <tbody>
                  {r.rankingByQuantity.slice(0, 5).map((p, i) => (
                    <tr key={p.name}><td className="strong">{i + 1}.</td><td>{p.name}</td><td className="r">{plural(p.quantity, 'unidad', 'unidades')}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="panel">
            <div className="panel-head"><h2>Mayor ingreso</h2></div>
            {!r.rankingByRevenue.length ? <Empty title="Sin ventas" /> : (
              <table className="table">
                <tbody>
                  {r.rankingByRevenue.slice(0, 5).map((p, i) => (
                    <tr key={p.name}><td className="strong">{i + 1}.</td><td>{p.name}</td><td className="r strong">{money(p.revenueCents)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head"><h2>Horarios de mayor venta</h2><span className="muted small">Franjas de 2 horas</span></div>
        {!r.bands.length ? <Empty title="Sin ventas registradas" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Franja</th><th className="r">Pedidos</th><th className="r">Ventas</th><th /><th>Lo más pedido</th></tr></thead>
              <tbody>
                {r.bands.map((b) => {
                  const peak = r.peakBand && r.peakBand.startHour === b.startHour;
                  return (
                    <tr key={b.startHour} style={peak ? { background: 'var(--gold-100)' } : undefined}>
                      <td className="strong nowrap">{peak ? '★ ' : ''}{b.label}</td>
                      <td className="r">{b.ordersCount}</td>
                      <td className="r strong">{money(b.salesCents)}</td>
                      <td style={{ width: '20%' }}><div className="bar"><i style={{ width: `${(b.salesCents / maxBand) * 100}%` }} /></div></td>
                      <td className="small">{b.topProducts.map((t) => `${t.name} (${t.quantity})`).join(', ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-head"><h2>Movimientos de caja</h2></div>
          {!r.movements.list.length ? <Empty title="Sin movimientos" /> : (
            <table className="table">
              <tbody>
                {r.movements.list.map((m, i) => (
                  <tr key={i}>
                    <td>{fmtTime(m.createdAt)}</td>
                    <td>{m.direction === 'SALIDA' ? 'Salida' : 'Ingreso'} · {KIND_LABEL[m.kind]}<div className="small muted">{m.reason} · {m.userName}</div></td>
                    <td className="r strong">{m.direction === 'SALIDA' ? '−' : '+'}{money(m.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="panel">
          <div className="panel-head"><h2>Precios del día</h2></div>
          <table className="table">
            <tbody>
              {r.prices.map((p) => <tr key={p.productId}><td>{p.name}</td><td className="r">{money(p.priceCents)}</td></tr>)}
            </tbody>
          </table>
          {r.priceChanges.filter((x) => x.context !== 'APERTURA').length > 0 && (
            <div className="panel-pad stack" style={{ gap: 4 }}>
              <b>Cambios de precio durante la jornada</b>
              {r.priceChanges.filter((x) => x.context !== 'APERTURA').map((x, i) => (
                <div key={i} className="small">{fmtTime(x.createdAt)} · {x.productName}: {money(x.oldPriceCents)} → {money(x.newPriceCents)} ({x.userName})</div>
              ))}
            </div>
          )}
        </div>
      </div>

      {(r.contingency.count > 0 || r.annulled.ordersCount > 0 || r.annulled.paymentsCount > 0) && (
        <div className="grid-2">
          {r.contingency.count > 0 && (
            <div className="panel">
              <div className="panel-head"><h2>Ventas por talonario</h2></div>
              <table className="table">
                <tbody>
                  {r.contingency.list.map((x, i) => (
                    <tr key={i}><td className="strong">{x.ref}</td><td>{fmtDateTime(x.occurredAt)}</td><td>{x.label}</td><td className="r">{money(x.totalCents)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(r.annulled.ordersCount > 0 || r.annulled.paymentsCount > 0) && (
            <div className="panel">
              <div className="panel-head"><h2>Anulaciones</h2></div>
              <div className="panel-pad stack" style={{ gap: 6 }}>
                {r.annulled.orders.map((o) => <div key={o.id} className="small"><b>#{o.numero}</b> {o.label}: {o.reason}</div>)}
                {r.annulled.paymentsCount > 0 && <div className="small">{plural(r.annulled.paymentsCount, 'cobro anulado', 'cobros anulados')}.</div>}
              </div>
            </div>
          )}
        </div>
      )}

      {c?.pendingIncident && (
        <Notice type="warn" title={`Cerrado con ${plural(c.pendingIncident.orders.length, 'pedido pendiente', 'pedidos pendientes')}`}>
          <div>Motivo: {c.pendingIncident.reason} · autorizó {c.pendingIncident.authorizedBy}</div>
          <div>{c.pendingIncident.orders.map((o) => `#${o.numero} ${o.label} (${money(o.totalCents)})`).join(' · ')}</div>
        </Notice>
      )}
      {c?.notes && <Notice type="info" title="Observaciones del cierre">{c.notes}</Notice>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Compartir por WhatsApp: el cajero confirma el envío (no se afirma antes).
// ---------------------------------------------------------------------------
function WhatsAppModal({ session, onClose }) {
  const toast = useToast();
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);
  const [opened, setOpened] = useState(false);
  const [shared, setShared] = useState({ count: session.shareCount, at: session.sharedAt });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/caja/sessions/${session.id}/whatsapp`).then((r) => setText(r.text)).catch(setError);
  }, [session.id]);

  const openWhatsApp = () => {
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    setOpened(true);
  };
  const nativeShare = async () => {
    try {
      await navigator.share({ text });
      setOpened(true);
    } catch {
      /* el usuario canceló */
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Texto copiado. Péguelo en el chat de WhatsApp.');
      setOpened(true);
    } catch {
      toast('No se pudo copiar automáticamente; seleccione el texto y cópielo.', 'warn');
    }
  };
  const confirmSent = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/caja/sessions/${session.id}/shared`);
      setShared({ count: r.shareCount, at: r.sharedAt });
      setOpened(false);
      toast('Registrado: el reporte fue compartido por WhatsApp');
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy(false);
  };

  return (
    <Modal title="Compartir cierre por WhatsApp" onClose={onClose} wide>
      <div className="stack">
        {shared.count > 0 && (
          <Notice type="info" title={`Ya se compartió ${plural(shared.count, 'vez', 'veces')}`}>
            Primera vez: {fmtDateTime(shared.at)}. Puede volver a enviarlo; el reporte es el mismo, no se duplica la venta.
          </Notice>
        )}
        <ErrorBox error={error} />
        {!text ? (!error && <Loading />) : <div className="wa-preview">{text}</div>}
        <div className="row">
          <button type="button" className="btn btn-primary" disabled={!text} onClick={openWhatsApp}><Icon name="chat" /> Abrir WhatsApp</button>
          {typeof navigator.share === 'function' && (
            <button type="button" className="btn btn-ghost" disabled={!text} onClick={nativeShare}><Icon name="send" /> Compartir…</button>
          )}
          <button type="button" className="btn btn-ghost" disabled={!text} onClick={copy}><Icon name="copy" /> Copiar texto</button>
        </div>
        {opened && (
          <div className="notice warn">
            <Icon name="bell" />
            <div style={{ flex: 1 }}>
              <b>¿Ya envió el mensaje en WhatsApp?</b>
              Confírmelo solo después de enviarlo, para que quede registrado.
              <div className="row" style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={confirmSent}><Icon name="check" size={16} /> Sí, ya lo envié</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpened(false)}>Todavía no</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
