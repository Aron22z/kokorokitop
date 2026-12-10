import { money, formatDateEs } from '../util.js';

const signed = (cents) => money(cents);
const statusText = { SOBRANTE: 'sobrante', FALTANTE: 'faltante', COINCIDE: 'coincide' };
const units = (n) => `${n} ${n === 1 ? 'unidad' : 'unidades'}`;

/**
 * Mensaje de cierre para WhatsApp con el formato pedido por el cliente.
 * Usa *negritas* de WhatsApp para que se lea bien en el celular.
 */
export function buildWhatsappText(report) {
  const r = report;
  const c = r.closing;
  const L = [];
  L.push(`*CIERRE DIARIO - ${String(r.businessName).toUpperCase()}*`);
  L.push('');
  L.push(`Fecha: ${formatDateEs(r.session.jornada)}`);
  L.push(`Cajero: ${r.session.closedBy || r.session.openedBy}`);
  L.push('');
  L.push('*APERTURA DE CAJA*');
  L.push(`Efectivo inicial: ${money(r.session.cashInitialCents)}`);
  L.push(`Yape inicial: ${money(r.session.yapeInitialCents)}`);
  L.push('');
  L.push('*RESUMEN DE VENTAS*');
  L.push(`Pedidos cobrados: ${r.sales.ordersCount}`);
  L.push(`Venta total: ${money(r.sales.totalCents)}`);
  L.push('');
  L.push('*VENTAS POR MEDIO DE PAGO*');
  L.push(`Efectivo: ${money(r.sales.byKind.EFECTIVO)}`);
  L.push(`Yape: ${money(r.sales.byKind.YAPE)}`);
  L.push(`Plin: ${money(r.sales.byKind.PLIN)}`);
  L.push(`Tarjeta: ${money(r.sales.byKind.TARJETA)}`);
  L.push(`Otros: ${money(r.sales.byKind.OTRO)}`);
  L.push('');
  L.push('*CUADRE DE DINERO*');
  L.push(`Efectivo esperado: ${money(r.expected.cashCents)}`);
  if (c) {
    L.push(`Efectivo contado: ${money(c.cashCountedCents)}`);
    L.push(`Diferencia: ${signed(c.cashDiffCents)} (${statusText[c.cashStatus]})`);
  }
  L.push(`Yape esperado: ${money(r.expected.yapeCents)}`);
  if (c) {
    L.push(`Yape final informado: ${money(c.yapeFinalCents)}`);
    L.push(`Diferencia: ${signed(c.yapeDiffCents)} (${statusText[c.yapeStatus]})`);
  }
  L.push(`Retiros y otros movimientos: ${money(r.movements.totalOutCents)} en salidas, ${money(r.movements.totalInCents)} en ingresos`);
  for (const m of r.movements.list) {
    L.push(`  • ${m.direction === 'SALIDA' ? 'Salida' : 'Ingreso'} ${m.kind.toLowerCase()} ${money(m.amountCents)}: ${m.reason}`);
  }
  L.push('');
  L.push('*PRODUCTOS VENDIDOS*');
  for (const p of r.products) L.push(`${p.name}: ${units(p.quantity)} - ${money(p.revenueCents)}.`);
  L.push('');
  L.push('*PRODUCTOS MÁS VENDIDOS*');
  if (r.rankingByQuantity.length) {
    r.rankingByQuantity.slice(0, 3).forEach((p, i) => L.push(`${i + 1}. ${p.name} - ${units(p.quantity)} (${money(p.revenueCents)})`));
    const topRev = r.rankingByRevenue[0];
    L.push(`Mayor ingreso: ${topRev.name} (${money(topRev.revenueCents)})`);
  } else {
    L.push('Sin ventas registradas.');
  }
  L.push('');
  L.push('*HORARIOS DE MAYOR VENTA*');
  if (r.bands.length) {
    for (const b of r.bands) {
      const top = b.topProducts[0] ? ` · más pedido: ${b.topProducts[0].name}` : '';
      const star = r.peakBand && b.startHour === r.peakBand.startHour ? ' ⭐' : '';
      L.push(`${b.label}: ${b.ordersCount} ${b.ordersCount === 1 ? 'pedido' : 'pedidos'} - ${money(b.salesCents)}${top}${star}`);
    }
  } else {
    L.push('Sin ventas registradas.');
  }
  L.push('');
  L.push('*TICKET PROMEDIO*');
  L.push(money(r.sales.ticketCents));
  L.push('');
  L.push('*ANÁLISIS DEL DÍA*');
  for (const a of r.analysis) L.push(a);
  L.push('');
  L.push(`Ventas registradas mediante talonarios: ${r.contingency.count}.`);
  if (c?.pendingIncident) {
    L.push(`Pedidos pendientes con constancia: ${c.pendingIncident.orders.length} (${c.pendingIncident.reason}).`);
  }
  if (c?.notes) L.push(`Observaciones: ${c.notes}`);
  L.push('');
  L.push('Fin del reporte.');
  return L.join('\n');
}
