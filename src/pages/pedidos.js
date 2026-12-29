import { fotosDoProduto, carregarFotosCombo } from '../utils/fotosCombo.js';
import { formasDoPedido, somarPorForma } from '../utils/formasPagamento.js';
import { S, BAIRROS_MANAUS, DELIVERY_FEES } from '../state.js';
import { $c, $d, sc, ini, esc, fmtOrderNum, normalizePaymentStatus, PAY_STATUS_OPTIONS } from '../utils/formatters.js';
import { GET, PUT, PATCH, DELETE, POST } from '../services/api.js';
import { ehGerencia } from '../services/comprovantes.js';
import { blocoVendedora } from '../services/vendedoraCorrecao.js';
import { toast, searchOrders, renderOrderSearchBar, casaLocalizador } from '../utils/helpers.js';
import { can, findColab, getColabs } from '../services/auth.js';
import { invalidateCache } from '../services/cache.js';
import { getTurnoPedido } from '../utils/zonasManaus.js';
import { isAdmin, normalizeUnidade, labelUnidade, filtrarPedidosParaListagem, siglaUnidade } from '../utils/unidadeRules.js';
import { isVendaRealizada } from '../utils/sales.js';
import { isExpress, expressTexto, expressSelo, horaExpress } from '../utils/express.js';

// Horário da entrega como a equipe lê: intervalo exato ("13:00 - 14:00") ou o
// turno. "Horário específico" nunca aparece sozinho quando há hora gravada.
function horarioEntrega(o) {
  if (isExpress(o)) return expressTexto(o);
  const h = (v) => { const t = String(v || '').trim(); return t && t !== '00:00' ? t : ''; };
  const ini = h(o?.scheduledTime), fim = h(o?.scheduledTimeEnd);
  if (ini && fim) return `${ini} - ${fim}`;
  return ini || String(o?.scheduledPeriod || '');
}
import { escolherNoPronto } from '../services/escolhaPronto.js';
import { seloReentrega } from '../utils/taxaReentrega.js';
import { saldoAoMudarTotal, saldoAberto, totalSalvo } from '../utils/valorFalta.js';

