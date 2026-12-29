// ── ITENS QUE SAÍRAM: AVULSOS + DENTRO DE COMBOS ─────────────
// Marcia (29/dez/2026): "quantos Ferrero saíram?" = os vendidos sozinhos MAIS os
// que foram dentro de buquês/kits. Mesma composição que baixa o estoque
// (product.insumos), mais o kit montado pelo cliente (item.componentes) e o que
// a equipe escolheu ao marcar pronto (ex.: Bis).
import { S } from '../state.js';
import { semAcento } from './buscaProduto.js';

// Chave do nome: ignora acento, maiúscula, espaço sobrando e caractere invisível.
export const chaveNome = (n) => semAcento(String(n || '').replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '')).replace(/\s+/g, ' ').trim();

// Nome único do produto: "Combo Apaixonado " e "Combo Apaixonado" viram o mesmo
// (sem isso o relatório mostrava duas linhas).
const _nomes = new Map();
export function nomeUnico(n) {
  const k = chaveNome(n);
  if (!k) return '—';
  if (!_nomes.has(k)) _nomes.set(k, String(n).replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '').replace(/\s+/g, ' ').trim());
  return _nomes.get(k);
}

// Cadastros repetidos do mesmo item físico somam juntos.
const _chaveItem = (nome) => chaveNome(nome).replace(/^fotos polaroid/, 'foto polaroid');
const _pid = (v) => String(v?._id || v || '').split(':')[0];
const _qtd = (i) => Number(i?.qty ?? i?.quantidade ?? 1) || 0;
const _cats = (p) => (Array.isArray(p?.categories) && p.categories.length ? p.categories : [p?.category || p?.categoria]).filter(Boolean);

export function saidaDeItens(orders, products, stockMoves = []) {
  const prods = products || [];
  const porId = new Map(prods.map(p => [String(p._id), p]));
  const porNome = new Map();
  prods.forEach(p => { const k = chaveNome(p.name || p.nome); if (k && (!porNome.has(k) || porNome.get(k).archived === true)) porNome.set(k, p); });
  const achar = (id, nome) => porId.get(_pid(id)) || porNome.get(chaveNome(nome)) || null;

  // Entram: tudo que é Adicional + tudo que é componente de algum combo.
  const ids = new Set();
  prods.forEach(p => {
    if (_cats(p).some(c => /^adiciona(l|is)$/i.test(String(c).trim()))) ids.add(String(p._id));
    (p.insumos || []).forEach(x => ids.add(_pid(x.productId)));
  });

  const mapa = new Map();
  const linha = (p, nome) => {
    const nm = nomeUnico(p?.name || p?.nome || nome), k = _chaveItem(nm);
    if (!mapa.has(k)) mapa.set(k, { nome: nm, avulso: 0, combo: 0, total: 0, em: new Map() });
    return mapa.get(k);
  };
  const noCombo = (p, nome, n, dentroDe) => {
    if (n <= 0) return;
    const l = linha(p, nome);
    l.combo += n; l.total += n;
    const d = nomeUnico(dentroDe);
    l.em.set(d, (l.em.get(d) || 0) + n);
  };

  // Escolhas da montagem, por final do id do pedido: "… — ped. 12345 [abcd1234]"
  const escolhas = new Map();
  (stockMoves || []).forEach(m => {
    const r = String(m?.reason || '').match(/usado na montagem — ped\. .*\[(\w{8})\]/);
    if (r) escolhas.set(r[1], [...(escolhas.get(r[1]) || []), m]);
  });

  (orders || []).forEach(o => {
    (o.items || []).forEach(i => {
      const nome = i.name || i.nome, q = _qtd(i);
      const p = achar(i.product || i.productId, nome);
      if (p && ids.has(String(p._id))) { const l = linha(p, nome); l.avulso += q; l.total += q; }
      (p?.insumos || []).forEach(x => {
        const sub = porId.get(_pid(x.productId));
        if (sub) noCombo(sub, '', (Number(x.qty) || 0) * q, p.name || nome);
      });
      (i.componentes || []).forEach(c => noCombo(achar(c.product, c.name), c.name || '?', (Number(c.qty) || 0) * q, nome));
    });
    (escolhas.get(String(o._id).slice(-8)) || []).forEach(m => {
      const cesta = (o.items || []).map(i => achar(i.product || i.productId, i.name)).find(p => p?.escolhaNoPronto?.length);
      noCombo(achar(m.productId, m.productName), m.productName, Number(m.quantity) || 0, cesta?.name || 'Escolhido na montagem');
    });
  });
  return [...mapa.values()].filter(l => l.total > 0)
    .map(l => ({ ...l, em: [...l.em.entries()].sort((a, b) => b[1] - a[1]) }))
    .sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome, 'pt-BR'));
}

// Outro produto (não arquivado) que já usa este nome. Marcia (29/dez/2026):
// não pode haver dois produtos com o mesmo nome. O servidor confere de novo.
export function produtoComMesmoNome(nome, idAtual) {
  const k = chaveNome(nome);
  return k ? (S.products || []).find(p => p.archived !== true && String(p._id) !== String(idAtual || '') && chaveNome(p.name || p.nome) === k) : undefined;
}
