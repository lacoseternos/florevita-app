// ── PDV (Ponto de Venda) ─────────────────────────────────────
import { podeOrcamento } from './orcamento.js';
import { fotosDaDescricao, fotosDoProduto, carregarFotosCombo } from '../utils/fotosCombo.js';
import { S, PDV, DELIVERY_FEES, BAIRROS_MANAUS, resetPDV } from '../state.js';
import { $c, emoji, esc, ini, productImgUrl } from '../utils/formatters.js';
import { POST, PATCH, GET, DELETE } from '../services/api.js';
import { toast, setPage, logActivity as _logActivity, getActivities as _getActivities } from '../utils/helpers.js';
import { can, findColab } from '../services/auth.js';
import { invalidateCache } from '../services/cache.js';
import { opcoesPermitidas, isAdmin, normalizeUnidade, labelUnidade, podeCriarPedido } from '../utils/unidadeRules.js';
import { tierBadgeHTML, getClientWithStats, getClientTier } from './clientes.js';
import { fmtOrderNum } from '../utils/formatters.js';
import { expressLiberada } from '../services/expressStatus.js';
import { ehKitCliente, notasDoKit } from './kitCliente.js';
import { creditoDe } from '../services/creditoCliente.js';

let _pdvLock = false;

// ── RASCUNHO DO PDV (Marcia out/2026) ────────────────────────
// Guarda UM rascunho do pedido em andamento, pra quando precisa lançar
// outro pedido com o PDV já pré-preenchido. Fica em localStorage (sobrevive
// a reload). Só 1 slot — salvar de novo sobrescreve.
const _RASCUNHO_KEY = 'fv_pdv_rascunho';
// Campos que NÃO entram no rascunho (estado efêmero de UI).
const _RASCUNHO_SKIP = new Set(['clientSearch', '_showQuickReg', '_hist', '_srvBusca']);

// ── 🌸 BRINDE FLOWER FRIDAY no PDV (Marcia 27/nov) ──────────────────────
// Pedido com entrega HOJE: avisa o brinde que o cliente ganhou (pedir frase do
// balão / fotos) ou quanto falta, sugerindo um chocolate com mensagem pronta
// e a foto pra arrastar no WhatsApp. Some sozinho às 17h30 de 27/11.
const _FF_FIM = Date.parse('2026-11-27T21:30:00.000Z');
const _FF_TIERS = [
  { v: 129.90, t: '2 polaroids', pede: 'as 2 fotos para as polaroids' },
  { v: 179.90, t: '1 balão', pede: 'a frase do balão (“Eu te amo” ou “Com carinho”)' },
  { v: 249.90, t: 'balão + 2 polaroids', pede: 'a frase do balão (“Eu te amo” ou “Com carinho”) e as 2 fotos para as polaroids' },
];
// Chocolates pra completar o brinde (Marcia 27/nov: variar — barras, Kit-Kat, Bis…)
const _FF_CHOCO = [
  '69df26fb82d0848143e53d04', // Kit-Kat
  '6ad0f3eaa9c56c818f7137c8', // Bis ao Leite
  '6ad0f3b1a9c56c818f7135b4', // Bis Branco
  '6ad0f429a9c56c818f713932', // Bis Oreo
  '6ad0f749a9c56c818f7149be', // Bis Xtra
  '6af1d6f276a4ae9d81315658', // Barra Nestlé
  '6ad0f6f3a9c56c818f7147e4', // Kinder Bueno
  '6ad0f649a9c56c818f71441b', // Diamante Negro
  '6ad0f50ca9c56c818f713dd6', // Galak
  '6ad0f4daa9c56c818f713ceb', // Alpino
  '6a4e652d92cc42858e1c6e55', // Barra Flork
  '69df27fc82d0848143e53f9d', // Ferrero T3
  '69df272382d0848143e53dab', // Barra Te Amo
  '6a58cdc013a97502f114e299', // Caixa com 06 Brigadeiros
  '69df27fd82d0848143e53fa0', // Ferrero T8
  '6a0ddbd8514fd88a69c90e37', // Lacreme
];
const _brlFF = (n) => 'R$ ' + (Number(n) || 0).toFixed(2).replace('.', ',');
function _ffBrindeBox(sub) {
  if (Date.now() > _FF_FIM || !(PDV.cart || []).length) return '';
  const hoje = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
  if (String(PDV.deliveryDate || '').slice(0, 10) !== hoje) return '';
  const nivel = sub >= 249.9 ? 3 : sub >= 179.9 ? 2 : sub >= 129.9 ? 1 : 0;
  const _troca = !!PDV._ffTroca && nivel >= 2;
  const _nTroca = nivel === 3 ? 6 : 4;
  const ganhou = nivel > 0 ? (_troca ? { t: _nTroca + ' polaroids', pede: 'as ' + _nTroca + ' fotos para as polaroids' } : _FF_TIERS[nivel - 1]) : null;
  const prox = _FF_TIERS[nivel] || null;
  let h = '<div style="margin-top:10px;border:2px solid #F472A6;border-radius:12px;background:linear-gradient(135deg,#FDF2F8,#fff);padding:10px 12px;">';
  h += '<div style="font-weight:900;color:#9D174D;font-size:13px;margin-bottom:4px;">🌸 Brinde Flower Friday</div>';
  if (ganhou) {
    const nota = '🎁 BRINDE FLOWER FRIDAY: ' + ganhou.t;
    const msgPede = 'Oba! 🎉 Seu pedido ganhou de brinde *' + ganhou.t + '* na nossa Flower Friday! 🌸\nPara preparar, me envia ' + ganhou.pede + ', por favor? 💗';
    h += '<div style="font-size:12.5px;color:#14532D;background:#DCFCE7;border-radius:8px;padding:7px 9px;margin-bottom:6px;">✅ Este cliente ganhou <b>' + esc(ganhou.t) + '</b>. Peça ' + esc(ganhou.pede) + '.</div>';
    // Escolha do brinde (Marcia 27/nov): manter o balão ou trocar por polaroids.
    if (nivel >= 2) {
      const _op = (on, txt) => '<button type="button" onclick="pdvFFTroca(' + on + ')" style="flex:1;border:2px solid ' + (_troca === on ? '#E0457E' : '#FBCFE8') + ';background:' + (_troca === on ? '#E0457E' : '#fff') + ';color:' + (_troca === on ? '#fff' : '#9D174D') + ';border-radius:8px;padding:6px;font-weight:800;font-size:12px;cursor:pointer;">' + txt + '</button>';
      h += '<div style="font-size:11px;font-weight:800;color:#9D174D;margin-bottom:4px;">O cliente prefere:</div>'
        + '<div style="display:flex;gap:6px;margin-bottom:6px;">'
        + _op(false, nivel === 3 ? '🎈 Balão + 2 polaroids' : '🎈 Balão')
        + _op(true, '📸 ' + _nTroca + ' polaroids') + '</div>';
    }
    h += '<div style="font-size:11.5px;color:#166534;margin-bottom:6px;">🛒 O brinde já entrou no carrinho (R$ 0) — escolha a frase do balão / anexe as fotos lá.</div>';
    h += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:' + (prox ? '8px' : '0') + ';">'
      + '<button type="button" class="btn btn-primary btn-xs" onclick="pdvFFCopiar(\'' + btoa(unescape(encodeURIComponent(msgPede))) + '\')">📋 Copiar mensagem pro cliente</button>'
      + '<button type="button" class="btn btn-ghost btn-xs" onclick="pdvFFAnotar(\'' + btoa(unescape(encodeURIComponent(nota))) + '\')">📝 Anotar brinde no pedido</button></div>';
  }
  if (prox) {
    const falta = Math.max(0.01, prox.v - sub);
    const chocs = _FF_CHOCO.map(id => (S.products || []).find(p => String(p._id || p.id) === id)).filter(Boolean)
      .map(p => ({ id: String(p._id || p.id), nome: p.name || p.nome, preco: Number(p.salePrice ?? p.preco ?? p.price ?? 0) }))
      .filter(c => c.preco > 0 && Number((S.products || []).find(p => String(p._id || p.id) === c.id)?.estoque ?? 1) > 0).sort((a, b) => a.preco - b.preco);
    // 3 opções que completam o valor, variando de pedido pra pedido (barras,
    // Kit-Kat, Bis, Ferrero…). Prefere as mais próximas do que falta.
    const cobre = chocs.filter(c => c.preco >= falta);
    const perto = cobre.filter(c => c.preco <= falta + 30);
    let base = (perto.length >= 3 ? perto : cobre.length ? cobre : chocs.slice(-3));
    const semente = Math.floor(Date.now() / 600000) + Math.round(sub * 100) + (PDV.cart || []).length; // muda a cada 10 min / pedido
    base = base.map((c, i) => ({ c, k: (Math.sin(semente * 9301 + i * 49297) + 1) % 1 })).sort((a, b) => a.k - b.k).map(x => x.c);
    const ops = base.slice(0, 3);
    h += '<div style="font-size:12.5px;color:#831843;margin-bottom:6px;">⏳ Faltam <b>' + _brlFF(falta) + '</b> para ganhar <b>' + esc(prox.t) + '</b>' + (ganhou ? ' (no lugar do brinde atual)' : '') + '. Ofereça uma destas:</div>';
    if (ops.length) {
      const lista = ops.map(c => c.nome + ' (' + _brlFF(c.preco) + ')');
      const juntas = lista.length > 1 ? lista.slice(0, -1).join(', ') + ' ou ' + lista[lista.length - 1] : lista[0];
      const msg = 'Oi! 🌸 Falta só *' + _brlFF(falta) + '* para o seu pedido ganhar de brinde *' + prox.t + '* na nossa Flower Friday! 🎁\nQue tal acrescentar ' + juntas + '? Fica perfeito junto com as flores 💗';
      h += '<div style="display:grid;grid-template-columns:repeat(' + ops.length + ',minmax(0,1fr));gap:6px;margin-bottom:6px;">'
        + ops.map(c => '<div style="background:#fff;border:1px solid #FBCFE8;border-radius:10px;padding:6px;text-align:center;">'
          + '<img src="' + productImgUrl(c.id) + '" draggable="true" title="Arraste esta foto para o WhatsApp" style="width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:8px;cursor:grab;"/>'
          + '<div style="font-size:11px;font-weight:700;line-height:1.2;margin-top:4px;min-height:2.4em;">' + esc(c.nome) + '</div>'
          + '<div style="font-size:12px;font-weight:900;color:#15803D;">' + _brlFF(c.preco) + '</div>'
          + '<button type="button" class="btn btn-ghost btn-xs" style="margin-top:4px;width:100%;justify-content:center;" onclick="pdvFFAddChoco(\'' + c.id + '\')">➕ Adicionar</button></div>').join('')
        + '</div>'
        + '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;"><button type="button" class="btn btn-primary btn-xs" onclick="pdvFFCopiar(\'' + btoa(unescape(encodeURIComponent(msg))) + '\')">📋 Copiar mensagem</button>'
        + '<span style="font-size:10.5px;color:#64748B;">Arraste as fotos para o WhatsApp e cole a mensagem.</span></div>';
    }
  }
  return h + '</div>';
}
const _b64txt = (b) => decodeURIComponent(escape(atob(b)));
window.pdvFFCopiar = async (b) => {
  try { await navigator.clipboard.writeText(_b64txt(b)); toast('📋 Mensagem copiada! Cole no WhatsApp do cliente.'); }
  catch (_) { toast('Não consegui copiar. Tente de novo.', true); }
};
window.pdvFFAnotar = (b) => {
  const t = _b64txt(b);
  if (String(PDV.notes || '').includes(t)) return toast('O brinde já está anotado no pedido.');
  PDV.notes = PDV.notes ? PDV.notes + ' · ' + t : t;
  toast('📝 Brinde anotado nas observações do pedido');
  import('../main.js').then(m => m.render()).catch(() => {});
};
window.pdvFFAddChoco = (id) => {
  const p = (S.products || []).find(x => String(x._id || x.id) === String(id)); if (!p) return;
  const ex = PDV.cart.find(i => String(i.id) === String(id));
  if (ex) ex.qty += 1;
  else PDV.cart.push({ id: String(p._id || p.id), name: p.name || p.nome, price: Number(p.salePrice ?? p.preco ?? p.price ?? 0), qty: 1, productId: p._id, code: p.code || p.sku || '', sku: p.sku || p.code || '', category: p.category || p.categoria || '' });
  toast('🍫 ' + (p.name || p.nome) + ' adicionado');
  import('../main.js').then(m => m.render()).catch(() => {});
};

// ── RASCUNHOS COMPARTILHADOS (Marcia 08/dez) ─────────────────
// Ficam no servidor: cada atendente salva UM por vez, todas veem as
// abinhas e qualquer uma recupera (ao recuperar, sai da lista das outras).
// Rascunhos antigos guardados só neste computador continuam aparecendo
// ("neste PC") até serem abertos ou descartados.
const _RASCUNHOS_KEY = 'fv_pdv_rascunhos';
function _lerRascunhos() {
  try {
    let l = JSON.parse(localStorage.getItem(_RASCUNHOS_KEY) || '[]');
    if (!Array.isArray(l)) l = [];
    const velho = localStorage.getItem(_RASCUNHO_KEY); // formato antigo (1 só)
    if (velho) { try { const v = JSON.parse(velho); if (v) l.push({ ...v, _id: 'r' + Date.now().toString(36) }); } catch (_) {} localStorage.removeItem(_RASCUNHO_KEY); localStorage.setItem(_RASCUNHOS_KEY, JSON.stringify(l)); }
    return l;
  } catch (_) { return []; }
}
function _gravarRascunhos(l) { try { localStorage.setItem(_RASCUNHOS_KEY, JSON.stringify(l)); } catch (_) {} }
const _pdvTemConteudo = () => !!((PDV.cart || []).length || PDV.clientName || PDV.recipient || PDV.clientPhone);
function _snapPDV() { const snap = {}; Object.keys(PDV).forEach(k => { if (!_RASCUNHO_SKIP.has(k)) snap[k] = PDV[k]; }); snap._savedAt = new Date().toISOString(); return JSON.parse(JSON.stringify(snap)); }
function _resumoDe(r) {
  const qtd = Array.isArray(r.cart) ? r.cart.reduce((s, i) => s + (Number(i.qty) || 0), 0) : 0;
  const total = Array.isArray(r.cart) ? r.cart.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 1), 0) : 0;
  return { quem: String(r.clientName || r.recipient || 'sem cliente').split(' ').slice(0, 2).join(' '), qtd, total };
}
const _rerender = () => import('../main.js').then(m => m.render && m.render()).catch(() => {});
const _meuId = () => String(S.user?._id || S.user?.id || '');

let _rasc = { lista: [], em: 0, carregando: false, sig: '' };
export async function atualizarRascunhosPDV(forcar) {
  if (_rasc.carregando || (!forcar && Date.now() - _rasc.em < 20000)) return;
  _rasc.carregando = true;
  try {
    const l = await GET('/pdv-rascunhos');
    const lista = Array.isArray(l) ? l : [];
    const sig = lista.map(r => r._id + ':' + r.updatedAt).join('|');
    const mudou = sig !== _rasc.sig;
    _rasc = { lista, em: Date.now(), carregando: false, sig };
    if (mudou && S.page === 'pdv') _rerender();
  } catch (_) { _rasc.carregando = false; _rasc.em = Date.now(); }
}
export function temRascunhoPDV() { return _rasc.lista.length > 0 || _lerRascunhos().length > 0; }
export function abasRascunhoHTML() {
  atualizarRascunhosPDV(false);
  const srv = _rasc.lista, loc = _lerRascunhos();
  if (!srv.length && !loc.length) return '';
  const aba = (onAbrir, onDesc, txt, dica) => `<div class="pdv-rasc-aba" onclick="${onAbrir}" title="${esc(dica)}">
      <span>${txt}</span>
      <button type="button" onclick="event.stopPropagation();${onDesc}" title="Descartar">✕</button></div>`;
  return `<div class="pdv-rasc-abas">${srv.map(r => {
    const meu = r.userId === _meuId(); const x = r.resumo || {};
    return aba(`abrirRascunhoPDV('${r._id}')`, `descartarRascunhoPDV('${r._id}')`,
      `📝 ${esc(x.quem || 'sem cliente')} · ${x.qtd || 0} ${x.qtd === 1 ? 'item' : 'itens'} · <b>${meu ? 'seu' : esc(String(r.userName || '').split(' ')[0] || '—')}</b>`,
      `Rascunho de ${r.userName || '—'} — clique para recuperar`);
  }).join('')}${loc.map(r => { const x = _resumoDe(r); return aba(`abrirRascunhoLocalPDV('${r._id}')`, `descartarRascunhoLocalPDV('${r._id}')`,
      `📝 ${esc(x.quem)} · ${x.qtd} ${x.qtd === 1 ? 'item' : 'itens'} · <b>neste PC</b>`, 'Rascunho antigo guardado só neste computador'); }).join('')}</div>`;
}

// Salva o pedido da tela no servidor como rascunho de quem está logada.
async function _salvarNoServidor() {
  const snap = _snapPDV(); const x = _resumoDe(snap);
  await POST('/pdv-rascunhos', { dados: snap, resumo: x });
}
function _aplicarNaTela(dados) {
  resetPDV();
  Object.keys(dados || {}).forEach(k => { if (k !== '_savedAt' && k !== '_id' && !_RASCUNHO_SKIP.has(k)) PDV[k] = dados[k]; });
  PDV._ficha = 1;
}
// Antes de trazer um rascunho pra tela: o que está na tela vira o seu rascunho.
async function _liberarTela() {
  if (!_pdvTemConteudo()) return true;
  try { await _salvarNoServidor(); return true; }
  catch (e) {
    toast(e.status === 409 ? 'Você já tem um rascunho salvo e o pedido da tela não cabe em outro. Finalize ou descarte um deles antes.' : ('Não consegui guardar o pedido da tela: ' + e.message), true);
    return false;
  }
}
let _ocupado = false;
window.abrirRascunhoPDV = async (id) => {
  if (_ocupado) return; _ocupado = true;
  try {
    const r = _rasc.lista.find(x => x._id === id);
    if (r && r.userId !== _meuId() && !confirm(`Recuperar o rascunho de ${r.userName || 'outra atendente'} (${r.resumo?.quem || 'sem cliente'})? Ele sai da lista dela e vem para a sua tela.`)) return;
    if (!(await _liberarTela())) return;
    let doc;
    try { doc = await POST('/pdv-rascunhos/' + id + '/recuperar', {}); }
    catch (e) { toast(e.message, true); await atualizarRascunhosPDV(true); return; }
    _aplicarNaTela(doc.dados);
    toast('📋 Rascunho recuperado.');
    await atualizarRascunhosPDV(true);
    _rerender();
  } finally { _ocupado = false; }
};
window.abrirRascunhoLocalPDV = async (id) => {
  if (_ocupado) return; _ocupado = true;
  try {
    const l = _lerRascunhos(); const snap = l.find(r => r._id === id); if (!snap) return;
    if (!(await _liberarTela())) return;
    _gravarRascunhos(l.filter(r => r._id !== id));
    _aplicarNaTela(snap);
    toast('📋 Rascunho aberto.');
    await atualizarRascunhosPDV(true);
    _rerender();
  } finally { _ocupado = false; }
};
window.descartarRascunhoLocalPDV = (id) => {
  const l = _lerRascunhos(); const r = l.find(x => x._id === id); if (!r) return;
  const x = _resumoDe(r);
  if (!confirm(`Descartar o rascunho de ${x.quem} (${x.qtd} ${x.qtd === 1 ? 'item' : 'itens'})?`)) return;
  _gravarRascunhos(l.filter(y => y._id !== id));
  toast('Rascunho descartado.');
  _rerender();
};

export async function salvarRascunhoPDV() {
  if (!_pdvTemConteudo()) { toast('Nada pra salvar — o PDV está vazio.', true); return; }
  if (_ocupado) return; _ocupado = true;
  try {
    await _salvarNoServidor();
    resetPDV(); PDV._ficha = 1;
    toast('💾 Rascunho salvo — aparece lá embaixo para todas as atendentes. O PDV está livre pro próximo pedido.');
    await atualizarRascunhosPDV(true);
    _rerender();
  } catch (e) {
    toast(e.status === 409 ? 'Você já tem um rascunho salvo. Finalize ou descarte o seu antes de salvar outro.' : ('Não consegui salvar o rascunho: ' + e.message), true);
  } finally { _ocupado = false; }
}
export function carregarRascunhoPDV() {
  const meu = _rasc.lista.find(r => r.userId === _meuId());
  if (meu) return window.abrirRascunhoPDV(meu._id);
  const l = _lerRascunhos(); if (l.length) return window.abrirRascunhoLocalPDV(l[l.length - 1]._id);
  toast('Nenhum rascunho seu salvo.', true);
}
export async function descartarRascunhoPDV(id) {
  const r = _rasc.lista.find(x => x._id === id) || (!id && _rasc.lista.find(x => x.userId === _meuId()));
  if (!r) return;
  if (!confirm(`Descartar o rascunho de ${r.resumo?.quem || 'sem cliente'} (salvo por ${r.userName || '—'})?`)) return;
  try { await DELETE('/pdv-rascunhos/' + r._id); toast('Rascunho descartado.'); }
  catch (e) { toast(e.message, true); }
  await atualizarRascunhosPDV(true);
  _rerender();
}

// ── MODO RÁPIDO BALCÃO (Marcia out/2026) ─────────────────────
// Venda de balcão sem preencher cliente/destinatário/cartão/entrega — só
// produtos + forma de pagamento. Reaproveita a lógica de type='Balcão' que
// já dispensa esses campos na finalização.
export function togglePdvQuickBalcao(on) {
  const ligar = on === undefined ? !PDV._quickBalcao : !!on;
  PDV._quickBalcao = ligar;
  if (ligar) {
    PDV.type = 'Balcão';
    PDV.salesChannel = 'Balcão';
    PDV.notifyClient = false;
    // Unidade de venda: colab de loja já tem a unidade fixa; admin cai no padrão.
    const uUnit = S.user?.unit;
    if (['Loja Novo Aleixo', 'CDLE'].includes(uUnit)) PDV.saleUnit = uUnit;
    else if (!PDV.saleUnit) PDV.saleUnit = 'Loja Novo Aleixo';
  }
  import('../main.js').then(m => m.render && m.render()).catch(() => {});
}

// Cadastro OPCIONAL do cliente na venda rápida: só nome + WhatsApp (Marcia 17/nov).
function _qbClienteHTML() {
  if (PDV.clientId || (PDV.clientName && PDV.clientName !== 'Cliente Balcão')) {
    return `<div class="card" style="margin-top:14px;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <div style="font-size:13px;">👤 Cliente: <b>${esc(PDV.clientName || '')}</b>${PDV.clientPhone ? ` · ${esc(PDV.clientPhone)}` : ''}</div>
      <button type="button" class="btn btn-ghost btn-sm" onclick="pdvQbLimpar()">✕ Tirar</button></div>`;
  }
  if (!PDV._qbAberto) {
    return `<button type="button" onclick="pdvQbAbrir()" style="margin-top:14px;width:100%;background:#fff;border:1.5px dashed #10B981;color:#065F46;border-radius:10px;padding:11px;font-size:13px;font-weight:700;cursor:pointer;">👤 Cadastrar cliente (opcional) — nome e WhatsApp</button>`;
  }
  return `<div class="card" style="margin-top:14px;padding:12px 14px;">
    <div style="font-weight:700;font-size:13px;margin-bottom:8px;color:#065F46;">👤 Cadastrar cliente <span style="font-weight:400;color:var(--muted);font-size:11px;">(opcional)</span></div>
    <div class="fr2">
      <div class="fg"><label class="fl">Nome</label><input class="fi" id="qb-name" placeholder="Nome do cliente" autocomplete="off"/></div>
      <div class="fg"><label class="fl">WhatsApp</label><input class="fi" id="qb-phone" placeholder="(92) 9xxxx-xxxx" inputmode="tel" autocomplete="off"/></div>
    </div>
    <div style="display:flex;gap:6px;">
      <button type="button" class="btn btn-primary btn-sm" id="qb-save" onclick="pdvQbSalvar()">✅ Salvar cliente</button>
      <button type="button" class="btn btn-ghost btn-sm" onclick="pdvQbFechar()">Cancelar</button>
    </div></div>`;
}
const _qbRender = () => import('../main.js').then(m => m.render && m.render()).catch(() => {});
window.pdvQbAbrir = () => { PDV._qbAberto = true; _qbRender().then(() => setTimeout(() => document.getElementById('qb-name')?.focus(), 50)); };
window.pdvQbFechar = () => { PDV._qbAberto = false; _qbRender(); };
window.pdvQbLimpar = () => { PDV.clientId = ''; PDV.clientName = ''; PDV.clientPhone = ''; PDV._qbAberto = false; _qbRender(); };
window.pdvQbSalvar = async () => {
  if (window._qbSaving) return;
  const name = (document.getElementById('qb-name')?.value || '').trim();
  const phone = (document.getElementById('qb-phone')?.value || '').trim();
  const dig = phone.replace(/\D/g, '');
  if (!name) return toast('❌ Digite o nome do cliente', true);
  if (dig.length < 10) return toast('❌ Digite o WhatsApp completo, com DDD', true);
  // Já cadastrado? usa o existente (não duplica)
  const dup = (S.clients || []).find(c => { const t = String(c.phone || c.telefone || '').replace(/\D/g, ''); return t && (t === dig || (t.length >= 8 && t.slice(-8) === dig.slice(-8))); });
  if (dup) {
    PDV.clientId = dup._id; PDV.clientName = dup.name || name; PDV.clientPhone = dup.phone || phone; PDV._qbAberto = false;
    toast('ℹ️ ' + (dup.name || name) + ' já era cliente — selecionado'); return _qbRender();
  }
  window._qbSaving = true;
  const btn = document.getElementById('qb-save'); if (btn) { btn.disabled = true; btn.textContent = '⏳ Salvando...'; }
  try {
    const cUnit = ['Loja Novo Aleixo', 'Loja Allegro Mall', 'CDLE'].includes(PDV.saleUnit) ? PDV.saleUnit : 'Loja Novo Aleixo';
    const code = String(1 + (S.clients || []).reduce((mx, cl) => { const m = String(cl.code || '').match(/^(\d+)$/); return m ? Math.max(mx, +m[1]) : mx; }, 42000 - 1));
    const c = await POST('/clients', { code, name, phone, unit: cUnit });
    if (c && !S.clients.some(x => String(x._id) === String(c._id))) S.clients.unshift(c);
    PDV.clientId = c?._id || ''; PDV.clientName = c?.name || name; PDV.clientPhone = c?.phone || phone; PDV._qbAberto = false;
    toast(c?._alreadyExisted ? 'ℹ️ ' + name + ' já era cliente — selecionado' : '✅ Cliente ' + name + ' cadastrado!');
  } catch (e) {
    toast('❌ Não deu pra cadastrar: ' + (e?.message || 'erro'), true);
  } finally { window._qbSaving = false; _qbRender(); }
};

// 💰 Crédito do cliente usado neste pedido (Marcia 22/nov): nunca passa do
// saldo nem do valor do pedido.
export function creditoEfetivoPDV(totalAntes) {
  if (!PDV.clientId || !(Number(PDV.creditoUsar) > 0)) return 0;
  const saldo = Number(creditoDe(PDV.clientId)?.saldo) || 0;
  return Math.round(Math.max(0, Math.min(Number(PDV.creditoUsar) || 0, saldo, totalAntes)) * 100) / 100;
}
window.pdvUsarCredito = (v) => {
  PDV.creditoUsar = Math.max(0, Math.round((parseFloat(String(v).replace(',', '.')) || 0) * 100) / 100);
  import('../main.js').then(m => m.render && m.render()).catch(() => {});
};

// Editar o cliente escolhido no PDV (nome, WhatsApp, CPF) — Marcia 19/nov.
window.pdvEditarCliente = () => {
  if (!PDV.clientId) return;
  const c = (S.clients || []).find(x => String(x._id) === String(PDV.clientId)) || {};
  import('../services/editarClienteRapido.js').then(m => m.abrirEdicaoCliente({
    cliId: PDV.clientId, nome: c.name || c.nome || PDV.clientName || '', fone: c.phone || c.telefone || PDV.clientPhone || '', cpf: c.cpf || '',
    onSalvo: ({ nome, fone }) => { PDV.clientName = nome; PDV.clientPhone = fone; import('../main.js').then(mm => mm.render && mm.render()).catch(() => {}); },
  })).catch(e => toast('Erro: ' + (e.message || e), true));
};

// ── MODO RÁPIDO RETIRADA UBER (Marcia 19/nov) ─────────────────
// Cliente vai mandar um Uber buscar na loja: sem destinatário, endereço nem
// turno. Só cliente, produtos, mensagem do cartão, pagamento e o PRAZO
// (em quantos minutos ou a que horas tem que estar pronto).
export function togglePdvQuickUber(on) {
  const ligar = on === undefined ? !PDV._quickUber : !!on;
  PDV._quickUber = ligar;
  if (ligar) {
    PDV._quickBalcao = false;
    PDV.type = 'Retirada';
    if (!PDV.salesChannel || PDV.salesChannel === 'Balcão') PDV.salesChannel = 'WhatsApp';
    const uUnit = S.user?.unit;
    if (['Loja Novo Aleixo', 'CDLE'].includes(uUnit)) PDV.saleUnit = uUnit;
    else if (!PDV.saleUnit) PDV.saleUnit = 'Loja Novo Aleixo';
    PDV.pickupUnit = normalizeUnidade(PDV.saleUnit) || 'novo_aleixo';
    if (!PDV.pickupPayMode) PDV.pickupPayMode = 'pago';
  }
  import('../main.js').then(m => m.render && m.render()).catch(() => {});
}
window.togglePdvQuickUber = togglePdvQuickUber;
window.pdvUberSet = (campo, valor) => { PDV[campo] = valor; if (campo === '_uberModo') import('../main.js').then(m => m.render && m.render()).catch(() => {}); };
const _manausAgora = () => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Manaus', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
// Hora em que tem que estar pronto (HH:MM, Manaus) — pelo modo escolhido.
function _uberProntoAs() {
  if (PDV._uberModo === 'hora') return /^\d{2}:\d{2}$/.test(PDV._uberHora || '') ? PDV._uberHora : '';
  const p = _manausAgora();
  const min = Number(p.hour) * 60 + Number(p.minute) + Math.max(5, Number(PDV._uberMin) || 30);
  return String(Math.floor(min / 60) % 24).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}

