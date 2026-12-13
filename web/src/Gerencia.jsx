import { api } from './api.js';
import { useLive } from './live.jsx';
import { Topbar, Icon, Loading, ErrorBox, Notice } from './ui.jsx';
import { fmtDate, fmtTime, fmtDateLong, limaToday, plural } from './format.js';
import { CajaContext, useCaja, useHashRoute, go } from './CajeroShared.jsx';
import { HistorialPage, SessionReportPage, ReportView } from './CajeroReportes.jsx';
import { CartaPage, UsuariosPage, AuditoriaPage, CuentaPage } from './CajeroAdmin.jsx';

// GERENCIA: mira el día en vivo y administra carta, precios, usuarios, auditoría e historial.
// No opera la caja: apertura, cobros y cierre son del cajero.
const NAV = [
  { group: 'Negocio', items: [
    ['resumen', 'Resumen del día', 'home'],
    ['historial', 'Historial de cierres', 'chart'],
  ] },
  { group: 'Administración', items: [
    ['carta', 'Carta y precios', 'book'],
    ['usuarios', 'Usuarios', 'users'],
    ['auditoria', 'Auditoría', 'shield'],
    ['cuenta', 'Mi cuenta', 'user'],
  ] },
];

export default function GerenciaApp() {
  const route = useHashRoute();
  const caja = useLive(() => api.get('/caja/current'), ['caja']);
  const catalog = useLive(() => api.get('/catalog'), ['catalog']);
  const session = caja.data?.session;

  const pages = {
    resumen: <ResumenPage />,
    historial: route.param ? <SessionReportPage id={Number(route.param)} /> : <HistorialPage />,
    carta: <CartaPage />,
    usuarios: <UsuariosPage />,
    auditoria: <AuditoriaPage />,
    cuenta: <CuentaPage />,
  };

  return (
    <CajaContext.Provider value={{ caja, catalog }}>
      <div className="cajero">
        <Topbar />
        <nav className="sidebar" aria-label="Menú de gerencia">
          <div className="caja-state">
            {session ? (
              <><b>Caja abierta</b>Jornada {fmtDate(session.jornada)} · desde {fmtTime(session.openedAt)}</>
            ) : (
              <><b>Caja cerrada</b>{caja.data?.todayStatus === 'CERRADA' ? 'La jornada de hoy ya se cerró' : 'El cajero aún no abre la caja'}</>
            )}
          </div>
          {NAV.map((g) => (
            <div key={g.group}>
              <div className="grp">{g.group}</div>
              {g.items.map(([id, label, icon]) => (
                <button key={id} type="button" aria-current={route.page === id ? 'page' : undefined} onClick={() => go(id)}>
                  <span className="i"><Icon name={icon} size={18} /></span>
                  <span style={{ flex: 1 }}>{label}</span>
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

function ResumenPage() {
  const { caja, catalog } = useCaja();
  const session = caja.data?.session;
  const report = useLive(() => (session ? api.get('/reports/today').then((r) => r.report) : Promise.resolve(null)), ['orders', 'caja'], [session?.id]);

  if (caja.loading && !caja.data) return <Loading />;
  if (caja.error) return <ErrorBox error={caja.error} onRetry={caja.reload} />;
  const r = report.data;
  const missing = (catalog.data?.products || []).filter((p) => p.active && p.priceCents == null);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Resumen del día</h1>
          <p>{fmtDateLong(limaToday())}{session ? ' · el reporte se actualiza solo con cada cobro' : ''}</p>
        </div>
        {session && (
          <div className="row no-print">
            <button type="button" className="btn btn-ghost" onClick={() => go('historial', session.id)}><Icon name="printer" /> Reporte para imprimir</button>
          </div>
        )}
      </div>

      {!session && caja.data.todayStatus === 'CERRADA' && (
        <div className="panel panel-pad stack">
          <h2>La caja de hoy ya fue cerrada</h2>
          <p className="muted">Revise el cuadre y compártalo por WhatsApp desde el reporte del cierre.</p>
          <div><button type="button" className="btn btn-primary" onClick={() => go('historial', caja.data.todaySessionId)}><Icon name="chart" /> Ver el cierre de hoy</button></div>
        </div>
      )}

      {!session && caja.data.todayStatus !== 'CERRADA' && (
        <div className="panel panel-pad stack">
          <h2>El cajero aún no abre la caja</h2>
          <p className="muted">Cuando la abra, aquí verá las ventas, el dinero esperado y los productos más vendidos en vivo.</p>
          {missing.length > 0 ? (
            <Notice type="warn" title={`${plural(missing.length, 'producto disponible no tiene', 'productos disponibles no tienen')} precio`}>
              El cajero no podrá abrir la caja hasta que les ponga precio o los marque como no disponibles: {missing.map((p) => p.name).join(', ')}.
              <div style={{ marginTop: 10 }}><button type="button" className="btn btn-gold btn-sm" onClick={() => go('carta')}><Icon name="book" size={16} /> Ir a Carta y precios</button></div>
            </Notice>
          ) : (
            <Notice type="info">La carta está lista: todos los productos disponibles tienen precio.</Notice>
          )}
        </div>
      )}

      {session && session.jornada !== caja.data.today && (
        <Notice type="warn" title={`La caja abierta es de la jornada ${fmtDate(session.jornada)}`}>
          El cajero debe cerrarla para poder abrir la caja de hoy.
        </Notice>
      )}

      {session && (
        <>
          <ErrorBox error={report.error} onRetry={report.reload} />
          {r ? <ReportView report={r} /> : !report.error && <Loading />}
        </>
      )}
    </>
  );
}
