import { S } from '../state.js';
import { estadoComanda, textoComanda } from '../services/comandaImpressa.js';
import { saldoAberto } from '../utils/valorFalta.js';
import { $c, $d, sc, ini, esc, fmtOrderNum, productImgUrl } from '../utils/formatters.js';
import { PATCH, PUT, POST } from '../services/api.js';
import { toast, searchOrders, renderOrderSearchBar } from '../utils/helpers.js';
import { expressLiberada, expressStatus } from '../services/expressStatus.js';
import { seloReentrega, aguardandoReentrega } from '../utils/taxaReentrega.js';
import { isExpress, expressTexto, expressSelo, horaExpress } from '../utils/express.js';
import { can, findColab, getColabs } from '../services/auth.js';
import { saveDriverAssignment, mergeDriverAssignments, invalidateCache } from '../services/cache.js';
import { emoji } from '../utils/formatters.js';
import { abrirRota } from './entregador.js';
import { manausDateStr as _manausDateStrSrv } from '../services/serverClock.js';
import { statsColab } from '../services/comissaoApi.js';
import { enviarFotoEntrega, gerarMiniatura, reenviarFotosPendentes } from '../utils/fotoEntrega.js';
import { filtrarPedidosParaProducao } from '../utils/unidadeRules.js';

// ── Helper: render() via dynamic import ───────────────────────
async function render(){
  const { render:r } = await import('../main.js');
  r();
}

// ── Helper: logActivity via dynamic import ────────────────────
async function logActivity(type, order){
  const mod = await import('../utils/helpers.js');
  if(typeof mod.logActivity === 'function') mod.logActivity(type, order);
}

// ── Helper: printCard via dynamic import ──────────────────────
async function printCard(orderId){
  try{
    const mod = await import('./impressao.js');
    if(typeof mod.printCard === 'function') mod.printCard(orderId);
    else console.warn('[expedicao] printCard nao exportado em impressao.js');
  }catch(e){ console.error('[expedicao] erro ao carregar printCard:', e); }
}

// ── Helper: printComanda via dynamic import ───────────────────
async function printComanda(orderId){
  try{
    const mod = await import('./impressao.js');
    if(typeof mod.printComanda === 'function') mod.printComanda(orderId);
    else console.warn('[expedicao] printComanda nao exportado em impressao.js');
  }catch(e){ console.error('[expedicao] erro ao carregar printComanda:', e); }
}

// ── Helper: sendWhatsAppDeliveryConfirm via dynamic import ────
async function sendWhatsAppDeliveryConfirm(order){
  try{
    const mod = await import('../utils/helpers.js');
    if(typeof mod.sendWhatsAppDeliveryConfirm === 'function') mod.sendWhatsAppDeliveryConfirm(order);
  }catch(e){ /* silencioso */ }
}

// ── Helpers locais (metas / atividades) ───────────────────────
function getActivities(){ return JSON.parse(localStorage.getItem('fv_activities')||'[]'); }

function getMetasPeriod(per){
  const now = new Date();
  const start = new Date();
  if(per==='dia'){
    start.setHours(0,0,0,0);
  } else if(per==='semana'){
    const day = now.getDay();
    start.setDate(now.getDate() - day);
    start.setHours(0,0,0,0);
  } else {
    start.setDate(1); start.setHours(0,0,0,0);
  }
  return start;
}

// FONTE ÚNICA (out/2026): contagens/comissão vêm do backend (/comissoes/periodo) — MESMA regra de
// RH/Relatórios/Meu Painel (exclui adicionais; retirada não conta expedição).
function getColabStats(colab){
  // Out/2026: contagens e comissão pela FUNÇÃO ÚNICA do backend (igual ao RH).
  return statsColab(colab, colab?.metas?.statsPer || colab?.metas?.expedicaoPer || 'mes');
}

function metaBar(atual, meta, label, unit=''){
  if(!meta) return '';
  const pct = Math.min(100, Math.round((atual/meta)*100));
  const cor = pct>=100?'var(--leaf)':pct>=60?'#F59E0B':'var(--red)';
  return`<div style="margin-bottom:6px;">
    <div style="display:flex;justify-content:space-between;font-size:10px;margin-bottom:2px;">
      <span>${label}</span>
      <span style="font-weight:700;color:${cor}">${atual}/${meta}${unit} <span style="color:var(--muted)">(${pct}%)</span></span>
    </div>
    <div style="height:5px;background:#E5E7EB;border-radius:3px;overflow:hidden;">
      <div style="height:100%;width:${pct}%;background:${cor};border-radius:3px;transition:width .4s;"></div>
    </div>
  </div>`;
}

// ── ENTREGADORES ─────────────────────────────────────────────
export function getEntregadores(){
  // Do backend
  const fromBackend = S.users.filter(u => u.role==='Entregador' && u.active!==false)
    .map(u => ({id: u._id, _id: u._id, name: u.name, fonte: 'backend'}));
  // Dos colaboradores locais
  const fromColabs = getColabs().filter(c => c.cargo==='Entregador' && c.active!==false)
    .map(c => ({id: c.id, _id: c.id, name: c.name, fonte: 'colab'}));
  // Junta sem duplicar pelo nome
  const names = new Set(fromBackend.map(u => u.name.trim().toLowerCase()));
  const extras = fromColabs.filter(c => !names.has(c.name.trim().toLowerCase()));
  return [...fromBackend, ...extras];
}

// ── CANCELAR EXPEDIÇÃO ─────────────────────────────────────────
// Marcia (20/05): permite reverter expedicao apos pedido ter sido
// designado a um entregador (status 'Saiu p/ entrega' ou pedido com
// driver atribuido). Volta o pedido pra 'Pronto', remove o entregador
// e limpa a taxa de entrega aplicada. Registra motivo em audit log.
export async function cancelExpedicao(orderId, motivo) {
  const order = S.orders.find(o => o._id === orderId);
  if (!order) { toast('❌ Pedido não encontrado', true); return false; }

  // Validacao: bloqueia se ja foi entregue ou cancelado
  if (order.status === 'Entregue') {
    toast('❌ Pedido já foi entregue — não dá pra cancelar a expedição', true);
    return false;
  }
  if (order.status === 'Cancelado') {
    toast('❌ Pedido está cancelado — não há expedição pra cancelar', true);
    return false;
  }
  // Se nao tem NADA de expedicao (sem driver, sem expedidor, em Aguardando)
  // avisa mas deixa prosseguir — provavelmente admin quer apenas limpar
  // qualquer rastro de expedicao parcial.
  const temAlgumExpedicao = !!(order.driverId || order.driverName || order.driverBackendId ||
                                order.assignedDriverName || order.expedidorId ||
                                order.status === 'Saiu p/ entrega');
  if (!temAlgumExpedicao) {
    const ok = window.confirm('⚠️ Este pedido não tem entregador atribuído nem está em rota. Cancelar expedição mesmo assim? (vai apenas garantir que o status seja "Pronto" e limpar campos de expedição vazios)');
    if (!ok) return false;
  }

  const motivoFinal = String(motivo || '').trim() || 'Sem motivo informado';

  // Snapshot pra rollback
  const snapshot = {
    status: order.status,
    driverId: order.driverId, driverName: order.driverName,
    driverEmail: order.driverEmail, driverBackendId: order.driverBackendId,
    deliveryFee: order.deliveryFee, total: order.total,
    assignedDeliveryFee: order.assignedDeliveryFee,
    assignedDriverName: order.assignedDriverName,
    assignedAt: order.assignedAt,
    expedidorId: order.expedidorId, expedidorNome: order.expedidorNome,
    expedidoEm: order.expedidoEm,
  };

  // Marcia 21/dez: o TOTAL é o que o cliente pagou — cancelar a expedição NUNCA
  // mexe nele. Antes tirava a taxa do entregador do total (R$ 189,90 virava
  // R$ 169,90 em pedido de frete grátis).

  const payload = {
    status: 'Pronto', // volta pro status anterior
    driverId: '', driverName: '', driverEmail: '', driverBackendId: '',
    assignedDeliveryFee: 0, assignedDriverName: '', assignedAt: null,
    // Limpa expedicao
    expedidorId: '', expedidorNome: '', expedidorEmail: '', expedidoEm: null,
    // Audit
    expedicaoCanceladaEm: new Date().toISOString(),
    expedicaoCanceladaPor: S.user?.name || S.user?.nome || 'admin',
    expedicaoCanceladaMotivo: motivoFinal,
  };

  // UI otimista
  Object.assign(order, payload);
  render();

  try {
    const updated = await PUT('/orders/' + orderId, payload).catch(async () => {
      return await PATCH('/orders/' + orderId, payload);
    });
    if (updated) {
      const i = S.orders.findIndex(o => o._id === orderId);
      if (i >= 0) S.orders[i] = { ...S.orders[i], ...updated };
    }
    toast(`🚫 Expedição cancelada — pedido voltou pra Pronto. Motivo: ${motivoFinal}`);
    render();
    return true;
  } catch (e) {
    console.error('[cancelExpedicao] erro:', e);
    // Reverte UI
    Object.assign(order, snapshot);
    render();
    toast('❌ Erro ao cancelar expedição: ' + (e.message || ''), true);
    return false;
  }
}

// Helper UI: mostra modal de confirmacao com motivo
export function confirmCancelExpedicao(orderId) {
  const order = S.orders.find(o => o._id === orderId);
  if (!order) return;
  const motivo = prompt(`🚫 Cancelar expedição do pedido #${order.orderNumber || order.numero || ''}?\n\nEntregador atual: ${order.driverName || '—'}\nTaxa aplicada: R$ ${(order.deliveryFee||0).toFixed(2)}\n\nMotivo do cancelamento:`, '');
  if (motivo === null) return; // usuario cancelou prompt
  cancelExpedicao(orderId, motivo);
}
// Expoe global pra uso inline (modal usa onclick="...")
if (typeof window !== 'undefined') window.confirmCancelExpedicao = confirmCancelExpedicao;