// ── HORARIOS COMERCIAIS POR DATA ESPECIAL (06/jun/2026) ──────
// Cache em modulo do dateSpecialHours pra exibir turno 'Comercial'
// no dropdown de turno quando a data selecionada tiver esse turno
// ativo na config (Configuracoes > Datas Comemorativas).
// 06/jun v2: dispara re-render quando dados chegam (antes ficava
// preso no primeiro paint sem o turno Comercial).
let _pdvSpecialHours = {};
let _pdvSpecialHoursFetchedAt = 0;
let _pdvSpecialHoursFetching = false;
export function _pdvLoadSpecialHours() {
  if (_pdvSpecialHoursFetching) return;
  // Throttle 20s entre fetches bem-sucedidos
  if (_pdvSpecialHoursFetchedAt && (Date.now() - _pdvSpecialHoursFetchedAt) < 20000) return;
  _pdvSpecialHoursFetching = true;
  GET('/settings/ecommerce')
    .then(r => {
      _pdvSpecialHoursFetchedAt = Date.now();
      const novo = (r && r.value && r.value.dateSpecialHours && typeof r.value.dateSpecialHours === 'object')
        ? r.value.dateSpecialHours : {};
      const antes = JSON.stringify(_pdvSpecialHours||{});
      const depois = JSON.stringify(novo);
      _pdvSpecialHours = novo;
      // Se mudou (ou era a 1a carga), re-renderiza pra mostrar
      // o turno Comercial no dropdown sem precisar de outra interacao
      if (antes !== depois) {
        try { import('../main.js').then(m => m.render?.()).catch(()=>{}); } catch(_){}
      }
    })
    .catch(() => {
      _pdvSpecialHoursFetchedAt = Date.now() - 18000; // tenta de novo em 2s
    })
    .finally(() => { _pdvSpecialHoursFetching = false; });
}
// Dispara fetch logo na importacao do modulo — quando colab abrir o
// PDV, os dados ja estarao prontos (sem espera no primeiro paint)
try { _pdvLoadSpecialHours(); } catch(_){}

function _pdvComercialAtivo(dateISO) {
  if (!dateISO) return false;
  const cfg = _pdvSpecialHours[dateISO];
  return !!(cfg && cfg.comercial && cfg.comercial.ativo === true);
}
function _pdvComercialLabel(dateISO) {
  if (!dateISO) return '';
  return _pdvSpecialHours[dateISO]?.comercial?.label || '';
}

// ── FOTOS DO CLIENTE (polaroid / trilho) ─────────────────────
// Marcia (19/jun/2026): centraliza a deteccao de produtos que pedem
// foto e quantas fotos por unidade. Polaroid = 1; cone/LE0456 = 3;
// trilho de fotos = 3 (ou o numero no nome, ex "Trilho 4 fotos").
export function _pdvFotoInfo(item){
  const nome = String(item?.name || '').toLowerCase();
  const baseId = String(item?.id || '').split(':')[0];
  const prod = (S.products||[]).find(p => p._id === baseId);
  const sku = String(item?.sku || item?.code || prod?.sku || prod?.code || '').toUpperCase();
  const isTrilho = /trilho/.test(nome);
  // Combo com Polaroid/trilho que não diz no nome (Combo Apaixonado): pela descrição.
  const doCombo = /polar(oid|óide)|trilho/.test(nome) ? 0 : (fotosDaDescricao(prod?.descricao || prod?.description || '') || fotosDoProduto(baseId));
  const precisa = /polar(oid|óide)/.test(nome) || isTrilho || doCombo > 0;
  let porUni = 1;
  if (doCombo > 0) porUni = doCombo;
  else if (sku === 'LE0456' || (/cone/.test(nome) && /polar(oid|óide)/.test(nome))) porUni = 3;
  else if (isTrilho) {
    const m = nome.match(/(\d+)\s*fotos?/) || nome.match(/trilho\D*(\d+)/);
    const n = m ? parseInt(m[1], 10) : 0;
    porUni = (n >= 2 && n <= 12) ? n : 3;
  } else if (/polar(oid|óide)/.test(nome)) {
    // Combo de polaroids (Marcia 22/out: 5 + 1 grátis): "Combo 6 Polaroids" → 6 fotos.
    // Só o número colado em polaroid/fotos/unidades ("Buquê 03 Rosas com Polaroid" = 1).
    // Mesma regra do site e do servidor.
    const m = nome.match(/(\d+)\s*(?:fotos?\s*)?polar/) || nome.match(/polar\S*\s*\(?\s*(\d+)/) || nome.match(/(\d+)\s*(?:fotos?|unidades?|un\b)/);
    const n = m ? parseInt(m[1], 10) : 0;
    if (n >= 2 && n <= 12) porUni = n;
  }
  return { precisa, porUni, isTrilho };
}

// ── POPUP PÓS-PEDIDO — imune a renders do sistema ─────────────
// Injeta overlay direto em document.body. Não usa S._modal nem render().
export function showPostOrderPopup(o){
  // Remove qualquer popup anterior
  const old = document.getElementById('po-overlay');
  if(old) old.remove();

  // BUG FIX: 'YYYY-MM-DD' eh parseado como UTC midnight, que em Manaus
  // (UTC-4) vira 20h do dia anterior — exibia 12 em vez de 13.
  // Solucao: append T12:00:00 (meio-dia local) pra cair no dia certo
  // independentemente do fuso.
  const dataEntrega = o.scheduledDate
    ? (() => {
        const s = String(o.scheduledDate);
        // Se for so YYYY-MM-DD, adiciona horario local. Se ja tem 'T',
        // deixa o JS parsear normal.
        const dt = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T12:00:00') : new Date(s);
        return dt.toLocaleDateString('pt-BR',{weekday:'short',day:'2-digit',month:'2-digit',year:'numeric'});
      })()
    : '—';
  const turno = o.scheduledPeriod || '';
  const hora  = o.scheduledTime  || '';
  const horaLabel = [turno, hora].filter(Boolean).join(' · ');
  const isPagarNaEntrega = (o.payment === 'Pagar na Entrega');
  const totalFmt = 'R$ ' + (o.total||0).toFixed(2).replace('.',',');
  const trocoInfo = (isPagarNaEntrega && o.paymentOnDelivery==='Dinheiro' && o.trocoPara && parseFloat(o.trocoPara) > (o.total||0))
    ? ` · Troco p/ R$ ${parseFloat(o.trocoPara).toFixed(2).replace('.',',')}` : '';

  // Numero do pedido na sequencia historica do cliente.
  // ESTE pedido ja foi salvo, entao ele esta incluido no totalOrders atual.
  let pedidoNumeroCliente = 0;
  let nomeCliente = '';
  let cliPop = null; // cliente do pedido (código + editar) — Marcia 13/nov
  try {
    const cliId = o.client?._id || o.client;
    if (cliId) {
      const cli = getClientWithStats(cliId) || S.clients.find(c => c._id === cliId);
      if (cli) {
        cliPop = cli;
        // Total real: o histórico do servidor (antes deste pedido) + este.
        const antes = PDV._hist?.[cliId]?.n || 0;
        pedidoNumeroCliente = Math.max(parseInt(cli.totalOrders) || 1, antes + 1);
        nomeCliente = cli.name || o.clientName || '';
      }
    }
  } catch(_){}

  const overlay = document.createElement('div');
  overlay.id = 'po-overlay';
  overlay.setAttribute('style',
    'position:fixed;top:0;left:0;right:0;bottom:0;' +
    'background:rgba(0,0,0,.55);z-index:2147483647;' +
    'display:flex;align-items:center;justify-content:center;' +
    'padding:20px;box-sizing:border-box;' +
    'animation:po-fadein .2s ease-out;'
  );

  overlay.innerHTML = `
    <style>
      @keyframes po-fadein { from { opacity: 0; } to { opacity: 1; } }
      @keyframes po-slideup { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
    </style>
    <div style="background:#fff;border-radius:20px;max-width:440px;width:100%;overflow:hidden;box-shadow:0 25px 70px rgba(0,0,0,.3);animation:po-slideup .25s ease-out;">
      <div style="background:#1F5C2E;padding:22px 24px 18px;text-align:center;">
        <div style="font-size:11px;color:rgba(255,255,255,.8);letter-spacing:1px;text-transform:uppercase;margin-bottom:4px;">Laços Eternos 🌸</div>
        <div style="font-family:'Playfair Display',serif;font-size:20px;color:#fff;font-weight:600;">✅ Pedido lançado!</div>
      </div>
      <div style="background:linear-gradient(135deg,#F0FDF4,#fff);padding:24px;">
        <div style="background:#fff;border:1.5px solid #E5E7EB;border-radius:12px;padding:14px 16px;margin-bottom:16px;">
          <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:10px;margin-bottom:10px;border-bottom:1px dashed #E5E7EB;">
            <span style="font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:1px;font-weight:700;">Código</span>
            <span style="font-size:22px;font-weight:900;color:#8B2252;font-family:'Playfair Display',serif;">${fmtOrderNum(o)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:10px;margin-bottom:10px;border-bottom:1px dashed #E5E7EB;">
            <span style="font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:1px;font-weight:700;">Entrega</span>
            <div style="text-align:right;">
              <div style="font-size:13px;font-weight:700;color:#333;">${dataEntrega}</div>
              ${horaLabel?`<div style="font-size:11px;color:#6B7280;">${horaLabel}</div>`:''}
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:1px;font-weight:700;">Pagamento</span>
            <div style="text-align:right;">
              <div style="font-size:13px;font-weight:700;color:#333;">${o.payment||'—'}${trocoInfo}</div>
              <div style="font-size:13px;color:#1F5C2E;font-weight:700;">${totalFmt}</div>
            </div>
          </div>
        </div>
        ${cliPop ? `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:#fff;border:1.5px solid #E5E7EB;border-radius:12px;padding:10px 14px;margin-bottom:12px;">
          <div style="min-width:0;">
            <div style="font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:1px;font-weight:700;">Cliente</div>
            <div style="font-size:14px;font-weight:800;color:#1F2937;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(cliPop.name || o.clientName || '')}</div>
            ${cliPop.code ? `<div style="font-size:12px;color:#8B2252;font-weight:800;">Código do cliente: ${esc(cliPop.code)}</div>` : ''}
          </div>
        </div>` : ''}
        ${pedidoNumeroCliente > 0 ? `
        <div style="background:#FEF3C7;border:1.5px solid #F59E0B;border-radius:10px;padding:10px 14px;margin-bottom:14px;text-align:center;font-size:13px;font-weight:700;color:#78350F;">
          🎯 Esse é o <strong style="font-size:16px;">${pedidoNumeroCliente}º pedido</strong> ${nomeCliente?'de <strong>'+nomeCliente+'</strong>':'desse cliente'}
        </div>` : ''}
        <!-- Botoes em GRID 1 coluna pra GARANTIR que IMPRIMIR sempre aparece -->
        <div style="display:flex;flex-direction:column;gap:8px;">
          <button id="po-btn-imprimir" style="width:100%;background:linear-gradient(135deg,#8B2252,#6B1A40);color:#fff;border:none;padding:15px 14px;border-radius:10px;font-size:15px;font-weight:800;cursor:pointer;box-shadow:0 4px 12px rgba(139,34,82,.3);display:flex;align-items:center;justify-content:center;gap:8px;">
            🖨️ Imprimir Comanda
          </button>
          ${(o.payment === 'Link' || o.payment === 'Pix')
            ? `<button id="po-btn-mp-link" style="width:100%;background:linear-gradient(135deg,#009EE3,#0077B5);color:#fff;border:none;padding:15px 14px;border-radius:10px;font-size:15px;font-weight:800;cursor:pointer;box-shadow:0 4px 12px rgba(0,158,227,.3);display:flex;align-items:center;justify-content:center;gap:8px;">
                🔗 Gerar Link de Pagamento${o.payment === 'Pix' ? ' Pix' : ''} (Mercado Pago)
              </button>`
            : ''}
          ${isPagarNaEntrega
            ? `<div style="width:100%;background:#FFF8E1;border:1px dashed #B7860F;border-radius:10px;padding:12px;font-size:12px;color:#8B6914;text-align:center;line-height:1.3;font-weight:600;">🚚 Pagamento será feito na entrega pelo entregador</div>`
            : o.payment === 'Link'
              ? '' /* Link usa só o link do Mercado Pago acima */
              : `<button id="po-btn-aprovar" style="width:100%;background:linear-gradient(135deg,#059669,#047857);color:#fff;border:none;padding:13px 14px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;box-shadow:0 4px 12px rgba(5,150,105,.3);">✅ ${o.payment === 'Pix' ? 'Já recebi (aprovar manual)' : 'Aprovar Pagamento'}</button>`}
        </div>
        ${(o.payment === 'Link' || o.payment === 'Pix') ? `
        <div style="background:#DBEAFE;border:1px dashed #1E40AF;border-radius:8px;padding:10px 12px;margin-top:10px;font-size:11px;color:#1E3A8A;text-align:center;font-weight:600;line-height:1.4;">
          🔗 Gere o link do Mercado Pago e envie pro cliente pelo WhatsApp.<br/>O sistema <strong>aprova sozinho</strong> assim que o cliente pagar — sem risco de golpe.${o.payment === 'Pix' ? '<br/><span style="color:#6B7280;font-weight:500;">(Se já recebeu o Pix por fora, use "Já recebi".)</span>' : ''}
        </div>` : !isPagarNaEntrega ? `
        <div style="background:#FEF3C7;border:1px dashed #F59E0B;border-radius:8px;padding:8px 12px;margin-top:10px;font-size:11px;color:#78350F;text-align:center;font-weight:600;">
          ⚠️ Pagamento ainda <strong>aguardando confirmação</strong> — clique em "Aprovar Pagamento" após confirmar o recebimento.
        </div>` : ''}
      </div>
      <div style="padding:14px 24px 18px;background:#fff;text-align:center;border-top:1px solid #F3F4F6;">
        <button id="po-btn-fechar" style="background:transparent;color:#6B7280;border:1px solid #E5E7EB;padding:8px 24px;border-radius:8px;font-size:12px;cursor:pointer;">Fechar</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  console.log('[PDV popup] Overlay injetado no body. Elemento:', overlay);

  const closeOverlay = () => { overlay.remove(); };

  // Editar o cliente do pedido (abre o cadastro completo)
  overlay.querySelector('#po-btn-editar-cli')?.addEventListener('click', () => {
    closeOverlay();
    import('./clientes.js').then(m => m.showClientModal(cliPop)).catch(e => toast('Erro ao abrir o cliente: ' + (e.message || e), true));
  });

  // Click fora do card fecha
  overlay.addEventListener('click', e => {
    if(e.target === overlay) closeOverlay();
  });

  // Botões
  overlay.querySelector('#po-btn-fechar')?.addEventListener('click', closeOverlay);
  overlay.querySelector('#po-btn-imprimir')?.addEventListener('click', () => {
    import('../pages/impressao.js').then(m => {
      if(m.printComanda) m.printComanda(o._id);
    }).catch(err => console.warn('[PDV popup] printComanda erro:', err));
  });
  overlay.querySelector('#po-btn-aprovar')?.addEventListener('click', async () => {
    // Rastreia cliques impacientes nesse botao critico.
    import('../services/colabAlerts.js').then(m => m.trackImpatientClick?.('Aprovar Pagamento')).catch(()=>{});

    // Aprovacao de fato (chamada direto ou apos confirmar o comprovante Pix).
    const doAprovar = async () => {
      // Aprovacao manual exige senha (exceto Balcão/iFood/Giuliana). Vale
      // tambem aqui no pop-up de resumo pos-lancamento.
      const _ap = typeof window.aprovarComSenha === 'function' ? await window.aprovarComSenha(o) : true;
      if (!_ap) return;
      const _extraAp = typeof _ap === 'object' ? _ap : {};
      try{
        const { PUT } = await import('../services/api.js');
        await PUT('/orders/'+o._id, { paymentStatus:'Aprovado', ..._extraAp });
        const updated = { ...o, paymentStatus:'Aprovado', ..._extraAp };
        S.orders = S.orders.map(x => x._id===o._id ? updated : x);
        invalidateCache('orders');
        // Registra receita SO agora (apos aprovacao)
        import('./financeiro.js').then(m => m.registrarReceitaVenda(updated)).catch(()=>{});
        toast('✅ Pagamento aprovado e receita registrada!');
        closeOverlay();
      }catch(e){
        console.error('[PDV popup] aprovar erro:', e);
        toast('❌ Erro ao aprovar: '+(e.message||''), true);
      }
    };

    // Marcia (19/jun/2026): pagamento via Pix em LANÇAMENTO MANUAL
    // (inclusive Multiplo com Pix) exige uma checagem de atencao antes de
    // aprovar — evita aprovar comprovante de Pix AGENDADO ou suspeito.
    // Pedidos do SITE (e-commerce) NAO entram aqui: a confirmacao vem do
    // Mercado Pago automaticamente. Outros metodos aprovam direto.
    const ehSite = /site|e-?commerce|loja\s*online/i.test(String(o.source||''));
    if (/pix/i.test(String(o.payment||'')) && !ehSite) {
      _confirmAprovarPix(o, doAprovar);
    } else {
      doAprovar();
    }
  });

  // ── Botão "Gerar Link de Pagamento" — Mercado Pago ───────────
  overlay.querySelector('#po-btn-mp-link')?.addEventListener('click', async () => {
    const btn = overlay.querySelector('#po-btn-mp-link');
    // Marcia (25/mai/2026): bloqueia se ja pago/aprovado/recebido
    const PAGOS = new Set(['Aprovado','Pago','Pago na Entrega','Recebido','aprovado','pago','recebido']);
    if (PAGOS.has(String(o.paymentStatus||''))) {
      toast('⚠️ Este pedido já está pago — não precisa gerar novo link.', true);
      return;
    }
    // Pergunta QUANTO o link vai cobrar (permite pagamento parcial)
    const valorLink = await askMpLinkAmount(o);
    if (valorLink == null) return; // cancelou
    const originalText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '⏳ Gerando link...';
    try {
      const r = await POST('/public/mp/create-preference', { orderId: o._id, amount: valorLink });
      if (!r || !r.initPoint) throw new Error(r?.error || 'Resposta inválida');
      // Usa o número REAL do pedido (evita o código alfanumérico do _id).
      if (r.orderNumber) o.orderNumber = r.orderNumber;
      // Mostra sub-modal com o link gerado (r.amount = valor EXATO do link)
      showMpLinkModal(o, r.initPoint, r.amount, { parcial: r.parcial, restante: r.restante, totalPedido: r.totalPedido });
    } catch (e) {
      console.error('[MP link] erro:', e);
      const msg = (e.message||'').includes('nao configurado')
        ? '❌ Mercado Pago não configurado em Configurações > Integrações'
        : '❌ Erro ao gerar link: ' + (e.message||'');
      toast(msg, true);
      btn.disabled = false;
      btn.innerHTML = originalText;
    }
  });
}

// ── Sub-modal: CONFERÊNCIA do comprovante Pix antes de aprovar ─
// Marcia (19/jun/2026): ao aprovar um pagamento Pix, a colaboradora
// precisa parar e conferir o comprovante (Pix agendado? suspeito?).
// Mostra um alerta personalizado com o nome de quem lançou o pedido.
function _confirmAprovarPix(o, onConfirm) {
  const _esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const old = document.getElementById('po-pix-confirm');
  if (old) old.remove();

  // Quem lançou: prioriza o registrado no pedido; cai pro usuário logado.
  const lancou = String(o.createdByName || S.user?.name || S.user?.nome || '').trim();
  const primeiroNome = lancou ? lancou.split(/\s+/)[0] : '';
  const titulo = primeiroNome ? `${_esc(primeiroNome)}, um instante!` : 'Atenção, um instante!';

  const ov = document.createElement('div');
  ov.id = 'po-pix-confirm';
  ov.setAttribute('style',
    'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.72);'+
    'z-index:2147483647;display:flex;align-items:center;justify-content:center;'+
    'padding:20px;box-sizing:border-box;animation:po-fadein .2s ease-out;');
  ov.innerHTML = `
    <div style="background:#fff;border-radius:20px;max-width:440px;width:100%;overflow:hidden;box-shadow:0 25px 70px rgba(0,0,0,.4);animation:po-slideup .25s ease-out;">
      <div style="background:linear-gradient(135deg,#B45309,#92400E);padding:22px 24px;text-align:center;">
        <div style="font-size:34px;line-height:1;margin-bottom:6px;">🔎</div>
        <div style="font-family:'Playfair Display',serif;font-size:21px;color:#fff;font-weight:700;">${titulo}</div>
        <div style="font-size:12px;color:rgba(255,255,255,.85);margin-top:4px;">Conferência do comprovante Pix</div>
      </div>
      <div style="padding:22px 24px;background:linear-gradient(135deg,#FFFBEB,#fff);">
        <p style="font-size:14px;color:#374151;font-weight:700;margin:0 0 12px;text-align:center;">Antes de aprovar este Pix, confirme:</p>
        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px;">
          <div style="display:flex;gap:8px;align-items:flex-start;background:#fff;border:1px solid #FDE68A;border-radius:10px;padding:10px 12px;font-size:13px;color:#78350F;line-height:1.4;"><span>📄</span><span>Você <strong>conferiu o comprovante</strong>?</span></div>
          <div style="display:flex;gap:8px;align-items:flex-start;background:#fff;border:1px solid #FDE68A;border-radius:10px;padding:10px 12px;font-size:13px;color:#78350F;line-height:1.4;"><span>⏰</span><span>O Pix <strong>não está agendado</strong> pra outra data?</span></div>
          <div style="display:flex;gap:8px;align-items:flex-start;background:#fff;border:1px solid #FDE68A;border-radius:10px;padding:10px 12px;font-size:13px;color:#78350F;line-height:1.4;"><span>🚩</span><span>Tem <strong>algo suspeito</strong> no comprovante?</span></div>
        </div>
        <div style="background:#FEF3C7;border:1px dashed #F59E0B;border-radius:10px;padding:11px 12px;font-size:12.5px;color:#78350F;text-align:center;font-weight:600;margin-bottom:16px;line-height:1.5;">
          Se está tudo certo, clique abaixo e aprove o pagamento.<br/><strong>Sua atenção neste momento é importante.</strong> 💛
        </div>
        <button id="pix-confirm-ok" style="width:100%;background:linear-gradient(135deg,#059669,#047857);color:#fff;border:none;padding:14px;border-radius:10px;font-size:15px;font-weight:800;cursor:pointer;box-shadow:0 4px 12px rgba(5,150,105,.3);margin-bottom:8px;">✅ Conferi tudo — Aprovar pagamento</button>
        <button id="pix-confirm-cancel" style="width:100%;background:#fff;color:#6B7280;border:1px solid #E5E7EB;padding:11px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">Cancelar — vou conferir de novo</button>
      </div>
    </div>`;
  document.body.appendChild(ov);

  const close = () => ov.remove();
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
  ov.querySelector('#pix-confirm-cancel')?.addEventListener('click', close);
  ov.querySelector('#pix-confirm-ok')?.addEventListener('click', () => { close(); onConfirm(); });
}

// ── Sub-modal: QUANTO o link vai cobrar ───────────────────────
// Marcia (set/2026): às vezes o cliente quer pagar só uma parte agora
// (sinal). Aqui ela escolhe o valor do link; o que sobrar vira saldo
// devedor e aparece como "FALTA R$ X" no Dashboard depois de pago.
// Resolve com o valor escolhido, ou null se cancelar.
export function askMpLinkAmount(order) {
  return new Promise((resolve) => {
    const total = Math.round((Number(order?.total) || 0) * 100) / 100;
    const fmt = (n) => 'R$ ' + Number(n || 0).toFixed(2).replace('.', ',');
    const orderNum = order?.orderNumber || (String(order?._id || '').slice(-5).toUpperCase());
    const old = document.getElementById('po-mp-amount');
    if (old) old.remove();

    const ov = document.createElement('div');
    ov.id = 'po-mp-amount';
    ov.setAttribute('style',
      'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.7);'+
      'z-index:2147483646;display:flex;align-items:center;justify-content:center;'+
      'padding:20px;box-sizing:border-box;');
    ov.innerHTML = `
      <div style="background:#fff;border-radius:18px;max-width:400px;width:100%;overflow:hidden;box-shadow:0 25px 70px rgba(0,0,0,.4);">
        <div style="background:linear-gradient(135deg,#009EE3,#0077B5);padding:18px 22px;text-align:center;">
          <div style="font-size:11px;color:rgba(255,255,255,.85);letter-spacing:1px;text-transform:uppercase;">Link de pagamento</div>
          <div style="font-family:'Playfair Display',serif;font-size:19px;color:#fff;font-weight:600;margin-top:2px;">Pedido #${orderNum}</div>
          <div style="font-size:12px;color:rgba(255,255,255,.9);margin-top:4px;">Total do pedido: <strong>${fmt(total)}</strong></div>
        </div>
        <div style="padding:18px 22px;background:#F8FAFC;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
            <button type="button" id="mpa-full" style="background:#fff;border:1.5px solid #009EE3;color:#0077B5;padding:10px 8px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;">Valor total<br/><span style="font-size:13px;">${fmt(total)}</span></button>
            <button type="button" id="mpa-half" style="background:#fff;border:1.5px solid #CBD5E1;color:#475569;padding:10px 8px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;">Metade (50%)<br/><span style="font-size:13px;">${fmt(total/2)}</span></button>
          </div>
          <label style="font-size:11px;font-weight:700;color:#334155;display:block;margin-bottom:4px;">Valor que o link vai cobrar</label>
          <div style="display:flex;align-items:center;gap:6px;background:#fff;border:1.5px solid #BFDBFE;border-radius:10px;padding:0 12px;">
            <span style="font-size:13px;color:#64748B;font-weight:700;">R$</span>
            <input type="number" id="mpa-input" step="0.01" min="0.01" value="${total.toFixed(2)}"
              style="border:none;outline:none;padding:11px 0;font-size:17px;font-weight:800;width:100%;color:#0F172A;background:transparent;"/>
          </div>
          <div id="mpa-info" style="margin-top:10px;border-radius:8px;padding:9px 11px;font-size:12px;font-weight:700;line-height:1.45;"></div>
          <div style="display:grid;grid-template-columns:1fr 1.4fr;gap:8px;margin-top:14px;">
            <button type="button" id="mpa-cancel" style="background:#fff;color:#64748B;border:1px solid #E2E8F0;padding:11px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">Cancelar</button>
            <button type="button" id="mpa-ok" style="background:linear-gradient(135deg,#009EE3,#0077B5);color:#fff;border:none;padding:11px;border-radius:10px;font-size:13px;font-weight:800;cursor:pointer;">🔗 Gerar link</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(ov);

    const inp  = ov.querySelector('#mpa-input');
    const info = ov.querySelector('#mpa-info');
    const btnOk = ov.querySelector('#mpa-ok');
    const valorAtual = () => Math.round((parseFloat(inp.value) || 0) * 100) / 100;
    const refresh = () => {
      const v = valorAtual();
      const falta = Math.round((total - v) * 100) / 100;
      let ok = true;
      if (v <= 0) {
        ok = false;
        info.style.background = '#FEE2E2'; info.style.color = '#7F1D1D';
        info.textContent = '⚠️ Informe um valor maior que zero.';
      } else if (falta > 0.005) {
        info.style.background = '#FEF3C7'; info.style.color = '#78350F';
        info.textContent = `🔸 Pagamento PARCIAL — vai faltar ${fmt(falta)}. Depois de pago, o Dashboard mostra "FALTA ${fmt(falta)}".`;
      } else if (falta < -0.005) {
        info.style.background = '#FEF3C7'; info.style.color = '#78350F';
        info.textContent = `⚠️ Valor acima do total do pedido (${fmt(total)}). O link vai cobrar ${fmt(v)}.`;
      } else {
        info.style.background = '#DCFCE7'; info.style.color = '#14532D';
        info.textContent = '✅ Link cobrando o valor total do pedido.';
      }
      btnOk.disabled = !ok;
      btnOk.style.opacity = ok ? '1' : '.5';
      btnOk.style.cursor = ok ? 'pointer' : 'not-allowed';
    };
    const fechar = (valor) => { ov.remove(); resolve(valor); };

    inp.addEventListener('input', refresh);
    ov.querySelector('#mpa-full')?.addEventListener('click', () => { inp.value = total.toFixed(2); refresh(); });
    ov.querySelector('#mpa-half')?.addEventListener('click', () => { inp.value = (total/2).toFixed(2); refresh(); });
    ov.querySelector('#mpa-cancel')?.addEventListener('click', () => fechar(null));
    ov.addEventListener('click', e => { if (e.target === ov) fechar(null); });
    btnOk.addEventListener('click', () => { if (valorAtual() > 0) fechar(valorAtual()); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && valorAtual() > 0) fechar(valorAtual()); });

    refresh();
    setTimeout(() => { try { inp.focus(); inp.select(); } catch(_){} }, 50);
  });
}

