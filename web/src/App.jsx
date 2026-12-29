import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, setAuthHandler } from './api.js';
import { LiveProvider } from './live.jsx';
import { SessionContext, Loading, ErrorBox, Brand } from './ui.jsx';
import { Login, Setup, ForcedPasswordChange } from './Login.jsx';
import MozoApp from './Mozo.jsx';
import HorneroApp from './Kitchen.jsx';
import CajeroApp from './Cajero.jsx';
import GerenciaApp from './Gerencia.jsx';
import { ROLE_LABEL } from './format.js';

const SCREENS = { MOZO: MozoApp, HORNERO: HorneroApp, CAJERO: CajeroApp, GERENCIA: GerenciaApp };

export default function App() {
  const [boot, setBoot] = useState({ loading: true });
  const [view, setView] = useState(() => (SCREENS[localStorage.getItem('kk_view')] ? localStorage.getItem('kk_view') : 'GERENCIA'));

  const load = useCallback(async () => {
    setBoot({ loading: true });
    try {
      const st = await api.get('/setup/status');
      if (st.needsSetup) return setBoot({ needsSetup: true, businessName: st.businessName });
      try {
        const me = await api.get('/me');
        setBoot({ user: me.user, businessName: me.businessName, mesas: me.mesas });
      } catch (e) {
        if (e.status === 401) setBoot({ user: null, businessName: st.businessName, mesas: st.mesas, needsGerencia: st.needsGerencia });
        else throw e;
      }
    } catch (e) {
      setBoot({ error: e });
    }
    return null;
  }, []);

  useEffect(() => {
    load();
    setAuthHandler((err) => {
      if (err.code === 'MUST_CHANGE_PASSWORD') {
        setBoot((b) => (b.user ? { ...b, user: { ...b.user, mustChangePassword: true } } : b));
      } else {
        setBoot((b) => (b.user ? { ...b, user: null, expired: true } : b));
      }
    });
  }, [load]);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      /* la sesión se cierra igual en esta pantalla */
    }
    setBoot((b) => ({ ...b, user: null, expired: false }));
  }, []);

  // El administrador usa las mismas cuatro pantallas y elige cuál ver; los permisos los decide el servidor.
  const isAdmin = boot.user?.role === 'ADMIN';
  const user = useMemo(() => (isAdmin ? { ...boot.user, role: view, isAdmin } : boot.user), [boot.user, isAdmin, view]);
  const changeView = (role) => {
    localStorage.setItem('kk_view', role);
    window.history.replaceState(null, '', window.location.pathname);
    setView(role);
  };

  const session = useMemo(
    () => (user ? { user, businessName: boot.businessName, mesas: boot.mesas || 8, logout } : null),
    [user, boot.businessName, boot.mesas, logout],
  );

  useEffect(() => {
    document.title = `${boot.businessName || 'Kokorokito'} · Pollería`;
  }, [boot.businessName]);

  if (boot.loading) {
    return <div className="login-screen"><div className="login-card"><Brand size="lg" /><Loading /></div></div>;
  }
  if (boot.error) {
    return (
      <div className="login-screen">
        <div className="login-card stack">
          <Brand size="lg" />
          <ErrorBox error={boot.error} onRetry={load} />
        </div>
      </div>
    );
  }
  if (boot.needsSetup) {
    return <Setup businessName={boot.businessName} onDone={load} />;
  }
  // Sistema instalado antes de existir gerencia: el personal ingresa normal y se ofrece crearla.
  if (boot.creatingGerencia && !boot.user) {
    return <Setup businessName={boot.businessName} onDone={load} onCancel={() => setBoot((b) => ({ ...b, creatingGerencia: false }))} />;
  }
  if (!boot.user) {
    return (
      <Login
        businessName={boot.businessName}
        expired={boot.expired}
        needsGerencia={boot.needsGerencia}
        onCreateGerencia={() => setBoot((b) => ({ ...b, creatingGerencia: true }))}
        onLogin={(user) => setBoot((b) => ({ ...b, user, expired: false }))}
      />
    );
  }
  if (boot.user.mustChangePassword) {
    return (
      <SessionContext.Provider value={session}>
        <ForcedPasswordChange onDone={(user) => setBoot((b) => ({ ...b, user }))} />
      </SessionContext.Provider>
    );
  }

  const Screen = SCREENS[user.role];
  return (
    <SessionContext.Provider value={session}>
      <LiveProvider key={boot.user.id}>
        {isAdmin ? (
          <div className="admin-view">
            <nav className="admin-bar no-print" aria-label="Cambiar de perfil">
              {Object.keys(SCREENS).map((role) => (
                <button key={role} type="button" aria-pressed={role === view} onClick={() => changeView(role)}>{ROLE_LABEL[role]}</button>
              ))}
            </nav>
            <Screen key={view} />
          </div>
        ) : <Screen />}
      </LiveProvider>
    </SessionContext.Provider>
  );
}
