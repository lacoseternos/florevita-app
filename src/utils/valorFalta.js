// ── QUANTO FALTA O CLIENTE PAGAR ─────────────────────────────
// Regra única do "FALTA R$ X": botão do Dashboard e comanda (Marcia 17/dez).
// O sinal/link parcial deixa o pedido "Aprovado" mesmo faltando dinheiro, por
// isso o saldo é olhado antes do status. Retorna { valor, label }.
const PAGOS = new Set(['Aprovado', 'Pago', 'aprovado', 'pago', 'Recebido', 'Pago na Entrega']);
const STATUS_FALTA = ['Ag. Pagamento na Retirada', 'Parcial — Falta na Retirada', 'Aguardando Pagamento'];

export function valorFalta(o) {
  const num = (x) => Number(x) || 0;
  const status = String(o?.paymentStatus || '');
  const jaPago = PAGOS.has(status);
  const pend = num(o?.pickupParcialPendente);
  const resto = Math.max(0, num(o?.total) - num(o?.pickupParcialPago));
  const ehRetirada = /retirada|pickup/i.test(String(o?.type || o?.tipo || ''));
  if (/cancel|estorn/i.test(status)) return { valor: 0, label: '' };
  if (o?.pickupPayMode === 'parcial') return (pend || resto) > 0 ? { valor: pend || resto, label: 'FALTA' } : { valor: 0, label: '' };
  // Saldo gravado direto (link parcial ou sinal): vale pra entrega e retirada.
  if (pend > 0) return { valor: pend, label: 'FALTA' };
  if (jaPago) return { valor: 0, label: '' };
  if (/reentrega|restante/i.test(status)) return { valor: resto, label: /reentrega/i.test(status) ? 'REENTREGA' : 'RESTANTE' };
  if (ehRetirada && o?.pickupPayMode === 'total_retirada') return { valor: resto, label: 'TOTAL' };
  // Só retirada cai aqui por status: em entrega, "Aguardando Pagamento" é normal.
  if (ehRetirada && STATUS_FALTA.includes(status)) return { valor: resto, label: status.includes('na Retirada') && !status.includes('Parcial') ? 'TOTAL' : 'FALTA' };
  return { valor: 0, label: '' };
}