// ── Sub-modal: link de pagamento MP gerado ────────────────────
export function showMpLinkModal(order, link, amount, info = {}) {
  const old = document.getElementById('po-mp-overlay');
  if (old) old.remove();
  const fone = String(order.clientPhone || '').replace(/\D/g, '');
  const foneFull = fone ? (fone.startsWith('55') ? fone : '55' + fone) : '';
  // Valor EXATO que o link cobra (vem do backend, r.amount). Fallback pro
  // total do pedido. Garante que a janela mostra o MESMO valor do link.
  const valorLink = (amount != null && !isNaN(Number(amount))) ? Number(amount) : (Number(order.total)||0);
  const totalFmt = 'R$ ' + valorLink.toFixed(2).replace('.', ',');
  const nomeCliente = order.clientName || 'cliente';
  const orderNum = order.orderNumber || (String(order._id||'').slice(-5).toUpperCase());
  // Link parcial: o backend devolve `parcial`/`restante`. Fallback: compara
  // o valor do link com o total do pedido.
  const totalPedidoLink = Number(info.totalPedido ?? order.total ?? 0) || 0;
  const restanteLink = info.restante != null
    ? Number(info.restante) || 0
    : Math.round(Math.max(0, totalPedidoLink - valorLink) * 100) / 100;
  const ehParcial = info.parcial != null ? !!info.parcial : restanteLink > 0.005;
  const restanteFmt = 'R$ ' + restanteLink.toFixed(2).replace('.', ',');
  const msgWpp = ehParcial
    ? `Olá, ${nomeCliente}! 🌹\n\nSeguem os dados pra você pagar uma parte do pedido *#${orderNum}* na Floricultura Laços Eternos:\n\n💎 Valor deste link: *${totalFmt}*\n🧾 Total do pedido: R$ ${totalPedidoLink.toFixed(2).replace('.', ',')}\n🔸 Restante a pagar depois: *${restanteFmt}*\n💳 Aceita Pix e Cartão (até 3x sem juros)\n\n🔗 Link de pagamento:\n${link}\n\nQualquer dúvida estou à disposição! 💐`
    : `Olá, ${nomeCliente}! 🌹\n\nSeguem os dados pra você concluir o pagamento do pedido *#${orderNum}* na Floricultura Laços Eternos:\n\n💎 Valor: *${totalFmt}*\n💳 Aceita Pix e Cartão (até 3x sem juros)\n\n🔗 Link de pagamento:\n${link}\n\nApós o pagamento, seu pedido vai automaticamente pra produção. Qualquer dúvida estou à disposição! 💐`;
  const wppLink = foneFull
    ? `https://wa.me/${foneFull}?text=${encodeURIComponent(msgWpp)}`
    : `https://wa.me/?text=${encodeURIComponent(msgWpp)}`;
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(link)}`;

  const ov = document.createElement('div');
  ov.id = 'po-mp-overlay';
  ov.setAttribute('style',
    'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.7);'+
    'z-index:2147483647;display:flex;align-items:center;justify-content:center;'+
    'padding:20px;box-sizing:border-box;'
  );
  ov.innerHTML = `
    <div style="background:#fff;border-radius:20px;max-width:480px;width:100%;overflow:hidden;box-shadow:0 25px 70px rgba(0,0,0,.4);">
      <div style="background:linear-gradient(135deg,#009EE3,#0077B5);padding:20px 24px;text-align:center;">
        <div style="font-size:11px;color:rgba(255,255,255,.85);letter-spacing:1px;text-transform:uppercase;margin-bottom:4px;">Mercado Pago · Link Gerado</div>
        <div style="font-family:'Playfair Display',serif;font-size:20px;color:#fff;font-weight:600;">🔗 Pedido #${orderNum}</div>
        <div style="font-size:18px;color:#fff;font-weight:800;margin-top:4px;">${totalFmt}</div>
        ${ehParcial ? `<div style="margin-top:8px;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.45);border-radius:8px;padding:6px 10px;font-size:11.5px;color:#fff;font-weight:700;line-height:1.4;">
          🔸 PAGAMENTO PARCIAL · total do pedido R$ ${totalPedidoLink.toFixed(2).replace('.', ',')}<br/>Vai faltar <strong>${restanteFmt}</strong> — aparece como "FALTA" no Dashboard
        </div>` : ''}
      </div>
      <div style="padding:20px 24px;background:#F8FAFC;">
        <!-- STATUS BADGE -->
        <div id="mp-status-badge" style="background:#FEF3C7;border:1.5px dashed #F59E0B;border-radius:10px;padding:10px 14px;margin-bottom:14px;text-align:center;font-size:12px;color:#78350F;font-weight:700;display:flex;align-items:center;justify-content:center;gap:8px;">
          <span class="mp-spinner" style="display:inline-block;width:14px;height:14px;border:2px solid #F59E0B;border-top-color:transparent;border-radius:50%;animation:mp-spin 1s linear infinite;"></span>
          <span id="mp-status-text">⏳ Aguardando pagamento do cliente…</span>
        </div>
        <style>@keyframes mp-spin { to { transform: rotate(360deg); } }</style>
        <!-- QR Code -->
        <div style="background:#fff;border:1px solid #E5E7EB;border-radius:12px;padding:14px;text-align:center;margin-bottom:14px;">
          <div style="font-size:11px;color:#6B7280;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;font-weight:700;">📲 QR Code (cliente escaneia)</div>
          <img src="${qrUrl}" alt="QR Code" style="width:200px;height:200px;border-radius:8px;"/>
        </div>
        <!-- Link em texto -->
        <div style="background:#fff;border:1px solid #E5E7EB;border-radius:10px;padding:10px 12px;margin-bottom:12px;">
          <div style="font-size:10px;color:#6B7280;font-weight:700;letter-spacing:.5px;text-transform:uppercase;margin-bottom:4px;">Link</div>
          <div style="font-size:11px;color:#374151;word-break:break-all;font-family:Monaco,monospace;line-height:1.4;">${link}</div>
        </div>
        <!-- Botões de ação -->
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
          <button id="mp-copy" style="background:#1E40AF;color:#fff;border:none;padding:12px 10px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">📋 Copiar Link</button>
          <button id="mp-wpp" style="background:#25D366;color:#fff;border:none;padding:12px 10px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">💬 Enviar WhatsApp</button>
        </div>
        <button id="mp-check-now" style="width:100%;background:#fff;border:1.5px solid #009EE3;color:#009EE3;padding:10px 14px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;margin-bottom:8px;">🔄 Verificar pagamento agora</button>
        <div style="background:#DCFCE7;border:1px solid #86EFAC;border-radius:8px;padding:10px 12px;font-size:11px;color:#14532D;text-align:center;line-height:1.5;">
          ✅ O sistema verifica automaticamente a cada 5 segundos.<br/>Quando aprovar, o pedido vai pra Produção sozinho.
        </div>
      </div>
      <div style="padding:14px 24px 18px;background:#fff;text-align:center;border-top:1px solid #F3F4F6;">
        <button id="mp-close" style="background:transparent;color:#6B7280;border:1px solid #E5E7EB;padding:8px 24px;border-radius:8px;font-size:12px;cursor:pointer;">Fechar (continua verificando em background)</button>
      </div>
    </div>
  `;
  document.body.appendChild(ov);

  // ── POLLING: checa status do MP a cada 5s ────────────────────
  let pollAttempts = 0;
  let pollTimer = null;
  let checking = false;
  const updateStatus = (txt, bg, border, color, icon) => {
    const badge = document.getElementById('mp-status-badge');
    const txtEl = document.getElementById('mp-status-text');
    if (!badge || !txtEl) return;
    badge.style.background = bg;
    badge.style.borderColor = border;
    badge.style.color = color;
    const spinner = badge.querySelector('.mp-spinner');
    if (spinner) spinner.style.display = icon === 'spinner' ? 'inline-block' : 'none';
    txtEl.textContent = txt;
  };

  const stopPoll = () => {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  };

  const checkPayment = async (manual = false) => {
    if (checking) return;
    checking = true;
    pollAttempts++;
    try {
      const { GET } = await import('../services/api.js');
      const r = await GET('/public/mp/payment-status?orderId=' + encodeURIComponent(order._id));
      if (r?.approved || r?.paymentStatus === 'Aprovado') {
        // 🎉 APROVADO
        updateStatus('✅ Pagamento aprovado!', '#DCFCE7', '#15803D', '#14532D', 'check');
        stopPoll();
        // Atualiza estado local
        // Marcia (25/mai/2026): NAO muda status — atendente decide quando produzir
        const updated = { ...order, paymentStatus: 'Aprovado' };
        S.orders = S.orders.map(x => x._id === order._id ? updated : x);
        invalidateCache('orders');
        // Registra receita
        try {
          const m = await import('./financeiro.js');
          m.registrarReceitaVenda?.(updated);
        } catch (_) {}
        toast('🎉 Pagamento de ' + orderNum + ' aprovado pelo Mercado Pago!');
        // Anima e fecha em 3s
        setTimeout(() => {
          ov.style.transition = 'opacity .4s';
          ov.style.opacity = '0';
          setTimeout(() => ov.remove(), 400);
          // Atualiza painel admin
          try { import('../main.js').then(m => m.render?.()).catch(()=>{}); } catch (_) {}
        }, 3000);
      } else if (manual) {
        updateStatus('⏳ Ainda não recebemos o pagamento — verifique se o cliente concluiu', '#FEF3C7', '#F59E0B', '#78350F', 'spinner');
        // Volta pro modo "aguardando" depois de 3s
        setTimeout(() => {
          if (!checking && pollTimer) updateStatus('⏳ Aguardando pagamento do cliente…', '#FEF3C7', '#F59E0B', '#78350F', 'spinner');
        }, 3000);
      }
    } catch (e) {
      console.warn('[MP poll] erro:', e);
      if (manual) toast('❌ Erro ao verificar: ' + (e.message||''), true);
    } finally {
      checking = false;
    }
  };

  // Inicia polling a cada 5s (max 30 minutos = 360 tentativas)
  pollTimer = setInterval(() => {
    if (pollAttempts >= 360) { stopPoll(); return; }
    checkPayment(false);
  }, 5000);
  // Primeira verificação após 3s (dá tempo do cliente abrir o link)
  setTimeout(() => checkPayment(false), 3000);

  ov.addEventListener('click', e => {
    if (e.target === ov) {
      // Não para o polling — só esconde o modal
      ov.remove();
    }
  });
  ov.querySelector('#mp-close')?.addEventListener('click', () => {
    // Continua o polling em background pra atualizar quando pagar
    ov.remove();
    // Move o polling pra fora do modal (mantém ativo por mais 5min)
    let bgAttempts = 0;
    const bgPoll = setInterval(async () => {
      bgAttempts++;
      if (bgAttempts >= 60) { clearInterval(bgPoll); return; } // 5min
      try {
        const { GET } = await import('../services/api.js');
        const r = await GET('/public/mp/payment-status?orderId=' + encodeURIComponent(order._id));
        if (r?.approved) {
          clearInterval(bgPoll);
          // Marcia (25/mai/2026): NAO muda status — atendente decide quando produzir
        const updated = { ...order, paymentStatus: 'Aprovado' };
          S.orders = S.orders.map(x => x._id === order._id ? updated : x);
          invalidateCache('orders');
          try { const m = await import('./financeiro.js'); m.registrarReceitaVenda?.(updated); } catch (_) {}
          toast('🎉 Pedido ' + orderNum + ' aprovado pelo Mercado Pago!');
          try { import('../main.js').then(m => m.render?.()).catch(()=>{}); } catch (_) {}
        }
      } catch (_) {}
    }, 5000);
    stopPoll();
  });
  ov.querySelector('#mp-check-now')?.addEventListener('click', () => checkPayment(true));
  ov.querySelector('#mp-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast('📋 Link copiado!');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = link; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('📋 Link copiado!'); } catch (_) { toast('❌ Não foi possível copiar', true); }
      ta.remove();
    }
  });
  ov.querySelector('#mp-wpp')?.addEventListener('click', () => {
    window.open(wppLink, '_blank');
  });
}

// Logos das formas de pagamento (Marcia 29/out/2026); as demais seguem com emoji.
const _LOGO_PAG = { iFood: '/icones/pag-ifood.jpg', PayPal: '/icones/pag-paypal.webp', Bemol: '/icones/pag-bemol.png' };
const _icPag = (p) => _LOGO_PAG[p.v]
  ? '<img src="' + _LOGO_PAG[p.v] + '" alt="' + p.l + '" style="width:28px;height:28px;object-fit:cover;border-radius:7px;"/>'
  : '<span style="font-size:20px;line-height:1;">' + p.i + '</span>';

// 🌸 Preço da Flower Friday só vale pra ENTREGA HOJE (27/11) — Marcia 27/nov.
// Item com promo "Flower Friday": se a data de entrega não for 27/11, volta ao
// preço cheio; se voltar pra 27/11, a promoção volta. Sem data ainda = vale.
function _ffAjustarPrecos() {
  const dia = String(PDV.deliveryDate || '').slice(0, 10);
  const vale = Date.now() <= Date.parse('2026-11-27T21:30:00.000Z') && (!dia || dia === '2026-11-27');
  for (const it of (PDV.cart || [])) {
    const ehFF = /flower friday/i.test(String(it.promoLabel || '')) || it.ffPromo != null;
    if (!ehFF) continue;
    if (it.ffPromo == null) { it.ffPromo = Number(it.price) || 0; it.ffCheio = Number(it.originalPrice) || Number(it.price) || 0; it.ffLabel = it.promoLabel || 'Flower Friday'; }
    const alvo = vale ? it.ffPromo : it.ffCheio;
    if (Number(it.price) !== alvo) it.price = alvo;
    it.promoApplied = vale;
    it.originalPrice = vale ? it.ffCheio : null;
    it.promoLabel = vale ? it.ffLabel : '';
  }
}
// 🎁 Brinde Flower Friday como ITEM do carrinho (R$ 0), igual no site (Marcia 27/nov).
// Polaroids: anexa as fotos no próprio item (opcional). Balão: escolhe a frase.
const _FF_POL_ID = '69df26e582d0848143e53cb4', _FF_BAL_ID = '69df272d82d0848143e53dbd';
function _ffSyncBrinde() {
  const dia = String(PDV.deliveryDate || '').slice(0, 10);
  const hoje = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
  const vale = Date.now() <= Date.parse('2026-11-27T21:30:00.000Z') && (!dia || dia === hoje);
  const base = (PDV.cart || []).filter(i => !i.brindeFF);
  const sub = base.reduce((s2, i) => s2 + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
  const nivel = !vale || !base.length ? 0 : sub >= 249.9 ? 3 : sub >= 179.9 ? 2 : sub >= 129.9 ? 1 : 0;
  const temBalao = base.some(i => /bal[aã]o/i.test(String(i.name || '')));
  if (!base.length) PDV._ffTroca = false; // venda nova volta pro padrão (balão)
  const troca = !!PDV._ffTroca && nivel >= 2;
  const nF = nivel === 1 ? 2 : nivel === 2 ? (troca ? 4 : 0) : nivel === 3 ? (troca ? 6 : 2) : 0;
  const comBalao = nivel >= 2 && !troca;
  let cart = PDV.cart || [];
  let pol = cart.find(i => i.brindeFF === 'polaroid');
  if (nF) {
    if (!pol) { pol = { id: _FF_POL_ID + ':ffbrinde', productId: _FF_POL_ID, price: 0, qty: 1, brindeFF: 'polaroid', userPhotos: [] }; cart = [...cart, pol]; }
    pol.name = '🎁 Brinde Flower Friday — ' + nF + ' Polaroids'; pol.qty = 1; pol.price = 0;
    if ((pol.userPhotos || []).length > nF) pol.userPhotos = pol.userPhotos.slice(0, nF);
  } else if (pol) cart = cart.filter(i => i !== pol);
  let bal = cart.find(i => i.brindeFF === 'balao');
  if (comBalao) {
    if (!bal) { bal = { id: _FF_BAL_ID + ':ffbrinde', productId: _FF_BAL_ID, price: 0, qty: 1, brindeFF: 'balao', ffFrase: 'Eu te amo' }; cart = [...cart, bal]; }
    bal.name = '🎁 Brinde Flower Friday — Balão "' + (bal.ffFrase || 'Eu te amo') + '"'; bal.qty = 1; bal.price = 0;
  } else if (bal) cart = cart.filter(i => i !== bal);
  PDV.cart = cart;
}
function _ffBalaoBlock(it) {
  if (it.brindeFF !== 'balao') return '';
  const op = (fr) => `<button type="button" onclick="pdvFFFrase('${fr}')" style="flex:1;border:2px solid ${it.ffFrase === fr ? '#E0457E' : '#FBCFE8'};background:${it.ffFrase === fr ? '#E0457E' : '#fff'};color:${it.ffFrase === fr ? '#fff' : '#9D174D'};border-radius:8px;padding:6px;font-weight:800;font-size:12px;cursor:pointer;">“${fr}”</button>`;
  return `<div style="background:#FDF2F8;border:1px dashed #F472A6;border-radius:8px;padding:8px 10px;margin:0 4px 8px;">
    <div style="font-size:11px;font-weight:800;color:#9D174D;margin-bottom:6px;">🎈 Frase do balão do brinde</div>
    <div style="display:flex;gap:6px;">${op('Eu te amo')}${op('Com carinho')}</div></div>`;
}
window.pdvFFFrase = (fr) => {
  const b = (PDV.cart || []).find(i => i.brindeFF === 'balao'); if (!b) return;
  b.ffFrase = fr; b.name = '🎁 Brinde Flower Friday — Balão "' + fr + '"';
  import('../main.js').then(m => m.render()).catch(() => {});
};
window.pdvFFTroca = (on) => { PDV._ffTroca = !!on; import('../main.js').then(m => m.render()).catch(() => {}); };
// ── Fichas: textos do cabeçalho + painel "Resumo do pedido" (Marcia 02/dez) ──
const _FICHA_INFO = {
  1: { ic: '👤', t: 'Cliente', s: 'Quem está comprando? Busque pelo nome ou telefone, ou cadastre um cliente novo.' },
  2: { ic: '📅', t: 'Entrega', s: 'Quando e como o pedido chega: data, turno, tipo de entrega e endereço.' },
  3: { ic: '🛒', t: 'Produtos', s: 'Monte o carrinho: busque os produtos e ajuste quantidades e valores.' },
  4: { ic: '💐', t: 'Destinatário e cartão', s: 'Quem vai receber as flores e o que vai escrito no cartão.' },
  5: { ic: '💳', t: 'Pagamento', s: 'Confira o total, escolha a forma de pagamento e finalize o pedido.' },
};
function _pdvResumoFxHTML() {
  const cart = Array.isArray(PDV.cart) ? PDV.cart : [];
  const qtd = cart.reduce((s, i) => s + (Number(i.qty) || 0), 0);
  const sub = cart.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
  const fee = PDV.type === 'Delivery' ? (Number(PDV.deliveryFee) || 0) : 0;
  const antes = sub - (Number(PDV.discount) || 0) + (Number(PDV.surcharge) || 0) + fee;
  let cred = 0; try { cred = Number(creditoEfetivoPDV(antes)) || 0; } catch (_) {}
  const total = Math.max(0, antes - cred);
  const f = Math.min(5, Math.max(1, Number(PDV._ficha) || 1));
  const dataBR = PDV.deliveryDate ? String(PDV.deliveryDate).split('-').reverse().join('/') : '';
  const turno = PDV.deliveryPeriod === 'Horário específico' && PDV.deliveryTimeFrom ? `${PDV.deliveryTimeFrom}${PDV.deliveryTimeTo ? '–' + PDV.deliveryTimeTo : ''}` : (PDV.deliveryPeriod || '');
  const tipoTx = PDV.type === 'Delivery' ? ('Delivery' + (PDV.neighborhood ? ' · ' + PDV.neighborhood : '')) : (PDV.type || '');
  const nomes = cart.slice(0, 2).map(i => `${Number(i.qty) || 1}× ${i.name || ''}`).join(', ') + (cart.length > 2 ? '…' : '');
  const linhas = [
    [1, '👤', 'Cliente', PDV.clientName ? `${esc(PDV.clientName)}${PDV.clientPhone ? `<small>${esc(PDV.clientPhone)}</small>` : ''}` : ''],
    [2, '📅', 'Entrega', dataBR ? `${dataBR}${turno ? ' · ' + esc(turno) : ''}<small>${esc(tipoTx)}</small>` : ''],
    [3, '🛒', 'Produtos', qtd ? `${qtd} ${qtd === 1 ? 'item' : 'itens'}<small>${esc(nomes)}</small>` : ''],
    [4, '💐', 'Destinatário', PDV.recipient ? `${esc(PDV.recipient)}${PDV.cardBlank ? '<small>Cartão em branco</small>' : (PDV.cardMessage ? '<small>Com mensagem no cartão</small>' : '')}` : ''],
    [5, '💳', 'Pagamento', PDV.payment ? esc(PDV.payment) : ''],
  ];
  const vazio = { 1: 'Nenhum cliente ainda', 2: 'Data ainda não escolhida', 3: 'Carrinho vazio', 4: 'Ainda não preenchido', 5: 'A escolher' };
  const quem = String(PDV.clientName || PDV.recipient || 'Sem cliente').split(' ').slice(0, 2).join(' ');
  return `<div class="pdv-rs-full">
    <div class="pdv-rs-h"><b>Resumo do pedido</b><span>Passo ${f} de 5</span></div>
    ${linhas.map(([n, ic, lb, v]) => `<button type="button" class="pdv-rs-row${v ? ' ok' : ''}${n === f ? ' atual' : ''}" onclick="pdvFicha(${n})" title="Ir para a ficha ${lb}"><span class="pdv-rs-ic">${ic}</span><span class="pdv-rs-tx"><span class="pdv-rs-lb">${lb}</span><span class="pdv-rs-v${v ? '' : ' vazio'}">${v || vazio[n]}</span></span></button>`).join('')}
    <div class="pdv-rs-tot"><span>Total</span><b>${$c(total)}</b></div>
    <button type="button" class="pdv-rs-copiar" onclick="pdvCopiarResumo()" ${qtd ? '' : 'disabled'}>📋 Copiar resumo para o cliente</button>
    <div class="pdv-rs-acoes"><div class="pdv-rs-acoes-h">⚡ Ações rápidas</div>
      <button type="button" onclick="togglePdvQuickBalcao(true)">🏪 Venda balcão</button>
      <button type="button" onclick="togglePdvQuickUber(true)">🚗 Retirada Uber</button>
      ${podeOrcamento() ? '<button type="button" onclick="setPage(\'orcamento\')">💐 Orçamento de buquê</button>' : '<button type="button" disabled title="Em breve">💐 Orçamento <small>em breve</small></button>'}
    </div>
  </div>
  <div class="pdv-rs-mini">
    <div class="pdv-rs-mini-tx"><b>👤 ${esc(quem)}</b>${dataBR ? '📅 ' + dataBR + ' · ' : ''}🛒 ${qtd} ${qtd === 1 ? 'item' : 'itens'}</div>
    <div class="pdv-rs-mini-tot"><small>Total</small><b>${$c(total)}</b></div>
  </div>`;
}
// 📋 Resumo do pedido pra mandar ao cliente no WhatsApp (Marcia 02/dez).
window.pdvCopiarResumo = async () => {
  const cart = Array.isArray(PDV.cart) ? PDV.cart : [];
  if (!cart.length) return toast('Carrinho vazio', true);
  const sub = cart.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
  const fee = PDV.type === 'Delivery' ? (Number(PDV.deliveryFee) || 0) : 0;
  const desc = Number(PDV.discount) || 0, acr = Number(PDV.surcharge) || 0;
  const total = Math.max(0, sub - desc + acr + fee);
  const brl = (n) => 'R$ ' + (Number(n) || 0).toFixed(2).replace('.', ',');
  // Modelo /pedido da Marcia (02/dez).
  const rs = (n) => 'R$' + (Number(n) || 0).toFixed(2).replace('.', ',');
  const linhas = [
    'Aqui estão os detalhes do seu pedido:', '',
    ...cart.map(i => `${Number(i.qty) || 1}x ${i.name || ''} (${rs((Number(i.price) || 0) * (Number(i.qty) || 1))})`),
    ...(fee ? [`Taxa de entrega (${rs(fee)})`] : []),
    ...(desc ? [`Desconto (-${rs(desc)})`] : []),
    ...(acr ? [`Acréscimo (${rs(acr)})`] : []),
    '', `Valor Total: ${rs(total)}`, '',
    'Tudo certo? 😊🌹', 'Aguardo sua confirmação para finalizarmos!', '',
    'Formas de pagamento:', 'Pix | Cartão de Credito via Link | Crediário Bemol',
  ];
  const txt = linhas.join('\n');
  try { await navigator.clipboard.writeText(txt); toast('📋 Resumo copiado — é só colar no WhatsApp do cliente.'); }
  catch (_) { const t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); toast('📋 Resumo copiado.'); } catch (e) { toast('Não consegui copiar', true); } t.remove(); }
};
// 🖼️ Grade de produtos com foto + filtro por categoria (Marcia 02/dez).
function _pdvGradeProdutosHTML() {
  // Balcão e Uber continuam com a busca simples de antes (Marcia 02/dez).
  if (PDV._quickBalcao || PDV._quickUber) return '';
  // No "Lançar em formulário" fica a busca simples de antes, sem grade.
  try { if (localStorage.getItem('fv_pdv_fichas') === '0') return ''; } catch (_) {}
  // Mesmo critério da busca antiga: tudo que não está arquivado — inclusive o que
  // está fora do site (Marcia 03/dez: produtos sumiam da grade).
  const ativos = (S.products || []).filter(p => p && p.archived !== true && !/^arquiv/i.test(String(p.status || '')));
  const cont = {};
  for (const p of ativos) for (const c of (Array.isArray(p.categories) ? p.categories : [])) if (c && !/flower friday|adicionais/i.test(c)) cont[c] = (cont[c] || 0) + 1;
  // Categoria que tem quase tudo (ex.: Aniversário, Amor & Romance) mostra sempre
  // os mesmos produtos — fica de fora (Marcia 02/dez). Mín. 3 produtos.
  const lim = Math.max(8, ativos.length * 0.35);
  const cats = Object.entries(cont).filter(([, n]) => n >= 3 && n <= lim).sort((a, b) => b[1] - a[1]).slice(0, 12).map(x => x[0]);
  // Mais vendidos (pedidos carregados) primeiro, dentro de cada categoria.
  const vendas = {};
  for (const o of (S.orders || [])) for (const it of (o.items || [])) { const pid = String(it.product || it.productId || it.id || '').split(':')[0]; if (pid) vendas[pid] = (vendas[pid] || 0) + (Number(it.qty) || 1); }
  const cat = PDV._gradeCat || '';
  const todos = cat === '__todos';
  // O campo "Buscar produto" filtra a GRADE enquanto digita (Marcia 03/dez).
  const q = String(PDV._gradeBusca || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  let lista = ativos.filter(p => (!cat || todos || (p.categories || []).includes(cat)) && (!q || String(p.name || p.nome || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q)));
  // "Todos" em ordem alfabética; o resto pelos mais vendidos.
  lista = lista.sort((a, b) => (todos ? 0 : (vendas[String(b._id)] || 0) - (vendas[String(a._id)] || 0)) || String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'));
  const mostrar = Number(PDV._gradeQtd) || 3;
  window._pdvGradeLista = lista; // Enter na busca adiciona o 1º da grade
  const preco = (p) => { const pr = Number(p.salePrice ?? p.preco ?? p.price ?? 0); const pm = Number(p.promoPrice || 0); const promo = window._fvIsOnPromo ? window._fvIsOnPromo(p) : false; return promo && pm > 0 ? `<s>${$c(pr)}</s> ${$c(pm)}` : $c(pr); };
  return `<div class="pdv-grade">
    <div class="pdv-grade-cats">
      <button type="button" class="${!cat ? 'on' : ''}" onclick="pdvGradeCat('')">⭐ Mais vendidos</button>
      <button type="button" class="${todos ? 'on' : ''}" onclick="pdvGradeCat('__todos')">📦 Todos</button>
      ${cats.map(c => `<button type="button" class="${cat === c ? 'on' : ''}" onclick="pdvGradeCat(${JSON.stringify(c).replace(/"/g, '&quot;')})">${esc(c)}</button>`).join('')}
    </div>
    <div class="pdv-grade-lista">${lista.slice(0, mostrar).map(p => `<button type="button" class="pdv-grade-item" onclick="window._fvPdvAddProd && window._fvPdvAddProd('${p._id}')" title="Adicionar ao carrinho">
        <img src="${productImgUrl(p)}" alt="" loading="lazy"/>
        <span class="nm">${esc(p.name || p.nome || '')}</span>
        <span class="pr">${preco(p)}</span><span class="add">+ adicionar</span></button>`).join('') || '<div style="grid-column:1/-1;color:var(--muted);font-size:12px;padding:10px;">Nenhum produto nesse filtro.</div>'}</div>
    ${lista.length > mostrar ? `<button type="button" class="btn btn-ghost btn-sm" style="margin-top:8px;width:100%;justify-content:center;" onclick="pdvGradeMais()">Ver mais (${lista.length - mostrar})</button>` : ''}
  </div>`;
}
const _gradeRender = () => import('../main.js').then(m => m.render && m.render()).catch(() => {});
window.pdvGradeCat = (c) => { PDV._gradeCat = c; PDV._gradeQtd = 3; _gradeRender(); };
// Atualiza só a grade (sem re-renderizar a tela — não perde o foco da busca).
window.pdvGradeAtualizar = () => { try { const el = document.querySelector('.pdv-grade'); if (el) el.outerHTML = _pdvGradeProdutosHTML(); } catch (_) {} };
let _gradeT = 0;
window.pdvGradeBusca = (v) => { PDV._gradeBusca = v; PDV._gradeQtd = 10; clearTimeout(_gradeT); _gradeT = setTimeout(() => { _gradeRender().then(() => { const el = document.querySelector('.pdv-grade-busca'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); }, 350); };
window.pdvGradeMais = () => { PDV._gradeQtd = (Number(PDV._gradeQtd) || 3) + 3; window.pdvGradeAtualizar(); };

function _pdvResumoFxAtualiza() { try { const el = document.querySelector('[data-fx-resumo]'); if (el) el.innerHTML = _pdvResumoFxHTML(); } catch (_) {} }
// Atualiza o resumo enquanto preenche (os campos já gravam no PDV pelos eventos do main.js).
let _fxResumoT = 0;
const _fxResumoAgendar = (e) => { try { if (!e?.target?.closest?.('.pdv-fx-main')) return; } catch (_) { return; } clearTimeout(_fxResumoT); _fxResumoT = setTimeout(_pdvResumoFxAtualiza, 200); };
try { document.addEventListener('change', _fxResumoAgendar, true); document.addEventListener('input', _fxResumoAgendar, true); } catch (_) {}

export function renderPDV(){
  if(!can('pdv')) return `<div class="empty card"><div class="empty-icon">&#x1F6AB;</div><p>Sem permiss\u00e3o</p></div>`;
  try { _ffAjustarPrecos(); _ffSyncBrinde(); } catch (_) {}
  // ── Regras de unidade (multi-unit) ───────────────────────────
  const opcoes = opcoesPermitidas(S.user);
  const admin = isAdmin(S.user);
  const tiposPermitidos = opcoes.tipos || [];
  // Mapeia slug → rótulo interno do PDV (PDV.type usa strings em PT-BR)
  const tipoSlugToKey = { balcao: 'Balc\u00E3o', retirada: 'Retirada', delivery: 'Delivery' };
  const tipoKeyLabel  = { 'Balc\u00E3o': '\uD83C\uDFEA Balc\u00E3o', 'Retirada': '\uD83D\uDCE6 Retirada na Loja', 'Delivery': '\uD83D\uDE9A Delivery' };
  // Garante que PDV.type seja um tipo permitido
  if(tiposPermitidos.length > 0){
    const allowedKeys = tiposPermitidos.map(t => tipoSlugToKey[t]);
    if(!allowedKeys.includes(PDV.type)) PDV.type = allowedKeys[0];
  }
  // Destinos permitidos por tipo (para Retirada/Balcão)
  // Marcia 17/dez: no PDV a retirada PODE ser no CD; o bloqueio vale só no site.
  const destinosRetirada = (opcoes.combinacoes || []).filter(c => c.tipo === 'retirada').map(c => c.destino);
  const destinosBalcao   = (opcoes.combinacoes || []).filter(c => c.tipo === 'balcao').map(c => c.destino);

  const sub=PDV.cart.reduce((s,i)=>s+i.price*i.qty,0);
  const deliveryFee=PDV.type==='Delivery'?(PDV.deliveryFee||0):0;
  const _totalAntesCred=sub-(PDV.discount||0)+(PDV.surcharge||0)+deliveryFee;
  const _credUso=creditoEfetivoPDV(_totalAntesCred);
  const total=Math.max(0,_totalAntesCred-_credUso);
  const _credLinha = _credUso>0?`<div style="display:flex;justify-content:space-between;font-size:12px;color:#15803D;font-weight:700;margin-bottom:3px;"><span>💰 Crédito do cliente:</span><span>- ${$c(_credUso)}</span></div>`:'';

  // HTML do card de busca de produto — usado abaixo do cliente
  const addProductHTML = `
  <div class="fg" style="margin-top:10px;margin-bottom:6px;">
    <label class="fl">\uD83D\uDCE6 Adicionar Produto ao Carrinho</label>
    <div style="position:relative;">
      <input
        class="fi"
        id="pdv-prod-search"
        placeholder="\uD83D\uDD0D Buscar produto por nome..."
        autocomplete="off"
        style="padding:12px 14px;font-size:14px;border:2px solid var(--rose-l);border-radius:10px;"
      />
      <div id="pdv-prod-suggestions" style="position:absolute;top:100%;left:0;right:0;background:#fff;border:1px solid var(--border);border-radius:10px;margin-top:4px;max-height:400px;overflow-y:auto;box-shadow:0 8px 24px rgba(0,0,0,.15);z-index:100;display:none;"></div>
    </div>
  </div>`;

  // HTML do Cliente (incluindo busca + cadastro rápido)
  const clienteCardHTML = `
  <div class="card" style="margin-bottom:14px;">
    <div class="card-title">\uD83D\uDC64 Cliente</div>

    ${(()=>{
      // Marcia (06/jun/2026): REVERTIDO \u2014 unidade de venda volta a ser
      // FIXA na unidade da colaboradora. Quem decide a atribuicao da
      // venda agora eh o CANAL DE VENDA, nao a unidade. Admin/Todas
      // ainda ve dropdown completo (precisa pra lancar venda multi-unit).
      // Allegro Mall: desativada \u2014 nao aparece nas opcoes.
      const isAdmin = S.user?.role==='Administrador' || S.user?.cargo==='admin';
      const userUnit = S.user?.unit;
      const specificUnits = ['Loja Novo Aleixo','CDLE']; // Allegro desativada 06/jun/2026
      const ICONS = { 'Loja Novo Aleixo':'\uD83C\uDF3A', 'CDLE':'\uD83D\uDCE6' };

      // CASO 1: admin / unit='Todas' / unit nao reconhecido \u2192 dropdown completo
      if (isAdmin || userUnit === 'Todas' || !specificUnits.includes(userUnit)) {
        if (!specificUnits.includes(PDV.saleUnit)) PDV.saleUnit = 'Loja Novo Aleixo';
        return `<div class="fg"><label class="fl">Unidade de Venda *</label>
          <select class="fi" id="pdv-sale-unit">
            ${specificUnits.map(u => `<option value="${u}" ${PDV.saleUnit===u?'selected':''}>${ICONS[u]} ${u}</option>`).join('')}
          </select>
        </div>`;
      }
      // CASO 2: colab comum \u2014 unidade FIXA na unidade dela
      if (PDV.saleUnit !== userUnit) PDV.saleUnit = userUnit;
      const icon = ICONS[userUnit] || '\uD83C\uDF3A';
      return `<div class="fg"><label class="fl">Unidade de Venda</label>
        <div style="display:inline-flex;align-items:center;gap:8px;background:var(--petal,#fce7f0);border:1px solid var(--rose-l,#f5c2d4);color:var(--rose,#b83260);border-radius:999px;padding:6px 12px;font-size:12px;font-weight:600;">
          <span>${icon}</span><span>${userUnit}</span>
          <span style="font-size:10px;opacity:.7;font-weight:500;">(fixada)</span>
        </div>
      </div>`;
    })()}

    <!-- VENDEDOR (quem fez a venda \u2014 pode ser diferente do logado) -->
    ${(() => {
      // Todos os colaboradores ativos podem ser vendedores
      // (Atendente faz tudo: vende, monta e expede)
      let colabs = [];
      try { colabs = JSON.parse(localStorage.getItem('fv_colabs')||'[]'); } catch(_){}
      colabs = colabs.filter(c => c.active !== false && c.cargo !== 'Entregador' && c.cargo !== 'entregador');
      // Default: o proprio user logado se nao definido
      const myId = String(S.user?._id || S.user?.colabId || '');
      const myEmail = String(S.user?.email||'').toLowerCase();
      if (!PDV.vendedorId && S.user) {
        PDV.vendedorId    = myId;
        PDV.vendedorNome  = S.user.name || S.user.nome || '';
        PDV.vendedorEmail = S.user.email || '';
      }
      // Lista: o user logado primeiro com (voc\u00EA), depois todos os outros colabs
      const eu = S.user ? [{ _id: myId, apiId: myId, name: (S.user.name || S.user.nome || '?') + ' (voc\u00EA)', email: S.user.email }] : [];
      const outros = colabs.filter(c => {
        const cid = String(c.apiId || c._id || '');
        const cem = String(c.email||'').toLowerCase();
        return cid !== myId && cem !== myEmail;
      });
      const todos = eu.concat(outros);
      const optsHtml = todos.map(c => {
        const cid = String(c.apiId || c._id || '');
        const cn = (c.name||'?').replace(/"/g,'');
        const ce = (c.email||'').replace(/"/g,'');
        const sel = String(PDV.vendedorId) === cid ? 'selected' : '';
        return `<option value="${cid}|${cn}|${ce}" ${sel}>${c.name||'?'}</option>`;
      }).join('');
      const meuNomeCurto = (S.user?.name || S.user?.nome || '').split(' ')[0] || 'Eu';
      const souEuSelecionada = String(PDV.vendedorId) === myId;
      return `<div class="fg"><label class="fl">\uD83D\uDC64 Vendedor (quem fez a venda) *</label>
        <div style="display:flex;gap:6px;align-items:stretch;">
          <select class="fi" id="pdv-vendedor" style="flex:1;">${optsHtml}</select>
          ${S.user ? `<button type="button" id="pdv-vendedor-eu" title="Selecionar voc\u00EA mesma como vendedora"
            style="white-space:nowrap;padding:0 14px;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer;border:1px solid ${souEuSelecionada?'#15803D':'#FECDD3'};background:${souEuSelecionada?'#DCFCE7':'#FFF'};color:${souEuSelecionada?'#15803D':'#9F1239'};">
            ${souEuSelecionada?'\u2705 ':''}\uD83D\uDC4B Sou eu (${meuNomeCurto})
          </button>` : ''}
        </div>
        <div style="font-size:10px;color:var(--muted);margin-top:3px;">${todos.length} colaborador${todos.length===1?'':'es'} dispon\u00EDveis \u00B7 Comiss\u00E3o de venda vai para o selecionado</div>
      </div>`;
    })()}

    ${(() => {
      // ── CANAL DE VENDA ─────────────────────────────────────
      // Marcia (06/jun/2026): regras novas
      //  - CDLE: WhatsApp, iFood, Giuliana
      //  - Loja Novo Aleixo: WhatsApp, Balcao
      //  - Admin/Todas: todos (pra lancar venda manual de qualquer canal)
      //  - Instagram REMOVIDO (nao usar mais)
      //  - COMECA EM BRANCO e e OBRIGATORIO (sem default automatico)
      //  - Atribuicao da venda em relatorio segue o canal:
      //      Balcao -> Loja Novo Aleixo
      //      WhatsApp/iFood/Giuliana -> CDLE
      const isAdmin = S.user?.role==='Administrador' || S.user?.cargo==='admin';
      const userUnit = S.user?.unit || '';
      const podeEcommerce = isAdmin || !!(S.user?.modulos && S.user.modulos.canalEcommerce);

      // Compat: legado vira novo nome ao carregar
      if (PDV.salesChannel === 'WhatsApp/Online') PDV.salesChannel = 'WhatsApp';
      if (PDV.salesChannel === 'E-commerce')      PDV.salesChannel = 'Site';
      if (PDV.salesChannel === 'Instagram')       PDV.salesChannel = '';  // canal removido

      const TODAS_OPCOES = [
        { v:'WhatsApp',  l:'WhatsApp',  icon:'/icones/whatsapp.png' },
        { v:'Balcão',    l:'Balcão',    icon:'/icones/balcao.png' },
        { v:'Giuliana',  l:'Giuliana',  icon:'/icones/giuliana.png' },
        { v:'iFood',     l:'iFood',     icon:'/icones/ifood.png' },
        { v:'Site',      l:'Site',      icon:'/icones/ecommerce.png' },
      ];

      // Filtra opcoes por unidade
      let opcoes;
      if (isAdmin || userUnit === 'Todas') {
        opcoes = TODAS_OPCOES.filter(op => op.v !== 'Site' || podeEcommerce);
      } else if (userUnit === 'Loja Novo Aleixo') {
        opcoes = TODAS_OPCOES.filter(op => ['WhatsApp','Balcão'].includes(op.v));
      } else if (userUnit === 'CDLE') {
        opcoes = TODAS_OPCOES.filter(op => ['WhatsApp','iFood','Giuliana'].includes(op.v));
      } else {
        // fallback (Loja Allegro Mall desativada, ou unit desconhecida)
        opcoes = TODAS_OPCOES.filter(op => op.v !== 'Site' || podeEcommerce);
      }

      // Se o canal selecionado nao for valido pra essa unidade, reseta
      const valoresValidos = new Set(opcoes.map(o => o.v));
      if (PDV.salesChannel && !valoresValidos.has(PDV.salesChannel)) {
        PDV.salesChannel = '';
      }

      const sel = PDV.salesChannel || '';
      const selOpt = opcoes.find(o => o.v === sel);

      return `<div class="fg"><label class="fl">Canal de Venda <span style="color:var(--red)">*</span></label>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <select class="fi" id="pdv-sales-channel" style="flex:1;min-width:180px;${sel ? '' : 'border-color:#EF4444;background:#FEF2F2;'}">
            <option value="">— Selecione o canal —</option>
            ${opcoes.map(op => `<option value="${op.v}" ${op.v===sel?'selected':''}>${op.l}</option>`).join('')}
          </select>
          ${selOpt ? `<img src="${selOpt.icon}" alt="${selOpt.l}" style="width:32px;height:32px;object-fit:contain;border:1px solid var(--border);border-radius:8px;padding:3px;background:#fff;" onerror="this.style.display='none';"/>` : ''}
        </div>
        ${!sel ? '<div style="font-size:10px;color:#DC2626;margin-top:3px;font-weight:600;">⚠️ Obrigatório selecionar o canal antes de finalizar a venda.</div>' : ''}
        ${['iFood','Giuliana'].includes(sel) ? `<div style="margin-top:8px;">
          <label class="fl">Localizador do pedido ${esc(sel)} <span style="color:var(--red)">*</span></label>
          <input class="fi" id="pdv-localizador" value="${esc(PDV.localizador||'')}" placeholder="Ex.: 4821 ou AB12C9" autocomplete="off" style="text-transform:uppercase;letter-spacing:1px;font-weight:700;"/>
          <div style="font-size:10px;color:var(--muted);margin-top:2px;">Nesse canal o WhatsApp do cliente não é obrigatório.</div></div>` : ''}
      </div>`;
    })()}

    <!-- BUSCA CLIENTE -->
    <div class="fg">
      <label class="fl">Cliente \u2014 6 \u00FAltimos d\u00EDgitos ou nome <span style="color:var(--red)">*</span></label>
      <div style="position:relative;">
        <input class="fi" id="pdv-phone-search"
          placeholder="Ex: 234567 ou 'Maria Silva'..."
          value="${PDV.clientSearch}"
          autocomplete="off"
          style="padding-right:36px;"/>
        ${PDV.clientSearch?`<button id="pdv-search-clear" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;color:var(--muted);font-size:16px;line-height:1;">\u2715</button>`:''}
      </div>
      <div id="pdv-search-results"></div>

      ${PDV.clientId?(()=>{
        const _cs = getClientWithStats(PDV.clientId) || S.clients.find(c=>c._id===PDV.clientId) || {};
        // Marcia (13/nov): conta TODOS os pedidos do cliente (o PDV só tem os
        // recentes carregados). Vem do servidor quando o cliente é escolhido.
        const _hist = PDV._hist?.[PDV.clientId] || null;
        const totalP = Math.max(parseInt(_cs.totalOrders) || 0, _hist?.n || 0);
        // Mesma régua do CRM (Marcia 03/dez): 3 Recorrente · 5 VIP · 10 (ou 5 c/ ticket > R$350) Diamante.
        const _tier = getClientTier(_cs.tierOverride ? _cs : { totalOrders: totalP, totalSpent: Math.max(Number(_cs.totalSpent) || 0, _hist?.gasto || 0) });
        const labelTier = _tier.icon + ' ' + _tier.label;
        const corTier  = _tier.color;
        // Endereco cadastrado do cliente (se houver). Marcia 02/jun/2026:
        // atendente escolhe usar o cadastrado OU digitar outro novo.
        const ad = _cs.address || _cs.endereco || {};
        const rua = ad.street || ad.rua || '';
        const num = ad.number || ad.numero || '';
        const bairro = ad.neighborhood || ad.bairro || '';
        const cidade = ad.city || ad.cidade || '';
        const cepCli = ad.cep || '';
        const complCli = ad.complement || ad.complemento || '';
        const enderecoLinha = rua ? `${rua}${num?', '+num:''}${bairro?' \u00b7 '+bairro:''}` : '';
        const enderecoIgualAtual = (PDV.street === rua && PDV.number === num && PDV.neighborhood === bairro);
        const temEnderecoCad = !!rua;
        return `
      <div style="background:var(--leaf-l);border-radius:8px;padding:10px 14px;margin-top:6px;display:flex;align-items:center;gap:10px;border:1px solid rgba(31,92,46,.2);">
        <div class="av" style="width:34px;height:34px;font-size:12px;background:var(--leaf)">${ini(_cs.name||PDV.clientName)}</div>
        <div style="flex:1;">
          <div style="font-weight:700;font-size:13px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span>${_cs.name||PDV.clientName} <span style="color:var(--muted);font-weight:600;">- ${totalP} pedido${totalP===1?'':'s'}</span></span>
            ${_cs.code?`<span style="font-size:11px;color:var(--rose);font-weight:800;background:#fff;padding:2px 8px;border-radius:10px;border:1px solid var(--rose-l);">Cód. ${_cs.code}</span>`:''}
            <span style="font-size:11px;color:#fff;font-weight:800;background:${corTier};padding:2px 9px;border-radius:10px;letter-spacing:.3px;">${labelTier}</span>
          </div>
          <div style="font-size:11px;color:var(--muted)">${_cs.phone||PDV.clientPhone}</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <button class="btn btn-ghost btn-xs" type="button" onclick="pdvEditarCliente()" title="Corrigir nome, WhatsApp ou CPF do cadastro">\u270F\uFE0F Editar</button>
          <button class="btn btn-ghost btn-xs" id="pdv-clear-cli">\u2715 Trocar</button>
        </div>
      </div>
      ${(() => {
        const _cr = creditoDe(PDV.clientId);
        const _saldo = Number(_cr?.saldo) || 0;
        if (!(_saldo > 0)) return '';
        const _usando = creditoEfetivoPDV(_totalAntesCred);
        return `<div style="background:#ECFDF5;border:1.5px solid #6EE7B7;border-radius:8px;padding:10px 12px;margin-top:6px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="font-size:12.5px;color:#065F46;"><b>💰 Crédito disponível: ${$c(_saldo)}</b>${_usando > 0 ? ` · usando <b>${$c(_usando)}</b> neste pedido` : ''}</div>
            ${_usando > 0
              ? `<button type="button" onclick="pdvUsarCredito(0)" style="background:#fff;color:#B91C1C;border:1px solid #FCA5A5;padding:5px 10px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">Não usar</button>`
              : `<button type="button" onclick="pdvUsarCredito(${Math.min(_saldo, _totalAntesCred) || _saldo})" style="background:#15803D;color:#fff;border:none;padding:6px 12px;border-radius:6px;font-size:11px;font-weight:800;cursor:pointer;">Usar crédito</button>`}
          </div>
          ${_usando > 0 ? `<div style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:11.5px;color:#065F46;">Valor a usar: <input class="fi" type="number" step="0.01" min="0" max="${_saldo}" value="${_usando}" onchange="pdvUsarCredito(this.value)" style="max-width:110px;padding:4px 8px;"/> <span style="color:var(--muted);">(entra como desconto)</span></div>` : ''}
        </div>`;
      })()}
      ${_hist && ((_hist.ends||[]).length || (_hist.dests||[]).length) ? (() => {
        const ends = _hist.ends || [], dests = _hist.dests || [];
        const dt = (x) => x?.createdAt ? new Date(x.createdAt).toLocaleDateString('pt-BR') : '';
        const btn = 'background:#fff;color:#7C3AED;border:1px solid #DDD6FE;padding:4px 9px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;';
        const linha = (txt, sub, attr) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;padding:4px 0;border-top:1px dashed #E9D5FF;">
            <span style="min-width:0;">${txt} <span style="color:var(--muted);font-size:10.5px;">${sub}</span></span>
            <button type="button" ${attr} style="${btn}">Usar</button></div>`;
        const endTxt = (e) => '📍 ' + esc([e.deliveryStreet + (e.deliveryNumber ? ', ' + e.deliveryNumber : ''), e.deliveryComplement, e.deliveryNeighborhood].filter(Boolean).join(' · '));
        return `<div style="background:#F5F3FF;border:1px solid #DDD6FE;border-radius:8px;padding:9px 12px;margin-top:6px;">
          <div style="font-size:10px;font-weight:800;color:#5B21B6;text-transform:uppercase;letter-spacing:1px;margin-bottom:2px;">📋 Aproveitar de pedidos anteriores</div>
          ${ends.length && PDV.type==='Delivery' ? `<div style="font-size:11px;font-weight:700;color:#5B21B6;margin-top:4px;">${ends.length} endereço${ends.length>1?'s':''} já usado${ends.length>1?'s':''}</div>` + ends.map((e,i) => linha(endTxt(e), '(#' + (e.orderNumber || e.numero || '') + ' · ' + dt(e) + ')', 'data-pdv-hist-end="' + i + '"')).join('') : ''}
          ${dests.length ? `<div style="font-size:11px;font-weight:700;color:#5B21B6;margin-top:6px;">${dests.length} destinatário${dests.length>1?'s':''}</div>` + dests.map((d,i) => linha('🎁 <b>' + esc(d.recipient) + '</b>' + (d.recipientPhone ? ' · ' + esc(d.recipientPhone) : ''), '(#' + (d.orderNumber || d.numero || '') + ' · ' + dt(d) + ')', 'data-pdv-hist-dest="' + i + '"')).join('') : ''}
        </div>`;
      })() : ''}
      ${temEnderecoCad && (PDV.type==='Delivery' || PDV.type==='Retirada') ? `
      <div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:8px;padding:10px 12px;margin-top:6px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div style="flex:1;min-width:200px;">
          <div style="font-size:10px;font-weight:800;color:#1E40AF;text-transform:uppercase;letter-spacing:1px;margin-bottom:2px;">\ud83d\udccd Endere\u00e7o cadastrado</div>
          <div style="font-size:12px;color:#1E293B;">${enderecoLinha}</div>
        </div>
        ${enderecoIgualAtual
          ? `<span style="background:#DCFCE7;color:#166534;font-size:11px;font-weight:700;padding:5px 10px;border-radius:6px;">\u2713 Em uso</span>
             <button id="pdv-usar-outro-end" type="button" style="background:#fff;color:#1E40AF;border:1px solid #BFDBFE;padding:5px 11px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">Usar outro</button>`
          : `<button id="pdv-usar-end-cad" type="button" data-rua="${(rua||'').replace(/"/g,'&quot;')}" data-num="${(num||'').replace(/"/g,'&quot;')}" data-bairro="${(bairro||'').replace(/"/g,'&quot;')}" data-cidade="${(cidade||'Manaus').replace(/"/g,'&quot;')}" data-cep="${(cepCli||'').replace(/"/g,'&quot;')}" data-compl="${(complCli||'').replace(/"/g,'&quot;')}" style="background:linear-gradient(135deg,#1E40AF,#3B82F6);color:#fff;border:none;padding:6px 12px;border-radius:6px;font-size:11px;font-weight:800;cursor:pointer;">\u2192 Usar este endere\u00e7o</button>`}
      </div>
      <div style="font-size:10px;color:var(--muted);margin-top:4px;font-style:italic;text-align:right;">Alterar endere\u00e7o aqui n\u00e3o muda o cadastro do cliente \u2014 s\u00f3 este pedido.</div>` : ''}
      `;})():(!PDV.clientId&&PDV.clientName?`
      <div style="background:var(--cream);border-radius:8px;padding:8px 12px;margin-top:6px;font-size:12px;display:flex;align-items:center;justify-content:space-between;">
        <span><strong>${PDV.clientName}</strong> ${PDV.clientPhone?'\u00B7 '+PDV.clientPhone:''} <span class="tag t-blue" style="margin-left:4px">Novo</span></span>
        <button class="btn btn-ghost btn-xs" id="pdv-clear-cli">\u2715</button>
      </div>`:'')}
    </div>

    <!-- CADASTRO R\u00C1PIDO -->
    ${PDV._showQuickReg?`
    <div style="background:var(--petal);border-radius:var(--r);padding:14px;border:1px solid var(--rose-l);margin-bottom:10px;">
      <div style="font-weight:600;font-size:13px;margin-bottom:10px;color:var(--rose)">\u2795 Cadastro R\u00E1pido</div>
      <div class="fr2">
        <div class="fg"><label class="fl">Nome *</label><input class="fi" id="qr-name" placeholder="Nome completo" autocomplete="off"/></div>
        <div class="fg"><label class="fl">WhatsApp ${['iFood','Giuliana'].includes(PDV.salesChannel) ? '<span style="font-size:10px;color:var(--muted);font-weight:400;">(opcional no ' + PDV.salesChannel + ')</span>' : '*'}</label><input class="fi" id="qr-phone" placeholder="(92) 9xxxx-xxxx" inputmode="tel" autocomplete="off"/></div>
      </div>
      <div id="qr-phone-warn" style="display:none;background:var(--red-l);border-radius:8px;padding:8px 10px;font-size:11px;color:var(--red);margin-bottom:8px;"></div>
      <div class="fr2">
        <div class="fg"><label class="fl">CPF <span style="font-size:10px;color:var(--muted);font-weight:400;">(opcional)</span></label>
          <input class="fi" id="qr-cpf" placeholder="000.000.000-00" maxlength="14" inputmode="numeric"/>
        </div>
        <div class="fg"><label class="fl">Anivers\u00E1rio</label><input class="fi" id="qr-bday" type="date"/></div>
      </div>
      <div style="font-size:10.5px;color:var(--muted);margin:-2px 0 8px;">O endereço vai no pedido, mais abaixo.</div>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-primary btn-sm" id="btn-qr-save">\u2705 Salvar e usar</button>
        <button class="btn btn-ghost btn-sm" id="btn-qr-cancel">Cancelar</button>
      </div>
    </div>`:''}
    <datalist id="bairros-manaus">
      ${BAIRROS_MANAUS.map(b=>`<option value="${b}">`).join('')}
    </datalist>
  </div>`;

  // HTML do Carrinho
  const carrinhoHTML = `
  <div class="card" style="margin-bottom:14px;">
    <div class="card-title">\uD83D\uDED2 Carrinho (${PDV.cart.length} ${PDV.cart.length===1?'item':'itens'})</div>

    <!-- BUSCA DE PRODUTO -->
    ${addProductHTML}
    ${_pdvGradeProdutosHTML()}

    ${PDV.cart.length===0 ? `
      <div style="text-align:center;padding:30px 16px;color:var(--muted);margin-top:10px;">
        <div style="font-size:36px;margin-bottom:8px;opacity:.5;">\uD83D\uDECD\uFE0F</div>
        <div style="font-size:13px;font-weight:600;margin-bottom:4px;">Carrinho vazio</div>
        <div style="font-size:11px;">Busque produtos acima para adicionar</div>
      </div>
    ` : `
      <div style="max-height:340px;overflow-y:auto;margin-top:8px;">
        ${PDV.cart.map(it=>{
          // FOTO do produto (carregamento rapido via endpoint cacheado)
          const baseId = String(it.id||'').split(':')[0];
          const prod = (S.products||[]).find(p => p._id===baseId);
          const imgUrl = productImgUrl(prod || baseId);
          // \u2500\u2500 POLAROID / TRILHO: detecta pelo nome e mostra slots de foto
          // por unidade. Cone/LE0456 = 3 polaroids; trilho de fotos = 3
          // (ou o numero no nome). Ver _pdvFotoInfo.
          const _fotoInfo = _pdvFotoInfo(it);
          const isPolaroid = _fotoInfo.precisa;
          const polPorUni = _fotoInfo.porUni;
          const _isTrilho = _fotoInfo.isTrilho;
          const totalFotos = it.qty * polPorUni;
          const fotosArr = Array.from({length: totalFotos}, (_, i) => (it.userPhotos||[])[i] || '');
          const allFilled = isPolaroid && fotosArr.every(f => !!f);
          const polaroidBlock = isPolaroid ? `
            <div style="background:#FEF3C7;border:1px dashed #F59E0B;border-radius:8px;padding:8px 10px;margin:0 4px 8px;">
              <div style="font-size:11px;font-weight:800;color:#92400E;margin-bottom:6px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span>\uD83D\uDCF8 Anexar ${fotosArr.length===1?'foto':'fotos'} ${_isTrilho?'do trilho':'da polaroid'} <span style="font-weight:600;color:#B45309;">(${fotosArr.filter(f=>!!f).length}/${fotosArr.length})</span></span>
                ${allFilled ? `<span style="font-size:9.5px;color:#166534;background:#DCFCE7;padding:2px 8px;border-radius:5px;font-weight:700;">\u2713 Pronto</span>` : ''}
              </div>
              ${fotosArr.length > 1 && !allFilled ? `<label style="cursor:pointer;display:block;text-align:center;background:#D97706;color:#fff;border-radius:6px;padding:7px 8px;font-size:11.5px;font-weight:800;margin-bottom:6px;">
                \uD83D\uDCC1 Escolher ${fotosArr.some(Boolean) ? 'as que faltam' : `as ${fotosArr.length} fotos`} de uma vez
                <input type="file" accept="image/*" multiple style="display:none;" data-pdv-polaroid-file="${it.id}" data-pdv-polaroid-idx="-1"/>
              </label>` : ''}
              <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(58px,1fr));gap:5px;">
                ${fotosArr.map((p, idx) => p ? `
                  <div style="position:relative;aspect-ratio:3/4;border-radius:5px;overflow:hidden;border:2px solid #D97706;">
                    <img src="${p}" style="width:100%;height:100%;object-fit:cover;cursor:pointer;" data-pdv-polaroid-pick="${it.id}" data-pdv-polaroid-idx="${idx}" title="Trocar foto ${idx+1}"/>
                    <button type="button" data-pdv-polaroid-rm="${it.id}" data-pdv-polaroid-idx="${idx}" style="position:absolute;top:-1px;right:-1px;width:16px;height:16px;border-radius:50%;background:#9F1239;color:#fff;border:none;font-size:9px;font-weight:700;cursor:pointer;line-height:1;">\u00D7</button>
                  </div>
                ` : `
                  <label style="cursor:pointer;display:block;">
                    <div style="aspect-ratio:3/4;border-radius:5px;border:2px dashed #D97706;background:#FFFBEB;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:2px;">
                      <span style="font-size:14px;color:#D97706;font-weight:700;line-height:1;">\uFF0B</span>
                      <span style="font-size:8.5px;color:#92400E;font-weight:700;line-height:1.1;margin-top:1px;">Foto ${idx+1}</span>
                    </div>
                    <input type="file" accept="image/*" ${fotosArr.length > 1 ? 'multiple' : ''} style="display:none;" data-pdv-polaroid-file="${it.id}" data-pdv-polaroid-idx="${idx}"/>
                  </label>
                `).join('')}
              </div>
            </div>` : '';
          // ── PRODUTO PERSONALIZADO PELO CLIENTE (kit/buque) ──
          // Marcia (19/jun/2026): no PDV, esses produtos deixam editar
          // nome, preco, foto de referencia e descricao (so producao ve).
          const _isCustom = it.kitCliente || /personalizad/i.test(String(it.name||''));
          const _cFoto = (it.userPhotos && it.userPhotos[0]) || '';
          const customBlock = _isCustom ? `
            <div style="background:#F5F3FF;border:1px dashed #A78BFA;border-radius:8px;padding:8px 10px;margin:0 4px 8px;">
              <div style="font-size:11px;font-weight:800;color:#5B21B6;margin-bottom:6px;">${it.kitPronto ? '🎁 Kit à pronta entrega' : '✨ Personalizar produto'}</div>
              ${it.kitCliente || ehKitCliente(it.name) ? `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                <button type="button" class="btn btn-sm btn-primary" data-pdv-kit-itens="${esc(it.id)}">🧩 Itens do kit${(it.componentes||[]).length ? ` (${it.componentes.reduce((a,c)=>a+(Number(c.qty)||0),0)})` : ''}</button>
                <span style="font-size:11px;color:#475569;">${(it.componentes||[]).length ? esc(it.componentes.map(c=>`${c.qty}x ${c.name}`).join(', ')) : 'Nenhum item escolhido'}</span>
              </div>` : ''}
              <div style="display:grid;grid-template-columns:1fr 110px;gap:6px;">
                <label style="display:flex;flex-direction:column;gap:2px;font-size:10px;color:#475569;font-weight:700;">Nome
                  <input class="fi" data-pdv-custom-name="${it.id}" value="${String(it.name||'').replace(/"/g,'&quot;')}" placeholder="Nome do produto" style="font-size:12px;"/>
                </label>
                <label style="display:flex;flex-direction:column;gap:2px;font-size:10px;color:#475569;font-weight:700;">Preço (R$)
                  <input class="fi" type="number" min="0" step="0.01" data-pdv-custom-price="${it.id}" value="${it.price||''}" placeholder="0,00" style="font-size:12px;"/>
                </label>
              </div>
              <label style="display:flex;flex-direction:column;gap:2px;font-size:10px;color:#475569;font-weight:700;margin-top:6px;">Descrição (para produção)
                <textarea class="fi" rows="2" data-pdv-custom-notes="${it.id}" placeholder="O que a produção precisa saber..." style="font-size:12px;resize:vertical;">${String(it.notes||'').replace(/</g,'&lt;')}</textarea>
              </label>
              <div style="margin-top:6px;display:flex;align-items:center;gap:8px;">
                ${_cFoto ? `<img src="${_cFoto}" style="width:46px;height:46px;object-fit:cover;border-radius:6px;border:2px solid #A78BFA;"/>` : ''}
                <label style="background:#7C3AED;color:#fff;padding:6px 12px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:700;">📷 ${_cFoto?'Trocar foto':'Adicionar foto'}
                  <input type="file" accept="image/*" style="display:none;" data-pdv-custom-photo="${it.id}"/>
                </label>
                ${_cFoto ? `<button type="button" data-pdv-custom-photo-rm="${it.id}" style="background:#FEE2E2;color:#991B1B;border:none;padding:6px 10px;border-radius:6px;font-size:11px;cursor:pointer;">Remover</button>` : ''}
              </div>
            </div>` : '';
          return `
          <div style="border-bottom:1px solid var(--border);">
            <div style="display:flex;align-items:center;gap:10px;padding:10px 4px;">
              ${imgUrl
                ? `<img src="${imgUrl}" loading="lazy" decoding="async" fetchpriority="low"
                    style="width:44px;height:44px;border-radius:6px;object-fit:cover;background:#F3F4F6;flex-shrink:0;"
                    onerror="this.style.display='none'"/>`
                : `<div style="width:44px;height:44px;border-radius:6px;background:var(--rose-l);display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0;">\uD83C\uDF38</div>`}
              <div style="flex:1;min-width:0;">
                <div style="font-weight:600;font-size:13px;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${it.name}${it.promoApplied?` <span style="font-size:9px;background:#DC2626;color:#fff;padding:1px 5px;border-radius:3px;font-weight:700;">PROMO</span>`:''}</div>
                <div style="font-size:10px;color:var(--muted);margin-top:2px;">
                  ${it.promoApplied && it.originalPrice ? `<span style="text-decoration:line-through;color:#94A3B8;">R$ ${(it.originalPrice).toFixed(2).replace('.',',')}</span> <span style="color:#DC2626;font-weight:700;">R$ ${(it.price||0).toFixed(2).replace('.',',')}</span>` : `R$ ${(it.price||0).toFixed(2).replace('.',',')}`} \u00B7 un${it.promoApplied && it.promoLabel ? ` \u00B7 \uD83C\uDFAF ${it.promoLabel}` : ''}
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:2px;">
                <button class="btn btn-ghost btn-xs" data-dec="${it.id}" style="width:26px;height:26px;padding:0;font-size:13px;">\u2212</button>
                <span style="min-width:24px;text-align:center;font-weight:700;font-size:13px;">${it.qty}</span>
                <button class="btn btn-ghost btn-xs" data-inc="${it.id}" style="width:26px;height:26px;padding:0;font-size:13px;">+</button>
              </div>
              <div style="font-weight:700;color:var(--rose);font-size:13px;min-width:64px;text-align:right;">R$ ${((it.price||0)*(it.qty||0)).toFixed(2).replace('.',',')}</div>
            </div>
            ${polaroidBlock}
            ${_ffBalaoBlock(it)}
            ${customBlock}
          </div>`;
        }).join('')}
      </div>
      <div style="padding:12px 14px;background:var(--cream);border-radius:8px;margin-top:10px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-bottom:3px;">
          <span>Subtotal:</span><span>R$ ${sub.toFixed(2).replace('.',',')}</span>
        </div>
        ${(PDV.discount||0)>0?`<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--leaf);margin-bottom:3px;">
          <span>🟢 Desconto:</span><span>- R$ ${(PDV.discount||0).toFixed(2).replace('.',',')}</span>
        </div>`:''}
        ${_credLinha}
        ${(PDV.surcharge||0)>0?`<div style="display:flex;justify-content:space-between;font-size:12px;color:#B45309;margin-bottom:3px;">
          <span>🔴 Acréscimo:</span><span>+ R$ ${(PDV.surcharge||0).toFixed(2).replace('.',',')}</span>
        </div>`:''}
        ${deliveryFee>0?`<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-bottom:3px;">
          <span>Taxa:</span><span>R$ ${deliveryFee.toFixed(2).replace('.',',')}</span>
        </div>`:''}
        <div style="display:flex;justify-content:space-between;font-size:15px;font-weight:700;color:var(--ink);margin-top:6px;padding-top:6px;border-top:1px solid var(--border);">
          <span>Total:</span><span style="color:var(--rose);">R$ ${total.toFixed(2).replace('.',',')}</span>
        </div>
      </div>
      ${(PDV.cart||[]).some(it => it.ffPromo != null && !it.promoApplied) ? '<div style="margin-top:8px;font-size:12px;font-weight:700;color:#B45309;background:#FFFBEB;border:1px solid #FCD34D;border-radius:8px;padding:7px 9px;">⚠️ O preço da Flower Friday vale só para entrega HOJE (27/11). Com outra data, os itens voltaram ao preço normal.</div>' : ''}
      ${_ffBrindeBox(sub)}
    `}
  </div>`;

  // ── MODO RÁPIDO BALCÃO ───────────────────────────────────────
  // Só produtos + forma de pagamento + finalizar. Reaproveita os mesmos IDs
  // (pdv-prod-search, carrinho, data-pay, pdv-sale-unit, btn-fin) pros handlers
  // já existentes funcionarem. type/salesChannel forçados aqui a cada render.
  if (PDV._quickUber) {
    PDV.type = 'Retirada';
    PDV.pickupUnit = normalizeUnidade(PDV.saleUnit) || PDV.pickupUnit || 'novo_aleixo';
    if (!PDV.pickupPayMode) PDV.pickupPayMode = 'pago';
    const _isAdminU = S.user?.role === 'Administrador' || S.user?.cargo === 'admin' || S.user?.unit === 'Todas';
    const _paysU = [{v:'Pix', i:'📱', l:'Pix'}, {v:'Link', i:'🔗', l:'Link'}, {v:'Cartão', i:'💳', l:'Cartão'}, {v:'Dinheiro', i:'💵', l:'Dinheiro'}];
    const pronto = _uberProntoAs();
    const minOpts = [15, 20, 30, 40, 60, 90];
    return `<div style="max-width:640px;margin:0 auto;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:linear-gradient(135deg,#111827,#374151);color:#fff;border-radius:12px;padding:12px 16px;margin-bottom:14px;flex-wrap:wrap;">
        <div style="font-weight:800;font-size:16px;">🚗 Retirada Uber</div>
        <button type="button" onclick="togglePdvQuickUber(false)" style="background:rgba(255,255,255,.15);border:1px solid rgba(255,255,255,.4);color:#fff;border-radius:8px;padding:7px 12px;font-size:12px;font-weight:700;cursor:pointer;">Sair do modo Uber</button>
      </div>
      ${_isAdminU ? `<div class="card" style="margin-bottom:12px;padding:12px 14px;"><label class="fl" style="margin-bottom:6px;display:block;">Loja da retirada</label>
        <select class="fi" id="pdv-sale-unit">${['Loja Novo Aleixo','CDLE'].map(u => `<option value="${u}" ${PDV.saleUnit===u?'selected':''}>${u}</option>`).join('')}</select></div>` : ''}
      ${clienteCardHTML}
      ${carrinhoHTML}
      <div class="card" style="margin-top:14px;">
        <div class="card-title">💌 Mensagem do cartão <span style="font-weight:400;font-size:11px;color:var(--muted);">(opcional)</span></div>
        <textarea class="fi" id="pdv-cardmsg" rows="3" placeholder="Deixe em branco se for sem cartão">${esc(PDV.cardMessage || '')}</textarea>
      </div>
      <div class="card" style="margin-top:14px;">
        <div class="card-title">⏱️ Prazo para o Uber</div>
        <div style="display:flex;gap:8px;margin:8px 0;">
          <button type="button" class="btn ${PDV._uberModo !== 'hora' ? 'btn-primary' : 'btn-ghost'}" onclick="pdvUberSet('_uberModo','min')">Pronto em X minutos</button>
          <button type="button" class="btn ${PDV._uberModo === 'hora' ? 'btn-primary' : 'btn-ghost'}" onclick="pdvUberSet('_uberModo','hora')">Pronto às…</button>
        </div>
        ${PDV._uberModo === 'hora'
          ? `<input class="fi" type="time" value="${esc(PDV._uberHora || '')}" onchange="pdvUberSet('_uberHora', this.value)" style="max-width:160px;">`
          : `<div style="display:flex;gap:6px;flex-wrap:wrap;">${minOpts.map(m => `<button type="button" class="btn btn-sm ${Number(PDV._uberMin) === m ? 'btn-primary' : 'btn-ghost'}" onclick="pdvUberSet('_uberMin', ${m}); pdvUberSet('_uberModo','min')">${m} min</button>`).join('')}</div>`}
        <div style="font-size:12.5px;margin-top:10px;color:#0F5132;font-weight:700;">${pronto ? '🚗 Tem que estar pronto às ' + pronto + ' — a produção vê esse horário.' : 'Escolha o horário.'}</div>
      </div>
      <div class="card" style="margin-top:14px;">
        <div class="card-title">💳 Pagamento</div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:8px;">
          ${_paysU.map(p=>{const sel=PDV.payment===p.v;return `<button type="button" data-pay="${p.v}" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:62px;border:1.5px solid ${sel?'var(--rose)':'var(--line,#e5e7eb)'};background:${sel?'var(--petal,#fce7f0)':'#fff'};border-radius:10px;cursor:pointer;padding:8px 6px;">${_icPag(p)}<span style="font-size:11px;font-weight:${sel?'700':'500'};">${p.l}</span></button>`;}).join('')}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:18px;font-weight:800;color:var(--rose);margin:14px 2px 10px;"><span style="color:var(--ink);">Total</span><span>${$c(total)}</span></div>
        <button type="button" class="btn btn-primary" id="btn-fin" onclick="finalizePDV()" style="width:100%;justify-content:center;padding:13px;font-size:15px;">🚗 Lançar retirada Uber — ${$c(total)}</button>
      </div>
    </div>`;
  }
  if (PDV._quickBalcao) {
    PDV.type = 'Balcão';
    PDV.salesChannel = 'Balcão';
    const _isAdminQ = S.user?.role === 'Administrador' || S.user?.cargo === 'admin' || S.user?.unit === 'Todas';
    const _unitsQ = ['Loja Novo Aleixo','CDLE'];
    if (_isAdminQ && !_unitsQ.includes(PDV.saleUnit)) PDV.saleUnit = 'Loja Novo Aleixo';
    const _paysQ = [
      {v:'Dinheiro', i:'💵', l:'Dinheiro'},
      {v:'Pix',      i:'📱', l:'Pix'},
      {v:'Cartão', i:'💳', l:'Cartão'},
      {v:'Link',     i:'🔗', l:'Link'},
      {v:'Bemol',    i:'🏦', l:'Bemol'},
      {v:'Giuliana', i:'💰', l:'Giuliana'},
    ];
    return `<div style="max-width:620px;margin:0 auto;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:linear-gradient(135deg,#059669,#047857);color:#fff;border-radius:12px;padding:12px 16px;margin-bottom:14px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:8px;font-weight:800;font-size:16px;">⚡ Venda Rápida — Balcão</div>
        <button type="button" onclick="togglePdvQuickBalcao(false)" style="background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.5);color:#fff;border-radius:8px;padding:7px 12px;font-size:12px;font-weight:700;cursor:pointer;">Sair do modo rápido</button>
      </div>

      ${_isAdminQ ? `<div class="card" style="margin-bottom:12px;padding:12px 14px;">
        <label class="fl" style="margin-bottom:6px;display:block;">Unidade de Venda</label>
        <select class="fi" id="pdv-sale-unit">
          ${_unitsQ.map(u => `<option value="${u}" ${PDV.saleUnit===u?'selected':''}>${u}</option>`).join('')}
        </select>
      </div>` : ''}

      ${carrinhoHTML}

      ${_qbClienteHTML()}

      <div class="card" style="margin-top:14px;">
        <div class="card-title">💳 Forma de Pagamento</div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px;">
          ${_paysQ.map(p=>{const sel=PDV.payment===p.v;return `<button type="button" data-pay="${p.v}" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:66px;border:1.5px solid ${sel?'var(--rose)':'var(--line,#e5e7eb)'};background:${sel?'var(--petal,#fce7f0)':'#fff'};border-radius:10px;cursor:pointer;padding:8px 6px;">${_icPag(p)}<span style="font-size:11px;font-weight:${sel?'700':'500'};color:${sel?'var(--rose)':'var(--ink,#333)'};">${p.l}</span></button>`;}).join('')}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:18px;font-weight:800;color:var(--rose);margin:14px 2px 10px;"><span style="color:var(--ink);">Total</span><span>${$c(total)}</span></div>
        <button type="button" class="btn btn-primary" id="btn-fin" onclick="finalizePDV()" style="width:100%;justify-content:center;padding:13px;font-size:15px;">✅ Finalizar Venda — ${$c(total)}</button>
        <div style="font-size:11px;color:var(--muted);text-align:center;margin-top:8px;line-height:1.4;">Venda de balcão: sem destinatário nem cartão. Data e hora da venda são gravadas na hora.</div>
      </div>
    </div>`;
  }

  // 🗂️ Lançamento em FICHAS (Marcia 02/dez): uma parte por vez, na ordem do
  // formulário — dá pra pular direto clicando no passo, ou ver tudo de uma vez.
  let _fichasOn = true; try { _fichasOn = localStorage.getItem('fv_pdv_fichas') !== '0'; } catch (_) {}
  const _f = Math.min(5, Math.max(1, Number(PDV._ficha) || 1));
  const _FICHAS = [[1, '👤 Cliente'], [2, '📅 Entrega'], [3, '🛒 Produtos'], [4, '💐 Destinatário e cartão'], [5, '💳 Pagamento']];
  // Layout novo (Marcia 02/dez): stepper no topo, ficha num card grande com
  // título/subtítulo e painel "Resumo do pedido" ao lado (rodapé no celular).
  const _fi = _FICHA_INFO[_f];
  // Escolha do jeito de lançar (Marcia 02/dez): fichas ou formulário.
  const _modoSeg = `<div class="pdv-modo-seg" role="group" aria-label="Jeito de lançar">
    <button type="button" class="${_fichasOn ? 'on' : ''}" onclick="pdvModoFichas(1)">🗂️ Lançar em fichas</button>
    <button type="button" class="${_fichasOn ? '' : 'on'}" onclick="pdvModoFichas(0)">📝 Lançar em formulário</button>
  </div>`;
  const _fichasBar = _fichasOn ? `<div class="pdv-fx-top">
    <div class="pdv-fx-top-l"><div class="pdv-fx-kicker">Novo pedido</div><div class="pdv-fx-h1">Lançar pedido</div></div>
    ${_modoSeg}
  </div>
  <ol class="pdv-fsteps">
    ${_FICHAS.map(([n]) => `<li><button type="button" class="pdv-fpasso ${n === _f ? 'on' : n < _f ? 'feito' : ''}" data-fpasso="${n}" onclick="pdvFicha(${n})"><span class="pdv-fpasso-n" data-n="${n}"></span><span class="pdv-fpasso-l">${_FICHA_INFO[n].t}</span></button></li>`).join('')}
  </ol>` : `<div class="pdv-fichas-bar">
    <span style="font-size:13px;font-weight:800;color:var(--ink,#1E293B);">Lançar pedido</span>
    <span style="margin-left:auto;">${_modoSeg}</span>
  </div>`;
  const _fichasNav = _fichasOn ? `<div class="pdv-fichas-nav">
    <button type="button" class="btn btn-ghost pdv-fx-prev" data-fprev onclick="pdvFicha(Number(document.querySelector('.pdv-grid').dataset.f)-1)" ${_f === 1 ? 'style="visibility:hidden"' : ''}>← Voltar</button>
    <button type="button" class="btn btn-primary pdv-fx-next" data-fnext onclick="pdvFicha(Number(document.querySelector('.pdv-grid').dataset.f)+1)" ${_f === 5 ? 'style="visibility:hidden"' : ''}><span>Continuar<span class="pdv-fx-nl">: <span data-fnext-l>${(_FICHAS[_f] || [])[1] || ''}</span></span></span> →</button>
  </div>` : '';
  const _fxAbre = _fichasOn ? `<div class="pdv-fx" data-fx="${_f}">${_fichasBar}<div class="pdv-fx-body"><section class="pdv-fx-main">
    <div class="pdv-fx-head">
      <div class="pdv-fx-ic" data-fx-ic>${_fi.ic}</div>
      <div style="min-width:0;">
        <div class="pdv-fx-k" data-fx-k>Passo ${_f} de 5</div>
        <h2 class="pdv-fx-t" data-fx-t>${_fi.t}</h2>
        <p class="pdv-fx-s" data-fx-s>${_fi.s}</p>
      </div>
    </div>
    <div class="pdv-fx-prog"><span data-fx-prog style="width:${_f * 20}%"></span></div>` : _fichasBar;
  const _fxFecha = _fichasOn ? `${_fichasNav}</section>
    <aside class="pdv-fx-resumo" data-fx-resumo>${_pdvResumoFxHTML()}</aside>
  </div></div>` : '';

  return `${_fxAbre}<div class="pdv-grid${_fichasOn ? ' fichas' : ''}" data-f="${_f}">
<!-- COLUNA ESQUERDA: Cliente + Carrinho -->
<div class="pdv-col-esq">
  <div data-ficha="1">${clienteCardHTML}</div>
  <div data-ficha="3">${carrinhoHTML}</div>
  <div data-ficha="1" class="pdv-so-vertudo">
  <div style="margin-top:12px;background:#ECFDF5;border:1.5px dashed #10B981;border-radius:10px;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
    <div style="font-size:12px;color:#065F46;font-weight:600;line-height:1.3;">⚡ Venda de balcão sem cadastro de cliente?</div>
    <button type="button" onclick="togglePdvQuickBalcao(true)" style="background:#059669;border:none;color:#fff;border-radius:8px;padding:8px 14px;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap;">Modo Rápido Balcão</button>
  </div>
  <div style="margin-top:8px;background:#F3F4F6;border:1.5px dashed #6B7280;border-radius:10px;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
    <div style="font-size:12px;color:#111827;font-weight:600;line-height:1.3;">🚗 Cliente vai mandar Uber buscar na loja?</div>
    <button type="button" onclick="togglePdvQuickUber(true)" style="background:#111827;border:none;color:#fff;border-radius:8px;padding:8px 14px;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap;">Retirada Uber</button>
  </div>
  </div>
</div>

<!-- COLUNA DIREITA: Pedido (destinatário, entrega, pagamento) -->
<div class="pdv-col-dir">
<div class="card">
  <div class="card-title">\uD83D\uDCDD Detalhes do Pedido</div>

<div data-ficha="4">
  <!-- DESTINAT\u00C1RIO E CART\u00C3O -->
  <div class="fg"><label class="fl">Destinat\u00E1rio <span style="color:var(--red,#DC2626)">*</span></label><input class="fi" id="pdv-recipient" placeholder="Nome de quem vai receber" value="${PDV.recipient}" required/></div>
  <div class="fg"><label class="fl">WhatsApp / Telefone do destinat\u00E1rio <span style="color:var(--red,#DC2626)">*</span></label><input class="fi" id="pdv-recip-phone" type="tel" placeholder="(92) 9xxxx-xxxx" value="${PDV.recipientPhone||''}" required/></div>
  <div class="fg">
    <label class="fl" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
      <span>Mensagem do cart\u00E3o <span style="color:var(--red,#DC2626)">*</span> <span style="font-size:10px;color:var(--muted);font-weight:400;">(vazio vira 'SEM MENSAGEM CARTAO')</span></span>
      <label style="display:flex;align-items:center;gap:5px;font-size:11px;font-weight:700;color:#7C3AED;cursor:pointer;white-space:nowrap;">
        <input type="checkbox" id="pdv-card-blank" ${PDV.cardBlank?'checked':''} style="width:15px;height:15px;accent-color:#7C3AED;cursor:pointer;"/> \uD83C\uDCCF Cart\u00E3o em branco
      </label>
    </label>
    <textarea class="fi" id="pdv-cardmsg" rows="2" placeholder="${PDV.cardBlank?'Cart\u00E3o em branco \u2014 sai s\u00F3 com a moldura, sem mensagem':'Mensagem para o cart\u00E3o...'}" ${PDV.cardBlank?'disabled':''} style="${PDV.cardBlank?'opacity:.45;background:#F8FAFC;':''}">${PDV.cardBlank?'':PDV.cardMessage}</textarea>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-top:3px;${PDV.cardBlank?'display:none;':''}">
      <span id="pdv-cardmsg-warn" style="font-size:10px;color:#B45309;font-weight:700;line-height:1.3;display:${(!((PDV.cart||[]).some(it=>/pergaminho/i.test(String(it.name||'')))) && (PDV.cardMessage||'').length>200)?'block':'none'};">\u26A0\uFE0F A mensagem passou de 200 caracteres. Ofere\u00E7a o Pergaminho ao cliente (sobe pra ilimitado) ou pe\u00E7a pra encurtar.</span>
      <span id="pdv-cardmsg-count" style="font-size:10px;color:var(--muted);margin-left:auto;white-space:nowrap;">${(PDV.cardMessage||'').length}${(PDV.cart||[]).some(it=>/pergaminho/i.test(String(it.name||'')))?' (ilimitado)':'/200'}</span>
    </div>
  </div>
  <div class="fr2">
    <div class="fg"><label class="fl">De <span style="font-size:10px;color:var(--muted);font-weight:400;">(no cart\u00E3o, opcional)</span></label><input class="fi" id="pdv-cardde" placeholder="Ex: Jo\u00E3o" value="${PDV.cardDe||''}"/></div>
    <div class="fg"><label class="fl">Para <span style="font-size:10px;color:var(--muted);font-weight:400;">(no cart\u00E3o, opcional)</span></label><input class="fi" id="pdv-cardpara" placeholder="Ex: Maria" value="${PDV.cardPara||''}"/></div>
  </div>
  ${(Array.isArray(PDV.cartoesExtras)?PDV.cartoesExtras:[]).map((cx,i)=>`
  <div style="border:2px dashed #F59E0B;background:#FFFBEB;border-radius:10px;padding:10px 12px;margin-bottom:10px;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
      <span style="font-size:12px;font-weight:800;color:#B45309;">\u2795 Cart\u00E3o extra ${PDV.cartoesExtras.length>1?(i+1):''}</span>
      <button type="button" class="btn btn-ghost btn-sm" data-cx-del="${i}" style="color:#DC2626;font-size:11px;font-weight:700;">\u2715 Remover</button>
    </div>
    <textarea class="fi" rows="2" data-cx-idx="${i}" data-cx-field="mensagem" placeholder="Mensagem do cart\u00E3o extra...">${esc(cx?.mensagem||'')}</textarea>
    <div class="fr2" style="margin-top:6px;">
      <div class="fg" style="margin-bottom:0;"><label class="fl">De <span style="font-size:10px;color:var(--muted);font-weight:400;">(opcional)</span></label><input class="fi" data-cx-idx="${i}" data-cx-field="de" placeholder="Ex: Jo\u00E3o" value="${esc(cx?.de||'')}"/></div>
      <div class="fg" style="margin-bottom:0;"><label class="fl">Para <span style="font-size:10px;color:var(--muted);font-weight:400;">(opcional)</span></label><input class="fi" data-cx-idx="${i}" data-cx-field="para" placeholder="Ex: Maria" value="${esc(cx?.para||'')}"/></div>
    </div>
  </div>`).join('')}
  <div style="margin:-2px 0 12px;">
    <button type="button" id="pdv-cx-add" class="btn btn-ghost btn-sm" style="border:1px dashed #F59E0B;color:#B45309;font-weight:700;font-size:12px;">\u2795 Cart\u00E3o extra</button>
  </div>

</div><div data-ficha="2">
  <hr class="pdv-hr-f"/>
  <!-- DATA E TURNO -->
  <div style="font-size:12px;font-weight:600;margin-bottom:8px;color:var(--ink)">\uD83D\uDCC5 Data e Entrega</div>
  <div class="fr2">
    <div class="fg">
      <label class="fl">Data de entrega <span style="color:var(--red)">*</span></label>
      <div style="display:flex;gap:4px;align-items:stretch;">
        <input class="fi" type="date" id="pdv-date" style="flex:1;min-width:0;border-color:${!PDV.deliveryDate&&(PDV.type==='Delivery'||PDV.type==='Retirada')?'var(--red)':''}" value="${PDV.deliveryDate}"/>
        <button type="button" class="btn btn-ghost btn-sm" id="pdv-date-hoje" style="padding:6px 10px;font-size:11px;white-space:nowrap;">Hoje</button>
        <button type="button" class="btn btn-ghost btn-sm" id="pdv-date-amanha" style="padding:6px 10px;font-size:11px;white-space:nowrap;">Amanhã</button>
      </div>
    </div>
    <div class="fg"><label class="fl" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">Turno <span style="color:var(--red)">*</span>${expressLiberada() ? `<span style="background:#7C3AED;color:#fff;border-radius:999px;padding:1px 9px;font-size:10.5px;font-weight:800;">\u26A1 Entrega Express liberada</span>` : ''}</label>
      ${(() => {
        // 06/jun/2026: garante que dateSpecialHours esta carregado pra
        // exibir 'Comercial' quando a data selecionada tem esse turno ativo.
        _pdvLoadSpecialHours();
        const dt = PDV.deliveryDate || '';
        const showComercial = _pdvComercialAtivo(dt);
        const labelCom = _pdvComercialLabel(dt);
        // Regra de data: 24/06/2026 \u2014 entregas so de manha e tarde (sem Noite)
        const semNoite = dt === '2026-06-24';
        if (semNoite && PDV.deliveryPeriod === 'Noite') PDV.deliveryPeriod = 'Tarde';
        // Entrega HOJE (Marcia 02/dez): turno que já passou não aparece
        // (manhã até 12h, tarde até 18h, noite até 20h).
        const _agoraM = new Date(Date.now() - 4 * 3600e3);
        const _ehHoje = dt === _agoraM.toISOString().slice(0, 10);
        const _min = _agoraM.getUTCHours() * 60 + _agoraM.getUTCMinutes();
        const _passou = { 'Manh\u00E3': _ehHoje && _min >= 12 * 60, 'Tarde': _ehHoje && _min >= 18 * 60, 'Noite': _ehHoje && _min >= 20 * 60, 'Comercial': _ehHoje && _min >= 17 * 60 };
        if (_passou[PDV.deliveryPeriod]) PDV.deliveryPeriod = ['Manh\u00E3', 'Tarde', 'Noite'].find(t => !_passou[t] && !(t === 'Noite' && semNoite)) || 'Hor\u00E1rio espec\u00EDfico';
        return `<select class="fi" id="pdv-period">
          ${_passou['Manh\u00E3'] ? '' : `<option ${PDV.deliveryPeriod==='Manh\u00E3'?'selected':''}>Manh\u00E3</option>`}
          ${_passou['Tarde'] ? '' : `<option ${PDV.deliveryPeriod==='Tarde'?'selected':''}>Tarde</option>`}
          ${semNoite || _passou['Noite'] ? '' : `<option ${PDV.deliveryPeriod==='Noite'?'selected':''}>Noite</option>`}
          ${showComercial && !_passou['Comercial'] ? `<option ${PDV.deliveryPeriod==='Comercial'?'selected':''}>Comercial${labelCom ? ' ('+labelCom+')' : ''}</option>` : ''}
          <option ${PDV.deliveryPeriod==='Hor\u00E1rio espec\u00EDfico'?'selected':''}>Hor\u00E1rio espec\u00EDfico</option>
          ${(expressLiberada() || PDV.deliveryPeriod==='Express') ? `<option value="Express" ${PDV.deliveryPeriod==='Express'?'selected':''}>\u26A1 Express (2h ap\u00F3s o pagamento)</option>` : ''}
        </select>
        ${PDV.deliveryPeriod==='Express' ? `<div style="font-size:11px;color:#5B21B6;margin-top:3px;font-weight:700;">\u26A1 Entrega em at\u00E9 2h depois que o pagamento for aprovado. O hor\u00E1rio sai na comanda.</div>` : ''}
        ${showComercial ? `<div style="font-size:10px;color:#1E40AF;margin-top:3px;font-weight:600;">\uD83C\uDFE2 Turno Comercial dispon\u00EDvel nesta data (alta demanda)</div>` : ''}`;
      })()}
    </div>
  </div>
  <!-- BANNER de vagas (renderizado dinamicamente quando data com limite) -->
  <div id="pdv-vagas-banner" style="display:none;margin-top:8px;"></div>
  ${PDV.deliveryPeriod==='Hor\u00E1rio espec\u00EDfico'?(() => {
    // Gera opcoes de 30 em 30 min entre 07:00 e 20:00
    const opts = [];
    for (let h = 7; h <= 20; h++) {
      for (let m = 0; m < 60; m += 30) {
        if (h === 20 && m > 0) break;
        opts.push(String(h).padStart(2,'0') + ':' + String(m).padStart(2,'0'));
      }
    }
    // Entrega HOJE: só horários a partir de agora + 30 min (Marcia 02/dez).
    const _am = new Date(Date.now() - 4 * 3600e3);
    const _hojeH = (PDV.deliveryDate || '') === _am.toISOString().slice(0, 10);
    const _minH = _am.getUTCHours() * 60 + _am.getUTCMinutes() + 30;
    const _ok = (t) => !_hojeH || (Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))) >= _minH;
    const optHTML = (selected) => '<option value="">--:--</option>' +
      opts.filter(t => _ok(t) || selected === t).map(t => `<option value="${t}" ${selected===t?'selected':''}>${t}</option>`).join('');
    return `
  <div class="fg">
    <label class="fl">Hor\u00E1rio Espec\u00EDfico * <span style="font-size:10px;color:var(--muted)">(ex: Entre 10:00 e 11:00)</span></label>
    <div class="fr2">
      <div><label class="fl" style="font-size:10px">Das</label>
        <select class="fi" id="pdv-time-from">${optHTML(PDV.deliveryTimeFrom||'')}</select></div>
      <div><label class="fl" style="font-size:10px">At\u00E9</label>
        <select class="fi" id="pdv-time-to">${optHTML(PDV.deliveryTimeTo||'')}</select></div>
    </div>
    <div style="font-size:11px;color:var(--blue);margin-top:4px;">\uD83D\uDD34 Marcado como PRIORIDADE na expedi\u00E7\u00E3o</div>
  </div>`;
  })():''}

  <!-- TIPO DE ENTREGA -->
  <div class="fg"><label class="fl">Tipo de Entrega</label>
    <div style="display:flex;gap:6px;flex-wrap:wrap;">
      ${tiposPermitidos.map(t => {
        const key = tipoSlugToKey[t];
        return `<button class="btn btn-sm ${PDV.type===key?'btn-primary':'btn-ghost'}" data-type="${key}">${tipoKeyLabel[key]}</button>`;
      }).join('')}
    </div>
  </div>

  ${PDV.type==='Retirada' && destinosRetirada.length > 0 ? `
  <div class="fg"><label class="fl">Retirada em <span style="color:var(--red)">*</span></label>
    <select class="fi" id="pdv-pickup-unit">
      ${destinosRetirada.length > 1 ? `<option value="">Selecionar loja...</option>` : ''}
      ${destinosRetirada.map(d => `<option value="${d}" ${normalizeUnidade(PDV.pickupUnit)===d?'selected':''}>\uD83C\uDF3A ${labelUnidade(d)}</option>`).join('')}
    </select>
  </div>`:''}

  ${PDV.type==='Balc\u00E3o' && destinosBalcao.length > 1 ? `
  <div class="fg"><label class="fl">Balc\u00E3o em <span style="color:var(--red)">*</span></label>
    <select class="fi" id="pdv-pickup-unit">
      <option value="">Selecionar loja...</option>
      ${destinosBalcao.map(d => `<option value="${d}" ${normalizeUnidade(PDV.pickupUnit)===d?'selected':''}>\uD83C\uDF3A ${labelUnidade(d)}</option>`).join('')}
    </select>
  </div>`:''}

  ${PDV.type==='Delivery'?`
  <hr/>
  <div style="font-size:12px;font-weight:600;margin-bottom:8px;color:var(--ink)">\uD83D\uDCB0 Taxa de Entrega</div>
  <div class="fr2">
    <div class="fg"><label class="fl">Cidade <span style="color:var(--red)">*</span></label>
      <select class="fi" id="pdv-city-sel" style="border-color:${!PDV.city?'var(--red)':''};">
        <option value="">Selecionar cidade...</option>
        ${Object.keys(DELIVERY_FEES).map(c=>`<option value="${c}" ${PDV.city===c?'selected':''}>${c}</option>`).join('')}
      </select>
    </div>
    <div class="fg"><label class="fl">Zona / Bairro <span style="color:var(--red)">*</span></label>
      <select class="fi" id="pdv-zone-sel" ${!PDV.city?'disabled':''} style="border-color:${!PDV.zone&&PDV.city?'var(--red)':''};">
        <option value="">Selecionar zona...</option>
        ${PDV.city&&DELIVERY_FEES[PDV.city]?Object.entries(DELIVERY_FEES[PDV.city]).map(([z,v])=>`<option value="${z}" ${PDV.zone===z?'selected':''}>${z} \u2014 ${$c(v)}</option>`).join(''):''}
      </select>
    </div>
  </div>
  ${PDV.deliveryFee>0?`<div style="background:var(--gold-l);border-radius:8px;padding:8px 12px;font-size:12px;margin-bottom:8px;">\uD83D\uDE9A Taxa: <strong>${$c(PDV.deliveryFee)}</strong></div>`:''}
  <hr/>
  <div style="font-size:12px;font-weight:600;margin-bottom:8px;color:var(--ink)">\uD83D\uDCCD Endere\u00E7o de Entrega</div>
  <div class="fg"><label class="fl">Rua / Avenida <span style="color:var(--red)">*</span></label>
    <input class="fi" id="pdv-street" placeholder="Rua das Flores" value="${PDV.street}" required
      style="border-color:${!PDV.street?'var(--red)':''};"/></div>
  <div class="fr3">
    <div class="fg"><label class="fl">N\u00FAmero <span style="color:var(--red)">*</span></label>
      <input class="fi" id="pdv-number" placeholder="123" value="${PDV.number}"
        style="border-color:${!PDV.number?'var(--red)':''};"/></div>
    <div class="fg" style="grid-column:span 2"><label class="fl">Bairro <span style="color:var(--red)">*</span></label>
      <input class="fi" id="pdv-neighborhood" style="border-color:${!PDV.neighborhood?'var(--red)':''}"
        placeholder="Selecione ou digite o bairro..." value="${PDV.neighborhood}" list="bairros-manaus-pdv" autocomplete="off"/>
      <datalist id="bairros-manaus-pdv">${BAIRROS_MANAUS.map(b=>`<option value="${b}">`).join('')}</datalist>
    </div>
  </div>
  <div class="fg"><label class="fl">Complemento</label><input class="fi" id="pdv-compl" placeholder="Casa 2, apto 101, fundos, sala 3..." value="${(PDV.complement||'').replace(/"/g,'&quot;')}"/></div>
  <div class="fr2">
    <div class="fg"><label class="fl">Cidade <span style="color:var(--red)">*</span></label>
      <input class="fi" id="pdv-city" value="Manaus" readonly style="background:var(--cream);color:var(--muted);"/>
    </div>
    <div class="fg">
      <label class="fl">CEP <span style="font-size:10px;color:var(--muted);font-weight:400;">(preenche rua e bairro automaticamente)</span></label>
      <div style="position:relative;">
        <input class="fi" id="pdv-cep" placeholder="69000-000" value="${PDV.cep}" maxlength="9" inputmode="numeric" autocomplete="postal-code"/>
        <div id="pdv-cep-status" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);font-size:11px;pointer-events:none;"></div>
      </div>
      <div id="pdv-cep-msg" style="font-size:11px;margin-top:3px;display:none;"></div>
    </div>
  </div>
  <div class="fg"><label class="fl">Ponto de refer\u00EAncia</label><input class="fi" id="pdv-ref" placeholder="Pr\u00F3ximo ao mercado..." value="${PDV.reference}"/></div>
  <label class="cb" style="margin-bottom:10px;"><input type="checkbox" id="pdv-condo" ${PDV.isCondominium?'checked':''}/><span style="font-size:12px">\u00C9 condom\u00EDnio?</span></label>
  ${PDV.isCondominium?`
  <div class="fr2">
    <div class="fg" style="grid-column:span 2"><label class="fl">Nome do Condom\u00EDnio *</label>
      <input class="fi" id="pdv-cond-name" placeholder="Ex: Condom\u00EDnio Mirante do Rio" value="${PDV.condName}" required/>
    </div>
    <div class="fg"><label class="fl">Bloco *</label><input class="fi" id="pdv-block" placeholder="Bloco A" value="${PDV.block}" required/></div>
    <div class="fg"><label class="fl">Apartamento *</label><input class="fi" id="pdv-apt" placeholder="Ap 42" value="${PDV.apt}" required/></div>
  </div>`:''}
  `:''}