// ── VALOR DO ITEM — tolerante ao campo (CORRIGE "item não conta no total") ──
// Backend grava o item como { nome, quantidade, preco, subtotal }; PDV/legado
// usa { name, qty, price/unitPrice, totalPrice }. Itens que vinham só com
// `preco`/`subtotal` (ex.: combos que acompanham, pedidos da loja) contavam 0.
// Pega o 1º valor POSITIVO entre os campos possíveis (0 não mascara real).
// ── Quem é a VENDEDORA e QUEM LANÇOU o pedido (p/ filtros e exibição) ──
// Vendedora = quem leva o crédito (vendedorNome, com fallback pra quem lançou).
// Quem lançou = a atendente que criou o pedido (criadoPorNome + fallbacks).
// "Thayssa (você)" é a mesma Thayssa — tira o sufixo pra não duplicar no filtro.
const _semVoce = (n) => String(n || '').replace(/\s*\(voc[eê]\)\s*$/i, '').trim();
const _vendedoraDe = (o) => _semVoce(o?.vendedorNome || o?.createdByName || o?.criadoPorNome || '');
const _lancadoPor = (o) => {
  let n = o?.criadoPorNome || o?.createdByName || o?.criadoPorName || o?.atendente || o?.user || '';
  if (!n && o?.criadoPor && Array.isArray(S.users)) { const u = S.users.find(x => x._id === o.criadoPor); if (u) n = u.name || u.nome || ''; }
  if (!n && o?.createdBy && !/^[a-f0-9]{24}$/i.test(String(o.createdBy))) n = o.createdBy;
  return _semVoce(n);
};
// Filtros de pessoa (vendedora / quem lançou) só com usuárias ATIVAS
// (colaboradoras ativas + usuários do sistema), sem entregador nem Painel TV.
// Marcia (30/out/2026).
const _normNome = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
// ── RECUPERAÇÃO DE CLIENTES: SITE E WHATSAPP (Marcia 04/nov/2026) ──
// Pedido sem pagamento há mais de 10 min, dos últimos 7 dias, de cliente que não
// pagou outro pedido depois e com entrega ainda possível. Por cliente, só o mais
// recente. No WhatsApp, só pedido em aberto que depende de pagamento online:
// cancelado pela equipe, pagar na entrega ou na retirada e dinheiro ficam de fora.
const RESGATE = 'Recuperação';
// 🌸 Recuperação só dos pedidos da Flower Friday (Marcia 27/nov).
const RESGATE_FF = '🌸 Recuperação Flower Friday';
const _ehFF = (o) => String(o.campanha || '') === 'flower-friday';
const _ehSite = (o) => /e-?commerce|site/i.test(String(o.source || ''));
const _ehWhats = (o) => { const c = String(o.source || '').toLowerCase(); return c === '' || c === 'pdv' || c.includes('whatsapp'); };
// Recuperação (Marcia 02/dez): entram também os CANCELADOS sem pagamento
// (abandonado, desistiu…), exceto pedido duplicado (o cliente já tem outro).
const _ehDuplicado = (o) => /duplicad/i.test(String(o.motivoCancelamento || ''));
function _podeRecuperar(o) {
  // Marcia 09/dez: pedido CANCELADO não entra mais na Recuperação.
  if (o.status === 'Cancelado' || /cancelad/i.test(String(o.status || ''))) return false;
  if (_ehSite(o)) return o.status === 'Aguardando';
  if (!_ehWhats(o) || o.status !== 'Aguardando') return false;
  if (!/^(aguardando pagamento|cancelado)$/i.test(String(o.paymentStatus || '').trim())) return false;
  return !/dinheiro|entrega|retirada|bemol|giuliana|ifood/i.test(String(o.payment || ''));
}
const _foneResg = (o) => String(o.clientPhone || '').replace(/\D/g, '').slice(-9);
const _pagoResg = (o) => /aprov|pago|recebid/i.test(String(o.paymentStatus || ''));
// Só vale resgatar se ainda dá tempo de entregar (Marcia 04/nov). Sem data, vale.
export function entregaAindaPossivel(o, agora = Date.now()) {
  const dia = String(o.scheduledDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return true;
  const m = new Date(agora - 4 * 3600e3), hoje = m.toISOString().slice(0, 10);
  if (dia !== hoje) return dia > hoje;
  const min = m.getUTCHours() * 60 + m.getUTCMinutes();
  const hm = (s) => { const x = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return x ? +x[1] * 60 + +x[2] : null; };
  const per = String(o.scheduledPeriod || '').toLowerCase();
  const limite = hm(o.scheduledTimeEnd) ?? hm(o.scheduledTime) ?? (/manh/.test(per) ? 750 : /noite/.test(per) ? 1200 : 1080);
  return min < limite;
}
export function pedidosParaResgate(orders, agora = Date.now()) {
  const pagoDepois = {}, ultimo = new Map();
  const hojeMz = new Date(agora - 4 * 3600e3).toISOString().slice(0, 10);
  for (const o of orders || []) { const f = _foneResg(o); if (f && _pagoResg(o)) pagoDepois[f] = Math.max(pagoDepois[f] || 0, +new Date(o.createdAt)); }
  for (const o of orders || []) {
    const f = _foneResg(o), t = +new Date(o.createdAt);
    if (!f || _pagoResg(o) || !_podeRecuperar(o)) continue;
    // Data de entrega já passou: ainda vale chamar (dá pra reagendar), por até 7 dias.
    // Marcia (08/dez): entra com 10 min sem pagamento (antes eram 30).
    if (agora - t < 10 * 60000 || agora - t > 7 * 864e5 || (pagoDepois[f] || 0) >= t) continue;
    // Marcia 09/dez: entrega em dia que já passou não tem mais o que recuperar —
    // só pedidos com entrega de HOJE em diante (sem data, entra).
    const dia = String(o.scheduledDate || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dia) && dia < hojeMz) continue;
    if (!ultimo.has(f) || +new Date(ultimo.get(f).createdAt) < t) ultimo.set(f, o);
  }
  // Marcia 09/dez: o copiado CONTINUA na lista (botão cinza + quem copiou).
  return new Set([...ultimo.values()].map(o => String(o._id)));
}
// Pedidos da Flower Friday sem pagamento (15 min+), 1 por cliente, entrega ainda possível.
export function pedidosParaResgateFF(orders, agora = Date.now()) {
  const pagoDepois = {}, ultimo = new Map();
  for (const o of orders || []) { const f = _foneResg(o); if (f && _pagoResg(o)) pagoDepois[f] = Math.max(pagoDepois[f] || 0, +new Date(o.createdAt)); }
  for (const o of orders || []) {
    if (!_ehFF(o)) continue;
    const f = _foneResg(o), t = +new Date(o.createdAt);
    if (!f || _pagoResg(o) || !_podeRecuperar(o)) continue;
    if (!entregaAindaPossivel(o, agora)) continue;
    if (agora - t < 15 * 60000 || (pagoDepois[f] || 0) >= t) continue;
    if (!ultimo.has(f) || +new Date(ultimo.get(f).createdAt) < t) ultimo.set(f, o);
  }
  return new Set([...ultimo.values()].map(o => String(o._id)));
}
export function mensagemResgate(o) {
  const nome = String(o.clientName || '').trim().split(/\s+/)[0] || 'tudo bem';
  const num = ((o.orderNumber || o.numero || '') + '').replace(/^PED-?/i, '');
  const itens = (o.items || []).map(i => `• ${i.qty || i.quantidade || 1}x ${i.name || i.nome || ''}`).join('\n');
  const data = o.scheduledDate ? String(o.scheduledDate).slice(0, 10).split('-').reverse().join('/') : '';
  const total = 'R$ ' + (Number(o.total) || 0).toFixed(2).replace('.', ',');
  const dados = `${itens}${o.recipient ? '\n💐 Para: ' + o.recipient : ''}${data ? '\n📅 Entrega: ' + data + (horarioEntrega(o) ? ' (' + horarioEntrega(o) + ')' : '') : ''}\n💎 Total: *${total}*`;
  if (_ehFF(o)) {
    // Preço antigo RISCADO no WhatsApp (~texto~) e o da Flower Friday em negrito.
    const brl = (n) => 'R$ ' + (Number(n) || 0).toFixed(2).replace('.', ',');
    let cheioTotal = 0, pagoTotal = 0;
    const linhas = (o.items || []).map(i => {
      const q = Number(i.qty || i.quantidade || 1) || 1;
      const pid = String(i.product || i.productId || '');
      const pr = (S.products || []).find(p => String(p._id || p.id) === pid || (p.name && p.name === (i.name || i.nome)));
      const cheio = Number(pr?.salePrice ?? pr?.preco ?? pr?.price ?? 0) * q;
      const pago = Number(i.totalPrice ?? i.subtotal ?? ((i.unitPrice ?? i.preco ?? i.price ?? 0) * q)) || 0;
      cheioTotal += cheio > pago ? cheio : pago; pagoTotal += pago;
      const preco = pago > 0 ? (cheio > pago + 0.009 ? ` — ~${brl(cheio)}~ *${brl(pago)}*` : ` — ${brl(pago)}`) : (/brinde/i.test(i.name || '') ? ' — 🎁 grátis' : '');
      return `• ${q}x ${i.name || i.nome || ''}${preco}`;
    }).join('\n');
    const tot = Number(o.total) || 0;
    const economia = cheioTotal - pagoTotal;
    const dadosFF = `${linhas}${o.recipient ? '\n💐 Para: ' + o.recipient : ''}${data ? '\n📅 Entrega: ' + data + (horarioEntrega(o) ? ' (' + horarioEntrega(o) + ')' : '') : ''}\n💎 Total: ${economia > 0.009 ? '~' + brl(tot + economia) + '~ ' : ''}*${brl(tot)}*${economia > 0.009 ? '\n🎉 Você economiza ' + brl(economia) : ''}`;
    return `Olá, ${nome}! 🌸 Aqui é da Floricultura Laços Eternos.\n\nVi que o pagamento do seu pedido da *Flower Friday*${num ? ' *#' + num + '*' : ''} ainda não foi concluído:\n\n${dadosFF}\n\nOs *15% OFF* e o *brinde* valem só hoje, até as 17h30! 🎁 Posso te mandar o link ou os dados do Pix pra garantir? 😊`;
  }
  // Data passou ou pedido cancelado: oferece reagendar (Marcia 02/dez).
  if (!entregaAindaPossivel(o) || o.status === 'Cancelado') return `Olá, ${nome}! 🌹 Aqui é da Floricultura Laços Eternos.\n\nVi que o seu pedido${num ? ' *#' + num + '*' : ''} acabou não sendo concluído:\n\n${dados}\n\nAinda quer presentear? Posso reagendar para uma nova data e te enviar o pagamento por Pix ou link — do jeito que for mais fácil pra você. 💐😊`;
  // Aguardando pagamento (site e WhatsApp): opção 2 escolhida pela Marcia (08/dez).
  return `Oi, ${nome}! 🌷 Tudo bem?\nAqui é da Floricultura Laços Eternos.\n\nSeu pedido${num ? ' *#' + num + '*' : ''} está separado, só falta a confirmação do pagamento para reservarmos o horário de entrega:\n\n${dados}\n\nTeve alguma dificuldade no pagamento?\nPosso enviar o Pix ou um novo link, é só me dizer 💐`;
}
// Na aba Resgate: só o necessário para chamar o cliente.
function tabelaResgate(lista) {
  const dt = (v) => v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  return `<div style="overflow-x:auto;"><table><thead><tr><th>Pedido</th><th>Canal</th><th>Cliente</th><th>Contato</th><th>Itens</th><th>Total</th><th>Venda</th><th>Entrega</th><th></th></tr></thead><tbody>${[...lista].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map(o => `<tr>
    <td style="font-weight:800;color:var(--rose);white-space:nowrap;">#${esc(String(o.orderNumber || o.numero || '').replace(/^PED-?/i, ''))}</td>
    <td style="font-size:12px;white-space:nowrap;">${_ehFF(o) ? '🌸 Flower Friday' : _ehSite(o) ? '🌐 Site' : '💬 WhatsApp'}</td>
    <td style="font-weight:600;">${esc(o.clientName || '—')}</td>
    <td style="white-space:nowrap;">${esc(o.clientPhone || '—')}</td>
    <td style="font-size:12px;">${(o.items || []).map(i => `${i.qty || i.quantidade || 1}x ${esc(i.name || i.nome || '')}`).join('<br>')}</td>
    <td style="font-weight:700;white-space:nowrap;">${$c(o.total || 0)}</td>
    <td style="font-size:12px;white-space:nowrap;">${dt(o.createdAt)}</td>
    <td style="font-size:12px;white-space:nowrap;">${o.scheduledDate ? String(o.scheduledDate).slice(0, 10).split('-').reverse().join('/') : '—'}${horarioEntrega(o) ? '<br>' + esc(horarioEntrega(o)) : ''}</td>
    <td>${botaoResgate(o)}</td></tr>`).join('')}</tbody></table></div>`;
}
function botaoResgate(o) {
  const hm = o.resgateChamadoEm ? new Date(o.resgateChamadoEm).toLocaleString('pt-BR', { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  // Marcia 09/dez: já copiado = botão cinza e travado (não chamar o cliente 2x);
  // pendente = verde.
  if (hm) return `<div style="white-space:nowrap;"><button type="button" class="btn btn-xs" disabled style="background:#E5E7EB;color:#6B7280;border:1px solid #D1D5DB;cursor:not-allowed;">✔️ Mensagem copiada</button><div style="font-size:10px;color:#6B7280;font-weight:700;margin-top:3px;">${esc(o.resgateChamadoPor || 'Alguém')} copiou em ${hm}</div></div>`;
  return `<div style="white-space:nowrap;"><button type="button" class="btn btn-xs" style="background:#16A34A;color:#fff;border:1px solid #15803D;" onclick="event.stopPropagation();window.resgateCopiar('${o._id}')">📋 Copiar mensagem</button></div>`;
}
const _chaveOcultas = () => 'fv_ocultar_vendas_' + String(S.user?._id || S.user?.id || '');
function _vendasOcultas() { try { return localStorage.getItem(_chaveOcultas()) === '1'; } catch (_) { return false; } }
window.pedOcultarVendas = (on) => {
  try { if (on) localStorage.setItem(_chaveOcultas(), '1'); else localStorage.removeItem(_chaveOcultas()); } catch (_) {}
  import('../main.js').then(m => m.render()).catch(() => {});
};
window.resgateCopiar = async (id) => {
  const o = (S.orders || []).find(x => String(x._id) === String(id)); if (!o) return;
  if (o.resgateChamadoEm) return toast('Essa mensagem já foi copiada por ' + (o.resgateChamadoPor || 'outra pessoa') + '.', true);
  // Flower Friday: busca o pedido completo (preço pago de cada item) pro riscado.
  let base = o;
  if (_ehFF(o)) { try { const full = await GET('/orders/' + id); if (full && Array.isArray(full.items)) base = { ...o, items: full.items }; } catch (_) {} }
  try { await navigator.clipboard.writeText(mensagemResgate(base)); toast('📋 Mensagem copiada! Cole no WhatsApp do cliente.'); }
  catch (_) { return toast('Não consegui copiar. Tente de novo.', true); }
  const campos = { resgateChamadoEm: new Date().toISOString(), resgateChamadoPor: S.user?.name || S.user?.nome || '' };
  Object.assign(o, campos);
  PUT('/orders/' + id, campos).catch(() => {});
  import('../main.js').then(m => m.render()).catch(() => {});
};

function _nomesAtivos() {
  const set = new Set();
  for (const c of getColabs()) {
    if (!c || c.active === false || c.ativo === false) continue;
    if (/entregador/i.test(String(c.cargo || '')) || /painel\s*tv/i.test(String(c.name || ''))) continue;
    set.add(_normNome(c.name || c.nome));
  }
  for (const u of (Array.isArray(S.users) ? S.users : [])) if (u && u.active !== false && u.ativo !== false) set.add(_normNome(u.name || u.nome));
  if (S.user) set.add(_normNome(S.user.name || S.user.nome));
  set.delete('');
  return set;
}
const _numItem = (...vals) => { for (const v of vals) { const n = Number(v); if (Number.isFinite(n) && n > 0) return n; } return 0; };
const _normItem = (s) => String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').trim();
const _itQty   = (it) => { const q = Number(it?.qty ?? it?.quantidade ?? 1); return (Number.isFinite(q) && q > 0) ? q : 1; };
const _itUnit  = (it) => {
  const v = _numItem(it?.price, it?.unitPrice, it?.preco, it?.salePrice);
  if (v > 0) return v;
  // Fallback: item gravado SEM preço (ex.: buquê/polaroid antigos com
  // totalPrice:0 e sem price). Busca o preço no catálogo por id ou nome.
  const pid = it?.product || it?.produtoId;
  const nm  = _normItem(it?.name || it?.nome);
  const prod = (S.products || []).find(p =>
    (pid && String(p._id) === String(pid)) || (nm && _normItem(p.name) === nm)
  );
  return prod ? _numItem(prod.salePrice, prod.preco, prod.price) : 0;
};
const _itLine  = (it) => { const tp = _numItem(it?.totalPrice, it?.subtotal); return tp > 0 ? tp : _itUnit(it) * _itQty(it); };

// ── PRIORIDADE por antecedencia — DESATIVADO ─────────────────
// A usuaria pediu pra remover essas etiquetas (🎯 PRIORIDADE ALTA,
// 🎯 PRIORIDADE, 📅 ANTECIPADO). Mantemos as funcoes exportadas pra
// nao quebrar imports/refs no codigo, mas sempre retornam level 0
// (= sem etiqueta) e isOrderPriorityCritical=false (sem destaque).
export function getOrderPriority(o) {
  return { level: 0, days: 0 };
}
export function isOrderPriorityCritical(o) {
  return false;
}

// Pre-carrega notas fiscais ao abrir a tela Pedidos.
// IMPORTANTE: sempre busca no primeiro render da tela + a cada 10s.
// Isso garante que o botao rosa 🖨️ (nota ja emitida) esteja SEMPRE
// atualizado — critico para nao emitir nota duplicada em outro dispositivo.
// O polling global tambem sincroniza a cada 10s, mas aqui forcamos um
// fetch imediato ao ENTRAR na tela para nao precisar esperar o proximo
// ciclo de polling (que pode estar no meio de um ciclo longo).
let _notasLastLoad = 0;
function preloadNotas() {
  const REFRESH_MS = 10000; // recarrega a cada 10s ao navegar
  const now = Date.now();
  const isStale = (now - _notasLastLoad) > REFRESH_MS;
  if (!isStale && Array.isArray(window.S?._notasFiscais)) return;
  _notasLastLoad = now;
  import('./notas-fiscais.js').then(m => {
    if (m.loadNotas) m.loadNotas({ consultarPendentes: false }).catch(() => {});
  }).catch(() => {});
}

// ── Helper: render() via dynamic import ───────────────────────
async function render(){
  const { render:r } = await import('../main.js');
  r();
}

// ── Helper: setPage via dynamic import ────────────────────────
async function setPage(pg){
  const { setPage:sp } = await import('../main.js');
  sp(pg);
}

// ── Helper: logActivity via dynamic import ────────────────────
async function logActivity(type, order){
  const mod = await import('../utils/helpers.js');
  if(typeof mod.logActivity === 'function') mod.logActivity(type, order);
}

// ── Helper: registrarReceitaVenda ─────────────────────────────
function registrarReceitaVenda(o){
  try{
    const entries = JSON.parse(localStorage.getItem('fv_financial')||'[]');
    // Evita duplicata: verifica se ja existe entrada para este pedido
    if(entries.find(e=>e.orderId===o._id && e.type==='receita')) return;
    const entry = {
      id: 'venda_'+o._id,
      orderId: o._id,
      orderNumber: o.orderNumber,
      type: 'receita',
      categoria: 'Venda',
      descricao: `Venda ${o.orderNumber} — ${o.client?.name||o.clientName||'Cliente'}`,
      valor: o.total||0,
      payment: o.payment||'—',
      unit: o.unit||'—',
      status: 'Recebido',
      date: new Date().toISOString(),
      createdBy: S.user?.name||'Sistema',
    };
    entries.unshift(entry);
    localStorage.setItem('fv_financial', JSON.stringify(entries));
    S.financialEntries = entries;
  }catch(e){ console.warn('registrarReceitaVenda:', e); }
}

// ── Helper: sendDeliveryNotification ──────────────────────────
async function sendDeliveryNotification(order){
  try{
    const mod = await import('../utils/helpers.js');
    if(typeof mod.sendWhatsAppDeliveryConfirm === 'function') mod.sendWhatsAppDeliveryConfirm(order);
  }catch(e){ /* silencioso */ }
}

// ── Helper: printComanda via dynamic import ───────────────────
async function printComanda(orderId){
  try{
    const mod = await import('./impressao.js');
    if(typeof mod.printComanda === 'function') mod.printComanda(orderId);
    else console.error('[pedidos] printComanda nao exportado em impressao.js');
  }catch(e){ console.error('[pedidos] erro ao carregar printComanda:', e); }
}

// ── Helper: printCard via dynamic import ──────────────────────
async function printCard(orderId){
  try{
    const mod = await import('./impressao.js');
    if(typeof mod.printCard === 'function') mod.printCard(orderId);
    else console.error('[pedidos] printCard nao exportado em impressao.js');
  }catch(e){ console.error('[pedidos] erro ao carregar printCard:', e); }
}

// Expor helpers no window para onclick inline
// IMPORTANTE: NAO sobrescreve window.printComanda/printCard — essas sao
// setadas no main.js com a referencia DIRETA de impressao.js (sincrona).
// Se sobrescrevessemos aqui com o wrapper async local, quebrava os
// onclick="printComanda('id')" dos botoes inline.
if(typeof window !== 'undefined'){
  window.showOrderViewModal = showOrderViewModal;
  window.showEditOrderModal = showEditOrderModal;
  window.setPage = window.setPage || function(pg){ setPage(pg); };

  // ── Gerar/atualizar LINK de pagamento (Mercado Pago) de um pedido existente.
  // Regenera SEMPRE com o valor ATUAL do pedido (order.total) — se o valor foi
  // editado, o novo link já sai com o valor certo. Reusa o modal do PDV (QR +
  // copiar + WhatsApp + verificação automática de pagamento).
  window.gerarLinkPagamentoPedido = async (orderId) => {
    const o = (S.orders||[]).find(x => String(x._id) === String(orderId));
    if (!o) { toast('Pedido não encontrado', true); return; }
    const PAGOS = new Set(['Aprovado','Pago','Pago na Entrega','Recebido','aprovado','pago','recebido']);
    if (PAGOS.has(String(o.paymentStatus||''))) { toast('⚠️ Pedido já está pago — não precisa de novo link.', true); return; }
    try {
      const mod = await import('./pdv.js');
      // Pergunta QUANTO o link vai cobrar — permite cobrar só uma parte
      // (o restante vira saldo devedor e aparece como FALTA no Dashboard).
      let valorLink = null;
      if (mod.askMpLinkAmount) {
        valorLink = await mod.askMpLinkAmount(o);
        if (valorLink == null) return; // cancelou
      }
      toast('⏳ Gerando link...');
      const r = await POST('/public/mp/create-preference',
        valorLink == null ? { orderId: o._id } : { orderId: o._id, amount: valorLink });
      if (!r || !r.initPoint) throw new Error(r?.error || 'Resposta inválida');
      // Usa o número REAL do pedido (evita o código alfanumérico do _id).
      if (r.orderNumber) o.orderNumber = r.orderNumber;
      if (mod.showMpLinkModal) mod.showMpLinkModal(o, r.initPoint, r.amount, { parcial: r.parcial, restante: r.restante, totalPedido: r.totalPedido });
      else { try { await navigator.clipboard.writeText(r.initPoint); toast('📋 Link copiado!'); } catch(_){ toast('Link: ' + r.initPoint); } }
    } catch (e) {
      const msg = String(e?.message||'').includes('nao configurado')
        ? '❌ Mercado Pago não configurado em Configurações > Integrações'
        : '❌ Erro ao gerar link: ' + (e?.message||'');
      toast(msg, true);
    }
  };

  // Senha de alteracao de pedido (fallback para outros cargos)
  const PWD_ALTERAR_PEDIDO = '2233';

  // Tenta editar um pedido. ADMIN, GERENTE e ATENDIMENTO editam DIRETO
  // (sem senha). Demais cargos (Producao/Expedicao/Financeiro/Entregador/
  // Contador) sao desafiados com senha 4 digitos.
  // Marcia 09/dez: TODOS os cargos editam sem senha; antes de salvar aparece a
  // caixa "Dados alterados — confirma?" (_confirmarAlteracoesPedido).
  window._tryEditOrder = (orderId) => {
    S._modal = '';
    showEditOrderModal(orderId);
  };
  window._tryEditOrderComSenha_antigo = (orderId) => {
    const u = S.user || {};
    const norm = s => String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
    const role = norm(u.role);
    const cargo = norm(u.cargo);
    const ehAdmin     = role === 'administrador' || cargo === 'admin' || cargo === 'administrador';
    const ehGerente   = role === 'gerente' || cargo === 'gerente';
    const ehAtendente = cargo.includes('atend') || role.includes('atend');
    if (ehAdmin || ehGerente || ehAtendente) {
      S._modal = '';
      showEditOrderModal(orderId);
      return;
    }
    const pwd = prompt('🔒 Edição de pedido protegida.\n\nDigite a senha de alteração para continuar:');
    if (pwd === null) return; // cancelou
    if (String(pwd).trim() !== PWD_ALTERAR_PEDIDO) {
      toast('❌ Senha incorreta. Edição bloqueada.', true);
      return;
    }
    S._modal = '';
    showEditOrderModal(orderId);
  };

  // ── EXCLUIR PEDIDO — Apenas Admin + dupla confirmacao com resumo ──
  window._tryDeleteOrder = async (orderId, orderNumber) => {
    const isAdm = S.user?.role === 'Administrador' || S.user?.cargo === 'admin';
    if (!isAdm) {
      toast('🚫 Apenas o Administrador pode excluir pedidos.', true);
      return;
    }
    const o = (S.orders || []).find(x => String(x._id) === String(orderId));
    if (!o) { toast('❌ Pedido nao encontrado', true); return; }

    // Resumo legivel do pedido
    const itensHtml = (o.items||[]).map(i => `
      <li style="font-size:11px;color:#374151;margin-bottom:2px;">
        <strong>${i.qty||1}x</strong> ${esc(i.name||i.productName||'?')}
        ${i.colorName ? `<span style="color:#9CA3AF;">(${esc(i.colorName)})</span>` : ''}
        ${_itLine(i) > 0 ? `· R$ ${_itLine(i).toFixed(2).replace('.',',')}` : ''}
      </li>`).join('');
    const total = $c(o.total || 0);
    const dataAg = o.scheduledDate ? o.scheduledDate.split('-').reverse().join('/') : '—';
    const num = orderNumber || o.orderNumber || String(o._id).slice(-5);

    // ── ETAPA 1: resumo + checkbox de confirmacao ──
    S._modal = `
<div class="mo" id="mo" style="z-index:10005;" onclick="if(event.target===this){S._modal='';render();}">
  <div class="mo-box" style="max-width:520px;" onclick="event.stopPropagation()">
    <div style="background:linear-gradient(135deg,#DC2626,#991B1B);color:#fff;padding:14px 18px;margin:-20px -20px 16px;border-radius:14px 14px 0 0;">
      <div style="font-family:'Playfair Display',serif;font-size:18px;display:flex;align-items:center;gap:8px;">
        ⚠️ Excluir Pedido #${esc(num)}
      </div>
      <div style="font-size:11px;opacity:.9;margin-top:2px;">Etapa 1 de 2 — confirmacao com resumo</div>
    </div>

    <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:12px 14px;margin-bottom:14px;font-size:12px;color:#991B1B;">
      🚨 <strong>Esta acao NAO PODE ser desfeita.</strong> O pedido sera removido permanentemente do sistema (banco de dados, relatorios, financeiro).
    </div>

    <!-- Resumo do pedido -->
    <div style="background:#F9FAFB;border:1px solid #E5E7EB;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
      <div style="font-size:11px;font-weight:700;color:#6B7280;letter-spacing:1px;margin-bottom:8px;">RESUMO DO PEDIDO</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11px;color:#1F2937;">
        <div><strong>Cliente:</strong> ${esc(o.clientName||'—')}</div>
        <div><strong>Telefone:</strong> ${esc(o.clientPhone||'—')}</div>
        <div><strong>Tipo:</strong> ${esc(o.type||o.tipo||'—')}</div>
        <div><strong>Unidade:</strong> ${esc(o.unit||o.unidade||'—')}</div>
        <div><strong>Status:</strong> ${esc(o.status||'—')}</div>
        <div><strong>Pagamento:</strong> ${esc(o.paymentStatus||'—')}${saldoAberto(o) > 0 ? ` <b style="color:#B91C1C;">· FALTA ${$c(saldoAberto(o))}</b>` : ''}</div>
        <div><strong>Data agendada:</strong> ${dataAg}</div>
        <div><strong>Horário:</strong> ${esc(horarioEntrega(o)||'—')}</div>
        ${o.recipient && o.recipient !== o.clientName ? `<div style="grid-column:span 2;"><strong>Destinatario:</strong> ${esc(o.recipient)}</div>` : ''}
      </div>
      ${itensHtml ? `
        <div style="margin-top:10px;padding-top:8px;border-top:1px dashed #D1D5DB;">
          <div style="font-size:10px;font-weight:700;color:#6B7280;margin-bottom:4px;">ITENS:</div>
          <ul style="margin:0;padding-left:16px;">${itensHtml}</ul>
        </div>
      ` : ''}
      <div style="margin-top:10px;padding-top:8px;border-top:2px solid #C8736A;display:flex;justify-content:space-between;font-weight:700;font-size:14px;">
        <span>TOTAL</span><span style="color:#C8736A;">${total}</span>
      </div>
    </div>

    <label style="display:flex;align-items:flex-start;gap:8px;background:#FEF2F2;border:1.5px solid #FCA5A5;border-radius:8px;padding:10px 12px;cursor:pointer;margin-bottom:14px;">
      <input type="checkbox" id="del-ord-conferi" style="width:18px;height:18px;accent-color:#DC2626;margin-top:1px;"/>
      <span style="font-size:12px;color:#7F1D1D;">Confiro que <strong>verifiquei o resumo acima</strong> e que <strong>realmente quero excluir</strong> este pedido. Estou ciente de que esta acao sera registrada na Auditoria.</span>
    </label>

    <div class="mo-foot">
      <button class="btn btn-ghost" id="del-ord-cancel">Cancelar</button>
      <button class="btn" id="del-ord-step2" disabled style="background:#DC2626;color:#fff;opacity:.4;cursor:not-allowed;">Continuar →</button>
    </div>
  </div>
</div>`;
    const { render: r } = await import('../main.js');
    r();

    setTimeout(() => {
      const cb = document.getElementById('del-ord-conferi');
      const btn2 = document.getElementById('del-ord-step2');
      cb?.addEventListener('change', () => {
        if (cb.checked) { btn2.disabled = false; btn2.style.opacity = '1'; btn2.style.cursor = 'pointer'; }
        else            { btn2.disabled = true;  btn2.style.opacity = '.4'; btn2.style.cursor = 'not-allowed'; }
      });
      document.getElementById('del-ord-cancel')?.addEventListener('click', () => { S._modal=''; r(); });

      // ── ETAPA 2: digitar 'EXCLUIR #NUM' pra confirmar de verdade ──
      btn2?.addEventListener('click', () => {
        if (!cb.checked) return;
        const expected = `EXCLUIR #${num}`;
        S._modal = `
<div class="mo" id="mo" style="z-index:10006;" onclick="if(event.target===this){S._modal='';render();}">
  <div class="mo-box" style="max-width:460px;" onclick="event.stopPropagation()">
    <div style="background:linear-gradient(135deg,#DC2626,#991B1B);color:#fff;padding:14px 18px;margin:-20px -20px 16px;border-radius:14px 14px 0 0;">
      <div style="font-family:'Playfair Display',serif;font-size:18px;">⚠️ Confirmacao Final</div>
      <div style="font-size:11px;opacity:.9;margin-top:2px;">Etapa 2 de 2 — digite pra confirmar</div>
    </div>
    <p style="font-size:13px;color:#1F2937;margin-bottom:12px;">
      Voce esta prestes a excluir <strong style="color:#DC2626;">o pedido #${esc(num)}</strong> de <strong>${esc(o.clientName||'—')}</strong> no valor de <strong>${total}</strong>.
    </p>
    <p style="font-size:12px;color:#6B7280;margin-bottom:10px;">
      Pra ter certeza absoluta, digite <strong style="color:#DC2626;font-family:monospace;">${expected}</strong> no campo abaixo:
    </p>
    <input type="text" id="del-ord-typed" placeholder="Digite aqui exatamente" autocomplete="off"
      style="width:100%;padding:10px 12px;border:2px solid #FCA5A5;border-radius:8px;font-family:monospace;font-size:14px;outline:none;"/>
    <div id="del-ord-feedback" style="font-size:10px;color:#9CA3AF;margin-top:4px;height:14px;"></div>
    <div class="mo-foot" style="margin-top:14px;">
      <button class="btn btn-ghost" id="del-ord-cancel2">Cancelar</button>
      <button class="btn" id="del-ord-final" disabled style="background:#DC2626;color:#fff;opacity:.4;cursor:not-allowed;">🗑️ Excluir definitivamente</button>
    </div>
  </div>
</div>`;
        r();
        setTimeout(() => {
          const inp = document.getElementById('del-ord-typed');
          const finalBtn = document.getElementById('del-ord-final');
          const fb = document.getElementById('del-ord-feedback');
          inp?.focus();
          inp?.addEventListener('input', () => {
            // Comparacao case-insensitive — o numero do pedido pode ter
            // letras minusculas (hex do ObjectId tipo '692f0'), entao a
            // pessoa digitando em maiusculas batia diferente.
            const v = (inp.value || '').trim();
            const match = v.toUpperCase() === expected.toUpperCase();
            finalBtn.disabled = !match;
            finalBtn.style.opacity = match ? '1' : '.4';
            finalBtn.style.cursor = match ? 'pointer' : 'not-allowed';
            fb.textContent = match ? '✓ Texto correto — pode excluir' : (v.length ? '✗ Texto nao confere' : '');
            fb.style.color = match ? '#15803D' : '#DC2626';
          });
          document.getElementById('del-ord-cancel2')?.addEventListener('click', () => { S._modal=''; r(); });
          finalBtn?.addEventListener('click', async () => {
            if (finalBtn.disabled) return;
            finalBtn.disabled = true;
            finalBtn.style.opacity = '.5';
            finalBtn.innerHTML = '⏳ Excluindo...';
            try {
              await DELETE('/orders/' + orderId);
              S.orders = S.orders.filter(x => x._id !== orderId);
              invalidateCache('orders');
              S._modal = '';
              toast(`🗑️ Pedido #${num} excluido. Acao registrada na Auditoria.`);
              r();
            } catch (e) {
              finalBtn.disabled = false;
              finalBtn.style.opacity = '1';
              finalBtn.innerHTML = '🗑️ Excluir definitivamente';
              const msg = e?.message || 'erro desconhecido';
              toast('❌ Erro ao excluir: ' + msg, true);
              console.error('[delete-order] erro:', e);
            }
          });
        }, 50);
      });
    }, 50);
  };
}

// ── PEDIDOS ──────────────────────────────────────────────────
export function renderPedidos(){
  preloadNotas();
  // Helper: data em Manaus (UTC-4) no formato YYYY-MM-DD. TZ-safe.
  // FIX critico: scheduledDate muitas vezes vem como "2026-05-16" (date-only,
  // sem hora). new Date("2026-05-16") interpreta como UTC midnight = Manaus
  // 2026-05-15 20:00 -> retornava o DIA ANTERIOR. Causa o sintoma "Hoje"
  // mostrar pedidos de amanha. Agora, date-only YYYY-MM-DD retorna direto.
  const _dManaus = (ts) => {
    if (!ts) return '';
    const s = String(ts).trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return s.slice(0,10);
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
  };
  // todayStr/tmrwStr computados a partir da data Manaus (TZ-safe).
  // Antes calculava tmrw via setDate(+1) no Date local, mas se o browser
  // estivesse em TZ diferente de Manaus, tmrwStr podia ficar igual a
  // todayStr — bug "ambos botoes Hoje e Amanha selecionados".
  const todayStr = _dManaus(new Date());
  const _addDays = (base, n) => {
    const [y, m, d] = base.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + n);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth()+1).padStart(2,'0')}-${String(dt.getUTCDate()).padStart(2,'0')}`;
  };
  const tmrwStr = _addDays(todayStr, 1);
  const yesterdayStr = _addDays(todayStr, -1);

  if (['Em preparo','Pronto','Reentrega','🌸 Recuperação Flower Friday'].includes(S._fStatus)) S._fStatus = 'Todos'; // abas retiradas (02/dez)
  const fStatus  = S._fStatus||'Todos';
  const _resgateIds = pedidosParaResgate(S.orders);
  const _resgateFFIds = pedidosParaResgateFF(S.orders);
  const fBairro  = (S._fBairro||'').toLowerCase().trim();
  const fTurno   = S._fTurno||'';
  const fUnidade = S._fUnidade||'';
  const fCanal   = S._fCanal||'';
  const fObs     = (S._fObs||'').toLowerCase().trim(); // observação do pedido
  const fLoc     = String(S._fLocalizador||'').trim(); // código do pedido iFood/Giuliana
  const fPagamento = S._fPagamento||''; // forma de pagamento (Pix, Cartão, etc)
  const fPagStatus = S._fPagStatus||''; // STATUS do pagamento (Aprovado, Aguardando, etc)
  const fVendedor  = S._fVendedor||'';  // vendedora (quem leva o crédito)
  const fCriadoPor = S._fCriadoPor||''; // quem lançou o pedido
  const fPrior   = S._fPrioridade||'';
  const fTipo    = S._fTipo||''; // 'Delivery' | 'Retirada' | 'Balcao' | ''
  const fDate1   = S._fDate1||'';
  const fDate2   = S._fDate2||'';

  // Normaliza scheduledDate para so data (YYYY-MM-DD) para comparacao correta
  const orderDate = o => o.scheduledDate ? o.scheduledDate.substring(0,10) : '';

  // Marcia (30/mai/2026): modulo Pedidos mostra TODOS os pedidos pra
  // todas as colaboradoras, independente da unidade. Antes filtrava por
  // saleUnit/unidade — escondia pedidos lancados em outras lojas. Filtro
  // por unidade fica APENAS no Dashboard.
  const filtrarUnidade = (lista) => lista;

  // ⚠️ QUANDO HA TERMO DE BUSCA: ignoramos os outros filtros (status,
  // data, bairro, turno, canal, etc) pra garantir que o pedido apareca
  // INDEPENDENTE do status atual. Restricao por unidade (filtrarUnidade)
  // continua sendo aplicada pra seguranca (gerente/colab so ve da sua
  // unidade; admin ve tudo).
  const buscaAtiva = !!(S._orderSearch && String(S._orderSearch).trim());

  // Predicado: aplica TODOS os filtros operacionais (status, bairro,
  // turno, unidade, canal, pagamento, prioridade) — exceto data.
  // Reusado pelas abas Vendas de Hoje e Operacao de Hoje, que ignoram
  // o filtro de data global (sempre HOJE) mas respeitam os demais.
  const _aplicaFiltrosNaoData = (o) => {
    // ── FILTROS "AVANÇADOS" (Marcia set/2026) ──
    // CANAL e OBSERVAÇÃO continuam valendo MESMO com termo de busca — são
    // exatamente os dois que ela usa pra afunilar pedido específico
    // ("busca mais específica com filtro"). Os demais filtros seguem sendo
    // ignorados durante a busca, pra não esconder pedido pelo status.
    if (fObs) {
      const obs = String(o.notes || o.observacoes || o.obs || '').toLowerCase();
      if (!obs.includes(fObs)) return false;
    }
    if (fCanal) {
      const src=(o.source||'').toLowerCase();
      const tipo=String(o.type||'').toLowerCase();
      // Mapeamento dos canais (PDV foi unificado em WhatsApp/Online)
      if(fCanal==='Balcão' && !(tipo==='balcão' || tipo==='balcao')) return false;
      if(fCanal==='WhatsApp/Online' && !(src.includes('whatsapp') || src==='pdv' || src==='' || src==='online')) return false;
      if(fCanal==='E-commerce' && !(src.includes('ecomm')||src.includes('e-comm')||src==='site')) return false;
      if(fCanal==='iFood' && !src.includes('ifood')) return false;
      if(fCanal==='Giuliana' && !src.includes('giuli')) return false;
    }
    // Localizador: o código já identifica o pedido — ignora status, turno etc.
    if (fLoc) return casaLocalizador(o, fLoc);
    if (buscaAtiva) return true;
    if(fStatus===RESGATE){ if(!_resgateIds.has(String(o._id))) return false; }
    else if(fStatus===RESGATE_FF){ if(!_resgateFFIds.has(String(o._id))) return false; }
    else if(fStatus!=='Todos' && o.status!==fStatus) return false;
    if(fBairro && !(o.deliveryNeighborhood||o.deliveryZone||'').toLowerCase().includes(fBairro)) return false;
    if(fTurno) {
      // Filtro de turno considera scheduledTime (horario especifico cai
      // no turno correto conforme o relogio). 'Horario especifico' como
      // filtro: mostra so pedidos com scheduledTime preenchido.
      if (fTurno === 'Horário específico') {
        if (!o.scheduledTime || o.scheduledTime === '00:00') return false;
      } else {
        const tKey = fTurno.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
        const tMap = { 'manha':'manha', 'tarde':'tarde', 'noite':'noite' };
        const alvo = tMap[tKey];
        if (alvo && getTurnoPedido(o) !== alvo) return false;
      }
    }
    // Filtro de unidade: compara NORMALIZADO (slug) — bate em qualquer
    // formato salvo (label completo 'Loja Allegro Mall', slug 'allegro',
    // legado 'Allegro Mall', etc). Considera tambem saleUnit (a loja
    // que VENDEU): pedido vendido em Allegro mas para retirada em outro
    // lugar continua aparecendo se filtrar por Allegro.
    if(fUnidade){
      const fSlug = normalizeUnidade(fUnidade);
      const oUnitSlug = normalizeUnidade(o.unidade || o.unit);
      const oSaleSlug = normalizeUnidade(o.saleUnit);
      if (oUnitSlug !== fSlug && oSaleSlug !== fSlug) return false;
    }
    // (canal já foi avaliado no topo — vale também durante a busca)
    if (fPagamento) {
      const p = String(o.payment||'').toLowerCase();
      const f = fPagamento.toLowerCase();
      if (!p.includes(f)) return false;
    }
    // STATUS do pagamento (Aprovado, Aguardando, etc) — normaliza os dois lados.
    if (fPagStatus && normalizePaymentStatus(o.paymentStatus) !== fPagStatus) return false;
    if (fVendedor  && _vendedoraDe(o) !== fVendedor) return false;
    if (fCriadoPor && _lancadoPor(o) !== fCriadoPor) return false;
    if(fPrior && (o.priority||'Normal')!==fPrior) return false;
    if (fTipo) {
      const tipo = String(o.type || o.tipo || '').toLowerCase();
      const ehRetir = tipo.includes('retir') || tipo === 'pickup';
      const ehBalc  = tipo.includes('balc');
      const ehDeliv = !ehRetir && !ehBalc; // delivery = default
      if (fTipo === 'Delivery' && !ehDeliv) return false;
      if (fTipo === 'Retirada' && !ehRetir) return false;
      if (fTipo === 'Balcao'   && !ehBalc)  return false;
    }
    return true;
  };

  let filtered = filtrarUnidade(S.orders).filter(o => {
    if (!_aplicaFiltrosNaoData(o)) return false;
    // Filtro de data: SO createdAt em Manaus. Filtrar dia 15 mostra tudo
    // que foi LANCADO no dia 15, independente da data de entrega agendada.
    if((fDate1 || fDate2) && !fLoc){
      const created = _dManaus(o.createdAt);
      if (!created) return false;
      if (fDate1 && created < fDate1) return false;
      if (fDate2 && created > fDate2) return false;
    }
    return true;
  });
  // Busca por numero, nome ou telefone
  filtered = searchOrders(filtered, S._orderSearch);

  // ── DEDUP DEFENSIVO por _id e por orderNumber ──
  // Cobre caso de POST + realtime event chegando dobrado, ou bug de cache.
  {
    const seen = new Set();
    const seenNum = new Set();
    filtered = filtered.filter(o => {
      const id = String(o._id || '');
      const num = String(o.orderNumber || o.numero || '');
      if (id && seen.has(id)) return false;
      if (num && seenNum.has(num)) return false;
      if (id) seen.add(id);
      if (num) seenNum.add(num);
      return true;
    });
  }

  // Ordena por prioridade: criticos → nivel de prioridade → cronologico
  filtered = [...filtered].sort((a, b) => {
    const ca = isOrderPriorityCritical(a), cb = isOrderPriorityCritical(b);
    if (ca !== cb) return ca ? -1 : 1;
    const d = getOrderPriority(b).level - getOrderPriority(a).level;
    if (d !== 0) return d;
    return new Date(b.createdAt) - new Date(a.createdAt); // mais recentes depois
  });

  // ── PEDIDOS (SEM ABAS) ─────────────────────────────────────
  // Conforme pedido da usuaria: modulo Pedidos tem UMA UNICA lista
  // de todos os pedidos lançados, ordenados por createdAt desc.
  // Filtros (data/unidade/canal/etc) sao normais e aplicam aqui.
  // Cancelados OCULTOS por padrao — aparecem se fStatus === 'Cancelado'.
  // Resumo de "Movimentacao de Vendas de Hoje" (com filtro de dia
  // proprio) aparece SO pra admin/gerente acima da lista.
  const PAGAMENTOS_APROVADOS = new Set(['aprovado','pago','pago na entrega','recebido']);
  // Marcia (13/jun/2026): so esconde cancelados se ela NAO esta filtrando
  // por Cancelado. Permite visualizar via aba 'Cancelados'.
  if (fStatus !== 'Cancelado' && fStatus !== RESGATE && fStatus !== RESGATE_FF) {
    filtered = filtered.filter(o => o.status !== 'Cancelado');
  }

  // Expor filtrados para export (admin)
  S._filteredOrders = filtered;

  const hasFilter = fStatus!=='Todos'||fBairro||fTurno||fUnidade||fCanal||fObs||fLoc||fPagamento||fPagStatus||fVendedor||fCriadoPor||fPrior||fTipo||fDate1||fDate2||(S._orderSearch||'');

  // Helper: renderiza array de pedidos como linhas <tr>. Extraido para
  // permitir agrupamento (visualizacao 'Por Unidade' usa esta funcao).
  // Definido depois do filtered para acesso ao contexto local.
  const buildOrderRow = (o) => {
      const bairroCell=o.deliveryNeighborhood||o.deliveryZone||'—';
      const canal=o.source||'';
      // Detecta canal e escolhe icone (PNG real da pasta /icones)
      // ATENCAO: 'PDV' antigo agora e tratado como WhatsApp/Online
      const canalLow = String(canal).toLowerCase();
      let canalKey = '';
      let canalLabel = '';
      if (canalLow.includes('whatsapp') || canalLow === 'pdv' || canalLow === '') {
        canalKey = 'whatsapp'; canalLabel = 'WhatsApp/Online';
      } else if (canalLow.includes('ifood')) {
        canalKey = 'ifood'; canalLabel = 'iFood';
      } else if (canalLow.includes('giuli')) {
        canalKey = 'giuliana'; canalLabel = 'Giuliana';
      } else if (canalLow.includes('ecomm') || canalLow.includes('e-comm') || canalLow === 'site') {
        canalKey = 'ecommerce'; canalLabel = 'Site';
      } else if (o.type === 'Balcão' || o.type === 'Balcao' || canalLow.includes('balc')) {
        canalKey = 'balcao'; canalLabel = 'Balcão';
      } else {
        canalKey = 'whatsapp'; canalLabel = 'WhatsApp/Online';
      }
      const canalIcon = `<img src="/icones/${canalKey}.png" alt="${canalLabel}" title="${canalLabel}" style="width:26px;height:26px;object-fit:contain;vertical-align:middle;" onerror="this.replaceWith(Object.assign(document.createElement('span'),{textContent:this.alt,title:this.alt,style:'font-size:9px;font-weight:700;color:var(--muted)'}))"/>`;
      const isPrior=o.priority==='Alta';
      const rawNum=o.orderNumber||o.numero||'';
      const numDigits=String(rawNum).replace(/^PED-?/i,'').replace(/\D/g,'');
      const numDisplay=numDigits?('#'+numDigits.padStart(5,'0')):'—';
      const prio = getOrderPriority(o);
      const prioCritical = prio.level > 0 && isOrderPriorityCritical(o);
      const prioBg = prio.level === 3 ? 'background:#FFFBEB;border-left:4px solid #F59E0B;'
                   : prio.level === 2 ? 'background:#FEF3C7;border-left:3px solid #FB923C;'
                   : prio.level === 1 ? 'background:#FFFDF5;border-left:2px solid #FCD34D;' : '';
      const prioBadgeHtml = prio.level > 0
        ? `<div style="display:inline-flex;align-items:center;gap:3px;background:${prio.level===3?'linear-gradient(135deg,#DC2626,#F59E0B)':prio.level===2?'#FB923C':'#FCD34D'};color:${prio.level>=2?'#fff':'#78350F'};font-size:9px;font-weight:800;padding:2px 7px;border-radius:999px;letter-spacing:.5px;margin-top:3px;${prioCritical?'box-shadow:0 0 10px rgba(245,158,11,.7);animation:prio-pulse 1.2s ease-in-out infinite;':''}" title="Pedido feito ha ${prio.days} dias">${prio.label}${prioCritical?' ⚠️':''}</div>` : '';
      let createdByName=o.createdByName||o.createdBy||o.criadoPorName||o.atendente||o.user||'';
      if(!createdByName&&o.criadoPor&&Array.isArray(S.users)){
        const u=S.users.find(x=>x._id===o.criadoPor);
        if(u)createdByName=u.name||u.nome||'';
      }
      // ── DESTAQUE PEDIDO DO E-COMMERCE/SITE ──
      // Marcia pediu (19/05): pedidos do site ficam em verde pra
      // identificar rapido + verificar pagamento.
      const srcLow = String(o.source || '').toLowerCase();
      const ehEcommerce = srcLow === 'e-commerce' || srcLow === 'ecommerce' || srcLow === 'site' || srcLow.includes('ecomm') || srcLow.includes('e-comm');
      // 🌸 Pedido da Flower Friday (Marcia 26/nov): barrinha ROSA em vez da verde.
      const ehFF = String(o.campanha || '') === 'flower-friday';
      // Background: prioridade critica > E-commerce > prior normal > nenhum
      let rowBg = '';
      if (prioCritical) {
        rowBg = prioBg; // herda do prioBg (vermelho pulsante)
      } else if (ehFF) {
        rowBg = 'background:linear-gradient(90deg,#FCE7F3,#FDF2F8);border-left:4px solid #EC4899;';
      } else if (ehEcommerce) {
        rowBg = 'background:linear-gradient(90deg,#D1FAE5,#ECFDF5);border-left:4px solid #10B981;';
      } else if (isPrior) {
        rowBg = 'background:#FFF7F7;' + prioBg;
      } else {
        rowBg = prioBg;
      }
      return`<tr style="${rowBg}">
        <td style="color:var(--rose);font-weight:600;white-space:nowrap">${isPrior?'🔴 ':''}${ehFF?'<span title="Pedido da Flower Friday" style="display:inline-flex;align-items:center;gap:3px;background:#EC4899;color:#fff;font-size:9px;font-weight:800;padding:2px 6px;border-radius:6px;letter-spacing:.5px;margin-right:4px;vertical-align:middle;">🌸 FLOWER FRIDAY</span>':''}${ehEcommerce && !ehFF?'<span title="Pedido do Site/E-commerce" style="display:inline-flex;align-items:center;gap:3px;background:#10B981;color:#fff;font-size:9px;font-weight:800;padding:2px 6px;border-radius:6px;letter-spacing:.5px;margin-right:4px;vertical-align:middle;">🛒 SITE</span>':''}${numDisplay}${prioBadgeHtml}</td>
        <td>
          <div style="font-weight:500">${o.client?.name||o.clientName||'—'}</div>
          ${o.recipient&&o.recipient!==(o.client?.name||o.clientName)?`<div style="font-size:10px;color:var(--muted)">→ ${o.recipient}</div>`:''}
        </td>
        <td style="font-size:11px;font-weight:600">${bairroCell}</td>
        <td>
          ${(() => {
            // Unidade operacional: para Delivery sempre 'CDLE', para Retirada
            // a loja escolhida (unit do pedido, ja calculado pelo backend).
            const tipo = String(o.type||o.tipo||'').toLowerCase();
            const unidadeOper = tipo === 'delivery' ? 'CDLE' : (o.unit || '—');
            const atendente = o.createdByName || '';
            const sale = o.saleUnit ? siglaUnidade(o.saleUnit) : null;
            const saleHTML = sale
              ? `<div style="margin-top:3px;"><span style="display:inline-block;background:${sale.bg};color:${sale.cor};border-radius:6px;padding:2px 7px;font-size:9px;font-weight:800;letter-spacing:.5px;" title="Unidade que VENDEU: ${o.saleUnit}">🛒 Vendido: ${sale.sigla}</span></div>`
              : '';
            return `
              <span class="tag t-gray" style="font-size:9px;font-weight:700;" title="Unidade que vai sair o pedido">${unidadeOper}</span>
              ${saleHTML}
              ${atendente ? `<div style="font-size:9px;color:#4F46E5;font-weight:600;margin-top:2px;" title="Atendente que lançou o pedido">👤 ${atendente}</div>` : ''}
            `;
          })()}
        </td>
        <td style="color:var(--muted);font-size:11px">${(o.items||[]).map(i=>i.name).join(', ').substring(0,22)||'—'}</td>
        <td style="font-weight:600">${$c(o.total)}</td>
        <td style="font-size:11px;color:#1F2937;">
          ${o.createdAt ? `<div style="font-weight:600">${$d(o.createdAt)}</div>` : '<span style="color:var(--muted)">—</span>'}
          ${o.createdAt ? `<div style="font-size:10px;color:var(--muted);">${new Date(o.createdAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</div>` : ''}
        </td>
        <td style="font-size:11px">
          ${o.scheduledDate?`<div style="font-weight:600">${$d(o.scheduledDate)}</div>`:'<span style="color:var(--muted)">—</span>'}
          ${isExpress(o) ? `<div style="margin-top:2px;">${expressSelo(o)}</div>` : horarioEntrega(o)?`<div style="color:var(--muted);font-size:10px;white-space:nowrap;">${esc(horarioEntrega(o))}</div>`:''}
          ${seloReentrega(o, true)}
        </td>
        <td style="text-align:center;">${canalIcon}${o.localizador ? `<div title="Localizador do pedido" style="font-size:10px;font-weight:700;color:var(--muted);white-space:nowrap;">${esc(o.localizador)}</div>` : ''}</td>
        <td>
          ${(() => {
            // Normaliza qualquer variacao do paymentStatus pra um valor canonico
            // (evita bug: paymentStatus='Aprovado' MP mas dropdown mostra Aguardando)
            const rawPs = String(o.paymentStatus || '').toLowerCase().trim();
            let ps = o.paymentStatus || 'Aguardando Pagamento';
            if (rawPs === 'aprovado' || rawPs === 'approved' || rawPs === 'pago' || rawPs === 'paid') ps = 'Aprovado';
            else if (rawPs === 'pago na entrega') ps = 'Pago';
            // Marcia (11/jun/2026): SEPARAR 'Ag. Pagamento na Retirada' (cliente
            // paga ao buscar na loja) de 'Aguardando Pagamento' (Link MP cliente
            // ainda nao concluiu pagamento online). Conceitos diferentes — equipe
            // precisa ver visualmente qual eh qual.
            else if (rawPs.includes('pagamento na retirada') || rawPs.includes('ag. pagamento na retirada')) ps = 'Ag. Pagamento na Retirada';
            else if (rawPs.includes('parcial') && rawPs.includes('retirada')) ps = 'Parcial — Falta na Retirada';
            else if (rawPs === 'aguardando pagamento' || rawPs === 'ag. pagamento' || rawPs === 'pendente' || rawPs === 'pending') ps = 'Aguardando Pagamento';
            else if (rawPs === 'aguardando comprovante' || rawPs === 'ag. comprovante' || rawPs === 'comprov. enviado' || rawPs === 'comprovante enviado') ps = 'Aguardando Comprovante';
            else if (rawPs.includes('pagamento na entrega')) ps = 'Ag. Pagamento na Entrega';
            else if (rawPs === 'cancelado' || rawPs === 'cancelled') ps = 'Cancelado';
            else if (rawPs === 'estornado' || rawPs === 'extornado' || rawPs === 'refunded') ps = 'Estornado';
            else if (rawPs === 'negado' || rawPs === 'rejected') ps = 'Cancelado';

            const opts = [
              'Aguardando Pagamento',
              'Aguardando Comprovante',
              'Ag. Pagamento na Entrega',
              'Ag. Pagamento na Retirada',
              'Parcial — Falta na Retirada',
              'Aprovado',
              'Pago',
              'Cancelado',
              'Estornado',
            ];
            const styleByStatus = {
              'Aprovado':       'background:#DCFCE7;color:#15803D;border:1px solid #86EFAC;',
              'Pago':           'background:#DCFCE7;color:#15803D;border:1px solid #86EFAC;',
              // Aguardando Pagamento (Link/MP) = amarelo (urgente, perseguir cliente)
              'Aguardando Pagamento': 'background:#FEF3C7;color:#92400E;border:1px solid #FCD34D;',
              'Aguardando Comprovante':'background:#FEF3C7;color:#92400E;border:1px solid #FCD34D;',
              // Pagamento na ENTREGA = azul (cobrar no momento da entrega)
              'Ag. Pagamento na Entrega':'background:#E0E7FF;color:#3730A3;border:1px solid #A5B4FC;',
              // Pagamento na RETIRADA = roxo (loja vai cobrar quando vier buscar)
              'Ag. Pagamento na Retirada':'background:#F3E8FF;color:#6B21A8;border:1px solid #C4B5FD;',
              'Parcial — Falta na Retirada':'background:#FFE4E6;color:#9F1239;border:1px solid #FDA4AF;',
              'Cancelado':      'background:#FEE2E2;color:#991B1B;border:1px solid #FCA5A5;',
              'Estornado':      'background:#F3F4F6;color:#4B5563;border:1px solid #D1D5DB;',
            };
            const st = styleByStatus[ps] || 'background:#F3F4F6;color:#4B5563;border:1px solid #D1D5DB;';
            // Botao "Verificar MP" para pedidos com Link MP pendentes
            const payLow = String(o.payment||'').toLowerCase();
            const isLinkPending = (payLow.includes('link') || payLow.includes('mercado') || payLow === 'pix' || payLow.includes('cartão') || payLow.includes('cartao'))
              && ps !== 'Aprovado' && ps !== 'Pago' && ps !== 'Cancelado' && ps !== 'Estornado';
            const verifyBtn = isLinkPending
              ? `<button type="button" data-verify-mp="${o._id}" title="Consultar Mercado Pago e atualizar status agora" style="background:#009EE3;color:#fff;border:none;padding:3px 6px;border-radius:6px;cursor:pointer;font-size:10px;font-weight:700;margin-top:3px;display:block;width:100%;">🔄 Verificar MP</button>`
              : '';
            return `<select data-pay-status="${o._id}" data-current="${ps}" style="${st}font-size:10px;font-weight:700;padding:4px 6px;border-radius:8px;cursor:pointer;max-width:140px;">
              ${opts.map(s => `<option value="${s}" ${s===ps?'selected':''}>${s}</option>`).join('')}
            </select>${verifyBtn}${saldoAberto(o) > 0 ? `<button type="button" data-pay-pending="${o._id}" data-pay-amount="${saldoAberto(o)}" title="Clique para registrar o pagamento do que falta" style="display:block;width:100%;margin-top:4px;background:#FEE2E2;border:1.5px solid #DC2626;border-radius:6px;padding:4px 6px;font-size:11px;font-weight:900;color:#7F1D1D;cursor:pointer;white-space:nowrap;">💰 FALTA ${$c(saldoAberto(o))}</button>` : ''}`;
          })()}
        </td>
        <td>
          ${(() => {
            // Marcia (09/jun/2026): Status agora editavel INLINE tambem
            // no modulo Pedidos (mesma UX do Dashboard). Optimistic update
            // com revert se backend recusar — handler em main.js.
            const allSt = ['Aguardando','Em preparo','Pronto','Saiu p/ entrega','Entregue','Reentrega','Cancelado'];
            const stColors = {
              'Aguardando':     {bg:'#FEF3C7', fg:'#92400E', bd:'#FCD34D'},
              'Em preparo':     {bg:'#DBEAFE', fg:'#1E40AF', bd:'#93C5FD'},
              'Pronto':         {bg:'#D1FAE5', fg:'#065F46', bd:'#6EE7B7'},
              'Saiu p/ entrega':{bg:'#E0E7FF', fg:'#3730A3', bd:'#A5B4FC'},
              'Entregue':       {bg:'#DCFCE7', fg:'#14532D', bd:'#86EFAC'},
              'Reentrega':      {bg:'#FFEDD5', fg:'#9A3412', bd:'#FDBA74'},
              'Cancelado':      {bg:'#FEE2E2', fg:'#991B1B', bd:'#FCA5A5'},
            };
            const cor = stColors[o.status] || {bg:'#F3F4F6', fg:'#4B5563', bd:'#D1D5DB'};
            const selectHtml = `<select data-order-status="${o._id}" data-current-status="${o.status}" style="background:${cor.bg};color:${cor.fg};border:1px solid ${cor.bd};border-radius:20px;padding:3px 10px;font-size:10px;font-weight:700;cursor:pointer;outline:none;max-width:150px;">
              ${allSt.map(s=>`<option value="${s}" ${s===o.status?'selected':''}>${s}</option>`).join('')}
            </select>`;
            const reentregaTag = o.reentregaCount > 0
              ? `<span style="background:#F59E0B;color:#fff;border-radius:10px;padding:1px 6px;font-size:9px;font-weight:700;margin-left:4px;">🔄 ${o.reentregaCount}x</span>`
              : '';
            const driverTag = (o.status==='Saiu p/ entrega' && o.driverName)
              ? `<span style="background:#DBEAFE;color:#1D4ED8;border-radius:20px;padding:2px 8px;font-size:10px;font-weight:700;white-space:nowrap;">🚚 ${o.driverName}</span>`
              : (o.status==='Entregue' && o.driverName)
              ? `<span style="background:#DCFCE7;color:#166534;border-radius:20px;padding:2px 8px;font-size:10px;font-weight:700;white-space:nowrap;">✅ ${o.driverName}</span>`
              : '';
            return `<div style="display:flex;flex-direction:column;gap:3px;align-items:flex-start;">${selectHtml}${reentregaTag||driverTag ? `<div style="display:flex;align-items:center;gap:3px;">${reentregaTag}${driverTag}</div>` : ''}</div>`;
          })()}
        </td>
        <td style="white-space:nowrap">
          <button type="button" class="btn btn-ghost btn-sm" onclick="showOrderViewModal('${o._id}')">👁️ Ver</button>
          <button type="button" class="btn btn-ghost btn-sm" onclick="printComanda('${o._id}')">🖨️</button>
          ${(() => {
            // Permissoes: admin OU colaborador com modulo financial/reports/orders
            const u = S.user || {};
            const isAdm = u.role === 'Administrador' || u.cargo === 'admin';
            const podeEmitir = isAdm || can('financial') || can('reports') || can('orders');
            if (!podeEmitir) return '';
            // Busca nota AUTORIZADA ou PROCESSANDO vinculada a este pedido
            // Compara usando String() porque orderId pode vir como ObjectId
            // ou string do backend (dependendo da consulta/populate).
            const notasDoPedido = (S._notasFiscais || []).filter(n => {
              const nOrderId = n.orderId?._id || n.orderId;
              return String(nOrderId) === String(o._id) ||
                     (n.orderNumber && o.orderNumber && String(n.orderNumber) === String(o.orderNumber));
            });
            const notaAut = notasDoPedido.find(n => n.status === 'Autorizada');
            const notaProc = notasDoPedido.find(n => n.status === 'Processando' || n.status === 'Pendente');
            // Nota autorizada: botao rosa (imprimir) + esconde botoes de emissao
            if (notaAut) {
              const url = notaAut.danfeUrl || notaAut.pdfUrl || '';
              const tipoLabel = notaAut.tipo === 'NFe' ? 'DANFE' : 'Cupom';
              return url
                ? `<a href="${url}" target="_blank" title="Imprimir ${tipoLabel} da nota ${notaAut.numero || ''} — já emitida" style="display:inline-flex;align-items:center;gap:3px;background:#EC4899;color:#fff;border:none;border-radius:6px;padding:4px 9px;font-size:10px;font-weight:700;margin-left:2px;text-decoration:none;">🖨️ ${tipoLabel} ${notaAut.numero?'#'+notaAut.numero:''}</a>`
                : `<span title="Nota ${notaAut.tipo} ${notaAut.numero||''} já autorizada" style="display:inline-flex;align-items:center;gap:3px;background:#EC4899;color:#fff;border-radius:6px;padding:4px 9px;font-size:10px;font-weight:700;margin-left:2px;">✅ ${tipoLabel} emitido</span>`;
            }
            // Nota processando: mostra aguardando + oculta emissao
            if (notaProc) {
              return `<span title="Aguardando SEFAZ autorizar" style="display:inline-flex;align-items:center;gap:3px;background:#F59E0B;color:#fff;border-radius:6px;padding:4px 9px;font-size:10px;font-weight:700;margin-left:2px;">⏳ Processando</span>`;
            }
            // Sem nota: mostra botoes de emissao
            return `
              <button type="button" onclick="emitirNotaFiscal('${o._id}','NFCe')" title="Emitir NFC-e (cupom fiscal — pessoa física)" style="background:#1a3d27;color:#fff;border:none;border-radius:6px;padding:3px 7px;cursor:pointer;font-size:10px;font-weight:700;margin-left:2px;">📄 NFC-e</button>
              <button type="button" onclick="emitirNotaFiscal('${o._id}','NFe')" title="Emitir NF-e com DANFE — requer CNPJ do cliente" style="background:#5B21B6;color:#fff;border:none;border-radius:6px;padding:3px 7px;cursor:pointer;font-size:10px;font-weight:700;margin-left:2px;">📑 NF-e</button>
            `;
          })()}
        </td>
      </tr>`;
};
  const renderRows = (lista) => lista.map(o => buildOrderRow(o)).join('');

  const cnt = s => s === RESGATE ? _resgateIds.size : s === RESGATE_FF ? _resgateFFIds.size : S.orders.filter(o=>o.status===s).length;
  // Marcia (13/jun/2026): aba 'Cancelados' incluida (vermelha pra
  // ficar visualmente clara). Por default cancelados ainda nao aparecem
  // na visao 'Todos' — so quando ela clica direto nessa aba.
  // Abas enxutas (Marcia 02/dez): sem Em preparo, Pronto, Reentrega e Recuperação Flower Friday.
  const statuses=['Todos','Aguardando','Saiu p/ entrega','Entregue','Cancelado',RESGATE];
  const bairros=[...new Set(S.orders.map(o=>(o.deliveryNeighborhood||o.deliveryZone||'').trim()).filter(Boolean))].sort();
  // Só usuárias ativas (a selecionada continua na lista, mesmo inativa).
  const _ativos = _nomesAtivos();
  const _soAtivas = (lista, sel) => [...new Set(lista.filter(Boolean))].filter(n => n === sel || !_ativos.size || _ativos.has(_normNome(n))).sort((a,b)=>a.localeCompare(b,'pt-BR'));
  const vendedoras=_soAtivas(S.orders.map(_vendedoraDe), fVendedor);
  const lancadores=_soAtivas(S.orders.map(_lancadoPor), fCriadoPor);

  return`
<!-- Filtro rapido por status (cancelados ocultos por padrao) -->
<div class="tabs" style="flex-wrap:wrap;gap:3px;margin-bottom:10px;">
  ${statuses.map(s=>`<button class="tab ${fStatus===s?'active':''}" data-ped-status="${s}">
    ${s}${s!=='Todos'?`<span style="margin-left:4px;background:${fStatus===s?'rgba(255,255,255,.3)':'var(--border)'};border-radius:10px;padding:0 5px;font-size:10px">${cnt(s)}</span>`:''}</button>`).join('')}
</div>

<div class="card ped-filtros ${window._pedFiltrosAbertos ? 'aberto' : ''}" style="margin-bottom:12px;padding:12px;">
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
    <div style="font-size:11px;font-weight:700;color:var(--ink);">🔍 Filtros${hasFilter?` <span style="background:var(--rose);color:#fff;border-radius:10px;padding:0 6px;font-size:10px;margin-left:4px">${filtered.length} resultado(s)</span>`:''}</div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
      ${renderOrderSearchBar()}
      ${hasFilter?`<button id="btn-clear-ped-filters" class="btn btn-ghost btn-sm" style="font-size:10px;color:var(--red);">✕ Limpar</button>`:''}
      <!-- Celular: os demais filtros ficam recolhidos (a lista aparece logo). -->
      <button type="button" class="btn btn-ghost btn-sm so-celular" onclick="window._pedFiltrosAbertos=!window._pedFiltrosAbertos;this.closest('.ped-filtros').classList.toggle('aberto')">⚙️ Mais filtros</button>
    </div>
  </div>
  <div class="ped-filtros-mais">
  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;align-items:center;">
    <span style="font-size:10px;font-weight:700;color:var(--muted);">📅 DATA (lançamento):</span>
    <button class="btn btn-sm ${fDate1===todayStr&&fDate2===todayStr?'btn-primary':'btn-ghost'}" id="btn-ped-hoje">Hoje</button>
    <button class="btn btn-sm ${fDate1===yesterdayStr&&fDate2===yesterdayStr?'btn-primary':'btn-ghost'}" id="btn-ped-ontem">Ontem</button>
    <input type="date" class="fi" id="ped-date1" value="${fDate1}" max="${todayStr}" style="width:140px;font-size:11px;"/>
    <span style="font-size:11px;color:var(--muted)">até</span>
    <input type="date" class="fi" id="ped-date2" value="${fDate2}" max="${todayStr}" style="width:140px;font-size:11px;"/>
    <span style="font-size:10px;color:var(--muted);font-style:italic;">(só datas passadas — pedidos lançados)</span>
  </div>
  <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
    <span style="font-size:10px;font-weight:700;color:var(--muted);">⏰ TURNO:</span>
    ${['','Manhã','Tarde','Noite','Horário específico'].map(t=>`<button class="btn btn-sm ${fTurno===t&&t?'btn-primary':fTurno===''&&t===''?'btn-ghost':''}" data-ped-turno="${t}">${t||'Todos'}</button>`).join('')}
  </div>
  <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(155px,1fr));gap:6px;">
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">🏘️ BAIRRO</label>
      <input class="fi" id="ped-filter-bairro" value="${S._fBairro||''}" placeholder="Digitar bairro..." style="font-size:11px;" list="bairros-list"/>
      <datalist id="bairros-list">${bairros.map(b=>`<option value="${b}"/>`).join('')}</datalist>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">🏪 UNIDADE</label>
      <select class="fi" id="ped-filter-unidade" style="font-size:11px;">
        <option value="">Todas</option>
        ${[
          { value:'Loja Novo Aleixo', label:'N. Aleixo' },
          // Marcia (06/jun/2026): Allegro mantida no filtro pra puxar
          // pedidos antigos quando precisar
          { value:'Loja Allegro Mall', label:'Allegro (histórico)' },
          { value:'CDLE', label:'CDLE' },
          { value:'E-commerce', label:'Site' },
        ].map(u=>`<option value="${u.value}" ${fUnidade===u.value?'selected':''}>${u.label}</option>`).join('')}
      </select>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">📲 CANAL</label>
      <select class="fi" id="ped-filter-canal" style="font-size:11px;">
        <option value="">Todos</option>
        ${[
          { value:'WhatsApp/Online', label:'WhatsApp/Online' },
          { value:'E-commerce',      label:'Site' },
          { value:'iFood',           label:'iFood' },
          { value:'Giuliana',        label:'Giuliana' },
          { value:'Balcão',          label:'Balcão' },
        ].map(c=>`<option value="${c.value}" ${fCanal===c.value?'selected':''}>${c.label}</option>`).join('')}
      </select>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">💳 PAGAMENTO</label>
      <select class="fi" id="ped-filter-pagamento" style="font-size:11px;">
        <option value="">Todos</option>
        ${['Pix','Dinheiro','Cartão','Crédito','Débito','Link','Pagar na Entrega','Giuliana','Boleto','Transferência'].map(p=>`<option value="${p}" ${fPagamento===p?'selected':''}>${p}</option>`).join('')}
      </select>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">✅ STATUS DO PAGTO</label>
      <select class="fi" id="ped-filter-pagstatus" style="font-size:11px;">
        <option value="">Todos</option>
        ${PAY_STATUS_OPTIONS.map(p=>`<option value="${esc(p)}" ${fPagStatus===p?'selected':''}>${esc(p)}</option>`).join('')}
      </select>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">🧑‍💼 VENDEDORA</label>
      <select class="fi" id="ped-filter-vendedor" style="font-size:11px;">
        <option value="">Todas</option>
        ${vendedoras.map(v=>`<option value="${esc(v)}" ${fVendedor===v?'selected':''}>${esc(v)}</option>`).join('')}
      </select>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">✍️ QUEM LANÇOU</label>
      <select class="fi" id="ped-filter-criadopor" style="font-size:11px;">
        <option value="">Todas</option>
        ${lancadores.map(v=>`<option value="${esc(v)}" ${fCriadoPor===v?'selected':''}>${esc(v)}</option>`).join('')}
      </select>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">⭐ PRIORIDADE</label>
      <select class="fi" id="ped-filter-prioridade" style="font-size:11px;">
        <option value="">Todas</option>
        <option value="Alta" ${fPrior==='Alta'?'selected':''}>🔴 Alta</option>
        <option value="Normal" ${fPrior==='Normal'?'selected':''}>Normal</option>
      </select>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">📦 TIPO</label>
      <select class="fi" id="ped-filter-tipo" style="font-size:11px;">
        <option value="">Todos</option>
        <option value="Delivery" ${fTipo==='Delivery'?'selected':''}>🚚 Entrega (Delivery)</option>
        <option value="Retirada" ${fTipo==='Retirada'?'selected':''}>📦 Retirada na loja</option>
        <option value="Balcao"   ${fTipo==='Balcao'  ?'selected':''}>🏪 Balcão</option>
      </select>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">📝 OBSERVAÇÃO</label>
      <input class="fi" id="ped-filter-obs" value="${esc(S._fObs||'')}" placeholder="Texto na observação..." style="font-size:11px;"
        title="Filtra pelos pedidos cuja observação contém este texto. Vale junto com a busca."/>
    </div>
    <div>
      <label style="font-size:10px;font-weight:700;color:var(--muted);display:block;margin-bottom:3px;">🔖 LOCALIZADOR (iFood / Giuliana)</label>
      <input class="fi" id="ped-filter-localizador" value="${esc(S._fLocalizador||'')}" placeholder="Ex.: 9153 ou GFL250M8" autocomplete="off" style="font-size:11px;text-transform:uppercase;"
        title="Código do pedido no iFood ou na Giuliana. Digite tudo ou só uma parte e aperte Enter. Procura no histórico completo, em qualquer data e status."/>
    </div>
  </div>

  <!-- ── BUSCA AVANÇADA / FORÇAR CARREGAMENTO (Marcia set/2026) ──
       Pedido antigo não está no cache local (o boot carrega só os mais
       recentes), por isso demorava/não aparecia. Este botão vai direto no
       servidor com termo + observação + canal + período e traz o que faltar. -->
  <div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--border);display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
    <button class="btn btn-primary btn-sm" id="btn-ped-force-search" style="font-size:11px;">⚡ Forçar busca no servidor</button>
    <span style="font-size:10px;color:var(--muted);line-height:1.4;">
      Procura no histórico completo usando a busca + <strong>observação</strong> + <strong>canal</strong> + <strong>período</strong> selecionados.
      Use quando o pedido é antigo e não aparece na lista.
    </span>
    <span id="ped-force-search-status" style="font-size:10.5px;font-weight:700;"></span>
  </div>
  </div>
