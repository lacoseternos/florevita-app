// ── QUAL ITEM FOI USADO NA MONTAGEM? ─────────────────────────
// Marcia (29/dez/2026): alguns adicionais dependem do que tiver no dia (ex.: os
// 2 Bis da Cesta de Chocolates). Quem marca o pedido como PRONTO escolhe qual
// foi, e só aí o estoque do escolhido é baixado (na unidade que produz).
// Cadastro no produto: escolhaNoPronto: [{ nome:'Bis', qty:2, busca:'chocolate bis' }]
import { S } from '../state.js';
import { GET, POST } from './api.js';
import { esc } from '../utils/formatters.js';
import { toast } from '../utils/helpers.js';
import { getStockUnit, STOCK_UNITS, UNIT_LABEL } from '../utils/stock.js';
import { casaProduto, semAcento } from '../utils/buscaProduto.js';

const NADA = { gravar() {} };
const ref = (o) => `ped. ${o.orderNumber || ''} [${String(o._id).slice(-8)}]`;

// Pura (testável): o que o pedido precisa escolher, somado por tipo.
export function escolhasDoPedido(order, products) {
  const porTipo = new Map();
  for (const it of order?.items || []) {
    const id = String(it.product || it.productId || '');
    const nome = semAcento(it.name || it.nome).trim();
    // Item antigo/do WhatsApp pode vir sem o vínculo: cai para o nome igual.
    const p = (products || []).find(x => id ? String(x._id) === id : semAcento(x.name).trim() === nome);
    for (const e of p?.escolhaNoPronto || []) {
      const n = (Number(e.qty) || 0) * (Number(it.qty ?? it.quantidade) || 1);
      if (!e.busca || n <= 0) continue;
      const a = porTipo.get(e.busca) || { nome: e.nome || 'item', busca: e.busca, n: 0 };
      a.n += n; porTipo.set(e.busca, a);
    }
  }
  return [...porTipo.values()].map(e => ({
    ...e,
    opcoes: (products || []).filter(p => p.archived !== true && p.ativo !== false && !p.escolhaNoPronto?.length && casaProduto(p, e.busca)),
  })).filter(e => e.opcoes.length);
}

