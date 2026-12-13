import { useState } from 'react';
import { api } from './api.js';
import { useLive } from './live.jsx';
import { Topbar, Icon, Loading, ErrorBox, Empty, Notice, PrepChip, useSession } from './ui.jsx';
import { money, fmtDate, fmtTime, fmtDateLong, limaToday, plural, KIND_LABEL } from './format.js';
import { KitchenBoard } from './Kitchen.jsx';
import { CajaContext, useCaja, useHashRoute, go, PageHead } from './CajeroShared.jsx';
import { PayModal, CobrarPage, PedidosPage } from './CajeroCobros.jsx';
import { AperturaPage, MovimientosPage, CierrePage, TalonariosPage, CartaDelDiaPage } from './CajeroCaja.jsx';
import { SessionReportPage } from './CajeroReportes.jsx';
import { CuentaPage } from './CajeroAdmin.jsx';

const NAV = [
  { group: 'Operación', items: [
    ['resumen', 'Resumen', 'home'],
    ['cobrar', 'Cobrar pedidos', 'cash'],
    ['pedidos', 'Pedidos del día', 'list'],
    ['cocina', 'Cocina', 'fire'],
    ['talonarios', 'Ventas por talonario', 'file'],
    ['movimientos', 'Movimientos de caja', 'swap'],
  ] },
  { group: 'Caja', items: [
    ['apertura', 'Apertura de caja', 'unlock'],
    ['carta', 'Carta del día', 'book'],
    ['cierre', 'Cierre de caja', 'lock'],
  ] },
  { group: 'Cuenta', items: [
    ['cuenta', 'Mi cuenta', 'user'],
  ] },
];

