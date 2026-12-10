import { createContext, useContext, useEffect, useState } from 'react';
import { Icon, Loading, Notice } from './ui.jsx';

// ---------- Navegación por "#/pagina/param" (se conserva al recargar) ----------
function readHash() {
  const [page = 'resumen', param = null] = window.location.hash.replace(/^#\/?/, '').split('/');
  return { page: page || 'resumen', param };
}

export function useHashRoute() {
  const [route, setRoute] = useState(readHash);
  useEffect(() => {
    const on = () => setRoute(readHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const go = (page, param) => {
  window.location.hash = `/${page}${param != null ? `/${param}` : ''}`;
  window.scrollTo(0, 0);
};

// ---------- Estado compartido de caja (caja actual, pedidos abiertos, carta) ----------
export const CajaContext = createContext(null);
export const useCaja = () => useContext(CajaContext);

export function RequireCaja({ children, title }) {
  const { caja } = useCaja();
  if (!caja.data) return <Loading />;
  if (!caja.data.session) {
    return (
      <div className="panel panel-pad stack">
        <h2>{title}</h2>
        <Notice type="warn" title="La caja no está abierta">Para continuar, primero realice la apertura de caja.</Notice>
        <div>
          <button type="button" className="btn btn-primary" onClick={() => go('apertura')}>
            <Icon name="unlock" /> Ir a apertura de caja
          </button>
        </div>
      </div>
    );
  }
  return children;
}

export const PageHead = ({ title, sub, children }) => (
  <div className="page-head">
    <div>
      <h1>{title}</h1>
      {sub && <p>{sub}</p>}
    </div>
    {children && <div className="row no-print">{children}</div>}
  </div>
);
