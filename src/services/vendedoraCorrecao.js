// ── 👤 CORREÇÃO DE VENDEDORA (Marcia 17/dez/2026) ─────────────────────────
// Venda lançada no nome errado: quem está no pedido OU quem vendeu de verdade
// pede a correção na janela "Ver" do pedido; a outra confirma e a gerência
// aprova. A venda (e a comissão) só muda de nome depois da aprovação.
import { S } from '../state.js';
import { GET, POST, DELETE } from './api.js';
import { ehGerencia } from './comprovantes.js';
import { toast } from '../utils/helpers.js';

const PRAZO_DIAS = 3;
const MOT_DE = ['Lancei no meu nome sem querer', 'A venda foi de outra pessoa', 'Outro'];
const MOT_PARA = ['Lançaram a minha venda no nome da colega', 'Outro'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const limpo = (n) => String(n || '').replace(/\s*\(voc[eê]\)\s*$/i, '').trim();
const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dt = (d) => { try { return new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit' }); } catch (_) { return ''; } };
const dia = (d) => new Date(new Date(d).getTime() - 4 * 3600e3).toISOString().slice(0, 10);
const num = (n) => '#' + String(n || '').replace(/^PED-?/i, '');

let _l = [], _at = 0, _busca = null, _dono = '';
const _render = () => import('../main.js').then(m => m.render()).catch(() => {});
export function carregarCorrecoesVendedora(forcar = false) {
  if (!S.user || /entregador/i.test(String(S.user.role || '') + String(S.user.cargo || ''))) return Promise.resolve(_l);
  // Computador dividido: trocou de pessoa, busca de novo.
  if (_dono !== _meuId()) { _dono = _meuId(); _l = []; _at = 0; }
  if (_busca) return _busca;
  if (!forcar && Date.now() - _at < 120000) return Promise.resolve(_l);
  _busca = GET('/vendedora-correcoes').then((r) => {
    const antes = JSON.stringify(_l); _l = Array.isArray(r) ? r : [];
    if (JSON.stringify(_l) !== antes) _render();
    _abrirParaConfirmar();
    return _l;
  }).catch(() => _l).finally(() => { _busca = null; _at = Date.now(); });
  return _busca;
}

// Abre uma vez só para a colega que precisa confirmar (nunca no meio do PDV).
function _abrirParaConfirmar() {
  const c = _l.find(x => x.minhaConfirmacao); if (!c || S.page === 'pdv' || S._modal || document.getElementById('fv-vend-lista')) return;
  const k = 'fv_vend_conf_' + c._id;
  try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch (_) { return; }
  setTimeout(abrirCorrecoesVendedora, 300);
}

// ── Aviso no topo: gerência decide, colega confirma ──
const _paraMim = () => _l.filter(c => c.status === 'pendente' && (c.minhaConfirmacao || c.podeDecidir));
export function renderVendedoraTopo() {
  if (!S.user) return '';
  carregarCorrecoesVendedora();
  const n = _paraMim().length;
  if (!n) return '';
  const g = _paraMim().some(c => c.podeDecidir);
  return `<button type="button" onclick="abrirCorrecoesVendedora()" title="Vendas lançadas no nome errado" style="display:inline-flex;align-items:center;gap:5px;background:#EDE9FE;border:1px solid #8B5CF6;color:#5B21B6;padding:4px 11px;border-radius:20px;font-size:11px;font-weight:800;white-space:nowrap;cursor:pointer;">👤 ${n} ${g ? 'vendedora' : (n === 1 ? 'venda para confirmar' : 'vendas para confirmar')}</button>`;
}

// ── Bloco na janela "Ver" do pedido ──
const _vendedoraDe = (o) => limpo(o.vendedorNome || o.createdByName || o.criadoPorNome);
export function blocoVendedora(o) {
  const nome = _vendedoraDe(o) || '—';
  const p = _l.find(c => c.orderId === String(o._id) && c.status === 'pendente');
  const cancelado = /cancel/i.test(String(o.status || ''));
  const noPrazo = o.createdAt && dia(o.createdAt) >= dia(Date.now() - PRAZO_DIAS * 864e5);
  let acao = '';
  if (p) acao = `<div style="font-size:12px;color:#5B21B6;font-weight:700;">⏳ Correção pedida: ${esc(p.de?.nome)} → ${esc(p.para?.nome)}
      ${p.minhaConfirmacao || p.podeDecidir ? `<button type="button" class="btn btn-sm" style="background:#7C3AED;color:#fff;margin-left:6px;" onclick="abrirCorrecoesVendedora()">Ver</button>` : ''}</div>`;
  else if (ehGerencia()) acao = `<button type="button" class="btn btn-ghost btn-sm" onclick="window._tryEditOrder('${o._id}')">Trocar em Editar</button>`;
  else if (!cancelado && noPrazo) acao = `<button type="button" class="btn btn-ghost btn-sm" style="color:#5B21B6;border-color:#A78BFA;" onclick="pedirCorrecaoVendedora('${o._id}')">✏️ Vendedora errada?</button>`;
  return `<div style="background:#F5F3FF;border:1px solid #DDD6FE;border-radius:10px;padding:10px 12px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
    <div><div style="font-size:9px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:3px;">👤 Vendedora</div>
    <div style="font-weight:700;">${esc(nome)}</div></div>${acao}</div>`;
}

// ── Janelas (fora do render, para não perder o que foi digitado) ──
function _janela(id, html) {
  document.getElementById(id)?.remove();
  const el = document.createElement('div');
  el.id = id;
  el.style.cssText = 'position:fixed;inset:0;z-index:100050;background:rgba(15,23,42,.6);display:flex;align-items:flex-start;justify-content:center;padding:20px 12px;overflow:auto;';
  el.innerHTML = `<div style="background:#fff;border-radius:14px;max-width:560px;width:100%;padding:18px;margin:auto;box-shadow:0 20px 50px rgba(0,0,0,.3);">${html}</div>`;
  document.body.appendChild(el);
  return el;
}
const _meuId = () => String(S.user?._id || S.user?.colabId || S.user?.id || '');
const _mesmoNome = (a, b) => limpo(a).toLowerCase() === limpo(b).toLowerCase();

export function pedirCorrecaoVendedora(orderId) {
  const o = (S.orders || []).find(x => String(x._id) === String(orderId));
  if (!o) return toast('Pedido não encontrado', true);
  const atual = _vendedoraDe(o), eu = limpo(S.user?.name || S.user?.nome);
  const souEu = String(o.vendedorId || '') === _meuId() || _mesmoNome(atual, eu);
  let colabs = [];
  try { colabs = JSON.parse(localStorage.getItem('fv_colabs') || '[]'); } catch (_) {}
  colabs = colabs.filter(c => c.active !== false && !/entregador|contador/i.test(String(c.cargo || '')) && !/painel tv/i.test(String(c.name || ''))
    && !_mesmoNome(c.name, atual)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const mot = souEu ? MOT_DE : MOT_PARA;
  const el = _janela('fv-vend-pedir', `
    <div style="font-weight:900;font-size:17px;color:#5B21B6;">✏️ Vendedora errada?</div>
    <div style="font-size:13px;color:#475569;margin:3px 0 12px;">Pedido ${esc(num(o.orderNumber || o.numero))} · ${esc(o.clientName || '')} · ${brl(o.total)}<br>Está no nome de <b>${esc(atual || '—')}</b>.</div>
    ${souEu ? `<label class="fl">Quem fez essa venda?</label>
      <select class="fi" id="fv-vp-para" style="width:100%;margin-bottom:10px;"><option value="">— escolha a colega —</option>${colabs.map(c => `<option value="${esc(c.apiId || c._id)}">${esc(limpo(c.name))}</option>`).join('')}</select>`
      : `<div style="background:#F5F3FF;border:1px solid #DDD6FE;border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:13.5px;">Você está dizendo que essa venda foi <b>sua</b>: <b>${esc(atual)}</b> → <b>${esc(eu)}</b>.</div>`}
    <label class="fl">O que aconteceu?</label>
    <select class="fi" id="fv-vp-mot" style="width:100%;margin-bottom:10px;">${mot.map(m => `<option>${m}</option>`).join('')}</select>
    <textarea class="fi" id="fv-vp-txt" rows="2" maxlength="300" placeholder="Explique, se quiser (obrigatório em Outro)" style="width:100%;"></textarea>
    <div style="font-size:11.5px;color:#64748B;margin-top:8px;">${souEu ? 'A colega' : esc(atual || 'A colega')} confirma e a gerência aprova. A venda só muda de nome depois da aprovação.</div>
    <div id="fv-vp-err" style="color:#B91C1C;font-size:12.5px;font-weight:700;min-height:16px;margin-top:6px;"></div>
    <div style="display:flex;gap:8px;"><button type="button" class="btn btn-ghost" id="fv-vp-x" style="flex:1;justify-content:center;">Voltar</button>
    <button type="button" class="btn btn-primary" id="fv-vp-ok" style="flex:2;justify-content:center;background:#7C3AED;border-color:#7C3AED;">Enviar pedido</button></div>`);
  const err = (t) => { el.querySelector('#fv-vp-err').textContent = t; };
  el.querySelector('#fv-vp-x').onclick = () => el.remove();
  el.querySelector('#fv-vp-ok').onclick = async (ev) => {
    const paraId = souEu ? el.querySelector('#fv-vp-para').value : _meuId();
    const motivoTipo = el.querySelector('#fv-vp-mot').value, motivoTexto = el.querySelector('#fv-vp-txt').value.trim();
    if (!paraId) return err('Escolha quem fez a venda.');
    if (motivoTipo === 'Outro' && motivoTexto.length < 5) return err('Explique o que aconteceu.');
    const b = ev.currentTarget; b.disabled = true; b.textContent = '⏳ Enviando…'; err('');
    try {
      await POST('/vendedora-correcoes', { orderId: String(o._id), paraId, motivoTipo, motivoTexto });
      el.remove(); toast('✅ Pedido enviado. A colega confirma e a gerência aprova.');
      await carregarCorrecoesVendedora(true); _reabrirVer(o._id);
    } catch (e) { b.disabled = false; b.textContent = 'Enviar pedido'; err(e.message || 'Não deu certo, tente de novo.'); }
  };
}
// A janela "Ver" aberta mostra a situação nova.
const _reabrirVer = (id) => { if (document.getElementById('vo-body') && String(S._viewOrderId) === String(id)) import('../pages/pedidos.js').then(m => m.showOrderViewModal(id)).catch(() => {}); };

const _CONF = {
  aguardando: ['#92400E', '⏳ ainda não confirmou'], sim: ['#047857', '✅ confirmou'], nao: ['#B91C1C', '❌ disse que não é isso'],
};
export async function abrirCorrecoesVendedora() {
  await carregarCorrecoesVendedora(true);
  const g = ehGerencia();
  const pend = _l.filter(c => c.status === 'pendente'), feitas = _l.filter(c => c.status !== 'pendente').slice(0, 20);
  const mes = dia(Date.now()).slice(0, 7), porPessoa = {};
  if (g) _l.filter(c => c.status === 'aprovada' && dia(c.createdAt).startsWith(mes)).forEach(c => { porPessoa[c.de?.nome] = (porPessoa[c.de?.nome] || 0) + 1; });
  const rank = Object.entries(porPessoa).sort((a, b) => b[1] - a[1]);
  const card = (c) => {
    const [cor, txt] = _CONF[c.confirmacao] || _CONF.aguardando;
    return `<div style="border:1px solid #DDD6FE;background:#FAF9FF;border-radius:12px;padding:12px;margin-bottom:10px;">
      <div style="font-size:12.5px;color:#475569;">Pedido <b>${esc(num(c.orderNumber))}</b> · ${esc(c.clientName)} · <b>${brl(c.total)}</b> · ${dt(c.dataVenda)}</div>
      <div style="font-size:16px;font-weight:800;margin:4px 0;">${esc(c.de?.nome)} → <span style="color:#5B21B6;">${esc(c.para?.nome)}</span></div>
      <div style="font-size:12.5px;color:#475569;">${esc(c.pedidoPor?.nome)} pediu: ${esc(c.motivoTipo)}${c.motivoTexto ? ' — ' + esc(c.motivoTexto) : ''}</div>
      <div style="font-size:12.5px;font-weight:700;color:${cor};margin-top:2px;">${esc(c.confirmaPor?.nome)} ${txt}</div>
      ${(c.semanaPaga || []).length ? `<div style="font-size:12px;background:#FEF3C7;border:1px solid #FCD34D;color:#92400E;border-radius:8px;padding:6px 9px;margin-top:6px;">⚠️ As Estrelas dessa semana já foram pagas para ${esc(c.semanaPaga.join(' e '))}. A troca não refaz esse pagamento.</div>` : ''}
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
        ${c.minhaConfirmacao ? `<button type="button" class="btn btn-sm" data-v-a="sim" data-id="${c._id}" style="background:#059669;color:#fff;">${_souPara(c) ? 'Sim, a venda é minha' : `Sim, a venda é de ${esc(c.para?.nome)}`}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-v-a="nao" data-id="${c._id}">Não é isso</button>` : ''}
        ${c.podeDecidir ? `<button type="button" class="btn btn-sm" data-v-a="aprovar" data-id="${c._id}" style="background:#7C3AED;color:#fff;">✅ Aprovar troca</button>
          <button type="button" class="btn btn-ghost btn-sm" data-v-a="recusar" data-id="${c._id}" style="color:#B91C1C;">Recusar</button>` : ''}
        ${c.euPedi ? `<button type="button" class="btn btn-ghost btn-sm" data-v-a="cancelar" data-id="${c._id}">Cancelar meu pedido</button>` : ''}
      </div></div>`;
  };
  const el = _janela('fv-vend-lista', `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;"><div style="font-weight:900;font-size:17px;color:#5B21B6;">👤 Correções de vendedora</div>
    <button type="button" class="btn btn-ghost btn-sm" id="fv-vl-x">Fechar</button></div>
    ${pend.length ? pend.map(card).join('') : '<div style="padding:18px;text-align:center;color:#94A3B8;">Nenhum pedido aguardando.</div>'}
    ${rank.length ? `<div style="font-size:12px;color:#475569;margin-top:8px;"><b>Aprovadas neste mês</b> (estavam no nome de): ${rank.map(([n, q]) => `${esc(n)} <b>${q}</b>`).join(' · ')}</div>` : ''}
    ${feitas.length ? `<details style="margin-top:10px;"><summary style="cursor:pointer;font-size:12px;color:#64748B;">Já decididos (${feitas.length})</summary>${feitas.map(c => `<div style="font-size:12px;margin-top:5px;">${c.status === 'aprovada' ? '✅' : '❌'} ${esc(num(c.orderNumber))} · ${esc(c.de?.nome)} → ${esc(c.para?.nome)} <span style="color:#94A3B8;">por ${esc(c.decididoPor)}${c.obsDecisao ? ' — ' + esc(c.obsDecisao) : ''}</span></div>`).join('')}</details>` : ''}`);
  el.querySelector('#fv-vl-x').onclick = () => el.remove();
  el.querySelectorAll('[data-v-a]').forEach(b => { b.onclick = async () => {
    const a = b.dataset.vA, id = b.dataset.id, c = _l.find(x => x._id === id);
    let obs = '';
    if (a === 'recusar') { obs = (prompt('Por que está recusando?') || '').trim(); if (obs.length < 3) return; }
    if (a === 'aprovar' && c.confirmacao !== 'sim' && !confirm(`${c.confirmaPor?.nome} ${c.confirmacao === 'nao' ? 'disse que não é isso' : 'ainda não confirmou'}. Aprovar mesmo assim?`)) return;
    el.querySelectorAll('[data-v-a]').forEach(x => { x.disabled = true; });
    try {
      if (a === 'sim' || a === 'nao') await POST(`/vendedora-correcoes/${id}/confirmar`, { ok: a === 'sim' });
      else if (a === 'cancelar') await DELETE('/vendedora-correcoes/' + id);
      else {
        const r = await POST(`/vendedora-correcoes/${id}/${a}`, { obs });
        if (r?.vendedora) {
          const v = r.vendedora, o = (S.orders || []).find(x => String(x._id) === String(c.orderId));
          if (o) Object.assign(o, { vendedorId: v.id, vendedorNome: v.nome, vendedorEmail: v.email, createdById: v.id, createdByName: v.nome, createdByEmail: v.email, criadoPorId: v.id, criadoPorNome: v.nome, criadoPorEmail: v.email });
        }
      }
      toast({ sim: '✅ Confirmado. Agora a gerência aprova.', nao: 'Resposta enviada para a gerência.', cancelar: 'Pedido cancelado.', aprovar: `✅ Venda passada para ${c.para?.nome}.`, recusar: 'Pedido recusado.' }[a]);
    } catch (e) { toast('❌ ' + (e.message || 'Não deu certo'), true); }
    await abrirCorrecoesVendedora(); _reabrirVer(c.orderId);
  }; });
}
const _souPara = (c) => String(c.para?.id || '') === _meuId() || _mesmoNome(c.para?.nome, S.user?.name || S.user?.nome);

window.pedirCorrecaoVendedora = pedirCorrecaoVendedora;
window.abrirCorrecoesVendedora = abrirCorrecoesVendedora;