// ── ASSIGN DRIVER (taxa vinculada) ───────────────────────────
// Atribui um entregador ao pedido, aplicando a Taxa de Entrega configurada
// no colaborador e recalculando o total do pedido.
export async function assignDriver(orderId, driverId, opts = {}){
  const order = S.orders.find(o => o._id === orderId);
  if(!order){ toast('❌ Pedido não encontrado', true); return false; }

  // Busca entregador entre colaboradores locais (fonte da Taxa de Entrega)
  const colabs = getColabs();
  const driver = colabs.find(c =>
    (c.id === driverId || c.backendId === driverId || c._id === driverId) &&
    c.cargo === 'Entregador'
  );
  if(!driver){
    toast('❌ Entregador não encontrado', true);
    return false;
  }

  // Taxa de entrega configurada no cadastro do entregador (fallback)
  const driverRate = parseFloat(driver.metas?.valorEntrega) || 0;

  // FIX critico Marcia (30/mai/2026): a taxa que deve ser paga ao entregador
  // e a que foi LANCADA NA VENDA (PDV — pode ser central ou taxa extra).
  // Antes, sobrescreviamos pela taxa fixa do cadastro do entregador, fazendo
  // sumir extras (ex: R$30 lancado vira R$15 padrao). Agora:
  //   - Se a venda ja tem deliveryFee > 0 → respeita a taxa da venda.
  //   - Se nao tem → cai pra taxa configurada no cadastro do entregador.
  const taxaDaVenda = Number(order.deliveryFee || 0);
  const taxaFinal = taxaDaVenda > 0 ? taxaDaVenda : driverRate;
  if(taxaFinal <= 0){
    const ok = window.confirm(`⚠️ Sem taxa de entrega na venda nem no cadastro de ${driver.name}. Atribuir mesmo assim (taxa = R$ 0,00)?`);
    if(!ok) return false;
  }

  // Confirmação de troca (reatribuição)
  if(order.driverId && order.driverId !== driverId && order.driverName && order.driverName !== driver.name){
    const okReplace = window.confirm(`Trocar entregador de ${order.driverName} para ${driver.name}? A taxa permanecerá ${$c(taxaFinal)}.`);
    if(!okReplace) return false;
  }

  // Total NAO e recalculado — preserva o total que foi cobrado do cliente.
  // (Recalcular aqui substituia a taxa extra pela padrao e descontava do total.)
  const newTotal = Number(order.total || 0);

  const payload = {
    driverId: driver.backendId || driver.id,
    driverName: driver.name,
    driverEmail: driver.email || '',
    driverBackendId: driver.backendId || '',
    deliveryFee: taxaFinal,
    total: newTotal,
    // Auditoria — salva a taxa aplicada no momento da expedição
    assignedDeliveryFee: taxaFinal,
    assignedDriverName: driver.name,
    assignedAt: new Date().toISOString(),
  };

  // Snapshot pra reverter em falha
  const snapshot = {
    driverId: order.driverId, driverName: order.driverName,
    driverEmail: order.driverEmail, driverBackendId: order.driverBackendId,
    deliveryFee: order.deliveryFee, total: order.total,
    assignedDeliveryFee: order.assignedDeliveryFee,
    assignedDriverName: order.assignedDriverName,
    assignedAt: order.assignedAt,
  };
  // 1) Atualiza local IMEDIATO (UX instantanea)
  order.driverId         = payload.driverId;
  order.driverName       = payload.driverName;
  order.driverEmail      = payload.driverEmail;
  order.driverBackendId  = payload.driverBackendId;
  order.deliveryFee      = taxaFinal;
  order.total            = newTotal;
  order.assignedDeliveryFee = taxaFinal;
  order.assignedDriverName  = driver.name;
  order.assignedAt          = payload.assignedAt;
  saveDriverAssignment(orderId, {
    driverId: order.driverId,
    driverName: order.driverName,
    driverEmail: order.driverEmail,
  });
  invalidateCache('orders');
  if(!opts.skipRender) render();
  if(!opts.silent) toast(`✅ Entregador ${driver.name} atribuído. Taxa: ${$c(driverRate)} · Total atualizado`);
  // 2) Persiste em background — reverte se falhar
  try{
    await PUT('/orders/' + orderId, payload);
    return true;
  }catch(e){
    Object.assign(order, snapshot);
    if(!opts.skipRender) render();
    toast('❌ Servidor recusou — atribuicao revertida. ' + (e.message||''), true);
    return false;
  }
}

