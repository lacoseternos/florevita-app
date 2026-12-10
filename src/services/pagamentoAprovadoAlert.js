// ✅ PAGAMENTO APROVADO (Marcia 03/dez/2026)
// Quando o pagamento de um pedido é aprovado, aparece um aviso no canto da tela
// com o número do cliente (pra copiar) e o botão "Copiar /sistema" — a mensagem
// de confirmação com o resumo do pedido, pronta pra colar no WhatsApp dele.
// Depois de 5 s o aviso encolhe numa etiqueta no canto; quando ALGUÉM copia a
// mensagem, o pedido fica marcado (confirmacaoCopiadaEm) e o aviso some de todas.
import { S } from '../state.js';
import { PUT, GET } from './api.js';
import { toast } from '../utils/helpers.js';

const PAGO = new Set(['aprovado', 'pago', 'recebido']);
const JANELA_MS = 2 * 3600e3;          // só pagamentos aprovados nas últimas 2h
const FECHADOS_KEY = 'fv_pag_aprov_fechados';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => 'R$' + (Number(n) || 0).toFixed(2).replace('.', ',');
const num = (o) => String(o.orderNumber || o.numero || '').replace(/^PED-?/i, '');
const fone = (o) => String(o.clientPhone || o.client?.telefone || o.telefone || '').replace(/\D/g, '');
function _fechados() { try { return JSON.parse(localStorage.getItem(FECHADOS_KEY) || '{}') || {}; } catch (_) { return {}; } }
function _fechar(id) { try { const m = _fechados(); m[id] = Date.now(); for (const k of Object.keys(m)) if (Date.now() - m[k] > 864e5) delete m[k]; localStorage.setItem(FECHADOS_KEY, JSON.stringify(m)); } catch (_) {} }

function _elegivel(o) {
  if (!o || !o._id || o.confirmacaoCopiadaEm) return false;
  if (String(o.status || '') === 'Cancelado') return false;
  if (!PAGO.has(String(o.paymentStatus || '').trim().toLowerCase())) return false;
  const t = new Date(o.paymentApprovedAt || 0).getTime();
  if (!t || Date.now() - t > JANELA_MS) return false;
  // Só pedidos em que a gente conversa com o cliente (WhatsApp e site).
  const src = String(o.source || '').toLowerCase(), tipo = String(o.type || o.tipo || '').toLowerCase();
  if (/ifood|giuliana/.test(src) || /balc/.test(tipo) || /balc/.test(src)) return false;
  return !!fone(o);
}

