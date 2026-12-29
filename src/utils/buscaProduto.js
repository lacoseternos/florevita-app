// Busca de produto tolerante: sem acento, sem maiúscula e em qualquer ordem.
// "bau amo" acha "Baú Eu Te Amo". Marcia (29/dez/2026): produtos "não apareciam"
// porque a busca exigia o acento exato.
export const semAcento = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function casaProduto(p, busca) {
  const termos = semAcento(busca).split(/\s+/).filter(Boolean);
  if (!termos.length) return true;
  const alvo = semAcento([p?.name || p?.nome, p?.code, p?.sku].filter(Boolean).join(' '));
  return termos.every(t => alvo.includes(t));
}