// ── RENDER EXPEDIÇÃO ─────────────────────────────────────────
export function renderExpedicao(){
  // Restaura checklist persistido em sessionStorage
  if (!S._expChecklist) {
    try { S._expChecklist = JSON.parse(sessionStorage.getItem('fv_exp_checklist') || '{}'); }
    catch(_) { S._expChecklist = {}; }
  }
  // 'Hoje' baseado no relogio do SERVIDOR (Manaus UTC-4) — neutraliza
  // device com fuso/data errado.
  const todayStrSrv = _manausDateStrSrv();
  const selectedDate = S._expDate || todayStrSrv;
  const isToday = selectedDate === todayStrSrv;

  // Filtro STRICT por unidade operacional (so quem vai produzir/entregar ve)
  const ordersOperacional = filtrarPedidosParaProducao(S.user, S.orders);

  // Pedidos prontos para expedir na data selecionada (compara YYYY-MM-DD)
  const forDate = ordersOperacional.filter(o=>{
    if(o.status==='Cancelado'||o.type==='Balcão') return false;
    if(o.type!=='Delivery'&&o.type!=='Retirada') return false;
    if(!o.scheduledDate) return isToday;
    const dStr = String(o.scheduledDate).substring(0, 10);
    return dStr === selectedDate;
  });

  const emProducao = forDate.filter(o=>['Aguardando','Em preparo'].includes(o.status));
  const prontos0All = forDate.filter(o=>o.status==='Pronto');
  // Reentrega aguardando o pagamento da taxa: fica FORA da fila de expedir até
  // a reentrega ser aprovada (Marcia out/2026). Aparece numa seção própria pra
  // a expedição/gerência confirmar o pagamento — aí volta pra fila.
  const reentregaHold = prontos0All.filter(aguardandoReentrega);
  const prontos0 = prontos0All.filter(o => !aguardandoReentrega(o));
  const emRota0 = forDate.filter(o=>o.status==='Saiu p/ entrega');
  // Busca por numero, nome ou telefone
  const prontos = searchOrders(prontos0, S._orderSearch);
  const emRota  = searchOrders(emRota0,  S._orderSearch);
  const entregadores = getEntregadores();

  // Meta de expedicao do colaborador logado
  const colabLogadoExp = findColab(S.user?.email||S.user?._id||'');
  const mtExp = colabLogadoExp?.metas?.expedicaoQtd||0;
  const statsExp = mtExp ? getColabStats(colabLogadoExp) : null;
  const metaExpPanel = (mtExp && statsExp) ? `
<div style="background:linear-gradient(135deg,#F0FDF4,#fff);border:1px solid #86EFAC;border-radius:var(--rl);padding:12px 14px;margin-bottom:12px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
  <div style="font-size:28px">📦</div>
  <div style="flex:1;min-width:160px;">
    <div style="font-weight:700;font-size:13px;margin-bottom:4px;">Minha Meta de Expedição — ${colabLogadoExp.metas.expedicaoPer||'dia'}</div>
    ${metaBar(statsExp.expedicoes, mtExp, '')}
    <div style="font-size:11px;color:var(--muted);margin-top:2px;">${statsExp.expedicoes} expedidos de ${mtExp} · ${Math.round(statsExp.expedicoes/mtExp*100)}%</div>
  </div>
  ${statsExp.expedicoes>=mtExp?`<span style="font-size:22px" title="Meta batida!">🏆</span>`:''}
</div>` : '';

  const _autoPrintLig = (()=>{ try { return localStorage.getItem('fv_autoprint_exped')==='1'; } catch(_){ return false; } })();
  const _exOn = expressLiberada(), _exSt = expressStatus();
  return`
${metaExpPanel}
<div class="card" style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;border:2px solid ${_exOn?'#7C3AED':'#E2E8F0'};background:${_exOn?'#F5F3FF':'#fff'};">
  <div><div style="font-weight:900;font-size:14px;color:${_exOn?'#5B21B6':'#334155'};">⚡ Entrega Express ${_exOn?'LIBERADA':'pausada'}</div>
    <div style="font-size:11.5px;color:var(--muted);">${_exOn?'O PDV está oferecendo entrega em até 2h após o pagamento.':'O PDV não oferece Express enquanto estiver pausada.'}${_exSt?.por?` · ${_exSt.por}${_exSt.em?' às '+new Date(_exSt.em).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Manaus'}):''}`:''}</div></div>
  <button type="button" class="btn ${_exOn?'btn-ghost':'btn-primary'}" onclick="fvAlternarExpress()">${_exOn?'⏸️ Desativar entrega Express':'⚡ Ativar entrega Express'}</button>
</div>
<div class="g4" style="margin-bottom:16px;">
  <div class="mc leaf"><div class="mc-label">Prontos p/ Saída</div><div class="mc-val">${prontos.length}</div></div>
  <div class="mc gold"><div class="mc-label">Em Rota</div><div class="mc-val">${emRota.length}</div></div>
  <div class="mc rose"><div class="mc-label">Entregues Hoje</div><div class="mc-val">${S.orders.filter(o=>o.status==='Entregue'&&new Date(o.createdAt).toDateString()===new Date().toDateString()).length}</div></div>
  <div class="mc purple"><div class="mc-label">Entregadores</div><div class="mc-val">${entregadores.length}</div></div>
</div>

<div class="card" style="margin-bottom:14px;">
  <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
    <button class="btn btn-sm ${isToday?'btn-primary':'btn-ghost'}" id="btn-exp-today">📅 Hoje</button>
    <input type="date" class="fi" id="exp-date-picker" value="${selectedDate}" style="width:160px;"/>
    ${renderOrderSearchBar('Buscar pedido, cliente ou telefone...')}
    <button class="btn btn-ghost btn-sm" id="btn-rel-orders">🔄 Atualizar</button>
    <button class="btn btn-sm ${_autoPrintLig?'btn-primary':'btn-ghost'}" id="btn-autoprint-exped"
      title="Quando LIGADA, imprime a comanda automaticamente assim que um pedido de ENTREGA agendado para HOJE tem o pagamento aprovado. Vale só neste computador.">
      🖨️ Auto-impressão: ${_autoPrintLig?'LIGADA':'desligada'}
    </button>
<!-- Painel de Delivery desativado (Marcia jul/2026) -->
  </div>
  ${_autoPrintLig?`<div style="margin-top:8px;font-size:11px;color:#065F46;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:8px;padding:6px 10px;">
     ✅ Auto-impressão ligada neste PC — comandas de ENTREGA de hoje saem sozinhas ao aprovar o pagamento.
     Funciona <b>mesmo navegando por outros módulos</b> (só precisa continuar logada neste PC).
     <b>Para sair direto na impressora</b> (sem caixa de diálogo), o Chrome precisa estar no modo <code>--kiosk-printing</code>.
  </div>`:''}
</div>

${forDate.length===0?`
<div class="empty card">
  <div class="empty-icon">📤</div>
  <p>Nenhuma entrega ${isToday?'para hoje':'para '+$d(selectedDate)}</p>
</div>`:`

${emProducao.length>0?`
<div class="alert al-warn" style="margin-bottom:14px;">
  ⚠️ <strong>${emProducao.length} pedido(s) ainda em produção</strong> para ${isToday?'hoje':$d(selectedDate)}:
  ${emProducao.map(o=>`<span style="margin-left:8px;font-weight:600">${fmtOrderNum(o)}</span>`).join('')}
</div>`:''}

${reentregaHold.length>0?`
<div class="card" style="border:2px solid #F59E0B;background:#FFFBEB;margin-bottom:14px;">
  <div class="card-title" style="color:#92400E;">⏳ Aguardando pagamento da reentrega <span class="notif" style="background:#F59E0B;">${reentregaHold.length}</span></div>
  <div style="font-size:11.5px;color:#92400E;margin-bottom:10px;">Só entram na fila de <strong>Prontos para Expedir</strong> depois que o pagamento da taxa da reentrega for confirmado.</div>
  ${reentregaHold.map(o=>`
  <div style="background:#fff;border:1px solid #FDE68A;border-radius:var(--r);padding:12px;margin-bottom:8px;">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
      <span style="font-weight:700;color:var(--rose);font-size:15px;">${fmtOrderNum(o)}</span>
      <span class="tag t-gold">${esc(o.scheduledPeriod||'—')}${o.scheduledTime?' · '+esc(o.scheduledTime):''}</span>
    </div>
    <div style="font-size:12px;color:#334155;margin-bottom:6px;">${esc(o.clientName||o.recipient||'—')}${(o.deliveryNeighborhood||o.deliveryZone)?' · '+esc(o.deliveryNeighborhood||o.deliveryZone):''}</div>
    ${seloReentrega(o, true)}
  </div>`).join('')}
</div>`:''}

<div class="g2">
  <div>
    <div class="card">
      <div class="card-title">📦 Prontos para Expedir
        <span class="notif">${prontos.length}</span>
      </div>
      ${prontos.length===0?`<div class="empty"><p>Nenhum pedido pronto</p></div>`:''}
      ${prontos.map(o=>`
      <div style="background:${isExpress(o)?'#F5F3FF':'var(--leaf-l)'};border-radius:var(--r);padding:14px;margin-bottom:10px;border:${isExpress(o)?'2px solid #7C3AED':'1px solid rgba(45,106,79,.2)'};">
        ${isExpress(o)?`<div style="background:#7C3AED;color:#fff;border-radius:8px;padding:5px 10px;font-weight:900;font-size:13px;margin-bottom:8px;">${expressTexto(o).toUpperCase()}</div>`:''}
        ${seloReentrega(o, true) ? `<div style="margin-bottom:8px;">${seloReentrega(o, true)}</div>` : ''}
        ${saldoAberto(o) > 0 ? `<div style="background:#FEE2E2;border:1.5px solid #DC2626;border-radius:6px;padding:6px 10px;font-size:12px;font-weight:900;color:#7F1D1D;margin:0 0 8px 0;">💰 FALTA COBRAR: ${$c(saldoAberto(o))}</div>` : ''}
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="font-weight:700;color:var(--rose);font-size:15px">${fmtOrderNum(o)}</span>
            ${o.isPriority?`<span class="tag t-red">🔴 PRIORIDADE</span>`:''}
          </div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;">
            ${isExpress(o) ? expressSelo(o) : `<span class="tag t-gold">${o.scheduledPeriod||'—'}</span>`}
            ${o.scheduledTime?`<span class="tag t-blue">🕐 ${o.scheduledTime}</span>`:''}
          </div>
        </div>

        <div style="font-size:13px;font-weight:600;margin-bottom:4px">${o.client?.name||o.clientName||'—'}</div>
        ${o.recipient?`<div style="font-size:12px;color:var(--muted)">👤 Para: ${o.recipient}</div>`:''}
        <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">📍 ${o.deliveryAddress||'Retirada'}</div>

        <!-- CHECKLIST DE PRODUTOS (obrigatorio antes de expedir) -->
        ${(() => {
          const checked = (S._expChecklist?.[o._id]) || {};
          const total = (o.items||[]).length;
          const okCount = Object.values(checked).filter(Boolean).length;
          const allChecked = okCount === total && total > 0;
          return `<div style="background:rgba(255,255,255,.6);border:1px dashed ${allChecked?'var(--leaf)':'var(--rose)'};border-radius:8px;padding:6px 10px;margin-bottom:6px;font-size:11px;font-weight:700;color:${allChecked?'var(--leaf)':'var(--rose)'};display:flex;align-items:center;gap:6px;">
            ${allChecked?'✅':'☐'} Conferência: ${okCount}/${total} ${allChecked?'— Pronto para expedir!':'(marque cada item ao conferir)'}
          </div>`;
        })()}
        <div style="margin-bottom:10px;">
          ${(o.items||[]).map((i, idx)=>{
            const prod=S.products.find(p=>p._id===i.product||p.name===i.name);
            const isChecked = !!(S._expChecklist?.[o._id]?.[idx]);
            return`<div style="display:flex;align-items:center;gap:10px;padding:8px;background:${isChecked?'var(--leaf-l)':'var(--cream)'};border-radius:var(--r);margin-bottom:6px;border:1px solid ${isChecked?'rgba(45,106,79,.3)':'transparent'};transition:all .2s;">
              <label style="cursor:pointer;display:flex;align-items:center;flex-shrink:0;">
                <input type="checkbox" data-exp-check="${o._id}|${idx}" ${isChecked?'checked':''}
                  style="width:22px;height:22px;cursor:pointer;accent-color:var(--leaf);"/>
              </label>
              ${(() => {
                const imgUrl = productImgUrl(prod || i.product);
                return imgUrl
                  ? `<img src="${imgUrl}" loading="lazy" decoding="async" fetchpriority="high" style="width:52px;height:52px;border-radius:8px;object-fit:cover;flex-shrink:0;border:1px solid var(--border)" onerror="this.outerHTML='<div style=\\'width:52px;height:52px;border-radius:8px;background:var(--rose-l);display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0\\'>🌸</div>'"/>`
                  : `<div style="width:52px;height:52px;border-radius:8px;background:var(--rose-l);display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0">${emoji(prod?.category||'')}</div>`;
              })()}
              <div style="flex:1;${isChecked?'text-decoration:line-through;opacity:.6;':''}">
                <div style="font-size:13px;font-weight:600">${i.qty}x ${i.name}</div>
                ${prod?.productionNotes?`<div style="font-size:11px;color:var(--muted)">${prod.productionNotes}</div>`:''}
              </div>
            </div>`;
          }).join('')}
        </div>

        ${o.cardMessage?`
        <div style="background:var(--petal);border-radius:var(--r);padding:10px 12px;margin-bottom:10px;border-left:3px solid var(--rose);">
          <div style="font-size:10px;color:var(--rose);font-weight:600;text-transform:uppercase;letter-spacing:1px;margin-bottom:4px">💌 Mensagem do Cartão</div>
          <div style="font-size:12px;font-style:italic;color:var(--ink2)">"${o.cardMessage}"</div>
          ${o.identifyClient!==false?`<div style="font-size:10px;color:var(--muted);margin-top:4px">✅ Identificar remetente: ${o.client?.name||o.clientName||'—'}</div>`:`<div style="font-size:10px;color:var(--muted);margin-top:4px">👤 Envio anônimo</div>`}
        </div>`:''}

        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
          <button class="btn btn-sm ${S._printedCard?.[o._id]?'btn-green':'btn-outline'}"
            data-print-card="${o._id}"
            title="Imprimir Cartão"
            style="display:flex;align-items:center;gap:4px;">
            🖨️ Cartão ${S._printedCard?.[o._id]?'<span style=\"font-size:10px\">(✅ Impresso)</span>':''}
          </button>
          <button class="btn btn-sm ${estadoComanda(o)==='ok'?'btn-green':'btn-outline'}"
            data-print-comanda="${o._id}"
            title="${esc(textoComanda(o))}"
            style="display:flex;align-items:center;gap:4px;${estadoComanda(o)==='mudou'?'background:#FACC15;color:#422006;border-color:#CA8A04;':''}">
            🖨️ Comanda ${({ok:'<span style="font-size:10px">(✅ Impresso)</span>',mudou:'<span style="font-size:10px">(editado, reimprimir)</span>'})[estadoComanda(o)]||''}
          </button>
        </div>

        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <select class="fi" id="exp-driver-${o._id}" style="flex:1;min-width:160px;padding:6px 10px;font-size:12px;">
            <option value="">⚠️ Escolher entregador *</option>
            ${entregadores.map(u=>`<option value="${u.id}" data-name="${u.name}" ${(o.driverId===u.id || o.driverBackendId===u.id || o.driverName===u.name)?'selected':''}>${u.name}${u.fonte==='colab'?' 📋':''}</option>`).join('')}
          </select>
          ${(() => {
            const checked = (S._expChecklist?.[o._id]) || {};
            const total = (o.items||[]).length;
            const okCount = Object.values(checked).filter(Boolean).length;
            const allChecked = okCount === total && total > 0;
            return `<button class="btn btn-primary btn-sm" data-expedir="${o._id}"
              ${allChecked?'':'disabled'}
              title="${allChecked?'Pronto para expedir':'Marque todos os itens conferidos para expedir'}"
              style="${allChecked?'':'opacity:.4;cursor:not-allowed;'}">🚚 Expedir</button>`;
          })()}
        </div>
      </div>`).join('')}
    </div>
  </div>

  <div>
    <div class="card">
      <div class="card-title">🚚 Em Rota
        <span class="notif">${emRota.length}</span>
      </div>
      ${emRota.length===0?`<div class="empty"><p>Nenhum pedido em rota</p></div>`:''}
      ${(()=>{
        // Agrupa por entregador para permitir ordenação por grupo
        const byDriver = {};
        emRota.forEach(o => {
          const k = o.driverId || o.driverName || 'sem';
          if(!byDriver[k]) byDriver[k] = { name: o.driverName||'Sem entregador', driverId:o.driverId||'', orders: [] };
          byDriver[k].orders.push(o);
        });
        // Ordena cada grupo pela deliveryOrder existente
        Object.values(byDriver).forEach(g => {
          g.orders.sort((a,b) => {
            const oa = (typeof a.deliveryOrder === 'number') ? a.deliveryOrder : 999;
            const ob = (typeof b.deliveryOrder === 'number') ? b.deliveryOrder : 999;
            return oa - ob;
          });
        });

        return Object.values(byDriver).map(g => {
          const driverKey = g.driverId || g.name;
          return `
        <div style="background:#FAF5FF;border:1px solid rgba(124,58,237,.25);border-radius:10px;padding:10px;margin-bottom:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
            <div style="font-weight:700;color:#5B21B6;font-size:13px;">🚚 ${g.name}
              <span style="font-weight:400;color:var(--muted);margin-left:6px;font-size:11px;">${g.orders.length} entrega(s)</span>
            </div>
            ${g.orders.length > 1 ? `
            <div style="display:flex;gap:4px;">
              <button class="btn btn-ghost btn-xs" data-sort-time="${driverKey}" title="Ordenar por horário de entrega (mais cedo primeiro)" style="padding:4px 8px;font-size:10px;background:#fff;border:1px solid var(--border);">
                ⏰ Por horário
              </button>
              <button class="btn btn-ghost btn-xs" data-sort-route="${driverKey}" title="Ordenar por proximidade (rota otimizada)" style="padding:4px 8px;font-size:10px;background:#fff;border:1px solid var(--border);">
                📍 Por rota
              </button>
            </div>` : ''}
          </div>
          ${g.orders.map((o, idx) => `
          <div class="rota-card" draggable="true" data-driver-key="${driverKey}" data-order-id="${o._id}" data-rota-idx="${idx}"
            style="background:${isExpress(o)?'#EDE9FE':'var(--purple-l)'};border-radius:var(--r);padding:12px;margin-bottom:8px;border:${isExpress(o)?'2px solid #7C3AED':'1px solid rgba(124,58,237,.2)'};position:relative;cursor:grab;transition:all .15s;">
            <div title="Arraste para reordenar" style="position:absolute;right:8px;top:8px;color:#9CA3AF;font-size:14px;cursor:grab;user-select:none;">⠿</div>
            <div style="position:absolute;left:-8px;top:-8px;background:#5B21B6;color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;box-shadow:0 2px 6px rgba(124,58,237,.35);">${idx+1}</div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;flex-wrap:wrap;gap:6px;margin-left:24px;">
              <span style="font-weight:700;color:var(--rose)">${fmtOrderNum(o)}</span>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                ${isExpress(o) ? expressSelo(o) : o.scheduledTime?`<span style="background:#059669;color:#fff;border-radius:20px;padding:2px 10px;font-size:11px;font-weight:700;">⏰ ${o.scheduledTime}</span>`:`<span style="background:#D97706;color:#fff;border-radius:20px;padding:2px 10px;font-size:11px;font-weight:700;">${o.scheduledPeriod||'—'}</span>`}
                ${(o.assignedDeliveryFee||o.deliveryFee)?`<span style="background:var(--leaf-l);color:var(--leaf);border:1px solid rgba(34,197,94,.3);border-radius:20px;padding:2px 10px;font-size:11px;font-weight:700;">\uD83D\uDCB0 ${$c(o.assignedDeliveryFee||o.deliveryFee)}</span>`:''}
              </div>
            </div>
            <div style="font-size:12px;font-weight:500;margin-left:24px;">${o.client?.name||o.clientName||'—'}</div>
            ${o.recipient?`<div style="font-size:11px;color:var(--muted);margin-left:24px;">Para: ${o.recipient}</div>`:''}
            <div style="font-size:11px;color:var(--muted);margin-bottom:8px;margin-left:24px;">📍 ${o.deliveryAddress||'—'}</div>
            <div style="font-size:11px;margin-bottom:8px;margin-left:24px;"><strong>Itens:</strong> ${(o.items||[]).map(i=>`${i.qty}x ${i.name}`).join(', ')}</div>
        ${saldoAberto(o) > 0 ? `<div style="background:#FEE2E2;border:1.5px solid #DC2626;border-radius:6px;padding:6px 10px;font-size:12px;font-weight:900;color:#7F1D1D;margin:0 0 8px 24px;">💰 FALTA COBRAR: ${$c(saldoAberto(o))}</div>` : ''}
            ${o.payment==='Pagar na Entrega' && !saldoAberto(o)?`<div style="background:var(--gold-l);border-radius:6px;padding:6px 10px;font-size:11px;font-weight:700;color:var(--gold);margin-bottom:8px;margin-left:24px;">💰 COBRAR: ${$c(o.total)} — ${o.paymentOnDelivery||'Ver forma'}</div>`:''}
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-left:24px;">
              <button class="btn btn-green btn-sm" data-open-confirm="${o._id}">✅ Confirmar</button>
              <button class="btn btn-blue btn-sm" data-rota="${o._id}" style="background:#1E40AF;color:#fff;padding:8px 12px;border:none;border-radius:8px;font-weight:700;font-size:12px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;">🗺️ Rota</button>
              <button data-reentrega="${o._id}" class="btn btn-ghost btn-xs" style="color:var(--gold);border:1px solid var(--gold);">🔄 Reentrega</button>
              ${seloReentrega(o, true)}
              <button onclick="window.confirmCancelExpedicao('${o._id}')" class="btn btn-ghost btn-xs" style="color:#92400E;border:1px solid #F59E0B;" title="Cancelar expedição e voltar pedido pra Pronto">🚫 Cancelar Expedição</button>
            </div>
          </div>`).join('')}
        </div>`;
        }).join('');
      })()}
    </div>
  </div>
</div>`}`;
}


// ── MODAL CONFIRMAR ENTREGA ────────────────────────────────────
// ── ORDENAR ENTREGAS DE UM ENTREGADOR ────────────────────────
// mode: 'time' = horário crescente | 'route' = ordem de proximidade
export async function ordenarEntregas(driverKey, mode){
  const pedidos = S.orders.filter(o => {
    if(o.status !== 'Saiu p/ entrega') return false;
    return (o.driverId === driverKey) || (o.driverName === driverKey);
  });
  if(pedidos.length < 2){ toast('Poucos pedidos para ordenar'); return; }

  let ordered;
  if(mode === 'time'){
    // Ordena por turno (Manhã → Tarde → Noite) + horário específico
    const periodWeight = {'Manhã':0,'Manha':0,'Tarde':1,'Noite':2};
    ordered = [...pedidos].sort((a,b) => {
      const pa = isExpress(a) ? -1 : (periodWeight[a.scheduledPeriod] ?? 99);
      const pb = isExpress(b) ? -1 : (periodWeight[b.scheduledPeriod] ?? 99);
      if(pa !== pb) return pa - pb;
      const ta = a.scheduledTime || '99:99';
      const tb = b.scheduledTime || '99:99';
      return ta.localeCompare(tb);
    });
  } else if(mode === 'route'){
    // Ordem de proximidade (nearest-neighbor a partir de Novo Aleixo)
    // Agrupa por bairro — pedidos do mesmo bairro ficam juntos
    // Ordem de bairros: alfabética como aproximação simples
    const byNeighborhood = {};
    pedidos.forEach(o => {
      const n = (o.deliveryNeighborhood || 'ZZ_Outros').toLowerCase();
      if(!byNeighborhood[n]) byNeighborhood[n] = [];
      byNeighborhood[n].push(o);
    });
    const neighOrder = Object.keys(byNeighborhood).sort();
    ordered = [];
    neighOrder.forEach(n => {
      // Dentro do bairro: ordena por horário também
      const group = byNeighborhood[n].sort((a,b) => {
        const ta = a.scheduledTime || '99:99';
        const tb = b.scheduledTime || '99:99';
        return ta.localeCompare(tb);
      });
      ordered.push(...group);
    });
  } else { return; }

  // Persiste a nova ordem (deliveryOrder) para cada pedido
  toast('⏳ Salvando nova ordem...');
  try{
    const { PUT } = await import('../services/api.js');
    for(let i = 0; i < ordered.length; i++){
      const o = ordered[i];
      o.deliveryOrder = i + 1;
      S.orders = S.orders.map(x => x._id === o._id ? {...x, deliveryOrder: i+1} : x);
      PUT('/orders/'+o._id, { deliveryOrder: i+1 }).catch(()=>{});
    }
    const { render } = await import('../main.js');
    render();
    toast(mode === 'time' ? '⏰ Ordenado por horário!' : '📍 Ordenado por rota!');
  }catch(e){
    toast('❌ Erro ao salvar ordem: '+(e.message||''), true);
  }
}

export async function showConfirmDeliveryModal(orderId){
  // Foto de entrega que ficou presa no aparelho (sem internet) — tenta de novo.
  reenviarFotosPendentes().catch(() => {});
  const o = S.orders.find(x=>x._id===orderId);
  if(!o) return;
  const isPagarEntrega = (o.payment === 'Pagar na Entrega');
  const trocoInfo = (isPagarEntrega && o.paymentOnDelivery==='Dinheiro' && o.trocoPara && parseFloat(o.trocoPara) > (o.total||0))
    ? ` · Troco p/ R$ ${parseFloat(o.trocoPara).toFixed(2).replace('.',',')} (levar R$ ${(parseFloat(o.trocoPara)-(o.total||0)).toFixed(2).replace('.',',')})`
    : '';

  S._modal=`<div class="mo" id="mo"><div class="mo-box" style="max-width:480px;" onclick="event.stopPropagation()">
  <div class="mo-title">✅ Confirmar Entrega — ${fmtOrderNum(o)}</div>

  <div style="background:var(--cream);border-radius:var(--r);padding:12px;margin-bottom:14px;font-size:12px;">
    <div style="font-weight:600;margin-bottom:4px;">📦 ${(o.items||[]).map(i=>`${i.qty}x ${i.name}`).join(', ')}</div>
    <div style="color:var(--muted);">👤 Para: ${o.recipient||o.client?.name||o.clientName||'—'}</div>
    <div style="color:var(--muted);">📍 ${o.deliveryAddress||'—'}</div>
    ${saldoAberto(o) > 0 ? `<div style="color:#B91C1C;font-weight:800;margin-top:6px;">💰 Falta o cliente pagar ${$c(saldoAberto(o))}</div>` : ''}
    ${isPagarEntrega?`<div style="color:var(--gold);font-weight:600;margin-top:6px;">💰 Cobrar ${$c(o.total)} — ${o.paymentOnDelivery||'Verificar forma'}${trocoInfo}</div>`:''}
  </div>

  ${isPagarEntrega?`
  <div style="background:#FFF8E1;border:2px solid #F59E0B;border-radius:12px;padding:14px;margin-bottom:14px;">
    <div style="font-size:11px;font-weight:700;color:#92400E;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">💳 Status do Pagamento</div>
    <label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;padding:8px;background:#fff;border-radius:8px;border:2px solid #E5E7EB;transition:all .15s;" id="conf-pay-lbl">
      <input type="checkbox" id="conf-pay-received" style="width:20px;height:20px;margin-top:2px;cursor:pointer;accent-color:#059669;"/>
      <div>
        <div style="font-size:13px;font-weight:700;color:#065F46;">✅ Recebi o pagamento do cliente</div>
        <div style="font-size:11px;color:#6B7280;margin-top:2px;">Obrigatório para finalizar — valor: <strong>${$c(o.total)}</strong></div>
      </div>
    </label>
  </div>`:''}

  <div class="fg">
    <label class="fl">Quem recebeu? <span style="color:var(--red)">*</span></label>
    <input class="fi" id="conf-receiver" placeholder="Nome de quem assinou / recebeu o pedido" autocomplete="off"/>
    <div style="font-size:10px;color:var(--muted);margin-top:3px;">Obrigatório — anote o nome de quem recebeu na porta</div>
  </div>

  <div class="fg">
    <label class="fl">📷 Foto da entrega <span style="font-size:10px;color:var(--muted)">(opcional)</span></label>
    <div style="background:#FEF3C7;border:1px solid #F59E0B;border-radius:8px;padding:8px 10px;margin-bottom:8px;font-size:12px;color:#78350F;line-height:1.35;">
      ⭐ <b>Lembre-se:</b> tire a foto da <b>pessoa recebendo o produto, com o rosto aparecendo</b>. Isso te ajuda a cumprir uma missão das Estrelas! 📸😊
    </div>
    <div style="border:2px dashed var(--border);border-radius:var(--r);padding:16px;text-align:center;cursor:pointer;transition:all .2s;" id="photo-drop-zone" onclick="document.getElementById('conf-photo-input').click()">
      <div id="photo-preview-wrap">
        <div style="font-size:28px;margin-bottom:6px;">📷</div>
        <div style="font-size:13px;font-weight:600;color:var(--ink);">Tirar foto ou escolher da galeria</div>
        <div style="font-size:11px;color:var(--muted);margin-top:4px;">Toque aqui — você poderá escolher câmera ou fotos do celular</div>
      </div>
    </div>
    <input type="file" id="conf-photo-input" accept="image/*" style="display:none"/>
  </div>

  <div class="mo-foot">
    <button class="btn btn-green" id="btn-do-confirm" style="flex:1;justify-content:center;padding:11px;font-size:14px;">
      ✅ Confirmar Entrega
    </button>
    <button class="btn btn-ghost" id="btn-mo-close">Cancelar</button>
  </div>
  </div></div>`;
  await render();

  // Destaque visual do checkbox de pagamento
  const payChk = document.getElementById('conf-pay-received');
  const payLbl = document.getElementById('conf-pay-lbl');
  if(payChk && payLbl){
    payChk.addEventListener('change', ()=>{
      if(payChk.checked){
        payLbl.style.borderColor = '#16A34A';
        payLbl.style.background = '#F0FDF4';
      } else {
        payLbl.style.borderColor = '#E5E7EB';
        payLbl.style.background = '#fff';
      }
    });
  }

  document.getElementById('btn-mo-close')?.addEventListener('click',()=>{S._modal='';render();});

  // Preview + COMPRESSAO da foto.
  // Antes: lia foto crua via FileReader (5-15MB) e jogava no DOM como
  // dataURL. Travava o celular e o upload depois falhava.
  // Agora: carrega na <img>, desenha em canvas reduzido a 1280px no
  // maior lado, exporta como JPEG q=0.72 → tipicamente 150-400KB.
  let photoBase64 = '';
  document.getElementById('conf-photo-input')?.addEventListener('change',e=>{
    const file = e.target.files?.[0];
    if(!file) return;
    const wrap = document.getElementById('photo-preview-wrap');
    const zone = document.getElementById('photo-drop-zone');
    // Indicador de processamento
    if(wrap) wrap.innerHTML = `<div style="font-size:28px;margin-bottom:6px;">⏳</div>
      <div style="font-size:12px;color:var(--muted);">Processando foto...</div>`;

    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const MAX = 1280;
        let w = img.naturalWidth, h = img.naturalHeight;
        if (w > h && w > MAX) { h = Math.round(h * MAX / w); w = MAX; }
        else if (h >= w && h > MAX) { w = Math.round(w * MAX / h); h = MAX; }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        photoBase64 = canvas.toDataURL('image/jpeg', 0.72);
        URL.revokeObjectURL(url);

        // Mostra preview
        const sizeKB = Math.round(photoBase64.length * 0.75 / 1024); // base64 ~75% do tamanho real
        if (wrap) wrap.innerHTML = `<img src="${photoBase64}" style="max-width:100%;max-height:200px;border-radius:8px;object-fit:contain;"/>
          <div style="font-size:11px;color:var(--leaf);margin-top:6px;">✅ Foto adicionada (${sizeKB} KB) — toque para trocar</div>`;
        if (zone) { zone.style.borderColor = 'var(--leaf)'; zone.style.background = 'var(--leaf-l)'; }
      } catch(err) {
        console.error('[confirmDelivery] erro processando foto:', err);
        if (wrap) wrap.innerHTML = `<div style="font-size:28px;margin-bottom:6px;">❌</div>
          <div style="font-size:12px;color:var(--red);">Erro ao processar foto. Tente outra.</div>`;
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      if (wrap) wrap.innerHTML = `<div style="font-size:28px;margin-bottom:6px;">❌</div>
        <div style="font-size:12px;color:var(--red);">Não foi possível ler esta foto. Tente outra.</div>`;
    };
    img.src = url;
  });

  // Confirmar
  // Marcia (10/jun/2026): refatorado pra ser BULLETPROOF — David relatou
  // que clicava e nao acontecia nada. Causas possiveis:
  //  (1) advanceOrder advance +1 status — se order ja era 'Pronto', virava
  //      'Saiu p/ entrega' em vez de 'Entregue' (silencioso pro user)
  //  (2) document.getElementById('conf-receiver').style sem ?. → null deref
  //  (3) localStorage cheio → setItem throw silencioso
  //  (4) S.user.name null → throw silencioso
  //  (5) await import falhou (rede) → silencioso
  // Agora: try/catch global + PATCH DIRETO pra 'Entregue' (sem advance) +
  // logs explicitos em cada step + toast claro se algo der errado.
  const btnConfirm = document.getElementById('btn-do-confirm');
  if (btnConfirm) {
    btnConfirm.addEventListener('click', async () => {
      console.log('[confirmDelivery] click registrado pra pedido', orderId);
      try {
        const recvEl = document.getElementById('conf-receiver');
        const receiver = recvEl?.value?.trim();
        if (!receiver) {
          if (recvEl) { recvEl.style.borderColor = 'var(--red)'; try { recvEl.focus(); } catch(_){} }
          toast('❌ Informe quem recebeu o pedido', true);
          return;
        }

        const payChk = document.getElementById('conf-pay-received');
        const payReceived = !!payChk?.checked;

        if (isPagarEntrega && !payReceived) {
          const lbl = document.getElementById('conf-pay-lbl');
          if (lbl) {
            lbl.style.borderColor = '#DC2626';
            lbl.style.background = '#FEF2F2';
            try { lbl.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch(_){}
          }
          toast(`❌ Só é possível finalizar após confirmar o recebimento de ${$c(o.total)}`, true);
          return;
        }

        // Indicador visual: botao desabilita + texto muda
        btnConfirm.disabled = true;
        const originalLabel = btnConfirm.innerHTML;
        btnConfirm.innerHTML = '⏳ Finalizando entrega...';

        // Salva confirmacao localmente (best-effort)
        try {
          const confirmations = JSON.parse(localStorage.getItem('fv_deliveries') || '{}');
          confirmations[orderId] = {
            receiver,
            photo: photoBase64 || null,
            confirmedAt: new Date().toISOString(),
            confirmedBy: (S.user?.name || S.user?.nome || 'colab'),
            paymentReceived: !!payReceived,
          };
          localStorage.setItem('fv_deliveries', JSON.stringify(confirmations));
        } catch (e) {
          console.warn('[confirmDelivery] localStorage falhou (segue):', e?.message);
        }

        // Atualiza paymentStatus ANTES de marcar Entregue (se aplicavel)
        if (isPagarEntrega && payReceived) {
          try {
            const { PUT } = await import('../services/api.js');
            await PUT('/orders/' + orderId, { paymentStatus: 'Pago na Entrega' });
            S.orders = S.orders.map(x => x._id === orderId ? { ...x, paymentStatus: 'Pago na Entrega' } : x);
            try {
              const { registrarReceitaVenda } = await import('./financeiro.js');
              const oUpdated = S.orders.find(x => x._id === orderId);
              if (oUpdated) registrarReceitaVenda(oUpdated);
            } catch(e) { console.warn('[confirmDelivery] receita falhou:', e?.message); }
          } catch (e) {
            console.error('[confirmDelivery] update paymentStatus falhou:', e?.message);
            // Nao bloqueia o fluxo — segue pra marcar como Entregue
          }
        }

        // PATCH DIRETO pra 'Entregue' (sem usar advanceOrder que avanca +1)
        try {
          const { PATCH } = await import('../services/api.js');
          await PATCH('/orders/' + orderId + '/status', { status: 'Entregue' });
          S.orders = S.orders.map(x => x._id === orderId ? { ...x, status: 'Entregue', deliveredAt: new Date(), deliveredTo: receiver } : x);
          const oFinal = S.orders.find(x => x._id === orderId);
          // Side effects locais (logActivity + notificacao + receita)
          try {
            const helpers = await import('../utils/helpers.js');
            helpers.logActivity?.('status_change', oFinal, { de: o.status, para: 'Entregue' });
          } catch(_){}
          // Marcia (jul/2026): o ENTREGADOR não deve ser jogado pro WhatsApp
          // do cliente ao confirmar (cada entrega abria o wa.me na cara dele).
          // Pra ele, o aviso só sai se houver API configurada (silencioso) —
          // nunca abre o wa.me. Admin/expedição (escritório) seguem normal.
          try {
            const _cargo = String(S.user?.cargo || S.user?.role || '').toLowerCase();
            const _isEntregador = _cargo.includes('entregad');
            const imp = await import('./impressao.js');
            if (oFinal) imp.sendDeliveryNotification?.(oFinal, { silent: _isEntregador });
          } catch(_){}
          try {
            const fin = await import('./financeiro.js');
            if (oFinal) fin.registrarReceitaVenda?.(oFinal);
          } catch(_){}
        } catch (e) {
          // PATCH falhou — restaura UI e avisa
          console.error('[confirmDelivery] PATCH status falhou:', e);
          btnConfirm.disabled = false;
          btnConfirm.innerHTML = originalLabel;
          toast('❌ Servidor recusou: ' + (e?.message || 'erro desconhecido'), true);
          return; // NAO fecha o modal — usuario pode tentar de novo
        }

        // 📷 Foto + "quem recebeu" sobem pro servidor (Marcia 26/out): aparecem
        // no Histórico do pedido e na aba Fotos das entregas. Falhou = fila
        // no aparelho, reenviada depois (a entrega já está confirmada).
        try {
          btnConfirm.innerHTML = photoBase64 ? '⏳ Enviando a foto...' : btnConfirm.innerHTML;
          const miniatura = photoBase64 ? await gerarMiniatura(photoBase64) : '';
          const subiu = await enviarFotoEntrega(orderId, { foto: photoBase64, miniatura, recebidoPor: receiver });
          if (subiu && photoBase64) S.orders = S.orders.map(x => x._id === orderId ? { ...x, temFotoEntrega: true } : x);
          if (!subiu && photoBase64) toast('⚠️ Sem internet pra enviar a foto agora — ela fica guardada e sobe sozinha depois.', true);
        } catch (e) { console.warn('[confirmDelivery] foto:', e?.message); }

        // SUCESSO — fecha modal e mostra toast
        S._modal = '';
        render();

        if (isPagarEntrega) {
          if (payReceived) {
            toast(`✅ Entrega confirmada! Recebido por: ${receiver} · Pagamento recebido ✓`);
          } else {
            toast(`✅ Entrega confirmada! Recebido por: ${receiver} · ⚠️ Pagamento pendente`, true);
          }
        } else {
          toast('✅ Entrega confirmada! Recebido por: ' + receiver);
        }
      } catch (err) {
        // Catch GLOBAL — pega qualquer erro inesperado pra evitar botao "morto"
        console.error('[confirmDelivery] ERRO INESPERADO:', err);
        try {
          btnConfirm.disabled = false;
          btnConfirm.innerHTML = '✅ Confirmar Entrega';
        } catch(_){}
        toast('❌ Erro inesperado: ' + (err?.message || 'tente de novo'), true);
      }
    });
  } else {
    console.error('[confirmDelivery] btn-do-confirm NAO ENCONTRADO no DOM apos render');
  }
}

// ── MODAL REENTREGA ──────────────────────────────────────────
export async function showReentregaModal(orderId){
  const o = S.orders.find(x => x._id === orderId);
  if(!o) return;

  const motivos = [
    'Cliente não estava no local',
    'Endereço incorreto',
    'Produto retornado',
    'Problema na entrega',
    'Cliente recusou',
    'Outro',
  ];

  // Pre-preenche os campos atuais do endereco — se a entregadora marcar
  // "alterar endereco" os campos abrem ja com os dados existentes pra editar.
  const enderecoAtual = {
    rua:    o.deliveryStreet       || '',
    numero: o.deliveryNumber       || '',
    bairro: o.deliveryNeighborhood || '',
    cidade: o.deliveryCity         || 'Manaus',
    ref:    o.deliveryReference    || '',
    cep:    o.deliveryCep          || '',
  };

  S._modal = `<div class="mo" id="mo" onclick="if(event.target===this){S._modal='';render();}">
  <div class="mo-box" style="max-width:520px;" onclick="event.stopPropagation()">
    <div class="mo-title">🔄 Marcar como Reentrega</div>

    <div style="background:var(--gold-l);border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:12px;color:#92400E;">
      ⚠️ O pedido voltará automaticamente para a fila de Expedição.
    </div>

    <div class="fg">
      <label class="fl">Motivo da reentrega *</label>
      <select class="fi" id="reentrega-motivo">
        <option value="">Selecione um motivo...</option>
        ${motivos.map(m => `<option value="${m}">${m}</option>`).join('')}
      </select>
    </div>

    <div class="fg">
      <label class="fl">Detalhes adicionais (opcional)</label>
      <textarea class="fi" id="reentrega-detalhes" rows="3" placeholder="Informações complementares..."></textarea>
    </div>

    <!-- Taxa da reentrega (Marcia jul/2026): os valores variam, entao e
         digitavel; e marca-se se o CLIENTE pagou ou se ficou pra loja. -->
    <div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:8px;padding:12px;margin-bottom:10px;">
      <div style="font-size:11px;font-weight:800;color:#166534;margin-bottom:8px;">💰 Taxa desta reentrega</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:center;">
        <div class="fg" style="margin-bottom:0;">
          <label class="fl">Valor (R$)</label>
          <input class="fi" id="reentrega-taxa" type="number" step="0.01" min="0" value="${(Number(o.assignedDeliveryFee || o.deliveryFee || 0) || 0).toFixed(2)}" style="font-weight:700;"/>
        </div>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;background:#fff;border:1.5px solid #BBF7D0;border-radius:8px;padding:9px 10px;">
          <input type="checkbox" id="reentrega-taxa-paga" style="width:18px;height:18px;accent-color:#16A34A;"/>
          <span style="font-size:12px;font-weight:700;color:#166534;line-height:1.2;">Cliente pagou a taxa</span>
        </label>
      </div>
      <div style="font-size:10px;color:#166534;opacity:.85;margin-top:7px;line-height:1.4;">
        A taxa é paga ao entregador que tentou. Deixe desmarcado se a loja absorveu o custo — isso aparece no relatório de reentregas.
      </div>
    </div>

    <!-- Cliente vai PAGAR a taxa via LINK (Marcia out/2026): escolhe o tipo
         de taxa (valor fixo) e a gente gera um link Mercado Pago só da taxa. -->
    <div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:8px;padding:12px;margin-bottom:10px;">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
        <input type="checkbox" id="reentrega-gerar-link" style="width:18px;height:18px;accent-color:#2563EB;"/>
        <span style="font-size:12px;font-weight:800;color:#1E40AF;">💳 Cliente vai pagar a taxa — gerar link</span>
      </label>
      <div id="reentrega-tiers" style="display:none;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-top:10px;">
        ${[
          { k:'Taxa de deslocamento', v:10 },
          { k:'Taxa central',         v:20 },
          { k:'Taxa extra',           v:30 },
        ].map(t => `<button type="button" class="reentrega-tier" data-tier-label="${t.k}" data-tier-val="${t.v}" style="padding:10px 6px;border:1.5px solid #BFDBFE;background:#fff;border-radius:10px;cursor:pointer;text-align:center;line-height:1.2;">
          <div style="font-size:11px;font-weight:700;color:#1E40AF;">${t.k.replace('Taxa ','').replace('Taxa','Padrão')}</div>
          <div style="font-size:15px;font-weight:900;color:#1D4ED8;margin-top:2px;">R$ ${t.v},00</div>
        </button>`).join('')}
      </div>
      <div style="font-size:10px;color:#1E40AF;opacity:.8;margin-top:7px;line-height:1.4;">
        Gera um link do Mercado Pago só do valor da taxa (não altera o pagamento do pedido). O link abre pra você enviar ao cliente.
      </div>
    </div>

    <!-- Toggle de alteracao de endereco -->
    <label style="display:flex;align-items:center;gap:10px;background:#FFF7ED;border:1px solid #FED7AA;border-radius:8px;padding:10px 12px;margin-bottom:10px;cursor:pointer;">
      <input type="checkbox" id="reentrega-alterar-end" style="width:18px;height:18px;accent-color:#EA580C;"/>
      <div style="flex:1;">
        <div style="font-weight:700;font-size:13px;color:#9A3412;">📍 Alterar endereço de entrega</div>
        <div style="font-size:11px;color:#9A3412;opacity:.75;">Marque se o cliente forneceu um novo endereço pra retentativa</div>
      </div>
    </label>

    <!-- Bloco de novo endereco (oculto por default) -->
    <div id="reentrega-end-fields" style="display:none;background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:12px;margin-bottom:10px;">
      <div style="font-size:11px;color:#92400E;margin-bottom:8px;font-weight:600;">Novo endereço de entrega (aparece na comanda):</div>
      <div style="display:grid;grid-template-columns:2fr 1fr;gap:8px;">
        <div class="fg" style="margin-bottom:6px;"><label class="fl">Rua *</label><input class="fi" id="re-end-rua" value="${enderecoAtual.rua.replace(/"/g,'&quot;')}" placeholder="Av. Constantino Nery"/></div>
        <div class="fg" style="margin-bottom:6px;"><label class="fl">Número *</label><input class="fi" id="re-end-numero" value="${enderecoAtual.numero}" placeholder="123"/></div>
        <div class="fg" style="margin-bottom:6px;"><label class="fl">Bairro *</label><input class="fi" id="re-end-bairro" value="${enderecoAtual.bairro.replace(/"/g,'&quot;')}" placeholder="Adrianópolis"/></div>
        <div class="fg" style="margin-bottom:6px;"><label class="fl">Cidade</label><input class="fi" id="re-end-cidade" value="${enderecoAtual.cidade}"/></div>
        <div class="fg" style="grid-column:1/-1;margin-bottom:0;"><label class="fl">Ponto de referência</label><input class="fi" id="re-end-ref" value="${enderecoAtual.ref.replace(/"/g,'&quot;')}" placeholder="Ex: portão azul, ao lado da padaria"/></div>
      </div>
    </div>

    <div class="mo-foot">
      <button class="btn btn-primary" id="btn-reentrega-save">💾 Confirmar Reentrega</button>
      <button class="btn btn-ghost" id="btn-reentrega-cancel">Cancelar</button>
    </div>
  </div></div>`;

  await render();

  document.getElementById('btn-reentrega-cancel')?.addEventListener('click', ()=>{ S._modal=''; render(); });

  // Toggle do bloco de endereco
  document.getElementById('reentrega-alterar-end')?.addEventListener('change', e => {
    const box = document.getElementById('reentrega-end-fields');
    if (box) box.style.display = e.target.checked ? 'block' : 'none';
  });

  // Cliente vai pagar a taxa via link: mostra os 3 tipos de taxa.
  let tierSelecionado = null; // { label, val }
  const _tiersBox = document.getElementById('reentrega-tiers');
  document.getElementById('reentrega-gerar-link')?.addEventListener('change', e => {
    if (_tiersBox) _tiersBox.style.display = e.target.checked ? 'grid' : 'none';
    if (!e.target.checked) {
      tierSelecionado = null;
      document.querySelectorAll('.reentrega-tier').forEach(b => { b.style.borderColor = '#BFDBFE'; b.style.background = '#fff'; });
    }
  });
  document.querySelectorAll('.reentrega-tier').forEach(btn => {
    btn.addEventListener('click', () => {
      tierSelecionado = { label: btn.dataset.tierLabel, val: Number(btn.dataset.tierVal) };
      document.querySelectorAll('.reentrega-tier').forEach(b => { b.style.borderColor = '#BFDBFE'; b.style.background = '#fff'; });
      btn.style.borderColor = '#2563EB';
      btn.style.background = '#DBEAFE';
      // Também preenche o valor da taxa (entra no relatório de reentregas).
      const tx = document.getElementById('reentrega-taxa');
      if (tx) tx.value = tierSelecionado.val.toFixed(2);
    });
  });

  document.getElementById('btn-reentrega-save')?.addEventListener('click', async () => {
    const motivo = document.getElementById('reentrega-motivo').value;
    const detalhes = document.getElementById('reentrega-detalhes').value.trim();

    if (!motivo) {
      toast('❌ Selecione um motivo', true);
      return;
    }

    // Cliente vai pagar a taxa via link: exige escolher o tipo (10/20/30).
    const gerarLinkTaxa = !!document.getElementById('reentrega-gerar-link')?.checked;
    if (gerarLinkTaxa && !tierSelecionado) {
      toast('❌ Escolha o tipo de taxa (R$10 / R$20 / R$30) pra gerar o link', true);
      return;
    }

    // Novo endereco — opcional. Soh aplica se checkbox marcado E preenchido.
    const alterarEnd = document.getElementById('reentrega-alterar-end')?.checked;
    let novoEnd = null;
    if (alterarEnd) {
      const rua    = document.getElementById('re-end-rua').value.trim();
      const numero = document.getElementById('re-end-numero').value.trim();
      const bairro = document.getElementById('re-end-bairro').value.trim();
      const cidade = document.getElementById('re-end-cidade').value.trim() || 'Manaus';
      const ref    = document.getElementById('re-end-ref').value.trim();
      if (!rua || !numero || !bairro) {
        toast('❌ Preencha Rua, Número e Bairro do novo endereço', true);
        return;
      }
      novoEnd = { rua, numero, bairro, cidade, ref };
    }

    // Taxa desta reentrega (digitada) e se o cliente pagou
    const taxaReentrega = Math.max(0, parseFloat(document.getElementById('reentrega-taxa')?.value) || 0);
    const taxaPagaPeloCliente = !!document.getElementById('reentrega-taxa-paga')?.checked;

    const motivoCompleto = detalhes ? `${motivo} — ${detalhes}` : motivo;
    const historyEntry = {
      type: 'reentrega',
      date: new Date().toISOString(),
      motivo: motivo,
      detalhes: detalhes || '',
      motivoCompleto,
      user: S.user?.name || 'Sistema',
      // Marcia (20/jun/2026): entregador que TENTOU a entrega — recebe 1
      // taxa pela tentativa (a reentrega gera nova taxa pro proximo).
      driverId:        o.driverId || '',
      driverColabId:   o.driverColabId || '',
      driverBackendId: o.driverBackendId || '',
      driverEmail:     o.driverEmail || '',
      driverName:      o.driverName || o.assignedDriverName || '',
      // Taxa DIGITADA no modal (varia por caso) + se o CLIENTE pagou ou se
      // ficou por conta da loja. Alimenta a comissao e o relatorio de
      // reentregas. Marcia (jul/2026).
      taxa: taxaReentrega,
      taxaPaga: taxaPagaPeloCliente,
      // Numero do pedido no momento da ocorrencia (facilita o relatorio)
      orderNumber: o.orderNumber || o.numero || '',
      // Snapshot do endereco antes da alteracao (auditoria)
      enderecoAnterior: novoEnd ? {
        rua: o.deliveryStreet, numero: o.deliveryNumber,
        bairro: o.deliveryNeighborhood, cidade: o.deliveryCity,
        ref: o.deliveryReference,
      } : undefined,
      enderecoNovo: novoEnd || undefined,
    };

    try {
      const reentregas = [...(o.reentregas || []), historyEntry];
      const payload = {
        status: 'Pronto', // Volta para Expedição
        reentregaMotivo: motivoCompleto,
        reentregaCount: (o.reentregaCount || 0) + 1,
        reentregas: reentregas,
        driverId: '', // Remove entregador atual
        driverName: '',
        driverEmail: '',
      };
      if (novoEnd) {
        // Sobrescreve no pedido — passa a aparecer na comanda automaticamente
        payload.deliveryStreet       = novoEnd.rua;
        payload.deliveryNumber       = novoEnd.numero;
        payload.deliveryNeighborhood = novoEnd.bairro;
        payload.deliveryCity         = novoEnd.cidade;
        payload.deliveryReference    = novoEnd.ref;
        payload.deliveryAddress      = `${novoEnd.rua}, ${novoEnd.numero} - ${novoEnd.bairro}`;
      }
      const salvo = await PUT('/orders/' + orderId, payload);

      // Atualiza local (comandaMudouEm: a comanda antiga fica amarela pra todas)
      Object.assign(o, payload);
      if (salvo?.comandaMudouEm) o.comandaMudouEm = salvo.comandaMudouEm;

      // Marcia (jul/2026): a reentrega gera uma comanda NOVA e destacada.
      // Antes o botao continuava "✅ Impresso" mesmo com endereco novo e
      // ninguem era avisado de reimprimir.

      S._modal = '';
      render();
      toast(novoEnd
        ? '🔄 Reentrega criada com novo endereço — gerando nova comanda...'
        : '🔄 Pedido marcado como reentrega — gerando nova comanda...');

      // Cliente vai pagar a taxa via LINK: gera o link do Mercado Pago só da
      // taxa escolhida (não mexe no pagamento do pedido) e abre pra enviar.
      if (gerarLinkTaxa && tierSelecionado) {
        try {
          const r = await POST('/public/mp/create-fee-link', {
            orderId,
            amount: tierSelecionado.val,
            label: tierSelecionado.label,
          });
          const link = r.initPoint || r.init_point;
          // ⏳ Mostra na hora "Aguardando pagamento da reentrega" (o servidor já gravou).
          if (link) { o.taxaReentrega = { status: 'Aguardando', valor: Number(r.amount) || tierSelecionado.val, label: tierSelecionado.label, criadoEm: new Date().toISOString(), link }; render(); }
          if (link) {
            const m = await import('./pdv.js');
            m.showMpLinkModal && m.showMpLinkModal(o, link, r.amount, {});
          } else {
            toast('Link da taxa não gerado — tente novamente.', true);
          }
        } catch (err) {
          const msg = (err.message || '').includes('nao configurado')
            ? '❌ Mercado Pago não configurado em Configurações > Integrações'
            : '❌ Erro ao gerar link da taxa: ' + (err.message || '');
          toast(msg, true);
        }
      }
      // Abre a impressao da comanda de reentrega
      setTimeout(() => {
        import('./impressao.js')
          .then(m => m.printComanda && m.printComanda(orderId))
          .catch(err => console.warn('[reentrega] printComanda:', err));
      }, 500);
    } catch(e) {
      toast('Erro: ' + e.message, true);
    }
  });
}

// ── BIND EVENTS (chamado pelo app.js após render) ─────────────
// ── POP-UP: configurar impressao automatica de comandas ────────
export async function showAutoPrintConfigModal(){
  const mod = await import('../services/autoPrintComanda.js');
  const ligado = mod.autoPrintOn();
  const cfg = mod.getAutoPrintCfg();

  // Escolhe um pedido pra teste: 1a entrega de hoje, senao o mais recente.
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
  const candidato = (S.orders || []).find(o => {
    const t = String(o.type || o.tipo || '').toLowerCase();
    const ent = (t.includes('entrega') || t.includes('deliver')) && !t.includes('retir') && !t.includes('balc');
    return ent && String(o.scheduledDate || '').slice(0, 10) === hoje;
  }) || (S.orders || [])[0];
  const testId = candidato?._id || '';

  S._modal = `<div class="mo" id="mo" style="backdrop-filter:blur(4px);">
    <div class="mo-box" onclick="event.stopPropagation()" style="max-width:480px;padding:0;overflow:hidden;border-radius:14px;">
      <div style="background:linear-gradient(135deg,#0F766E,#065F46);color:#fff;padding:16px 20px;">
        <div style="font-size:11px;opacity:.9;letter-spacing:.5px;text-transform:uppercase;">🖨️ Expedição</div>
        <div style="font-size:18px;font-weight:800;margin-top:4px;">Impressão automática de comandas</div>
        <div style="font-size:12px;opacity:.9;margin-top:4px;">Status neste PC: <b>${ligado ? '🟢 LIGADA' : '⚪ desligada'}</b></div>
      </div>
      <div style="padding:18px 20px;background:#fff;color:#1F2937;">
        <div style="font-size:13px;line-height:1.5;margin-bottom:14px;">
          Imprime a comanda <b>sozinha</b> assim que um pedido de <b>entrega agendada para hoje</b> tem o pagamento aprovado. Vale <b>só neste computador</b>.
        </div>

        <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
          <label style="font-size:13px;font-weight:700;">Cópias por pedido:</label>
          <input type="number" id="ap-copies" min="1" max="3" value="${cfg.copies}" style="width:70px;padding:8px;border:1.5px solid #E5E7EB;border-radius:8px;font-size:14px;text-align:center;"/>
          <span style="font-size:11px;color:#6B7280;">(cada folha A4 já traz as 2 vias)</span>
        </div>

        <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:12px;margin-bottom:14px;">
          <div style="font-size:12px;font-weight:800;color:#334155;margin-bottom:8px;">📐 Ajuste da folha (se estiver cortando nas bordas)</div>
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
            <label style="font-size:13px;font-weight:700;flex:1;">Margem de segurança:</label>
            <input type="number" id="ap-margin" min="0" max="15" step="1" value="${cfg.marginMm}" style="width:66px;padding:8px;border:1.5px solid #E5E7EB;border-radius:8px;font-size:14px;text-align:center;"/>
            <span style="font-size:11px;color:#6B7280;width:96px;">mm de folga (↑ se cortar)</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <label style="font-size:13px;font-weight:700;flex:1;">Proporção:</label>
            <input type="number" id="ap-scale" min="70" max="110" step="5" value="${cfg.scale}" style="width:66px;padding:8px;border:1.5px solid #E5E7EB;border-radius:8px;font-size:14px;text-align:center;"/>
            <span style="font-size:11px;color:#6B7280;width:96px;">% (↓ p/ encolher)</span>
          </div>
          <div style="font-size:10px;color:#94A3B8;margin-top:8px;line-height:1.4;">Dica: se estiver cortando, aumente a margem pra 4–6mm. Se ainda faltar espaço, diminua a proporção pra 90–95%. Clique em <b>TESTE</b> pra conferir.</div>
        </div>

        <button type="button" id="ap-test" ${testId ? '' : 'disabled'} style="width:100%;padding:11px;border:1.5px solid #0F766E;background:#ECFDF5;color:#065F46;border-radius:10px;font-weight:800;cursor:pointer;margin-bottom:14px;">
          🖨️ Imprimir comanda de TESTE ${testId ? '' : '(sem pedido pra testar)'}
        </button>

        <div style="font-size:11px;color:#92400E;background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:10px;margin-bottom:16px;line-height:1.5;">
          ⚙️ <b>Para sair direto na impressora (sem janela):</b><br>
          1) Deixe a impressora da comanda como <b>PADRÃO</b> no Windows, com papel <b>A4</b>.<br>
          2) Abra o sistema pelo atalho do Chrome com <code>--kiosk-printing</code>.<br>
          Sem isso funciona igual, mas abre a caixa de imprimir (1 Enter por comanda).
        </div>

        <div style="display:flex;gap:8px;">
          <button type="button" id="ap-cancel" style="flex:1;padding:11px;border:1.5px solid #E5E7EB;background:#fff;border-radius:10px;font-weight:700;cursor:pointer;color:#374151;">Fechar</button>
          ${ligado
            ? `<button type="button" id="ap-off" style="flex:2;padding:11px;border:none;background:#DC2626;color:#fff;border-radius:10px;font-weight:800;cursor:pointer;">Desativar</button>`
            : `<button type="button" id="ap-on" style="flex:2;padding:11px;border:none;background:#059669;color:#fff;border-radius:10px;font-weight:800;cursor:pointer;">✅ Ativar impressão automática</button>`}
        </div>
      </div>
    </div>
  </div>`;
  render();

  setTimeout(() => {
    const readCfg = () => mod.setAutoPrintCfg({
      copies: document.getElementById('ap-copies')?.value || 1,
      marginMm: document.getElementById('ap-margin')?.value,
      scale: document.getElementById('ap-scale')?.value,
    });
    document.getElementById('mo')?.addEventListener('click', e => { if (e.target.id === 'mo') { S._modal = ''; render(); } });
    document.getElementById('ap-cancel')?.addEventListener('click', () => { readCfg(); S._modal = ''; render(); });
    document.getElementById('ap-test')?.addEventListener('click', async () => {
      readCfg();
      if (!testId) return;
      const imp = await import('./impressao.js');
      toast('🖨️ Enviando comanda de teste...');
      await imp.printComandaSilent(testId);
    });
    document.getElementById('ap-on')?.addEventListener('click', () => {
      readCfg();
      mod.setAutoPrint(true);
      toast('🟢 Impressão automática LIGADA neste PC.');
      S._modal = ''; render();
    });
    document.getElementById('ap-off')?.addEventListener('click', () => {
      mod.setAutoPrint(false);
      toast('Impressão automática desligada neste PC.');
      S._modal = ''; render();
    });
  }, 40);
}

export function bindExpedicaoEvents(){
  // Filtro de data
  {const _el=document.getElementById('btn-exp-today');if(_el)_el.onclick=()=>{
    S._expDate='';render();
  };}
  document.getElementById('exp-date-picker')?.addEventListener('change',e=>{
    S._expDate=e.target.value;render();
  });

  // Atualizar pedidos
  {const _el=document.getElementById('btn-rel-orders');if(_el)_el.onclick=async()=>{
    const { GET:get } = await import('../services/api.js');
    S.loading=true;render();S.orders=await get('/orders');S.loading=false;render();
  };}

  // Auto-impressão de comandas — abre o pop-up de configuração
  {const _el=document.getElementById('btn-autoprint-exped');if(_el)_el.onclick=()=>{ showAutoPrintConfigModal(); };}


  // Imprimir Cartao e Comanda na Expedicao
  document.querySelectorAll('[data-print-card]').forEach(b=>{b.onclick=()=>printCard(b.dataset.printCard);});
  document.querySelectorAll('[data-print-comanda]').forEach(b=>{b.onclick=()=>printComanda(b.dataset.printComanda);});

  // ── DRAG & DROP nos cards de Em Rota ─────────────────────
  // Permite reordenar manualmente as entregas dentro da rota de cada
  // entregador. Persiste a nova ordem (deliveryOrder) no backend.
  let dragSrc = null;
  document.querySelectorAll('.rota-card').forEach(card => {
    card.addEventListener('dragstart', (e) => {
      dragSrc = card;
      card.style.opacity = '.4';
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', card.dataset.orderId); } catch(_){}
    });
    card.addEventListener('dragend', () => {
      card.style.opacity = '';
      document.querySelectorAll('.rota-card').forEach(c => { c.style.borderTop=''; c.style.borderBottom=''; });
    });
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      // Visual: linha indicando onde vai cair (acima ou abaixo)
      if (!dragSrc || dragSrc === card) return;
      if (dragSrc.dataset.driverKey !== card.dataset.driverKey) return; // so reordena dentro do mesmo entregador
      const r = card.getBoundingClientRect();
      const isBelow = (e.clientY - r.top) > r.height / 2;
      card.style.borderTop    = isBelow ? '' : '3px solid #5B21B6';
      card.style.borderBottom = isBelow ? '3px solid #5B21B6' : '';
    });
    card.addEventListener('dragleave', () => {
      card.style.borderTop = ''; card.style.borderBottom = '';
    });
    card.addEventListener('drop', async (e) => {
      e.preventDefault();
      card.style.borderTop = ''; card.style.borderBottom = '';
      if (!dragSrc || dragSrc === card) return;
      const driverKey = card.dataset.driverKey;
      if (dragSrc.dataset.driverKey !== driverKey) {
        toast('⚠️ Só pode reordenar dentro da mesma rota');
        return;
      }
      const r = card.getBoundingClientRect();
      const isBelow = (e.clientY - r.top) > r.height / 2;

      // Reconstroi a ordem dos pedidos do entregador
      const cardsInGroup = Array.from(document.querySelectorAll(`.rota-card[data-driver-key="${CSS.escape(driverKey)}"]`));
      const ids = cardsInGroup.map(c => c.dataset.orderId);
      const srcId = dragSrc.dataset.orderId;
      const tgtId = card.dataset.orderId;
      const srcIdx = ids.indexOf(srcId);
      ids.splice(srcIdx, 1); // remove do lugar atual
      let tgtIdx = ids.indexOf(tgtId);
      if (isBelow) tgtIdx += 1;
      ids.splice(tgtIdx, 0, srcId); // insere na nova posicao

      // Atualiza S.orders + persiste no backend
      toast('⏳ Reordenando rota...');
      try {
        const { PUT } = await import('../services/api.js');
        for (let i = 0; i < ids.length; i++) {
          const oid = ids[i];
          S.orders = S.orders.map(x => x._id === oid ? {...x, deliveryOrder: i+1} : x);
          PUT('/orders/'+oid, { deliveryOrder: i+1 }).catch(()=>{});
        }
        const { render: r } = await import('../main.js');
        r();
        toast('✅ Ordem da rota atualizada!');
      } catch (err) {
        toast('❌ Erro ao salvar nova ordem: ' + err.message, true);
      }
    });
  });

  // Checklist: marca/desmarca item conferido
  document.querySelectorAll('[data-exp-check]').forEach(cb => {
    cb.onclick = (e) => {
      e.stopPropagation();
      const [orderId, idx] = cb.dataset.expCheck.split('|');
      if (!S._expChecklist) S._expChecklist = {};
      if (!S._expChecklist[orderId]) S._expChecklist[orderId] = {};
      S._expChecklist[orderId][idx] = cb.checked;
      // Persiste em sessionStorage para manter entre re-renders
      try { sessionStorage.setItem('fv_exp_checklist', JSON.stringify(S._expChecklist)); } catch(_){}
      render();
    };
  });

  // Selecao de entregador: persiste imediatamente no pedido local + cache.
  // Ao re-render, o select ja vem com o valor selecionado (estado preservado).
  document.querySelectorAll('select[id^="exp-driver-"]').forEach(sel => {
    const oid = sel.id.replace('exp-driver-','');
    // Restaura selecao previamente feita (vinda de S.orders)
    const ord = S.orders.find(o => o._id === oid);
    const prevId = ord?.driverId || ord?.driverBackendId;
    if (prevId && sel.value !== prevId) sel.value = prevId;

    sel.addEventListener('change', () => {
      const driverId = sel.value;
      const opt = sel.options[sel.selectedIndex];
      const driverName = opt?.dataset?.name || opt?.textContent?.trim() || '';
      // Atualiza S.orders sem render (so o select esta interagindo)
      const idx = S.orders.findIndex(o => o._id === oid);
      if (idx >= 0) {
        S.orders[idx] = { ...S.orders[idx], driverId, driverName };
      }
      // Persiste no cache local — sobrevive a reload e re-render
      try { saveDriverAssignment(oid, { driverId, driverName }); } catch(_){}
    });
    sel.addEventListener('focus', e => e.stopPropagation());
  });

  // Botao Expedir — usa assignDriver (recalcula taxa automaticamente)
  document.querySelectorAll('[data-expedir]').forEach(b=>{b.onclick=async()=>{
    const orderId = b.dataset.expedir;
    // Validacao: todos os itens precisam estar conferidos no checklist
    const order = S.orders.find(o => o._id === orderId);
    const total = (order?.items||[]).length;
    const checked = S._expChecklist?.[orderId] || {};
    const okCount = Object.values(checked).filter(Boolean).length;
    if (total > 0 && okCount < total) {
      toast(`☐ Confira todos os itens antes de expedir (${okCount}/${total})`, true);
      return;
    }
    const driverSelect = document.getElementById('exp-driver-'+orderId);
    const driverId = driverSelect?.value;
    if(!driverId){
      toast('⚠️ Selecione um entregador antes de expedir!',true);
      if(driverSelect){driverSelect.style.border='2px solid var(--red)';setTimeout(()=>{driverSelect.style.border='';},2000);}
      return;
    }

    // 1) Atribui entregador (atualiza taxa + total automaticamente)
    const okAssigned = await assignDriver(orderId, driverId, { silent: true, skipRender: true });
    if(!okAssigned) return;

    // 2) Avanca o status — OPTIMISTIC: muda UI imediato, PATCH em background
    // (a variavel 'order' ja foi declarada acima no checklist)
    const statusAntigo = order?.status || 'Pronto';
    if(order){
      order.status = 'Saiu p/ entrega';
      logActivity('expedicao', order);
    }
    if (S._expChecklist) {
      delete S._expChecklist[orderId];
      try { sessionStorage.setItem('fv_exp_checklist', JSON.stringify(S._expChecklist)); } catch(_){}
    }
    render();
    const driverName = order?.driverName || '';
    const fee = order?.deliveryFee || 0;
    toast(`🚚 Pedido expedido para ${driverName}! Taxa aplicada: ${$c(fee)}`);
    // Persiste em background — reverte se falhar
    PATCH('/orders/'+orderId+'/status', { status: 'Saiu p/ entrega' })
      .catch(e => {
        console.error('[expedicao] PATCH falhou, revertendo:', e);
        if(order) order.status = statusAntigo;
        render();
        toast('❌ Servidor recusou — revertido. ' + (e?.message||''), true);
      });
  }});

  // Confirmar entrega (Em Rota -> Entregue)
  document.querySelectorAll('[data-open-confirm]').forEach(b=>{b.onclick=()=>showConfirmDeliveryModal(b.dataset.openConfirm);});
  document.querySelectorAll('[data-confirm]').forEach(b=>{b.onclick=()=>showConfirmDeliveryModal(b.dataset.confirm);});

  // Smart Route (GPS + Google Maps) — pedidos em rota
  document.querySelectorAll('[data-rota]').forEach(b=>{b.onclick=()=>abrirRota(b.dataset.rota);});

  // Marcar Reentrega — pedidos em rota ou entregues
  document.querySelectorAll('[data-reentrega]').forEach(b=>{
    b.addEventListener('click', () => showReentregaModal(b.dataset.reentrega));
  });

  // Ordenar entregas por horário
  document.querySelectorAll('[data-sort-time]').forEach(b=>{
    b.onclick = () => ordenarEntregas(b.dataset.sortTime, 'time');
  });
  // Ordenar entregas por rota/proximidade
  document.querySelectorAll('[data-sort-route]').forEach(b=>{
    b.onclick = () => ordenarEntregas(b.dataset.sortRoute, 'route');
  });

  {const _el=document.getElementById('btn-save-msg');if(_el)_el.onclick=()=>{
    const msg=document.getElementById('delivery-msg-template')?.value;
    if(msg){localStorage.setItem('fv_delivery_msg',msg);toast('✅ Mensagem salva!');}
  };}

  // Busca de pedidos — debounce para nao perder foco ao digitar
  const _si = document.getElementById('order-search-input');
  if(_si){
    let _searchTimer=null;
    _si.addEventListener('input', e=>{
      S._orderSearch=e.target.value;
      clearTimeout(_searchTimer);
      _searchTimer=setTimeout(()=>{ requestAnimationFrame(()=>{ render(); requestAnimationFrame(()=>{ const el=document.getElementById('order-search-input'); if(el){el.focus();el.setSelectionRange(el.value.length,el.value.length);} }); }); }, 550);
    });
    _si.addEventListener('keydown', e=>{ if(e.key==='Escape'){S._orderSearch='';render();} if(e.key==='Enter'){clearTimeout(_searchTimer);render();} });
  }
  {const _el=document.getElementById('order-search-clear');if(_el)_el.onclick=()=>{S._orderSearch='';render();};}
}
