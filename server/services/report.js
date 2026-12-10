import { BUSINESS_NAME, BAND_HOURS, BAND_OFFSET, PAYMENT_KINDS } from '../config.js';
import { limaHour, money, hourLabel, notFound } from '../util.js';
import { orderLabel } from './orders.js';

const emptyKinds = () => Object.fromEntries(PAYMENT_KINDS.map((k) => [k, 0]));

export function bandStart(hour) {
  const raw = Math.floor((hour - BAND_OFFSET) / BAND_HOURS) * BAND_HOURS + BAND_OFFSET;
  return ((raw % 24) + 24) % 24;
}
const bandLabel = (start) => `${hourLabel(start)} - ${hourLabel(start + BAND_HOURS)}`;
// Ordena franjas desde la mañana; la madrugada queda al final de la jornada.
const bandSortKey = (start) => (start - 5 + 24) % 24;

export const diffStatus = (d) => (d > 0 ? 'SOBRANTE' : d < 0 ? 'FALTANTE' : 'COINCIDE');

function joinNames(names) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

/**
 * Calcula el reporte de una jornada solo con datos reales de la base de datos.
 * Las ventas de la jornada son los cobros válidos registrados en esa caja.
 */
export async function computeReport(q, sessionId, { closing = null } = {}) {
  const s = (await q.query(
    `SELECT cs.*, uo.full_name AS opened_by_name, uc.full_name AS closed_by_name
       FROM caja_sessions cs JOIN users uo ON uo.id = cs.opened_by LEFT JOIN users uc ON uc.id = cs.closed_by
      WHERE cs.id = $1`,
    [sessionId],
  )).rows[0];
  if (!s) throw notFound('Caja no encontrada');

  const payments = (await q.query(
    `SELECT p.id, p.order_id, p.total_cents, o.origen, o.confirmed_at, o.occurred_at, o.contingency_ref, o.tipo, o.mesa
       FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE p.caja_session_id = $1 AND p.status = 'VALIDO' ORDER BY p.id`,
    [sessionId],
  )).rows;
  const lines = (await q.query(
    `SELECT pl.* FROM payment_lines pl JOIN payments p ON p.id = pl.payment_id
      WHERE p.caja_session_id = $1 AND p.status = 'VALIDO' ORDER BY pl.id`,
    [sessionId],
  )).rows;
  const items = (await q.query(
    `SELECT oi.product_id, oi.product_name, oi.category_name, oi.quantity, oi.unit_price_cents, oi.sale_time,
            o.origen, o.occurred_at, o.confirmed_at
       FROM order_items oi
       JOIN payments p ON p.order_id = oi.order_id AND p.status = 'VALIDO' AND p.caja_session_id = $1
       JOIN orders o ON o.id = oi.order_id
      WHERE oi.status = 'ACTIVO' AND oi.quantity > 0`,
    [sessionId],
  )).rows;
  const movements = (await q.query(
    `SELECT m.*, u.full_name AS user_name FROM cash_movements m JOIN users u ON u.id = m.created_by
      WHERE m.caja_session_id = $1 ORDER BY m.id`,
    [sessionId],
  )).rows;
  const annulledOrders = (await q.query(
    `SELECT * FROM orders WHERE caja_session_id = $1 AND prep_status = 'ANULADO' AND confirmed_at IS NOT NULL ORDER BY id`,
    [sessionId],
  )).rows;
  const annulledPayments = (await q.query(
    "SELECT count(*)::int AS n FROM payments WHERE caja_session_id = $1 AND status = 'ANULADO'",
    [sessionId],
  )).rows[0].n;
  const priceChanges = (await q.query(
    `SELECT pc.*, u.full_name AS user_name FROM price_changes pc JOIN users u ON u.id = pc.user_id
      WHERE pc.caja_session_id = $1 ORDER BY pc.id`,
    [sessionId],
  )).rows;

  // ---- Ventas por medio de pago (los pagos divididos se reparten por línea) ----
  const byKind = emptyKinds();
  const methodMap = new Map();
  for (const l of lines) {
    byKind[l.method_kind] += l.amount_cents;
    const m = methodMap.get(l.method_name) || { name: l.method_name, kind: l.method_kind, cents: 0, count: 0 };
    m.cents += l.amount_cents;
    m.count += 1;
    methodMap.set(l.method_name, m);
  }
  const totalCents = payments.reduce((sum, p) => sum + p.total_cents, 0);
  const ordersCount = payments.length;
  const ticketCents = ordersCount ? Math.round(totalCents / ordersCount) : 0;

  // ---- Movimientos extraordinarios ----
  const inByKind = emptyKinds();
  const outByKind = emptyKinds();
  for (const m of movements) (m.direction === 'INGRESO' ? inByKind : outByKind)[m.method_kind] += m.amount_cents;
  const totalIn = Object.values(inByKind).reduce((a, b) => a + b, 0);
  const totalOut = Object.values(outByKind).reduce((a, b) => a + b, 0);

  const expected = {
    cashCents: s.cash_initial_cents + byKind.EFECTIVO + inByKind.EFECTIVO - outByKind.EFECTIVO,
    yapeCents: s.yape_initial_cents + byKind.YAPE + inByKind.YAPE - outByKind.YAPE,
  };

  // ---- Productos ----
  const snapshot = Array.isArray(s.prices_snapshot) ? s.prices_snapshot : [];
  const prodMap = new Map();
  const keyOf = (id, name) => (id ? `p${id}` : `n${name}`);
  snapshot.forEach((p, idx) => {
    prodMap.set(keyOf(p.productId, p.name), {
      productId: p.productId, name: p.name, category: p.categoryName, quantity: 0, revenueCents: 0, order: idx,
    });
  });
  // ---- Franjas horarias ----
  const bandMap = new Map();
  const band = (start) => {
    if (!bandMap.has(start)) bandMap.set(start, { startHour: start, endHour: (start + BAND_HOURS) % 24, label: bandLabel(start), ordersCount: 0, salesCents: 0, products: new Map() });
    return bandMap.get(start);
  };
  for (const it of items) {
    const k = keyOf(it.product_id, it.product_name);
    if (!prodMap.has(k)) {
      prodMap.set(k, { productId: it.product_id, name: it.product_name, category: it.category_name, quantity: 0, revenueCents: 0, order: 1000 + prodMap.size });
    }
    const p = prodMap.get(k);
    const sub = it.quantity * it.unit_price_cents;
    p.quantity += it.quantity;
    p.revenueCents += sub;
    const t = it.origen === 'CONTINGENCIA' ? it.occurred_at : (it.sale_time || it.confirmed_at);
    const b = band(bandStart(limaHour(t)));
    b.salesCents += sub;
    b.products.set(it.product_name, (b.products.get(it.product_name) || 0) + it.quantity);
  }
  for (const p of payments) {
    const t = p.origen === 'CONTINGENCIA' ? p.occurred_at : p.confirmed_at;
    band(bandStart(limaHour(t))).ordersCount += 1;
  }

  const products = [...prodMap.values()].sort((a, b) => a.order - b.order).map(({ order, ...rest }) => rest);
  const sold = products.filter((p) => p.quantity > 0);
  const rankingByQuantity = [...sold].sort((a, b) => b.quantity - a.quantity || b.revenueCents - a.revenueCents || a.name.localeCompare(b.name));
  const rankingByRevenue = [...sold].sort((a, b) => b.revenueCents - a.revenueCents || b.quantity - a.quantity || a.name.localeCompare(b.name));
  const bands = [...bandMap.values()]
    .sort((a, b) => bandSortKey(a.startHour) - bandSortKey(b.startHour))
    .map((b) => ({
      startHour: b.startHour,
      endHour: b.endHour,
      label: b.label,
      ordersCount: b.ordersCount,
      salesCents: b.salesCents,
      topProducts: [...b.products.entries()]
        .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
        .slice(0, 3)
        .map(([name, quantity]) => ({ name, quantity })),
    }));
  const peakBand = bands.length
    ? [...bands].sort((a, b) => b.salesCents - a.salesCents || b.ordersCount - a.ordersCount)[0]
    : null;

  const contingencyPayments = payments.filter((p) => p.origen === 'CONTINGENCIA');
  const contingency = {
    count: contingencyPayments.length,
    totalCents: contingencyPayments.reduce((sum, p) => sum + p.total_cents, 0),
    list: contingencyPayments.map((p) => ({ ref: p.contingency_ref, occurredAt: p.occurred_at, totalCents: p.total_cents, label: p.tipo === 'MESA' ? `Mesa ${p.mesa}` : 'Para llevar' })),
  };

  const pendingOrders = (await q.query(
    `SELECT * FROM orders WHERE is_open AND origen = 'NORMAL' AND pay_status <> 'PAGADO'
        AND prep_status NOT IN ('BORRADOR','ANULADO') ORDER BY id`,
  )).rows.map((o) => ({ id: o.id, numero: o.numero, label: orderLabel(o), totalCents: o.total_cents, prepStatus: o.prep_status }));

  const closingInfo = closing
    ? {
      cashCountedCents: closing.cashCountedCents,
      yapeFinalCents: closing.yapeFinalCents,
      cashDiffCents: closing.cashCountedCents - expected.cashCents,
      yapeDiffCents: closing.yapeFinalCents - expected.yapeCents,
      cashStatus: diffStatus(closing.cashCountedCents - expected.cashCents),
      yapeStatus: diffStatus(closing.yapeFinalCents - expected.yapeCents),
      notes: closing.notes || '',
      pendingIncident: closing.pendingIncident || null,
      discardedDrafts: closing.discardedDrafts || 0,
    }
    : null;

  const methodsList = PAYMENT_KINDS.map((k) => [k, byKind[k]]).filter(([, v]) => v > 0);
  const kindName = { EFECTIVO: 'Efectivo', YAPE: 'Yape', PLIN: 'Plin', TARJETA: 'Tarjeta', OTRO: 'Otros medios' };

  // ---- Comentario automático: solo hechos calculados, sin inventar tendencias ----
  const analysis = [];
  if (!ordersCount) {
    analysis.push('No se registraron ventas cobradas en esta jornada.');
  } else {
    analysis.push(ordersCount === 1
      ? `Se registró 1 pedido cobrado y se obtuvo una venta total de ${money(totalCents)}.`
      : `Se registraron ${ordersCount} pedidos cobrados y se obtuvo una venta total de ${money(totalCents)}.`);
    analysis.push(`El ticket promedio fue de ${money(ticketCents)}.`);
    const top = rankingByQuantity[0];
    analysis.push(`El producto más vendido fue: ${top.name} (${top.quantity} ${top.quantity === 1 ? 'unidad' : 'unidades'}).`);
    const topRev = rankingByRevenue[0];
    if (topRev.name !== top.name) {
      analysis.push(`El producto que generó más ingresos fue: ${topRev.name} (${money(topRev.revenueCents)}).`);
    } else {
      analysis.push(`Ese mismo producto generó los mayores ingresos (${money(topRev.revenueCents)}).`);
    }
    if (peakBand) {
      analysis.push(`El mayor movimiento de ventas ocurrió entre las ${peakBand.label.replace(' - ', ' y las ')} (${money(peakBand.salesCents)}, ${peakBand.ordersCount} ${peakBand.ordersCount === 1 ? 'pedido' : 'pedidos'}).`);
    }
    const drinks = rankingByQuantity.filter((p) => /bebida/i.test(p.category || '')).slice(0, 2);
    if (drinks.length === 2) analysis.push(`Las bebidas más solicitadas fueron ${joinNames(drinks.map((d) => d.name))}.`);
    else if (drinks.length === 1) analysis.push(`La bebida más solicitada fue ${drinks[0].name}.`);
    if (methodsList.length) {
      const [k, v] = [...methodsList].sort((a, b) => b[1] - a[1])[0];
      analysis.push(`El medio de pago con mayor importe fue ${kindName[k]} (${money(v)}).`);
    }
  }
  if (contingency.count) {
    analysis.push(`Se registraron ${contingency.count} ${contingency.count === 1 ? 'venta' : 'ventas'} mediante talonario por ${money(contingency.totalCents)}.`);
  }
  if (closingInfo) {
    const c = closingInfo;
    analysis.push(c.cashStatus === 'COINCIDE'
      ? 'El efectivo contado coincide con el esperado.'
      : `En efectivo hubo un ${c.cashStatus.toLowerCase()} de ${money(Math.abs(c.cashDiffCents))}.`);
    analysis.push(c.yapeStatus === 'COINCIDE'
      ? 'El saldo de Yape coincide con el esperado.'
      : `En Yape hubo un ${c.yapeStatus.toLowerCase()} de ${money(Math.abs(c.yapeDiffCents))}.`);
    if (c.pendingIncident) {
      analysis.push(c.pendingIncident.orders.length === 1
        ? `Quedó 1 pedido pendiente de cobro con constancia: ${c.pendingIncident.reason}.`
        : `Quedaron ${c.pendingIncident.orders.length} pedidos pendientes de cobro con constancia: ${c.pendingIncident.reason}.`);
    }
  }

  return {
    version: 1,
    businessName: BUSINESS_NAME,
    generatedAt: new Date().toISOString(),
    session: {
      id: s.id,
      jornada: s.jornada,
      status: closing ? 'CERRADA' : s.status,
      openedAt: s.opened_at,
      openedBy: s.opened_by_name,
      closedAt: closing ? closing.closedAt : s.closed_at,
      closedBy: closing ? closing.closedByName : s.closed_by_name,
      cashInitialCents: s.cash_initial_cents,
      yapeInitialCents: s.yape_initial_cents,
    },
    prices: snapshot,
    priceChanges: priceChanges.map((c) => ({
      productName: c.product_name, oldPriceCents: c.old_price_cents, newPriceCents: c.new_price_cents,
      context: c.context, userName: c.user_name, createdAt: c.created_at,
    })),
    sales: {
      totalCents,
      ordersCount,
      ticketCents,
      byKind,
      byMethod: [...methodMap.values()].sort((a, b) => b.cents - a.cents),
    },
    movements: {
      list: movements.map((m) => ({
        direction: m.direction, kind: m.method_kind, amountCents: m.amount_cents, reason: m.reason,
        userName: m.user_name, createdAt: m.created_at,
      })),
      inByKind,
      outByKind,
      totalInCents: totalIn,
      totalOutCents: totalOut,
    },
    expected,
    closing: closingInfo,
    products,
    rankingByQuantity,
    rankingByRevenue,
    bands,
    peakBand,
    contingency,
    annulled: {
      ordersCount: annulledOrders.length,
      orders: annulledOrders.map((o) => ({ id: o.id, numero: o.numero, label: orderLabel(o), reason: o.annul_reason })),
      paymentsCount: annulledPayments,
    },
    pendingOrders,
    analysis,
  };
}
