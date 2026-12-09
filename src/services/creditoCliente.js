// Crédito do cliente (Marcia 22/nov/2026) — registrar no módulo Clientes
// (valor, motivo, forma de pagamento + senha de operações) e usar como
// desconto no PDV. O saldo fica no servidor (/clients/:id/creditos).
import { GET, POST } from './api.js';
import { toast } from '../utils/helpers.js';
import { $c } from '../utils/formatters.js';
import { S } from '../state.js';

function _ehGerencia() {
  const u = S.user || {};
  const r = String(u.role || '').toLowerCase(), c = String(u.cargo || '').toLowerCase();
  return ['admin', 'administrador', 'gerente', 'manager'].some(x => r === x || c === x);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const _cache = new Map(); // clientId → { saldo, historico, carregando, em }
const _rerender = () => import('../main.js').then(m => m.render && m.render()).catch(() => {});

export function creditoDe(cid) {
  if (!cid) return null;
  const c = _cache.get(String(cid));
  if (!c || (!c.carregando && Date.now() - (c.em || 0) > 60_000)) carregarCredito(cid);
  return _cache.get(String(cid)) || null;
}
export async function carregarCredito(cid, { forcar = false } = {}) {
  const k = String(cid);
  const atual = _cache.get(k);
  if (atual?.carregando && !forcar) return atual;
  _cache.set(k, { ...(atual || { saldo: 0, historico: [] }), carregando: true });
  try {
    const r = await GET('/clients/' + k + '/creditos');
    _cache.set(k, { saldo: Number(r?.saldo) || 0, historico: r?.historico || [], carregando: false, em: Date.now() });
  } catch { _cache.set(k, { saldo: 0, historico: [], carregando: false, em: Date.now(), erro: true }); }
  _rerender();
  return _cache.get(k);
}

const FORMAS = ['Pix', 'Dinheiro', 'Cartão', 'Link', 'Transferência', 'Troca / devolução', 'Cortesia', 'Outro'];
const dt = (s) => { try { return new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

// Cartão de crédito na ficha do cliente (módulo Clientes)
export function cartaoCreditoHTML(cli) {
  if (!cli?._id) return '';
  const c = creditoDe(cli._id);
  const saldo = c?.saldo || 0;
  const hist = (c?.historico || []).slice(0, 8);
  const cor = (t) => t === 'credito' ? '#15803D' : t === 'estorno' ? '#0369A1' : t === 'cancelamento' ? '#64748B' : '#B91C1C';
  const rot = (t) => t === 'credito' ? 'Crédito' : t === 'estorno' ? 'Devolvido' : t === 'cancelamento' ? 'Cancelado' : 'Usado';
  const ger = _ehGerencia();
  const extra = (h) => {
    if (h.tipo !== 'credito') return '';
    if (h.status === 'pendente') return ` · <b style="color:#B45309;">⏳ aguardando aprovação</b>${ger ? ` <button type="button" onclick="aprovarCreditoPendente('${esc(cli._id)}','${esc(h.id)}')" style="margin-left:4px;background:#15803D;color:#fff;border:none;border-radius:6px;padding:1px 7px;font-size:10.5px;font-weight:700;cursor:pointer;">Aprovar</button> <button type="button" onclick="recusarCreditoPendente('${esc(cli._id)}','${esc(h.id)}')" style="background:#fff;border:1px solid #FCA5A5;color:#B91C1C;border-radius:6px;padding:1px 7px;font-size:10.5px;font-weight:700;cursor:pointer;">Recusar</button>` : ''}`;
    if (h.status === 'recusado') return ` · <b style="color:#64748B;">recusado${h.recusadoPor ? ' por ' + esc(h.recusadoPor) : ''}${h.motivoRecusa ? ': ' + esc(h.motivoRecusa) : ''}</b>`;
    if (h.canceladoEm) return ` · <b style="color:#64748B;">cancelado${h.canceladoPor ? ' por ' + esc(h.canceladoPor) : ''}</b>`;
    return ger && saldo > 0 ? ` <button type="button" onclick="abrirCancelarCredito('${esc(cli._id)}','${esc(h.id)}')" style="margin-left:4px;background:#fff;border:1px solid #FCA5A5;color:#B91C1C;border-radius:6px;padding:1px 7px;font-size:10.5px;font-weight:700;cursor:pointer;">Cancelar</button>` : '';
  };
  return `<div class="card" style="margin-top:16px;">
    <div class="card-title" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <span>💰 Crédito do cliente</span>
      <button type="button" class="btn btn-primary btn-sm" onclick="abrirRegistrarCredito('${esc(cli._id)}')">➕ Registrar crédito</button>
    </div>
    <div style="font-size:13px;margin-bottom:6px;">Saldo disponível: <b style="font-size:18px;color:${saldo > 0 ? '#15803D' : 'var(--muted)'};">${c?.carregando && !c?.em ? '⏳' : $c(saldo)}</b></div>
    ${hist.length ? hist.map(h => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:11.5px;padding:5px 0;border-top:1px dashed var(--border);">
      <span style="min-width:0;"><b style="color:${cor(h.tipo)};">${rot(h.tipo)}</b> · ${esc(h.motivo || '')}${h.formaPagamento ? ' · ' + esc(h.formaPagamento) : ''}${h.pedidoNumero ? ' · pedido #' + esc(h.pedidoNumero) : ''}${extra(h)}
        <span style="color:var(--muted);display:block;">${dt(h.em)} · ${esc(h.por || '')}</span></span>
      <b style="white-space:nowrap;color:${cor(h.tipo)};">${h.valor > 0 ? '+' : '−'}${$c(Math.abs(h.valor))}</b></div>`).join('')
      : '<div style="font-size:11.5px;color:var(--muted);">Nenhum crédito registrado.</div>'}
  </div>`;
}

// Modal: registrar crédito (valor, motivo, forma de pagamento) + senha
export function abrirRegistrarCredito(cid) {
  document.getElementById('cred-overlay')?.remove();
  const el = document.createElement('div');
  el.id = 'cred-overlay';
  el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:14px;';
  el.innerHTML = `<div style="background:#fff;border-radius:16px;max-width:420px;width:100%;box-shadow:0 25px 60px rgba(0,0,0,.3);overflow:hidden;">
    <div style="background:linear-gradient(135deg,#ECFDF5,#fff);padding:14px 18px;border-bottom:1px solid #D1FAE5;display:flex;justify-content:space-between;align-items:center;">
      <div style="font-weight:900;font-size:16px;color:#065F46;">💰 Registrar crédito</div>
      <button type="button" id="cred-x" style="background:none;border:none;font-size:18px;cursor:pointer;color:#64748B;">✕</button></div>
    <div style="padding:14px 18px;display:flex;flex-direction:column;gap:10px;">
      <label style="font-size:12px;font-weight:700;color:#475569;">Valor (R$)
        <input id="cred-valor" class="fi" type="number" step="0.01" min="0.01" placeholder="0,00" style="margin-top:4px;width:100%;box-sizing:border-box;font-size:18px;font-weight:800;"/></label>
      <label style="font-size:12px;font-weight:700;color:#475569;">Motivo
        <input id="cred-motivo" class="fi" maxlength="300" placeholder="Ex.: pedido com problema, pagou adiantado, devolução…" style="margin-top:4px;width:100%;box-sizing:border-box;"/></label>
      <label style="font-size:12px;font-weight:700;color:#475569;">Forma de pagamento
        <select id="cred-forma" class="fi" style="margin-top:4px;width:100%;box-sizing:border-box;"><option value="">— Selecione —</option>${FORMAS.map(f => `<option>${f}</option>`).join('')}</select></label>
      <div style="font-size:11px;color:#64748B;">O crédito fica no cadastro do cliente e aparece no PDV para usar como desconto. Pede a senha de operações.</div>
    </div>
    <div style="display:flex;gap:8px;padding:0 18px 16px;">
      <button type="button" id="cred-ok" style="flex:1;background:#15803D;color:#fff;border:none;border-radius:10px;padding:11px;font-weight:800;cursor:pointer;">✅ Registrar</button>
      <button type="button" id="cred-cancelar" style="background:#F1F5F9;border:none;border-radius:10px;padding:11px 14px;font-weight:700;cursor:pointer;">Cancelar</button></div></div>`;
  document.body.appendChild(el);
  const fechar = () => el.remove();
  el.querySelector('#cred-x').onclick = fechar;
  el.querySelector('#cred-cancelar').onclick = fechar;
  setTimeout(() => el.querySelector('#cred-valor')?.focus(), 50);
  el.querySelector('#cred-ok').onclick = async () => {
    const valor = Math.round((parseFloat(el.querySelector('#cred-valor').value) || 0) * 100) / 100;
    const motivo = el.querySelector('#cred-motivo').value.trim();
    const formaPagamento = el.querySelector('#cred-forma').value;
    if (!(valor > 0)) return toast('❌ Digite o valor do crédito', true);
    if (!motivo) return toast('❌ Digite o motivo', true);
    if (!formaPagamento) return toast('❌ Escolha a forma de pagamento', true);
    el.style.display = 'none';
    const ok = typeof window.pedirSenhaOperacao === 'function'
      ? await window.pedirSenhaOperacao({ titulo: '💰 Aprovar crédito de ' + $c(valor), subtitulo: 'Confirme a senha para registrar o crédito', pedirMotivo: false, corHeader: '#15803D' })
      : true;
    if (!ok) { el.style.display = 'flex'; return; }
    try {
      await POST('/clients/' + cid + '/creditos', { valor, motivo, formaPagamento });
      toast('✅ Crédito de ' + $c(valor) + ' registrado');
      fechar();
      carregarCredito(cid, { forcar: true });
    } catch (e) { el.style.display = 'flex'; toast('❌ ' + (e?.message || 'Não deu pra registrar'), true); }
  };
}
// Cancelar crédito concedido (Marcia 09/dez): motivo + senha; só admin/gerente.
// Se o cliente já usou parte, o servidor cancela só o que sobrou.
export function abrirCancelarCredito(cid, movId) {
  const c = _cache.get(String(cid)) || {};
  const mov = (c.historico || []).find(h => h.id === movId);
  if (!mov) return toast('❌ Crédito não encontrado — atualize a tela', true);
  const v = Math.round(Math.min(Number(mov.valor) || 0, Number(c.saldo) || 0) * 100) / 100;
  if (!(v > 0)) return toast('O cliente já usou todo o saldo — não há o que cancelar', true);
  document.getElementById('cred-overlay')?.remove();
  const el = document.createElement('div');
  el.id = 'cred-overlay';
  el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:14px;';
  el.innerHTML = `<div style="background:#fff;border-radius:16px;max-width:420px;width:100%;box-shadow:0 25px 60px rgba(0,0,0,.3);overflow:hidden;">
    <div style="background:linear-gradient(135deg,#FEF2F2,#fff);padding:14px 18px;border-bottom:1px solid #FECACA;font-weight:900;font-size:16px;color:#991B1B;">🚫 Cancelar crédito</div>
    <div style="padding:14px 18px;display:flex;flex-direction:column;gap:10px;font-size:13px;">
      <div>Crédito de <b>${$c(mov.valor)}</b> · ${esc(mov.motivo || '')} · ${dt(mov.em)}</div>
      <div style="background:#FEF2F2;border-radius:8px;padding:8px 10px;">Vai sair do saldo: <b style="color:#B91C1C;">${$c(v)}</b>${v < Number(mov.valor) ? ' <span style="color:#64748B;">(o cliente já usou parte)</span>' : ''}</div>
      <label style="font-size:12px;font-weight:700;color:#475569;">Motivo do cancelamento
        <input id="cred-motivo" class="fi" maxlength="300" placeholder="Ex.: lançado errado, cliente pediu reembolso…" style="margin-top:4px;width:100%;box-sizing:border-box;"/></label>
      <div style="font-size:11px;color:#64748B;">O crédito não é apagado: fica no histórico como cancelado, com quem e por quê. Pede a senha de operações.</div>
    </div>
    <div style="display:flex;gap:8px;padding:0 18px 16px;">
      <button type="button" id="cred-ok" style="flex:1;background:#B91C1C;color:#fff;border:none;border-radius:10px;padding:11px;font-weight:800;cursor:pointer;">Cancelar crédito</button>
      <button type="button" id="cred-cancelar" style="background:#F1F5F9;border:none;border-radius:10px;padding:11px 14px;font-weight:700;cursor:pointer;">Voltar</button></div></div>`;
  document.body.appendChild(el);
  const fechar = () => el.remove();
  el.querySelector('#cred-cancelar').onclick = fechar;
  setTimeout(() => el.querySelector('#cred-motivo')?.focus(), 50);
  el.querySelector('#cred-ok').onclick = async () => {
    const motivo = el.querySelector('#cred-motivo').value.trim();
    if (motivo.length < 3) return toast('❌ Digite o motivo do cancelamento', true);
    el.style.display = 'none';
    const ok = typeof window.pedirSenhaOperacao === 'function'
      ? await window.pedirSenhaOperacao({ titulo: '🚫 Cancelar crédito de ' + $c(v), subtitulo: 'Confirme a senha para cancelar o crédito', pedirMotivo: false, corHeader: '#B91C1C' })
      : true;
    if (!ok) { el.style.display = 'flex'; return; }
    try {
      const r = await POST('/clients/' + cid + '/creditos/' + encodeURIComponent(movId) + '/cancelar', { motivo });
      toast('✅ Crédito cancelado — saiu ' + $c(-(r?.movimento?.valor || -v)) + ' do saldo');
      fechar();
      carregarCredito(cid, { forcar: true });
    } catch (e) { el.style.display = 'flex'; toast('❌ ' + (e?.message || 'Não deu pra cancelar'), true); }
  };
}
if (typeof window !== 'undefined') { window.abrirRegistrarCredito = abrirRegistrarCredito; window.abrirCancelarCredito = abrirCancelarCredito; }

// ── PAGAMENTO CANCELADO → ESTORNO OU CRÉDITO NA LOJA (Marcia 09/dez) ─────────
// Ao mudar um pagamento APROVADO para Cancelado, pergunta o que foi feito com o
// valor. "Crédito na loja" entra PENDENTE e o admin/gerente aprova depois.
const _APROVADOS = ['Aprovado', 'Pago', 'Pago na Entrega', 'Recebido'];
export function precisaPerguntarDestino(antigo, novo) {
  return novo === 'Cancelado' && _APROVADOS.includes(String(antigo || ''));
}
const _cliDoPedido = (o) => String(o?.client?._id || (typeof o?.client === 'string' ? o.client : '') || o?.clientId || '');
const _valorPago = (o) => {
  const total = Number(o?.total) || 0;
  const falta = Number(o?.pickupParcialPendente) || 0;
  const pago = Number(o?.pickupParcialPago) || 0;
  return Math.round((pago > 0 ? pago : Math.max(0, total - falta)) * 100) / 100;
};

// Abre a caixinha. Resolve com null (desistiu), {destino:'estorno'} ou
// {destino:'credito', valor} — o crédito já fica registrado como pendente.
export function perguntarDestinoPagamentoCancelado(o) {
  return new Promise(resolve => {
    const cid = _cliDoPedido(o);
    const valor = _valorPago(o);
    const num = o?.orderNumber || o?.numero || String(o?._id || '').slice(-5);
    const nomeCli = o?.client?.name || o?.clientName || 'cliente';
    document.getElementById('cred-overlay')?.remove();
    const el = document.createElement('div');
    el.id = 'cred-overlay';
    el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:14px;';
    const opc = (v, tit, sub, dis) => `<label style="display:flex;gap:10px;align-items:flex-start;border:1.5px solid #E2E8F0;border-radius:10px;padding:10px 12px;cursor:${dis ? 'not-allowed' : 'pointer'};opacity:${dis ? .5 : 1};">
        <input type="radio" name="cred-dest" value="${v}" ${dis ? 'disabled' : ''} style="margin-top:3px;"/>
        <span><b>${tit}</b><span style="display:block;font-size:11.5px;color:#64748B;">${sub}</span></span></label>`;
    el.innerHTML = `<div style="background:#fff;border-radius:16px;max-width:430px;width:100%;box-shadow:0 25px 60px rgba(0,0,0,.3);overflow:hidden;">
      <div style="background:linear-gradient(135deg,#FEF3C7,#fff);padding:14px 18px;border-bottom:1px solid #FDE68A;font-weight:900;font-size:16px;color:#92400E;">💳 Cancelar pagamento — pedido #${esc(num)}</div>
      <div style="padding:14px 18px;display:flex;flex-direction:column;gap:10px;font-size:13px;">
        <div>Esse pagamento estava <b>aprovado</b>. O que foi feito com o valor de <b>${$c(valor)}</b>?</div>
        ${opc('estorno', '↩️ O valor foi estornado para o cliente', 'Devolvido pelo Pix, cartão ou link.', false)}
        ${opc('credito', '💰 Deixar como crédito na loja', cid ? `Fica no cadastro de ${esc(nomeCli)} aguardando aprovação do admin/gerente.` : 'Pedido sem cliente cadastrado — não dá para deixar crédito.', !cid)}
        <label id="cred-valor-wrap" style="display:none;font-size:12px;font-weight:700;color:#475569;">Valor do crédito (R$)
          <input id="cred-valor" class="fi" type="number" step="0.01" min="0.01" value="${valor}" style="margin-top:4px;width:100%;box-sizing:border-box;font-size:16px;font-weight:800;"/></label>
      </div>
      <div style="display:flex;gap:8px;padding:0 18px 16px;">
        <button type="button" id="cred-ok" style="flex:1;background:#92400E;color:#fff;border:none;border-radius:10px;padding:11px;font-weight:800;cursor:pointer;">Confirmar cancelamento</button>
        <button type="button" id="cred-cancelar" style="background:#F1F5F9;border:none;border-radius:10px;padding:11px 14px;font-weight:700;cursor:pointer;">Voltar</button></div></div>`;
    document.body.appendChild(el);
    const fim = (r) => { el.remove(); resolve(r); };
    el.querySelector('#cred-cancelar').onclick = () => fim(null);
    el.querySelectorAll('input[name="cred-dest"]').forEach(r => r.onchange = () => {
      el.querySelector('#cred-valor-wrap').style.display = r.value === 'credito' && r.checked ? 'block' : 'none';
    });
    el.querySelector('#cred-ok').onclick = async () => {
      const dest = el.querySelector('input[name="cred-dest"]:checked')?.value;
      if (!dest) return toast('❌ Escolha: estornado ou crédito na loja', true);
      if (dest === 'estorno') return fim({ destino: 'estorno' });
      const v = Math.round((parseFloat(el.querySelector('#cred-valor').value) || 0) * 100) / 100;
      if (!(v > 0)) return toast('❌ Digite o valor do crédito', true);
      const b = el.querySelector('#cred-ok'); b.disabled = true;
      try {
        await POST('/clients/' + cid + '/creditos/solicitar', { valor: v, pedidoId: String(o._id), pedidoNumero: String(num) });
        toast('💰 Crédito de ' + $c(v) + ' aguardando aprovação do admin/gerente');
        carregarCredito(cid, { forcar: true });
        fim({ destino: 'credito', valor: v });
      } catch (e) { b.disabled = false; toast('❌ ' + (e?.message || 'Não deu pra registrar o crédito'), true); }
    };
  });
}

// ── APROVAÇÃO DOS CRÉDITOS PENDENTES (admin/gerente) ─────────
let _pendCarregando = null;
export function carregarCreditosPendentes(forcar = false) {
  if (!_ehGerencia() || !S.token) return Promise.resolve();
  if (!forcar && S._credPendEm && Date.now() - S._credPendEm < 30000) return Promise.resolve();
  if (_pendCarregando) return _pendCarregando;
  S._credPendEm = Date.now();
  _pendCarregando = GET('/clients/creditos/pendentes').then(l => {
    if (!Array.isArray(l)) return;
    const antes = (S._credPend || []).map(x => x.id).join();
    S._credPend = l;
    if (antes !== l.map(x => x.id).join()) _rerender();
  }).catch(() => {}).finally(() => { _pendCarregando = null; });
  return _pendCarregando;
}
export function htmlCreditosPendentes() {
  if (!_ehGerencia()) return '';
  carregarCreditosPendentes();
  const l = S._credPend || [];
  if (!l.length) return '';
  return `<div class="card" style="margin-bottom:14px;border:2px solid #F59E0B;">
    <div class="card-title" style="display:flex;align-items:center;gap:8px;">💰 Créditos aguardando aprovação <span style="background:#F59E0B;color:#fff;border-radius:99px;padding:1px 9px;font-size:12px;font-weight:800;">${l.length}</span></div>
    <div style="display:flex;flex-direction:column;gap:8px;">
    ${l.map(c => `<div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;background:#FFFDF7;">
      <div style="min-width:0;flex:1;">
        <div style="font-weight:800;font-size:14px;">${esc(c.clientName || 'Cliente')} — <span style="color:#15803D;">${$c(c.valor)}</span></div>
        <div style="font-size:12px;color:var(--muted);">${c.pedidoNumero ? 'Pedido #' + esc(c.pedidoNumero) + ' · ' : ''}${esc(c.motivo || '')}</div>
        <div style="font-size:11.5px;color:var(--muted);">Pedido por ${esc(c.por || '—')} · ${dt(c.em)}</div>
      </div>
      <div style="display:flex;gap:6px;">
        <button type="button" onclick="aprovarCreditoPendente('${esc(c.clientId)}','${esc(c.id)}')" style="background:#15803D;color:#fff;border:none;border-radius:8px;padding:8px 14px;font-weight:800;cursor:pointer;">✅ Aprovar</button>
        <button type="button" onclick="recusarCreditoPendente('${esc(c.clientId)}','${esc(c.id)}')" style="background:#fff;color:#B91C1C;border:1px solid #FCA5A5;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer;">Recusar</button>
      </div></div>`).join('')}
    </div></div>`;
}
async function aprovarCreditoPendente(cid, id) {
  try {
    const r = await POST('/clients/' + cid + '/creditos/' + encodeURIComponent(id) + '/aprovar', {});
    toast('✅ Crédito aprovado — saldo do cliente: ' + $c(r?.saldo || 0));
    carregarCredito(cid, { forcar: true }); carregarCreditosPendentes(true);
  } catch (e) { toast('❌ ' + (e?.message || 'Não deu pra aprovar'), true); }
}
function recusarCreditoPendente(cid, id) {
  document.getElementById('cred-overlay')?.remove();
  const el = document.createElement('div');
  el.id = 'cred-overlay';
  el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:14px;';
  el.innerHTML = `<div style="background:#fff;border-radius:16px;max-width:400px;width:100%;box-shadow:0 25px 60px rgba(0,0,0,.3);overflow:hidden;">
    <div style="padding:14px 18px;border-bottom:1px solid #FECACA;font-weight:900;font-size:16px;color:#991B1B;">Recusar crédito</div>
    <div style="padding:14px 18px;"><label style="font-size:12px;font-weight:700;color:#475569;">Motivo da recusa
      <input id="cred-motivo" class="fi" maxlength="300" placeholder="Ex.: valor já foi estornado no Pix" style="margin-top:4px;width:100%;box-sizing:border-box;"/></label></div>
    <div style="display:flex;gap:8px;padding:0 18px 16px;">
      <button type="button" id="cred-ok" style="flex:1;background:#B91C1C;color:#fff;border:none;border-radius:10px;padding:11px;font-weight:800;cursor:pointer;">Recusar</button>
      <button type="button" id="cred-cancelar" style="background:#F1F5F9;border:none;border-radius:10px;padding:11px 14px;font-weight:700;cursor:pointer;">Voltar</button></div></div>`;
  document.body.appendChild(el);
  el.querySelector('#cred-cancelar').onclick = () => el.remove();
  setTimeout(() => el.querySelector('#cred-motivo')?.focus(), 50);
  el.querySelector('#cred-ok').onclick = async () => {
    const motivo = el.querySelector('#cred-motivo').value.trim();
    if (motivo.length < 3) return toast('❌ Escreva o motivo da recusa', true);
    try {
      await POST('/clients/' + cid + '/creditos/' + encodeURIComponent(id) + '/recusar', { motivo });
      toast('Crédito recusado'); el.remove();
      carregarCredito(cid, { forcar: true }); carregarCreditosPendentes(true);
    } catch (e) { toast('❌ ' + (e?.message || 'Não deu pra recusar'), true); }
  };
}
if (typeof window !== 'undefined') { window.aprovarCreditoPendente = aprovarCreditoPendente; window.recusarCreditoPendente = recusarCreditoPendente; }