function perguntar(order, e, unit) {
  return new Promise(resolve => {
    const qtd = Object.fromEntries(e.opcoes.map(p => [p._id, 0]));
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,23,42,.5);display:flex;align-items:center;justify-content:center;padding:14px;';
    const fim = (v) => { el.remove(); resolve(v); };
    const desenhar = () => {
      const total = Object.values(qtd).reduce((s, v) => s + v, 0);
      const falta = e.n - total;
      const bt = 'width:44px;height:44px;border-radius:10px;border:1px solid #CBD5E1;background:#F8FAFC;font-size:20px;font-weight:800;cursor:pointer;';
      el.innerHTML = `<div role="dialog" aria-modal="true" style="background:#fff;border-radius:16px;max-width:420px;width:100%;max-height:92vh;overflow:auto;padding:18px;box-shadow:0 25px 60px rgba(0,0,0,.3);">
        <div style="font-weight:900;font-size:17px;color:#1E293B;">🍫 Qual ${esc(e.nome)} foi usado?</div>
        <div style="font-size:13px;color:#475569;margin:4px 0 12px;">Pedido ${esc(String(order.orderNumber || ''))} · escolha ${e.n} ${e.n > 1 ? 'unidades' : 'unidade'}</div>
        ${e.opcoes.map(p => `<div style="display:flex;align-items:center;gap:8px;border:1.5px solid ${qtd[p._id] ? '#15803D' : '#E2E8F0'};background:${qtd[p._id] ? '#F0FDF4' : '#fff'};border-radius:12px;padding:8px 10px;margin-bottom:8px;">
          <div style="flex:1;min-width:0;"><div style="font-weight:700;font-size:14px;color:#1E293B;">${esc(p.name || '')}</div>
          <div style="font-size:12px;color:#64748B;">${getStockUnit(p, unit)} em ${esc(UNIT_LABEL[unit] || unit)}</div></div>
          <button type="button" data-menos="${p._id}" aria-label="Tirar um ${esc(p.name || '')}" style="${bt}" ${qtd[p._id] ? '' : 'disabled'}>−</button>
          <b style="min-width:18px;text-align:center;font-size:16px;">${qtd[p._id]}</b>
          <button type="button" data-mais="${p._id}" aria-label="Pôr um ${esc(p.name || '')}" style="${bt}" ${falta > 0 ? '' : 'disabled'}>+</button>
        </div>`).join('')}
        <button type="button" data-ok ${falta === 0 ? '' : 'disabled'} style="width:100%;background:${falta === 0 ? '#15803D' : '#CBD5E1'};color:${falta === 0 ? '#fff' : '#475569'};border:none;border-radius:10px;padding:13px;font-weight:800;font-size:15px;cursor:pointer;margin-top:4px;">${falta === 0 ? '✅ Marcar como pronto' : `Falta escolher ${falta}`}</button>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button type="button" data-sair style="flex:1;background:#fff;border:1px solid #CBD5E1;border-radius:10px;padding:11px;font-weight:700;cursor:pointer;">Voltar</button>
          <button type="button" data-sem style="flex:1;background:#fff;border:1px solid #CBD5E1;border-radius:10px;padding:11px;font-weight:700;cursor:pointer;">Não foi ${esc(e.nome)}</button>
        </div></div>`;
      el.querySelectorAll('[data-mais]').forEach(b => b.onclick = () => { qtd[b.dataset.mais]++; desenhar(); });
      el.querySelectorAll('[data-menos]').forEach(b => b.onclick = () => { qtd[b.dataset.menos]--; desenhar(); });
      el.querySelector('[data-ok]').onclick = () => fim(e.opcoes.filter(p => qtd[p._id] > 0).map(p => ({ p, qty: qtd[p._id], nome: e.nome })));
      el.querySelector('[data-sair]').onclick = () => fim(null);
      el.querySelector('[data-sem]').onclick = () => fim([]);
    };
    desenhar();
    document.body.appendChild(el);
  });
}

const abertos = new Set();

// Chamar ANTES de mudar para Pronto. null = a pessoa voltou (não mudar o status).
// Depois que o servidor aceitar o status, chamar .gravar() para baixar o estoque.
export async function escolherNoPronto(order, novoStatus = 'Pronto') {
  if (novoStatus !== 'Pronto' || !order || order.status === 'Pronto') return NADA;
  const escolhas = escolhasDoPedido(order, S.products);
  if (!escolhas.length) return NADA;
  const id = String(order._id);
  if (abertos.has(id)) return null; // toque duplo
  abertos.add(id);
  try {
    // Pedido que voltou e ficou pronto de novo: já baixou, não pergunta outra vez.
    const moves = await GET('/stock/moves').catch(() => null) || S.stockMoves || [];
    if (moves.some(m => String(m.reason || '').includes(ref(order)))) return NADA;
    const unit = STOCK_UNITS.includes(order.unit) ? order.unit : 'CDLE';
    const usados = [];
    for (const e of escolhas) {
      const r = await perguntar(order, e, unit);
      if (!r) return null;
      usados.push(...r);
    }
    return {
      async gravar() {
        for (const u of usados) {
          try {
            const mv = await POST('/stock/moves', {
              product: u.p._id, productName: u.p.name || '', type: 'Saída', qty: u.qty, unit,
              user: S.user?.name || S.user?.nome || '',
              reason: `${u.nome} usado na montagem — ${ref(order)}`,
            });
            if (Array.isArray(S.stockMoves)) S.stockMoves.unshift(mv);
          } catch (err) {
            toast(`❌ O pedido ficou pronto, mas não baixou ${u.qty}x ${u.p.name}. Ajuste no Estoque.`, true);
          }
        }
      },
    };
  } finally { abertos.delete(id); }
}