</div><div data-ficha="5">
  <hr class="pdv-hr-f"/>
  <!-- OP\u00C7\u00D5ES -->
  <div style="font-size:12px;font-weight:600;margin-bottom:8px;color:var(--ink)">\u2699\uFE0F Op\u00E7\u00F5es</div>
  <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
    <label class="cb"><input type="checkbox" id="pdv-notify" ${PDV.notifyClient?'checked':''}/><div><div style="font-size:12px;font-weight:500">\uD83D\uDCF1 Notificar cliente sobre entrega</div><div style="font-size:10px;color:var(--muted)">Enviar WhatsApp quando entregue</div></div></label>
    <label class="cb"><input type="checkbox" id="pdv-identify" ${PDV.identifyClient?'checked':''}/><div><div style="font-size:12px;font-weight:500">\uD83D\uDC64 Identificar remetente na entrega</div><div style="font-size:10px;color:var(--muted)">Revelar quem enviou ao destinat\u00E1rio</div></div></label>
  </div>

  <div class="fg"><label class="fl">Observa\u00E7\u00F5es</label><textarea class="fi" id="pdv-notes" rows="2" placeholder="Observa\u00E7\u00F5es...">${PDV.notes}</textarea></div>

  <hr/>
  <!-- PAGAMENTO -->
  <!-- Marcia (09/jun/2026): desconto em R$ OU %, alternavel. Quando
       em %, calcula sobre o subtotal+frete e atualiza PDV.discount em R$ -->
  <div class="fr2">
    <div class="fg">
      <label class="fl" style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
        <span>🟢 Desconto</span>
        <span style="display:inline-flex;background:#F1F5F9;border-radius:8px;padding:2px;font-size:10px;">
          <button type="button" data-pdv-disc-mode="rs" style="background:${(PDV.discountMode||'rs')==='rs'?'#15803D':'transparent'};color:${(PDV.discountMode||'rs')==='rs'?'#fff':'#475569'};border:none;border-radius:6px;padding:3px 9px;font-weight:700;font-size:10px;cursor:pointer;">R$</button>
          <button type="button" data-pdv-disc-mode="pct" style="background:${PDV.discountMode==='pct'?'#15803D':'transparent'};color:${PDV.discountMode==='pct'?'#fff':'#475569'};border:none;border-radius:6px;padding:3px 9px;font-weight:700;font-size:10px;cursor:pointer;">%</button>
        </span>
      </label>
      ${PDV.discountMode==='pct' ? `
        <div style="position:relative;">
          <input class="fi" type="number" step="0.5" min="0" max="100" id="pdv-disc-pct" placeholder="0" value="${PDV.discountPct||''}" style="padding-right:34px;"/>
          <span style="position:absolute;right:12px;top:50%;transform:translateY(-50%);font-weight:700;color:#15803D;pointer-events:none;">%</span>
        </div>
        ${(PDV.discount||0) > 0 ? `<div style="font-size:10px;color:var(--muted);margin-top:3px;">= R$ ${(PDV.discount).toFixed(2).replace('.',',')}</div>` : ''}
      ` : `
        <input class="fi" type="number" step="0.01" min="0" id="pdv-disc" placeholder="0,00" value="${PDV.discount||''}"/>
      `}
    </div>
    <div class="fg"><label class="fl">🔴 Acréscimo (R$)</label><input class="fi" type="number" step="0.01" min="0" id="pdv-surcharge" placeholder="0,00" value="${PDV.surcharge||''}"/></div>
  </div>
  <div class="fg">
    <label class="fl">Forma de Pgto</label>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">
      ${[
        {v:'Pix',                 i:'\uD83D\uDCF1', l:'Pix'},
        {v:'Link',                i:'\uD83D\uDD17', l:'Link'},
        {v:'Cart\u00E3o',         i:'\uD83D\uDCB3', l:'Cart\u00E3o'},
        {v:'Dinheiro',            i:'\uD83D\uDCB5', l:'Dinheiro'},
        {v:'Pagar na Entrega',    i:'\uD83D\uDE9A', l:'Na Entrega'},
        {v:'Bemol',               i:'\uD83C\uDFE6', l:'Bemol'},
        {v:'Giuliana',            i:'\uD83D\uDCB0', l:'Giuliana'},
        {v:'iFood',               i:'\uD83C\uDF54', l:'iFood'},
        {v:'PayPal',              i:'\uD83C\uDD7F\uFE0F', l:'PayPal'},
        // 06/jun/2026: opcao pra dividir o valor em 2+ formas
        {v:'Multiplo',            i:'\uD83D\uDD00', l:'M\u00FAltiplas'}
      ].map(p=>{
        const sel = PDV.payment===p.v;
        return `<button type="button" data-pay="${p.v}" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:70px;border:1.5px solid ${sel?'var(--rose)':'var(--line,#e5e7eb)'};background:${sel?'var(--petal,#fce7f0)':'#fff'};border-radius:10px;cursor:pointer;transition:all .15s;padding:8px 6px;" onmouseover="this.style.background='${sel?'var(--petal,#fce7f0)':'var(--cream,#faf7f2)'}'" onmouseout="this.style.background='${sel?'var(--petal,#fce7f0)':'#fff'}'">${_icPag(p)}<span style="font-size:11px;font-weight:${sel?'600':'500'};color:${sel?'var(--rose)':'var(--ink,#333)'};">${p.l}</span></button>`;
      }).join('')}
    </div>
  </div>

  ${PDV.payment==='Multiplo' ? (() => {
    // 06/jun/2026: painel de split de pagamento
    if (!Array.isArray(PDV.paymentSplits) || PDV.paymentSplits.length === 0) {
      PDV.paymentSplits = [
        { method:'Pix',      amount:(total/2).toFixed(2) },
        { method:'Dinheiro', amount:(total/2).toFixed(2) },
      ];
    }
    const METODOS = ['Pix','Link','Cart\u00E3o','Dinheiro','Bemol','Giuliana','iFood','PayPal'];
    const somaSplits = PDV.paymentSplits.reduce((s, sp) => s + (parseFloat(sp.amount)||0), 0);
    const dif = total - somaSplits;
    const valido = Math.abs(dif) < 0.01 && PDV.paymentSplits.every(sp => sp.method && (parseFloat(sp.amount)||0) > 0);
    return `
    <div style="background:linear-gradient(135deg,#EFF6FF,#fff);border:1.5px solid #93C5FD;border-radius:10px;padding:14px;margin-bottom:8px;">
      <div style="font-size:12px;font-weight:700;color:#1E40AF;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
        <span>\uD83D\uDD00 M\u00FAltiplas formas de pagamento</span>
        <span style="font-size:11px;background:#fff;color:#1E40AF;padding:3px 9px;border-radius:8px;border:1px solid #BFDBFE;">Total: ${$c(total)}</span>
      </div>
      <div id="pdv-splits" style="display:flex;flex-direction:column;gap:6px;">
        ${PDV.paymentSplits.map((sp, i) => `
          <div style="display:grid;grid-template-columns:1fr 130px 30px;gap:6px;align-items:center;">
            <select class="fi" data-split-method="${i}" style="font-size:12px;padding:6px 8px;">
              <option value="">\u2014 m\u00E9todo \u2014</option>
              ${METODOS.map(m => `<option value="${m}" ${sp.method===m?'selected':''}>${m}</option>`).join('')}
            </select>
            <div style="display:flex;align-items:center;gap:4px;background:#fff;border:1.5px solid #BFDBFE;border-radius:6px;padding:0 8px;">
              <span style="font-size:11px;color:var(--muted);">R$</span>
              <input type="number" step="0.01" min="0" data-split-amount="${i}" value="${sp.amount||''}" placeholder="0,00"
                style="border:none;outline:none;padding:7px 0;font-size:13px;font-weight:600;width:100%;color:#1E40AF;"/>
            </div>
            <button type="button" data-split-remove="${i}" title="Remover" style="background:#FEE2E2;color:#991B1B;border:none;border-radius:5px;width:28px;height:28px;cursor:pointer;font-size:12px;font-weight:700;" ${PDV.paymentSplits.length<=2?'disabled':''}>\u2715</button>
          </div>
        `).join('')}
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px;">
        <button type="button" id="pdv-split-add" ${PDV.paymentSplits.length>=4?'disabled':''} style="background:#fff;border:1.5px dashed #93C5FD;color:#1E40AF;padding:6px 12px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">+ Adicionar forma</button>
        <div style="font-size:12px;font-weight:700;color:${valido ? '#15803D' : '#92400E'};background:${valido ? '#DCFCE7' : '#FEF3C7'};padding:5px 11px;border-radius:6px;">
          ${valido
            ? `\u2705 Soma OK: ${$c(somaSplits)}`
            : `\u26A0\uFE0F Soma: ${$c(somaSplits)} \u00B7 Falta ${$c(Math.abs(dif))} ${dif<0?'(passou)':'(pra completar)'}`}
        </div>
      </div>
    </div>`;
  })() : ''}
  ${PDV.type==='Retirada'?`
  <div style="background:linear-gradient(135deg,#FAE8E6,#FEF3C7);border-radius:var(--r);padding:14px;border:1px solid #FCD34D;margin-bottom:8px;">
    <div style="font-size:12px;font-weight:700;color:#92400E;margin-bottom:10px;">\uD83D\uDCE6 Como o cliente quer pagar?</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px;">
      ${[
        {k:'pago', l:'\u2705 Pago', sub:'j\u00E1 pagou tudo agora'},
        {k:'total_retirada', l:'\uD83C\uDFEA Total na retirada', sub:'paga tudo ao retirar'},
        {k:'parcial', l:'\uD83D\uDCB3 50% agora + 50% depois', sub:'parte agora, parte na retirada'},
      ].map(o => {
        const sel = PDV.pickupPayMode === o.k;
        return `<button type="button" data-pickup-mode="${o.k}" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:64px;border:1.5px solid ${sel?'#B45309':'#E5E7EB'};background:${sel?'#FEF3C7':'#fff'};border-radius:8px;cursor:pointer;padding:6px;text-align:center;">
          <span style="font-size:12px;font-weight:${sel?'700':'600'};color:${sel?'#7C2D12':'#374151'};">${o.l}</span>
          <span style="font-size:10px;color:#6B7280;">${o.sub}</span>
        </button>`;
      }).join('')}
    </div>
    ${PDV.pickupPayMode === 'pago' ? `
      <div style="margin-top:8px;background:#DCFCE7;border:1px solid #86EFAC;border-radius:8px;padding:8px 12px;font-size:12px;color:#065F46;font-weight:700;">
        \u2705 Pago Total \u2014 pedido ser\u00E1 dado baixa como <strong>Aprovado</strong>
      </div>
    ` : ''}
    ${PDV.pickupPayMode === 'total_retirada' ? `
      <div style="margin-top:8px;background:#fff;border-radius:8px;padding:10px 12px;font-size:11px;color:var(--ink2);">
        \uD83C\uDFEA Cliente vai pagar <strong>${$c(total)}</strong> ao retirar. Pedido fica como <strong>Ag. Pagamento na Retirada</strong>.
      </div>
    ` : ''}
    ${PDV.pickupPayMode === 'parcial' ? (() => {
      // Marcia (09/jun/2026): 2 ajustes:
      //  a) Auto-preenche o metodo parcial com a forma de pagamento
      //     ja escolhida em cima (se for Pix ou Link).
      //  b) Auto-preenche o valor pago em 50% se estiver vazio
      //     (antes ficava undefined no state e bloqueava finalizar).
      if (!PDV.pickupParcialMethod && (PDV.payment === 'Pix' || PDV.payment === 'Link')) {
        PDV.pickupParcialMethod = PDV.payment;
      }
      if ((PDV.pickupParcialPago === undefined || PDV.pickupParcialPago === null || PDV.pickupParcialPago === '') && total > 0) {
        PDV.pickupParcialPago = (total/2).toFixed(2);
      }
      return `
      <div style="margin-top:8px;background:#fff;border-radius:8px;padding:12px;">
        <div style="font-size:11px;font-weight:600;color:var(--ink);margin-bottom:8px;">\uD83D\uDCB3 Pagamento agora \u2014 escolher m\u00E9todo:</div>
        <div style="display:flex;gap:6px;margin-bottom:10px;">
          <button type="button" data-pickup-parcial-method="Pix" class="btn btn-sm ${PDV.pickupParcialMethod==='Pix'?'btn-green':'btn-ghost'}" style="flex:1;justify-content:center;padding:8px;">\uD83D\uDCF1 Pix</button>
          <button type="button" data-pickup-parcial-method="Link" class="btn btn-sm ${PDV.pickupParcialMethod==='Link'?'btn-green':'btn-ghost'}" style="flex:1;justify-content:center;padding:8px;">\uD83D\uDD17 Link</button>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <label style="font-size:11px;font-weight:600;color:var(--ink);">Valor pago agora:</label>
          <div style="display:flex;align-items:center;gap:4px;flex:1;min-width:140px;">
            <span style="font-size:12px;color:var(--muted);">R$</span>
            <input type="number" step="0.01" min="0" max="${total}" id="pdv-pickup-parcial-amt" value="${PDV.pickupParcialPago||(total/2).toFixed(2)}" placeholder="${(total/2).toFixed(2)}"
              style="flex:1;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:13px;font-weight:600;color:var(--rose);"/>
          </div>
          <button type="button" id="pdv-pickup-parcial-50" class="btn btn-ghost btn-xs" style="padding:6px 10px;font-size:11px;" title="Define 50%">50%</button>
        </div>
        ${(() => {
          const pago = parseFloat(PDV.pickupParcialPago) || (total/2);
          const resta = Math.max(0, total - pago);
          const valido = pago > 0 && pago < total;
          return `
            <div style="background:${valido?'#F0FDF4':'#FEF3C7'};border-radius:6px;padding:8px 10px;font-size:11px;color:${valido?'#065F46':'#92400E'};font-weight:600;">
              ${valido
                ? `\uD83D\uDCB0 <strong>${$c(pago)}</strong> agora via ${PDV.pickupParcialMethod||'?'} \u00B7 \uD83C\uDFEA <strong>${$c(resta)}</strong> ao retirar`
                : `\u26A0\uFE0F Valor pago agora deve ser maior que 0 e menor que o total (${$c(total)})`}
            </div>
          `;
        })()}
        ${!PDV.pickupParcialMethod?`<div style="margin-top:6px;font-size:11px;color:#92400E;">\u26A0\uFE0F Selecione Pix ou Link para o pagamento agora</div>`:''}
      </div>
    `;
    })() : ''}
    ${!PDV.pickupPayMode?`<div style="margin-top:6px;font-size:11px;color:#92400E;font-weight:500;">\u26A0\uFE0F Escolha como o cliente vai pagar</div>`:''}
  </div>`:''}

  ${PDV.payment==='Pagar na Entrega'?`
  <div style="background:var(--gold-l);border-radius:var(--r);padding:14px;border:1px solid rgba(183,134,15,.2);margin-bottom:8px;">
    <div style="font-size:12px;font-weight:600;color:var(--gold);margin-bottom:10px;">\uD83D\uDCB0 Como o cliente vai pagar na entrega?</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn btn-sm ${PDV.paymentOnDelivery==='Dinheiro'?'btn-green':'btn-ghost'}" data-pod="Dinheiro" style="flex:1;justify-content:center;padding:10px;">
        \uD83D\uDCB5 Dinheiro
      </button>
      <button class="btn btn-sm ${PDV.paymentOnDelivery==='Levar Maquineta'?'btn-green':'btn-ghost'}" data-pod="Levar Maquineta" style="flex:1;justify-content:center;padding:10px;">
        \uD83D\uDCB3 Levar Maquineta
      </button>
    </div>
    ${PDV.paymentOnDelivery==='Dinheiro'?`
    <div style="margin-top:8px;background:#fff;border-radius:8px;padding:10px 12px;">
      <div style="font-size:11px;color:var(--ink2);margin-bottom:8px;">
        \uD83D\uDCB5 Entregador cobrar\u00E1 <strong>${$c(total)}</strong> em dinheiro.
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <label style="font-size:11px;font-weight:600;color:var(--ink);">Troco para:</label>
        <div style="display:flex;align-items:center;gap:4px;flex:1;min-width:140px;">
          <span style="font-size:12px;color:var(--muted);">R$</span>
          <input type="number" step="0.01" min="0" id="pdv-troco-para" value="${PDV.trocoPara||''}" placeholder="Ex: 100.00"
            style="flex:1;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:13px;"/>
        </div>
        <button type="button" id="pdv-troco-sem" class="btn btn-ghost btn-xs" style="padding:6px 10px;font-size:11px;">Sem troco</button>
      </div>
      ${PDV.trocoPara && parseFloat(PDV.trocoPara) > total ? `
      <div style="margin-top:8px;background:var(--leaf-l);border-radius:6px;padding:6px 10px;font-size:11px;color:var(--leaf);font-weight:600;">
        💰 Levar <strong>${$c(parseFloat(PDV.trocoPara) - total)}</strong> de troco
      </div>` : (PDV.trocoPara && parseFloat(PDV.trocoPara) <= total ? `
      <div style="margin-top:8px;background:#FFF8E1;border-radius:6px;padding:6px 10px;font-size:11px;color:#92400E;">
        ⚠️ Valor do troco menor/igual ao total — verifique.
      </div>` : '')}
    </div>`:''}
    ${PDV.paymentOnDelivery==='Levar Maquineta'?`
    <div style="margin-top:8px;background:#fff;border-radius:8px;padding:8px 10px;font-size:11px;color:var(--ink2);">
      \uD83D\uDCB3 Entregador deve levar a maquineta \u2014 D\u00E9bito, Cr\u00E9dito ou Pix. Valor: <strong>${$c(total)}</strong>
    </div>`:''}
    ${!PDV.paymentOnDelivery?`<div style="margin-top:8px;font-size:11px;color:var(--gold);font-weight:500;">\u26A0\uFE0F Selecione como o entregador vai cobrar</div>`:''}
  </div>`:''}

  <hr/>
  <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-bottom:4px"><span>Subtotal</span><span>${$c(sub)}</span></div>
  ${PDV.discount>0?`<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--leaf);margin-bottom:4px"><span>\uD83D\uDFE2 Desconto</span><span>\u2212${$c(PDV.discount)}</span></div>`:''}
  ${_credLinha}
  ${PDV.surcharge>0?`<div style="display:flex;justify-content:space-between;font-size:12px;color:#B45309;margin-bottom:4px"><span>\uD83D\uDD34 Acr\u00E9scimo</span><span>+${$c(PDV.surcharge)}</span></div>`:''}
  ${deliveryFee>0?`<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--gold);margin-bottom:4px"><span>\uD83D\uDE9A Taxa entrega</span><span>+${$c(deliveryFee)}</span></div>`:''}
  <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:700;color:var(--rose);margin-bottom:12px"><span>Total</span><span>${$c(total)}</span></div>
  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:#EFF6FF;border:1.5px solid #93C5FD;border-radius:10px;padding:9px 12px;margin-bottom:10px;">
    <div style="font-size:13px;color:#1E3A8A;">👤 Venda de: <b id="pdv-venda-de" style="font-size:15px;">${esc(_vendaDe())}</b></div>
    <button type="button" class="btn btn-ghost btn-sm" onclick="pdvTrocarVendedora()">Trocar</button>
  </div>
  <button type="button" class="btn btn-primary" id="btn-fin" onclick="finalizePDV()" style="width:100%;justify-content:center;padding:11px;font-size:13px">\u2705 Finalizar \u2014 ${$c(total)}</button>

  <!-- RASCUNHO: agora é o botão flutuante 💾 no canto (Marcia 02/dez) -->