</div>

${(() => {
  // ── MOVIMENTACAO DE VENDAS DO DIA — SO admin e gerente ──
  // Tem filtro de dia proprio (default = hoje), independente dos
  // filtros da listagem principal.
  const r = String(S.user?.role||'').toLowerCase();
  const c = String(S.user?.cargo||'').toLowerCase();
  const podeVer = r === 'administrador' || r === 'gerente' || c === 'admin' || c === 'gerente';
  if (!podeVer) return '';
  // Admin e gerente podem esconder os valores da tela (fica salvo neste aparelho). Marcia 04/nov.
  if (_vendasOcultas()) return `<div class="card" style="margin-bottom:14px;padding:8px 14px;display:flex;justify-content:space-between;align-items:center;gap:8px;"><span style="font-size:12px;color:var(--muted);">🙈 Vendas do dia ocultas</span><button type="button" class="btn btn-ghost btn-xs" onclick="window.pedOcultarVendas(false)">👁️ Mostrar</button></div>`;
  const APROVADOS = new Set(['aprovado','pago','pago na entrega','recebido']);
  // Dia escolhido pelo admin (S._movDia). Default = hoje em Manaus.
  const movDia = S._movDia || todayStr;
  // Conta a venda no DIA EM QUE O PAGAMENTO FOI APROVADO (paymentApprovedAt),
  // não no dia do lançamento. Marcia (out/2026). Fallback p/ createdAt em
  // pedidos aprovados antes desse carimbo existir.
  const aprovados = filtrarUnidade(S.orders).filter(o =>
    o.status !== 'Cancelado' &&
    _dManaus(o.paymentApprovedAt || o.createdAt) === movDia &&
    APROVADOS.has(String(o.paymentStatus||'').toLowerCase().trim())
  );
  const totalAprovado = aprovados.reduce((s,o) => s + (Number(o.total)||0), 0);
  const ehHoje = movDia === todayStr;
  // Formata dia BR (DD/MM/YYYY)
  const [yy,mm,dd] = movDia.split('-');
  const movDiaBr = (yy && mm && dd) ? `${dd}/${mm}/${yy}` : movDia;
  // Breakdown por unidade — SEMPRE mostra as 3 lojas (CDLE / N. Aleixo /
  // Allegro), mesmo com 0 vendas. Outras unidades (ex: E-commerce) sao
  // adicionadas se aparecerem.
  // Marcia (06/jun/2026): Allegro removida do resumo do dia
  const UNIDADES_FIXAS = [
    { slug: 'cdle',         label: 'CDLE',      cor: '#DC2626', bg: '#FEE2E2' },
    { slug: 'novo_aleixo',  label: 'N. Aleixo', cor: '#1D4ED8', bg: '#DBEAFE' },
  ];
  const porUnidade = {};
  // Inicializa as 2 fixas com 0
  UNIDADES_FIXAS.forEach(u => { porUnidade[u.slug] = { label: u.label, cor: u.cor, bg: u.bg, count: 0, total: 0 }; });
  // Marcia (06/jun/2026): atribuicao pelo CANAL DE VENDA, nao mais
  // pela unidade operacional. Balcao -> Novo Aleixo, WhatsApp/iFood/
  // Giuliana -> CDLE, Site/E-commerce -> bucket separado.
  const _unidadePorCanal = (o) => {
    const src = String(o.source || o.salesChannel || '').trim().toLowerCase();
    if (src === 'balcao' || src === 'balcão') return 'novo_aleixo';
    if (src === 'whatsapp' || src === 'whatsapp/online') return 'cdle';
    if (src === 'ifood') return 'cdle';
    if (src === 'giuliana' || src === 'giulianna') return 'cdle';
    if (src === 'site' || src === 'e-commerce' || src.includes('ecomm')) return 'ecommerce';
    if (o.source === 'E-commerce') return 'ecommerce';
    // Fallback historico: pedidos antigos sem canal — usa unit/saleUnit
    return normalizeUnidade(o.saleUnit || o.unidade || o.unit) || 'outras';
  };
  // E-commerce bucket separado
  porUnidade['ecommerce'] = { label: '🌐 Site', cor: '#7C3AED', bg: '#EDE9FE', count: 0, total: 0 };
  for (const o of aprovados) {
    const slug = _unidadePorCanal(o);
    if (!porUnidade[slug]) {
      porUnidade[slug] = {
        label: labelUnidade(slug) || slug || 'Outras',
        cor: '#6B7280', bg: '#F3F4F6',
        count: 0, total: 0,
      };
    }
    porUnidade[slug].count++;
    porUnidade[slug].total += Number(o.total)||0;
  }
  // Ticket medio do dia
  const ticketMedio = aprovados.length ? totalAprovado / aprovados.length : 0;
  // Breakdown por forma de pagamento
  const porPag = {};
  for (const o of aprovados) somarPorForma(porPag, o, 'count'); // múltiplo dividido nas formas (Marcia 02/dez)
  return `
<div class="card" style="background:linear-gradient(135deg,#F0FDF4,#ECFDF5);border:1px solid #BBF7D0;margin-bottom:14px;">
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
    <div>
      <div style="font-size:11px;color:#15803D;font-weight:700;letter-spacing:.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        ✅ MOVIMENTAÇÃO DE VENDAS — ${ehHoje ? 'HOJE' : movDiaBr}
        <button type="button" onclick="window.pedOcultarVendas(true)" style="font-size:10px;padding:2px 8px;background:#fff;color:#15803D;border:1px solid #BBF7D0;border-radius:5px;cursor:pointer;font-weight:700;">🙈 Ocultar</button>
        <input type="date" id="mov-dia-filter" value="${movDia}" style="font-size:11px;padding:2px 6px;border:1px solid #BBF7D0;border-radius:5px;background:#fff;color:#15803D;font-weight:700;cursor:pointer;"/>
        ${!ehHoje ? `<button id="mov-dia-hoje" style="font-size:10px;padding:2px 8px;background:#15803D;color:#fff;border:none;border-radius:5px;cursor:pointer;font-weight:700;">⟲ Voltar pra Hoje</button>` : ''}
      </div>
      <div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;">
        <div>
          <div style="font-size:26px;font-weight:900;color:#15803D;line-height:1.1;">${$c(totalAprovado)}</div>
          <div style="font-size:11px;color:#16A34A;">${aprovados.length} pedido${aprovados.length===1?'':'s'} confirmado${aprovados.length===1?'':'s'} em ${ehHoje ? 'hoje' : movDiaBr}</div>
        </div>
        <div style="border-left:2px dashed #BBF7D0;padding-left:12px;">
          <div style="font-size:9px;color:#16A34A;font-weight:700;letter-spacing:.5px;text-transform:uppercase;">🎟️ Ticket Médio</div>
          <div style="font-size:18px;font-weight:900;color:#15803D;line-height:1.1;">${$c(ticketMedio)}</div>
          <div style="font-size:9px;color:#86EFAC;">por pedido confirmado</div>
        </div>
      </div>
    </div>
    <!-- Breakdown por unidade — sempre as 3 lojas + extras se houver -->
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      ${Object.values(porUnidade).sort((a,b) => b.total - a.total).map(v => {
        const eh0 = v.total === 0;
        return `
        <div style="background:${eh0?'#fff':v.bg};border:1px solid ${eh0?'#E5E7EB':v.cor+'66'};border-radius:8px;padding:8px 12px;min-width:130px;opacity:${eh0?0.6:1};">
          <div style="font-size:10px;color:${v.cor};font-weight:700;letter-spacing:.3px;">🏬 ${v.label}</div>
          <div style="font-size:16px;font-weight:900;color:${v.cor};line-height:1.1;">${$c(v.total)}</div>
          <div style="font-size:9px;color:${v.cor};opacity:.75;margin-top:2px;">${v.count} venda${v.count===1?'':'s'}${v.count>0?` · TM ${$c(v.total/v.count)}`:''}</div>
        </div>`;
      }).join('')}
    </div>
  </div>
  ${Object.keys(porPag).length > 0 ? `
  <div style="display:flex;gap:6px;flex-wrap:wrap;border-top:1px dashed #BBF7D0;padding-top:8px;">
    <span style="font-size:10px;color:#15803D;font-weight:700;align-self:center;">💳 POR PAGAMENTO:</span>
    ${Object.entries(porPag).sort((a,b) => b[1].total - a[1].total).map(([p, v]) => `
      <div style="background:#fff;border:1px solid #DCFCE7;border-radius:6px;padding:4px 8px;">
        <span style="font-size:10px;font-weight:700;color:#15803D;">${p}:</span>
        <span style="font-size:11px;font-weight:800;color:#15803D;">${$c(v.total)}</span>
        <span style="font-size:9px;color:#86EFAC;">(${v.count})</span>
      </div>`).join('')}
  </div>` : ''}
</div>`;
})()}

