// ── FORMAS DE PAGAMENTO DE UM PEDIDO (Marcia 02/dez/2026) ─────────────────
// "Múltiplo" não é uma forma de pagamento: cada parte vai para a forma
// dela (ex.: Múltiplo Bemol R$ 340 + Pix R$ 100 → Bemol 340 e Pix 100).
// O "Múltiplo" só aparece no detalhe do pedido. Os valores são ajustados
// pro total do pedido, pra soma das formas bater com o faturamento.
const _num = (v) => Number(String(v ?? '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) || 0;

export function formasDoPedido(o) {
  const total = Number(o?.total) || 0;
  let partes = [];
  const sp = Array.isArray(o?.paymentSplits) ? o.paymentSplits : [];
  for (const s of sp) if (s && s.method && Number(s.amount) > 0) partes.push({ forma: String(s.method).trim(), valor: Number(s.amount) });
  const pg = String(o?.payment || o?.paymentMethod || '').trim();
  if (!partes.length) {
    const m = /^m[úu]ltiplo\s*:?\s*(.+)$/i.exec(pg);
    if (m) {
      for (const pedaco of m[1].split('+')) {
        const mm = /^\s*(.+?)\s*R\$\s*([\d.,]+)\s*$/i.exec(pedaco);
        if (mm) partes.push({ forma: mm[1].trim(), valor: _num(mm[2]) });
      }
    }
  }
  if (!partes.length) return [{ forma: pg || '—', valor: total }];
  // junta a mesma forma repetida (ex.: Cartão + Cartão)
  const junto = {};
  for (const p of partes) junto[p.forma] = (junto[p.forma] || 0) + p.valor;
  partes = Object.entries(junto).map(([forma, valor]) => ({ forma, valor }));
  const soma = partes.reduce((t, p) => t + p.valor, 0);
  if (total > 0 && soma > 0 && Math.abs(soma - total) > 0.009) partes = partes.map(p => ({ forma: p.forma, valor: Math.round(p.valor * total / soma * 100) / 100 }));
  return partes;
}

export const ehMultiplo = (o) => formasDoPedido(o).length > 1 || /^m[úu]ltiplo/i.test(String(o?.payment || '').trim());

// Soma num mapa { forma: { qty, total } } — o pedido conta 1x em cada forma usada.
export function somarPorForma(mapa, o, chaveQtd = 'qty') {
  for (const { forma, valor } of formasDoPedido(o)) {
    if (!mapa[forma]) mapa[forma] = { [chaveQtd]: 0, total: 0 };
    mapa[forma][chaveQtd]++;
    mapa[forma].total += valor;
  }
  return mapa;
}