</div>
</div>
</div>
</div>${_fxFecha}
<button type="button" class="pdv-fab" onclick="salvarRascunhoPDV()" title="Salvar rascunho — limpa a tela e guarda o pedido numa abinha que todas as atendentes veem (1 por pessoa)" aria-label="Salvar rascunho"><span class="pdv-fab-ic">💾</span><span class="pdv-fab-l">Salvar rascunho</span></button>
${abasRascunhoHTML()}
<style>
/* ── modo "Ver tudo" ── */
.pdv-fichas-bar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:12px;}
.pdv-fmodo{margin-left:auto;border:1.5px solid var(--border);background:#fff;color:var(--ink2);font-size:12px;font-weight:700;cursor:pointer;border-radius:999px;padding:8px 15px;font-family:inherit;transition:all .2s;}
.pdv-fmodo:hover{border-color:var(--rose);color:var(--rose);}
/* ── modo fichas: layout novo (Marcia 02/dez) ── */
.pdv-fx{max-width:1180px;margin:0 auto;padding-bottom:28px;}
.pdv-fx-top{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;}
.pdv-fx-kicker{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--rose);font-weight:800;}
.pdv-fx-h1{font-family:'Playfair Display',serif;font-size:27px;color:var(--ink);line-height:1.15;}
.pdv-fsteps{list-style:none;display:flex;margin:0 0 18px;padding:18px 14px 14px;background:#fff;border:1px solid var(--border);border-radius:20px;box-shadow:var(--shadow);}
.pdv-fsteps li{flex:1;position:relative;display:flex;justify-content:center;min-width:0;}
.pdv-fsteps li:not(:first-child)::before{content:'';position:absolute;top:19px;left:calc(-50% + 26px);right:calc(50% + 26px);height:3px;border-radius:3px;background:var(--border);transition:background .3s;}
.pdv-fsteps li:has(.feito)::before,.pdv-fsteps li:has(.on)::before{background:var(--leaf);}
.pdv-fpasso{display:flex;flex-direction:column;align-items:center;gap:8px;background:none;border:none;cursor:pointer;padding:0 4px;font-family:inherit;min-width:0;}
.pdv-fpasso-n{width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:15px;background:#fff;border:2px solid var(--border);color:var(--muted);transition:all .25s;position:relative;z-index:1;}
.pdv-fpasso-n::after{content:attr(data-n);}
.pdv-fpasso-l{font-size:12.5px;font-weight:700;color:var(--muted);text-align:center;line-height:1.25;}
.pdv-fpasso:hover .pdv-fpasso-n{border-color:var(--rose);color:var(--rose);}
.pdv-fpasso.on .pdv-fpasso-n{background:var(--rose);border-color:var(--rose);color:#fff;box-shadow:0 0 0 6px var(--rose-l);}
.pdv-fpasso.on .pdv-fpasso-l{color:var(--rose);}
.pdv-fpasso.feito .pdv-fpasso-n{background:var(--leaf);border-color:var(--leaf);color:#fff;}
.pdv-fpasso.feito .pdv-fpasso-n::after{content:'✓';font-size:17px;}
.pdv-fpasso.feito .pdv-fpasso-l{color:var(--leaf);}
.pdv-fx-body{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px;align-items:start;}
.pdv-fx-main{background:#fff;border:1px solid var(--border);border-radius:24px;box-shadow:0 12px 32px rgba(200,115,106,.10);padding:26px 30px 0;min-width:0;}
.pdv-fx-head{display:flex;gap:16px;align-items:center;}
.pdv-fx-ic{width:58px;height:58px;border-radius:18px;background:linear-gradient(135deg,var(--petal),var(--rose-l));display:flex;align-items:center;justify-content:center;font-size:28px;flex-shrink:0;}
.pdv-fx-k{font-size:11px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--rose);}
.pdv-fx-t{font-family:'Playfair Display',serif;font-size:25px;font-weight:700;margin:2px 0 3px;color:var(--ink);line-height:1.2;}
.pdv-fx-s{font-size:13.5px;color:var(--muted);line-height:1.5;margin:0;}
.pdv-fx-prog{height:4px;background:var(--petal);border-radius:4px;margin:20px 0 24px;overflow:hidden;}
.pdv-fx-prog span{display:block;height:100%;background:linear-gradient(90deg,var(--rose),var(--pink-menu,#E8917A));border-radius:4px;transition:width .35s;}
.pdv-grid.fichas{display:block !important;max-width:none;margin:0;}
.pdv-grid.fichas [data-ficha]{display:none;}
.pdv-grid.fichas[data-f="1"] [data-ficha="1"],.pdv-grid.fichas[data-f="2"] [data-ficha="2"],.pdv-grid.fichas[data-f="3"] [data-ficha="3"],.pdv-grid.fichas[data-f="4"] [data-ficha="4"],.pdv-grid.fichas[data-f="5"] [data-ficha="5"]{display:block;animation:pdvFxIn .28s ease;}
.pdv-grid.fichas[data-f="1"] .pdv-col-dir,.pdv-grid.fichas[data-f="3"] .pdv-col-dir,.pdv-grid.fichas[data-f="2"] .pdv-col-esq,.pdv-grid.fichas[data-f="4"] .pdv-col-esq,.pdv-grid.fichas[data-f="5"] .pdv-col-esq{display:none;}
.pdv-grid.fichas .pdv-hr-f{display:none;}
@keyframes pdvFxIn{from{opacity:0;transform:translateY(6px);}to{opacity:1;transform:none;}}
/* os cartões antigos viram parte do card grande da ficha */
.pdv-grid.fichas>.pdv-col-esq>[data-ficha]>.card,.pdv-grid.fichas>.pdv-col-dir>.card{background:none;border:none;box-shadow:none;padding:0;margin:0 0 6px;}
.pdv-grid.fichas>.pdv-col-dir>.card>.card-title,.pdv-grid.fichas>.pdv-col-esq>[data-ficha="1"]>.card>.card-title{display:none;}
.pdv-grid.fichas .fg{margin-bottom:16px;}
.pdv-grid.fichas .fl{font-size:12.5px;font-weight:700;color:var(--ink2);margin-bottom:6px;}
.pdv-grid.fichas .fi{padding:11px 14px;font-size:14px;border-radius:12px;border:1.5px solid var(--border);background:#FFFCFB;}
.pdv-grid.fichas .fi:focus{border-color:var(--rose);background:#fff;box-shadow:0 0 0 4px var(--rose-l);}
.pdv-grid.fichas .fr2,.pdv-grid.fichas .fr3{gap:14px;}
.pdv-grid.fichas hr{border:none;border-top:1.5px dashed var(--border);margin:20px 0;}
.pdv-fichas-nav{display:flex;justify-content:space-between;gap:10px;margin:26px -30px 0;padding:16px 30px;border-top:1px solid var(--border);background:#fff;border-radius:0 0 24px 24px;position:sticky;bottom:0;z-index:5;}
.pdv-fichas-nav .btn{padding:13px 24px;font-size:14px;font-weight:700;border-radius:14px;}
.pdv-fx-next{box-shadow:0 8px 18px rgba(200,115,106,.35);}
.pdv-fx-prev{border:1.5px solid var(--border);background:#fff;color:var(--ink2);}
/* resumo do pedido */
.pdv-fx-resumo{position:sticky;top:16px;background:#fff;border:1px solid var(--border);border-radius:22px;box-shadow:var(--shadow);overflow:hidden;}
.pdv-rs-h{padding:16px 18px 13px;background:linear-gradient(135deg,var(--petal),#fff);border-bottom:1px solid var(--border);display:flex;align-items:baseline;justify-content:space-between;gap:8px;}
.pdv-rs-h b{font-family:'Playfair Display',serif;font-size:17px;color:var(--ink);}
.pdv-rs-h span{font-size:11px;color:var(--muted);font-weight:700;}
.pdv-rs-row{display:flex;gap:12px;padding:12px 18px;border:none;border-bottom:1px solid #F5ECEA;cursor:pointer;align-items:flex-start;width:100%;background:none;text-align:left;font-family:inherit;transition:background .15s;}
.pdv-rs-row:hover{background:var(--cream);}
.pdv-rs-row.atual{background:var(--petal);box-shadow:inset 3px 0 0 var(--rose);}
.pdv-rs-ic{width:32px;height:32px;border-radius:10px;background:var(--cream);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:15px;flex-shrink:0;}
.pdv-rs-row.ok .pdv-rs-ic{background:var(--leaf-l);border-color:transparent;}
.pdv-rs-tx{min-width:0;flex:1;}
.pdv-rs-lb{font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);font-weight:800;display:flex;justify-content:space-between;gap:6px;}
.pdv-rs-row.ok .pdv-rs-lb::after{content:'✓';color:var(--leaf);font-size:12px;}
.pdv-rs-v{font-size:13px;color:var(--ink);font-weight:600;line-height:1.4;overflow-wrap:anywhere;margin-top:1px;}
.pdv-rs-v small{display:block;font-size:11.5px;color:var(--muted);font-weight:500;}
.pdv-rs-v.vazio{color:#C4ACA4;font-weight:500;font-style:italic;}
.pdv-rs-tot{padding:16px 18px 18px;display:flex;justify-content:space-between;align-items:baseline;background:var(--cream);}
.pdv-rs-tot span{font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--ink2);}
.pdv-rs-tot b{font-size:24px;color:var(--rose);font-weight:800;}
.pdv-rs-mini{display:none;}
/* botão flutuante "Salvar rascunho" (todas as fichas e no Ver tudo) */
.pdv-fab{position:fixed;right:24px;bottom:24px;z-index:9995;height:58px;min-width:58px;border-radius:29px;border:none;background:var(--rose);color:#fff;display:flex;align-items:center;justify-content:center;padding:0 16px;box-shadow:0 10px 24px rgba(200,115,106,.45),0 2px 6px rgba(0,0,0,.12);cursor:pointer;font-family:inherit;transition:transform .2s,background .2s,box-shadow .2s;}
.pdv-fab:hover{transform:translateY(-2px);background:var(--rose-d);box-shadow:0 14px 28px rgba(200,115,106,.5),0 2px 6px rgba(0,0,0,.12);}
.pdv-fab:active{transform:scale(.96);}
.pdv-fab-ic{font-size:24px;line-height:1;}
.pdv-fab-l{max-width:0;opacity:0;overflow:hidden;white-space:nowrap;font-weight:700;font-size:13.5px;transition:max-width .25s,opacity .2s,margin .25s;}
.pdv-fab:hover .pdv-fab-l,.pdv-fab:focus-visible .pdv-fab-l{max-width:170px;opacity:1;margin-left:9px;}
/* abinhas dos rascunhos: à esquerda do botão flutuante */
.pdv-rasc-abas{position:fixed;bottom:0;right:100px;z-index:9990;display:flex;gap:6px;max-width:calc(100vw - 120px);}
.pdv-rasc-aba{display:flex;align-items:center;gap:8px;background:#fff;border:1.5px solid var(--rose);border-bottom:none;border-radius:12px 12px 0 0;padding:9px 11px;font-size:12px;font-weight:700;color:var(--rose);cursor:pointer;box-shadow:0 -4px 14px rgba(0,0,0,.08);max-width:220px;min-width:0;}
.pdv-rasc-aba:hover{background:var(--petal);}
.pdv-grid.fichas .pdv-so-vertudo{display:none !important;}
.pdv-modo-seg{display:inline-flex;background:#F1F5F9;border-radius:999px;padding:3px;gap:2px;}
.pdv-modo-seg button{border:none;background:transparent;border-radius:999px;padding:7px 14px;font-size:12.5px;font-weight:800;color:#475569;cursor:pointer;white-space:nowrap;}
.pdv-modo-seg button.on{background:#fff;color:var(--rose,#b83260);box-shadow:0 1px 4px rgba(0,0,0,.12);}
@media(max-width:560px){.pdv-modo-seg button{padding:6px 9px;font-size:11.5px;}}
.pdv-rs-copiar{display:block;width:calc(100% - 24px);margin:8px 12px 0;border:1.5px solid var(--rose,#b83260);background:#fff;color:var(--rose,#b83260);border-radius:10px;padding:9px;font-weight:800;font-size:12.5px;cursor:pointer;}
.pdv-rs-copiar:disabled{opacity:.45;cursor:not-allowed;}
.pdv-rs-acoes{margin:10px 12px 12px;padding-top:10px;border-top:1px dashed var(--border,#e5e7eb);display:grid;gap:6px;}
.pdv-rs-acoes-h{font-size:11px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;}
.pdv-rs-acoes button{border:1px solid var(--border,#e5e7eb);background:#fff;border-radius:9px;padding:8px 10px;font-size:12.5px;font-weight:700;text-align:left;cursor:pointer;}
.pdv-rs-acoes button:hover:not(:disabled){border-color:var(--rose,#b83260);color:var(--rose,#b83260);}
.pdv-rs-acoes button:disabled{opacity:.55;cursor:not-allowed;} .pdv-rs-acoes small{font-size:10px;font-weight:700;background:#F1F5F9;border-radius:999px;padding:1px 7px;margin-left:4px;}
.pdv-grade{margin:4px 0 12px;}
.pdv-grade-cats{display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;scrollbar-width:thin;}
.pdv-grade-cats button{flex-shrink:0;border:1.5px solid var(--border,#e5e7eb);background:#fff;border-radius:999px;padding:5px 11px;font-size:12px;font-weight:700;color:#475569;cursor:pointer;white-space:nowrap;}
.pdv-grade-cats button.on{border-color:var(--rose,#b83260);background:#FDF2F8;color:var(--rose,#b83260);}
.pdv-grade-busca{margin:6px 0 8px;}
.pdv-grade-lista{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;}
@media(max-width:420px){.pdv-grade-lista{grid-template-columns:repeat(2,minmax(0,1fr));}}
.pdv-grade-item{display:flex;flex-direction:column;align-items:stretch;gap:3px;border:1px solid var(--border,#e5e7eb);background:#fff;border-radius:12px;padding:6px;cursor:pointer;text-align:left;transition:border-color .15s,box-shadow .15s;}
.pdv-grade-item:hover{border-color:var(--rose,#b83260);box-shadow:0 4px 14px rgba(184,50,96,.12);}
.pdv-grade-item img{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:8px;background:#F8FAFC;}
.pdv-grade-item .nm{font-size:11.5px;font-weight:700;line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.5em;}
.pdv-grade-item .pr{font-size:12px;font-weight:800;color:var(--rose,#b83260);} .pdv-grade-item .pr s{color:var(--muted);font-weight:600;font-size:10.5px;}
.pdv-grade-item .add{font-size:10.5px;font-weight:800;color:#15803D;}
.pdv-rasc-aba span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.pdv-rasc-aba button{border:none;background:#FEE2E2;color:#991B1B;border-radius:6px;width:20px;height:20px;font-size:11px;cursor:pointer;flex-shrink:0;}
/* tela média/estreita: resumo vira barra compacta no rodapé */
@media (max-width:1100px){
  .pdv-fx-body{grid-template-columns:1fr;}
  .pdv-fx{padding-bottom:80px;}
  .pdv-fx-resumo{position:fixed;left:0;right:0;bottom:0;top:auto;border-radius:18px 18px 0 0;border-bottom:none;z-index:9980;box-shadow:0 -8px 24px rgba(0,0,0,.10);}
  .pdv-fx-resumo .pdv-rs-full{display:none;}
  .pdv-rs-mini{display:flex;align-items:center;gap:10px;padding:10px 16px;min-height:56px;}
  .pdv-rs-mini-tx{flex:1;min-width:0;font-size:12.5px;color:var(--ink2);line-height:1.35;}
  .pdv-rs-mini-tx b{color:var(--ink);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13.5px;}
  .pdv-rs-mini-tot{text-align:right;flex-shrink:0;padding-right:70px;}
  .pdv-rs-mini-tot small{display:block;font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);}
  .pdv-rs-mini-tot b{font-size:18px;color:var(--rose);font-weight:800;}
  .pdv-fx ~ .pdv-fab{bottom:6px;right:14px;height:50px;min-width:50px;border-radius:25px;}
  .pdv-fx ~ .pdv-rasc-abas{bottom:56px;right:auto;left:12px;}
  .pdv-fichas-nav{position:static;}
}
/* celular: a barra de atalhos do app (mob-nav, ~62px) fica embaixo de tudo */
@media (max-width:768px){
  .pdv-fx{padding-bottom:140px;}
  .pdv-fx-resumo{bottom:calc(62px + env(safe-area-inset-bottom));}
  .pdv-fx ~ .pdv-fab{bottom:calc(68px + env(safe-area-inset-bottom));}
  .pdv-fx ~ .pdv-rasc-abas{bottom:calc(118px + env(safe-area-inset-bottom));}
  .pdv-fab{bottom:calc(76px + env(safe-area-inset-bottom));right:14px;}
  .pdv-rasc-abas{bottom:calc(62px + env(safe-area-inset-bottom));right:80px;left:8px;max-width:none;justify-content:flex-end;}
  .pdv-fab-l{display:none;}
  .pdv-fx-top{margin-bottom:10px;}
  .pdv-fx-h1{font-size:21px;}
  .pdv-fsteps{padding:14px 6px 12px;border-radius:16px;margin-bottom:12px;}
  .pdv-fpasso-l{display:none;}
  .pdv-fpasso-n{width:34px;height:34px;font-size:14px;}
  .pdv-fsteps li:not(:first-child)::before{top:16px;left:calc(-50% + 22px);right:calc(50% + 22px);}
  .pdv-fx-main{padding:18px 16px 0;border-radius:18px;}
  .pdv-fx-ic{width:46px;height:46px;font-size:23px;border-radius:14px;}
  .pdv-fx-t{font-size:20px;}
  .pdv-fx-s{font-size:12.5px;}
  .pdv-fx-prog{margin:14px 0 18px;}
  .pdv-fichas-nav{margin:20px -16px 0;padding:12px 16px;border-radius:0 0 18px 18px;}
  .pdv-fichas-nav .btn{flex:1;justify-content:center;padding:12px 10px;font-size:13.5px;}
  .pdv-fx-nl{display:none;}
}
</style>`;
}
// Troca de ficha sem re-renderizar (rápido e não perde o que está sendo digitado).
window.pdvFicha = (n) => {
  n = Math.min(5, Math.max(1, Number(n) || 1)); PDV._ficha = n;
  const g = document.querySelector('.pdv-grid'); if (!g) return;
  g.dataset.f = String(n);
  document.querySelectorAll('[data-fpasso]').forEach(b => { const k = Number(b.dataset.fpasso); b.classList.toggle('on', k === n); b.classList.toggle('feito', k < n); });
  const NOMES = { 1: '👤 Cliente', 2: '📅 Entrega', 3: '🛒 Produtos', 4: '💐 Destinatário e cartão', 5: '💳 Pagamento' };
  const pv = document.querySelector('[data-fprev]'), nx = document.querySelector('[data-fnext]'), nl = document.querySelector('[data-fnext-l]');
  if (pv) pv.style.visibility = n === 1 ? 'hidden' : 'visible';
  if (nx) nx.style.visibility = n === 5 ? 'hidden' : 'visible';
  if (nl) nl.textContent = NOMES[n + 1] || '';
  // Cabeçalho da ficha + barra de progresso + resumo lateral
  const info = _FICHA_INFO[n], set = (sel, v) => { const el = document.querySelector(sel); if (el) el.textContent = v; };
  set('[data-fx-ic]', info.ic); set('[data-fx-t]', info.t); set('[data-fx-s]', info.s); set('[data-fx-k]', `Passo ${n} de 5`);
  const pr = document.querySelector('[data-fx-prog]'); if (pr) pr.style.width = (n * 20) + '%';
  const fx = document.querySelector('.pdv-fx'); if (fx) fx.dataset.fx = String(n);
  _pdvResumoFxAtualiza();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  setTimeout(() => { const el = g.querySelector(`[data-ficha="${n}"] input:not([type=hidden]):not([disabled]), [data-ficha="${n}"] select, [data-ficha="${n}"] textarea`); if (n !== 3 && el && !el.value) try { el.focus({ preventScroll: true }); } catch (_) {} }, 50); // Produtos: mostra a grade primeiro, sem abrir a busca
};
window.pdvModoFichas = (on) => { try { localStorage.setItem('fv_pdv_fichas', on ? '1' : '0'); } catch (_) {} _rerender(); };

// ── Finalizar PDV ────────────────────────────────────────────
export async function finalizePDV(){
  // Rastreia cliques impacientes (mais de 3x em 10s = alerta).
  import('../services/colabAlerts.js').then(m => m.trackImpatientClick?.('Finalizar Pedido (PDV)')).catch(()=>{});
  if(_pdvLock) return toast('\u23F3 Processando pedido, aguarde...');

  // LOCK CROSS-TAB via localStorage \u2014 bloqueia se OUTRA aba/maquina
  // tentou finalizar o mesmo cliente+total nos ultimos 30s.
  // Resolve duplicacao por:
  //  - Double-click ou double-tap em touchscreen
  //  - 2 vendedoras logadas na mesma conta
  //  - Sistema travou, vendedora abriu nova aba
  let _lockKey = '';
  try {
    const phone = String(PDV.clientPhone||'').replace(/\D/g,'');
    const sub = PDV.cart.reduce((s,i)=>s+i.price*i.qty,0);
    const total = sub + (PDV.type==='Delivery'?(PDV.deliveryFee||0):0) - (PDV.discount||0) + (PDV.surcharge||0);
    if (phone && total > 0) {
      // Marcia (02/jun/2026): chave inclui hash do carrinho \u2014 antes
      // 2 pedidos DIFERENTES com mesmo total pra mesma cliente colidiam.
      const cartSig = PDV.cart.slice().sort((a,b)=>String(a.id).localeCompare(String(b.id)))
        .map(i => `${i.id}:${i.qty}:${i.colorName||''}`).join('|').slice(0, 80);
      _lockKey = 'fv_pdv_lock_' + phone + '_' + total.toFixed(2) + '_' + cartSig;
      const lockUntil = parseInt(localStorage.getItem(_lockKey) || '0', 10);
      if (lockUntil > Date.now()) {
        const secs = Math.ceil((lockUntil - Date.now()) / 1000);
        return toast('\u23F3 Esse mesmo pedido ja esta sendo finalizado. Aguarde '+secs+'s...', true);
      }
      try { localStorage.setItem(_lockKey, String(Date.now() + 30000)); }
      catch(_) { /* quota — segue sem lock cross-tab */ }
    }
  } catch(_) {}

  _pdvLock = true;
  const btn = document.getElementById('btn-fin');
  if(btn){ btn.disabled=true; btn.textContent='\u23F3 Finalizando...'; }

  // Marcia (02/jun/2026): LIMPEZA PREVENTIVA antes de finalizar.
  // Em pico de Namorados (350 ped/dia) caches enchiam o localStorage
  // ANTES do POST do pedido \u2014 entao a quota era atingida na escrita
  // do proprio orderId/notificacao, ANTES do request, e o usuario
  // via 'erro ao finalizar' SEM o pedido ter sido criado.
  // Agora: checa uso e limpa proativamente se >70% do limite estimado.
  try {
    let usedKB = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const v = localStorage.getItem(k) || '';
      usedKB += (k.length + v.length) * 2 / 1024; // UTF-16
    }
    if (usedKB > 3500) { // > ~3.5MB de ~5MB tipico = perto do limite
      const { emergencyCleanup } = await import('../utils/safeStorage.js');
      const result = emergencyCleanup();
      console.warn('[PDV] limpeza preventiva (' + Math.round(usedKB) + 'KB usado)', result);
    }
  } catch(_) {}

  // Flag: o POST foi enviado (e portanto o pedido foi criado no servidor)?
  // Usado pelo handler de erro pra decidir entre 'erro real' vs 'falha pos-POST'
  let _postSent = false;
  try{
    await _finalizePDV({
      onPostSent: () => { _postSent = true; },
    });
  }catch(e){
    const msg = e?.message || '';
    const isQuotaErr = e?.name === 'QuotaExceededError'
                    || /exceeded.*quota|quota.*exceeded|setItem.*Storage/i.test(msg);
    if (isQuotaErr) {
      // Quota acontece tipicamente APOS POST suceder. Limpa lixo.
      console.warn('[PDV] Quota error \u2014 limpando cache');
      try {
        const { emergencyCleanup } = await import('../utils/safeStorage.js');
        emergencyCleanup();
      } catch(_){}
      if (_postSent) {
        toast('\u2705 Pedido criado! (cache local limpo automaticamente)');
      } else {
        // POST nao saiu ainda \u2014 pedido NAO foi criado, avisa pra tentar de novo
        toast('\u26A0\uFE0F Cache estava cheio \u2014 limpei agora. Clique em Finalizar novamente.', true);
      }
    } else if (_postSent) {
      // POST saiu mas algo deu errado depois (provavelmente local). Pedido criado.
      console.warn('[PDV] Erro pos-POST (pedido ja criado):', e);
      toast('\u2705 Pedido criado! (houve um erro pos-salvamento, mas o pedido esta no sistema)');
    } else {
      toast('\u274C Erro ao finalizar: '+(msg||'Tente novamente'), true);
      console.error('[PDV] Erro ao finalizar:', e);
    }
  }finally{
    _pdvLock = false;
    if(btn){ btn.disabled=false; btn.textContent='\u2705 Finalizar Pedido'; }
    // Limpa o lock cross-tab (o pedido ja foi processado pelo servidor)
    if (_lockKey) {
      try { localStorage.removeItem(_lockKey); } catch(_) {}
    }
  }
}

// 👤 De quem é a venda, em destaque antes de finalizar (Marcia 17/dez: lançavam
// no próprio nome sem perceber, porque o PDV já vem com quem está logada).
const _vendaDe = () => String(PDV.vendedorNome || S.user?.name || S.user?.nome || '—').replace(/\s*\(voc[eê]\)\s*$/i, '');
window.pdvTrocarVendedora = () => _irAoCampo('#pdv-vendedor');
document.addEventListener('change', (e) => {
  if (e.target?.id === 'pdv-vendedor') setTimeout(() => { const el = document.getElementById('pdv-venda-de'); if (el) el.textContent = _vendaDe(); }, 0);
});

// Falta um dado: abre a ficha em que o campo está, rola até ele e destaca em
// vermelho (Marcia 16/dez). Recebe seletores em ordem de preferência.
function _irAoCampo(...seletores) {
  const achar = () => seletores.map(s => document.querySelector(s)).find(Boolean);
  let el = achar();
  if (!el) return;
  const ficha = Number(el.closest('[data-ficha]')?.dataset.ficha) || 0;
  const grade = el.closest('.pdv-grid.fichas');
  if (ficha && grade && grade.dataset.f !== String(ficha)) window.pdvFicha(ficha);
  // depois do foco automático da troca de ficha (50 ms)
  setTimeout(() => {
    el = achar(); // a tela pode ter sido redesenhada
    if (!el) return;
    try { el.focus({ preventScroll: true }); } catch (_) {}
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const antes = el.style.boxShadow;
    el.style.boxShadow = '0 0 0 4px rgba(220,38,38,.45)';
    setTimeout(() => { el.style.boxShadow = antes; }, 4000);
  }, 120);
}

export async function _finalizePDV(opts = {}){
  // Kit pronto sem itens não baixaria nada do estoque.
  { const k = PDV.cart.find(i => i.kitPronto && !i.componentes?.length);
    if (k) { document.querySelector(`[data-pdv-kit-itens="${k.id}"]`)?.scrollIntoView({ block: 'center' }); return toast('❌ Marque os itens que estão dentro do kit à pronta entrega', true); } }
  if(!PDV.cart.length) { _irAoCampo('#pdv-prod-search'); return toast('\u274C Adicione produtos', true); }
  try { _ffAjustarPrecos(); _ffSyncBrinde(); } catch (_) {}
  // Brinde no carrinho \u2192 anota nas observa\u00E7\u00F5es (o pedido entra com a barrinha rosa).
  { const br = (PDV.cart || []).filter(i => i.brindeFF).map(i => String(i.name || '').replace('\uD83C\uDF81 Brinde Flower Friday \u2014 ', ''));
    if (br.length) { const nota = '\uD83C\uDF81 BRINDE FLOWER FRIDAY: ' + br.join(' + '); if (!String(PDV.notes || '').includes('BRINDE FLOWER FRIDAY')) PDV.notes = PDV.notes ? PDV.notes + ' \u00B7 ' + nota : nota; } }
  // Polaroid / trilho: bloqueia se faltar foto (qty \u00D7 fotos por unidade)
  // Combos com fotos: garante a lista antes de conferir (no máximo 4 s, pra não travar a venda).
  await Promise.race([carregarFotosCombo(), new Promise(r => setTimeout(r, 4000))]);
  for (const it of PDV.cart) {
    const { precisa, porUni } = _pdvFotoInfo(it);
    if (precisa && !it.brindeFF) {
      const need = it.qty * porUni;
      const fotos = (it.userPhotos || []).filter(p => typeof p === 'string' && p.startsWith('data:'));
      if (fotos.length < need) {
        _irAoCampo(`label:has([data-pdv-polaroid-file="${it.id}"])`);
        return toast(`\u274C Faltam fotos pra "${it.name}" (${fotos.length}/${need}). Anexe antes de finalizar.`, true);
      }
    }
  }
  // ── Valida regras multi-unit (frontend) ─────────────────────
  const tipoSlug = PDV.type === 'Balc\u00E3o' ? 'balcao'
                 : PDV.type === 'Retirada' ? 'retirada'
                 : 'delivery';
  // Delivery SEMPRE sai do CDLE (nao depende de pickupUnit nem da unidade
  // do usuario). Retirada usa pickupUnit escolhida pelo atendente. Balcao
  // usa a unidade do proprio usuario.
  let destinoSlug;
  if (tipoSlug === 'delivery') destinoSlug = 'cdle';
  else if (tipoSlug === 'retirada') destinoSlug = normalizeUnidade(PDV.pickupUnit || S.user?.unidade || S.user?.unit);
  else destinoSlug = normalizeUnidade(S.user?.unidade || S.user?.unit);
  // Balcão de quem é de várias unidades ("todas"): o pedido é da loja onde a
  // venda foi feita — senão não aparecia na Produção do Novo Aleixo (Marcia 17/nov).
  if (tipoSlug === 'balcao' && (!destinoSlug || destinoSlug === 'todas')) destinoSlug = normalizeUnidade(PDV.saleUnit || 'Loja Novo Aleixo');
  const checkUnidade = podeCriarPedido(S.user, tipoSlug, destinoSlug);
  if(!checkUnidade.ok){
    toast('\u274C ' + checkUnidade.reason, true);
    _irAoCampo(tipoSlug === 'retirada' ? '#pdv-pickup-unit' : '#pdv-sale-unit');
    return;
  }
  const validUnitsCheck = ['Loja Novo Aleixo','Loja Allegro Mall','CDLE'];
  if(!validUnitsCheck.includes(S.user.unit)&&!PDV.saleUnit) { _irAoCampo('#pdv-sale-unit'); return toast('\u274C Selecione a unidade de venda', true); }
  // Valida unidade para Admin
  if((S.user.unit==='Todas'||( S.user?.role==='Administrador'||S.user?.cargo==='admin'))&&!PDV.saleUnit) { _irAoCampo('#pdv-sale-unit'); return toast('\u274C Selecione a unidade de venda', true); }
  // Marcia (06/jun/2026): canal de venda OBRIGATORIO
  if(!PDV.salesChannel || !String(PDV.salesChannel).trim()){
    toast('\u274C Selecione o CANAL DE VENDA (WhatsApp / Balc\u00E3o / iFood / Giuliana) antes de finalizar', true);
    _irAoCampo('#pdv-sales-channel');
    return;
  }
  // Marcia (06/jun/2026): se for Multiplo, valida que a soma bate com o total.
  // BUG FIX (jun/2026): aqui usava `total`, que so e declarado mais abaixo
  // (const) \u2014 referencia antes da declaracao = TDZ ("Cannot access 'l'
  // before initialization"). Calcula o total localmente.
  if (PDV.payment === 'Multiplo') {
    const splits = Array.isArray(PDV.paymentSplits) ? PDV.paymentSplits : [];
    if (splits.length < 2) _irAoCampo('#pdv-split-add');
    if (splits.length < 2) return toast('\u274C Multiplas formas: adicione pelo menos 2 formas de pagamento', true);
    if (splits.some(sp => !sp.method || !(parseFloat(sp.amount)||0))) {
      const _i = splits.findIndex(sp => !sp.method || !(parseFloat(sp.amount)||0));
      _irAoCampo(splits[_i].method ? `[data-split-amount="${_i}"]` : `[data-split-method="${_i}"]`);
      return toast('\u274C Multiplas formas: preencha m\u00E9todo e valor em todas as linhas', true);
    }
    const _subMult = PDV.cart.reduce((s,i) => s + (Number(i.price)||0)*(Number(i.qty)||0), 0);
    const _delivMult = PDV.type==='Delivery' ? (Number(PDV.deliveryFee)||0) : 0;
    const _tAntes = _subMult - (Number(PDV.discount)||0) + (Number(PDV.surcharge)||0) + _delivMult;
    const _totalMult = _tAntes - creditoEfetivoPDV(_tAntes);
    const soma = splits.reduce((s, sp) => s + (parseFloat(sp.amount)||0), 0);
    if (Math.abs(soma - _totalMult) > 0.01) {
      _irAoCampo('[data-split-amount]');
      return toast(`\u274C Soma das formas (R$${soma.toFixed(2)}) deve ser igual ao total (R$${_totalMult.toFixed(2)})`, true);
    }
  }
  // Marcia (09/jun/2026 v2): TIPO DE ENTREGA = Balc\u00E3o dispensa
  // destinatario/telefone do CLIENTE. Antes era pelo canal de venda,
  // mas Marcia esclareceu: as vezes vendem no balcao pra retirada
  // (canal balcao com tipo retirada), e a falta de nome/telefone so
  // faz sentido quando o cliente esta LEVANDO o produto na hora
  // (tipo entrega = Balcao).
  const _isBalcao = PDV.type === 'Balc\u00E3o';
  // Marcia (13/nov): iFood e Giuliana não exigem o WhatsApp do cliente, e sim
  // o localizador do pedido (números ou números e letras).
  const _semFone = ['iFood', 'Giuliana'].includes(PDV.salesChannel);
  if (_semFone && !/^[A-Za-z0-9-]{3,}$/.test(String(PDV.localizador || '').trim())) {
    toast('\u274C Informe o LOCALIZADOR do pedido ' + PDV.salesChannel + ' (números ou números e letras)', true);
    _irAoCampo('#pdv-localizador');
    return;
  }
  if (!_isBalcao && !PDV.clientId && !PDV.clientName) { _irAoCampo('#qr-name', '#pdv-phone-search'); return toast('\u274C Informe o nome do cliente', true); }
  if (!_isBalcao && !_semFone && !PDV.clientId && !PDV.clientPhone) { _irAoCampo('#qr-phone', '#pdv-phone-search'); return toast('\u274C WhatsApp do cliente \u00E9 obrigat\u00F3rio', true); }
  // ── VALIDA\u00C7\u00D5ES OBRIGAT\u00D3RIAS ──────────────────────────────
  if (!_isBalcao && !PDV.clientId && !PDV.clientName?.trim()){
    toast('\u274C Nome do cliente \u00E9 obrigat\u00F3rio');
    _irAoCampo('#qr-name','#pdv-phone-search');
    return;
  }
  if (!_isBalcao && !_semFone && !PDV.clientId && !PDV.clientPhone?.trim()){
    toast('\u274C WhatsApp do cliente \u00E9 obrigat\u00F3rio', true);
    _irAoCampo('#qr-phone', '#pdv-phone-search');
    return;
  }
  // Venda rápida: entrega = o momento exato da venda (data + hora de Manaus),
  // pra medir os picos de cliente no balcão (Marcia 17/nov).
  if (PDV._quickBalcao) {
    const _p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Manaus', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    PDV.deliveryDate = `${_p.year}-${_p.month}-${_p.day}`;
    PDV.deliveryPeriod = 'Hor\u00E1rio espec\u00EDfico';
    PDV.deliveryTimeFrom = `${_p.hour}:${_p.minute}`;
    PDV.deliveryTimeTo = '';
  }
  // Retirada Uber: destinatário = o próprio cliente; hoje, no horário do prazo.
  if (PDV._quickUber) {
    const prontoAs = _uberProntoAs();
    if (!prontoAs) { _irAoCampo('[onchange*="_uberHora"]', '[onclick*="_uberMin"]'); toast('❌ Escolha em quantos minutos ou a que horas tem que estar pronto', true); return; }
    const _p = _manausAgora();
    PDV.type = 'Retirada';
    PDV.pickupUnit = normalizeUnidade(PDV.saleUnit) || PDV.pickupUnit || 'novo_aleixo';
    if (!PDV.pickupPayMode) PDV.pickupPayMode = 'pago';
    PDV.deliveryDate = `${_p.year}-${_p.month}-${_p.day}`;
    PDV.deliveryPeriod = 'Hor\u00E1rio espec\u00EDfico';
    PDV.deliveryTimeFrom = prontoAs;
    PDV.deliveryTimeTo = '';
    if (!String(PDV.recipient || '').trim()) PDV.recipient = PDV.clientName || 'Cliente';
    if (!String(PDV.recipientPhone || '').trim()) PDV.recipientPhone = PDV.clientPhone || '';
    const tagU = '🚗 RETIRADA UBER — pronto até ' + prontoAs;
    if (!String(PDV.notes || '').includes('RETIRADA UBER')) PDV.notes = tagU + (PDV.notes ? ' · ' + PDV.notes : '');
  }
  // Balcao: gera nome padrao se vazio
  if (_isBalcao && !PDV.clientId && !PDV.clientName?.trim()) {
    PDV.clientName = 'Cliente Balc\u00E3o';
  }
  if(PDV.type==='Delivery'||PDV.type==='Retirada'){
    if(!PDV.deliveryDate){
      toast('\u274C Data de entrega \u00E9 obrigat\u00F3ria');
      _irAoCampo('#pdv-date');
      return;
    }
    if(!PDV.deliveryPeriod){
      toast('\u274C Turno de entrega \u00E9 obrigat\u00F3rio', true);
      _irAoCampo('#pdv-period');
      return;
    }
    // 🚫 Domingo fechado a partir de 01/12/2026 (Marcia 25/nov).
    if (PDV.deliveryDate >= '2026-12-01' && new Date(PDV.deliveryDate + 'T12:00:00Z').getUTCDay() === 0) {
      toast('🚫 A partir de dezembro não abrimos aos domingos. Escolha outra data.', true);
      _irAoCampo('#pdv-date');
      return;
    }
  }
  if(PDV.type==='Retirada'&&!PDV.pickupUnit){
    toast('\u274C Selecione a loja de retirada', true);
    _irAoCampo('#pdv-pickup-unit');
    return;
  }
  // Retirada: como o cliente quer pagar
  if (PDV.type === 'Retirada') {
    if (!PDV.pickupPayMode) {
      toast('\u274C Selecione como o cliente quer pagar (Pago / Total na retirada / Parcial)', true);
      _irAoCampo('[data-pickup-mode]');
      return;
    }
    if (PDV.pickupPayMode === 'parcial') {
      if (!PDV.pickupParcialMethod) {
        toast('\u274C Escolha Pix ou Link para o pagamento agora', true);
        _irAoCampo('[data-pickup-parcial-method]');
        return;
      }
      // Calcula total atual
      let totAtual = 0;
      try {
        totAtual = (PDV.cart||[]).reduce((s,i) => s + (Number(i.price)||0)*(Number(i.qty)||0), 0)
                 - (Number(PDV.discount)||0)
                 + (Number(PDV.surcharge)||0)
                 + (Number(PDV.deliveryFee)||0);
      } catch(_){}
      // Marcia (09/jun/2026): fallback pra 50% do total se nao definido
      // (input mostra esse valor mas pode nao ter sido editado).
      let pago = parseFloat(PDV.pickupParcialPago);
      if (!pago || isNaN(pago)) {
        pago = totAtual / 2;
        PDV.pickupParcialPago = pago.toFixed(2);
      }
      // Valida: > 0 e < total (pendente real, nao zero)
      if (pago <= 0 || pago >= totAtual) {
        _irAoCampo('#pdv-pickup-parcial-amt');
        toast('\u274C Valor pago agora inv\u00E1lido \u2014 deve ser maior que 0 e menor que o total (' + (window.$c ? window.$c(totAtual) : 'R$ ' + totAtual.toFixed(2)) + ')');
        return;
      }
    }
  }
  if(PDV.type==='Delivery'){
    // Cidade (taxa de entrega)
    if(!PDV.city?.trim()){
      toast('\u274C Selecione a cidade de entrega');
      _irAoCampo('#pdv-city-sel');
      return;
    }
    // Zona (taxa de entrega)
    if(!PDV.zone?.trim()){
      toast('\u274C Selecione a zona / bairro da taxa de entrega');
      _irAoCampo('#pdv-zone-sel');
      return;
    }
    // Rua
    if(!PDV.street?.trim()){
      toast('\u274C Rua / Avenida do endere\u00E7o \u00E9 obrigat\u00F3ria');
      _irAoCampo('#pdv-street');
      return;
    }
    // Numero
    if(!PDV.number?.trim()){
      toast('\u274C N\u00FAmero do endere\u00E7o \u00E9 obrigat\u00F3rio');
      _irAoCampo('#pdv-number');
      return;
    }
    // Bairro
    if(!PDV.neighborhood?.trim()){
      toast('\u274C Bairro de entrega \u00E9 obrigat\u00F3rio');
      _irAoCampo('#pdv-neighborhood');
      return;
    }
    // Condominio (se marcado)
    if(PDV.isCondominium&&!PDV.condName?.trim()){
      toast('\u274C Nome do condom\u00EDnio \u00E9 obrigat\u00F3rio');
      _irAoCampo('#pdv-cond-name');
      return;
    }
    if(PDV.isCondominium&&(!PDV.block||!PDV.apt)){
      toast('\u274C Bloco e apartamento s\u00E3o obrigat\u00F3rios para condom\u00EDnio', true);
      _irAoCampo(!PDV.block ? '#pdv-block' : '#pdv-apt');
      return;
    }
  }

  // \u2500\u2500 DESTINATARIO / TELEFONE / MENSAGEM CARTAO \u2500\u2500
  // Regra: pedido precisa de destinatario, telefone do destinatario
  // e mensagem do cartao. Mensagem vazia vira 'SEM MENSAGEM CARTAO'
  // automaticamente (entregador identifica facil que e sem cartao).
  // Marcia (09/jun/2026): TIPO=Balcao dispensa destinatario/telefone
  // do destinatario (cliente leva na hora \u2014 nao precisa de quem recebe).
  if (!_isBalcao) {
    if (!PDV.recipient || !String(PDV.recipient).trim()) {
      toast('\u274C Destinat\u00E1rio \u00E9 obrigat\u00F3rio', true);
      _irAoCampo('#pdv-recipient');
      return;
    }
    if (!PDV.recipientPhone || !String(PDV.recipientPhone).trim()) {
      toast('\u274C WhatsApp/telefone do destinat\u00E1rio \u00E9 obrigat\u00F3rio', true);
      _irAoCampo('#pdv-recip-phone');
      return;
    }
  }
  if (PDV.cardBlank) {
    // Cartão em branco: imprime só a moldura, sem mensagem nem De/Para.
    PDV.cardMessage = '';
    PDV.cardPara = '';
    PDV.cardDe = '';
  } else if (!PDV.cardMessage || !String(PDV.cardMessage).trim()) {
    PDV.cardMessage = 'SEM MENSAGEM CARTAO';
    const cmEl = document.getElementById('pdv-cardmsg');
    if (cmEl) cmEl.value = PDV.cardMessage;
  }
  // Cartões extras: descarta os blocos totalmente vazios. Marcia (nov/2026).
  const _cartoesExtras = (Array.isArray(PDV.cartoesExtras) ? PDV.cartoesExtras : [])
    .map(c => ({ mensagem: String(c?.mensagem||'').trim(), para: String(c?.para||'').trim(), de: String(c?.de||'').trim() }))
    .filter(c => c.mensagem || c.para || c.de);
  // ─────────────────────────────────────────────────────────
  const sub=PDV.cart.reduce((s,i)=>s+i.price*i.qty,0);
  const deliveryFee=PDV.type==='Delivery'?(PDV.deliveryFee||0):0;
  const _totalAntesCredF=sub-(PDV.discount||0)+(PDV.surcharge||0)+deliveryFee;
  const creditoUsado=creditoEfetivoPDV(_totalAntesCredF);
  const total=Math.max(0, Math.round((_totalAntesCredF-creditoUsado)*100)/100);
  // Crédito cobre o pedido inteiro → já está pago (o crédito foi aprovado com senha)
  if (creditoUsado > 0 && total === 0) PDV.payment = 'Crédito do cliente';
  const addr=[PDV.street,PDV.number,PDV.complement,PDV.neighborhood,PDV.city,
    PDV.isCondominium?`${PDV.condName?PDV.condName+', ':''}Bloco ${PDV.block} Ap ${PDV.apt}`:'',
    PDV.reference].filter(Boolean).join(', ');
  // Determina unidade correta — regras de negocio:
  //  - Delivery sempre sai do CDLE
  //  - Retirada: unidade escolhida no select (PDV.pickupUnit)
  //  - Balcao: unidade de venda (atendente/usuario)
  const validUnits = ['Loja Novo Aleixo','Loja Allegro Mall','CDLE'];
  // Marcia (04/jun/2026): respeita a unidade ESCOLHIDA no dropdown
  // (PDV.saleUnit) — antes ignorava se S.user.unit era valida, fazendo
  // colaboradoras nao conseguirem mudar a unidade do pedido. Agora
  // PDV.saleUnit tem prioridade (default ja vem da unidade do user).
  const userBaseUnit = validUnits.includes(PDV.saleUnit)
    ? PDV.saleUnit
    : (validUnits.includes(S.user.unit) ? S.user.unit : 'Loja Novo Aleixo');
  let orderUnit;
  if (PDV.type === 'Delivery') {
    orderUnit = 'CDLE';
  } else if (PDV.type === 'Retirada' && PDV.pickupUnit) {
    // pickupUnit ja vem como slug (novo_aleixo/allegro) — converte p/ label
    const pu = String(PDV.pickupUnit).toLowerCase();
    orderUnit = pu.includes('allegro') ? 'Loja Allegro Mall'
              : pu.includes('aleixo')  ? 'Loja Novo Aleixo'
              : userBaseUnit;
  } else {
    orderUnit = userBaseUnit;
  }
  const data={
    ...(PDV.clientId ? {client:PDV.clientId} : {}),
    clientName: PDV.clientName||undefined,
    clientPhone: PDV.clientPhone||undefined,
    // Localizador do pedido no iFood / Giuliana (Marcia 13/nov)
    localizador: ['iFood','Giuliana'].includes(PDV.salesChannel) ? (String(PDV.localizador||'').trim().toUpperCase() || undefined) : undefined,
    ...(PDV.salesChannel === 'iFood' && PDV.localizador ? { ifoodOrderId: String(PDV.localizador).trim().toUpperCase() } : {}),
    // CPF/CNPJ + tipo do cliente: copia do cadastro (importante para emissão fiscal)
    ...(() => {
      if(!PDV.clientId) return {};
      const cli = S.clients.find(c => c._id === PDV.clientId);
      if(!cli) return {};
      const tipo = cli.tipoPessoa || 'PF';
      const doc = tipo === 'PJ' ? (cli.cnpj||'').replace(/\D/g,'') : (cli.cpf||'').replace(/\D/g,'');
      const out = { clientTipoPessoa: tipo };
      if(doc) { out.cpfCnpj = doc; out.clientCpf = doc; }
      if(tipo === 'PJ' && cli.inscEstadual) out.clientInscEstadual = cli.inscEstadual;
      return out;
    })(),
    // Items: usa o ID BASE do produto (sem ':color' do carrinho) para o
    // backend conseguir achar e decrementar estoque. Salva colorName/Hex
    // como campos separados para identificar a variacao.
    items:PDV.cart.map(i=>{
      const baseId = String(i.id||'').split(':')[0];
      // Fotos do cliente (polaroid etc): so envia se for produto com
      // upload (nome 'polaroid') e tiver as fotos preenchidas
      let userPhotos;
      if (Array.isArray(i.userPhotos)) {
        const ok = i.userPhotos.filter(p => typeof p === 'string' && p.startsWith('data:'));
        // Corta em qty × fotos por unidade (trilho/cone tem mais de 1).
        const { porUni } = _pdvFotoInfo(i);
        if (ok.length) userPhotos = ok.slice(0, i.qty * porUni);
      }
      return {
        product: baseId,
        name: i.name,
        qty: i.qty,
        unitPrice: i.price,
        totalPrice: i.price*i.qty,
        colorName: i.colorName || undefined,
        colorHex:  i.colorHex  || undefined,
        userPhotos,
        // Descricao do produto personalizado (visivel pra producao)
        notes: notasDoKit(i),
        // Itens do kit personalizado: estoque e complemento (servidor).
        componentes: i.componentes?.length ? i.componentes : undefined,
      };
    }),
    subtotal:sub,discount:PDV.discount||0,surcharge:PDV.surcharge||0,total,
    ...(creditoUsado > 0 ? { creditoUsado } : {}),
    payment: PDV.payment === 'Multiplo'
      ? `Múltiplo: ${(PDV.paymentSplits||[]).map(sp => `${sp.method} R$${(parseFloat(sp.amount)||0).toFixed(2)}`).join(' + ')}`
      : PDV.payment,
    paymentSplits: PDV.payment === 'Multiplo'
      ? (PDV.paymentSplits||[]).map(sp => ({ method: sp.method, amount: parseFloat(sp.amount)||0 }))
      : undefined,
    type:PDV.type,
    // Marcia (09/jun/2026): pickupPayMode='pago' (Retirada — 'ja pagou
    // tudo agora') NAO marca mais automaticamente Aprovado.
    // Motivos:
    //  - Se forma=Link: precisa gerar link MP, conflitava com 'ja pago'
    //  - Demais formas: atendente confirma comprovante manualmente
    //    no pop-up "Confirmar pagamento" no Dashboard
    // Regra antiga: pickupPayMode=pago → Aprovado direto
    // Regra nova: pickupPayMode=pago → Aguardando Pagamento (igual outras)
    paymentStatus: (creditoUsado > 0 && total === 0) ? 'Aprovado' : PDV.payment==='Pagar na Entrega'
      ? 'Ag. Pagamento na Entrega'
      : (PDV.type==='Retirada' && PDV.pickupPayMode==='total_retirada'
          ? 'Ag. Pagamento na Retirada'
          : (PDV.type==='Retirada' && PDV.pickupPayMode==='parcial'
              ? 'Parcial — Falta na Retirada'
              : 'Aguardando Pagamento')),
    scheduledDate:PDV.deliveryDate||undefined,
    scheduledPeriod:PDV.deliveryPeriod,
    scheduledTime:(PDV.deliveryPeriod==='Hor\u00E1rio espec\u00EDfico' ? (PDV.deliveryTimeFrom||'') : (PDV.deliveryTime||''))||undefined,
    scheduledTimeEnd:(PDV.deliveryPeriod==='Hor\u00E1rio espec\u00EDfico' ? (PDV.deliveryTimeTo||'') : '')||undefined,
    recipient:PDV.recipient,
    recipientPhone:PDV.recipientPhone||'',
    cardMessage:PDV.cardMessage,
    cardPara: PDV.cardPara || '',
    cardDe: PDV.cardDe || '',
    cardBlank: !!PDV.cardBlank,
    cartoesExtras: _cartoesExtras,
    notes:PDV.notes,
    deliveryAddress:addr,
    deliveryStreet:PDV.street,
    deliveryNumber:PDV.number,
    deliveryComplement:PDV.complement||'',
    deliveryNeighborhood:PDV.neighborhood,
    deliveryReference:PDV.reference,
    isCondominium:PDV.isCondominium,
    condName:PDV.condName||undefined,
    block:PDV.block,apt:PDV.apt,
    // Canal escolhido no PDV (WhatsApp/Online, Balcao, iFood, E-commerce).
    // Mapeado para o formato esperado pelo filtro: 'WhatsApp/Online' vira
    // 'WhatsApp' canonico para os pedidos antigos. Mantemos o original.
    source: PDV.salesChannel || 'WhatsApp/Online',
    unit:orderUnit,           // onde o pedido sera MONTADO/RETIRADO
    saleUnit: userBaseUnit,   // onde a venda FOI REALIZADA (atendente)
    unidade: destinoSlug,
    tipo: tipoSlug,
    destino: destinoSlug,
    // Colaborador que LANÇOU o pedido (logado no sistema)
    createdByName: S.user?.name || S.user?.nome || '',
    createdByEmail: S.user?.email || '',
    createdByColabId: S.user?.colabId || S.user?._id || '',
    // Colaborador que VENDEU (escolhido no select PDV — pode ser diferente)
    // Se nao escolheu, usa o logado.
    vendedorId:    PDV.vendedorId    || S.user?._id || S.user?.colabId || '',
    vendedorNome:  PDV.vendedorNome  || S.user?.name || S.user?.nome || '',
    vendedorEmail: PDV.vendedorEmail || S.user?.email || '',
    paymentOnDelivery: PDV.payment==='Pagar na Entrega' ? PDV.paymentOnDelivery : undefined,
    trocoPara: (PDV.payment==='Pagar na Entrega' && PDV.paymentOnDelivery==='Dinheiro' && PDV.trocoPara)
      ? parseFloat(PDV.trocoPara) || 0 : undefined,
    // Retirada: como o cliente quer pagar (so quando type === 'Retirada')
    pickupPayMode: PDV.type === 'Retirada' ? (PDV.pickupPayMode || undefined) : undefined,
    pickupParcialMethod: (PDV.type === 'Retirada' && PDV.pickupPayMode === 'parcial') ? (PDV.pickupParcialMethod || undefined) : undefined,
    pickupParcialPago: (PDV.type === 'Retirada' && PDV.pickupPayMode === 'parcial' && PDV.pickupParcialPago)
      ? parseFloat(PDV.pickupParcialPago) || 0 : undefined,
    pickupParcialPendente: (PDV.type === 'Retirada' && PDV.pickupPayMode === 'parcial' && PDV.pickupParcialPago)
      ? Math.max(0, total - (parseFloat(PDV.pickupParcialPago) || 0)) : undefined,
    deliveryFee: PDV.type==='Delivery' ? (PDV.deliveryFee||0) : 0, // retirada/balcão não tem taxa
    deliveryZone:PDV.zone,
    deliveryCity:PDV.city,
    pickupUnit:PDV.pickupUnit||undefined,
    notifyClient:PDV.notifyClient,
    identifyClient:PDV.identifyClient,
  };
  try{
    S.loading=true;
    import('../main.js').then(m=>m.render()).catch(()=>{});
    // Estoque (Marcia jul/2026): a venda NAO e bloqueada por falta de saldo.
    // O backend baixa da unidade que PRODUZ e libera o pedido mesmo sem
    // estoque — a transferencia entre unidades e feita na tela de Estoque.
    const o = await POST('/orders', data);
    // Marca POST enviado — handler de erro externo usa pra diferenciar
    // 'erro real (pedido nao criado)' vs 'erro pos-criacao (pedido salvo)'
    try { opts.onPostSent?.(o); } catch(_){}
    // DEDUP: se o backend detectou duplicata (idempotency) OU se o
    // evento realtime (SSE/WebSocket) ja chegou antes, NAO adiciona 2x.
    // O bug aparecia visualmente: 2 cards do mesmo pedido por uns segundos
    // ate o proximo refresh limpar.
    if (o?._duplicateDetected) {
      console.log('[PDV] backend detectou duplicata, devolveu pedido existente:', o._id);
    }
    if (!o || !o._id) {
      // Resposta inesperada do servidor — segue sem adicionar
    } else if (!S.orders.some(x => String(x._id) === String(o._id))) {
      S.orders.unshift(o);
    } else {
      // Ja existe (veio do realtime antes) — atualiza com a versao do POST
      S.orders = S.orders.map(x => String(x._id) === String(o._id) ? { ...x, ...o } : x);
    }
    invalidateCache('orders'); // novo pedido — invalida cache de pedidos
    // Log atividade de venda
    logActivity('venda', o);
    // Receita so e registrada quando o pagamento e APROVADO manualmente.
    // (Acontece via clique no botao "Aprovar Pagamento" em Pedidos/Caixa.)
    // Aqui ja nao chamamos mais registrarReceitaVenda automaticamente.
    // Notifica loja sobre novo pedido via WhatsApp
    import('./whatsapp.js').then(m=>{
      if(m.notifyNewOrderWhatsApp) m.notifyNewOrderWhatsApp(o);
    }).catch(e=>console.warn('[PDV] notifyNewOrderWhatsApp:', e));
    // (Out/2026) Não abre mais o link do WhatsApp (wa.me) a cada pedido lançado.
    // Pergunta se quer imprimir comanda
    S._newOrderId = o._id;
    resetPDV(); // limpa TODOS os campos (evita residuo do pedido anterior)
    PDV._qbAberto = false;
    S.loading=false;
    // Resolve número do pedido (campos possíveis que o backend pode retornar)
    const orderNum = o?.orderNumber || o?.numero || (o?._id ? String(o._id).slice(-5).toUpperCase() : 'NOVO');
    // Garante que o objeto exibido no popup tem orderNumber
    o.orderNumber = orderNum;
    console.log('[PDV popup] Pedido criado:', orderNum, '| objeto:', o);
    toast('\u2705 Pedido '+fmtOrderNum(o)+' criado!');

    // Render do PDV (limpo, já resetado) — popup é criado fora do render
    if(typeof window.render === 'function') window.render();

    // Popup injetado DIRETO no document.body, sem depender do S._modal.
    // Sempre exibe (mesmo que orderNumber seja fallback do _id).
    if(o){
      setTimeout(()=>{
        console.log('[PDV popup] Injetando overlay no body');
        showPostOrderPopup(o);
      }, 100);
    }
  }catch(e){
    S.loading=false;
    import('../main.js').then(m=>m.render()).catch(()=>{});
    throw e; // relan\u00E7a para finalizePDV() mostrar toast
  }
}

// ── Helpers locais ───────────────────────────────────────────

// Delega para helpers.js (fonte única de verdade — sincroniza com backend
// e cacheia em localStorage). Mantido aqui como wrapper para uso interno.
function getActivities(){ return _getActivities(); }
function logActivity(type, order){ return _logActivity(type, order); }

