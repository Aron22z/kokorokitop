import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

// Tiempo real: una sola conexión SSE por pantalla; cada evento hace que los datos se vuelvan a pedir.
const LiveContext = createContext(null);

export function LiveProvider({ children }) {
  const listeners = useRef(new Set());
  const [online, setOnline] = useState(true);
  const [api] = useState(() => ({
    subscribe(fn) {
      listeners.current.add(fn);
      return () => listeners.current.delete(fn);
    },
  }));

  useEffect(() => {
    let es = null;
    let closed = false;
    let timer = null;
    const emit = (type) => listeners.current.forEach((fn) => fn(type));
    const connect = () => {
      es = new EventSource('/api/events');
      es.addEventListener('hello', () => {
        setOnline(true);
        emit('*'); // tras reconectar, refrescar todo
      });
      for (const t of ['orders', 'caja', 'catalog', 'users']) es.addEventListener(t, () => emit(t));
      es.onerror = () => {
        setOnline(false);
        if (es.readyState === EventSource.CLOSED && !closed) {
          es.close();
          timer = setTimeout(connect, 4000);
        }
      };
    };
    connect();
    const onVisible = () => {
      if (document.visibilityState === 'visible') emit('*');
    };
    const onOnline = () => emit('*');
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      closed = true;
      clearTimeout(timer);
      es?.close();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  return (
    <LiveContext.Provider value={api}>
      {!online && <div className="conn-banner" role="status">Reconectando con el servidor… los datos se actualizarán al volver la conexión.</div>}
      {children}
    </LiveContext.Provider>
  );
}

export function useLiveEvent(types, fn) {
  const live = useContext(LiveContext);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const key = types.join(',');
  useEffect(() => {
    if (!live) return undefined;
    const wanted = key.split(',');
    return live.subscribe((t) => {
      if (t === '*' || wanted.includes(t)) fnRef.current(t);
    });
  }, [live, key]);
}

/** Carga datos y los vuelve a cargar cuando llegan eventos de los tipos indicados. */
export function useLive(loader, types = [], deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const seq = useRef(0);
  const timer = useRef(null);

  const reload = useCallback(async () => {
    const my = ++seq.current;
    try {
      const data = await loaderRef.current();
      if (my === seq.current) setState({ data, error: null, loading: false });
      return data;
    } catch (error) {
      if (my === seq.current) setState((s) => ({ ...s, error, loading: false }));
      return null;
    }
  }, []);

  useEffect(() => {
    setState((s) => ({ ...s, loading: true }));
    reload();
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useLiveEvent(types, () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(reload, 150);
  });

  const setData = useCallback((updater) => {
    setState((s) => ({ ...s, data: typeof updater === 'function' ? updater(s.data) : updater }));
  }, []);

  return { ...state, reload, setData };
}

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