// Mensagem /sistema — confirmação com o resumo do pedido.
const ehSite = (o) => /e-?commerce|site/i.test(String(o?.source || ''));
// Partes comuns: horário com intervalo, endereço etc.
function _dadosEntrega(o) {
  const data = o.scheduledDate ? String(o.scheduledDate).slice(0, 10).split('-').reverse().join('/') : '';
  const per = String(o.scheduledPeriod || '');
  const FAIXA = { 'manhã': 'das 08h às 12h', 'manha': 'das 08h às 12h', 'tarde': 'das 12h30 às 18h', 'noite': 'das 18h às 20h', 'comercial': 'das 08h às 17h' };
  const horario = /espec/i.test(per) && o.scheduledTime ? `entre ${o.scheduledTime}${o.scheduledTimeEnd ? ' e ' + o.scheduledTimeEnd : ''}`
    : /express/i.test(per) ? 'Express (até 2h após o pagamento)'
    : (per ? `turno da ${per.toLowerCase()}${FAIXA[per.toLowerCase()] ? ' (' + FAIXA[per.toLowerCase()] + ')' : ''}` : '');
  const ehEntrega = !/retir/i.test(String(o.type || o.tipo || ''));
  const end = [o.deliveryStreet, o.deliveryNumber, o.deliveryComplement, o.deliveryNeighborhood].filter(Boolean).join(', ');
  return { data, horario, ehEntrega, end };
}
// Modelo escolhido pela Marcia (03/dez): poucos emojis, títulos em negrito.
// Nome só no "Olá" — e só se parecer nome de verdade (às vezes cadastram o número).
function _primeiroNome(o) {
  const n = String(o.clientName || o.client?.nome || '').trim().split(/\s+/)[0] || '';
  return /^[A-Za-zÀ-ÖØ-öø-ÿ]{2,}$/.test(n) ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : '';
}
function _horarioCurto(o) {
  const per = String(o.scheduledPeriod || '').toLowerCase();
  const FAIXA = { 'manhã': '08h às 12h', 'manha': '08h às 12h', 'tarde': '12h30 às 18h', 'noite': '18h às 20h', 'comercial': '08h às 17h' };
  if (/espec/.test(per) && o.scheduledTime) return `entre ${o.scheduledTime}${o.scheduledTimeEnd ? ' e ' + o.scheduledTimeEnd : ''}`;
  if (/express/.test(per)) return 'Express (até 2h após o pagamento)';
  return per ? `${per}${FAIXA[per] ? ' (' + FAIXA[per] + ')' : ''}` : '';
}
function _blocoPedido(o, { taxa = false } = {}) {
  const { data, ehEntrega, end } = _dadosEntrega(o);
  const hr = _horarioCurto(o);
  const itens = (o.items || []).map(i => `${Number(i.qty) || 1}x ${i.name || ''}`).join(', ');
  const fee = Number(o.deliveryFee) || 0;
  return [
    itens ? `*Itens:* ${itens}` : '',
    o.recipient ? `*Para:* ${o.recipient}` : '',
    data ? `*${ehEntrega ? 'Entrega' : 'Retirada'}:* ${data}${hr ? ' · ' + hr : ''}` : '',
    ehEntrega && end ? `*Endereço:* ${end}` : '',
    taxa && ehEntrega ? `*Taxa de entrega:* ${fee > 0 ? brl(fee) : 'grátis'}` : '',
    `*Total:* ${brl(o.total)}`,
  ];
}
const _fraseFoto = (o) => `Assim que ficar pronto, enviaremos uma foto para você ver como ficou antes ${_dadosEntrega(o).ehEntrega ? 'de sair para a entrega' : 'da retirada'}.`;
const _limpa = (linhas) => linhas.filter(l => l !== null).filter((l, i, a) => !(l === '' && (i === 0 || a[i - 1] === ''))).join('\n').trim();
// Pedido do SITE: boas-vindas — o cliente ainda não falou com a gente.
export function mensagemSite(o, atendente = '') {
  const nome = _primeiroNome(o);
  return _limpa([
    `Olá${nome ? ', ' + nome : ''}! Aqui é da *Floricultura Laços Eternos*.`,
    `Já recebemos o seu pedido *#${num(o)}* pelo site e o pagamento está confirmado ✅`, '',
    ..._blocoPedido(o, { taxa: true }).filter(Boolean), '',
    _fraseFoto(o), '',
    `Qualquer dúvida, é só responder por aqui${atendente ? ' — me chamo ' + atendente : ''} 😊🌹`,
  ]);
}
export function mensagemSistema(o) {
  const nome = _primeiroNome(o);
  const vendedora = String(o.vendedorNome || o.createdByName || o.criadoPorNome || '').trim().split(/\s+/)[0];
  return _limpa([
    `Olá${nome ? ', ' + nome : ''}! ✅ Pagamento confirmado.`,
    `Seu pedido *#${num(o)}* já está na nossa fila de produção.`, '',
    ..._blocoPedido(o).filter(Boolean), '',
    _fraseFoto(o), '',
    `Qualquer dúvida, estou à disposição${vendedora ? ' — me chamo ' + vendedora : ''} 😊🌹`,
  ]);
}

// 📋 Resumo do pedido pelo botão da janela do pedido (Marcia 10/dez): mesma
// mensagem do aviso "Copiar /sistema", sem esperar o aviso aparecer.
export async function copiarResumoPedido(id) {
  const o = (S.orders || []).find(y => String(y._id) === String(id)) || {};
  let full = o; try { const r = await GET('/orders/' + id); if (r && r._id) full = { ...o, ...r }; } catch (_) {}
  if (!full._id) return toast('Pedido não encontrado', true);
  const atendente = String(S.user?.name || S.user?.nome || '').trim().split(/\s+/)[0];
  if (!(await _copiar(ehSite(full) ? mensagemSite(full, atendente) : mensagemSistema(full)))) return toast('Não consegui copiar', true);
  toast('✅ Resumo copiado — cole na conversa do cliente.');
  const pago = PAGO.has(String(full.paymentStatus || '').trim().toLowerCase());
  if (pago && !full.confirmacaoCopiadaEm) {
    try {
      const por = S.user?.name || S.user?.nome || '', em = new Date().toISOString();
      await PUT('/orders/' + id, { confirmacaoCopiadaEm: em, confirmacaoCopiadaPor: por });
      const x = (S.orders || []).find(y => String(y._id) === String(id)); if (x) { x.confirmacaoCopiadaEm = em; x.confirmacaoCopiadaPor = por; }
      document.querySelector(`[data-pag-aprov="${id}"]`)?.remove();
    } catch (_) {}
  }
}


