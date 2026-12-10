import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { useLive, useNow } from './live.jsx';
import { Topbar, Icon, Loading, ErrorBox, useToast } from './ui.jsx';
import { fmtTime, minutesSince } from './format.js';

const LATE_MIN = 20;

// ---------- Aviso sonoro (requiere un toque previo para que el navegador lo permita) ----------
let audioCtx = null;
function beep() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    [0, 0.2].forEach((delay, i) => {
      const t = audioCtx.currentTime + delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = i ? 1320 : 880;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  } catch {
    /* sin audio disponible */
  }
}

function changeText(c) {
  switch (c.type) {
    case 'ADICIONAL': return `+${c.qtyAfter} ${c.productName}${c.detail ? ` (${c.detail})` : ''}`;
    case 'CANTIDAD': return `${c.productName}: ${c.qtyBefore} → ${c.qtyAfter}`;
    case 'ELIMINADO': return `Quitado: ${c.productName} (${c.qtyBefore})`;
    case 'OBSERVACION': return `Nueva observación: ${c.detail}`;
    case 'ANULADO': return `Anulado: ${c.detail}`;
    default: return c.detail || c.type;
  }
}

export default function HorneroApp() {
  return (
    <div className="kitchen">
      <div className="rotate-hint">Gire la pantalla a horizontal para ver las tres columnas.</div>
      <Topbar />
      <KitchenBoard />
    </div>
  );
}

