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

// ── TOTAL MUDOU NA EDIÇÃO: quanto fica faltando ──────────────
// Marcia 29/dez/2026. Mesma regra no servidor (utils/saldoEdicao.js): só vale
// quando o cliente já pagou algo; pedido não pago segue devendo o total novo.
// Devolve { pago, falta } ou null quando não há o que mudar.
const RECEBIDO = new Set(['Aprovado', 'Pago', 'aprovado', 'pago', 'Recebido']);
const cent = (x) => Math.round((Number(x) || 0) * 100) / 100;
export function saldoAoMudarTotal(o, totalAntigo, totalNovo) {
  const antigo = cent(totalAntigo), novo = cent(totalNovo), dif = cent(novo - antigo);
  if (Math.abs(dif) < 0.01) return null;
  const pago = cent(o?.pickupParcialPago), pend = cent(o?.pickupParcialPendente);
  if (pago > 0 || pend > 0) return { pago, falta: cent(Math.max(0, Math.min(novo - pago, pend + dif))) };
  if (!RECEBIDO.has(String(o?.paymentStatus || ''))) return null;
  return { pago: antigo, falta: Math.max(0, dif) };
}
// Total gravado no servidor: a tela de edição mexe em o.total enquanto a pessoa
// troca itens, e era aí que a diferença se perdia.
export const totalSalvo = (o) => Number(o?._totalSalvo ?? o?.total) || 0;

// Só o que já teve pagamento e ainda tem saldo (não repete os pedidos não pagos).
export function saldoAberto(o) {
  if (!(Number(o?.pickupParcialPago) > 0 || Number(o?.pickupParcialPendente) > 0)) return 0;
  return cent(valorFalta(o).valor);
}