async function _copiar(txt) {
  try { await navigator.clipboard.writeText(txt); return true; }
  catch (_) { const t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} t.remove(); return ok; }
}
function _box() {
  let b = document.getElementById('fv-pag-aprov');
  if (!b) {
    b = document.createElement('div'); b.id = 'fv-pag-aprov';
    b.setAttribute('style', 'position:fixed;top:76px;right:16px;z-index:99990;display:flex;flex-direction:column;gap:8px;align-items:flex-end;max-width:360px;width:calc(100vw - 32px);pointer-events:none;font-family:DM Sans,system-ui,sans-serif;');
    document.body.appendChild(b);
  }
  return b;
}
const _mostrados = new Set();
function _card(o) {
  const id = String(o._id);
  const el = document.createElement('div');
  el.dataset.pagAprov = id;
  // Cor e ícone do canal (Marcia 03/dez): WhatsApp verde, site roxo. Visual
  // claro com faixa lateral — diferente do card cheio de "Novo pedido no site".
  const site = ehSite(o);
  const cor = site ? '#7C3AED' : '#16A34A', claro = site ? '#F5F3FF' : '#F0FDF4';
  const ico = site ? '/icones/ecommerce.png' : '/icones/whatsapp.png';
  el.setAttribute('style', `pointer-events:auto;width:100%;background:#fff;border:1.5px solid ${cor};border-left:6px solid ${cor};border-radius:12px;box-shadow:0 10px 26px rgba(0,0,0,.16);overflow:hidden;`);
  const tel = fone(o);
  el.innerHTML = `<div style="background:${claro};color:${cor};padding:7px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <span style="display:flex;align-items:center;gap:7px;"><img src="${ico}" alt="" style="width:22px;height:22px;object-fit:contain;" onerror="this.style.display='none'"/>
        <b style="font-size:12.5px;">💳 Pagamento aprovado · ${site ? 'Site' : 'WhatsApp'} · #${esc(num(o))}</b></span>
      <button type="button" data-x title="Fechar só pra mim" style="background:#fff;border:1px solid ${cor};color:${cor};border-radius:6px;width:22px;height:22px;cursor:pointer;line-height:1;">×</button></div>
    <div data-corpo style="padding:10px 12px;font-size:12.5px;color:#1F2937;">
      <div style="font-weight:700;">${esc(o.clientName || '')} · ${brl(o.total)}</div>
      <div style="display:flex;align-items:center;gap:6px;margin-top:6px;"><span style="font-family:monospace;font-size:13px;font-weight:800;">${esc(tel)}</span>
        <button type="button" data-tel style="border:1px solid #CBD5E1;background:#fff;border-radius:7px;padding:3px 8px;font-size:11px;font-weight:700;cursor:pointer;">📋 copiar número</button></div>
      <button type="button" data-msg style="margin-top:8px;width:100%;background:${cor};color:#fff;border:none;border-radius:9px;padding:9px;font-size:12.5px;font-weight:800;cursor:pointer;">${site ? '📋 Copiar mensagem de boas-vindas (site)' : '📋 Copiar /sistema (confirmação do pedido)'}</button>
    </div>`;
  el.querySelector('[data-x]').onclick = () => { _fechar(id); el.remove(); };
  el.querySelector('[data-tel]').onclick = async () => { if (await _copiar(tel)) toast('📋 Número copiado'); };
  el.querySelector('[data-msg]').onclick = async () => {
    let full = o; try { const r = await GET('/orders/' + id); if (r && r._id) full = { ...o, ...r }; } catch (_) {}
    const atendente = String(S.user?.name || S.user?.nome || '').trim().split(/\s+/)[0];
    if (!(await _copiar(ehSite(full) ? mensagemSite(full, atendente) : mensagemSistema(full)))) return toast('Não consegui copiar', true);
    toast('✅ Mensagem copiada — cole na conversa do cliente.');
    el.remove(); _fechar(id);
    try {
      const por = S.user?.name || S.user?.nome || '';
      await PUT('/orders/' + id, { confirmacaoCopiadaEm: new Date().toISOString(), confirmacaoCopiadaPor: por });
      const x = (S.orders || []).find(y => String(y._id) === id); if (x) { x.confirmacaoCopiadaEm = new Date().toISOString(); x.confirmacaoCopiadaPor = por; }
    } catch (_) { /* fica só local */ }
  };
  // Depois de 5 s encolhe numa etiqueta (continua até alguém copiar).
  setTimeout(() => {
    const c = el.querySelector('[data-corpo]'); if (!c || !el.isConnected) return;
    c.style.display = 'none'; el.style.width = 'auto'; el.style.cursor = 'pointer'; el.title = 'Clique para abrir';
    el.onclick = (e) => { if (e.target.closest('button')) return; c.style.display = ''; el.style.width = '100%'; el.onclick = null; };
  }, 5000);
  return el;
}

function _checar() {
  try {
    if (!S.user || /entregador/i.test(String(S.user.role || '') + String(S.user.cargo || ''))) return;
    const fechados = _fechados(), box = _box();
    // some de quem já copiou (outra pessoa) ou já saiu da janela
    box.querySelectorAll('[data-pag-aprov]').forEach(el => { const o = (S.orders || []).find(y => String(y._id) === el.dataset.pagAprov); if (!o || !_elegivel(o)) el.remove(); });
    for (const o of (S.orders || [])) {
      const id = String(o._id || '');
      if (!_elegivel(o) || fechados[id] || box.querySelector(`[data-pag-aprov="${id}"]`)) continue;
      if (_mostrados.has(id) && !box.querySelector(`[data-pag-aprov="${id}"]`) && fechados[id]) continue;
      _mostrados.add(id);
      box.appendChild(_card(o));
    }
  } catch (_) { /* silencioso */ }
}

let _t = null;
export function startPagamentoAprovado() {
  if (_t) return;
  setTimeout(_checar, 8000);
  _t = setInterval(_checar, 15000);
}