<div class="card">
  <div class="card-title">Pedidos <span class="notif">${filtered.length}</span>${(() => {
      if (isAdmin(S.user)) return '';
      const lbl = labelUnidade(normalizeUnidade(S.user?.unidade || S.user?.unit));
      if (!lbl || lbl === '—') return '';
      return ` <span style="display:inline-flex;align-items:center;gap:5px;background:#FAE8E6;color:#9F1239;border:1.5px solid #FECDD3;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:800;margin-left:8px;">🏬 ${lbl}</span>`;
    })()}
    <div style="display:flex;gap:6px">
      <button class="btn btn-ghost btn-sm" id="btn-rel-orders">🔄</button>
      ${S.user?.role === 'Administrador' ? `
        <button class="btn btn-blue btn-sm" id="btn-import-ped">📥 Importar</button>
        <button class="btn btn-green btn-sm" id="btn-export-ped">📤 Exportar</button>
        <input type="file" id="file-import-ped" accept=".csv,.json" style="display:none" />
      ` : ''}
      <button class="btn btn-primary btn-sm" onclick="setPage('pdv')">+ Novo</button>
    </div>
  </div>
  <!-- Toggle de agrupamento -->
  <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;padding:8px 12px;background:var(--cream);border-radius:8px;">
    <span style="font-size:11px;font-weight:700;color:var(--muted);">VISUALIZAÇÃO:</span>
    <button class="btn btn-sm ${!S._pedAgrupar?'btn-primary':'btn-ghost'}" data-ped-agrupar="">Todos juntos</button>
    <button class="btn btn-sm ${S._pedAgrupar==='unidade'?'btn-primary':'btn-ghost'}" data-ped-agrupar="unidade">🏪 Por Unidade</button>
    <span style="margin-left:auto;font-size:11px;color:var(--muted);">${filtered.length} pedido${filtered.length===1?'':'s'}</span>
  </div>
  ${filtered.length===0?`<div class="empty"><div class="empty-icon">📋</div>
    <p>${hasFilter?'Nenhum pedido com esses filtros.':'Sem pedidos ainda.'}</p>
    ${hasFilter?`<button class="btn btn-ghost btn-sm" id="btn-clear-ped-filters2" style="margin-top:8px">✕ Limpar filtros</button>`:''}</div>`:`
  ${(fStatus===RESGATE||fStatus===RESGATE_FF)?tabelaResgate(filtered):S._pedAgrupar==='unidade'?(()=>{
    // Agrupa por unidade operacional (onde produz/sai). Ordem fixa: CDLE,
    // Loja Novo Aleixo, Loja Allegro Mall, depois outras.
    const grupos = {};
    filtered.forEach(o => {
      const tipo = String(o.type||o.tipo||'').toLowerCase();
      const uni = tipo === 'delivery' ? 'CDLE' : (o.unit || 'Outras');
      if (!grupos[uni]) grupos[uni] = [];
      grupos[uni].push(o);
    });
    const ordem = ['CDLE','Loja Novo Aleixo','Loja Allegro Mall'];
    const todasKeys = ordem.filter(k => grupos[k]).concat(Object.keys(grupos).filter(k => !ordem.includes(k)));
    const corUni = (u) => {
      if (u==='CDLE') return '#DC2626';
      if (u==='Loja Novo Aleixo') return '#1D4ED8';
      if (u==='Loja Allegro Mall') return '#047857';
      return '#6B7280';
    };
    return todasKeys.map(uni => {
      const ped = grupos[uni];
      // Total por unidade = só vendas realizadas (não cancelado + pagamento válido).
      const totalU = ped.filter(isVendaRealizada).reduce((s,o)=>s+(o.total||0), 0);
      return `
      <div style="margin-bottom:18px;border-radius:10px;overflow:hidden;border:1px solid var(--border);">
        <div style="background:linear-gradient(135deg,${corUni(uni)}22,${corUni(uni)}11);padding:10px 14px;display:flex;align-items:center;justify-content:space-between;border-left:4px solid ${corUni(uni)};">
          <div style="display:flex;align-items:center;gap:10px;">
            <strong style="color:${corUni(uni)};font-size:14px;">🏪 ${uni}</strong>
            <span style="background:${corUni(uni)};color:#fff;border-radius:12px;padding:2px 10px;font-size:11px;font-weight:700;">${ped.length} pedido${ped.length===1?'':'s'}</span>
          </div>
          <div style="font-weight:700;color:${corUni(uni)};">${$c(totalU)}</div>
        </div>
        <div style="overflow-x:auto;">
          <table>
            <thead><tr>
              <th>#</th><th>Cliente / Dest.</th><th>Bairro</th><th>Unidade</th>
              <th>Itens</th><th>Total</th><th>Data da Venda</th><th>Data da Entrega</th><th>Canal</th><th>Pagamento</th><th>Status</th><th></th>
            </tr></thead>
            <tbody>${renderRows(ped)}</tbody>
          </table>
        </div>
      </div>`;
    }).join('');
  })():`
  <div style="overflow-x:auto;">
  <table>
    <thead><tr>
      <th>#</th><th>Cliente / Dest.</th><th>Bairro</th><th>Unidade</th>
      <th>Itens</th><th>Total</th><th>Data da Venda</th><th>Data da Entrega</th><th>Canal</th><th>Pagamento</th><th>Status</th><th></th>
    </tr></thead>
    <tbody>${(() => {
      // Paginação: 30 por padrão, navegacao
      const perPage = Math.max(1, Number(S._pedPerPage || 30));
      const totalP  = Math.max(1, Math.ceil(filtered.length / perPage));
      let pg = Math.max(1, Number(S._pedPage || 1));
      if (pg > totalP) { pg = totalP; S._pedPage = pg; }
      const startP = (pg - 1) * perPage;
      return renderRows(filtered.slice(startP, startP + perPage));
    })()}</tbody>
  </table>
  </div>
  ${(() => {
    if (filtered.length === 0) return '';
    const perPage = Math.max(1, Number(S._pedPerPage || 30));
    const totalP  = Math.max(1, Math.ceil(filtered.length / perPage));
    let pg = Math.max(1, Number(S._pedPage || 1));
    if (pg > totalP) pg = totalP;
    const startP = (pg - 1) * perPage;
    const pages = [];
    let from = Math.max(1, pg - 3), to = Math.min(totalP, from + 6);
    from = Math.max(1, to - 6);
    for (let i = from; i <= to; i++) pages.push(i);
    return `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:14px 4px 0;border-top:1px solid var(--border);margin-top:8px;">
      <div style="font-size:11px;color:var(--muted);">
        Mostrando <strong>${startP+1}–${Math.min(startP+perPage, filtered.length)}</strong> de <strong>${filtered.length}</strong>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <span style="font-size:11px;color:var(--muted);">Por página:</span>
        <select id="ped-per-page" style="padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:11px;">
          ${[10,30,50,100].map(n=>`<option value="${n}" ${perPage===n?'selected':''}>${n}</option>`).join('')}
        </select>
        ${pg>1?`<button class="btn btn-ghost btn-sm" data-ped-page="${pg-1}">‹</button>`:''}
        ${pages.map(n=>`<button class="btn btn-sm ${n===pg?'btn-primary':'btn-ghost'}" data-ped-page="${n}">${n}</button>`).join('')}
        ${pg<totalP?`<button class="btn btn-ghost btn-sm" data-ped-page="${pg+1}">›</button>`:''}
      </div>
    </div>`;
  })()}
  `}
`}
</div>`;
}

// ── AVANÇAR STATUS DO PEDIDO ──────────────────────────────────
// OPTIMISTIC UPDATE: UI muda IMEDIATAMENTE, PATCH em background.
// Antes: await PATCH bloqueava a UI por 0.5-3s. Agora a tela mostra
// o novo status instantaneamente; se o servidor reclamar, reverte.
function _confirmarTempoMontagem(id, min) {
  document.getElementById('tm-overlay')?.remove();
  const el = document.createElement('div');
  el.id = 'tm-overlay';
  el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,23,42,.5);display:flex;align-items:center;justify-content:center;padding:14px;';
  const ops = [5, 10, 15, 20, 30, 45];
  el.innerHTML = `<div style="background:#fff;border-radius:16px;max-width:380px;width:100%;padding:18px;box-shadow:0 25px 60px rgba(0,0,0,.3);text-align:center;">
    <div style="font-size:30px;">⏱️</div>
    <div style="font-weight:900;font-size:16px;color:#1E293B;margin:4px 0;">Você montou esse pedido em ${min <= 1 ? 'menos de 1 minuto' : min + ' minutos'}?</div>
    <div style="font-size:12px;color:#64748B;margin-bottom:12px;">Se levou mais tempo (ex.: esqueceu de tocar em "Iniciar"), escolha quanto levou.</div>
    <button type="button" id="tm-ok" style="width:100%;background:#15803D;color:#fff;border:none;border-radius:10px;padding:11px;font-weight:800;cursor:pointer;margin-bottom:10px;">✅ Sim, foi rápido mesmo</button>
    <div style="font-size:11.5px;font-weight:700;color:#475569;margin-bottom:6px;">Levei mais tempo:</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;">${ops.map(n => `<button type="button" data-tm="${n}" style="background:#F1F5F9;border:1px solid #CBD5E1;border-radius:8px;padding:9px 4px;font-weight:700;cursor:pointer;">${n} min</button>`).join('')}</div>
  </div>`;
  document.body.appendChild(el);
  el.querySelector('#tm-ok').onclick = () => el.remove();
  el.querySelectorAll('[data-tm]').forEach(b => b.onclick = async () => {
    const n = Number(b.dataset.tm);
    try {
      const r = await PATCH('/orders/' + id + '/tempo-montagem', { minutos: n });
      S.orders = S.orders.map(x => x._id === id ? { ...x, producaoIniciadaEm: r?.producaoIniciadaEm || x.producaoIniciadaEm } : x);
      toast('✅ Tempo corrigido: ' + n + ' min');
    } catch (e) { toast('❌ ' + (e.message || 'Não deu pra corrigir'), true); }
    el.remove();
  });
}

export async function advanceOrder(id){
  const o=S.orders.find(x=>x._id===id);if(!o)return;
  const nxt={'Aguardando':'Em preparo','Em preparo':'Pronto','Pronto':'Saiu p/ entrega','Saiu p/ entrega':'Entregue'};
  // Balcão não sai pra entrega: pronto → entregue ao cliente na hora (Marcia 17/nov).
  const ns=(o.type==='Balcão'&&o.status==='Pronto')?'Entregue':nxt[o.status];if(!ns)return toast('Pedido já finalizado');
  const escolha = await escolherNoPronto(o, ns); if (!escolha) return;
  const statusAntigo = o.status;
  // 1) UI imediata. Ao ficar PRONTO, sai da prioridade de montagem (libera
  // vaga) — o backend também limpa; aqui é só pra UI refletir na hora.
  S.orders=S.orders.map(x=>x._id===id?{...x,status:ns,...(ns==='Pronto'?{prioridadeMontagem:false}:{})}:x);
  const updated=S.orders.find(x=>x._id===id);
  // Marcia (07/jun/2026): log de TODA mudanca de status com de/para
  // detalhado, alem dos logs especificos de montagem/expedicao.
  logActivity('status_change', updated||o, { de: statusAntigo, para: ns });
  if(ns==='Pronto')          logActivity('montagem',  updated||o);
  if(ns==='Saiu p/ entrega') logActivity('expedicao', updated||o);
  if(ns==='Entregue'){
    if(updated) sendDeliveryNotification(updated);
    registrarReceitaVenda(updated||o);
  }
  render();
  toast('✅ Status: '+ns);
  // 2) Persiste em background — reverte se falhar
  try{
    await PATCH('/orders/'+id+'/status',{status:ns});
    escolha.gravar();
    // Marcia (25/nov): pronto em 0–3 min depois de iniciar? confirma ou corrige o tempo.
    if (ns === 'Pronto' && o.producaoIniciadaEm) {
      const min = (Date.now() - new Date(o.producaoIniciadaEm).getTime()) / 60000;
      if (min >= 0 && min <= 3) _confirmarTempoMontagem(id, Math.round(min));
    }
  }catch(e){
    console.error('[advanceOrder] PATCH falhou, revertendo:', e);
    S.orders=S.orders.map(x=>x._id===id?{...x,status:statusAntigo}:x);
    render();
    toast('❌ Servidor recusou — status revertido para '+statusAntigo, true);
  }
}

// Expoe global pra inline onclick conseguir trocar de tab dentro do modal
// (event delegation no document nao alcanca porque o modal usa
// stopPropagation no .mo-box).
if (typeof window !== 'undefined') {
  window._switchOrderTab = function(tab, orderId) {
    try {
      const S = (window.__florevita_S) || null;
      // Pega S via import dinamico se nao tiver acesso global
      import('../state.js').then(m => {
        m.S._viewOrderTab = tab;
        // Re-chama showOrderViewModal pra recompor HTML + setTimeout/bindings
        showOrderViewModal(orderId);
      });
    } catch (e) { console.warn('[_switchOrderTab]', e); }
  };
}

// ── TAB DE LOGS: histórico de atividades do pedido ───────────
// Busca AuditLog filtrado por entityType='Order' + entityId=orderId.
// Mostra timeline: criação, mudanças de status, aprovação pagamento,
// expedição, entrega, edições, etc — quem fez e quando.
// 📷 Comprovante da entrega (foto + quem recebeu) no topo do Histórico —
// Marcia 26/out. Busca sob demanda em GET /orders/:id/foto-entrega.
function cardFotoEntrega(o) {
  const oid = String(o._id);
  if (!(o.status === 'Entregue' || o.temFotoEntrega)) return '';
  if (!S._fotoEnt) S._fotoEnt = {};
  const f = S._fotoEnt[oid];
  if (f === undefined) {
    S._fotoEnt[oid] = 'carregando';
    GET('/orders/' + oid + '/foto-entrega')
      .then(r => { S._fotoEnt[oid] = r && r.foto ? r : null; })
      .catch(() => { S._fotoEnt[oid] = null; })
      // O modal é HTML pronto (S._modal): recompõe se ainda estiver aberto no Histórico.
      .finally(() => { if (S._modal && S._viewOrderTab === 'logs') showOrderViewModal(oid); });
  }
  const quando = (d) => { try { return new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Manaus', dateStyle: 'short', timeStyle: 'short' }); } catch { return ''; } };
  const corpo = f === 'carregando' || f === undefined
    ? '<div style="font-size:12px;color:var(--muted);">⏳ Buscando a foto da entrega…</div>'
    : f
      ? `<div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start;">
          <a href="#" onclick="event.preventDefault();window.verFotoEntregaGrande('${oid}')" title="Ver em tamanho grande"><img src="${f.foto}" alt="Foto da entrega" style="width:180px;max-width:100%;max-height:220px;object-fit:cover;border-radius:10px;border:1px solid #D1FAE5;"/></a>
          <div style="font-size:12.5px;line-height:1.7;">
            <div>👤 Recebido por: <b>${esc(f.recebidoPor || o.deliveredTo || '—')}</b></div>
            <div>🛵 Entregador: <b>${esc(f.entregadorNome || o.driverName || '—')}</b></div>
            <div>🕐 ${esc(quando(f.entregueEm || o.deliveredAt))}</div>
          </div></div>`
      : `<div style="font-size:12px;color:var(--muted);">Sem foto da entrega${o.deliveredTo ? ` · recebido por <b>${esc(o.deliveredTo)}</b>` : ''}.</div>`;
  return `<div class="card" style="padding:14px 18px;margin-bottom:12px;border-left:4px solid #059669;">
    <div style="font-weight:800;color:#065F46;margin-bottom:8px;">📷 Comprovante da entrega</div>${corpo}</div>`;
}
window.verFotoEntregaGrande = (oid) => {
  const f = S._fotoEnt?.[oid] || (S._fotosEntGaleria || {})[oid];
  if (!f?.foto) return;
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:10070;display:flex;align-items:center;justify-content:center;padding:16px;cursor:zoom-out;';
  ov.innerHTML = `<img src="${f.foto}" style="max-width:100%;max-height:100%;border-radius:8px;"/>`;
  ov.onclick = () => ov.remove();
  document.body.appendChild(ov);
};

function renderOrderLogsTab(o) { return cardFotoEntrega(o) + _renderOrderLogsTimeline(o); }
function _renderOrderLogsTimeline(o) {
  // Carga sob demanda com TTL de 10s (atualizacao rapida — eventos MP
  // recem-chegados aparecem assim que o modal eh reaberto/abre tab Logs).
  const oid = String(o._id);
  if (!S._orderLogs) S._orderLogs = {};
  if (!S._orderLogsAt) S._orderLogsAt = {};
  const last = S._orderLogsAt[oid] || 0;
  const isStale = (Date.now() - last) > 10000;
  if (!Array.isArray(S._orderLogs[oid]) || isStale) {
    if (!Array.isArray(S._orderLogs[oid])) S._orderLogs[oid] = [];
    S._orderLogsAt[oid] = Date.now();
    GET(`/audit-logs?entityId=${oid}&limit=200`).then(r => {
      const logs = Array.isArray(r) ? r : (r?.logs || r?.data || []);
      S._orderLogs[oid] = Array.isArray(logs) ? logs : [];
      import('../main.js').then(m => m.render()).catch(()=>{});
    }).catch(()=>{ if (!Array.isArray(S._orderLogs[oid])) S._orderLogs[oid] = []; });
  }
  const logs = S._orderLogs[oid] || [];

  // Eventos "implicitos" (extraidos do proprio order, mesmo sem AuditLog).
  // Marcia (20/05): timeline deve mostrar QUEM lançou a venda, QUEM aprovou
  // o pagamento, alteracoes etc.
  const implicitos = [];

  // ✨ CRIAÇÃO — usa criadoPorNome (campo novo, salvo no backend)
  if (o.createdAt) {
    const quemCriou = o.criadoPorNome || o.createdByName || o.vendedorNome || o.criadoPor || o.createdBy || '—';
    implicitos.push({
      tipo: 'criacao', icon: '✨', cor: '#9F1239',
      titulo: 'Pedido criado',
      quem: quemCriou,
      quando: o.createdAt,
      detalhe: `Origem: ${o.source || 'WhatsApp'} · Canal: ${o.salesChannel || o.source || '—'} · Valor inicial: ${(o.total||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}${o.criadoPorEmail?` · ${o.criadoPorEmail}`:''}`,
    });
  }

  // 💳 APROVAÇÃO DE PAGAMENTO
  if (o.paymentApprovedAt && o.paymentApprovedByName) {
    implicitos.push({
      tipo: 'pagamento', icon: '💳', cor: '#15803D',
      titulo: 'Pagamento aprovado',
      quem: o.paymentApprovedByName,
      quando: o.paymentApprovedAt,
      detalhe: `Status: ${o.paymentStatus || 'Aprovado'} · Forma: ${o.payment || '—'}${o.formaRecebimentoManual ? ` · Entrou por: ${o.formaRecebimentoManual}${o.formaRecebimentoObs ? ' (' + o.formaRecebimentoObs + ')' : ''}` : ''}${o.paymentApprovedByEmail?` · ${o.paymentApprovedByEmail}`:''}`,
    });
  } else if (o.paymentApprovedAt) {
    // Fallback: tem timestamp mas sem nome (pedidos legados)
    implicitos.push({
      tipo: 'pagamento', icon: '💳', cor: '#15803D',
      titulo: 'Pagamento aprovado',
      quem: '— (legado, sem registro)',
      quando: o.paymentApprovedAt,
      detalhe: `Status: ${o.paymentStatus || 'Aprovado'}`,
    });
  }

  if (o.montadorNome && o.montadoEm) {
    // Marcia (jul/2026): quando admin/gerente troca a florista pelo modal,
    // o historico nao pode dizer "montagem finalizada na producao" — deixa
    // claro que foi uma reatribuicao manual (e quem fez).
    const _trocado = !!o.montadorTrocadoPor;
    implicitos.push({
      tipo: 'producao', icon: '🌸', cor: '#92400E',
      titulo: _trocado ? 'Florista da montagem alterada' : 'Marcado como Pronto (montagem concluída)',
      quem: o.montadorNome, quando: o.montadorTrocadoEm || o.montadoEm,
      detalhe: _trocado
        ? `Reatribuída por ${o.montadorTrocadoPor} — a comissão de montagem passou para ${o.montadorNome}.`
        : (o.montadorEmail ? `Email: ${o.montadorEmail}` : 'Montagem finalizada na produção.'),
    });
  }
  if (o.expedidorNome && o.expedidoEm) {
    implicitos.push({
      tipo: 'expedicao', icon: '📦', cor: '#1E40AF',
      titulo: 'Expedido (Saiu p/ entrega)',
      quem: o.expedidorNome, quando: o.expedidoEm,
      detalhe: o.driverName ? `Entregador atribuído: ${o.driverName}${o.assignedDeliveryFee?` · Taxa: R$ ${Number(o.assignedDeliveryFee).toFixed(2)}`:''}` : 'Pedido expedido.',
    });
  }
  if (o.status === 'Entregue' && (o.deliveredAt || o.updatedAt)) {
    implicitos.push({
      tipo: 'entrega', icon: '✅', cor: '#15803D',
      titulo: 'Entregue ao destinatário',
      quem: o.driverName || '—', quando: o.deliveredAt || o.updatedAt,
      detalhe: 'Entrega confirmada.',
    });
  }
  if (o.expedicaoCanceladaEm) {
    implicitos.push({
      tipo: 'expedCancelada', icon: '↩️', cor: '#D97706',
      titulo: 'Expedição cancelada',
      quem: o.expedicaoCanceladaPor || '—',
      quando: o.expedicaoCanceladaEm,
      detalhe: o.expedicaoCanceladaMotivo || 'Sem motivo informado.',
    });
  }
  if (o.status === 'Cancelado') {
    implicitos.push({
      tipo: 'cancelamento', icon: '🚫', cor: '#991B1B',
      titulo: 'Pedido cancelado',
      quem: o.canceladoPor || '—', quando: o.canceladoEm || o.updatedAt,
      detalhe: o.motivoCancelamento || 'Motivo não registrado.',
    });
  }

  // ── AUDIT LOGS DO BACKEND ─────────────────────────────────────
  // Helper pra formatar valores no diff (status/paymentStatus/etc)
  const _fmtVal = (v) => {
    if (v === null || v === undefined || v === '') return '∅';
    if (typeof v === 'object') return JSON.stringify(v).slice(0, 60);
    return String(v).slice(0, 80);
  };
  // Labels pra campos do pedido
  const _campoLabel = {
    status:'Status', paymentStatus:'Status do Pagamento', payment:'Forma de Pagamento',
    paymentOnDelivery:'Pgto na entrega', trocoPara:'Troco para',
    total:'Total (R$)', subtotal:'Subtotal (R$)', discount:'Desconto (R$)', deliveryFee:'Taxa de entrega',
    scheduledDate:'Data de entrega', scheduledPeriod:'Período', scheduledTime:'Horário',
    recipient:'Destinatário', recipientPhone:'Tel. destinatário',
    cardMessage:'Mensagem do cartão', notes:'Observações',
    deliveryAddress:'Endereço', deliveryStreet:'Rua', deliveryNumber:'Número',
    deliveryNeighborhood:'Bairro', deliveryCity:'Cidade',
    clientName:'Cliente', clientPhone:'Tel. cliente',
    driverName:'Entregador', driverEmail:'Email do entregador',
    type:'Tipo', pickupUnit:'Loja de retirada', saleUnit:'Unidade de venda',
    items:'Itens',
    // Campos adicionais (agora qualquer alteracao e logada)
    source:'Origem', salesChannel:'Canal de venda', unidade:'Unidade',
    cardPara:'Cartão — Para', cardDe:'Cartão — De', cardBlank:'Cartão em branco', cartoesExtras:'Cartão extra',
    identifyClient:'Assinar cartão', surcharge:'Acréscimo (R$)',
    scheduledTimeEnd:'Horário fim', reference:'Referência', deliveryReference:'Referência (entrega)',
    isCondominium:'Condomínio', condName:'Nome do condomínio', block:'Bloco', apt:'Apartamento',
    geoLat:'Mapa (latitude)', geoLng:'Mapa (longitude)',
    reentregas:'Reentregas', reentregaMotivo:'Motivo da reentrega',
    deliveryCep:'CEP', cep:'CEP', email:'E-mail', clientEmail:'E-mail do cliente',
    assignedDeliveryFee:'Taxa do entregador', driverId:'Entregador (ID)',
  };

  const auditEntries = logs.map(l => {
    const act = String(l.action||'').toLowerCase();
    let icon = '📝', cor = '#6B7280', titulo = `${l.action||'Ação'}`;
    if (act === 'create') { icon = '✨'; cor = '#9F1239'; titulo = 'Pedido criado'; }
    else if (act === 'update' || act === 'edit_order') { icon = '✏️'; cor = '#1E40AF'; titulo = 'Pedido editado'; }
    else if (act === 'delete') { icon = '🗑️'; cor = '#991B1B'; titulo = 'Pedido excluído'; }
    else if (act === 'view') { icon = '👁️'; cor = '#6B7280'; titulo = 'Pedido visualizado'; }
    // ── EVENTOS DO MERCADO PAGO ──────────────────────────────
    else if (act === 'mp_link_generated') {
      icon = '🔗'; cor = '#009EE3';
      titulo = 'Link de pagamento gerado (Mercado Pago)';
    }
    else if (act === 'mp_payment_approved') {
      icon = '✅'; cor = '#15803D';
      titulo = l.meta?.source === 'webhook'
        ? 'Pagamento aprovado (via webhook MP)'
        : 'Pagamento aprovado (Mercado Pago)';
    }
    else if (act === 'mp_payment_rejected') {
      icon = '❌'; cor = '#991B1B';
      titulo = 'Pagamento recusado (Mercado Pago)';
    }

    // Detecta diffs (formato novo: meta.diff=[{campo,de,para}])
    let detalheHtml = '';
    const diffs = Array.isArray(l.meta?.diff) ? l.meta.diff : [];
    if (diffs.length) {
      const linhas = diffs.map(d => {
        const lbl = _campoLabel[d.campo] || d.campo;
        return `<div style="font-size:11px;margin:2px 0;"><strong>${lbl}:</strong> <span style="text-decoration:line-through;color:#9CA3AF;">${_fmtVal(d.de)}</span> <span style="color:#6B7280;">→</span> <strong style="color:#15803D;">${_fmtVal(d.para)}</strong></div>`;
      }).join('');
      detalheHtml = linhas;
    }
    // Formato do middleware global de auditoria: meta.changes = array de
    // {campo, valor} (campos enviados na edicao). E o que registra TODA
    // alteracao de pedido. Marcia (jun/2026): renderiza isso pra aba mostrar
    // o que foi editado (campo + valor) com usuario e horario.
    if (!detalheHtml) {
      const chArr = Array.isArray(l.meta?.changes) ? l.meta.changes : (Array.isArray(l.changes) ? l.changes : null);
      if (chArr && chArr.length) {
        const linhas = chArr
          .filter(c => c && c.campo && !String(c.campo).startsWith('_'))
          .map(c => {
            const lbl = _campoLabel[c.campo] || c.campo;
            const val = (c.valor !== undefined) ? c.valor : (c.para !== undefined ? c.para : '');
            return `<div style="font-size:11px;margin:2px 0;"><strong>${lbl}:</strong> <strong style="color:#15803D;">${_fmtVal(val)}</strong></div>`;
          });
        if (linhas.length) detalheHtml = linhas.join('');
      }
    }
    // Formato legado: meta.changes ou changes.before/after
    if (!detalheHtml) {
      const ch = l.meta?.changes || l.changes;
      if (ch && typeof ch === 'object' && !Array.isArray(ch) && ch.before && ch.after) {
        const linhas = [];
        for (const k of Object.keys(ch.after)) {
          const v1 = ch.before[k], v2 = ch.after[k];
          if (JSON.stringify(v1) === JSON.stringify(v2)) continue;
          const lbl = _campoLabel[k] || k;
          linhas.push(`<div style="font-size:11px;margin:2px 0;"><strong>${lbl}:</strong> <span style="text-decoration:line-through;color:#9CA3AF;">${_fmtVal(v1)}</span> → <strong style="color:#15803D;">${_fmtVal(v2)}</strong></div>`);
        }
        if (linhas.length) detalheHtml = linhas.join('');
      }
    }
    // Sem diff útil, mostra meta.motivo/note se existir
    if (!detalheHtml) {
      if (l.meta?.motivo) detalheHtml = `<div style="font-size:11px;">Motivo: ${esc(String(l.meta.motivo))}</div>`;
      else if (l.meta?.note) detalheHtml = `<div style="font-size:11px;">${esc(String(l.meta.note))}</div>`;
    }
    // Detalhes especiais para eventos MP — mostra ID da transação destacado
    if (act.startsWith('mp_') && l.meta) {
      const m = l.meta;
      const linhas = [];
      if (m.preferenceId) linhas.push(`<div style="font-size:11px;"><strong>ID Preferência MP:</strong> <code style="background:#EFF6FF;color:#1E40AF;padding:1px 6px;border-radius:4px;font-family:Monaco,monospace;font-size:10px;">${esc(String(m.preferenceId))}</code></div>`);
      if (m.mpPaymentId) linhas.push(`<div style="font-size:11px;"><strong>ID Transação MP:</strong> <code style="background:#DCFCE7;color:#15803D;padding:1px 6px;border-radius:4px;font-family:Monaco,monospace;font-size:10px;font-weight:700;">${esc(String(m.mpPaymentId))}</code></div>`);
      if (m.paymentMethod) linhas.push(`<div style="font-size:11px;"><strong>Método:</strong> ${esc(String(m.paymentMethod))}</div>`);
      if (m.total != null) linhas.push(`<div style="font-size:11px;"><strong>Valor:</strong> R$ ${Number(m.total).toFixed(2).replace('.',',')}</div>`);
      if (m.source) linhas.push(`<div style="font-size:10px;color:var(--muted);font-style:italic;">Fonte: ${esc(String(m.source))}</div>`);
      if (linhas.length) detalheHtml = linhas.join('');
    }
    return {
      tipo: act, icon, cor, titulo,
      quem: l.userName || '—', quando: l.createdAt,
      detalheHtml,
      ip: l.ip, device: l.device,
    };
  });

  // Mescla + ordena por data desc
  const todos = [...implicitos, ...auditEntries].filter(e => e.quando)
    .sort((a,b) => new Date(b.quando) - new Date(a.quando));

  if (todos.length === 0) {
    return `<div class="empty card" style="padding:40px;text-align:center;">
      <div style="font-size:48px;margin-bottom:10px;">📜</div>
      <p style="font-weight:600;">Sem logs registrados ainda</p>
      <p style="font-size:11px;color:var(--muted);margin-top:6px;">
        ${S._orderLogs[oid] === undefined ? 'Carregando histórico...' : 'A partir de agora, todas as alterações deste pedido serão registradas aqui.'}
      </p>
    </div>`;
  }

  const fmtDT = (ts) => {
    try { return new Date(ts).toLocaleString('pt-BR',{timeZone:'America/Manaus',dateStyle:'short',timeStyle:'short'}); }
    catch { return '—'; }
  };

  return `<div class="card" style="padding:0;">
    <div style="padding:14px 20px;border-bottom:1px solid var(--border);background:linear-gradient(135deg,#EFF6FF,#fff);">
      <strong style="color:#1E3A8A;">📜 Histórico de Atividades</strong>
      <span style="font-size:11px;color:var(--muted);margin-left:8px;">${todos.length} evento(s)</span>
    </div>
    <div style="position:relative;padding:20px;">
      ${todos.map((e, i) => `
        <div style="display:flex;gap:14px;padding-bottom:18px;position:relative;">
          <!-- Bolinha + linha vertical -->
          <div style="flex-shrink:0;display:flex;flex-direction:column;align-items:center;">
            <div style="width:36px;height:36px;border-radius:50%;background:${e.cor};color:#fff;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:700;box-shadow:0 2px 6px ${e.cor}55;">${e.icon}</div>
            ${i < todos.length - 1 ? `<div style="width:2px;flex:1;background:${e.cor}33;margin-top:4px;min-height:24px;"></div>` : ''}
          </div>
          <!-- Conteudo -->
          <div style="flex:1;background:#fff;border:1px solid ${e.cor}33;border-left:4px solid ${e.cor};border-radius:10px;padding:10px 14px;margin-bottom:4px;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
              <div style="font-weight:700;color:${e.cor};font-size:13px;">${e.titulo}</div>
              <div style="font-size:10px;color:var(--muted);white-space:nowrap;">${fmtDT(e.quando)}</div>
            </div>
            <div style="font-size:11px;color:var(--ink2);margin-top:4px;">
              <span style="color:var(--muted);">por</span> <strong>${esc(e.quem)}</strong>
              ${e.ip ? ` <span style="color:var(--muted);">· IP ${esc(e.ip)}</span>` : ''}
              ${e.device ? ` <span style="color:var(--muted);">· ${esc(e.device)}</span>` : ''}
            </div>
            ${e.detalheHtml ? `<div style="font-size:12px;color:#374151;margin-top:6px;background:#FAFAFA;padding:8px 10px;border-radius:6px;border:1px dashed #E5E7EB;">${e.detalheHtml}</div>` : (e.detalhe ? `<div style="font-size:12px;color:#374151;margin-top:6px;background:#FAFAFA;padding:6px 10px;border-radius:6px;border:1px dashed #E5E7EB;">${esc(e.detalhe)}</div>` : '')}
          </div>
        </div>
      `).join('')}
    </div>
  </div>`;
}

// ── VISUALIZAR PEDIDO (FULLSCREEN com 2 tabs: Detalhes + Logs) ────
// Marcia (20/05): visualizar pedido em tela inteira com aba de logs
// mostrando criação, mudanças de status, aprovação de pagamento,
// expedição, entrega — quem fez e quando.
window.copiarResumoPedido = (id) => import('../services/pagamentoAprovadoAlert.js').then(m => m.copiarResumoPedido(id)).catch(e => toast('Erro: ' + (e.message || ''), true));
export function showOrderViewModal(orderId){
  const o = S.orders.find(x=>x._id===orderId);
  if(!o) return toast('❌ Pedido não encontrado');
  // Marcia 10/dez: a lista vem "leve" (sem alguns campos de endereço etc.).
  // Busca o pedido completo 1x e redesenha — assim os detalhes não somem.
  S._viewOrderId = orderId;
  if (!o._viewFull) {
    o._viewFull = true;
    GET('/orders/' + orderId).then(r => {
      if (!r || !r._id) return;
      const cur = S.orders.find(x => x._id === orderId);
      if (cur) Object.assign(cur, r, { _viewFull: true });
      if (S._viewOrderId === orderId && document.getElementById('vo-body')) {
        const sc0 = document.getElementById('vo-body')?.scrollTop || 0;
        showOrderViewModal(orderId);
        setTimeout(() => { const b = document.getElementById('vo-body'); if (b) b.scrollTop = sc0; }, 0);
      }
    }).catch(() => { o._viewFull = false; });
  }
  // Endereço completo montado das partes (igual à comanda).
  const _endTipo = String(o.type || o.tipo || '').toLowerCase();
  const _ehRetirada = /retirada/.test(_endTipo), _ehBalcao = /balc/.test(_endTipo);
  const _endRua = [o.deliveryStreet, o.deliveryNumber ? 'nº ' + o.deliveryNumber : '', o.deliveryComplement].filter(Boolean).join(', ');
  const _endBairro = o.deliveryNeighborhood || o.deliveryZone || '';
  const _endLinha = _endRua ? [_endRua, _endBairro, o.deliveryCity || 'Manaus'].filter(Boolean).join(' — ') : (o.deliveryAddress || (_endBairro ? _endBairro + ' — Manaus' : ''));
  const _endRef = o.deliveryReference || o.reference || '';
  const _endCep = o.deliveryZip || o.deliveryCep || o.cep || '';

  const statusColors = {
    'Aguardando':'#F1F5F9','Em preparo':'#FEF3C7','Pronto':'#DBEAFE',
    'Saiu p/ entrega':'#EDE9FE','Entregue':'#D1FAE5','Cancelado':'#FEE2E2'
  };
  const bgColor = statusColors[o.status]||'#F9FAFB';

  // Tab ativa: 'detalhes' (default) ou 'logs'
  const aba = S._viewOrderTab || 'detalhes';

  // CSS fullscreen — sobrescreve .mo/.mo-box default (popup pequeno)
  S._modal=`<div class="mo" id="mo" onclick="if(event.target===this){S._modal='';S._viewOrderTab='';S._orderLogs=null;S._fotoEnt=null;render();}" style="background:rgba(0,0,0,.7);">
  <div class="mo-box" style="max-width:1100px;width:96%;height:94vh;max-height:94vh;display:flex;flex-direction:column;overflow:hidden;padding:0;" onclick="event.stopPropagation()">

  <!-- HEADER FIXO -->
  <div style="padding:16px 22px 0;background:linear-gradient(135deg,#FAE8E6,#fff);border-bottom:1px solid var(--border);">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;">
      <div>
        <div style="font-family:'Playfair Display',serif;font-size:22px;color:var(--rose);">Pedido ${fmtOrderNum(o)}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px;">${$d(o.createdAt)} · ${o.unit||'—'} · ${o.client?.name||o.clientName||'—'} → ${o.recipient||'—'}</div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="tag ${sc(o.status)}" style="font-size:12px;">${o.status}</span>
        <button onclick="S._modal='';S._viewOrderTab='';S._orderLogs=null;S._fotoEnt=null;render();" style="background:#fff;border:1px solid #D1D5DB;font-size:18px;cursor:pointer;color:#374151;width:32px;height:32px;border-radius:50%;">×</button>
      </div>
    </div>
    <!-- Tabs -->
    <div style="display:flex;gap:4px;">
      <button onclick="window._switchOrderTab('detalhes','${o._id}')" style="background:${aba==='detalhes'?'#9F1239':'transparent'};color:${aba==='detalhes'?'#fff':'#9F1239'};border:none;padding:10px 18px;font-size:13px;font-weight:700;cursor:pointer;border-radius:8px 8px 0 0;">📋 Detalhes do Pedido</button>
      <button onclick="window._switchOrderTab('logs','${o._id}')" style="background:${aba==='logs'?'#1E40AF':'transparent'};color:${aba==='logs'?'#fff':'#1E40AF'};border:none;padding:10px 18px;font-size:13px;font-weight:700;cursor:pointer;border-radius:8px 8px 0 0;">📜 Histórico / Logs</button>
    </div>
  </div>

  <!-- CONTEUDO ROLAVEL -->
  <div id="vo-body" style="flex:1;overflow-y:auto;padding:22px;background:#FAFAFA;">

  ${aba === 'logs' ? renderOrderLogsTab(o) : `

  <!-- Header -->
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid var(--border);">
    <div>
      <div style="font-family:'Playfair Display',serif;font-size:18px;color:var(--rose)">Pedido ${fmtOrderNum(o)}</div>
      <div style="font-size:11px;color:var(--muted);margin-top:2px">${$d(o.createdAt)} — ${o.unit||'—'}</div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;">
      <span class="tag ${sc(o.status)}">${o.status}</span>
      <button onclick="S._modal='';render();" style="background:none;border:none;font-size:22px;cursor:pointer;color:var(--muted)">×</button>
    </div>
  </div>

  <!-- Cliente e Destinatario -->
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px;">
    <div style="background:var(--cream);border-radius:10px;padding:12px;">
      <div style="font-size:9px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:5px;">👤 Cliente / Remetente</div>
      <div style="font-weight:600">${o.client?.name||o.clientName||'—'}</div>
      <div style="font-size:11px;color:var(--muted)">${o.clientPhone||o.client?.phone||'—'}</div>
      ${o.identifyClient===false?'<div style="font-size:10px;color:var(--rose);margin-top:3px;">🔒 Anônimo no cartão</div>':''}
    </div>
    <div style="background:var(--petal);border-radius:10px;padding:12px;">
      <div style="font-size:9px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:5px;">🎁 Destinatário</div>
      <div style="font-weight:600">${o.recipient||'—'}</div>
      ${o.recipientPhone?`<div style="font-size:11px;color:var(--muted)">📱 ${o.recipientPhone}</div>`:''}
      <div style="font-size:11px;color:var(--muted)">${o.scheduledDate?$d(o.scheduledDate)+' · '+esc(horarioEntrega(o)):'Sem data'}</div>
    </div>
  </div>

  <!-- Vendedora + pedido de correção (Marcia 17/dez) -->
  ${blocoVendedora(o)}

  <!-- Itens -->
  <div style="margin-bottom:14px;">
    <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🌸 Itens do Pedido</div>
    ${(o.items||[]).map(i=>{
      const p=S.products.find(pr=>pr.name===i.name||pr._id===i.product);
      return`<div style="display:flex;align-items:center;gap:10px;padding:10px;background:var(--cream);border-radius:8px;margin-bottom:6px;">
        ${p?.images?.[0]?`<img src="${p.images[0]}" style="width:50px;height:50px;border-radius:8px;object-fit:contain;background:#fff;flex-shrink:0;">`:`<div style="width:50px;height:50px;border-radius:8px;background:var(--rose-l);display:flex;align-items:center;justify-content:center;font-size:24px;flex-shrink:0;">🌸</div>`}
        <div style="flex:1">
          <div style="font-weight:700">${i.qty}x ${i.name}</div>
          ${_itLine(i)>0?`<div style="font-size:11px;color:var(--muted)">${$c(_itLine(i))}</div>`:''}
        </div>
      </div>`;
    }).join('')}
  </div>

  <!-- Endereco -->
  ${_ehRetirada ? `
  <div style="background:#FFF7ED;border-radius:10px;padding:12px;margin-bottom:14px;border:1px solid #FED7AA;">
    <div style="font-size:10px;font-weight:700;color:#C2410C;text-transform:uppercase;letter-spacing:1px;margin-bottom:5px;">🏪 Retirada na loja</div>
    <div style="font-weight:700;color:#7C2D12">${esc(labelUnidade(normalizeUnidade(o.pickupUnit || o.unit || '')) || o.pickupUnit || o.unit || '—')}</div>
  </div>` : (!_ehBalcao && !_endLinha) ? `
  <div style="background:#FEF2F2;border-radius:10px;padding:12px;margin-bottom:14px;border:1px solid #FECACA;font-size:12px;color:#991B1B;font-weight:700;">📍 Pedido sem endereço de entrega cadastrado — confira com o cliente.</div>` : ''}
  ${(_endLinha && !_ehRetirada)?`
  <div style="background:#EEF2FF;border-radius:10px;padding:12px;margin-bottom:14px;border:1px solid #C7D2FE;">
    <div style="font-size:10px;font-weight:700;color:#4338CA;text-transform:uppercase;letter-spacing:1px;margin-bottom:5px;">📍 Endereço de Entrega</div>
    <div style="font-weight:600;color:#1E1B4B">${esc(_endLinha)}</div>
    ${_endCep?`<div style="font-size:11px;color:#4338CA;margin-top:2px;">CEP ${esc(_endCep)}</div>`:''}
    ${(o.condName||o.block||o.apt)?`<div style="font-size:12px;color:#4338CA;margin-top:3px;">🏢 ${esc(o.condName||'Condomínio')}${o.block?' — Bloco '+esc(o.block):''} ${o.apt?'Ap '+esc(o.apt):''}</div>`:''}
    ${_endRef?`<div style="font-size:11px;color:#6366F1;margin-top:2px;">Ref: ${esc(_endRef)}</div>`:''}
    <a href="https://www.google.com/maps/dir/?api=1&origin=-3.0379889,-59.9516336&destination=${encodeURIComponent(_endLinha)}" target="_blank"
      style="display:inline-flex;align-items:center;gap:6px;margin-top:8px;background:#4F46E5;color:#fff;padding:8px 12px;border-radius:8px;text-decoration:none;font-size:12px;font-weight:600;">
      🗺️ Ver no Maps
    </a>
  </div>`:''}

  <!-- Mensagem cartao -->
  ${o.cardMessage?`
  <div style="background:var(--petal);border-left:3px solid var(--rose);border-radius:8px;padding:12px;margin-bottom:14px;">
    <div style="font-size:10px;font-weight:700;color:var(--rose);text-transform:uppercase;letter-spacing:1px;margin-bottom:5px;">💌 Mensagem do Cartão</div>
    <div style="font-size:14px;font-style:italic;color:var(--ink2);line-height:1.7">"${o.cardMessage}"</div>
  </div>`:''}
  ${_cartoesExtrasDoPedido(o).length?`
  <div style="background:#FEF3C7;border:2px solid #B45309;border-radius:8px;padding:12px;margin-bottom:14px;">
    <div style="font-size:12px;font-weight:900;color:#92400E;text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px;">⚠️ Esse pedido tem cartão extra</div>
    ${_cartoesExtrasDoPedido(o).map((c,i,arr)=>`<div style="font-size:13px;color:#78350F;line-height:1.6;${i?'margin-top:6px;border-top:1px dashed #F59E0B;padding-top:6px;':''}">
      <strong>💌 Cartão extra${arr.length>1?' '+(i+1):''}:</strong>
      ${c.para?'<span style="font-size:11px;">Para <strong>'+esc(c.para)+'</strong></span> ':''}
      ${c.mensagem?'<div style="font-style:italic;">"'+esc(c.mensagem)+'"</div>':'<div style="font-style:italic;color:#B45309;">(sem mensagem)</div>'}
      ${c.de?'<span style="font-size:11px;">De <strong>'+esc(c.de)+'</strong></span>':''}
    </div>`).join('')}
  </div>`:''}

  <!-- Financeiro -->
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px;">
    <div style="background:var(--cream);border-radius:8px;padding:10px;text-align:center;">
      <div style="font-size:9px;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">Subtotal</div>
      <div style="font-weight:700;font-size:15px">${$c(o.subtotal||o.total)}</div>
    </div>
    ${o.discount?`<div style="background:#DCFCE7;border-radius:8px;padding:10px;text-align:center;">
      <div style="font-size:9px;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">🟢 Desconto</div>
      <div style="font-weight:700;font-size:15px;color:#15803D">-${$c(o.discount)}</div>
    </div>`:''}
    ${o.surcharge?`<div style="background:#FEF3C7;border-radius:8px;padding:10px;text-align:center;">
      <div style="font-size:9px;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">🔴 Acréscimo</div>
      <div style="font-weight:700;font-size:15px;color:#B45309">+${$c(o.surcharge)}</div>
    </div>`:''}
    <div style="background:var(--rose-l);border-radius:8px;padding:10px;text-align:center;">
      <div style="font-size:9px;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">Total</div>
      <div style="font-weight:800;font-size:18px;color:var(--rose)">${$c(o.total)}</div>
    </div>
  </div>

  <!-- Pagamento e Entregador -->
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px;">
    <div style="background:var(--cream);border-radius:8px;padding:10px;">
      <div style="font-size:9px;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">💳 Pagamento</div>
      <div style="font-weight:600;font-size:13px">${o.payment||'—'}</div>
      ${o.payment==='Pagar na Entrega'?`<div style="font-size:11px;color:var(--gold)">${o.paymentOnDelivery||''}</div>`:''}
    </div>
    ${o.driverName?`<div style="background:var(--cream);border-radius:8px;padding:10px;">
      <div style="font-size:9px;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">🚚 Entregador</div>
      <div style="font-weight:600;font-size:13px">${o.driverName}</div>
    </div>`:''}
  </div>

  ${o.notes?`<div style="background:var(--cream);border-radius:8px;padding:10px;margin-bottom:14px;">
    <div style="font-size:9px;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">📝 Observações</div>
    <div style="font-size:12px">${o.notes}</div>
  </div>`:''}

  ${o.reentregaCount > 0 ? `
  <div style="background:#FEF3C7;border-left:4px solid #F59E0B;border-radius:8px;padding:12px;margin-top:12px;margin-bottom:14px;">
    <div style="font-weight:700;font-size:13px;color:#92400E;margin-bottom:6px;">
      🔄 Reentrega (${o.reentregaCount}x)
    </div>
    <div style="font-size:12px;color:#78350F;margin-bottom:4px;">
      <strong>Último motivo:</strong> ${esc(o.reentregaMotivo || '—')}
    </div>
    ${o.reentregas && o.reentregas.length > 0 ? `
      <details style="margin-top:6px;">
        <summary style="cursor:pointer;font-size:11px;color:#92400E;">Ver histórico (${o.reentregas.length})</summary>
        <div style="margin-top:6px;padding:6px 10px;background:#FEF9E7;border-radius:6px;font-size:11px;">
          ${o.reentregas.map(r => `<div style="margin-bottom:3px;">📅 ${new Date(r.date).toLocaleString('pt-BR')} — ${esc(r.motivo)} <em style="color:var(--muted);">(${r.user})</em></div>`).join('')}
        </div>
      </details>
    ` : ''}
  </div>` : ''}

  `}

  </div>
  <!-- FOOTER FIXO -->
  <div class="mo-foot" style="padding:14px 22px;border-top:1px solid var(--border);background:#fff;flex-shrink:0;flex-wrap:wrap;">
    <button class="btn btn-primary" onclick="window._tryEditOrder('${o._id}')">✏️ Editar Pedido</button>
    <button class="btn btn-ghost" onclick="printComanda('${o._id}')">🖨️ Comanda</button>
    <button class="btn btn-ghost" style="color:#047857;border-color:#10B981;background:#ECFDF5;" onclick="window.copiarResumoPedido('${o._id}')" title="Copia a confirmação do pedido pronta pra mandar no WhatsApp do cliente">📋 Resumo p/ cliente</button>
    ${(() => {
      // Link de pagamento (Mercado Pago) — só se NÃO estiver pago. Regenera
      // sempre com o valor ATUAL do pedido (útil quando o valor foi editado).
      const _PAGOS = new Set(['Aprovado','Pago','Pago na Entrega','Recebido','aprovado','pago','recebido']);
      if (_PAGOS.has(String(o.paymentStatus||''))) return '';
      return `<button class="btn btn-ghost" style="color:#0369A1;border-color:#0EA5E9;background:#F0F9FF;" onclick="window.gerarLinkPagamentoPedido('${o._id}')">🔗 Link de Pagamento</button>`;
    })()}
    ${(() => {
      // Botao "Cancelar Expedicao" — admin/gerente, pedido nao-finalizado.
      // Cobre tres cenarios:
      //  1) driver designado (driverId/Name/BackendId/assignedDriverName)
      //  2) status 'Saiu p/ entrega' (ja em rota)
      //  3) status 'Pronto' (expedicao em fase de atribuir entregador)
      // Bloqueado em: Entregue ou Cancelado.
      const r = String(S.user?.role||'').toLowerCase();
      const c = String(S.user?.cargo||'').toLowerCase();
      const podeVer = r === 'administrador' || r === 'gerente' || c === 'admin' || c === 'gerente';
      if (!podeVer) return '';
      if (o.status === 'Entregue' || o.status === 'Cancelado') return '';
      const temAlgumaCoisaDeExpedicao = !!(o.driverId || o.driverName || o.driverBackendId || o.assignedDriverName || o.expedidorId);
      const ehStatusExpedivel = ['Pronto','Saiu p/ entrega'].includes(o.status);
      if (!temAlgumaCoisaDeExpedicao && !ehStatusExpedivel) return '';
      return `<button class="btn btn-ghost" style="color:#92400E;border-color:#F59E0B;background:#FEF3C7;" onclick="window.confirmCancelExpedicao('${o._id}')">🚫 Cancelar Expedição</button>`;
    })()}
    ${(S.user?.role==='Administrador' || S.user?.cargo==='admin') ? `<button class="btn btn-ghost" style="color:var(--red);border-color:var(--red);" onclick="window._tryDeleteOrder('${o._id}','${(o.orderNumber||'').replace(/'/g,'')}')">🗑️ Excluir</button>` : ''}
    <button class="btn btn-ghost" id="btn-mo-close-view">Fechar</button>
  </div>
  </div></div>`;

  render();
  setTimeout(()=>{
    document.getElementById('btn-mo-close-view')?.addEventListener('click',()=>{S._modal='';S._viewOrderTab='';S._orderLogs=null;S._fotoEnt=null;render();});
    // Tabs Detalhes / Logs
    document.querySelectorAll('[data-vo-tab]').forEach(b => {
      b.onclick = () => { S._viewOrderTab = b.dataset.voTab; render(); };
    });
  },0);
}

// ── CARTAO EXTRA (Marcia nov/2026) ────────────────────────────
// Pedido pode ter mais cartoes alem do principal: o.cartoesExtras =
// [{ mensagem, para, de }]. Ignora blocos totalmente vazios.
function _cartoesExtrasDoPedido(o){
  return (Array.isArray(o?.cartoesExtras) ? o.cartoesExtras : [])
    .map(c => ({ mensagem: String(c?.mensagem||'').trim(), para: String(c?.para||'').trim(), de: String(c?.de||'').trim() }))
    .filter(c => c.mensagem || c.para || c.de);
}
function _eoCartaoExtraHtml(c, i){
  return `<div class="eo-cx-item" style="border:2px dashed #F59E0B;background:#FFFBEB;border-radius:10px;padding:10px 12px;margin-bottom:8px;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
      <span style="font-size:12px;font-weight:800;color:#B45309;">➕ Cartão extra</span>
      <button type="button" class="btn btn-ghost btn-sm" data-eo-cx-del style="color:#DC2626;font-size:11px;font-weight:700;">✕ Remover</button>
    </div>
    <textarea class="fi" rows="2" data-eo-cx="mensagem" placeholder="Mensagem do cartão extra...">${esc(c?.mensagem||'')}</textarea>
    <div class="fr2" style="margin-top:6px;">
      <div class="fg" style="margin-bottom:0;"><label class="fl">De <span style="font-size:9px;color:var(--muted);">(opcional)</span></label><input class="fi" data-eo-cx="de" placeholder="Ex: João" value="${esc(c?.de||'')}"/></div>
      <div class="fg" style="margin-bottom:0;"><label class="fl">Para <span style="font-size:9px;color:var(--muted);">(opcional)</span></label><input class="fi" data-eo-cx="para" placeholder="Ex: Maria" value="${esc(c?.para||'')}"/></div>
    </div>
  </div>`;
}
function _lerCartoesExtrasModal(){
  return [...document.querySelectorAll('#eo-cx-list .eo-cx-item')].map(el => ({
    mensagem: el.querySelector('[data-eo-cx="mensagem"]')?.value?.trim() || '',
    para:     el.querySelector('[data-eo-cx="para"]')?.value?.trim() || '',
    de:       el.querySelector('[data-eo-cx="de"]')?.value?.trim() || '',
  })).filter(c => c.mensagem || c.para || c.de);
}

// ── CONFIRMAÇÃO DOS DADOS ALTERADOS (Marcia 09/dez) ───────────
// Lista "campo: antes → depois" e só salva se a pessoa confirmar.
const _EO_CAMPOS = [
  ['status', 'Status'], ['type', 'Tipo'], ['pickupUnit', 'Loja de retirada'],
  ['scheduledDate', 'Data'], ['scheduledPeriod', 'Turno'], ['scheduledTime', 'Horário (das)'], ['scheduledTimeEnd', 'Horário (até)'],
  ['recipient', 'Destinatário'], ['recipientPhone', 'Telefone do destinatário'], ['identifyClient', 'Identificar remetente'],
  ['deliveryStreet', 'Rua'], ['deliveryNumber', 'Número'], ['deliveryComplement', 'Complemento'], ['deliveryNeighborhood', 'Bairro'],
  ['deliveryCity', 'Cidade'], ['deliveryReference', 'Referência'], ['deliveryZone', 'Zona de entrega'],
  ['isCondominium', 'Condomínio'], ['condName', 'Nome do condomínio'], ['block', 'Bloco'], ['apt', 'Apartamento'],
  ['payment', 'Forma de pagamento'], ['paymentStatus', 'Status do pagamento'], ['paymentOnDelivery', 'Pagar na entrega'],
  ['trocoPara', 'Troco para', 'R$'], ['discount', 'Desconto', 'R$'], ['surcharge', 'Acréscimo', 'R$'], ['deliveryFee', 'Taxa de entrega', 'R$'],
  ['total', 'Total', 'R$'], ['source', 'Canal de venda'], ['saleUnit', 'Unidade da venda'],
  ['cardMessage', 'Mensagem do cartão'], ['cardDe', 'Cartão — de'], ['cardPara', 'Cartão — para'], ['notes', 'Observações'],
  ['driverName', 'Entregador'], ['vendedorNome', 'Vendedor(a)'], ['montadorNome', 'Florista da montagem'],
];
function _eoValor(v, tipo, campo) {
  if (tipo === 'R$') return $c(Number(v) || 0);
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (campo === 'scheduledDate' && v) { const d = String(v).slice(0, 10); return new Date(d + 'T12:00').toLocaleDateString('pt-BR'); }
  const t = String(v ?? '').trim();
  return t || '(vazio)';
}
function _eoMudancas(o, p) {
  const out = [];
  for (const [k, label, tipo] of _EO_CAMPOS) {
    if (!(k in p) || p[k] === undefined) continue;
    let antes = o[k], depois = p[k];
    if (k === 'total') antes = totalSalvo(o);
    if (k === 'vendedorNome') antes = o.vendedorNome || o.createdByName || o.criadoPorNome || '';
    if (k === 'deliveryReference') antes = o.deliveryReference || o.reference || '';
    if (k === 'scheduledDate') { antes = String(antes || '').slice(0, 10); depois = String(depois || '').slice(0, 10); }
    if (k === 'identifyClient') antes = antes !== false;
    if (k === 'isCondominium') antes = !!antes;
    // Preenchidos sozinhos pelo formulário quando estavam vazios: não é alteração da pessoa.
    if ((k === 'deliveryCity' || k === 'deliveryZone') && !String(antes || '').trim()) continue;
    if (tipo === 'R$') { if (Math.abs((Number(antes) || 0) - (Number(depois) || 0)) < 0.005) continue; }
    else if (_eoValor(antes, tipo, k) === _eoValor(depois, tipo, k)) continue;
    out.push({ label, antes: _eoValor(antes, tipo, k), depois: _eoValor(depois, tipo, k) });
  }
  if (p.pickupParcialPendente !== undefined && Math.abs((Number(o.pickupParcialPendente) || 0) - p.pickupParcialPendente) > 0.005) {
    out.push({ label: '💰 Falta o cliente pagar', antes: $c(Number(o.pickupParcialPendente) || 0), depois: $c(p.pickupParcialPendente) });
  }
  (p.items || []).forEach((it, i) => {
    const old = (o.items || [])[i];
    if (old && Number(old.qty || 1) !== Number(it.qty || 1)) {
      out.push({ label: 'Qtd. ' + (it.name || it.nome || it.productName || 'item ' + (i + 1)), antes: String(old.qty || 1), depois: String(it.qty || 1) });
    }
  });
  return out;
}
function _confirmarAlteracoesPedido(o, payload) {
  const mud = _eoMudancas(o, payload);
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:10050;display:flex;align-items:center;justify-content:center;padding:14px;';
    const linhas = mud.length
      ? mud.map(m => `<div style="padding:8px 0;border-bottom:1px solid #F1F5F9;font-size:13px;">
          <div style="font-weight:700;color:#334155;">${esc(m.label)}</div>
          <div><s style="color:#94A3B8;">${esc(m.antes)}</s> → <b style="color:#065F46;">${esc(m.depois)}</b></div></div>`).join('')
      : '<div style="font-size:13px;color:#64748B;padding:8px 0;">Nenhum dado principal foi alterado. Salvar mesmo assim?</div>';
    wrap.innerHTML = `<div style="background:#fff;border-radius:12px;max-width:440px;width:100%;max-height:85vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,.3);">
      <div style="padding:14px 18px;border-bottom:1px solid #E2E8F0;font-weight:800;font-size:16px;">✏️ Dados alterados — pedido ${esc(fmtOrderNum(o))}</div>
      <div style="padding:6px 18px;overflow-y:auto;">${linhas}</div>
      <div style="padding:12px 18px;border-top:1px solid #E2E8F0;display:flex;gap:10px;justify-content:flex-end;">
        <button type="button" data-eoc="nao" class="btn btn-ghost" style="padding:10px 16px;">Voltar e revisar</button>
        <button type="button" data-eoc="sim" class="btn btn-primary" style="padding:10px 16px;font-weight:800;">✅ Confirmar</button>
      </div></div>`;
    const fim = (ok) => { wrap.remove(); resolve(ok); };
    wrap.addEventListener('click', e => {
      const b = e.target.closest('[data-eoc]');
      if (b) fim(b.dataset.eoc === 'sim');
      else if (e.target === wrap) fim(false);
    });
    document.body.appendChild(wrap);
    wrap.querySelector('[data-eoc="sim"]')?.focus();
  });
}

// ── EDITAR PEDIDO (modal completo) ────────────────────────────
// ── 📸 Fotos da polaroid na edição do pedido (Marcia 25/nov) ──────────
// Tirar, trocar ou adicionar fotos. Vão junto quando salvar o pedido.
const _RE_FOTO_ITEM = /polar(oid|óide)|trilho/i;
function _eoTemFotos(it) {
  return fotosDoProduto(String(it?.product?._id || it?.product || '')) > 0 || _RE_FOTO_ITEM.test(String(it?.name || it?.nome || '')) || (Array.isArray(it?.userPhotos) && it.userPhotos.some(Boolean)) || !!it?._fotosOmitidas;
}
function _eoFotosHTML(o, i) {
  const it = (o.items || [])[i] || {};
  const fotos = (Array.isArray(it.userPhotos) ? it.userPhotos : []).filter(Boolean);
  const omit = !!it._fotosOmitidas && !fotos.length;
  const btn = 'border:none;border-radius:6px;font-size:10px;font-weight:800;cursor:pointer;padding:2px 6px;';
  return `<div style="background:#FFFBEB;border:1px solid #FCD34D;border-radius:8px;padding:8px;">
    <div style="font-size:11px;font-weight:800;color:#92400E;margin-bottom:6px;">📸 Fotos do cliente (${fotos.length})${omit ? ' — carregando…' : ''}</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:flex-start;">
      ${fotos.map((p, j) => `<div style="width:74px;text-align:center;">
        <img src="${p}" style="width:74px;height:74px;object-fit:cover;border-radius:6px;border:1px solid #FCD34D;display:block;background:#fff;"/>
        <div style="display:flex;gap:3px;justify-content:center;margin-top:3px;">
          <button type="button" style="${btn}background:#DBEAFE;color:#1E40AF;" onclick="eoFotoTrocar(${i},${j})" title="Trocar esta foto">🔄</button>
          <button type="button" style="${btn}background:#FEE2E2;color:#B91C1C;" onclick="eoFotoTirar(${i},${j})" title="Tirar esta foto">✕</button>
        </div></div>`).join('')}
      <button type="button" onclick="eoFotoAdd(${i})" style="width:74px;height:74px;border:2px dashed #F59E0B;border-radius:6px;background:#fff;color:#B45309;font-weight:800;font-size:11px;cursor:pointer;">➕<br>Adicionar</button>
    </div>
    <div style="font-size:10px;color:#92400E;margin-top:4px;">As mudanças valem quando você tocar em Salvar.</div>
  </div>`;
}
let _eoOrderRef = null;
function _eoRedesenharFotos(i) {
  const el = document.getElementById('eo-fotos-' + i);
  if (el && _eoOrderRef) el.innerHTML = _eoFotosHTML(_eoOrderRef, i);
}
function _eoLerFoto(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = reject;
    fr.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
function _eoEscolherFotos(multiplas) {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; if (multiplas) inp.multiple = true;
    inp.onchange = async () => {
      const files = [...(inp.files || [])];
      try { resolve(await Promise.all(files.map(_eoLerFoto))); } catch { toast('❌ Não deu pra ler a foto', true); resolve([]); }
    };
    inp.click();
  });
}
window.eoFotoTirar = (i, j) => {
  const it = _eoOrderRef?.items?.[i]; if (!it) return;
  const fotos = (it.userPhotos || []).filter(Boolean);
  if (fotos.length <= 1) return toast('⚠️ O item precisa ter pelo menos 1 foto. Use 🔄 para trocar.', true);
  if (!confirm('Tirar esta foto do pedido?')) return;
  fotos.splice(j, 1); it.userPhotos = fotos; _eoRedesenharFotos(i);
};
window.eoFotoTrocar = async (i, j) => {
  const it = _eoOrderRef?.items?.[i]; if (!it) return;
  const [nova] = await _eoEscolherFotos(false); if (!nova) return;
  const fotos = (it.userPhotos || []).filter(Boolean); fotos[j] = nova; it.userPhotos = fotos; _eoRedesenharFotos(i);
  toast('🔄 Foto trocada — toque em Salvar');
};
window.eoFotoAdd = async (i) => {
  const it = _eoOrderRef?.items?.[i]; if (!it) return;
  const novas = await _eoEscolherFotos(true); if (!novas.length) return;
  it.userPhotos = [...(it.userPhotos || []).filter(Boolean), ...novas]; delete it._fotosOmitidas; _eoRedesenharFotos(i);
  toast(`➕ ${novas.length} foto(s) adicionada(s) — toque em Salvar`);
};

export async function showEditOrderModal(orderId){
  let o = S.orders.find(x=>x._id===orderId);
  if(!o) return toast('❌ Pedido não encontrado');
  await Promise.race([carregarFotosCombo(), new Promise(r => setTimeout(r, 3000))]); // combo com fotos também mostra o quadro de anexar

  // Marcia (11/jun/2026): se o pedido foi carregado em modo LIGHT
  // (faltam campos como endereco completo, observacoes, etc), busca
  // a versao COMPLETA antes de abrir o modal de edicao. Evita perder
  // dados ao salvar com campos vazios.
  if (o._light) {
    try {
      const { GET } = await import('../services/api.js');
      const full = await GET('/orders/' + orderId);
      if (full && full._id) {
        delete full._light;
        S.orders = S.orders.map(x => x._id === orderId ? { ...x, ...full, _light: false } : x);
        o = S.orders.find(x => x._id === orderId);
      }
    } catch(e) { console.warn('[editOrder] fetch full falhou:', e?.message); }
  }

  _eoOrderRef = o;
  if ((o.items || []).some(it => it && it._fotosOmitidas && !(it.userPhotos || []).some(Boolean))) {
    import('../services/api.js').then(({ GET }) => GET('/orders/' + orderId + '?fotos=1')).then(full => {
      (full?.items || []).forEach((fi, k) => {
        const it = o.items?.[k];
        if (it && Array.isArray(fi?.userPhotos) && fi.userPhotos.some(Boolean)) { it.userPhotos = fi.userPhotos; delete it._fotosOmitidas; _eoRedesenharFotos(k); }
      });
    }).catch(() => {});
  }
  const statuses = ['Aguardando','Em preparo','Pronto','Saiu p/ entrega','Entregue','Reentrega','Cancelado'];
  const periods  = ['Manhã','Tarde','Noite','Urgente','Horário específico','Express'];
  // 'Múltiplo' = pedido pago em 2+ formas (mesma ideia do PDV). Ao escolher,
  // abre o editor de divisão logo abaixo. Marcia (set/2026).
  const payments = ['Pix','Link','Cartão','Dinheiro','Pagar na Entrega','Bemol','Giuliana','iFood','PayPal','Múltiplo'];
  // Formas válidas dentro de um pagamento múltiplo (sem o próprio 'Múltiplo')
  const SPLIT_METHODS = ['Pix','Link','Cartão','Dinheiro','Bemol','Giuliana','iFood','PayPal'];
  // Pedido já é múltiplo? (pelo array salvo ou pelo texto "Múltiplo: ...")
  const _ehMultiplo = (Array.isArray(o.paymentSplits) && o.paymentSplits.length >= 2)
    || /^m[úu]ltiplo/i.test(String(o.payment || '').trim());
  // Estado local das linhas de divisão (editado sem re-render do modal)
  const splitsState = (Array.isArray(o.paymentSplits) && o.paymentSplits.length)
    ? o.paymentSplits.map(sp => ({ method: String(sp.method || ''), amount: String(sp.amount ?? '') }))
    : [
        { method: 'Pix',      amount: (Number(o.total || 0) / 2).toFixed(2) },
        { method: 'Dinheiro', amount: (Number(o.total || 0) / 2).toFixed(2) },
      ];

  // Monta linhas de itens editaveis
  const itemRows = (o.items||[]).map((it,i)=>`
  <div style="display:flex;align-items:center;gap:8px;padding:8px;background:var(--cream);border-radius:8px;margin-bottom:6px;">
    <div class="av" style="width:36px;height:36px;font-size:14px;background:var(--rose-l);color:var(--rose);flex-shrink:0;">${it.qty}</div>
    <div style="flex:1;font-size:13px;font-weight:600">${it.name}</div>
    <div style="font-size:11px;color:var(--muted);white-space:nowrap">R$</div>
    <input type="number" class="fi eo-price" data-idx="${i}" value="${_itUnit(it).toFixed(2)}" min="0" step="0.01"
      style="width:78px;padding:5px 8px;font-size:12px;" title="Valor unitário (R$)"/>
    <input type="number" class="fi eo-qty" data-idx="${i}" value="${it.qty}" min="1"
      style="width:54px;padding:5px 8px;font-size:12px;" title="Qtd"/>
    <button class="btn btn-red btn-xs eo-remove-item" data-idx="${i}" title="Remover">✕</button>
  </div>
  ${_eoTemFotos(it) ? `<div id="eo-fotos-${i}" style="margin:-2px 0 8px 44px;">${_eoFotosHTML(o, i)}</div>` : ''}`).join('');

  S._modal=`<div class="mo" id="mo" onclick="if(event.target===this){S._modal='';render();}">
  <div class="mo-box" style="max-width:620px;max-height:94vh;overflow-y:auto;" onclick="event.stopPropagation()">

  <!-- Titulo -->
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid var(--border);">
    <div>
      <div style="font-family:'Playfair Display',serif;font-size:18px;">✏️ Editar Pedido — ${fmtOrderNum(o)}</div>
      <div style="font-size:11px;color:var(--muted);margin-top:2px">${o.client?.name||o.clientName||'—'}</div>
    </div>
    <button onclick="S._modal='';render();" style="background:none;border:none;font-size:22px;cursor:pointer;color:var(--muted)">×</button>
  </div>

  <!-- ── CLIENTE DO PEDIDO (Marcia 02/jun/2026) ──
       Permite trocar/atualizar o cliente vinculado ao pedido. Util quando:
       - pedido foi lançado sem cliente e depois ela cadastrou
       - cliente foi atualizado (CPF, endereço) e o pedido nao tem os
         dados atualizados → impede emissão de NF-e -->
  ${(() => {
    // Marcia (09/jun/2026): liberado pra TODAS as colaboradoras. Antes
    // so admin/gerente — atendimento precisava chamar uma chefe pra
    // trocar cliente em pedido. Agora qualquer colab logada pode alterar.
    const podeEditarCli = !!S.user;
    if (!podeEditarCli) return '';
    const cliAtual = o.client && typeof o.client === 'object' ? o.client : null;
    const cliId = cliAtual?._id || cliAtual?.id || (typeof o.client === 'string' ? o.client : '');
    // Procura no cache (S.clients) o cliente vinculado pra mostrar dados atuais
    const cliCache = cliId ? (S.clients||[]).find(c => String(c._id) === String(cliId)) : null;
    const cliNomeAtual = cliCache?.name || cliCache?.nome || o.clientName || '';
    const cliCpfAtual  = cliCache?.cpf || cliCache?.cnpj || o.cpfCnpj || o.clientCpf || '';
    const cliTelAtual  = cliCache?.phone || cliCache?.telefone || o.clientPhone || '';
    const cliEmlAtual  = cliCache?.email || o.clientEmail || '';
    return `
    <div style="background:linear-gradient(135deg,#EFF6FF,#fff);border:1.5px solid #BFDBFE;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
      <div style="font-size:11px;font-weight:800;color:#1E3A8A;margin-bottom:8px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        👤 Cliente do Pedido
        <span style="font-size:10px;font-weight:600;color:#3B82F6;background:#DBEAFE;padding:2px 8px;border-radius:8px;">admin/gerente</span>
        ${cliId ? `<span style="font-size:9px;font-family:Monaco,monospace;color:#1E40AF;background:#fff;padding:1px 6px;border-radius:4px;border:1px solid #BFDBFE;">id: ${String(cliId).slice(-6)}</span>` : `<span style="font-size:10px;color:#991B1B;background:#FEE2E2;padding:1px 7px;border-radius:6px;font-weight:700;">⚠️ Sem cliente vinculado</span>`}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px;margin-bottom:8px;">
        <div><span style="color:#64748B;">Nome:</span> <strong>${esc(cliNomeAtual||'—')}</strong></div>
        <div><span style="color:#64748B;">CPF/CNPJ:</span> <strong style="${cliCpfAtual?'':'color:#DC2626;'}">${esc(cliCpfAtual||'(não cadastrado)')}</strong></div>
        <div><span style="color:#64748B;">Telefone:</span> ${esc(cliTelAtual||'—')}</div>
        <div><span style="color:#64748B;">Email:</span> ${esc(cliEmlAtual||'—')}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button type="button" data-eo-cli-edit="${o._id}" style="background:#8B2252;color:#fff;border:none;padding:7px 12px;border-radius:6px;font-size:11px;font-weight:800;cursor:pointer;">✏️ Editar cliente</button>
        ${cliId ? `<button type="button" data-eo-cli-resync="${cliId}" data-eo-order-id="${o._id}" style="background:linear-gradient(135deg,#1E40AF,#3B82F6);color:#fff;border:none;padding:7px 12px;border-radius:6px;font-size:11px;font-weight:800;cursor:pointer;">🔄 Sincronizar dados do cadastro</button>` : ''}
        <button type="button" id="eo-cli-search-btn" data-eo-order-id="${o._id}" style="background:#fff;color:#1E40AF;border:1.5px solid #BFDBFE;padding:7px 12px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">
          ${cliId ? '🔁 Trocar cliente' : '🔗 Vincular a um cliente cadastrado'}
        </button>
      </div>
      <div id="eo-cli-search-wrap" style="display:none;margin-top:10px;padding:10px;background:#fff;border:1px solid #BFDBFE;border-radius:8px;">
        <input type="text" id="eo-cli-search" placeholder="🔍 Buscar por nome, telefone ou CPF..."
          style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;margin-bottom:6px;"/>
        <div id="eo-cli-results" style="max-height:240px;overflow-y:auto;"></div>
      </div>
      <div style="font-size:10px;color:#64748B;margin-top:6px;font-style:italic;">
        💡 Use "Sincronizar" se você completou o cadastro do cliente depois e precisa emitir nota fiscal.
      </div>
    </div>`;
  })()}

  <!-- STATUS + DATA -->
  <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin-bottom:8px;">📋 Status e Data</div>
  <div class="fr2" style="margin-bottom:14px;">
    <div class="fg"><label class="fl">Status</label>
      <select class="fi" id="eo-status">
        ${statuses.map(s=>`<option value="${s}" ${o.status===s?'selected':''}>${s==='Reentrega'?'🔄 Reentrega':s}</option>`).join('')}
      </select>
    </div>
    <div class="fg"><label class="fl">Tipo de Pedido <span style="color:var(--rose);font-size:10px;">(troca Delivery ↔ Retirada)</span></label>
      <select class="fi" id="eo-type">
        ${['Delivery','Retirada','Balcão'].map(t=>`<option value="${t}" ${(o.type||'Delivery')===t?'selected':''}>${t==='Delivery'?'🚚':t==='Retirada'?'📦':'🏪'} ${t}</option>`).join('')}
      </select>
    </div>
    <div class="fg" id="eo-pickup-wrap" style="${(o.type||'Delivery')==='Retirada'?'':'display:none;'}">
      <label class="fl">Loja de Retirada</label>
      <select class="fi" id="eo-pickup-unit">
        ${(() => {
          // Marcia (06/jun/2026): Allegro removida — so aparece se pedido
          // ja estiver com ela selecionada (historico)
          const lista = [
            {v:'',label:'— selecione —'},
            {v:'novo_aleixo',label:'🌸 Loja Novo Aleixo'},
            {v:'cdle',       label:'🏭 CDLE'},
          ];
          if (o.pickupUnit === 'allegro') lista.push({v:'allegro', label:'🌸 Loja Allegro Mall (histórico)'});
          return lista.map(p=>`<option value="${p.v}" ${(o.pickupUnit||'')===p.v?'selected':''}>${p.label}</option>`).join('');
        })()}
      </select>
    </div>
    <div class="fg"><label class="fl">Período de Entrega</label>
      <select class="fi" id="eo-period">
        ${periods.map(p=>`<option ${o.scheduledPeriod===p?'selected':''}>${p}</option>`).join('')}
      </select>
    </div>
    <div class="fg"><label class="fl">Data de Entrega</label>
      <input class="fi" type="date" id="eo-date" value="${o.scheduledDate?o.scheduledDate.split('T')[0]:''}"/>
    </div>
    <!-- Marcia (set/2026): o intervalo Das/Até fica SEMPRE editável.
         Antes os dois campos só apareciam quando o pedido já estava salvo
         como 'Horário específico' — e como o bloco era montado na abertura
         do modal, trocar o período no select não revelava o campo "Até".
         Resultado prático: só dava pra editar UM horário. -->
    <div class="fg" style="grid-column:span 2;">
      <label class="fl">
        Horário de entrega (intervalo)
        <span style="font-size:10px;color:var(--muted);">(ex: das 10:00 às 11:00 — deixe "Até" vazio pra horário único)</span>
      </label>
      <div class="fr2">
        <div>
          <label class="fl" style="font-size:10px;">Das</label>
          <input class="fi" type="time" id="eo-time-from" value="${o.scheduledTime||''}" placeholder="--:--"/>
        </div>
        <div>
          <label class="fl" style="font-size:10px;">Até</label>
          <input class="fi" type="time" id="eo-time-to" value="${o.scheduledTimeEnd||''}" placeholder="--:--"/>
        </div>
      </div>
      <div id="eo-time-warn" style="display:none;margin-top:5px;background:#FEF3C7;border:1px solid #FCD34D;border-radius:6px;padding:5px 8px;font-size:10.5px;color:#78350F;font-weight:600;"></div>
    </div>
    <div class="fg" style="grid-column:span 2;">
      <label class="fl">🛒 Unidade de Venda <span style="color:var(--muted);font-size:10px;">(loja que VENDEU o pedido — afeta relatórios)</span></label>
      <select class="fi" id="eo-sale-unit">
        ${(() => {
          const cur = String(o.saleUnit || '').trim();
          // Marcia (06/jun/2026): Allegro removida das opcoes ativas;
          // so aparece se o pedido ja estava com ela (historico)
          const opts = [
            { v: '',                   l: '— manter (' + (cur || 'não definido') + ')' },
            { v: 'CDLE',               l: '🏭 CDLE' },
            { v: 'Loja Novo Aleixo',   l: '🌸 Loja Novo Aleixo' },
            { v: 'E-commerce',         l: '🌐 E-commerce / Site' },
          ];
          if (cur === 'Loja Allegro Mall') opts.splice(3, 0, { v: 'Loja Allegro Mall', l: '🌸 Loja Allegro Mall (histórico)' });
          return opts.map(op => `<option value="${op.v}" ${cur === op.v ? 'selected' : ''}>${op.l}</option>`).join('');
        })()}
      </select>
    </div>
    ${(() => {
      // Canal de venda (origem) — editavel SO pelo admin. Afeta relatorios
      // e o icone de canal. Marcia (20/jun/2026).
      const isAdmin = S.user?.role === 'Administrador' || S.user?.cargo === 'admin';
      if (!isAdmin) return '';
      const cur = String(o.source || o.salesChannel || '').trim();
      const curNorm = cur === 'WhatsApp/Online' ? 'WhatsApp' : cur === 'E-commerce' ? 'Site' : cur;
      const canais = ['WhatsApp', 'Balcão', 'Giuliana', 'iFood', 'Site'];
      const opts = [`<option value="">— manter (${esc(cur || 'não definido')})</option>`]
        .concat(canais.map(c => `<option value="${c}" ${curNorm === c ? 'selected' : ''}>${c}</option>`));
      return `<div class="fg" style="grid-column:span 2;">
        <label class="fl">📣 Canal de Venda <span style="color:var(--muted);font-size:10px;">(origem — afeta relatórios)</span></label>
        <select class="fi" id="eo-channel">${opts.join('')}</select>
      </div>`;
    })()}
  </div>

  <!-- DESTINATARIO + REMETENTE -->
  <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin-bottom:8px;">👤 Destinatário e Remetente</div>
  <div class="fr2" style="margin-bottom:14px;">
    <div class="fg"><label class="fl">Destinatário (Para quem vai)</label>
      <input class="fi" id="eo-recipient" value="${o.recipient||''}" placeholder="Nome de quem vai receber"/>
    </div>
    <!-- Marcia (10/jun/2026): adicionado telefone do destinatario aqui -->
    <div class="fg"><label class="fl">📱 Telefone do destinatário</label>
      <input class="fi" id="eo-recipient-phone" type="tel" value="${(o.recipientPhone||'').replace(/"/g,'&quot;')}" placeholder="(92) 9xxxx-xxxx"/>
    </div>
    <div class="fg" style="grid-column:span 2"><label class="fl">Identificar remetente no cartão?</label>
      <select class="fi" id="eo-identify">
        <option value="true"  ${o.identifyClient!==false?'selected':''}>✅ Sim — mostrar no cartão</option>
        <option value="false" ${o.identifyClient===false?'selected':''}>🚫 Não — anônimo</option>
      </select>
    </div>
  </div>

  <!-- ENDERECO -->
  <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin-bottom:8px;">📍 Endereço de Entrega</div>
  <div class="fr2" style="margin-bottom:14px;">
    <div class="fg" style="grid-column:span 2"><label class="fl">Rua / Avenida</label>
      <input class="fi" id="eo-street" value="${(o.deliveryStreet||'').replace(/"/g,'&quot;')}" placeholder="Av. Constantino Nery"/>
    </div>
    <div class="fg"><label class="fl">Número</label>
      <input class="fi" id="eo-number" value="${(o.deliveryNumber||'').replace(/"/g,'&quot;')}" placeholder="123"/>
    </div>
    <div class="fg"><label class="fl">Complemento</label>
      <input class="fi" id="eo-compl" value="${(o.deliveryComplement||'').replace(/"/g,'&quot;')}" placeholder="Casa 2, apto 101..."/>
    </div>
    <div class="fg"><label class="fl">Bairro</label>
      <input class="fi" id="eo-neigh" value="${(o.deliveryNeighborhood||'').replace(/"/g,'&quot;')}" placeholder="Adrianópolis"/>
    </div>
    <div class="fg"><label class="fl">Cidade</label>
      <input class="fi" id="eo-city" value="${(o.deliveryCity||'Manaus').replace(/"/g,'&quot;')}"/>
    </div>
    <div class="fg" style="grid-column:span 2"><label class="fl">Referência / Ponto de Apoio</label>
      <input class="fi" id="eo-ref" value="${(o.deliveryReference||o.reference||'').replace(/"/g,'&quot;')}" placeholder="Próximo a... / Casa azul"/>
    </div>
    <div class="fg">
      <label class="fl">Condomínio?</label>
      <select class="fi" id="eo-condo">
        <option value="false" ${!o.isCondominium?'selected':''}>Não</option>
        <option value="true"  ${o.isCondominium?'selected':''}>Sim</option>
      </select>
    </div>
    <div class="fg" id="eo-block-wrap" style="${o.isCondominium?'':'display:none'}">
      <label class="fl">Nome do Condomínio *</label>
      <input class="fi" id="eo-cond-name" value="${o.condName||''}" placeholder="Ex: Condomínio Mirante do Rio"/>
    </div>
    <div class="fg" id="eo-block-wrap2" style="${o.isCondominium?'':'display:none'}">
      <label class="fl">Bloco *</label>
      <input class="fi" id="eo-block" value="${o.block||''}" placeholder="Bloco"/>
    </div>
    <div class="fg" id="eo-apt-wrap" style="${o.isCondominium?'':'display:none'}">
      <label class="fl">Apartamento *</label>
      <input class="fi" id="eo-apt" value="${o.apt||''}" placeholder="Ap. 101"/>
    </div>
  </div>

  <!-- TAXA DE ENTREGA (Delivery) — Cidade + Zona (central/extra...) -->
  ${(() => {
    const cidades = Object.keys(DELIVERY_FEES || {});
    // Cidade da taxa: usa a do pedido se estiver cadastrada, senao Manaus/1a.
    const cidadeAtual = DELIVERY_FEES[o.deliveryCity] ? o.deliveryCity
                      : (DELIVERY_FEES['Manaus'] ? 'Manaus' : (cidades[0] || ''));
    const zonasCid = (cidadeAtual && DELIVERY_FEES[cidadeAtual]) ? DELIVERY_FEES[cidadeAtual] : {};
    const zonaAtual = (o.deliveryZone && zonasCid[o.deliveryZone] != null) ? o.deliveryZone : '';
    const isDelivery = (o.type || 'Delivery') === 'Delivery';
    return `
    <div id="eo-fee-wrap" style="${isDelivery ? '' : 'display:none;'}">
      <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin-bottom:8px;">&#128176; Taxa de Entrega</div>
      <div class="fr2" style="margin-bottom:6px;">
        <div class="fg"><label class="fl">Cidade</label>
          <select class="fi" id="eo-fee-city">
            ${cidades.length
              ? cidades.map(c => `<option value="${esc(c)}" ${c === cidadeAtual ? 'selected' : ''}>${esc(c)}</option>`).join('')
              : '<option value="">— nenhuma cidade cadastrada —</option>'}
          </select>
        </div>
        <div class="fg"><label class="fl">Zona / Bairro</label>
          <select class="fi" id="eo-fee-zone">
            <option value="">— selecionar zona —</option>
            ${Object.entries(zonasCid).map(([z, v]) => `<option value="${esc(z)}" ${z === zonaAtual ? 'selected' : ''}>${esc(z)} — ${$c(v)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div id="eo-fee-display" style="background:var(--gold-l);border-radius:8px;padding:8px 12px;font-size:12px;margin-bottom:14px;${Number(o.deliveryFee) > 0 ? '' : 'display:none;'}">
        &#128666; Taxa de entrega: <strong id="eo-fee-value">${$c(Number(o.deliveryFee) || 0)}</strong>
        <span style="color:var(--muted);font-size:10px;">(entra no total)</span>
      </div>
    </div>
    `;
  })()}

  <!-- PAGAMENTO -->
  <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin-bottom:8px;">💳 Pagamento</div>
  <div class="fr2" style="margin-bottom:14px;">
    <div class="fg"><label class="fl">Forma de pagamento</label>
      <select class="fi" id="eo-payment">
        ${payments.map(p=>{
          const sel = p === 'Múltiplo' ? _ehMultiplo : (!_ehMultiplo && o.payment === p);
          return `<option value="${p}" ${sel?'selected':''}>${p==='Múltiplo'?'🔀 Múltiplo (2+ formas)':p}</option>`;
        }).join('')}
      </select>
    </div>
    <div class="fg"><label class="fl">🟢 Desconto (R$)</label>
      <input class="fi" type="number" id="eo-discount" value="${o.discount||0}" min="0" step="0.50"/>
    </div>
    <div class="fg"><label class="fl">🔴 Acréscimo (R$)</label>
      <input class="fi" type="number" id="eo-surcharge" value="${o.surcharge||0}" min="0" step="0.50"/>
    </div>
    <div class="fg"><label class="fl">Total do Pedido (R$) <span style="color:var(--muted);font-size:10px;">(auto-recalc)</span></label>
      <input class="fi" type="number" id="eo-total" value="${o.total||0}" step="0.10"/>
    </div>
  </div>

  <!-- ── PAGO E FALTA (saldo devedor) ──
       Marcia (out/2026): editar na mão quanto JÁ FOI PAGO e quanto AINDA FALTA.
       Ao mexer num, o outro se ajusta pelo total; os dois podem ser corrigidos
       livremente. A FALTA aparece como saldo devedor no Dashboard. Não mexe no
       status do pagamento — é só o controle do valor. -->
  <div style="background:linear-gradient(135deg,#FEFCE8,#fff);border:1.5px solid #FCD34D;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
    <div style="font-size:11px;font-weight:800;color:#92400E;margin-bottom:8px;">💰 Pago e Falta (saldo devedor)</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
      <div class="fg"><label class="fl">✅ Valor já pago (R$)</label>
        <input class="fi" type="number" id="eo-pago" min="0" step="0.10" value="${(Number(o.pickupParcialPago)>0)?Number(o.pickupParcialPago):((['Aprovado','Pago','Recebido'].includes(String(o.paymentStatus||'')))&&!(Number(o.pickupParcialPendente)>0)?totalSalvo(o):0)}"/>
      </div>
      <div class="fg"><label class="fl">🔴 Falta (R$)</label>
        <input class="fi" type="number" id="eo-falta" min="0" step="0.10" value="${Number(o.pickupParcialPendente)||0}"/>
      </div>
    </div>
    <div id="eo-pago-hint" style="font-size:10.5px;color:#92400E;margin-top:7px;"></div>
  </div>

  <!-- ── PAGAMENTO MÚLTIPLO (2+ formas) ──
       Marcia (set/2026): antes só dava pra editar múltiplas formas no PDV,
       na hora de lançar. Agora dá pra corrigir depois, no próprio pedido. -->
  <div id="eo-splits-wrap" style="${_ehMultiplo?'':'display:none;'}background:linear-gradient(135deg,#EFF6FF,#fff);border:1.5px solid #93C5FD;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
    <div style="font-size:11px;font-weight:800;color:#1E40AF;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
      <span>🔀 Formas de pagamento do pedido</span>
      <span style="font-size:10px;font-weight:600;background:#fff;color:#1E40AF;padding:2px 8px;border-radius:8px;border:1px solid #BFDBFE;">Máx. 4 formas</span>
    </div>
    <div id="eo-splits-rows" style="display:flex;flex-direction:column;gap:6px;"></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px;">
      <button type="button" id="eo-split-add" class="btn btn-ghost btn-sm" style="font-size:11px;border:1.5px dashed #93C5FD;color:#1E40AF;">+ Adicionar forma</button>
      <div id="eo-splits-status" style="font-size:11.5px;font-weight:700;padding:5px 11px;border-radius:6px;"></div>
    </div>
  </div>

  <!-- ── PAGAR NA ENTREGA: como vai ser o pagamento ──
       Marcia (out/2026): ao editar e definir "Pagar na Entrega", escolher
       dinheiro (com troco), levar maquineta ou pix. -->
  ${(() => {
    const _pod = String(o.paymentOnDelivery || '');
    const opt = (v, lbl) => `<option value="${v}" ${_pod === v ? 'selected' : ''}>${lbl}</option>`;
    return `
  <div id="eo-pod-wrap" style="${o.payment === 'Pagar na Entrega' ? '' : 'display:none;'}background:linear-gradient(135deg,#FFFBEB,#fff);border:1.5px solid #FDE68A;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
    <div style="font-size:11px;font-weight:800;color:#92400E;margin-bottom:8px;">💰 Pagar na entrega — como vai ser?</div>
    <div class="fr2">
      <div class="fg"><label class="fl">Forma</label>
        <select class="fi" id="eo-pod">
          <option value="" ${_pod === '' ? 'selected' : ''}>— selecione —</option>
          ${opt('Dinheiro', '💵 Dinheiro')}
          ${opt('Levar maquineta', '💳 Levar maquineta (déb/créd/pix)')}
          ${opt('Pix', '📲 Pix na entrega')}
        </select>
      </div>
      <div class="fg" id="eo-troco-wrap" style="${_pod === 'Dinheiro' ? '' : 'display:none;'}">
        <label class="fl">Troco para (R$) <span style="color:var(--muted);font-size:10px;">(deixe 0 se não precisa)</span></label>
        <input class="fi" type="number" id="eo-troco" min="0" step="0.50" value="${o.trocoPara || 0}"/>
      </div>
    </div>
  </div>`;
  })()}

  ${(() => {
    // ── Trocar VENDEDOR (admin/gerente) ──
    // Marcia (02/jun/2026): pos-venda, admin pode corrigir quem
    // foi o vendedor do pedido (afeta relatorio de comissao/atendente).
    const r0 = String(S.user?.role||'').toLowerCase();
    const c0 = String(S.user?.cargo||'').toLowerCase();
    const podeEditarVend = r0 === 'administrador' || r0 === 'gerente' || c0 === 'admin' || c0 === 'gerente';
    if (!podeEditarVend) return '';
    const vendedores = getColabs().filter(x => x.active !== false && x.cargo !== 'Entregador')
      .sort((a,b) => String(a.name||'').localeCompare(String(b.name||''),'pt-BR'));
    const vendAtualNome = String(o.createdByName || o.criadoPorNome || o.vendedorNome || '');
    const vendAtualId   = String(o.createdById   || o.criadoPorId   || o.vendedorId   || '');
    return `
    <div style="background:linear-gradient(135deg,#FAF5FF,#fff);border:1px solid #DDD6FE;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
      <div style="font-size:11px;font-weight:800;color:#5B21B6;margin-bottom:8px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        👤 Vendedor / Atendente <span style="font-size:10px;font-weight:600;color:#7C3AED;background:#EDE9FE;padding:2px 8px;border-radius:8px;">só admin/gerente</span>
      </div>
      <select class="fi" id="eo-vendedor" style="font-size:13px;">
        <option value="">— Sem vendedor atribuído —</option>
        ${vendedores.map(v => {
          const vid = String(v.backendId || v._id || v.id || '');
          const selected = (vid && vid === vendAtualId) || (String(v.name||'') === vendAtualNome);
          return `<option value="${vid}" data-name="${esc(v.name||'')}" data-email="${esc(v.email||'')}" data-cargo="${esc(v.cargo||'')}" ${selected?'selected':''}>${esc(v.name)} — ${esc(v.cargo||'—')}</option>`;
        }).join('')}
      </select>
      <div style="font-size:10px;color:#5B21B6;margin-top:6px;font-style:italic;">
        Corrige quem foi o atendente do pedido (afeta relatórios de vendas/comissão).
      </div>
    </div>`;
  })()}

  ${(() => {
    // ── Trocar FLORISTA DA MONTAGEM (admin/gerente) ──
    // Marcia (jul/2026): o montador era gravado automaticamente por quem
    // clicava "Pronto p/ Expedição" e nunca mais mudava. Agora admin/gerente
    // corrige. A comissao de montagem e DERIVADA de montadorId/Nome/Email
    // (nao existe valor congelado), entao trocar aqui ja reatribui a
    // comissao daquele pedido — sem recalculo nenhum.
    const rM = String(S.user?.role||'').toLowerCase();
    const cM = String(S.user?.cargo||'').toLowerCase();
    const podeEditarMont = rM === 'administrador' || rM === 'gerente' || cM === 'admin' || cM === 'gerente';
    if (!podeEditarMont) return '';
    const floristas = getColabs().filter(x => x.active !== false && x.cargo !== 'Entregador')
      .sort((a,b) => String(a.name||'').localeCompare(String(b.name||''),'pt-BR'));
    const montAtualNome = String(o.montadorNome || '');
    const montAtualId   = String(o.montadorId   || '');
    return `
    <div style="background:linear-gradient(135deg,#FFF1F2,#fff);border:1px solid #FECDD3;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
      <div style="font-size:11px;font-weight:800;color:#9F1239;margin-bottom:8px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        🌸 Florista da montagem <span style="font-size:10px;font-weight:600;color:#BE123C;background:#FFE4E6;padding:2px 8px;border-radius:8px;">só admin/gerente</span>
      </div>
      <select class="fi" id="eo-montador" style="font-size:13px;">
        <option value="">— Sem montadora atribuída —</option>
        ${floristas.map(v => {
          const vid = String(v.backendId || v._id || v.id || '');
          const selected = (vid && vid === montAtualId) || (String(v.name||'') === montAtualNome);
          return `<option value="${vid}" data-name="${esc(v.name||'')}" data-email="${esc(v.email||'')}" ${selected?'selected':''}>${esc(v.name)} — ${esc(v.cargo||'—')}</option>`;
        }).join('')}
      </select>
      <div style="font-size:10px;color:#9F1239;margin-top:6px;font-style:italic;">
        Quem montou o arranjo. Trocar aqui transfere a <strong>comissão de montagem</strong> deste pedido${montAtualNome ? ` — hoje é <strong>${esc(montAtualNome)}</strong>` : ''}.
      </div>
    </div>`;
  })()}

  ${(() => {
    // ── Trocar ENTREGADOR (admin/gerente, qualquer status) ──
    // Marcia (20/05): so admin/gerente pode trocar entregador via modal.
    // Pode trocar MESMO depois de "Entregue" — pra correcao de relatorio.
    const r = String(S.user?.role||'').toLowerCase();
    const c = String(S.user?.cargo||'').toLowerCase();
    const podeEditar = r === 'administrador' || r === 'gerente' || c === 'admin' || c === 'gerente';
    if (!podeEditar) return '';
    // Lista entregadores ativos
    const entregadores = getColabs().filter(c => c.cargo === 'Entregador' && c.active !== false)
      .sort((a,b) => String(a.name||'').localeCompare(String(b.name||''),'pt-BR'));
    const driverAtualId = String(o.driverBackendId || o.driverId || o.driverColabId || '');
    const driverAtualNome = String(o.driverName || '');
    return `
    <div style="background:linear-gradient(135deg,#EFF6FF,#fff);border:1px solid #BFDBFE;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
      <div style="font-size:11px;font-weight:800;color:#1E3A8A;margin-bottom:8px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        🚚 Entregador Responsável <span style="font-size:10px;font-weight:600;color:#3B82F6;background:#DBEAFE;padding:2px 8px;border-radius:8px;">só admin/gerente</span>
      </div>
      <select class="fi" id="eo-driver" style="font-size:13px;">
        <option value="">— Sem entregador atribuído —</option>
        ${entregadores.map(e => {
          const eid = String(e.backendId || e._id || e.id || '');
          const selected = eid === driverAtualId || String(e.name||'') === driverAtualNome;
          return `<option value="${eid}" data-name="${esc(e.name||'')}" data-email="${esc(e.email||'')}" data-fee="${e.metas?.valorEntrega || 0}" ${selected?'selected':''}>${esc(e.name)}${e.metas?.valorEntrega?` — R$ ${Number(e.metas.valorEntrega).toFixed(2)}/entrega`:''}</option>`;
        }).join('')}
      </select>
      <div style="font-size:10px;color:#1E40AF;margin-top:6px;font-style:italic;">
        ${o.status === 'Entregue' ? '⚠️ Pedido já entregue — alterar entregador só corrige histórico/relatórios (não dispara nova entrega).' : 'Ao salvar, atualiza driver/taxa de entrega e recalcula total se a taxa mudar.'}
      </div>
    </div>`;
  })()}

  ${(() => {
    // ── 💳 SINAL / PAGAMENTO PARCIAL (Marcia 26/out) ──
    // Cliente pagou parte fora do link (Pix, dinheiro, maquininha). Registra
    // o sinal com SENHA (sempre — aprovação manual): fica Aprovado com saldo
    // devedor, igual ao link parcial → "FALTA R$ X" no Dashboard, onde se
    // registra o restante. Retirada tem o seu próprio modo (50% + 50%) abaixo.
    if ((o.type||'Delivery') === 'Retirada') return '';
    const _aprov = ['Aprovado','Pago','Recebido','Pago na Entrega'].includes(String(o.paymentStatus||''));
    const _falta = Number(o.pickupParcialPendente || 0);
    const _pago = Number(o.pickupParcialPago || 0);
    if (_aprov && _falta <= 0) return '';
    return `
    <div style="background:linear-gradient(135deg,#ECFDF5,#F0FDFA);border-radius:10px;padding:12px 14px;border:1px solid #6EE7B7;margin-bottom:14px;">
      <div style="font-size:11px;font-weight:800;color:#065F46;margin-bottom:6px;">💳 Sinal / pagamento parcial</div>
      ${_aprov && _falta > 0
        ? `<div style="font-size:12px;color:#065F46;">Sinal registrado: <b>${$c(_pago)}</b>${o.sinalManual?.metodo ? ` (${esc(o.sinalManual.metodo)})` : ''} · falta <b style="color:#B91C1C;">${$c(_falta)}</b>.
            <div style="font-size:10px;color:#047857;margin-top:3px;">O restante se registra no botão "💰 FALTA" do Dashboard quando o cliente pagar.</div></div>`
        : `<div style="font-size:11px;color:#047857;margin-bottom:8px;">O cliente pagou só uma parte fora do link? Registre aqui o valor recebido — o pedido fica aprovado e aparece "FALTA R$ X" no Dashboard até pagar o resto.</div>
          <button type="button" class="btn" style="background:#059669;color:#fff;" onclick="registrarSinalPedido('${o._id}')">💳 Registrar sinal recebido</button>`}
    </div>`;
  })()}

  ${(() => {
    // ── Modo de pagamento da RETIRADA (admin/gerente edita pos-venda) ──
    // Aparece SO se tipo=Retirada. Permite trocar entre: Pago, Total na
    // retirada, 50% agora+depois. Bug reportado: cliente mudou apos lançar
    // e nao era possivel editar pelo modal.
    if ((o.type||'Delivery') !== 'Retirada') return '<div id="eo-pickup-pay-wrap" style="display:none;"></div>';
    // Detecta modo atual via paymentStatus
    const ps = String(o.paymentStatus||'').trim();
    let modoAtual = o.pickupPayMode || '';
    if (!modoAtual) {
      if (ps === 'Aprovado' || ps === 'Pago' || ps === 'Recebido') modoAtual = 'pago';
      else if (ps.toLowerCase().includes('retirada')) modoAtual = 'total_retirada';
      else if (ps.toLowerCase().includes('parcial')) modoAtual = 'parcial';
    }
    const opts = [
      { k:'pago',            l:'✅ Pago (cliente ja pagou tudo)' },
      { k:'total_retirada',  l:'🏪 Total na retirada (paga ao retirar)' },
      { k:'parcial',         l:'💳 50% agora + 50% depois' },
    ];
    // Marcia (out/2026) — BUG FIX: quando o modo era desconhecido, o <select>
    // caía no 1º option ('pago') por default. Ao editar QUALQUER coisa (ex.: um
    // produto) e salvar, lia-se 'pago' → aprovava o pagamento sem querer (e
    // ainda pedia senha). Agora, sem modo detectado, entra uma opção NEUTRA
    // "— manter —" (value vazio) como selecionada → não mexe no pagamento.
    const semModo = !modoAtual;
    return `
    <div id="eo-pickup-pay-wrap" style="background:linear-gradient(135deg,#FAE8E6,#FEF3C7);border-radius:10px;padding:12px 14px;border:1px solid #FCD34D;margin-bottom:14px;">
      <div style="font-size:11px;font-weight:800;color:#92400E;margin-bottom:8px;">📦 Modo de pagamento da Retirada</div>
      <select class="fi" id="eo-pickup-paymode" style="font-size:13px;" data-orig="${modoAtual}">
        ${semModo ? `<option value="" selected>— manter (sem alterar pagamento) —</option>` : ''}
        ${opts.map(op => `<option value="${op.k}" ${modoAtual===op.k?'selected':''}>${op.l}</option>`).join('')}
      </select>
      <div style="font-size:10px;color:#78350F;margin-top:6px;font-style:italic;">Ao salvar, atualiza tambem o status de pagamento e a comanda do cliente.</div>
    </div>`;
  })()}

  <!-- ITENS -->
  <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin-bottom:8px;">🌸 Itens do Pedido</div>
  <div id="eo-items-list" style="margin-bottom:10px;">${itemRows}</div>

  <!-- BUSCA DE PRODUTO (igual ao PDV) -->
  <div class="fg" style="margin-bottom:14px;">
    <label class="fl">➕ Adicionar produto ao pedido</label>
    <div style="position:relative;">
      <input class="fi" id="eo-prod-search" autocomplete="off"
        placeholder="🔍 Buscar por nome, código ou categoria..."
        style="padding:11px 12px;font-size:13px;border:2px solid var(--rose-l);border-radius:10px;"/>
      <div id="eo-prod-suggestions" style="
        position:absolute;top:100%;left:0;right:0;background:#fff;
        border:1px solid var(--border);border-radius:10px;margin-top:4px;
        max-height:340px;overflow-y:auto;
        box-shadow:0 8px 24px rgba(0,0,0,.15);
        z-index:100;display:none;
      "></div>
    </div>
  </div>

  <!-- MENSAGEM CARTAO + OBS -->
  <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin-bottom:8px;">💌 Cartão e Observações</div>
  <div class="fr2" style="margin-bottom:8px;">
    <div class="fg"><label class="fl">Cartão — De <span style="font-size:9px;color:var(--muted);">(quem envia)</span></label>
      <input class="fi" id="eo-card-de" placeholder="Ex: João" value="${esc(o.cardDe||'')}"/>
    </div>
    <div class="fg"><label class="fl">Cartão — Para <span style="font-size:9px;color:var(--muted);">(quem recebe)</span></label>
      <input class="fi" id="eo-card-para" placeholder="Ex: Maria" value="${esc(o.cardPara||'')}"/>
    </div>
    <div class="fg" style="grid-column:span 2"><label class="fl">Mensagem do Cartão</label>
      <textarea class="fi" id="eo-card" rows="2" placeholder="Mensagem para o destinatário...">${o.cardMessage||''}</textarea>
    </div>
    <div class="fg" style="grid-column:span 2">
      <div id="eo-cx-list">${_cartoesExtrasDoPedido(o).map((c,i)=>_eoCartaoExtraHtml(c,i)).join('')}</div>
      <button type="button" class="btn btn-ghost btn-sm" id="eo-cx-add" style="border:1px dashed #F59E0B;color:#B45309;font-weight:700;font-size:12px;">➕ Cartão extra</button>
    </div>
    <div class="fg" style="grid-column:span 2"><label class="fl">Observações internas</label>
      <textarea class="fi" id="eo-notes" rows="2" placeholder="Instruções de montagem, cuidados especiais...">${o.notes||''}</textarea>
    </div>
  </div>

  <div class="mo-foot">
    <button class="btn btn-primary" id="btn-eo-save" style="flex:1;justify-content:center;padding:11px;">
      💾 Salvar Alterações
    </button>
    <button class="btn btn-ghost" id="btn-eo-cancel">Cancelar</button>
  </div>
  </div></div>`;

  render();

  setTimeout(()=>{
    // Fechar
    document.getElementById('btn-eo-cancel')?.addEventListener('click',()=>{S._modal='';render();});

    // Cartao extra: adicionar/remover blocos (so DOM; lido no Salvar).
    {
      const list = document.getElementById('eo-cx-list');
      document.getElementById('eo-cx-add')?.addEventListener('click', () => {
        if (!list) return;
        list.insertAdjacentHTML('beforeend', _eoCartaoExtraHtml({}, list.children.length));
        list.lastElementChild?.querySelector('textarea')?.focus();
      });
      list?.addEventListener('click', e => {
        const b = e.target.closest('[data-eo-cx-del]');
        if (b) b.closest('.eo-cx-item')?.remove();
      });
    }

    // ── Editar o cliente (nome, WhatsApp, CPF) direto do pedido — Marcia 19/nov ──
    document.querySelectorAll('[data-eo-cli-edit]').forEach(btn => {
      btn.onclick = () => {
        const orderId = btn.dataset.eoCliEdit;
        const o = (S.orders || []).find(x => String(x._id) === String(orderId)) || {};
        const cliId = (o.client && typeof o.client === 'object') ? (o.client._id || o.client.id) : (typeof o.client === 'string' ? o.client : '');
        const cc = cliId ? (S.clients || []).find(c => String(c._id) === String(cliId)) : null;
        import('../services/editarClienteRapido.js').then(m => m.abrirEdicaoCliente({
          cliId, nome: cc?.name || cc?.nome || o.clientName || '', fone: cc?.phone || cc?.telefone || o.clientPhone || '', cpf: cc?.cpf || o.clientCpf || o.cpfCnpj || '',
          onSalvo: async ({ nome, fone, cpfDigits }) => {
            const payload = { clientName: nome, clientPhone: fone };
            if (cpfDigits) { payload.cpfCnpj = cpfDigits; payload.clientCpf = cpfDigits; }
            const upd = await PUT('/orders/' + orderId, payload);
            const oi = S.orders.findIndex(x => String(x._id) === String(orderId));
            if (oi >= 0) S.orders[oi] = { ...S.orders[oi], ...payload, ...(upd || {}) };
            window._tryEditOrder && window._tryEditOrder(orderId);
          },
        }));
      };
    });

    // ── Sincronizar dados do cliente cadastrado pro pedido ──
    document.querySelectorAll('[data-eo-cli-resync]').forEach(btn => {
      btn.onclick = async () => {
        const cliId = btn.dataset.eoCliResync;
        const orderId = btn.dataset.eoOrderId;
        if (!cliId || !orderId) return;
        const orig = btn.innerHTML;
        btn.disabled = true; btn.innerHTML = '⏳ Sincronizando...';
        try {
          // Busca cliente atualizado no backend
          const cli = await GET('/clients/' + cliId);
          if (!cli) throw new Error('Cliente nao encontrado');
          const payload = {
            client: cliId,
            clientName:  cli.name || cli.nome || '',
            clientPhone: String(cli.phone || cli.telefone || '').replace(/\D/g,''),
            clientEmail: cli.email || '',
            // CPF/CNPJ pra emissão de nota
            clientTipoPessoa: cli.tipoPessoa || (cli.cnpj?'PJ':'PF'),
            cpfCnpj: String((cli.tipoPessoa==='PJ'?cli.cnpj:cli.cpf) || '').replace(/\D/g,''),
            clientCpf: String((cli.tipoPessoa==='PJ'?cli.cnpj:cli.cpf) || '').replace(/\D/g,''),
          };
          if (cli.tipoPessoa === 'PJ' && cli.inscEstadual) payload.clientInscEstadual = cli.inscEstadual;
          // Atualiza tambem o cache local de clients (caso ela tenha cadastrado em outra tela)
          const idx = (S.clients||[]).findIndex(x => String(x._id) === String(cliId));
          if (idx >= 0) S.clients[idx] = { ...S.clients[idx], ...cli };
          else if (S.clients) S.clients.push(cli);
          // PUT no pedido
          const upd = await PUT('/orders/' + orderId, payload);
          // Atualiza o pedido no cache local
          const oi = S.orders.findIndex(x => String(x._id) === String(orderId));
          if (oi >= 0) S.orders[oi] = { ...S.orders[oi], ...payload, ...(upd||{}) };
          toast('✅ Dados do cliente sincronizados — tente emitir a nota agora');
          // Re-abre o modal pra mostrar os dados atualizados
          window._tryEditOrder && window._tryEditOrder(orderId);
        } catch (e) {
          toast('❌ Erro ao sincronizar: ' + (e.message || ''), true);
          btn.disabled = false; btn.innerHTML = orig;
        }
      };
    });

    // ── Buscar e vincular outro cliente ──
    document.getElementById('eo-cli-search-btn')?.addEventListener('click', () => {
      const wrap = document.getElementById('eo-cli-search-wrap');
      if (!wrap) return;
      wrap.style.display = wrap.style.display === 'none' ? '' : 'none';
      if (wrap.style.display !== 'none') {
        setTimeout(() => document.getElementById('eo-cli-search')?.focus(), 50);
      }
    });
    {
      const inp = document.getElementById('eo-cli-search');
      const orderIdSel = document.getElementById('eo-cli-search-btn')?.dataset?.eoOrderId;
      if (inp) {
        let _t = null;
        // Marcia 09/dez: além dos clientes carregados no navegador (só os
        // recentes), busca no SERVIDOR — acha clientes antigos também.
        const _eoCliMap = new Map((S.clients || []).map(c => [String(c._id), c]));
        let _eoBuscaSeq = 0;
        inp.addEventListener('input', () => {
          clearTimeout(_t);
          _t = setTimeout(() => _eoBuscar(), 300);
        });
        const _eoBuscar = (doServidor = null) => {
          {
            const v = inp.value.trim().toLowerCase();
            const digits = v.replace(/\D/g,'');
            const isNum = digits.length >= 3;
            const matches = (S.clients||[]).filter(c => {
              if (isNum) {
                const phone = String(c.phone||c.telefone||'').replace(/\D/g,'');
                const cpf = String(c.cpf||'').replace(/\D/g,'');
                const cnpj = String(c.cnpj||'').replace(/\D/g,'');
                return phone.includes(digits) || cpf.includes(digits) || cnpj.includes(digits);
              }
              const sn = s => String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
              return sn(c.name||c.nome).includes(sn(v));
            }).slice(0, 10);
            // Junta o que veio do servidor (sem repetir) — servidor primeiro não, locais primeiro.
            if (doServidor) {
              const ja = new Set(matches.map(c => String(c._id)));
              for (const c of doServidor) if (!ja.has(String(c._id))) { matches.push(c); ja.add(String(c._id)); }
            }
            for (const c of matches) _eoCliMap.set(String(c._id), c);
            const box = document.getElementById('eo-cli-results');
            if (!box) return;
            if (!v) { box.innerHTML = '<div style="font-size:11px;color:#94A3B8;padding:8px;">Digite pra buscar...</div>'; return; }
            // Dispara a busca no servidor (uma vez por texto digitado).
            if (!doServidor && v.length >= 2) {
              const seq = ++_eoBuscaSeq;
              GET('/clients/buscar?q=' + encodeURIComponent(inp.value.trim()) + '&limit=30')
                .then(l => { if (seq === _eoBuscaSeq && Array.isArray(l)) _eoBuscar(l); })
                .catch(() => { if (seq === _eoBuscaSeq) _eoBuscar([]); });
            }
            const buscando = !doServidor && v.length >= 2;
            if (!matches.length) { box.innerHTML = '<div style="font-size:11px;color:#94A3B8;padding:8px;">' + (buscando ? '⏳ Buscando em todos os clientes…' : 'Nenhum cliente encontrado.') + '</div>'; return; }
            box.innerHTML = (buscando ? '<div style="font-size:10.5px;color:#94A3B8;padding:4px 10px;">⏳ Buscando também nos clientes antigos…</div>' : '') + matches.slice(0, 40).map(c => {
              const nome = c.name || c.nome || '—';
              const tel  = c.phone || c.telefone || '';
              const cpf  = c.cpf || c.cnpj || '';
              return `<div data-eo-cli-pick="${c._id}" style="display:flex;align-items:center;gap:10px;padding:8px 10px;cursor:pointer;border-bottom:1px solid #F1F5F9;">
                <div class="av" style="width:30px;height:30px;font-size:10px;background:#DBEAFE;color:#1E40AF;">${ini(nome)}</div>
                <div style="flex:1;min-width:0;">
                  <div style="font-size:12px;font-weight:600;">${esc(nome)}</div>
                  <div style="font-size:10px;color:#64748B;">${esc(tel)}${cpf?' · CPF '+esc(cpf):''}</div>
                </div>
              </div>`;
            }).join('');
            box.querySelectorAll('[data-eo-cli-pick]').forEach(row => {
              row.addEventListener('click', async () => {
                const newCliId = row.dataset.eoCliPick;
                const cli = _eoCliMap.get(String(newCliId)) || (S.clients||[]).find(c => String(c._id) === String(newCliId));
                if (!cli || !orderIdSel) return;
                if (!confirm(`Vincular "${cli.name||cli.nome}" a este pedido?`)) return;
                try {
                  const payload = {
                    client: newCliId,
                    clientName:  cli.name || cli.nome || '',
                    clientPhone: String(cli.phone || cli.telefone || '').replace(/\D/g,''),
                    clientEmail: cli.email || '',
                    clientTipoPessoa: cli.tipoPessoa || (cli.cnpj?'PJ':'PF'),
                    cpfCnpj: String((cli.tipoPessoa==='PJ'?cli.cnpj:cli.cpf) || '').replace(/\D/g,''),
                    clientCpf: String((cli.tipoPessoa==='PJ'?cli.cnpj:cli.cpf) || '').replace(/\D/g,''),
                  };
                  await PUT('/orders/' + orderIdSel, payload);
                  const oi = S.orders.findIndex(x => String(x._id) === String(orderIdSel));
                  if (oi >= 0) S.orders[oi] = { ...S.orders[oi], ...payload };
                  toast('✅ Cliente vinculado ao pedido');
                  window._tryEditOrder && window._tryEditOrder(orderIdSel);
                } catch (e) {
                  toast('❌ Erro: ' + (e.message||''), true);
                }
              });
            });
          }
        };
      }
    }

    // Toggle condominio
    document.getElementById('eo-condo')?.addEventListener('change',e=>{
      const show = e.target.value==='true';
      ['eo-block-wrap','eo-block-wrap2','eo-apt-wrap'].forEach(id=>{
        const el=document.getElementById(id);
        if(el) el.style.display=show?'':'none';
      });
    });

    // Helper: recalcula o total do pedido a partir dos itens.
    // Mantem desconto e taxa de entrega (deliveryFee) atuais.
    // BUG REPORTADO: adicionar/remover itens nao atualizava total.
    // Pago × Falta acompanha o total enquanto edita (se ninguém digitou na mão).
    const _saldoAuto = (novo) => {
      const pg = document.getElementById('eo-pago'), fa = document.getElementById('eo-falta');
      if (!pg || !fa || fa.dataset.manual === '1') return;
      const s = saldoAoMudarTotal(o, totalSalvo(o), novo);
      pg.value = s ? s.pago : pg.defaultValue; fa.value = s ? s.falta : fa.defaultValue;
      const h = document.getElementById('eo-pago-hint');
      if (h) h.innerHTML = s?.falta > 0 ? `<b style="color:#B91C1C;">O valor aumentou: falta o cliente pagar ${$c(s.falta)}.</b>` : '';
    };
    const _recalcTotal = () => {
      const subtotal = (o.items||[]).reduce((s, it) => s + _itLine(it), 0);
      const desconto = Number(document.getElementById('eo-discount')?.value) || Number(o.discount) || 0;
      const acrescimo = Number(document.getElementById('eo-surcharge')?.value) || Number(o.surcharge) || 0;
      // Taxa de entrega só entra no total quando o tipo é Delivery.
      const tipoAtual = document.getElementById('eo-type')?.value || o.type || 'Delivery';
      const taxa = tipoAtual === 'Delivery' ? Number(o.deliveryFee || o.taxaEntrega || 0) : 0;
      if (o._totalSalvo === undefined) o._totalSalvo = Number(o.total) || 0;
      o.total = Math.max(0, subtotal - desconto + acrescimo + taxa);
      _saldoAuto(o.total);
    };
    // Atualiza a caixinha "Taxa de entrega: R$ x" conforme o.deliveryFee.
    const _updateFeeDisplay = () => {
      const disp = document.getElementById('eo-fee-display');
      const val = document.getElementById('eo-fee-value');
      const fee = Number(o.deliveryFee || 0);
      if (val) val.textContent = $c(fee);
      if (disp) disp.style.display = fee > 0 ? '' : 'none';
    };

    // Atualiza qty dos itens em tempo real -> recalcula total no input
    document.querySelectorAll('.eo-qty').forEach(inp => inp.addEventListener('input', () => {
      const idx = parseInt(inp.dataset.idx);
      const newQty = Math.max(1, parseInt(inp.value) || 1);
      const items = [...(o.items||[])];
      if (items[idx]) {
        items[idx].qty = newQty;
        items[idx].totalPrice = _itUnit(items[idx]) * newQty;
        items[idx].subtotal = items[idx].totalPrice;
        o.items = items;
        _recalcTotal();
        const tot = document.getElementById('eo-total');
        if (tot) tot.value = o.total.toFixed(2);
      }
    }));

    // Valor unitário editável — corrige item gravado sem preço (buquê/polaroid antigos)
    document.querySelectorAll('.eo-price').forEach(inp => inp.addEventListener('input', () => {
      const idx = parseInt(inp.dataset.idx);
      const novo = Math.max(0, parseFloat(inp.value) || 0);
      const items = [...(o.items||[])];
      if (items[idx]) {
        items[idx].price = novo;
        items[idx].totalPrice = novo * (Number(items[idx].qty) || 1);
        items[idx].subtotal = items[idx].totalPrice;
        o.items = items;
        _recalcTotal();
        const tot = document.getElementById('eo-total');
        if (tot) tot.value = o.total.toFixed(2);
      }
    }));

    // Remover item — recalcula total
    document.querySelectorAll('.eo-remove-item').forEach(btn=>btn.addEventListener('click',()=>{
      const idx=parseInt(btn.dataset.idx);
      const items=[...(o.items||[])];
      items.splice(idx,1);
      o.items=items;
      _recalcTotal();
      showEditOrderModal(orderId); // re-abre com itens atualizados (mostra novo total)
    }));

    // Desconto altera -> recalcula total
    document.getElementById('eo-discount')?.addEventListener('input', () => {
      _recalcTotal();
      const tot = document.getElementById('eo-total');
      if (tot) tot.value = o.total.toFixed(2);
    });
    // Acréscimo altera -> recalcula total
    document.getElementById('eo-surcharge')?.addEventListener('input', () => {
      _recalcTotal();
      const tot = document.getElementById('eo-total');
      if (tot) tot.value = o.total.toFixed(2);
    });

    // ── PAGAMENTO MÚLTIPLO: editor de divisão ───────────────────
    // Redesenha só as linhas (não o modal inteiro) pra não perder o cursor
    // enquanto ela digita os valores.
    const _splitsSoma = () => splitsState.reduce((s, sp) => s + (parseFloat(sp.amount) || 0), 0);
    const _splitsValido = () => {
      const totalAtual = parseFloat(document.getElementById('eo-total')?.value) || Number(o.total) || 0;
      return splitsState.length >= 2
        && splitsState.every(sp => sp.method && (parseFloat(sp.amount) || 0) > 0)
        && Math.abs(_splitsSoma() - totalAtual) < 0.01;
    };
    const _renderSplitsStatus = () => {
      const el = document.getElementById('eo-splits-status');
      if (!el) return;
      const totalAtual = parseFloat(document.getElementById('eo-total')?.value) || Number(o.total) || 0;
      const soma = _splitsSoma();
      const dif = +(totalAtual - soma).toFixed(2);
      const ok = _splitsValido();
      el.style.background = ok ? '#DCFCE7' : '#FEF3C7';
      el.style.color      = ok ? '#15803D' : '#92400E';
      el.textContent = ok
        ? `✅ Soma OK: ${$c(soma)}`
        : `⚠️ Soma ${$c(soma)} · ${dif > 0 ? `falta ${$c(dif)}` : `passou ${$c(Math.abs(dif))}`} do total ${$c(totalAtual)}`;
    };
    const _renderSplits = () => {
      const box = document.getElementById('eo-splits-rows');
      if (!box) return;
      box.innerHTML = splitsState.map((sp, i) => {
        const ehLink = sp.method === 'Pix' || sp.method === 'Link';
        return `
        <div style="display:grid;grid-template-columns:1fr 120px auto 32px;gap:6px;align-items:center;">
          <select class="fi" data-eo-split-method="${i}" style="font-size:12px;padding:6px 8px;">
            <option value="">— método —</option>
            ${SPLIT_METHODS.map(m => `<option value="${m}" ${sp.method===m?'selected':''}>${m}</option>`).join('')}
          </select>
          <div style="display:flex;align-items:center;gap:4px;background:#fff;border:1.5px solid #BFDBFE;border-radius:6px;padding:0 8px;">
            <span style="font-size:11px;color:var(--muted);">R$</span>
            <input type="number" step="0.01" min="0" data-eo-split-amount="${i}" value="${sp.amount||''}" placeholder="0,00"
              style="border:none;outline:none;padding:7px 0;font-size:13px;font-weight:600;width:100%;color:#1E40AF;background:transparent;"/>
          </div>
          ${ehLink
            ? `<button type="button" data-eo-split-link="${i}" title="Gerar link de pagamento só deste valor" style="background:#F0F9FF;color:#0369A1;border:1.5px solid #0EA5E9;border-radius:5px;padding:6px 8px;cursor:pointer;font-size:11px;font-weight:800;white-space:nowrap;">🔗 Link</button>`
            : '<span></span>'}
          <button type="button" data-eo-split-remove="${i}" title="Remover forma" ${splitsState.length<=2?'disabled':''}
            style="background:${splitsState.length<=2?'#F3F4F6':'#FEE2E2'};color:${splitsState.length<=2?'#9CA3AF':'#991B1B'};border:none;border-radius:5px;width:30px;height:30px;cursor:${splitsState.length<=2?'not-allowed':'pointer'};font-size:12px;font-weight:700;">✕</button>
        </div>`; }).join('');
      box.querySelectorAll('[data-eo-split-link]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const i = Number(btn.dataset.eoSplitLink);
          const amt = Math.round((parseFloat(splitsState[i]?.amount) || 0) * 100) / 100;
          if (!(amt > 0)) { toast('Defina o valor dessa forma antes de gerar o link.', true); return; }
          if (!o._id) { toast('Salve o pedido antes de gerar o link.', true); return; }
          try {
            toast('⏳ Gerando link...');
            const r = await POST('/public/mp/create-preference', { orderId: o._id, amount: amt });
            if (!r || !r.initPoint) throw new Error(r?.error || 'Resposta inválida');
            if (r.orderNumber) o.orderNumber = r.orderNumber;
            const mod = await import('./pdv.js');
            if (mod.showMpLinkModal) mod.showMpLinkModal(o, r.initPoint, r.amount, { parcial: r.parcial, restante: r.restante, totalPedido: r.totalPedido });
            else { try { await navigator.clipboard.writeText(r.initPoint); toast('📋 Link copiado!'); } catch(_){ toast('Link: ' + r.initPoint); } }
          } catch (e) {
            const msg = String(e?.message||'').includes('nao configurado') ? '❌ Mercado Pago não configurado em Configurações > Integrações' : '❌ Erro ao gerar link: ' + (e?.message||'');
            toast(msg, true);
          }
        });
      });
      box.querySelectorAll('[data-eo-split-method]').forEach(sel => {
        sel.addEventListener('change', e => {
          const i = Number(e.target.dataset.eoSplitMethod);
          if (splitsState[i]) splitsState[i].method = e.target.value;
          _renderSplitsStatus();
        });
      });
      box.querySelectorAll('[data-eo-split-amount]').forEach(inp => {
        inp.addEventListener('input', e => {
          const i = Number(e.target.dataset.eoSplitAmount);
          if (splitsState[i]) splitsState[i].amount = e.target.value;
          _renderSplitsStatus(); // só o rótulo — o input mantém o foco
        });
      });
      box.querySelectorAll('[data-eo-split-remove]').forEach(btn => {
        btn.addEventListener('click', () => {
          const i = Number(btn.dataset.eoSplitRemove);
          if (splitsState.length > 2) { splitsState.splice(i, 1); _renderSplits(); }
        });
      });
      _renderSplitsStatus();
    };
    const _toggleSplits = () => {
      const val = document.getElementById('eo-payment')?.value || '';
      const ehMult = val === 'Múltiplo';
      const wrap = document.getElementById('eo-splits-wrap');
      if (wrap) wrap.style.display = ehMult ? '' : 'none';
      if (ehMult) _renderSplits();
      // "Pagar na Entrega" → mostra o bloco de como vai pagar.
      const podWrap = document.getElementById('eo-pod-wrap');
      if (podWrap) podWrap.style.display = (val === 'Pagar na Entrega') ? '' : 'none';
      return ehMult;
    };
    document.getElementById('eo-payment')?.addEventListener('change', _toggleSplits);
    // Troco só quando "Pagar na Entrega = Dinheiro".
    const _toggleTroco = () => {
      const w = document.getElementById('eo-troco-wrap');
      if (w) w.style.display = (document.getElementById('eo-pod')?.value === 'Dinheiro') ? '' : 'none';
    };
    document.getElementById('eo-pod')?.addEventListener('change', _toggleTroco);
    // Mexeu no total na mão → reavalia se a soma das formas ainda fecha
    document.getElementById('eo-total')?.addEventListener('input', _renderSplitsStatus);

    // ── PAGO × FALTA (saldo devedor): editáveis na mão ──
    // Marcia (out/2026): ao mexer em "já pago", a "falta" se ajusta pelo total,
    // e vice-versa; os dois podem ser corrigidos livremente (serve pra aprovação
    // manual de pagamento parcial, inclusive em pedido "para entrega"). O flag
    // dataset.manual avisa o save pra usar estes valores no lugar do cálculo auto.
    {
      const _elPago = document.getElementById('eo-pago');
      const _elFalta = document.getElementById('eo-falta');
      const _elTotalF = document.getElementById('eo-total');
      const _hint = document.getElementById('eo-pago-hint');
      const _num = (el) => Math.max(0, parseFloat(el?.value) || 0);
      const _marca = () => { if (_elFalta) _elFalta.dataset.manual = '1'; };
      const _hintSync = () => {
        if (!_hint) return;
        const t = _num(_elTotalF), pg = _num(_elPago), fa = _num(_elFalta);
        const bate = Math.abs((pg + fa) - t) <= 0.01;
        _hint.innerHTML = `Total <b>${$c(t)}</b> · pago <b>${$c(pg)}</b> · falta <b>${$c(fa)}</b> `
          + (bate ? '<span style="color:#15803D;">✓</span>' : `<span style="color:#B91C1C;">⚠️ pago + falta ≠ total</span>`);
      };
      if (_elPago) _elPago.addEventListener('input', () => { _marca(); const t = _num(_elTotalF), pg = _num(_elPago); if (_elFalta) _elFalta.value = Math.max(0, +(t - pg).toFixed(2)); _hintSync(); });
      if (_elFalta) _elFalta.addEventListener('input', () => { _marca(); const t = _num(_elTotalF), fa = _num(_elFalta); if (_elPago) _elPago.value = Math.max(0, +(t - fa).toFixed(2)); _hintSync(); });
      // Total mudou e o admin já mexeu no pago/falta → recomputa a falta pelo pago.
      _elTotalF?.addEventListener('input', () => { if (_elFalta?.dataset.manual === '1') { const t = _num(_elTotalF), pg = _num(_elPago); if (_elFalta) _elFalta.value = Math.max(0, +(t - pg).toFixed(2)); } _hintSync(); if (_elFalta?.dataset.manual !== '1') _saldoAuto(_num(_elTotalF)); });
      _hintSync();
      _saldoAuto(_num(_elTotalF)); // modal reaberto depois de trocar um item
    }
    document.getElementById('eo-split-add')?.addEventListener('click', () => {
      if (splitsState.length >= 4) { toast('Máximo de 4 formas de pagamento.', true); return; }
      splitsState.push({ method: '', amount: '' });
      _renderSplits();
    });
    _toggleSplits(); // desenha já na abertura se o pedido for múltiplo

    // ── HORÁRIO DE ENTREGA (intervalo Das/Até) ──────────────────
    // Valida o intervalo e, quando a usuária preenche os dois horários,
    // muda o período pra 'Horário específico' sozinho — é isso que faz o
    // pedido cair no turno certo na Produção e sair certo na comanda.
    const _validaIntervalo = () => {
      const de  = document.getElementById('eo-time-from')?.value || '';
      const ate = document.getElementById('eo-time-to')?.value   || '';
      const warn = document.getElementById('eo-time-warn');
      let msg = '';
      if (ate && !de) {
        msg = '⚠️ Preencha o horário "Das" — o "Até" sozinho não define o intervalo.';
      } else if (de && ate && ate <= de) {
        msg = '⚠️ O horário final tem que ser maior que o inicial.';
      }
      if (warn) {
        warn.style.display = msg ? '' : 'none';
        warn.textContent = msg;
      }
      // Preencheu intervalo válido → período vira 'Horário específico'
      const per = document.getElementById('eo-period');
      if (per && de && ate && ate > de && per.value !== 'Horário específico') {
        per.value = 'Horário específico';
      }
      return !msg;
    };
    document.getElementById('eo-time-from')?.addEventListener('change', _validaIntervalo);
    document.getElementById('eo-time-to')?.addEventListener('change', _validaIntervalo);

    // ── TAXA DE ENTREGA: cidade -> repovoa zonas; zona -> define a taxa ──
    document.getElementById('eo-fee-city')?.addEventListener('change', (e) => {
      const city = e.target.value;
      const zonasCid = DELIVERY_FEES[city] || {};
      const zoneSel = document.getElementById('eo-fee-zone');
      if (zoneSel) {
        zoneSel.innerHTML = '<option value="">— selecionar zona —</option>' +
          Object.entries(zonasCid).map(([z, v]) => `<option value="${esc(z)}">${esc(z)} — ${$c(v)}</option>`).join('');
      }
      // trocou de cidade — zera taxa/zona até escolher a zona nova
      o.deliveryFee = 0; o.deliveryZone = ''; o.deliveryCity = city || o.deliveryCity;
      _recalcTotal();
      const tot = document.getElementById('eo-total'); if (tot) tot.value = o.total.toFixed(2);
      _updateFeeDisplay();
    });
    document.getElementById('eo-fee-zone')?.addEventListener('change', (e) => {
      const city = document.getElementById('eo-fee-city')?.value || '';
      const zone = e.target.value;
      o.deliveryFee = (city && zone && DELIVERY_FEES[city]) ? Number(DELIVERY_FEES[city][zone] || 0) : 0;
      // Persiste na ordem em memória pra reabrir o modal consistente (add/rm item)
      o.deliveryZone = zone; o.deliveryCity = city || o.deliveryCity;
      _recalcTotal();
      const tot = document.getElementById('eo-total'); if (tot) tot.value = o.total.toFixed(2);
      _updateFeeDisplay();
    });

    // ── BUSCA DE PRODUTO (estilo PDV: miniatura + nome + preco) ──
    (() => {
      const inp = document.getElementById('eo-prod-search');
      const box = document.getElementById('eo-prod-suggestions');
      if (!inp || !box) return;
      let _searchT = null;

      const addItem = (prod) => {
        if (!prod) return;
        const items = [...(o.items||[])];
        const pid = prod._id;
        const name = prod.name || prod.nome || '';
        const price = prod.salePrice || prod.preco || 0;
        const ex = items.find(i => i.product === pid || i.name === name);
        if (ex) {
          ex.qty++;
          ex.totalPrice = (ex.price || price) * ex.qty;
        } else {
          items.push({
            product: pid,
            name,
            price,
            qty: 1,
            totalPrice: price,
            code: prod.code || prod.sku || '',
            category: prod.category || prod.categoria || '',
          });
        }
        o.items = items;
        _recalcTotal(); // atualiza o.total apos addItem
        showEditOrderModal(orderId); // re-abre com novo item (e novo total)
      };

      const renderSugg = (filtered) => {
        if (!filtered.length) {
          box.innerHTML = '<div style="padding:14px;text-align:center;color:#94A3B8;font-size:12px;">Nenhum produto encontrado</div>';
          box.style.display = 'block';
          return;
        }
        box.innerHTML = filtered.map(p => {
          const img = (Array.isArray(p.images) && p.images[0]) || p.image || p.imagem || '';
          const cat = p.categoria || p.category || (Array.isArray(p.categories) ? p.categories[0] : '') || 'Sem categoria';
          const price = (p.salePrice || p.preco || 0).toFixed(2).replace('.', ',');
          const nm = p.name || p.nome || '';
          return `
<div class="eo-sugg" data-pid="${p._id}" style="
  display:flex;align-items:center;gap:10px;padding:8px 10px;cursor:pointer;
  border-bottom:1px solid #F1F5F9;transition:background .12s;
" onmouseover="this.style.background='#FAE8E6'" onmouseout="this.style.background='#fff'">
  ${img
    ? `<img src="${img}" style="width:42px;height:42px;border-radius:6px;object-fit:cover;flex-shrink:0;"/>`
    : `<div style="width:42px;height:42px;border-radius:6px;background:#FAE8E6;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;">🌸</div>`}
  <div style="flex:1;min-width:0;">
    <div style="font-weight:600;font-size:12px;color:#1E293B;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(nm)}</div>
    <div style="font-size:9px;color:#94A3B8;margin-top:1px;">${esc(cat)}</div>
  </div>
  <div style="font-weight:700;font-size:13px;color:#C8736A;flex-shrink:0;">R$ ${price}</div>
</div>`;
        }).join('');
        box.style.display = 'block';
      };

      const norm = (s) => String(s||'').toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();

      const _showRecent = () => {
        const recent = (S.products||[]).filter(p => p.archived !== true).slice(0, 10);
        if (recent.length) renderSugg(recent);
      };

      inp.addEventListener('focus', () => {
        if (!inp.value.trim()) _showRecent();
      });
      inp.addEventListener('input', () => {
        clearTimeout(_searchT);
        const q = inp.value.trim();
        if (!q) { _showRecent(); return; }
        _searchT = setTimeout(() => {
          const qn = norm(q);
          const filtered = (S.products||[])
            .filter(p => {
              if (p.archived === true) return false;
              const hay = norm((p.name||p.nome||'') + ' ' + (p.sku||p.code||'') + ' ' + (p.categoria||p.category||''));
              return hay.includes(qn);
            })
            .slice(0, 20);
          // Fallback no backend se nao achar nada local
          if (!filtered.length) {
            box.innerHTML = '<div style="padding:14px;text-align:center;color:#94A3B8;font-size:12px;">Buscando no servidor...</div>';
            box.style.display = 'block';
            const tk = S.token || localStorage.getItem('fv2_token') || '';
            const API = (import.meta.env?.VITE_API_URL || 'https://florevita-backend-2-0.onrender.com').replace(/\/api$/, '') + '/api';
            fetch(API+'/products?search='+encodeURIComponent(q)+'&limit=20', {
              headers: { 'Authorization': 'Bearer ' + tk }
            }).then(r => r.ok ? r.json() : []).then(rem => {
              if (!Array.isArray(rem)) rem = [];
              for (const p of rem) {
                if (!S.products.find(x => String(x._id) === String(p._id))) S.products.push(p);
              }
              renderSugg(rem.filter(p => p.archived !== true).slice(0,20));
            }).catch(() => renderSugg([]));
          } else {
            renderSugg(filtered);
          }
        }, 120);
      });
      box.addEventListener('click', (e) => {
        const row = e.target.closest('.eo-sugg');
        if (!row) return;
        const pid = row.dataset.pid;
        const prod = S.products.find(p => String(p._id) === String(pid));
        addItem(prod);
      });
      // Click outside fecha sugestoes
      document.addEventListener('click', (e) => {
        if (!box.contains(e.target) && e.target !== inp) box.style.display = 'none';
      }, { once: false });
    })();

    // Toggle pickup-unit + Taxa de Entrega conforme tipo selecionado.
    // Retirada→Delivery: mostra Cidade/Zona e aplica a taxa da zona escolhida
    // no total. Delivery→Retirada/Balcão: esconde e zera a taxa.
    document.getElementById('eo-type')?.addEventListener('change', (e) => {
      const tipo = e.target.value;
      const wrap = document.getElementById('eo-pickup-wrap');
      if (wrap) wrap.style.display = tipo === 'Retirada' ? '' : 'none';

      const feeWrap = document.getElementById('eo-fee-wrap');
      if (feeWrap) feeWrap.style.display = tipo === 'Delivery' ? '' : 'none';

      if (tipo !== 'Delivery') {
        o.deliveryFee = 0; // Retirada/Balcão não têm taxa de entrega
      } else {
        // Delivery: aplica a taxa da zona já selecionada (se houver)
        const city = document.getElementById('eo-fee-city')?.value || '';
        const zone = document.getElementById('eo-fee-zone')?.value || '';
        o.deliveryFee = (city && zone && DELIVERY_FEES[city])
          ? Number(DELIVERY_FEES[city][zone] || 0)
          : Number(o.deliveryFee || 0);
      }
      _recalcTotal();
      const tot = document.getElementById('eo-total'); if (tot) tot.value = o.total.toFixed(2);
      _updateFeeDisplay();
    });

    // Salvar
    document.getElementById('btn-eo-save')?.addEventListener('click',async()=>{
      // Intervalo de horário inválido bloqueia o salvamento — senão a
      // comanda sai com "das 15:00 às 09:00".
      if (!_validaIntervalo()) {
        toast('❌ Confira o intervalo de horário (Das / Até).', true);
        document.getElementById('eo-time-to')?.focus();
        return;
      }

      // ── PAGAMENTO: simples ou múltiplo ──
      // Múltiplo só salva se as formas estiverem completas e a soma bater
      // com o total — mesma regra do PDV, pra o caixa não ficar torto.
      const formaSelecionada = document.getElementById('eo-payment')?.value || o.payment || '';
      let paymentFinal = formaSelecionada;
      let paymentSplitsFinal = [];
      if (formaSelecionada === 'Múltiplo') {
        if (!_splitsValido()) {
          _renderSplitsStatus();
          toast('❌ Pagamento múltiplo: preencha método e valor em todas as formas e faça a soma bater com o total.', true);
          document.getElementById('eo-splits-wrap')?.scrollIntoView({ behavior:'smooth', block:'center' });
          return;
        }
        paymentSplitsFinal = splitsState.map(sp => ({
          method: String(sp.method),
          amount: +(parseFloat(sp.amount) || 0).toFixed(2),
        }));
        paymentFinal = 'Múltiplo: ' + paymentSplitsFinal
          .map(sp => `${sp.method} R$${sp.amount.toFixed(2)}`).join(' + ');
      }
      // ── PAGAR NA ENTREGA: como vai ser (dinheiro/troco, maquineta, pix) ──
      let podFinal = '';
      let trocoFinal = 0;
      if (formaSelecionada === 'Pagar na Entrega') {
        podFinal = document.getElementById('eo-pod')?.value || '';
        if (podFinal === 'Dinheiro') trocoFinal = parseFloat(document.getElementById('eo-troco')?.value) || 0;
      }
      // Le qtds atualizadas dos itens
      const itemsEl=document.querySelectorAll('.eo-qty');
      const items=[...(o.items||[])].map((it,i)=>{
        const qEl=document.querySelector(`.eo-qty[data-idx="${i}"]`);
        const qty=qEl?parseInt(qEl.value)||1:it.qty;
        return{...it,qty,totalPrice:_itUnit(it)*qty,subtotal:_itUnit(it)*qty};
      });

      // ── ENDERECO: campos granulares + string combinada ──
      // A comanda le os campos separados (deliveryStreet/Number/Neighborhood/City).
      // Mantemos deliveryAddress como string combinada pra compat retroativa.
      const street  = document.getElementById('eo-street')?.value?.trim() || '';
      const number  = document.getElementById('eo-number')?.value?.trim() || '';
      const neigh   = document.getElementById('eo-neigh')?.value?.trim() || '';
      const city    = document.getElementById('eo-city')?.value?.trim() || 'Manaus';
      const refTxt  = document.getElementById('eo-ref')?.value?.trim() || '';
      const compl   = document.getElementById('eo-compl')?.value?.trim() || '';
      const addrCombined = [street, number, compl, neigh].filter(Boolean).join(', ');

      // ── TIPO DE PEDIDO: Delivery / Retirada / Balcão ──
      // Trocar o tipo afeta tambem a unidade operacional:
      //   - Delivery -> unidade=cdle (CDLE produz e entrega)
      //   - Retirada -> unidade = pickupUnit selecionada
      //   - Balcão   -> mantem saleUnit
      const tipoNovo = document.getElementById('eo-type')?.value || o.type || 'Delivery';
      const pickupUnitNovo = document.getElementById('eo-pickup-unit')?.value || '';
      let unidadeNova = o.unidade || o.unit || '';
      let unitLabelNovo = o.unit || '';
      if (tipoNovo === 'Delivery') {
        unidadeNova = 'cdle';
        unitLabelNovo = 'CDLE';
      } else if (tipoNovo === 'Retirada' && pickupUnitNovo) {
        unidadeNova = pickupUnitNovo;
        unitLabelNovo = ({novo_aleixo:'Loja Novo Aleixo', allegro:'Loja Allegro Mall', cdle:'CDLE'})[pickupUnitNovo] || pickupUnitNovo;
      }

      // ── MODO DE PAGAMENTO DA RETIRADA (se Retirada) ──
      // Atualiza paymentStatus de acordo. Bug reportado: cliente mudou
      // forma de pagamento depois de lancado e nao era possivel editar.
      const _paymodeEl = document.getElementById('eo-pickup-paymode');
      const pickupPayModeNovo = _paymodeEl?.value || '';
      const pickupPayModeOrig = _paymodeEl?.dataset?.orig || o.pickupPayMode || '';
      let paymentStatusNovo = o.paymentStatus;
      // SÓ mexe no status do pagamento se o usuário REALMENTE trocou o modo da
      // retirada (valor diferente do original e não-vazio). Antes: só abrir o
      // modal p/ editar um produto já reaplicava o modo e podia aprovar sem
      // querer. Marcia (out/2026).
      if (tipoNovo === 'Retirada' && pickupPayModeNovo && pickupPayModeNovo !== pickupPayModeOrig) {
        if (pickupPayModeNovo === 'pago') paymentStatusNovo = 'Aprovado';
        else if (pickupPayModeNovo === 'total_retirada') paymentStatusNovo = 'Ag. Pagamento na Retirada';
        else if (pickupPayModeNovo === 'parcial') paymentStatusNovo = 'Parcial — Falta na Retirada';
      }

      // ── APROVAÇÃO MANUAL AO EDITAR — exige senha ──
      // Só pede senha/aprova quando este save REALMENTE vai aprovar um
      // pagamento que não estava aprovado (via troca explícita do modo acima).
      // Editar um produto NUNCA aprova sozinho.
      const _PG_APROV = ['Aprovado','Pago','Pago na Entrega','Recebido'];
      let _extraAprov = {}; // atendente: forma + comprovante no lugar da senha
      if (_PG_APROV.includes(paymentStatusNovo) && !_PG_APROV.includes(o.paymentStatus)) {
        const _ap = await window.aprovarComSenha(o);
        if (!_ap) { btn.disabled = false; return; }
        if (typeof _ap === 'object') _extraAprov = _ap;
      }

      // ── DIFERENÇA DE VALOR AO EDITAR (item a mais / alteração) ──
      // Marcia (out/2026): se a edição aumenta o total de um pedido cujo
      // pagamento JÁ FOI RECEBIDO (online/recebido/pago-na-loja), a diferença
      // vira saldo devedor (pickupParcialPendente) → aparece "FALTA R$ X" no
      // Dashboard e permite gerar link/pix só da diferença. Mantém o pedido
      // como venda realizada (não rebaixa o paymentStatus). Se o total cair,
      // o saldo é recalculado. "Pago na Entrega"/"Ag..." NÃO contam como
      // recebido (ainda vão pagar), então não criamos saldo fantasma.
      let saldoDevedorPayload = null;
      try {
        // Marcia (out/2026): se o admin editou "já pago"/"falta" na mão (aprovação
        // manual de pagamento parcial, inclusive em pedido "para entrega"), usa
        // ESSES valores e ignora o cálculo automático da diferença.
        const _faltaManual = document.getElementById('eo-falta')?.dataset.manual === '1';
        if (_faltaManual) {
          const _pg = Math.max(0, parseFloat(document.getElementById('eo-pago')?.value) || 0);
          const _fa = Math.max(0, parseFloat(document.getElementById('eo-falta')?.value) || 0);
          saldoDevedorPayload = { pickupParcialPago: +_pg.toFixed(2), pickupParcialPendente: +_fa.toFixed(2) };
          if (_fa > 0) toast(`💰 Falta ${$c(_fa)} registrada como saldo devedor (já pago ${$c(_pg)}).`);
          else toast(`✅ Pagamento quitado: já pago ${$c(_pg)}, sem saldo devedor.`);
        } else {
          // Sem edição manual: cálculo AUTOMÁTICO da diferença pela variação do total.
          // Compara com o total GRAVADO (o.total já foi mexido ao trocar itens).
          const _novo = parseFloat(document.getElementById('eo-total')?.value) || totalSalvo(o);
          // Marcou agora "Pago (cliente já pagou tudo)": o total novo está quitado.
          const _quitou = pickupPayModeNovo === 'pago' && pickupPayModeNovo !== pickupPayModeOrig;
          const _s = _quitou ? { pago: _novo, falta: 0 } : saldoAoMudarTotal(o, totalSalvo(o), _novo);
          if (_s) saldoDevedorPayload = { pickupParcialPago: _s.pago, pickupParcialPendente: _s.falta };
          if (saldoDevedorPayload) {
            const _dif = saldoDevedorPayload.pickupParcialPendente;
            if (_dif > 0) toast(`💰 Falta o cliente pagar ${$c(_dif)}: aparece no Dashboard, em Pedidos e na comanda.`);
          }
        }
      } catch (_) {}

      // saleUnit (unidade que VENDEU) — editavel pelo admin/gerente.
      // Se select estiver vazio (— manter), preserva o atual; caso contrario substitui.
      const saleUnitEditValue = document.getElementById('eo-sale-unit')?.value;
      const saleUnitNovo = saleUnitEditValue ? saleUnitEditValue : (o.saleUnit || '');

      // ── VENDEDOR (admin/gerente corrige atendente do pedido) ──
      // Pega o select; se mudou, monta um patch que vai junto do payload.
      const vendSelEl = document.getElementById('eo-vendedor');
      let vendedorPayload = null;
      if (vendSelEl) {
        const newVendId = vendSelEl.value || '';
        const opt = vendSelEl.selectedOptions?.[0];
        const newName = opt?.dataset?.name || '';
        const newEmail = opt?.dataset?.email || '';
        const vendAtualNome = String(o.createdByName || o.criadoPorNome || o.vendedorNome || '');
        if (newName !== vendAtualNome) {
          vendedorPayload = {
            createdById:    newVendId || '',
            createdByName:  newName   || '',
            createdByEmail: newEmail  || '',
            criadoPorId:    newVendId || '',
            criadoPorNome:  newName   || '',
            vendedorId:     newVendId || '',
            vendedorNome:   newName   || '',
          };
        }
      }

      // ── MONTADOR (admin/gerente corrige quem montou o arranjo) ──
      // A comissao de montagem e derivada de montadorId/Nome/Email, entao
      // trocar aqui ja reatribui. Grava tambem quem trocou e quando, pra
      // diferenciar do registro automatico feito na producao.
      const montSelEl = document.getElementById('eo-montador');
      let montadorPayload = null;
      if (montSelEl) {
        const newMontId = montSelEl.value || '';
        const optM      = montSelEl.selectedOptions?.[0];
        const newNameM  = optM?.dataset?.name  || '';
        const newEmailM = optM?.dataset?.email || '';
        const montAtualNome = String(o.montadorNome || '');
        if (newNameM !== montAtualNome) {
          montadorPayload = {
            montadorId:    newMontId || '',
            montadorNome:  newNameM  || '',
            montadorEmail: newEmailM || '',
            montadorTrocadoPor: S.user?.name || S.user?.nome || '',
            montadorTrocadoEm:  new Date().toISOString(),
          };
          try { logActivity('montagem_troca', o, { de: montAtualNome || '—', para: newNameM || '—' }); } catch(_){}
        }
      }

      // ── ENTREGADOR (admin/gerente edita mesmo pos-entrega) ──
      // Quando troca driver, atualiza driverId/Name/Email/BackendId e
      // recalcula deliveryFee + total se taxa do entregador for diferente.
      const driverSelEl = document.getElementById('eo-driver');
      let driverPayload = null;
      if (driverSelEl) {
        const newDriverId = driverSelEl.value || '';
        const opt = driverSelEl.selectedOptions?.[0];
        if (newDriverId) {
          const newName = opt?.dataset?.name || '';
          const newEmail = opt?.dataset?.email || '';
          const newFee = Number(opt?.dataset?.fee || 0);
          const taxaAntiga = Number(o.deliveryFee || o.assignedDeliveryFee || 0);
          // So mexe se driver mudou (ou estava vazio)
          if (newName !== (o.driverName || '')) {
            driverPayload = {
              driverId: newDriverId,
              driverBackendId: newDriverId,
              driverName: newName,
              driverEmail: newEmail,
              deliveryFee: newFee,
              assignedDeliveryFee: newFee,
              assignedDriverName: newName,
              assignedAt: new Date().toISOString(),
            };
            // Marcia 21/dez: trocar o entregador muda só a taxa DELE; o total do
            // cliente (o que ele pagou) fica como está.
            void taxaAntiga;
          }
        } else {
          // Admin selecionou "Sem entregador" — limpa todos os campos
          if (o.driverName || o.driverId) {
            driverPayload = {
              driverId: '', driverBackendId: '', driverName: '', driverEmail: '',
              assignedDeliveryFee: 0, assignedDriverName: '',
            };
          }
        }
      }

      // ── MOTIVO + SENHA DO CANCELAMENTO ──
      // Ao mudar status PRA Cancelado (e antes nao era): motivo OBRIGATORIO
      // (selecionado) + senha de operacoes sensiveis (definida por admin/
      // gerente em Config → Sistema). Sem senha configurada, so o motivo e
      // exigido. O motivo aparece no relatorio de cancelados pra auditoria.
      const statusNovo = document.getElementById('eo-status')?.value;
      let motivoCancelamentoNovo = o.motivoCancelamento || '';
      let canceladoEmNovo = o.canceladoEm || null;
      if (statusNovo === 'Cancelado' && o.status !== 'Cancelado') {
        const num = o.orderNumber || String(o._id).slice(-5);
        const r = await window.pedirSenhaOperacao({
          titulo: `🚫 Cancelar pedido #${num}`,
          subtitulo: 'Informe o motivo e a senha para confirmar',
          pedirMotivo: true,
          corHeader: '#DC2626',
        });
        if (!r) { btn.disabled = false; return; } // abortou
        motivoCancelamentoNovo = r.motivo || 'Sem motivo informado';
        canceladoEmNovo = new Date().toISOString();
      }

      const payload={
        status:         statusNovo,
        motivoCancelamento: motivoCancelamentoNovo,
        canceladoEm:    canceladoEmNovo,
        canceladoPor:   statusNovo === 'Cancelado' ? (S.user?.name || S.user?.nome || 'admin') : (o.canceladoPor || ''),
        type:           tipoNovo,
        tipo:           tipoNovo.toLowerCase().replace('ã','a'), // 'delivery'|'retirada'|'balcao'
        pickupUnit:     tipoNovo === 'Retirada' ? pickupUnitNovo : '',
        // Preserva o modo original quando a opção neutra ("— manter —") estiver
        // selecionada (pickupPayModeNovo vazio) pra não apagar o modo salvo.
        pickupPayMode:  tipoNovo === 'Retirada' ? (pickupPayModeNovo || pickupPayModeOrig || '') : '',
        paymentStatus:  paymentStatusNovo,
        saleUnit:       saleUnitNovo,
        unidade:        unidadeNova,
        unit:           unitLabelNovo,
        destino:        unidadeNova,
        // Canal de venda (origem) — so admin altera; mantem se nao escolheu
        source:         (document.getElementById('eo-channel')?.value || o.source || undefined),
        scheduledDate:  document.getElementById('eo-date')?.value,
        scheduledPeriod:document.getElementById('eo-period')?.value,
        // Marcia (25/mai/2026): horario especifico agora tem 2 campos (de/ate)
        scheduledTime:    document.getElementById('eo-time-from')?.value || document.getElementById('eo-time')?.value || '',
        scheduledTimeEnd: document.getElementById('eo-time-to')?.value || '',
        recipient:      document.getElementById('eo-recipient')?.value?.trim(),
        // Marcia (10/jun/2026): telefone destinatario agora editavel aqui
        recipientPhone: document.getElementById('eo-recipient-phone')?.value?.trim() || '',
        identifyClient: document.getElementById('eo-identify')?.value!=='false',
        // ── ENDERECO: TODOS os campos granulares (comanda usa esses) ──
        deliveryStreet:       street,
        deliveryNumber:       number,
        deliveryComplement:   compl,
        deliveryNeighborhood: neigh,
        deliveryCity:         (tipoNovo === 'Delivery' && document.getElementById('eo-fee-city')?.value?.trim()) || city,
        deliveryReference:    refTxt,
        deliveryAddress:      addrCombined,
        // ── TAXA DE ENTREGA (zona) — entra no total; zerada se não Delivery ──
        deliveryFee:          tipoNovo === 'Delivery' ? (Number(o.deliveryFee) || 0) : 0,
        deliveryZone:         tipoNovo === 'Delivery' ? (document.getElementById('eo-fee-zone')?.value || o.deliveryZone || '') : '',
        reference:            refTxt, // compat
        isCondominium:  document.getElementById('eo-condo')?.value==='true',
        condName:       document.getElementById('eo-cond-name')?.value?.trim(),
        block:          document.getElementById('eo-block')?.value?.trim(),
        apt:            document.getElementById('eo-apt')?.value?.trim(),
        payment:        paymentFinal,
        // Pagar na entrega: como vai ser + troco (limpa se mudou de forma).
        paymentOnDelivery: podFinal,
        trocoPara:         trocoFinal,
        // Array das formas quando for múltiplo; vazio limpa um múltiplo antigo
        // que virou pagamento simples.
        paymentSplits:  paymentSplitsFinal,
        discount:       parseFloat(document.getElementById('eo-discount')?.value)||0,
        surcharge:      parseFloat(document.getElementById('eo-surcharge')?.value)||0,
        total:          parseFloat(document.getElementById('eo-total')?.value)||o.total,
        // Subtotal recalculado dos itens editados (mesma regra do modal), pra
        // o resumo do pedido (detalhes) não ficar com o subtotal antigo.
        subtotal:       (items||[]).reduce((s,it)=>s+_itLine(it),0),
        cardMessage:    document.getElementById('eo-card')?.value?.trim(),
        cardDe:         document.getElementById('eo-card-de')?.value?.trim() || '',
        cardPara:       document.getElementById('eo-card-para')?.value?.trim() || '',
        // Cartões extras (Marcia nov/2026) — só manda se o bloco existe no modal.
        ...(document.getElementById('eo-cx-list') ? { cartoesExtras: _lerCartoesExtrasModal() } : {}),
        notes:          document.getElementById('eo-notes')?.value?.trim(),
        items,
        // Driver (se admin/gerente mexeu no select)
        ...(driverPayload || {}),
        // Vendedor (se admin/gerente mexeu no select)
        ...(vendedorPayload || {}),
        // Florista da montagem (se admin/gerente mexeu no select)
        ...(montadorPayload || {}),
        // Saldo devedor da diferença de valor (item a mais num pedido já pago)
        ...(saldoDevedorPayload || {}),
        ..._extraAprov,
        // Marca que esta alteração veio do MODAL DE EDIÇÃO (conteúdo do
        // pedido), para o backend disparar o aviso à expedição do dia.
        // Não é persistido — o backend lê e remove.
        _editOrigin: 'modal',
      };

      // Marcia 09/dez: mostra o que mudou e pede confirmação antes de salvar.
      if (!(await _confirmarAlteracoesPedido(o, payload))) return;
      const escolha = await escolherNoPronto({ ...o, items: payload.items || o.items, unit: payload.unit || o.unit }, payload.status);
      if (!escolha) return;

      S._modal=''; S.loading=true; try{render();}catch(e){}
      try{
        const updated = await PUT('/orders/'+orderId, payload).catch(async()=>{
          return await PATCH('/orders/'+orderId, payload);
        });
        escolha.gravar();
        // Atualiza estado local com TODOS os campos novos + marca como editado
        const orderModified = { _totalSalvo: undefined, ...payload, ...(updated||{}), _lastEditedAt: new Date().toISOString() };
        S.orders=S.orders.map(x=>x._id===orderId?{...x,...orderModified}:x);
        // ── RESET do flag de impressao: pedido mudou → comanda precisa reimprimir ──
        // O icone na tabela volta a ficar VERMELHO (nao impresso), alertando
        // que a comanda atual nao reflete as alteracoes.
        if (S._printedComanda && S._printedComanda[orderId]) {
          delete S._printedComanda[orderId];
          try {
            localStorage.setItem('fv_printed_comanda', JSON.stringify(S._printedComanda));
          } catch(_) {}
        }
        // Mesmo pro cartao
        if (S._printedCard && S._printedCard[orderId]) {
          delete S._printedCard[orderId];
          try {
            localStorage.setItem('fv_printed_card', JSON.stringify(S._printedCard));
          } catch(_) {}
        }
        // Marcia (07/jun/2026): log detalhado da edicao com lista
        // de campos efetivamente mudados.
        try {
          const camposMudados = [];
          const fieldsToCheck = {
            status: 'status',
            type: 'tipo',
            scheduledDate: 'data entrega',
            scheduledPeriod: 'turno',
            scheduledTime: 'horario',
            recipient: 'destinatario',
            deliveryStreet: 'rua',
            deliveryNumber: 'numero',
            deliveryNeighborhood: 'bairro',
            payment: 'forma pgto',
            discount: 'desconto',
            surcharge: 'acrescimo',
            total: 'total',
            cardMessage: 'mensagem cartao',
            notes: 'observacoes',
            saleUnit: 'unidade venda',
            pickupUnit: 'unidade retirada',
            driverName: 'entregador',
          };
          for (const [k, label] of Object.entries(fieldsToCheck)) {
            const antigo = o[k];
            const novo = payload[k];
            if (novo !== undefined && String(antigo||'') !== String(novo||'')) {
              camposMudados.push(label);
            }
          }
          // Items: detecta se mudou contagem ou nomes
          if (Array.isArray(items) && items.length !== (o.items||[]).length) {
            camposMudados.push('items');
          }
          // Log de cancelamento separado se status virou Cancelado
          if (payload.status === 'Cancelado' && o.status !== 'Cancelado') {
            logActivity('cancelamento', S.orders.find(x=>x._id===orderId)||o, {
              motivo: motivoCancelamentoNovo,
              statusAntigo: o.status,
              statusNovo: 'Cancelado',
            });
          } else if (camposMudados.length > 0) {
            logActivity('edicao', S.orders.find(x=>x._id===orderId)||o, {
              campos: camposMudados,
              statusAntigo: o.status,
              statusNovo: payload.status,
            });
          }
        } catch(_) {}
        S.loading=false; render();
        toast('✅ Pedido '+o.orderNumber+' atualizado! 🖨️ Reimprima a comanda.');
      }catch(e){
        S.loading=false; render(); toast('❌ Erro ao salvar: '+(e.message||''));
      }
    });
  },0);
}