export default function CajeroApp() {
  const route = useHashRoute();
  const caja = useLive(() => api.get('/caja/current'), ['caja']);
  const open = useLive(() => api.get('/orders/open').then((r) => r.orders), ['orders']);
  const catalog = useLive(() => api.get('/catalog'), ['catalog']);
  const pending = (open.data || []).filter((o) => o.prepStatus !== 'BORRADOR' && o.payStatus !== 'PAGADO');
  const session = caja.data?.session;

  const pages = {
    resumen: <ResumenPage />,
    cobrar: <CobrarPage />,
    pedidos: <PedidosPage />,
    cocina: (
      <>
        <PageHead title="Cocina" sub="Vista en vivo de la pantalla del hornero." />
        <KitchenBoard embedded />
      </>
    ),
    talonarios: <TalonariosPage />,
    movimientos: <MovimientosPage />,
    apertura: <AperturaPage />,
    cierre: <CierrePage />,
    // El cajero solo ve el reporte de la caja del día (en vivo o recién cerrada); el historial es de gerencia.
    historial: route.param ? <SessionReportPage id={Number(route.param)} /> : <ResumenPage />,
    carta: <CartaDelDiaPage />,
    cuenta: <CuentaPage />,
  };

  return (
    <CajaContext.Provider value={{ caja, open, catalog, pending }}>
      <div className="cajero">
        <Topbar />
        <nav className="sidebar" aria-label="Menú del cajero">
          <div className="caja-state">
            {session ? (
              <><b>Caja abierta</b>Jornada {fmtDate(session.jornada)} · desde {fmtTime(session.openedAt)}</>
            ) : (
              <><b>Caja cerrada</b>{caja.data?.todayStatus === 'CERRADA' ? 'La jornada de hoy ya se cerró' : 'Falta la apertura de hoy'}</>
            )}
          </div>
          {NAV.map((g) => (
            <div key={g.group}>
              <div className="grp">{g.group}</div>
              {g.items.map(([id, label, icon]) => (
                <button key={id} type="button" aria-current={route.page === id ? 'page' : undefined} onClick={() => go(id)}>
                  <span className="i"><Icon name={icon} size={18} /></span>
                  <span style={{ flex: 1 }}>{label}</span>
                  {id === 'cobrar' && pending.length > 0 && <span className="chip gold">{pending.length}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <main className="content">{pages[route.page] || pages.resumen}</main>
      </div>
    </CajaContext.Provider>
  );
}

// ---------- Resumen ----------
function ResumenPage() {
  const { mesas } = useSession();
  const { caja, open, pending } = useCaja();
  const session = caja.data?.session;
  const report = useLive(() => (session ? api.get('/reports/today').then((r) => r.report) : Promise.resolve(null)), ['orders', 'caja'], [session?.id]);
  const [paying, setPaying] = useState(null);

  if (caja.loading && !caja.data) return <Loading />;
  if (caja.error) return <ErrorBox error={caja.error} onRetry={caja.reload} />;

  const orders = open.data || [];
  const byMesa = new Map(orders.filter((o) => o.tipo === 'MESA').map((o) => [o.mesa, o]));
  const pendingTotal = pending.reduce((s, o) => s + o.totalCents, 0);
  const sortedPending = [...pending].sort((a, b) => (b.billRequestedAt ? 1 : 0) - (a.billRequestedAt ? 1 : 0) || (a.numero || 0) - (b.numero || 0));
  const r = report.data;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Resumen del día</h1>
          <p>{fmtDateLong(limaToday())}</p>
        </div>
        {session && (
          <div className="row">
            <button type="button" className="btn btn-ghost" onClick={() => go('historial', session.id)}><Icon name="chart" /> Reporte en vivo</button>
            <button type="button" className="btn btn-wood" onClick={() => go('cierre')}><Icon name="lock" /> Cerrar caja</button>
          </div>
        )}
      </div>

      {!session && (
        <div className="panel panel-pad stack">
          {caja.data.todayStatus === 'CERRADA' ? (
            <>
              <h2>La caja de hoy ya fue cerrada</h2>
              <p className="muted">Una jornada cerrada no se vuelve a abrir. Puede revisar y compartir el reporte del cierre; el historial completo lo revisa gerencia.</p>
              {caja.data.todaySessionId && (
                <div><button type="button" className="btn btn-primary" onClick={() => go('historial', caja.data.todaySessionId)}><Icon name="chart" /> Ver y compartir el cierre de hoy</button></div>
              )}
            </>
          ) : (
            <>
              <h2>La caja aún no está abierta</h2>
              <p className="muted">Registre el efectivo inicial y el saldo de Yape para que los mozos puedan tomar pedidos. Los precios ya los definió gerencia.</p>
              <div><button type="button" className="btn btn-gold btn-lg" onClick={() => go('apertura')}><Icon name="unlock" /> Abrir caja</button></div>
            </>
          )}
        </div>
      )}

      {session && session.jornada !== caja.data.today && (
        <Notice type="warn" title={`La caja abierta es de la jornada ${fmtDate(session.jornada)}`}>
          Ciérrela al terminar el turno para poder abrir la caja de hoy.
        </Notice>
      )}

      {session && (
        <div className="kpis">
          <div className="kpi"><div className="label">Venta del día</div><div className="value">{r ? money(r.sales.totalCents) : '…'}</div><div className="hint">{r ? plural(r.sales.ordersCount, 'pedido cobrado', 'pedidos cobrados') : ''}</div></div>
          <div className="kpi gold"><div className="label">Ticket promedio</div><div className="value">{r ? money(r.sales.ticketCents) : '…'}</div></div>
          <div className="kpi wood"><div className="label">Efectivo esperado</div><div className="value">{r ? money(r.expected.cashCents) : '…'}</div><div className="hint">Inicial {money(session.cashInitialCents)}</div></div>
          <div className="kpi wood"><div className="label">Yape esperado</div><div className="value">{r ? money(r.expected.yapeCents) : '…'}</div><div className="hint">Inicial {money(session.yapeInitialCents)}</div></div>
          <div className="kpi ember"><div className="label">Por cobrar</div><div className="value">{money(pendingTotal)}</div><div className="hint">{plural(pending.length, 'pedido', 'pedidos')}</div></div>
        </div>
      )}

      <div className="panel">
        <div className="panel-head"><h2>Mesas</h2><span className="muted small">Toque una mesa con pedido enviado para cobrarla</span></div>
        <div className="panel-pad">
          <div className="mesas-desk">
            {Array.from({ length: mesas }, (_, i) => i + 1).map((n) => {
              const o = byMesa.get(n);
              const draft = o?.prepStatus === 'BORRADOR';
              const paid = o?.payStatus === 'PAGADO';
              return (
                <button key={n} type="button" className={`mesa ${!o ? '' : draft ? 'draft' : 'busy'}`}
                  onClick={() => (o && !draft && !paid ? setPaying(o.id) : null)} disabled={!o || draft || paid}
                  aria-label={`Mesa ${n}${o ? `, ${money(o.totalCents)}` : ', libre'}`}>
                  <span className="n"><small>Mesa</small>{n}</span>
                  <span className="state">{!o ? 'Libre' : draft ? 'Borrador' : `#${o.numero}${paid ? ' · Cobrado' : ''}`}</span>
                  {o && <span className="total">{money(o.totalCents)}</span>}
                  {o?.billRequestedAt && <span className="bill chip gold">Cuenta</span>}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-head"><h2>Pendientes de cobro</h2><button type="button" className="btn btn-ghost btn-sm" onClick={() => go('cobrar')}>Ver todos</button></div>
          {!sortedPending.length ? <Empty title="No hay pedidos por cobrar" /> : (
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {sortedPending.slice(0, 8).map((o) => (
                    <tr key={o.id}>
                      <td><b>#{o.numero}</b> {o.label}{o.billRequestedAt && <span className="chip gold" style={{ marginLeft: 6 }}>Pide cuenta</span>}</td>
                      <td><PrepChip status={o.prepStatus} /></td>
                      <td className="r strong">{money(o.totalCents)}</td>
                      <td className="r"><button type="button" className="btn btn-primary btn-sm" onClick={() => setPaying(o.id)}>Cobrar</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="panel">
          <div className="panel-head"><h2>Ventas por medio de pago</h2></div>
          {!r || !r.sales.ordersCount ? <Empty title="Aún no hay cobros en esta jornada" /> : (
            <table className="table">
              <tbody>
                {Object.entries(r.sales.byKind).map(([k, v]) => (
                  <tr key={k}><td>{KIND_LABEL[k]}</td><td style={{ width: '45%' }}><div className="bar"><i style={{ width: `${r.sales.totalCents ? (v / r.sales.totalCents) * 100 : 0}%` }} /></div></td><td className="r strong">{money(v)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {paying && <PayModal orderId={paying} onClose={() => setPaying(null)} />}
    </>
  );
}