export function KitchenBoard({ embedded = false }) {
  const toast = useToast();
  const [showDelivered, setShowDelivered] = useState(false);
  const [sound, setSound] = useState(() => localStorage.getItem('kk_sound') === '1');
  const [busyId, setBusyId] = useState(null);
  const data = useLive(() => api.get(`/kitchen${showDelivered ? '?delivered=1' : ''}`), ['orders'], [showDelivered]);
  const now = useNow(10000);
  const offset = useRef(0);
  const seen = useRef(null);

  useEffect(() => {
    if (!data.data) return;
    offset.current = new Date(data.data.serverTime).getTime() - Date.now();
    const keys = new Set();
    for (const o of data.data.orders) {
      if (o.prepStatus === 'ENTREGADO') continue;
      keys.add(`o${o.id}`);
      if (o.hasUpdates && o.pendingChanges.length) keys.add(`c${o.id}:${o.pendingChanges[o.pendingChanges.length - 1].id}`);
    }
    if (seen.current && sound && [...keys].some((k) => !seen.current.has(k))) beep();
    seen.current = keys;
  }, [data.data, sound]);

  useEffect(() => {
    if (!sound) return undefined;
    const unlock = () => audioCtx?.state === 'suspended' && audioCtx.resume();
    window.addEventListener('pointerdown', unlock);
    return () => window.removeEventListener('pointerdown', unlock);
  }, [sound]);

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    localStorage.setItem('kk_sound', next ? '1' : '0');
    if (next) beep();
  };

  const fullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      await navigator.wakeLock?.request?.('screen');
    } catch {
      /* el navegador no lo permite */
    }
  };

  const act = async (o, path, body, msg) => {
    setBusyId(o.id);
    try {
      await api.post(`/orders/${o.id}/${path}`, body);
      if (msg) toast(msg);
      await data.reload();
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusyId(null);
  };

  const orders = data.data?.orders || [];
  const nowMs = now + offset.current;
  const cols = [
    { key: 'recibido', title: 'Recibidos', list: orders.filter((o) => o.prepStatus === 'RECIBIDO' || o.prepStatus === 'ANULADO') },
    { key: 'prep', title: 'En preparación', list: orders.filter((o) => o.prepStatus === 'EN_PREPARACION') },
    { key: 'listo', title: 'Listos', list: orders.filter((o) => o.prepStatus === 'LISTO' || o.prepStatus === 'ENTREGADO') },
  ];

  return (
    <div className={embedded ? 'kitchen-embed' : 'kitchen-wrap'}>
      <div className="kitchen-tools">
        <label className="check">
          <input type="checkbox" checked={showDelivered} onChange={(e) => setShowDelivered(e.target.checked)} />
          Mostrar entregados de hoy
        </label>
        <div className="spacer" />
        <button type="button" className="icon-btn" onClick={toggleSound} aria-pressed={sound} title={sound ? 'Sonido activado' : 'Activar sonido'}>
          <Icon name={sound ? 'volume' : 'mute'} /> {sound ? 'Sonido activado' : 'Activar sonido'}
        </button>
        {!embedded && (
          <button type="button" className="icon-btn" onClick={fullscreen} title="Pantalla completa">
            <Icon name="expand" /> Pantalla completa
          </button>
        )}
      </div>
      {data.error && <div style={{ padding: '0 12px' }}><ErrorBox error={data.error} onRetry={data.reload} /></div>}
      {data.loading && !data.data ? <Loading /> : (
        <div className="kitchen-board">
          {cols.map((c) => (
            <section key={c.key} className={`kcol c-${c.key}`} aria-label={c.title}>
              <div className="kcol-head"><h2>{c.title}</h2><span className="count">{c.list.length}</span></div>
              <div className="kcol-body">
                {!c.list.length && <div className="kitchen-empty">Sin pedidos</div>}
                {c.list.map((o) => (
                  <KCard key={o.id} o={o} nowMs={nowMs} busy={busyId === o.id} act={act} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function KCard({ o, nowMs, busy, act }) {
  const mins = minutesSince(o.confirmedAt, nowMs);
  const active = o.prepStatus === 'RECIBIDO' || o.prepStatus === 'EN_PREPARACION';
  const late = active && mins >= LATE_MIN;
  const annulled = o.prepStatus === 'ANULADO';
  const changes = o.hasUpdates && !annulled ? o.pendingChanges.filter((c) => c.type !== 'ANULADO') : [];
  const fresh = o.prepStatus === 'RECIBIDO' && mins < 2;
  return (
    <article className={`kcard s-${o.prepStatus} ${o.hasUpdates || fresh ? 'is-new' : ''}`}>
      <div className="kcard-head">
        <span className="num">#{o.numero}</span>
        <div>
          <div className="where">{o.label}</div>
          <div className="meta">{o.confirmedBy?.name || o.createdBy.name} · {fmtTime(o.confirmedAt)}</div>
        </div>
        {active && <div className={`elapsed ${late ? 'late' : ''}`}>{mins} min{late ? ' ⚠' : ''}</div>}
        {o.prepStatus === 'ENTREGADO' && <div className="elapsed">Entregado {fmtTime(o.deliveredAt)}</div>}
      </div>
      {annulled && <div className="kalert annul">PEDIDO ANULADO{o.annulReason ? `: ${o.annulReason}` : ''}</div>}
      {changes.length > 0 && (
        <div className="kalert mod" role="alert">
          ⚠ PEDIDO MODIFICADO
          <ul>{changes.map((c) => <li key={c.id}>{changeText(c)} <span className="small">({fmtTime(c.createdAt)})</span></li>)}</ul>
        </div>
      )}
      <ul className="kitems">
        {o.items.map((i) => {
          const cancelled = i.status === 'CANCELADO';
          return (
            <li key={i.id} className={cancelled ? 'cancel' : ''}>
              <span className="kq">{i.quantity}</span>
              <span className="kname">
                {cancelled ? <s>{i.productName}</s> : i.productName}
                {cancelled && <span className="ktag cancel">CANCELADO</span>}
                {!cancelled && i.isAdditional && <span className="ktag add">ADICIONAL</span>}
              </span>
              {i.notes && <span className="knote">“{i.notes}”</span>}
            </li>
          );
        })}
      </ul>
      {o.notes && <div className="knotes">Obs.: {o.notes}</div>}
      <div className="kactions">
        {o.hasUpdates && (
          <button type="button" className="btn btn-gold" disabled={busy} onClick={() => act(o, 'seen')}>
            <Icon name="check" /> {annulled ? 'Enterado, quitar' : 'Visto'}
          </button>
        )}
        {o.prepStatus === 'RECIBIDO' && (
          <button type="button" className="btn btn-wood" disabled={busy} onClick={() => act(o, 'prep', { status: 'EN_PREPARACION' })}>
            <Icon name="fire" /> Preparar
          </button>
        )}
        {o.prepStatus === 'EN_PREPARACION' && (
          <>
            <button type="button" className="btn btn-ghost back" disabled={busy} title="Volver a recibidos" aria-label="Volver a recibidos"
              onClick={() => act(o, 'prep', { status: 'RECIBIDO' })}><Icon name="undo" /></button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(o, 'prep', { status: 'LISTO' }, `#${o.numero} listo`)}>
              <Icon name="check" /> Listo
            </button>
          </>
        )}
        {o.prepStatus === 'LISTO' && (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act(o, 'prep', { status: 'EN_PREPARACION' })}>
            <Icon name="undo" /> Volver a preparación
          </button>
        )}
      </div>
    </article>
  );
}
