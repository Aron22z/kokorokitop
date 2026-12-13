import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, setAuthHandler } from './api.js';
import { LiveProvider } from './live.jsx';
import { SessionContext, Loading, ErrorBox, Brand } from './ui.jsx';
import { Login, Setup, ForcedPasswordChange } from './Login.jsx';
import MozoApp from './Mozo.jsx';
import HorneroApp from './Kitchen.jsx';
import CajeroApp from './Cajero.jsx';
import GerenciaApp from './Gerencia.jsx';

export default function App() {
  const [boot, setBoot] = useState({ loading: true });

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

  const session = useMemo(
    () => (boot.user ? { user: boot.user, businessName: boot.businessName, mesas: boot.mesas || 8, logout } : null),
    [boot.user, boot.businessName, boot.mesas, logout],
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

  const Screen = { MOZO: MozoApp, HORNERO: HorneroApp, CAJERO: CajeroApp, GERENCIA: GerenciaApp }[boot.user.role];
  return (
    <SessionContext.Provider value={session}>
      <LiveProvider key={boot.user.id}>
        <Screen />
      </LiveProvider>
    </SessionContext.Provider>
  );
}