// ── 💳 REGISTRAR SINAL (pagamento parcial fora do link) — Marcia 26/out ──
// Valor recebido + forma + SENHA (sempre: é aprovação manual, mesmo no
// Balcão). Fica Aprovado com saldo devedor (pickupParcialPendente) → o
// Dashboard mostra "💰 FALTA R$ X" e o restante se registra por lá.
window.registrarSinalPedido = (orderId) => {
  const o = (S.orders || []).find(x => String(x._id) === String(orderId));
  if (!o) return toast('Pedido não encontrado', true);
  const total = Number(o.total || 0);
  const sugerido = Number(o.pickupParcialPago || 0) > 0 && Number(o.pickupParcialPago) < total ? Number(o.pickupParcialPago) : Math.round(total / 2 * 100) / 100;
  const ov = document.createElement('div');
  ov.className = 'mo';
  ov.style.zIndex = '10050';
  ov.innerHTML = `
  <div class="mo-box" style="max-width:420px;">
    <div style="background:#059669;color:#fff;padding:14px 18px;margin:-20px -20px 16px;border-radius:14px 14px 0 0;">
      <div style="font-weight:800;font-size:16px;">💳 Registrar sinal</div>
      <div style="font-size:11px;opacity:.9;margin-top:2px;">Pedido ${esc(fmtOrderNum ? fmtOrderNum(o) : (o.orderNumber || ''))} · total ${$c(total)}</div>
    </div>
    <div class="fg"><label class="fl">Valor recebido agora (R$)</label>
      <input class="fi" id="sn-valor" inputmode="decimal" value="${sugerido.toFixed(2).replace('.', ',')}"/></div>
    <div class="fg"><label class="fl">Forma</label>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">${['Pix', 'Dinheiro', 'Cartão'].map(m => `<button type="button" class="btn btn-ghost sn-met" data-met="${m}" style="flex:1;">${m}</button>`).join('')}</div></div>
    <div id="sn-resumo" style="font-size:12px;background:#F0FDF4;border-radius:8px;padding:8px 10px;margin:6px 0 12px;"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button type="button" class="btn btn-ghost" id="sn-cancel">Cancelar</button>
      <button type="button" class="btn" style="background:#059669;color:#fff;" id="sn-ok">${ehGerencia() ? 'Confirmar com senha' : 'Confirmar'}</button>
    </div>
  </div>`;
  document.body.appendChild(ov);
  let metodo = '';
  const valor = () => parseFloat(String(document.getElementById('sn-valor')?.value || '').replace(/\./g, '').replace(',', '.')) || 0;
  const resumo = () => {
    const v = valor(), falta = Math.round((total - v) * 100) / 100;
    const el = document.getElementById('sn-resumo');
    if (el) el.innerHTML = v > 0 && v < total
      ? `Recebido <b>${$c(v)}</b>${metodo ? ` no ${esc(metodo)}` : ''} · fica faltando <b style="color:#B91C1C;">${$c(falta)}</b>`
      : `<span style="color:#B91C1C;">O sinal tem que ser maior que zero e menor que o total (${$c(total)}). Se pagou tudo, aprove o pagamento normalmente.</span>`;
  };
  const fechar = () => ov.remove();
  ov.addEventListener('click', e => { if (e.target === ov) fechar(); });
  document.getElementById('sn-cancel')?.addEventListener('click', fechar);
  document.getElementById('sn-valor')?.addEventListener('input', resumo);
  ov.querySelectorAll('.sn-met').forEach(b => b.addEventListener('click', () => {
    metodo = b.dataset.met;
    ov.querySelectorAll('.sn-met').forEach(x => { const on = x.dataset.met === metodo; x.style.background = on ? '#059669' : ''; x.style.color = on ? '#fff' : ''; });
    resumo();
  }));
  resumo();
  document.getElementById('sn-ok')?.addEventListener('click', async () => {
    const v = valor();
    if (!(v > 0 && v < total)) return toast('Valor do sinal inválido', true);
    if (!metodo) return toast('Escolha a forma do sinal', true);
    // Senha SEMPRE (não usa a isenção do Balcão do aprovarComSenha).
    // Atendente: Pix/Cartão com comprovante no lugar da senha (Marcia 17/dez).
    let _extraSinal = {}, ok;
    if (!ehGerencia() && metodo !== 'Dinheiro') {
      const fr = await import('../services/formaRecebimento.js');
      ok = await fr.aprovarComComprovante(o, { titulo: '💳 Registrar sinal', valor: v, tipo: 'sinal' });
      if (ok) _extraSinal = ok;
    } else ok = await window.pedirSenhaOperacao({ titulo: '💳 Registrar sinal', subtitulo: `Confirme a senha para aprovar o sinal de ${$c(v)}`, corHeader: '#059669' });
    if (!ok) return;
    const falta = Math.round((total - v) * 100) / 100;
    const sinalManual = { valor: v, metodo, data: new Date().toISOString(), colabNome: S.user?.name || S.user?.nome || '', colabEmail: S.user?.email || '', unidade: S.user?.unit || S.user?.unidade || '' };
    const patch = { paymentStatus: 'Aprovado', pickupParcialPago: v, pickupParcialPendente: falta, pickupParcialMethod: metodo, sinalManual, ..._extraSinal };
    try {
      const updated = await PUT('/orders/' + orderId, patch);
      const i = (S.orders || []).findIndex(x => String(x._id) === String(orderId));
      if (i >= 0) S.orders[i] = { ...S.orders[i], ...patch, ...(updated && updated._id ? updated : {}) };
      invalidateCache('orders');
      try { logActivity('sinal_registrado', S.orders[i] || o); } catch (_) {}
      fechar();
      toast(`✅ Sinal de ${$c(v)} registrado — falta ${$c(falta)} (aparece no Dashboard).`);
      S._modal = ''; render();
    } catch (e) {
      toast('❌ Erro ao registrar o sinal: ' + (e.message || ''), true);
    }
  });
};
