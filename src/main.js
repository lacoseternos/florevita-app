// ── MAIN ENTRY POINT ────────────────────────────────────────────
import './styles/main.css';
import { ehKitCliente, ehKitPronto, abrirKitItens } from './pages/kitCliente.js';

// ── AUTO-UPDATE FORCADO ─────────────────────────────────────────
// Bump esse numero a cada release para forcar TODAS as maquinas
// a limpar cache e baixar a nova versao no proximo F5/login.
// Formato: AAAAMMDDX (ano-mes-dia-build do dia)
const APP_VERSION = '20260507-05';
try {
  const stored = localStorage.getItem('fv_app_version');
  if (stored && stored !== APP_VERSION) {
    console.log('[update] Versao detectada:', stored, '->', APP_VERSION, '— limpando caches');
    // Preserva so o token e config essenciais — limpa o resto
    const keepKeys = ['fv2_token', 'fv2_user', 'fv_backend_token', 'fv_recent_logins', 'fv_config'];
    const keep = {};
    for (const k of keepKeys) {
      const v = localStorage.getItem(k);
      if (v) keep[k] = v;
    }
    localStorage.clear();
    for (const k of Object.keys(keep)) localStorage.setItem(k, keep[k]);
    // Limpa Service Worker caches se existirem
    if ('caches' in window) {
      caches.keys().then(names => names.forEach(n => caches.delete(n))).catch(()=>{});
    }
    localStorage.setItem('fv_app_version', APP_VERSION);
    // Reload uma unica vez (sem entrar em loop)
    if (!sessionStorage.getItem('fv_force_reloaded')) {
      sessionStorage.setItem('fv_force_reloaded', '1');
      location.reload();
    }
  } else if (!stored) {
    localStorage.setItem('fv_app_version', APP_VERSION);
  }
  // Reset flag depois de carregar com sucesso
  setTimeout(() => sessionStorage.removeItem('fv_force_reloaded'), 5000);
} catch(_){}

import { S, papelReal, API, PDV, DELIVERY_FEES, saveDeliveryFees, resetPDV } from './state.js';
import { toast, setPage, getPageFromURL } from './utils/helpers.js';
import { $c, $d, sc, ini, esc, fmtOrderNum, productImgUrl } from './utils/formatters.js';
import { GET, POST, PUT, PATCH, DELETE } from './services/api.js';
import { ehGerencia, campoComprovanteHtml, ligarCampoComprovante, enviarComprovante, abrirComprovantes } from './services/comprovantes.js';
import { saveSession, loadSession, logout, doLogin, _isEntregador, can,
         getColabs, saveColabs, findColab, autoSyncColabsFromUsers,
         mergeUserExtra, getUserPerms, setUserPerms, getHiddenUsers,
         refreshUserFromBackend, startPermissionPolling, stopPermissionPolling,
         startAdmIdleWatchdog } from './services/auth.js';
import { loadData, recarregarDados, saveCachedData, loadCachedData,
         invalidateCache, mergeDriverAssignments, saveDriverAssignment } from './services/cache.js';
import { startPolling, stopPolling } from './services/polling.js';
import { installErrorReporter } from './utils/errorReporter.js';
installErrorReporter();
// Registra window._syncDeliveryFeesToBackend (usado por state.saveDeliveryFees)
import './services/deliveryFeesSync.js';

// Pages - import render functions
import { renderLogin, bindLogin } from './pages/login.js';
import { renderPedidoPublico, getPublicOrderIdFromURL } from './pages/pedido-publico.js';
import { renderNotasFiscais, bindNotasFiscaisEvents, emitirNotaFiscal } from './pages/notas-fiscais.js';
import { renderDashboard, selectedOrders } from './pages/dashboard.js';
import { renderPDV, finalizePDV, _pdvFotoInfo, salvarRascunhoPDV, carregarRascunhoPDV, descartarRascunhoPDV, togglePdvQuickBalcao, togglePdvQuickUber } from './pages/pdv.js';
import { renderPedidos, showOrderViewModal, showEditOrderModal, advanceOrder } from './pages/pedidos.js';
import { renderClientes, showClientModal, saveClient, deleteClient, getDatasEspeciais, saveDatasEspeciais, showAddDataEspecialModal, bindClientesEvents, repeatOrder } from './pages/clientes.js';
import { renderRecibos, bindRecibos } from './pages/recibos.js';
import { renderEtiquetas, bindEtiquetasEvents } from './pages/etiquetas.js';
import { renderCartoes, bindCartoesEvents } from './pages/cartoes.js';
import { renderPolaroids, bindPolaroidsEvents } from './pages/polaroids.js';
import { renderCanecas, bindCanecas } from './pages/canecas.js';
import { renderEscala, bindEscala, pendenciasEscala } from './pages/escala.js';
import { renderFotosEntrega } from './pages/fotosEntrega.js';
import { renderPainelFF } from './pages/painelFF.js';
import { renderCupons,  bindCuponsEvents }  from './pages/cupons.js';
import { renderFidelidade, bindFidelidadeEvents } from './pages/fidelidade.js';
import { renderSaude, bindSaudeEvents } from './pages/saude.js';
import { renderProdutos, showNewProductModal, deleteProduct, showProductStockModal, saveProduct } from './pages/produtos.js';
import { renderEstoque, showStockModal, showTransferModal, previewPriceAdjust, applyPriceAdjust, updateProductFieldInline, updateStockByUnit, exportStockCSV, importStockCSV } from './pages/estoque.js';
import { renderProducao } from './pages/producao.js';
import { renderExpedicao, showConfirmDeliveryModal, getEntregadores, bindExpedicaoEvents, showReentregaModal } from './pages/expedicao.js';
import { renderPonto, bindPontoEvents } from './pages/ponto.js';
import { renderFinanceiro, showFinModal } from './pages/financeiro.js';
import { renderCaixa, bindCaixaEvents } from './pages/caixa.js';
import { produtoComMesmoNome } from './utils/itensCombo.js';
import { renderRelatorios, exportAltaDemandaCSV, linhasItensCombo, SECOES_RELATORIO } from './pages/relatorios.js';
import { renderAlertas, bindAlertasActions } from './pages/alertas.js';
import { renderUsuarios, showNewUserModal, showEditUserModal, saveUser, deleteUser, confirmDeleteUser, toggleUserActive } from './pages/usuarios.js';
import { renderColaboradores, showColabModal, deleteColab, syncColabToBackend, syncAllColabs } from './pages/colaboradores.js';
import { renderMetasHub } from './pages/metasCanais.js';
import { renderWhatsApp, bindWhatsAppEvents } from './pages/whatsapp.js';
import { printCard, printCardsBatch, printComanda, printComandasBatch, viewComanda, printLabel } from './pages/impressao.js';
import { renderBackup, startAutoBackup, doAutoBackup, downloadBackup, restoreBackup } from './pages/backup.js';
import { renderConfig, bindConfigActions } from './pages/config.js';
import { renderAuditLogs, bindAuditLogsEvents } from './pages/auditLogs.js';
import { renderAgenteTI, bindAgenteTIEvents } from './pages/agenteTI.js';
import { renderEcommerce } from './pages/ecommerce.js';
import { renderMeuPainel } from './pages/meuPainel.js';
import { renderRH, bindRHEvents } from './pages/rh.js';
import { renderCategorias } from './pages/categorias.js';
import { renderAppEntregador, confirmDeliveryByQR, showFullImg, abrirRota, bindRotaButtons } from './pages/entregador.js';
// (módulo de licença removido — sistema usado em produção pela Marcia,
//  não precisa de trial/ativação. Arquivos deletados: licencaPage.js,
//  activation.js, services/license.js)
import { renderAvisos, bindAvisos } from './pages/avisos.js';
import { renderMensagens, bindMensagens } from './pages/mensagens.js';
import { renderOrcamento } from './pages/orcamento.js';
import { checkOffHoursAccess } from './services/offHoursCheck.js';

// Components
import { renderSidebar } from './components/sidebar.js';
import { renderTopbar } from './components/topbar.js';
// Foto do cliente vai reduzida pro pedido (foto de celular de 6,7 MB derrubou o servidor — Marcia 03/nov).
const _fotoReduzida = (f) => import('./pages/polaroids.js').then(m => m.comprimirFoto(f));

// ── MOTIVATIONAL MESSAGES ───────────────────────────────────────
// As 1.000 mensagens ficam em data/mensagensMotivacionais.js e só são
// baixadas quando a mensagem do dia vai aparecer (out/2026).

// ── MOTIVATIONAL MESSAGE FUNCTIONS ──────────────────────────────
async function getMensagemDoDia(userId){
  const hoje = new Date().toISOString().split('T')[0];
  const key = 'fv_msg_dia_' + (userId||'guest');
  const saved = JSON.parse(localStorage.getItem(key)||'{}');
  if(saved.data === hoje) return null;
  const { MOTIVATIONAL_MESSAGES } = await import('./data/mensagensMotivacionais.js');
  const dayOfYear = Math.floor((new Date() - new Date(new Date().getFullYear(),0,0)) / 86400000);
  let idx = dayOfYear % MOTIVATIONAL_MESSAGES.length;
  if(saved.lastIdx === idx) idx = (idx + 1) % MOTIVATIONAL_MESSAGES.length;
  return { msg: MOTIVATIONAL_MESSAGES[idx], idx, hoje };
}

function marcarMensagemExibida(userId, idx, hoje){
  const key = 'fv_msg_dia_' + (userId||'guest');
  localStorage.setItem(key, JSON.stringify({ data: hoje, lastIdx: idx }));
}

// Exportada: o login (services/auth.js) chama m.showMensagemMotivacional —
// antes não era exportada e a chamada do login não fazia nada.
export async function showMensagemMotivacional(userName, userId){
  const result = await getMensagemDoDia(userId);
  if(!result) return;
  const { msg, idx, hoje } = result;
  const hora = new Date().getHours();
  const saudacao = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  const primeiroNome = (userName||'').split(' ')[0] || 'Colaborador';
  const gradientes = {
    vendas:    'linear-gradient(135deg, #FFF0F5 0%, #FCE4EC 100%)',
    equipe:    'linear-gradient(135deg, #F0F4FF 0%, #E8EAF6 100%)',
    autoestima:'linear-gradient(135deg, #FFF8E1 0%, #FFF3E0 100%)',
    familia:   'linear-gradient(135deg, #F3E5F5 0%, #EDE7F6 100%)',
    amor:      'linear-gradient(135deg, #FCE4EC 0%, #F8BBD0 100%)',
    humor:     'linear-gradient(135deg, #E8F5E9 0%, #F1F8E9 100%)',
    fe:        'linear-gradient(135deg, #E3F2FD 0%, #E8EAF6 100%)',
    energia:   'linear-gradient(135deg, #E0F7FA 0%, #E0F2F1 100%)',
    especial:  'linear-gradient(135deg, #FFF9C4 0%, #FFF8E1 100%)',
  };
  const bg = gradientes[msg.cat] || gradientes.especial;

  S._modal = `<div class="mo" id="mo" style="backdrop-filter:blur(4px);">
  <div class="mo-box" style="max-width:420px;text-align:center;padding:0;overflow:hidden;border-radius:20px;border:none;box-shadow:0 20px 60px rgba(0,0,0,.2);" onclick="event.stopPropagation()">
    <div style="background:var(--rose);padding:20px 24px 16px;position:relative;">
      <div style="font-size:11px;color:rgba(255,255,255,.8);letter-spacing:1px;text-transform:uppercase;margin-bottom:4px;">Laços Eternos 🌸</div>
      <div style="font-family:'Playfair Display',serif;font-size:20px;color:#fff;font-weight:600;">${saudacao}, ${primeiroNome}! 👋</div>
    </div>
    <div style="background:${bg};padding:28px 24px;">
      <div style="font-size:52px;margin-bottom:16px;line-height:1;">${msg.icon}</div>
      <div style="font-size:15px;line-height:1.7;color:#2D1A20;font-weight:500;font-style:italic;">"${msg.msg}"</div>
      <div style="margin-top:20px;display:flex;align-items:center;justify-content:center;gap:6px;">
        <div style="width:6px;height:6px;border-radius:50%;background:var(--rose);opacity:.4;"></div>
        <div style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:1px;">Mensagem do dia</div>
        <div style="width:6px;height:6px;border-radius:50%;background:var(--rose);opacity:.4;"></div>
      </div>
    </div>
    <div style="padding:16px 24px 20px;background:#fff;">
      <button id="btn-msg-ok" style="width:100%;background:var(--rose);color:#fff;border:none;padding:13px 24px;border-radius:12px;font-size:15px;font-weight:700;cursor:pointer;letter-spacing:.5px;transition:opacity .2s;"
        onmouseover="this.style.opacity='.85'" onmouseout="this.style.opacity='1'">
        🌸 Começar o dia!
      </button>
    </div>
  </div></div>`;

  render();
  marcarMensagemExibida(userId, idx, hoje);
  document.getElementById('btn-msg-ok')?.addEventListener('click',()=>{ S._modal=''; render(); });
  document.getElementById('mo')?.addEventListener('click', e=>{ if(e.target.id==='mo'){ S._modal=''; render(); } });
}

// ── SEED COLABORADORES ──────────────────────────────────────────
function seedColaboradores(){
  const existing = getColabs();
  let needsSave = false;
  existing.forEach(c => {
    if(c.email && c.email !== c.email.toLowerCase()){
      c.email = c.email.toLowerCase();
      needsSave = true;
    }
  });
  if(needsSave) saveColabs(existing);
}

// Abas do modal do Relatório: Vendas (recibo) · Metas · Comissão detalhada.
// Metas e Comissão detalhada são só da gerência.
export function relTiposAbas(ativo) {
  const r = String(S.user?.role||'').toLowerCase(), c = String(S.user?.cargo||'').toLowerCase();
  const ger = r==='administrador'||c==='admin'||c==='administrador'||r==='gerente'||c==='gerente';
  if (!ger) return '';
  const tab = (k, l) => `<button type="button" data-rel-tipo="${k}" style="flex:1;padding:10px 6px;border:none;border-bottom:3px solid ${ativo===k?'#9D174D':'transparent'};background:${ativo===k?'#FDF2F8':'#fff'};color:${ativo===k?'#9D174D':'#6B7280'};font-weight:700;font-size:12px;cursor:pointer;">${l}</button>`;
  return `<div style="display:flex;border-bottom:1px solid #E5E7EB;background:#fff;">${tab('vendas','📄 Vendas')}${tab('metas','🎯 Metas')}${tab('comissao','💰 Comissão detalhada')}${tab('prioridades','🌸 Prioridades × descarte')}</div>`;
}

// ── CLIENTES: abas Clientes · Cupons · Fidelidade (out/2026) ─────
// Cupons e Fidelidade saíram do menu e ficam aqui (só Administrador, como
// antes). O site continua usando cupons e pontos normalmente.
function _cliTabAtiva() {
  if (S.user?.role !== 'Administrador') return 'clientes';
  return ['cupons', 'fidelidade'].includes(S._cliTab) ? S._cliTab : 'clientes';
}
window.cliTab = (t) => { S._cliTab = t; if (S.page !== 'clientes') setPage('clientes'); else render(); };
function renderClientesHub() {
  const tab = _cliTabAtiva();
  const abas = S.user?.role === 'Administrador'
    ? `<div class="tabs" style="margin-bottom:14px;">${[['clientes','👥 Clientes'],['cupons','🎟️ Cupons'],['fidelidade','🌸 Fidelidade']]
        .map(([k, l]) => `<button type="button" class="tab ${tab === k ? 'active' : ''}" onclick="cliTab('${k}')">${l}</button>`).join('')}</div>`
    : '';
  return abas + (tab === 'cupons' ? renderCupons() : tab === 'fidelidade' ? renderFidelidade() : renderClientes());
}

// ── POPUP: ESCOLHER PERIODO PRO RECIBO DETALHADO ───────────────
function showReciboPeriodoModal(presetInicial) {
  // Default = "este mes"
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
  const m1 = hoje.slice(0,7) + '-01';

  // Seções: carrega a última seleção salva (senão, todas marcadas)
  const _allKeys = SECOES_RELATORIO.map(s => s.key);
  let _savedSec = null;
  try { _savedSec = JSON.parse(localStorage.getItem('fv_rel_secoes') || 'null'); } catch(_){ _savedSec = null; }
  const secIniciais = (Array.isArray(_savedSec) && _savedSec.length)
    ? _savedSec.filter(k => _allKeys.includes(k))
    : _allKeys.slice();

  // Seção nova (29/dez/2026): entra marcada uma vez pra quem já tinha seleção salva.
  if (!localStorage.getItem('fv_rel_itens_combo') && !secIniciais.includes('itensCombo')) secIniciais.push('itensCombo');

  const st = {
    preset: presetInicial || 'mes',
    from: m1,
    to: hoje,
    unit: S._relUnit || '',
    secoes: secIniciais.length ? secIniciais : _allKeys.slice(),
  };

  const calc = (preset) => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
    if (preset === 'hoje') return { from: today, to: today };
    if (preset === 'ontem') { const d = new Date(Date.now()-86400000).toLocaleDateString('en-CA',{timeZone:'America/Manaus'}); return { from: d, to: d }; }
    if (preset === 'semana') {
      const d = new Date(); d.setDate(d.getDate() - 7);
      const ini = d.toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
      return { from: ini, to: today };
    }
    if (preset === 'mes') {
      const d = new Date();
      const ini = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-01`;
      return { from: ini, to: today };
    }
    if (preset === 'mes_ant') {
      const d = new Date();
      const mAnt = d.getMonth() === 0 ? 11 : d.getMonth() - 1;
      const yAnt = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
      const ini = `${yAnt}-${String(mAnt+1).padStart(2,'0')}-01`;
      const last = new Date(yAnt, mAnt+1, 0).getDate();
      const fim = `${yAnt}-${String(mAnt+1).padStart(2,'0')}-${String(last).padStart(2,'0')}`;
      return { from: ini, to: fim };
    }
    return { from: st.from, to: st.to };
  };

  // Aplica o período inicial vindo do botão da topbar (Hoje/Ontem)
  if (st.preset !== 'custom') { const _r = calc(st.preset); st.from = _r.from; st.to = _r.to; }

  const presetBtn = (k, l) => {
    const sel = st.preset === k;
    return `<button type="button" data-rcb-preset="${k}" style="padding:10px 12px;border:2px solid ${sel?'#9D174D':'#E5E7EB'};background:${sel?'#FDF2F8':'#fff'};color:${sel?'#9D174D':'#374151'};border-radius:8px;cursor:pointer;font-size:12px;font-weight:${sel?'700':'500'};">${l}</button>`;
  };

  const renderM = () => {
    S._modal = `<div class="mo" id="mo" style="backdrop-filter:blur(4px);">
      <div class="mo-box" onclick="event.stopPropagation()" style="max-width:520px;padding:0;overflow:hidden;border-radius:14px;">
        <div style="background:linear-gradient(135deg,#9D174D,#831843);color:#fff;padding:16px 20px;">
          <div style="font-size:11px;opacity:.9;letter-spacing:.5px;text-transform:uppercase;">📄 Recibo Detalhado</div>
          <div style="font-size:18px;font-weight:800;margin-top:4px;">Escolha o período do relatório</div>
        </div>
        ${relTiposAbas('vendas')}
        <div style="padding:18px 20px;background:#fff;">
          <div style="font-size:12px;font-weight:700;color:#1F2937;margin-bottom:8px;">Período rápido</div>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:14px;">
            ${presetBtn('hoje','📅 Hoje')}
            ${presetBtn('ontem','📅 Ontem')}
            ${presetBtn('semana','📆 Últimos 7 dias')}
            ${presetBtn('mes','🗓️ Este mês')}
            ${presetBtn('mes_ant','📋 Mês anterior')}
            ${presetBtn('custom','🎯 Datas específicas')}
          </div>
          ${st.preset === 'custom' ? `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;padding:12px;background:#FDF2F8;border-radius:8px;">
              <div>
                <label style="font-size:11px;font-weight:600;color:#374151;display:block;margin-bottom:4px;">De:</label>
                <input type="date" id="rcb-from" value="${st.from}" style="width:100%;padding:8px;border:1.5px solid #E5E7EB;border-radius:6px;font-size:13px;"/>
              </div>
              <div>
                <label style="font-size:11px;font-weight:600;color:#374151;display:block;margin-bottom:4px;">Até:</label>
                <input type="date" id="rcb-to" value="${st.to}" style="width:100%;padding:8px;border:1.5px solid #E5E7EB;border-radius:6px;font-size:13px;"/>
              </div>
            </div>
          ` : `
            <div style="background:#F9FAFB;border:1px solid #E5E7EB;border-radius:8px;padding:10px;margin-bottom:14px;font-size:12px;color:#374151;text-align:center;">
              Intervalo: <strong>${st.from}</strong> até <strong>${st.to}</strong>
            </div>
          `}
          <div style="font-size:12px;font-weight:700;color:#1F2937;margin-bottom:6px;">Unidade</div>
          <select id="rcb-unit" style="width:100%;padding:8px 10px;border:1.5px solid #E5E7EB;border-radius:6px;font-size:13px;margin-bottom:16px;">
            <option value="" ${st.unit===''?'selected':''}>Todas as unidades</option>
            <option value="Loja Novo Aleixo" ${st.unit==='Loja Novo Aleixo'?'selected':''}>Loja Novo Aleixo</option>
            <option value="Loja Allegro Mall" ${st.unit==='Loja Allegro Mall'?'selected':''}>Loja Allegro Mall</option>
            <option value="CDLE" ${st.unit==='CDLE'?'selected':''}>CDLE</option>
            <option value="E-commerce" ${st.unit==='E-commerce'?'selected':''}>E-commerce</option>
          </select>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-size:12px;font-weight:700;color:#1F2937;">O que aparece no relatório <span id="rcb-sec-count" style="font-weight:500;color:#9CA3AF;">(${st.secoes.length}/${_allKeys.length})</span></span>
            <span>
              <button type="button" id="rcb-sec-all" style="font-size:10px;color:#9D174D;background:none;border:none;cursor:pointer;font-weight:700;">Marcar todas</button>
              <span style="color:#D1D5DB;">·</span>
              <button type="button" id="rcb-sec-none" style="font-size:10px;color:#6B7280;background:none;border:none;cursor:pointer;font-weight:700;">Limpar</button>
            </span>
          </div>
          <div style="max-height:168px;overflow-y:auto;border:1px solid #E5E7EB;border-radius:8px;padding:8px 10px;margin-bottom:16px;display:grid;grid-template-columns:1fr 1fr;gap:2px 12px;">
            ${SECOES_RELATORIO.map(s=>`
              <label style="display:flex;align-items:center;gap:7px;font-size:12px;color:#374151;cursor:pointer;padding:4px 2px;">
                <input type="checkbox" data-rcb-sec="${s.key}" ${st.secoes.includes(s.key)?'checked':''} style="accent-color:#9D174D;width:15px;height:15px;flex-shrink:0;"/>
                ${s.label}
              </label>`).join('')}
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" id="rcb-cancel" style="flex:1;padding:11px;border:1.5px solid #E5E7EB;background:#fff;border-radius:8px;font-weight:700;cursor:pointer;color:#374151;">Cancelar</button>
            <button type="button" id="rcb-gen" style="flex:2;padding:11px;border:none;background:#9D174D;color:#fff;border-radius:8px;font-weight:700;cursor:pointer;">📄 Gerar Recibo</button>
          </div>
        </div>
      </div>
    </div>`;
    render();
    setTimeout(()=>{
      document.getElementById('mo')?.addEventListener('click', e=>{ if(e.target.id==='mo'){ S._modal=''; render(); } });
      document.getElementById('rcb-cancel')?.addEventListener('click', ()=>{ S._modal=''; render(); });
      // Abas Metas / Comissão detalhada (pages/relatorioMetas.js)
      document.querySelectorAll('[data-rel-tipo]').forEach(b=>{
        b.addEventListener('click', async ()=>{
          if (b.dataset.relTipo === 'vendas') return;
          const m = await import('./pages/relatorioMetas.js');
          m.abrirRelatorioExtra(b.dataset.relTipo, () => showReciboPeriodoModal(st.preset));
        });
      });
      document.querySelectorAll('[data-rcb-preset]').forEach(b=>{
        b.addEventListener('click', ()=>{
          st.preset = b.dataset.rcbPreset;
          if (st.preset !== 'custom') {
            const r = calc(st.preset);
            st.from = r.from; st.to = r.to;
          }
          renderM();
        });
      });
      document.getElementById('rcb-from')?.addEventListener('change', e=>{ st.from = e.target.value; });
      document.getElementById('rcb-to')?.addEventListener('change', e=>{ st.to = e.target.value; });
      document.getElementById('rcb-unit')?.addEventListener('change', e=>{ st.unit = e.target.value; });
      // Seções — marca/desmarca (não re-renderiza pra não perder foco/scroll)
      document.querySelectorAll('[data-rcb-sec]').forEach(cb=>{
        cb.addEventListener('change', ()=>{
          const k = cb.dataset.rcbSec;
          if (cb.checked) { if (!st.secoes.includes(k)) st.secoes.push(k); }
          else { st.secoes = st.secoes.filter(x => x !== k); }
          const cnt = document.getElementById('rcb-sec-count');
          if (cnt) cnt.textContent = `(${st.secoes.length}/${_allKeys.length})`;
        });
      });
      document.getElementById('rcb-sec-all')?.addEventListener('click', ()=>{ st.secoes = _allKeys.slice(); renderM(); });
      document.getElementById('rcb-sec-none')?.addEventListener('click', ()=>{ st.secoes = []; renderM(); });
      document.getElementById('rcb-gen')?.addEventListener('click', async ()=>{
        if (st.preset === 'custom') {
          st.from = document.getElementById('rcb-from')?.value || st.from;
          st.to   = document.getElementById('rcb-to')?.value   || st.to;
        }
        if (!st.from || !st.to || st.from > st.to) {
          toast('❌ Datas inválidas — verifique o intervalo', true);
          return;
        }
        if (!st.secoes || !st.secoes.length) {
          toast('❌ Marque ao menos uma seção pro relatório', true);
          return;
        }
        // Salva a seleção de seções pra próxima vez
        try { localStorage.setItem('fv_rel_secoes', JSON.stringify(st.secoes)); localStorage.setItem('fv_rel_itens_combo', '1'); } catch(_){}
        // Garante que tem pedidos do periodo carregados (igual relatorios)
        try {
          toast('⏳ Carregando pedidos do período...');
          // Por venda E por entrega: “Produtos entregues” precisa do que foi comprado antes.
          const { GET: _get } = await import('./services/api.js');
          const [porVenda, porEntrega] = await Promise.all([
            _get(`/orders?from=${st.from}&to=${st.to}&limit=5000`),
            _get(`/orders?scheduledFrom=${st.from}&scheduledTo=${st.to}&limit=5000`).catch(() => []),
          ]);
          const arr = [...(Array.isArray(porVenda) ? porVenda : []), ...(Array.isArray(porEntrega) ? porEntrega : [])];
          if (Array.isArray(arr) && arr.length) {
            const byId = new Map();
            for (const o of (S.orders || [])) { if (o?._id) byId.set(String(o._id), o); }
            for (const o of arr) {
              if (!o?._id) continue;
              const id = String(o._id);
              if (!byId.has(id)) byId.set(id, o);
              else byId.set(id, { ...byId.get(id), ...o });
            }
            S.orders = [...byId.values()];
          }
        } catch(e){ console.warn('[recibo periodo] fetch falhou:', e); }
        S._modal = '';
        render();
        const labelMap = { hoje:'Hoje', ontem:'Ontem', semana:'Últimos 7 dias', mes:'Este mês', mes_ant:'Mês anterior', custom:'Datas específicas' };
        // Comissão dos entregadores no PDF: vem da FUNÇÃO ÚNICA do backend.
        let comissoes;
        try {
          const r = await (await import('./services/api.js')).GET(`/comissoes/periodo?from=${st.from}&to=${st.to}`);
          comissoes = r?.colaboradores;
        } catch(e){ console.warn('[recibo periodo] comissões indisponíveis:', e); }
        const { gerarReciboPeriodo } = await import('./pages/relatorios.js');
        gerarReciboPeriodo({ from: st.from, to: st.to, unit: st.unit, label: labelMap[st.preset]||'', tab: S._relTab || 'geral', secoes: st.secoes, comissoes });
      });
    }, 30);
  };

  renderM();
}

// ── POPUP: REGISTRAR PAGAMENTO PENDENTE (RETIRADA) ──────────────
// Aparece ao clicar no badge "FALTA: R$ XX" do Dashboard. Pergunta
// a forma de pagamento (Dinheiro/Pix/Cartao), o valor pago e, se
// for Dinheiro, calcula troco. Ao confirmar, marca o pedido como
// Aprovado e zera o pickupParcialPendente.
// IMPORTANTE: usa partial DOM updates (sem re-render) ao digitar
// pra nao perder cursor do input — bug reportado pela Marcia.
function showPayPendingModal(orderId, amount){
  const order = S.orders.find(o => o._id === orderId);
  if(!order){ toast('Pedido nao encontrado', true); return; }
  // Arredonda valor devido pra 2 casas — evita float drift (55 vs 54.999)
  const valorDevido = Math.round((Number(amount) || 0) * 100) / 100;
  const EPS = 0.005; // tolerancia pra comparacao de centavos

  const st = { metodo:'', pagoStr: valorDevido.toFixed(2) };

  // Renderiza so a area dinamica (troco/aviso) sem mexer no input
  const refreshDynamic = () => {
    const pagoNum = Math.round((parseFloat(st.pagoStr)||0) * 100) / 100;
    const troco = (st.metodo==='Dinheiro') ? Math.max(0, pagoNum - valorDevido) : 0;
    const menor = pagoNum > 0 && (pagoNum + EPS < valorDevido);

    const dyn = document.getElementById('pp-dynamic');
    if (dyn) {
      dyn.innerHTML = `
        ${st.metodo==='Dinheiro' && troco>0 ? `
          <div style="background:#DCFCE7;border:1px solid #86EFAC;border-radius:8px;padding:10px 12px;margin-bottom:10px;font-size:13px;color:#065F46;font-weight:700;">
            💰 Troco: <span style="font-size:18px;">R$ ${troco.toFixed(2).replace('.',',')}</span>
          </div>` : ''}
        ${menor ? `
          <div style="background:#FEF3C7;border:1px solid #FCD34D;border-radius:8px;padding:8px 12px;margin-bottom:10px;font-size:12px;color:#92400E;font-weight:700;">
            ⚠️ Pagamento parcial: ainda vai faltar R$ ${(valorDevido - pagoNum).toFixed(2).replace('.',',')}, e o pedido continua marcado como FALTA.
          </div>` : ''}
      `;
    }
    const lblValor = document.getElementById('pp-amt-label');
    if (lblValor) lblValor.textContent = st.metodo==='Dinheiro' ? 'Valor recebido em dinheiro' : 'Valor pago';

    const btnConfirm = document.getElementById('pp-confirm');
    if (btnConfirm) {
      const disabled = !st.metodo || !(pagoNum > 0);
      btnConfirm.disabled = disabled;
      btnConfirm.style.background = disabled ? '#9CA3AF' : '#15803D';
      btnConfirm.style.cursor = disabled ? 'not-allowed' : 'pointer';
    }
  };

  // Atualiza visual dos botoes de metodo
  const refreshMetodoBtns = () => {
    document.querySelectorAll('[data-pp-met]').forEach(btn=>{
      const sel = btn.dataset.ppMet === st.metodo;
      btn.style.border = `2px solid ${sel?'#15803D':'#E5E7EB'}`;
      btn.style.background = sel?'#DCFCE7':'#fff';
      const lbl = btn.querySelector('span:nth-child(2)');
      if (lbl) {
        lbl.style.fontWeight = sel?'700':'500';
        lbl.style.color = sel?'#065F46':'#374151';
      }
    });
  };

  // Render inicial (1x so) — depois usa partial updates
  const metBtnHtml = (k, ic, lbl, hint='') => `
    <button type="button" data-pp-met="${k}" style="display:flex;flex-direction:column;align-items:center;gap:3px;padding:10px 6px;border:2px solid #E5E7EB;background:#fff;border-radius:10px;cursor:pointer;min-height:64px;justify-content:center;">
      <span style="font-size:20px;line-height:1;">${ic}</span>
      <span style="font-size:11px;font-weight:500;color:#374151;">${lbl}</span>
      ${hint?`<span style="font-size:9px;color:#6B7280;">${hint}</span>`:''}
    </button>`;

  S._modal = `<div class="mo" id="mo" style="backdrop-filter:blur(4px);">
    <div class="mo-box" onclick="event.stopPropagation()" style="max-width:480px;padding:0;overflow:hidden;border-radius:14px;">
      <div style="background:linear-gradient(135deg,#DC2626,#B91C1C);color:#fff;padding:16px 20px;">
        <div style="font-size:11px;opacity:.9;letter-spacing:.5px;text-transform:uppercase;">💰 Registrar Pagamento Pendente</div>
        <div style="font-size:18px;font-weight:800;margin-top:4px;">Pedido ${esc((() => {
          const n = order.orderNumber || order.numero;
          if (n) return '#'+String(n).replace(/^#/,'');
          // Fallback: ultimos 5 chars do _id em uppercase
          return '#'+String(order._id||'').slice(-5).toUpperCase();
        })())}</div>
        <div style="font-size:13px;opacity:.95;margin-top:2px;">${esc(order.recipient||order.clientName||'—')}</div>
        <div style="margin-top:10px;background:rgba(255,255,255,.18);border-radius:8px;padding:8px 12px;">
          <div style="font-size:11px;opacity:.85;">Valor que falta receber:</div>
          <div style="font-size:24px;font-weight:900;">R$ ${valorDevido.toFixed(2).replace('.',',')}</div>
        </div>
      </div>
      <div style="padding:18px 20px;background:#fff;">
        <div style="font-size:12px;font-weight:700;color:#1F2937;margin-bottom:8px;">Forma de pagamento</div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px;">
          ${metBtnHtml('Dinheiro','💵','Dinheiro','calc troco')}
          ${metBtnHtml('Pix','📱','Pix')}
          ${metBtnHtml('Cartão','💳','Cartão','débito/créd')}
        </div>
        <div id="pp-amt-label" style="font-size:12px;font-weight:700;color:#1F2937;margin-bottom:6px;">Valor pago</div>
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
          <span style="font-size:14px;font-weight:700;color:#6B7280;">R$</span>
          <input type="text" inputmode="decimal" id="pp-amt" value="${valorDevido.toFixed(2).replace('.',',')}"
            style="flex:1;padding:10px 12px;font-size:16px;font-weight:700;color:#DC2626;border:1.5px solid #E5E7EB;border-radius:8px;text-align:right;"/>
          <button type="button" id="pp-exact" style="padding:8px 12px;font-size:11px;border:1px solid #E5E7EB;background:#F3F4F6;border-radius:6px;cursor:pointer;">Exato</button>
        </div>
        <div id="pp-dynamic"></div>
        <div id="pp-comp-wrap" style="display:none;">${campoComprovanteHtml('ppc')}</div>
        <div style="display:flex;gap:8px;margin-top:12px;">
          <button type="button" id="pp-cancel" style="flex:1;padding:11px;border:1.5px solid #E5E7EB;background:#fff;border-radius:8px;font-weight:700;cursor:pointer;color:#374151;">Cancelar</button>
          <button type="button" id="pp-confirm" disabled style="flex:2;padding:11px;border:none;background:#9CA3AF;color:#fff;border-radius:8px;font-weight:700;cursor:not-allowed;">✅ Confirmar Recebimento</button>
        </div>
        <!-- Alternativa: cobrar o valor que falta ONLINE (link Pix/Cartão). Marcia (out/2026). -->
        <div style="margin-top:12px;padding-top:12px;border-top:1px dashed #E5E7EB;text-align:center;">
          <div style="font-size:11px;color:#6B7280;margin-bottom:6px;">ou envie um link pro cliente pagar o que falta online</div>
          <button type="button" id="pp-link" style="width:100%;padding:11px;border:1.5px solid #0EA5E9;background:#F0F9FF;color:#0369A1;border-radius:8px;font-weight:800;cursor:pointer;">🔗 Gerar link Pix / Cartão — R$ ${valorDevido.toFixed(2).replace('.',',')}</button>
        </div>
      </div>
    </div>
  </div>`;

  render();
  setTimeout(()=>{
    document.getElementById('mo')?.addEventListener('click', e=>{ if(e.target.id==='mo'){ S._modal=''; render(); } });
    document.getElementById('pp-cancel')?.addEventListener('click', ()=>{ S._modal=''; render(); });
    // 📎 Comprovante (Marcia 10/dez): Pix/Cartão pedem a foto do grupo.
    const getComp = ligarCampoComprovante('ppc');
    // Gerar link de pagamento (Pix/Cartão) pro valor que FALTA — cobra online.
    document.getElementById('pp-link')?.addEventListener('click', async ()=>{
      try {
        toast('⏳ Gerando link...');
        const r = await POST('/public/mp/create-preference', { orderId, amount: valorDevido });
        if (!r || !r.initPoint) throw new Error(r?.error || 'Resposta inválida');
        if (r.orderNumber) order.orderNumber = r.orderNumber;
        S._modal = ''; render();
        const mod = await import('./pages/pdv.js');
        if (mod.showMpLinkModal) mod.showMpLinkModal(order, r.initPoint, r.amount, { parcial: r.parcial, restante: r.restante, totalPedido: r.totalPedido });
        else { try { await navigator.clipboard.writeText(r.initPoint); toast('📋 Link copiado!'); } catch(_){ toast('Link: ' + r.initPoint); } }
      } catch (e) {
        const msg = String(e?.message||'').includes('nao configurado')
          ? '❌ Mercado Pago não configurado em Configurações > Integrações'
          : '❌ Erro ao gerar link: ' + (e?.message||'');
        toast(msg, true);
      }
    });
    document.querySelectorAll('[data-pp-met]').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        st.metodo = btn.dataset.ppMet;
        // Pra Pix/Cartao, fixa o valor exato
        if (st.metodo !== 'Dinheiro') {
          st.pagoStr = valorDevido.toFixed(2);
          const inp = document.getElementById('pp-amt');
          if (inp) inp.value = valorDevido.toFixed(2).replace('.',',');
        }
        refreshMetodoBtns();
        refreshDynamic();
        const cw = document.getElementById('pp-comp-wrap');
        if (cw) cw.style.display = (st.metodo === 'Pix' || st.metodo === 'Cartão') ? '' : 'none';
      });
    });
    document.getElementById('pp-exact')?.addEventListener('click', ()=>{
      st.pagoStr = valorDevido.toFixed(2);
      const inp = document.getElementById('pp-amt');
      if (inp) inp.value = valorDevido.toFixed(2).replace('.',',');
      refreshDynamic();
    });
    const amtInp = document.getElementById('pp-amt');
    if(amtInp){
      // Aceita virgula OU ponto (brasileiro). Normaliza pra ponto pra parseFloat.
      const parseBr = (s) => {
        const clean = String(s||'').replace(/\./g,'').replace(',','.').replace(/[^\d.]/g,'');
        return clean;
      };
      amtInp.addEventListener('input', e=>{
        st.pagoStr = parseBr(e.target.value);
        refreshDynamic(); // partial update - cursor preservado
      });
      // Foca SEM perder cursor (no fim do texto)
      amtInp.focus();
      const len = amtInp.value.length;
      try { amtInp.setSelectionRange(len, len); } catch(_){}
    }
      const _registrarPg = async ()=>{
        const finalMet = st.metodo;
        const finalPago = parseFloat(st.pagoStr) || 0;
        const finalTroco = (finalMet==='Dinheiro') ? Math.max(0, finalPago - valorDevido) : 0;
        if(!finalMet){ toast('Selecione a forma de pagamento', true); return; }
        // Marcia 10/dez: a loja dá baixa sem senha — Pix/Cartão com a foto do
        // comprovante, Dinheiro só com o valor. Gerência segue com a senha
        // (comprovante opcional pra ela).
        const imgComp = (finalMet === 'Pix' || finalMet === 'Cartão') ? getComp() : null;
        if (ehGerencia()) {
          if (!(await window.aprovarComSenha(order, { subtitulo:'Confirme a senha para registrar o pagamento' }))) { return; }
        } else if ((finalMet === 'Pix' || finalMet === 'Cartão') && !imgComp) {
          toast('📎 Anexe a foto do comprovante (a que mandaram no grupo)', true); return;
        }
        let comprovanteId = '';
        if (imgComp) {
          try { const r = await enviarComprovante(order, { metodo: finalMet, valor: Math.min(finalPago, valorDevido), imagem: imgComp }); comprovanteId = r?._id || ''; }
          catch (e) { toast('❌ Não consegui salvar o comprovante: ' + (e.message || ''), true); return; }
        }
        try {
          // Soma ao valor ja pago previamente (caso parcial)
          const jaPago = Number(order.pickupParcialPago)||0;
          const novoTotalPago = Math.round((jaPago + Math.min(finalPago, valorDevido)) * 100) / 100;
          // Recebeu menos que o devido: o resto continua como FALTA (Marcia 29/dez).
          const aindaFalta = Math.round(Math.max(0, valorDevido - finalPago) * 100) / 100;
          const payload = {
            paymentStatus: 'Aprovado',
            pickupParcialPago: novoTotalPago,
            pickupParcialPendente: aindaFalta,
            payment: finalMet,
            // Registra extras pra auditoria/historico + qual UNIDADE
            // recebeu (Marcia 09/jun: vai pra o caixa dessa unidade)
            pagamentoQuitacao: {
              data: new Date().toISOString(),
              metodo: finalMet,
              valorRecebido: finalPago,
              troco: finalTroco,
              colabNome: S.user?.name || S.user?.nome || '',
              colabEmail: S.user?.email || '',
              unidadeRecebida: S.user?.unit || S.user?.unidade || '',
              ...(comprovanteId ? { comprovanteId } : {}),
            }
          };
          const updated = await PUT('/orders/'+orderId, payload);
          // Marcia (02/jun/2026): atualiza pelo INDEX em S.orders (nao pela
          // referencia 'order', que pode ter virado stale se polling
          // substituiu S.orders durante o await do PUT — bug visivel:
          // badge 'FALTA PAGAR' continuava aparecendo apos pagar).
          const idxCur = (S.orders || []).findIndex(x => String(x._id) === String(orderId));
          const localPatch = {
            paymentStatus: 'Aprovado',
            pickupParcialPago: novoTotalPago,
            pickupParcialPendente: aindaFalta,
            payment: finalMet,
            pagamentoQuitacao: payload.pagamentoQuitacao,
          };
          if (idxCur >= 0) {
            S.orders[idxCur] = { ...S.orders[idxCur], ...localPatch, ...(updated || {}) };
          } else {
            // Pedido sumiu do cache — tambem atualiza a referencia antiga
            // (defesa, caso o cache seja repopulado depois)
            Object.assign(order, localPatch);
          }
          invalidateCache('orders');
          // Marcia (07/jun/2026): log detalhado do Falta-Pagar pra
          // auditoria — quem registrou, valor, metodo, troco, unidade.
          try {
            const { logActivity } = await import('./utils/helpers.js');
            logActivity('falta_pago', S.orders[idxCur] || order, {
              metodo: finalMet,
              valorRecebido: finalPago,
              valorDevido: valorDevido,
              troco: finalTroco,
              jaPago: jaPago,
              novoTotalPago: novoTotalPago,
              colabNome: S.user?.name || S.user?.nome || '',
              colabEmail: S.user?.email || '',
              colabUnidade: S.user?.unit || S.user?.unidade || '',
            });
          } catch(_){}
          S._modal = '';
          render();
          const msg = finalTroco>0
            ? `✅ Pagamento registrado · Troco R$ ${finalTroco.toFixed(2).replace('.',',')}`
            : (aindaFalta > 0 ? `✅ Pagamento parcial registrado · ainda falta R$ ${aindaFalta.toFixed(2).replace('.',',')}` : '✅ Pagamento registrado com sucesso');
          toast(msg);
        } catch(err){
          toast('Erro ao registrar: '+(err.message||err), true);
        }
      };
      // Um clique só: enquanto a foto sobe, o botão fica travado (antes dobrava o comprovante).
      let _registrando = false;
      document.getElementById('pp-confirm')?.addEventListener('click', async (ev)=>{
        if (_registrando) return;
        const b = ev.currentTarget, txt = b.innerHTML;
        _registrando = true; b.disabled = true; b.innerHTML = '⏳ Registrando…';
        try { await _registrarPg(); }
        finally { _registrando = false; if (b.isConnected) { b.disabled = false; b.innerHTML = txt; } }
      });
  }, 30);
}

// ── RENDER ──────────────────────────────────────────────────────
let _loadingSafetyTimer = null;
export function render(){
  clearTimeout(_loadingSafetyTimer);
  if(S.loading) _loadingSafetyTimer = setTimeout(()=>{ S.loading=false; try{render();}catch(e){} }, 120000);

  try{
    const root = document.getElementById('root');
    if(!root){ console.error('Elemento #root não encontrado'); return; }

    // ── PÁGINA PÚBLICA /entrega/:id ──────────────────────────
    // Acessada pelo QR code da comanda. Funciona sem login.
    const publicOrderId = getPublicOrderIdFromURL();
    if(publicOrderId){
      root.innerHTML = renderPedidoPublico();
      // Modal-root também é limpo (não queremos modais do sistema aqui)
      const mrootP = document.getElementById('modal-root');
      if(mrootP) mrootP.innerHTML = '';
      return;
    }

    if(!S.user){
      // URL sempre /login quando deslogado
      if(window.location.pathname !== '/login'){
        history.replaceState({page:'login'}, '', '/login');
      }
      root.innerHTML = renderLogin();
      try{bindLogin();}catch(e){console.error('bindLogin',e);}
      // PRE-AQUECE o backend (hit em /health) enquanto user digita
      // credenciais — quando der submit, conexao ja esta quente.
      // Reduz drasticamente o tempo do PRIMEIRO login do dia (Render
      // free cold-start de ~30s -> <1s).
      if (!window._fvBackendWarmed) {
        window._fvBackendWarmed = true;
        try {
          fetch('https://florevita-backend-2-0.onrender.com/health', {
            cache: 'no-store', signal: AbortSignal.timeout(30000),
          }).catch(()=>{});
        } catch(_){}
      }
    } else {
      // Se logado e URL é /login, redireciona para dashboard (ou página anterior)
      if(window.location.pathname === '/login'){
        const targetSlug = (S.page && S.page !== 'login') ? S.page : 'dashboard';
        history.replaceState({page:targetSlug}, '', '/'+targetSlug);
      }
      // Marcia (08/dez): redesenhar não pode tirar o cursor do campo em que a
      // atendente está digitando (PDV/fichas perdia letras e parecia apagar).
      let _foco = null;
      try { const ae = document.activeElement; if (ae && ae.id && root.contains(ae) && /^(INPUT|TEXTAREA)$/.test(ae.tagName)) _foco = { id: ae.id, a: ae.selectionStart, b: ae.selectionEnd }; } catch(_){}
      const _scrollY = window.scrollY;
      root.innerHTML = renderApp();
      try{ bindApp(); }catch(e){ console.error('bindApp erro:',e); }
      if (_foco) { try { const el = document.getElementById(_foco.id); if (el && !document.activeElement?.closest?.('#modal-root')) { el.focus({ preventScroll: true }); if (typeof _foco.a === 'number') el.setSelectionRange(Math.min(_foco.a, el.value.length), Math.min(_foco.b, el.value.length)); window.scrollTo(0, _scrollY); } } catch(_){} }
      // 🌸 Pop-up das prioridades do dia pra montagem (lista ainda vazia).
      import('./pages/prioridadesFlores.js').then(m => m.checarPopupPrioridades()).catch(() => {});
      // 🧾 Aviso de inventário pra quem é responsável.
      import('./pages/inventario.js').then(m => m.checarAvisoInventario()).catch(() => {});
      // 📦 Contagem semanal de embalagens coreanas (quinta 17h).
      import('./pages/coreanas.js').then(m => m.checarPopupCoreanas()).catch(() => {});
    }

    // Modal root fora do #root (no body) — não é destruído em re-render
    const mroot = document.getElementById('modal-root');
    if(mroot && mroot._currentModal !== S._modal){
      // ── PRESERVA VALORES DE FORMULARIO antes de re-renderizar ──
      // Bug: usuaria reportou que ao cadastrar cliente os campos sumiam
      // quando o sistema atualizava no fundo. Causa: showClientModal era
      // chamado de novo (ex: ao add/remove data especial) e re-construia
      // a string S._modal, perdendo o que ja tinha digitado.
      // Fix: captura inputs/selects/textareas com ID antes de trocar o
      // innerHTML e restaura depois. Tambem preserva o focus e selecao.
      const preserved = {};
      let activeElInfo = null;
      try {
        mroot.querySelectorAll('input[id], select[id], textarea[id]').forEach(el => {
          if (!el.id) return;
          if (el.type === 'checkbox' || el.type === 'radio') {
            preserved[el.id] = { checked: el.checked };
          } else if (el.type === 'file') {
            // File inputs nao podem ter value programaticamente — pula
          } else {
            preserved[el.id] = { value: el.value };
          }
        });
        const ae = document.activeElement;
        if (ae && ae.id && mroot.contains(ae)) {
          activeElInfo = {
            id: ae.id,
            selStart: ae.selectionStart,
            selEnd: ae.selectionEnd,
          };
        }
      } catch(_){}
      mroot.innerHTML = S._modal || '';
      mroot._currentModal = S._modal;
      // Restaura valores apos a troca
      try {
        for (const [id, data] of Object.entries(preserved)) {
          const el = document.getElementById(id);
          if (!el) continue;
          if ('checked' in data) el.checked = data.checked;
          else if ('value' in data && data.value && !el.value) el.value = data.value;
          // ^^^ so restaura se o novo template nao trouxe um value definido
          // (evita sobrescrever valores legitimos como masks aplicadas)
        }
        if (activeElInfo) {
          const ae = document.getElementById(activeElInfo.id);
          if (ae && typeof ae.focus === 'function') {
            ae.focus();
            try {
              if (typeof activeElInfo.selStart === 'number') {
                ae.setSelectionRange(activeElInfo.selStart, activeElInfo.selEnd);
              }
            } catch(_){}
          }
        }
      } catch(_){}
    }

    try{ _bindModalActions(); }catch(e){ console.error('_bindModalActions erro:',e); }

    // Garante que cliques dentro de qualquer modal não tragam efeito fora
    try{ _bindGlobalModalGuard(); }catch(e){}

  }catch(e){
    console.error('Erro de renderização:', e);
    const root = document.getElementById('root');
    if(root) root.innerHTML=`
    <div style="padding:40px;text-align:center;font-family:sans-serif;max-width:600px;margin:80px auto;">
      <div style="font-size:48px;margin-bottom:16px">⚠️</div>
      <h2 style="color:#c0392b;margin-bottom:12px">Erro ao carregar o sistema</h2>
      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:16px;text-align:left;margin-bottom:16px;">
        <code style="font-size:13px;color:#991b1b;word-break:break-all">${e.message}</code>
      </div>
      <button onclick="location.reload()" style="background:#8B2252;color:#fff;border:none;padding:12px 28px;border-radius:8px;font-size:14px;cursor:pointer;">🔄 Recarregar</button>
      <p style="font-size:12px;color:#6b7280;margin-top:12px">Se o erro persistir, pressione F12 → Console e envie o erro ao suporte.</p>
    </div>`;
  }
}

// ── MODAL ACTIONS — event delegation no #root ───────────────────
// Guard do modal — NO-OP agora.
// O bug de modal fechando foi resolvido movendo #modal-root para fora de #root.
// Handlers adicionais em fase de captura estavam bloqueando cliques nos botões.
function _bindGlobalModalGuard(){ /* desativado intencionalmente */ }

let _modalDelegateAttached = false;
function _bindModalActions(){
  if(!_modalDelegateAttached){
    const root = document.getElementById('root');
    if(!root) return;
    root.addEventListener('click', e=>{
      const t = e.target.closest('[data-action]');
      if(!t) return;
      e.stopPropagation();
      const action = t.dataset.action;
      const id     = t.dataset.id||null;
      try{
        switch(action){
          case 'close-modal': S._modal=''; render(); break;
          case 'save-client':   saveClient(id); break;
          case 'del-client':    deleteClient(id); break;
          case 'edit-client':   { const c=S.clients.find(x=>x._id===id); if(c) showClientModal(c); break; }
          case 'save-product':  saveProduct(id); break;
          case 'del-product':   deleteProduct(id); break;
          case 'view-order':    showOrderViewModal(id); break;
          case 'edit-order':    showEditOrderModal(id); break;
          case 'advance-order': advanceOrder(id); break;
          case 'print-comanda': printComanda(id); break;
          case 'print-card':    printCard(id); break;
          case 'confirm-delivery': showConfirmDeliveryModal(id); break;
          case 'edit-colab':    showColabModal(id); break;
          case 'del-colab':     deleteColab(id); break;
          case 'sync-colab':    syncColabToBackend(id); break;
          case 'edit-user':     showEditUserModal(id); break;
          case 'del-data-especial': {
            const [cid, didx] = (id||'').split('::');
            const datas = getDatasEspeciais(cid);
            datas.splice(parseInt(didx),1);
            saveDatasEspeciais(cid, datas);
            const cli = S.clients.find(x=>x._id===cid);
            showClientModal(cli);
            break;
          }
          case 'add-data-especial': {
            const cli = S.clients.find(x=>x._id===id);
            showAddDataEspecialModal(id, ()=>showClientModal(cli));
            break;
          }
        }
      }catch(err){ console.error('_bindModalActions:', action, err); }
    });
    _modalDelegateAttached = true;
  }
}

// ── BARRA DE ATALHOS DO CELULAR (Marcia out/2026) ───────────────
// 4 telas mais usadas que a pessoa pode abrir + "Menu" (abre a gaveta).
const _ATALHO_CURTO = { meuPainel: 'Meu painel', dashboard: 'Início', pedidos: 'Pedidos', pdv: 'Vender', producao: 'Produção', expedicao: 'Expedição', ponto: 'Ponto', caixa: 'Caixa', clientes: 'Clientes' };
function _barraCelular(nav) {
  const prio = ['meuPainel', 'dashboard', 'pedidos', 'pdv', 'producao', 'expedicao', 'ponto', 'caixa', 'clientes'];
  const itens = prio.map(k => nav.find(n => n.k === k)).filter(Boolean).slice(0, 4);
  return `<nav class="mob-nav" aria-label="Atalhos">
    ${itens.map(n => `<button type="button" class="mob-nav-it ${S.page === n.k ? 'on' : ''}" onclick="setPage('${n.k}')"><span>${n.i}</span><small>${_ATALHO_CURTO[n.k] || n.l}</small></button>`).join('')}
    <button type="button" class="mob-nav-it ${S.sidebarOpen ? 'on' : ''}" id="mob-nav-menu"><span>☰</span><small>Menu</small></button>
  </nav>`;
}
// Ao passar de celular pra computador (girar tablet, redimensionar), redesenha.
let _eraCelular = typeof window !== 'undefined' && window.innerWidth <= 768;
if (typeof window !== 'undefined') window.addEventListener('resize', () => {
  const agora = window.innerWidth <= 768;
  if (agora !== _eraCelular) { _eraCelular = agora; if (!agora) S.sidebarOpen = false; try { render(); } catch (_) {} }
});

// ── APP SHELL ───────────────────────────────────────────────────
function renderApp(){
  if(_isEntregador()){
    return renderAppEntregador();
  }

  const nav = [
    {k:'dashboard',l:'Dashboard',i:'📊',m:'dashboard',s:'Principal'},
    ...(Date.now() <= Date.parse('2026-11-28T03:59:59Z') ? [{k:'painelFF',l:'Painel Flower Friday',i:'🌸',m:'painelFF',s:'Principal'}] : []),
    {k:'pdv',l:'PDV (Vendas)',i:'🛒',m:'pdv',s:'Principal'},
    {k:'caixa',l:'Caixa',i:'💵',m:'caixa',s:'Principal'},
    {k:'pedidos',l:'Pedidos',i:'📋',m:'orders',s:'Principal', hide:['Entregador']},
    {k:'clientes',l:'Clientes',i:'👥',m:'clients',s:'Gestão'},
    {k:'produtos',l:'Produtos',i:'🌹',m:'products',s:'Gestão'},
    {k:'categorias',l:'Categorias',i:'🏷️',m:'categorias',s:'Gestão'},
    {k:'estoque',l:'Estoque',i:'📦',m:'stock',s:'Gestão'},
    {k:'etiquetas',l:'Etiquetas',i:'🏷️',m:'etiquetas',s:'Gestão'},
    {k:'cartoes',l:'Cartões',i:'💌',m:'cartoes',s:'Gestão'},
    {k:'polaroids',l:'Polaroids',i:'📸',m:'polaroids',s:'Gestão'},
    {k:'canecas',l:'Canecas',i:'☕',m:'polaroids',s:'Gestão'},
    {k:'recibos',l:'Recibos',i:'🧾',m:'recibos',s:'Gestão'},
    {k:'producao',l:'Produção',i:'🌿',m:'production',s:'Operação'},
    {k:'expedicao',l:'Expedição',i:'📤',m:'delivery',s:'Operação',hide:['Entregador']},
    {k:'fotosEntrega',l:'Fotos das Entregas',i:'📷',m:'delivery',s:'Operação',hide:['Entregador']},
    {k:'ponto',l:'Ponto Eletrônico',i:'🕐',m:'ponto',s:'Operação'},
    {k:'escala',l:'Escala'+(n=>n?` (${n})`:'')(pendenciasEscala()),i:'📅',m:'_alwaysOn',s:'Operação',hide:['Entregador']},
    {k:'mensagens',l:'Mensagens Prontas',i:'💬',m:'_alwaysOn',s:'Operação',hide:['Entregador','Contador']},
    // 💐 Orçamento de buquê: fica DENTRO do PDV (botão no topo), não no menu (Marcia 21/dez).
    {k:'financeiro',l:'Financeiro',i:'💰',m:'financial',s:'Financeiro'},
    {k:'notasFiscais',l:'Notas Fiscais',i:'🧾',m:'notasFiscais',s:'Financeiro'},
    {k:'relatorios',l:'Relatórios',i:'📈',m:'reports',s:'Financeiro'},
    // Out/2026: um menu só — Metas do mês, Meta da loja (TV) e Programa Estrelas.
    {k:'metas',l:'Metas',i:'🎯',m:'_alwaysOn',s:'Financeiro', adminOrGerente:true},
    {k:'saude',l:'Saúde do Sistema',i:'🩺',m:'saude',s:'Sistema', adminOnly:true},
    {k:'rh',l:'RH (Recursos Humanos)',i:'💼',m:'rh',s:'Config'},
    // Alertas saiu do menu (out/2026) — continua abrindo pelo 🔔 do topo.
    {k:'whatsapp',l:'WhatsApp',i:'💬',m:'whatsapp',s:'Sistema'},
    // Instagram movido pra seção Principal (logo abaixo de Pedidos)
    {k:'usuarios',l:'Usuários',i:'👤',m:'users',s:'Config'},
    {k:'colaboradores',l:'Colaboradores',i:'👥',m:'users',s:'Config'},
    // Modulo 'Impressão' removido do menu a pedido da Marcia (30/mai/2026).
    // pages/impressao.js e renderImpressao seguem importados pra acesso
    // direto via URL (/impressao) se precisar; basta descomentar a linha
    // abaixo pra reabilitar no menu.
    // {k:'impressao',l:'Impressão',i:'🖨️',m:'impressao',s:'Config'},
    {k:'backup',l:'Backup',i:'💾',m:'backup',s:'Config'},
    {k:'config',l:'Configurações',i:'⚙️',m:'config',s:'Config'},
    {k:'auditLogs',l:'Auditoria & Segurança',i:'🔒',m:'auditLogs',s:'Config'},
    {k:'avisos',l:'Avisos & Comunicados',i:'📣',m:'_alwaysOn',s:'Config', adminOrGerente:true},
    {k:'agenteTI',l:'Ajuda',i:'❓',m:'agenteTI',s:'Sistema'},
    {k:'ecommerce',l:'E-commerce',i:'🛒',m:'ecommerce',s:'E-commerce', adminOnly:true},
    {k:'meuPainel',l:'Meu Painel',i:'👤',m:'_alwaysOn',s:'Principal', hide:['Administrador','Entregador','Contador']},
  ].filter(n => {
    if (n.adminOnly && S.user?.role !== 'Administrador') return false;
    if (n.adminOrGerente) {
      const role = String(S.user?.role||'').toLowerCase();
      const cargo = String(S.user?.cargo||'').toLowerCase();
      const ehAG = role === 'administrador' || cargo === 'admin' || role === 'gerente' || cargo === 'gerente';
      if (!ehAG) return false;
    }
    if ((n.hide||[]).includes(_isEntregador()?'Entregador':papelReal())) return false;
    // '_alwaysOn' = item visivel para qualquer colab logado (sem checar
    // modulos do cadastro). Usado por Meu Painel — toda colab tem direito
    // a ver o proprio painel pessoal mesmo sem outros modulos liberados.
    if (n.m === '_alwaysOn') return true;
    return can(n.m);
  });

  // ── GUARDA DE ACESSO POR PÁGINA ─────────────────────────────
  // Valida se o usuário tem permissão para acessar a página atual.
  // Se não tem, redireciona para o primeiro módulo permitido no menu.
  const pageToMod = {
    dashboard:'dashboard', pdv:'pdv', caixa:'caixa', pedidos:'orders',
    clientes:'clients', produtos:'products', categorias:'categorias',
    estoque:'stock', etiquetas:'etiquetas', cartoes:'cartoes', polaroids:'polaroids', canecas:'polaroids', recibos:'recibos', cupons:'cupons', fidelidade:'fidelidade', saude:'saude', producao:'production', expedicao:'delivery',
    ponto:'ponto', financeiro:'financial', relatorios:'reports', metas:'_alwaysOn', rh:'rh', 
    alertas:'alertas', whatsapp:'whatsapp', usuarios:'users',
    colaboradores:'users', impressao:'impressao', backup:'backup',
    config:'config', ecommerce:'ecommerce', 
    notasFiscais:'notasFiscais', auditLogs:'auditLogs',
    agenteTI:'agenteTI',
    entregador:'delivery',
    painelFF:'painelFF', // 🌸 painel da Flower Friday (admin/gerente)
    fotosEntrega:'delivery', // 📷 galeria das fotos das entregas (Marcia 26/out)
    acompanhamento:'delivery', // painel de acompanhamento das entregas
    meuPainel:'_alwaysOn', // qualquer colab logado pode acessar o proprio painel
    metasCanais:'_alwaysOn', campanha:'_alwaysOn', // antigos endereços → menu Metas
    orcamento:'_alwaysOn', escala:'_alwaysOn',
    mensagens:'_alwaysOn', // Mensagens Prontas — liberado a todas (add so admin/gerente)
  };
  const currentMod = pageToMod[S.page];
  if(currentMod && currentMod !== '_alwaysOn' && !can(currentMod)){
    // Página atual não permitida — vai para a primeira do menu ou mostra vazio
    if(nav.length > 0){
      S.page = nav[0].k;
      try{ localStorage.setItem('fv_page', S.page); }catch(_){}
    } else {
      // Nenhum módulo permitido — mostra tela de sem acesso
      return `
${renderSidebar(nav, 0, 0)}
<div class="main">
  ${renderTopbar()}
  <div class="content">
    <div class="card" style="text-align:center;padding:60px 30px;max-width:500px;margin:40px auto;">
      <div style="font-size:60px;margin-bottom:20px;">🔒</div>
      <h2 style="font-size:20px;color:var(--ink);margin-bottom:12px;">Acesso restrito</h2>
      <p style="color:var(--muted);font-size:14px;line-height:1.6;margin-bottom:20px;">
        Seu usuário ainda não tem permissão para acessar nenhum módulo.<br>
        Peça ao <strong>Administrador</strong> para liberar os módulos necessários em <strong>Colaboradores</strong>.
      </p>
      <button class="btn btn-ghost btn-sm" id="btn-logout">Sair</button>
    </div>
  </div>
</div>`;
    }
  }

  const pages={escala:renderEscala,orcamento:renderOrcamento,recibos:renderRecibos,dashboard:renderDashboard,pdv:renderPDV,pedidos:renderPedidos,clientes:renderClientesHub,produtos:renderProdutos,estoque:renderEstoque,producao:renderProducao,expedicao:renderExpedicao,entregador:renderAppEntregador,financeiro:renderFinanceiro,relatorios:renderRelatorios,alertas:renderAlertas,usuarios:renderUsuarios,colaboradores:renderColaboradores,config:renderConfig,ponto:renderPonto,caixa:renderCaixa,backup:renderBackup,whatsapp:renderWhatsApp,ecommerce:renderEcommerce,categorias:renderCategorias,notasFiscais:renderNotasFiscais,auditLogs:renderAuditLogs,agenteTI:renderAgenteTI,meuPainel:renderMeuPainel,metas:renderMetasHub,metasCanais:()=>{ S._metasTab='mes'; return renderMetasHub(); },campanha:()=>{ S._metasTab='estrelas'; return renderMetasHub(); },rh:renderRH,avisos:renderAvisos,mensagens:renderMensagens,etiquetas:renderEtiquetas,cartoes:renderCartoes,polaroids:renderPolaroids,canecas:renderCanecas,fotosEntrega:renderFotosEntrega,painelFF:renderPainelFF,cupons:()=>{ S._cliTab='cupons'; return renderClientesHub(); },fidelidade:()=>{ S._cliTab='fidelidade'; return renderClientesHub(); },saude:renderSaude,acompanhamento:()=>`<div class="empty card"><div class="empty-icon">📡</div><p>O <strong>Painel de Delivery</strong> foi desativado.</p><button class="btn btn-ghost btn-sm" onclick="setPage('expedicao')" style="margin-top:10px;">← Ir para Expedição</button></div>`};
  const content = (()=>{ try{ return pages[S.page] ? pages[S.page]() : `<div class="empty card"><div class="empty-icon">🌸</div><p>Em desenvolvimento</p></div>`; }catch(e){ console.error('[render '+S.page+']',e); return `<div class="card" style="color:var(--red);padding:20px;">⚠️ Erro ao carregar o módulo. <button onclick="setPage('dashboard')" class="btn btn-ghost btn-sm" style="margin-top:8px;">← Dashboard</button><br/><small style="color:var(--muted)">${e.message}</small></div>`; } })();
  // Sino: contagem de notificacoes nao-lidas (le direto do localStorage
  // para nao precisar de await dentro de render() sync)
  const pendingAlerts = (() => {
    try {
      const raw = localStorage.getItem('fv_notifications_v1');
      if (!raw) return 0;
      const arr = JSON.parse(raw) || [];
      return arr.filter(n => !n.dismissed && !n.read).length;
    } catch(e) { return 0; }
  })();
  const newOrders = S.orders.filter(o=>o.status==='Aguardando').length;

  // Banner de trial DESATIVADO neste sistema (era pra versao offline futura).
  const trialBanner = '';

  // ── BANNER SYSTEM-WIDE (avisos pras colabs) ─────────────────
  // Polled em background a cada 30s. Quando admin/sistema ativa via
  // emergency endpoint, mostra faixa colorida no topo de TODAS as
  // colabs logadas. Usado pra avisar de manutencao/instabilidade.
  let _sysAlertBanner = '';
  if (S._systemAlert && S._systemAlert.active) {
    const a = S._systemAlert;
    const colors = {
      red:    { bg:'#FEE2E2', border:'#DC2626', text:'#7F1D1D' },
      yellow: { bg:'#FEF3C7', border:'#D97706', text:'#78350F' },
      blue:   { bg:'#DBEAFE', border:'#1D4ED8', text:'#1E40AF' },
      green:  { bg:'#DCFCE7', border:'#15803D', text:'#14532D' },
    };
    const c = colors[a.color] || colors.yellow;
    _sysAlertBanner = `<div style="background:${c.bg};border-bottom:2px solid ${c.border};color:${c.text};padding:10px 20px;text-align:center;font-weight:700;font-size:13px;line-height:1.4;display:flex;align-items:center;justify-content:center;gap:10px;">
      <span style="font-size:18px;">${a.color==='red'?'🚨':a.color==='green'?'✅':a.color==='blue'?'ℹ️':'⚠️'}</span>
      <span>${(a.message||'').replace(/</g,'&lt;')}</span>
    </div>`;
  }

  return `
${S.sidebarOpen?`<div style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:99" id="sb-overlay"></div>`:''}
${renderSidebar(nav, pendingAlerts, newOrders)}
<div class="main">
  ${renderTopbar()}
  ${_sysAlertBanner}
  ${trialBanner}
  <div class="content" id="page-content">
    ${content}
  </div>
</div>
${_barraCelular(nav)}
${S.loading?'<div class="loading"><div class="spin"></div></div>':''}
${S.toast?'<div class="toast" style="'+(S.toast.err?'background:var(--red)':'')+'">'+(S.toast.msg||'')+'</div>':''}
`;
}

// ── BINDINGS ────────────────────────────────────────────────────
function bindApp(){
  // ENTREGADOR: bindings exclusivos — sem menu, sem navegação
  if(_isEntregador()){
    document.getElementById('btn-logout')?.addEventListener('click', logout);
    const doRefresh = () => {
      S.loading=true; render();
      GET('/orders').then(o=>{ if(o&&o.length) S.orders=o; }).catch(()=>{}).finally(()=>{ S.loading=false; render(); });
    };
    document.getElementById('btn-refresh-rota')?.addEventListener('click', doRefresh);
    document.getElementById('btn-refresh-rota2')?.addEventListener('click', doRefresh);
    document.querySelectorAll('[data-open-confirm]').forEach(b =>
      b.addEventListener('click', () => showConfirmDeliveryModal(b.dataset.openConfirm))
    );
    try{ bindRotaButtons(); }catch(e){ console.error('bindRotaButtons', e); }
    return;
  }

  document.querySelectorAll('.sb-item[data-page]').forEach(el=>el.addEventListener('click',()=>setPage(el.dataset.page)));
  document.getElementById('btn-logout')?.addEventListener('click',logout);
  // Marcia (12/jun/2026): botao discreto "Sair de todos dispositivos"
  // Disponivel apenas pra admin e gerente. Confirma + chama backend +
  // faz logout local depois.
  document.getElementById('btn-logout-all')?.addEventListener('click', async () => {
    const conf = confirm(
      '🔐 Desconectar de TODOS os dispositivos?\n\n' +
      'Todas as sessoes ativas (computador, celular, tablet) vao ser encerradas.\n' +
      'Voce vai precisar fazer login novamente em cada um.\n\n' +
      'Continuar?'
    );
    if (!conf) return;
    try {
      await POST('/auth/logout-all-devices', {});
      toast('🔐 Todos dispositivos desconectados. Saindo agora...');
      setTimeout(() => logout(), 800);
    } catch (e) {
      toast('❌ Erro: ' + (e?.message || 'falha'), true);
    }
  });
  document.getElementById('btn-change-pass')?.addEventListener('click', () => {
    import('./components/changePasswordModal.js').then(m => m.openChangePasswordModal?.()).catch(()=>{});
  });
  document.getElementById('mob-toggle')?.addEventListener('click',()=>{S.sidebarOpen=!S.sidebarOpen;render();});
  document.getElementById('mob-nav-menu')?.addEventListener('click',()=>{S.sidebarOpen=!S.sidebarOpen;render();});
  document.getElementById('sb-overlay')?.addEventListener('click',()=>{S.sidebarOpen=false;render();});
  document.getElementById('btn-sidebar-toggle')?.addEventListener('click',()=>{
    S.sidebarCollapsed=!S.sidebarCollapsed;
    localStorage.setItem('fv_sidebar_collapsed', S.sidebarCollapsed?'1':'0');
    render();
  });
  bindPageActions();
}

function bindPageActions(){
  // ── DASHBOARD ─────────────────────────────────────────────────
  if(S.page==='dashboard'){
    // Search
    // Busca do dashboard — debounce 550ms + restaura foco/cursor (era
    // render() sincrono que perdia o foco do input a cada tecla).
    {
      let _dashSearchT = null;
      document.getElementById('dash-search')?.addEventListener('input', e=>{
        S._dashSearch = e.target.value;
        import('./utils/helpers.js').then(m => m.triggerServerOrderSearch?.(e.target.value));
        clearTimeout(_dashSearchT);
        _dashSearchT = setTimeout(() => {
          requestAnimationFrame(() => {
            render();
            requestAnimationFrame(() => {
              const el = document.getElementById('dash-search');
              if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
            });
          });
        }, 550);
      });
      document.getElementById('dash-search')?.addEventListener('keydown', e => {
        if (e.key === 'Escape') { S._dashSearch=''; render(); }
      });
    }
    // Filters
    document.getElementById('dash-filter-status')?.addEventListener('change', e=>{
      S._dashStatus = e.target.value;
      render();
    });
    document.getElementById('dash-filter-payment')?.addEventListener('change', e=>{
      S._dashPayment = e.target.value;
      render();
    });
    document.getElementById('dash-filter-unit')?.addEventListener('change', e=>{
      S._dashUnit = e.target.value;
      render();
    });
    // Toggle Lista/Rota
    document.querySelectorAll('[data-dash-view]').forEach(b=>{
      b.addEventListener('click', () => {
        S._dashView = b.dataset.dashView;
        render();
      });
    });
    // Date filter
    document.querySelectorAll('[data-dash-date]').forEach(b => {
      b.addEventListener('click', () => {
        S._dashDate = b.dataset.dashDate;
        render();
      });
    });
    document.getElementById('dash-filter-date-custom')?.addEventListener('change', e => {
      S._dashDate = e.target.value;
      render();
    });
    // Refresh
    document.getElementById('btn-dash-refresh')?.addEventListener('click', ()=>recarregarDados());
    // Prioridade de Montagem — botão ⭐ em cada pedido (máx 3)
    document.querySelectorAll('[data-prio-toggle]').forEach(b=>{
      b.addEventListener('click', ()=>{
        import('./pages/dashboard.js').then(m => m.togglePrioridadeMontagem && m.togglePrioridadeMontagem(b.dataset.prioToggle)).catch(()=>{});
      });
    });
    // ── PEDIDO EDITADO: ⚠️ balançando — clique abre o que mudou (antes→depois)
    // + botão "Estou ciente, irei reimprimir". Marcia (out/2026).
    document.querySelectorAll('[data-ack-editado]').forEach(b=>{
      b.addEventListener('click', (ev)=>{
        ev.stopPropagation();
        import('./pages/dashboard.js').then(m => m.showPedidoEditadoModal && m.showPedidoEditadoModal(b.dataset.ackEditado)).catch(()=>{});
      });
    });
    // Status dropdowns - inline change (OPTIMISTIC: UI instantaneo)
    document.querySelectorAll('[data-status-select]').forEach(sel=>{
      sel.addEventListener('change', async e=>{
        const id = sel.dataset.statusSelect;
        const newStatus = e.target.value;
        const order = S.orders.find(o=>o._id===id);
        const statusAntigo = order?.status;
        // Cancelamento: exige motivo + senha (operacao sensivel)
        if (newStatus === 'Cancelado' && statusAntigo !== 'Cancelado') {
          const rC = await window.pedirSenhaOperacao({ titulo:'🚫 Cancelar pedido', subtitulo:'Informe o motivo e a senha para confirmar', pedirMotivo:true, corHeader:'#DC2626' });
          if (!rC) { sel.value = statusAntigo; return; }
          try {
            await PUT('/orders/'+id, { status:'Cancelado', motivoCancelamento:rC.motivo, canceladoEm:new Date().toISOString(), canceladoPor:(S.user?.name||S.user?.nome||'') });
            if(order){ order.status='Cancelado'; order.motivoCancelamento=rC.motivo; order.canceladoEm=new Date().toISOString(); }
            invalidateCache('orders'); render(); toast('🚫 Pedido cancelado.');
          } catch(err){ if(order) order.status=statusAntigo; sel.value=statusAntigo; render(); toast('❌ Erro ao cancelar: '+(err.message||''), true); }
          return;
        }
        const escolha = await (await import('./services/escolhaPronto.js')).escolherNoPronto(order, newStatus);
        if (!escolha) { sel.value = statusAntigo; return; }
        // 1) UI imediata
        if(order) order.status = newStatus;
        invalidateCache('orders');
        render();
        toast('Status atualizado: '+newStatus);
        // 2) Persiste em background — reverte se falhar
        try {
          await PATCH('/orders/'+id+'/status', {status: newStatus});
          escolha.gravar();
        } catch(err) {
          if(order) order.status = statusAntigo;
          render();
          toast('❌ Erro: revertido pra '+statusAntigo, true);
        }
      });
    });
    // Actions
    document.querySelectorAll('[data-edit-order]').forEach(b=>b.addEventListener('click',()=>{
      if (typeof window._tryEditOrder === 'function') window._tryEditOrder(b.dataset.editOrder);
      else showEditOrderModal(b.dataset.editOrder);
    }));
    document.querySelectorAll('[data-print-comanda]').forEach(b=>b.addEventListener('click',()=>printComanda(b.dataset.printComanda)));
    // Click no nome do destinatario abre comanda SEM marcar como impressa
    document.querySelectorAll('[data-view-comanda]').forEach(b=>b.addEventListener('click',()=>viewComanda(b.dataset.viewComanda)));
    document.querySelectorAll('[data-confirm]').forEach(b=>b.addEventListener('click',()=>showConfirmDeliveryModal(b.dataset.confirm)));
    document.querySelectorAll('[data-print-card]').forEach(b=>b.addEventListener('click',()=>printCard(b.dataset.printCard)));

    // ── PAGAMENTO PENDENTE NA RETIRADA — popup p/ registrar quitacao ──
    document.querySelectorAll('[data-pay-pending]').forEach(b=>{
      b.addEventListener('click', ()=>{
        const orderId = b.dataset.payPending;
        const amount  = parseFloat(b.dataset.payAmount)||0;
        showPayPendingModal(orderId, amount);
      });
    });

    // Checkbox selection
    const updateSelCount = ()=>{
      const el = document.getElementById('dash-selected-count');
      const caixas = [...document.querySelectorAll('[data-check-order]')];
      const naTela = caixas.filter(c=>selectedOrders.includes(c.dataset.checkOrder)).length;
      const fora = selectedOrders.length - naTela;
      if(el) el.textContent = selectedOrders.length+' selecionados'+(fora>0?` (${fora} fora desta lista)`:'');
      const lim = document.getElementById('btn-dash-limpar-sel');
      if(lim) lim.style.display = selectedOrders.length ? '' : 'none';
      const marcar = (cb, lista)=>{
        const n = lista.filter(c=>c.checked).length;
        cb.checked = lista.length>0 && n===lista.length;
        cb.indeterminate = n>0 && n<lista.length;
      };
      document.querySelectorAll('[data-check-turno]').forEach(cb=>marcar(cb, caixas.filter(c=>c.dataset.turno===cb.dataset.checkTurno)));
      const todos = document.getElementById('dash-select-all');
      if(todos) marcar(todos, caixas);
    };
    updateSelCount();
    // Marca/desmarca o turno inteiro sem mexer na seleção dos outros turnos
    document.querySelectorAll('[data-check-turno]').forEach(cb=>{
      cb.addEventListener('change', ()=>{
        document.querySelectorAll(`[data-check-order][data-turno="${cb.dataset.checkTurno}"]`).forEach(c=>{
          c.checked = cb.checked;
          const id = c.dataset.checkOrder, i = selectedOrders.indexOf(id);
          if(cb.checked && i<0) selectedOrders.push(id);
          if(!cb.checked && i>=0) selectedOrders.splice(i,1);
        });
        updateSelCount();
      });
    });
    document.getElementById('btn-dash-limpar-sel')?.addEventListener('click', ()=>{
      selectedOrders.length = 0;
      document.querySelectorAll('[data-check-order]').forEach(c=>{ c.checked = false; });
      updateSelCount();
    });
    document.getElementById('dash-select-all')?.addEventListener('change', e=>{
      const checked = e.target.checked;
      selectedOrders.length = 0;
      document.querySelectorAll('[data-check-order]').forEach(cb=>{
        cb.checked = checked;
        if(checked) selectedOrders.push(cb.dataset.checkOrder);
      });
      updateSelCount();
    });
    document.querySelectorAll('[data-check-order]').forEach(cb=>{
      cb.addEventListener('change', e=>{
        const id = cb.dataset.checkOrder;
        if(e.target.checked){
          if(!selectedOrders.includes(id)) selectedOrders.push(id);
        } else {
          const idx = selectedOrders.indexOf(id);
          if(idx>-1) selectedOrders.splice(idx,1);
        }
        updateSelCount();
      });
    });

    // Impressão em massa: na ordem em que aparecem na lista
    const idsNaOrdem = ()=>{
      const tela = [...document.querySelectorAll('[data-check-order]')].map(c=>c.dataset.checkOrder).filter(id=>selectedOrders.includes(id));
      return [...new Set([...tela, ...selectedOrders])];
    };
    document.getElementById('btn-dash-print')?.addEventListener('click', async ()=>{
      if(!selectedOrders.length){ toast('Selecione os pedidos na lista para imprimir as comandas'); return; }
      await printComandasBatch(idsNaOrdem());
    });
    document.getElementById('dash-falta-imprimir')?.addEventListener('click', ()=>{ S._dashFalta = !S._dashFalta; render(); });
    document.getElementById('btn-dash-ja-impressas')?.addEventListener('click', async ()=>{
      if(!selectedOrders.length){ toast('Selecione os pedidos que já foram impressos'); return; }
      (await import('./services/comandaImpressa.js')).perguntarImpressao(idsNaOrdem(), true);
    });
    document.getElementById('btn-dash-print-cards')?.addEventListener('click', async ()=>{
      if(!selectedOrders.length){ toast('Selecione os pedidos na lista para imprimir os cart\u00f5es'); return; }
      await printCardsBatch(idsNaOrdem());
    });

    // Bulk confirm delivery
    document.getElementById('btn-dash-confirm')?.addEventListener('click', async ()=>{
      if(!selectedOrders.length){ toast('Selecione pedidos para confirmar'); return; }
      for(const id of selectedOrders){ showConfirmDeliveryModal(id); }
    });

    // Payment selects — atualiza o STATUS de aprovação do pagamento (paymentStatus)
    document.querySelectorAll('[data-payment-select]').forEach(sel=>{
      sel.addEventListener('change', async e=>{
        const id = sel.dataset.paymentSelect;
        const val = e.target.value;
        // Aprovacao manual de pagamento: exige senha (operacao sensivel)
        const _ordPg = S.orders.find(o=>o._id===id);
        const _antigoPg = _ordPg?.paymentStatus;
        let _formaPg = null;
        if (['Aprovado','Pago','Pago na Entrega','Recebido'].includes(val) && val !== _antigoPg) {
          const _ap = await window.aprovarComSenha(_ordPg);
          if (!_ap) { sel.value = _antigoPg || ''; render(); return; }
          if (typeof _ap === 'object') _formaPg = _ap; // atendente: já veio com a forma e o comprovante
        }
        // Aprovação manual: por onde o pagamento entrou? (Marcia 10/dez)
        { const fr = await import('./services/formaRecebimento.js');
          if (!_formaPg && fr.ehAprovacaoManual(_antigoPg, val)) {
            _formaPg = await fr.perguntarFormaRecebimento(_ordPg);
            if (!_formaPg) { sel.value = _antigoPg || ''; render(); return; }
          } }
        // Aprovado → Cancelado: estornado ou crédito na loja? (Marcia 09/dez)
        let _destPg = null;
        { const cc = await import('./services/creditoCliente.js');
          if (cc.precisaPerguntarDestino(_antigoPg, val)) {
            _destPg = await cc.perguntarDestinoPagamentoCancelado(_ordPg);
            if (!_destPg) { sel.value = _antigoPg || ''; render(); return; }
          } }
        const colorMap = {
          'Aprovado':'background:#D1FAE5;color:#065F46;border-color:#A7F3D0;',
          'Ag. Pagamento':'background:#FEF3C7;color:#92400E;border-color:#FDE68A;',
          'Pagar na Entrega':'background:#FFEDD5;color:#9A3412;border-color:#FED7AA;'
        };
        sel.style.cssText = (colorMap[val]||'')+' border:1px solid;border-radius:20px;padding:3px 8px;font-size:10px;font-weight:600;cursor:pointer;outline:none;';
        try {
          const _extraPg = _formaPg ? { ..._formaPg } : _destPg ? { pagamentoCanceladoDestino: _destPg.destino, pagamentoCanceladoValorCredito: _destPg.valor || 0, pagamentoCanceladoPor: S.user?.name || '', pagamentoCanceladoEm: new Date().toISOString() } : {};
          await PUT('/orders/'+id, {paymentStatus: val, ..._extraPg});
          const order = S.orders.find(o=>o._id===id);
          if(order) Object.assign(order, { paymentStatus: val, ..._extraPg });
          invalidateCache('orders');
          toast('Pagamento atualizado: '+val);
          render();
        } catch(err){
          toast('Erro ao atualizar pagamento: '+err.message, true);
        }
      });
    });

    // Time inputs — salva horário ao mudar (sem re-render para não perder foco)
    document.querySelectorAll('[data-time-start]').forEach(inp=>{
      inp.addEventListener('change', async e=>{
        const id = inp.dataset.timeStart;
        try {
          await PUT('/orders/'+id, {scheduledTime: e.target.value});
          const order = S.orders.find(o=>o._id===id);
          if(order) order.scheduledTime = e.target.value;
          invalidateCache('orders');
        } catch(err){ toast('Erro: '+err.message, true); }
      });
    });
    document.querySelectorAll('[data-time-end]').forEach(inp=>{
      inp.addEventListener('change', async e=>{
        const id = inp.dataset.timeEnd;
        try {
          await PUT('/orders/'+id, {scheduledTimeEnd: e.target.value});
          const order = S.orders.find(o=>o._id===id);
          if(order) order.scheduledTimeEnd = e.target.value;
          invalidateCache('orders');
        } catch(err){ toast('Erro: '+err.message, true); }
      });
    });
  }

  // ── PDV ────────────────────────────────────────────────────────
  if(S.page==='pdv'){
    let _searchTimeout = null;
    const pdvSearchUpdate = (val) => {
      PDV.clientSearch = val;
      const box = document.getElementById('pdv-search-results');
      if(!box) return;
      if(!val || val.length < 2){ box.innerHTML=''; return; }
      // Marcia (jul/2026): busca robusta — casa NOME (sem acento) OU
      // TELEFONE/CPF por dígitos, mesmo com espaço/traço no que foi digitado.
      // Antes só tratava como telefone se fosse TUDO dígito, então "92 99300"
      // virava busca por nome e não achava ninguém.
      const _normP = s => String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
      const valN = _normP(val);
      const dig = val.replace(/\D/g,'');
      // Marcia (13/nov): o PDV só tem os 2.000 clientes mais recentes (são 8.500)
      // e muitos telefones antigos estão sem o 9 da frente — por isso cliente já
      // cadastrado "não aparecia". Agora compara pelos 8 últimos dígitos e busca
      // também no servidor, em todos os clientes.
      const dig8 = dig.length >= 8 ? dig.slice(-8) : '';
      const _srv = (PDV._srvBusca && PDV._srvBusca.q === val) ? PDV._srvBusca : null;
      const _locais = S.clients.filter(c=>{
        if(_normP(c.name).includes(valN)) return true;
        if(dig.length >= 3){
          const tel = String(c.phone||c.telefone||'').replace(/\D/g,'');
          if(tel.includes(dig)) return true;
          if(dig8 && tel.length >= 8 && tel.slice(-8) === dig8) return true;
          const doc = String(c.cpf||c.cnpj||c.cpfCnpj||'').replace(/\D/g,'');
          if(doc && doc.includes(dig)) return true;
        }
        return false;
      });
      const _vistos = new Set();
      const matches = [..._locais, ...(_srv ? _srv.lista : [])].filter(c => c && c._id && !_vistos.has(String(c._id)) && _vistos.add(String(c._id))).slice(0,8);
      // Busca no servidor (uma vez por termo); quando chegar, redesenha.
      if(!_srv && (dig.length >= 4 || valN.length >= 3)){
        PDV._srvBusca = { q: val, lista: [], carregando: true };
        GET('/clients/buscar?q=' + encodeURIComponent(val) + '&limit=20').then(r => {
          if(PDV.clientSearch !== val) return;
          const lista = (Array.isArray(r) ? r : []).map(c => ({ ...c, name: c.name || c.nome || '', phone: c.phone || c.telefone || '' }));
          for(const c of lista) if(!S.clients.some(x => String(x._id) === String(c._id))) S.clients.push(c);
          PDV._srvBusca = { q: val, lista, carregando: false };
          pdvSearchUpdate(val);
        }).catch(() => { if(PDV._srvBusca?.q === val) { PDV._srvBusca.carregando = false; pdvSearchUpdate(val); } });
      }
      const _procurando = !!(PDV._srvBusca && PDV._srvBusca.q === val && PDV._srvBusca.carregando);
      const pickItem = (id) => {
        const c = S.clients.find(x=>x._id===id);
        if(!c) return;
        PDV.clientId=c._id; PDV.clientName=c.name; PDV.clientPhone=c.phone||'';
        PDV.clientSearch=''; box.innerHTML=''; render();
      };
      const newCli = () => {
        PDV._showQuickReg=true;
        const isN=/^[\d\s()+.-]+$/.test(PDV.clientSearch) && PDV.clientSearch.replace(/\D/g,'').length>=3;
        if(isN) PDV._quickPhone=PDV.clientSearch; else PDV._quickName=PDV.clientSearch;
        render();
        setTimeout(()=>{
          if(isN) { const el=document.getElementById('qr-phone'); if(el){el.value=PDV.clientSearch;document.getElementById('qr-name')?.focus();} }
          else    { const el=document.getElementById('qr-name');  if(el){el.value=PDV.clientSearch;document.getElementById('qr-phone')?.focus();} }
        },60);
      };
      if(matches.length===0 && _procurando){
        box.innerHTML='<div style="font-size:12px;color:var(--muted);padding:10px;">🔎 Procurando em todos os clientes…</div>';
      } else if(matches.length===0){
        box.innerHTML=`<div style="background:var(--petal);border-radius:8px;padding:12px;margin-top:6px;border:1px solid var(--rose-l);">
          <div style="font-size:12px;color:var(--rose);font-weight:700;margin-bottom:2px;">📵 Cliente não encontrado</div>
          <div style="font-size:11px;color:var(--muted);margin-bottom:8px;">Nenhum resultado para "${val}"</div>
          <button id="pdv-new-cli-btn-inline" class="btn btn-primary btn-sm" style="width:100%;justify-content:center;">➕ Cadastrar "${val}" como novo cliente</button>
        </div>`;
        {const _el=document.getElementById('pdv-new-cli-btn-inline');if(_el)_el.onclick=newCli;}
      } else {
        box.innerHTML=`<div style="background:#fff;border:1px solid var(--border);border-radius:8px;box-shadow:var(--shadow);margin-top:4px;overflow:hidden;max-height:220px;overflow-y:auto;">
          ${matches.map(c=>`<div class="pdv-cli-pick" data-id="${c._id}" style="padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:10px;">
            <div class="av" style="width:30px;height:30px;font-size:10px;flex-shrink:0">${ini(c.name)}</div>
            <div style="flex:1;"><div style="font-size:13px;font-weight:600">${c.name}</div><div style="font-size:11px;color:var(--muted)">${c.phone||''} ${c.address?.neighborhood?'· '+c.address.neighborhood:''}</div></div>
            ${c.segment==='VIP'?'<span class="tag t-rose">VIP</span>':''}
          </div>`).join('')}
          <div id="pdv-new-cli-btn-inline2" style="padding:10px 14px;cursor:pointer;color:var(--rose);font-size:12px;font-weight:600;display:flex;align-items:center;gap:6px;border-top:1px solid var(--border);">➕ Cadastrar novo cliente</div>
        </div>`;
        box.querySelectorAll('.pdv-cli-pick').forEach(el=>el.addEventListener('click',()=>pickItem(el.dataset.id)));
        {const _el=document.getElementById('pdv-new-cli-btn-inline2');if(_el)_el.onclick=newCli;}
      }
    };
    const searchEl = document.getElementById('pdv-phone-search');
    if(searchEl){
      searchEl.addEventListener('input', e=>{ clearTimeout(_searchTimeout); _searchTimeout = setTimeout(()=>pdvSearchUpdate(e.target.value), 120); });
      if(PDV.clientSearch) setTimeout(()=>pdvSearchUpdate(PDV.clientSearch), 50);
    }
    {const _el=document.getElementById('pdv-clear-cli');if(_el)_el.onclick=()=>{PDV.clientId='';PDV.clientName='';PDV.clientPhone='';PDV.clientSearch='';const b=document.getElementById('pdv-search-results');if(b)b.innerHTML='';render();};}
    // Marcia 02/jun/2026: usa endereco cadastrado OU substitui
    // Histórico do cliente escolhido: total de pedidos + último endereço/destinatário.
    if (PDV.clientId) {
      PDV._hist = PDV._hist || {};
      const _cid = PDV.clientId;
      if (!PDV._hist[_cid]) {
        PDV._hist[_cid] = { n: 0, carregando: true };
        GET('/clients/' + _cid + '/historico').then(h => {
          const ped = (h?.pedidos || []).filter(o => o.status !== 'Cancelado');
          // Todos os endereços e destinatários já usados — iguais viram um só
          // (do mais recente para o mais antigo).
          const _nz = (v) => String(v||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
          const ends = [], dests = [], vE = new Set(), vD = new Set();
          // Endereços parecidos viram um só (Marcia 19/nov): "Rua"/"R."/"Av." e
          // acentos não contam; mesmo número (ou mesma rua sem número). Fica o
          // mais recente, completado com o que os outros tiverem (complemento,
          // referência, CEP, condomínio…).
          const _rua = (v) => _nz(String(v||'').replace(/^\s*(rua|r\.?|avenida|av\.?|travessa|tv\.?|trav\.?|alameda|al\.?|estrada|estr\.?|beco|conjunto|conj\.?|cj\.?)\s+/i, ''));
          const _num = (v) => String(v||'').replace(/\D/g,'');
          const _CAMPOS = ['deliveryNeighborhood','deliveryComplement','deliveryReference','reference','deliveryCep','cep','deliveryCity','condName','block','apt'];
          const _mesmo = (a, o) => {
            const ra = _rua(a.deliveryStreet), ro = _rua(o.deliveryStreet);
            if (!ra || !ro) return false;
            const ruaIgual = ra === ro || (Math.min(ra.length, ro.length) >= 6 && (ra.includes(ro) || ro.includes(ra)));
            return ruaIgual && _num(a.deliveryNumber) === _num(o.deliveryNumber);
          };
          for (const o of ped) {
            if (o.deliveryStreet) {
              const ix = ends.findIndex(e => _mesmo(e, o));
              if (ix < 0) ends.push({ ...o });
              else {
                const e = ends[ix];
                for (const c of _CAMPOS) if (!String(e[c] || '').trim() && String(o[c] || '').trim()) e[c] = o[c];
                if (!e.isCondominium && o.isCondominium) e.isCondominium = true;
                // Complemento/referência mais detalhados ganham
                for (const c of ['deliveryComplement','deliveryReference']) if (String(o[c] || '').trim().length > String(e[c] || '').trim().length) e[c] = o[c];
                e._vezes = (e._vezes || 1) + 1;
              }
            }
            if (o.recipient && String(o.recipient).trim()) { const k = _nz(o.recipient) + '|' + String(o.recipientPhone||'').replace(/\D/g,'').slice(-8); if (!vD.has(k)) { vD.add(k); dests.push(o); } }
          }
          PDV._hist[_cid] = { n: ped.length, gasto: (Number(h?.resumo?.gasto) || 0) / 100, ends: ends.slice(0, 6), dests: dests.slice(0, 6), end: ends[0] || null, dest: dests[0] || null };
          if (S.page === 'pdv' && PDV.clientId === _cid) render();
        }).catch(() => { PDV._hist[_cid] = { n: 0 }; });
      }
      const _h = PDV._hist[_cid];
      document.querySelectorAll('[data-pdv-hist-end]').forEach(_el=>{const e=_h?.ends?.[Number(_el.dataset.pdvHistEnd)];if(e)_el.onclick=()=>{
        PDV.street=e.deliveryStreet||''; PDV.number=e.deliveryNumber||''; PDV.neighborhood=e.deliveryNeighborhood||'';
        PDV.city=e.deliveryCity||PDV.city||'Manaus'; PDV.cep=e.deliveryCep||e.cep||PDV.cep||''; PDV.complement=e.deliveryComplement||'';
        PDV.reference=e.deliveryReference||e.reference||''; PDV.isCondominium=!!e.isCondominium; PDV.condName=e.condName||''; PDV.block=e.block||''; PDV.apt=e.apt||'';
        toast('✅ Endereço preenchido'); render();
      };});
      document.querySelectorAll('[data-pdv-hist-dest]').forEach(_el=>{const d=_h?.dests?.[Number(_el.dataset.pdvHistDest)];if(d)_el.onclick=()=>{
        PDV.recipient=d.recipient||''; PDV.recipientPhone=d.recipientPhone||'';
        toast('✅ Destinatário preenchido'); render();
      };});
    }
    {const _el=document.getElementById('pdv-usar-end-cad');if(_el)_el.onclick=()=>{
      PDV.street       = _el.dataset.rua    || PDV.street;
      PDV.number       = _el.dataset.num    || PDV.number;
      PDV.neighborhood = _el.dataset.bairro || PDV.neighborhood;
      PDV.city         = _el.dataset.cidade || PDV.city || 'Manaus';
      PDV.cep          = _el.dataset.cep    || PDV.cep;
      PDV.complement   = _el.dataset.compl  || PDV.complement || '';
      toast('✅ Endereço cadastrado preenchido — este pedido usará este endereço');
      render();
    };}
    {const _el=document.getElementById('pdv-usar-outro-end');if(_el)_el.onclick=()=>{
      PDV.street=''; PDV.number=''; PDV.neighborhood=''; PDV.cep=''; PDV.complement=''; PDV.reference='';
      PDV.isCondominium=false; PDV.condName=''; PDV.block=''; PDV.apt='';
      toast('Endereço limpo — digite o novo para este pedido');
      render();
    };}
    {const _el=document.getElementById('pdv-search-clear');if(_el)_el.onclick=()=>{PDV.clientSearch='';const b=document.getElementById('pdv-search-results');if(b)b.innerHTML='';render();};}
    {const _el=document.getElementById('pdv-new-cli-btn');if(_el)_el.onclick=()=>{PDV._showQuickReg=true;const isNum=/^\d+$/.test(PDV.clientSearch);if(isNum) PDV._quickPhone=PDV.clientSearch; else PDV._quickName=PDV.clientSearch;render();};}
    {const _el=document.getElementById('btn-qr-cancel');if(_el)_el.onclick=()=>{PDV._showQuickReg=false;render();};}
    // Validacao em tempo real do qr-phone: avisa se digitou so 6 digitos
    // (confundindo com campo de busca) OU se telefone ja cadastrado.
    {const qrPhoneEl = document.getElementById('qr-phone');
     if (qrPhoneEl) {
       qrPhoneEl.addEventListener('input', e => {
         const digits = String(e.target.value||'').replace(/\D/g,'');
         const warn = document.getElementById('qr-phone-warn');
         if (!warn) return;
         if (!digits) { warn.style.display='none'; return; }
         if (digits.length === 6) {
           warn.style.display='block';
           warn.innerHTML = '⚠️ <strong>Apenas os últimos 6 dígitos</strong> do celular são pra <strong>BUSCAR</strong> cliente. Para <strong>CADASTRAR</strong>, digite o número completo com DDD.';
           return;
         }
         if (digits.length >= 10) {
           // Telefone completo — checa duplicado
           const dup = S.clients.find(c => (c.phone||c.telefone||'').replace(/\D/g,'') === digits);
           if (dup) {
             warn.style.display='block';
             warn.innerHTML = '⚠️ Telefone já cadastrado para: <strong>'+dup.name+'</strong>. Selecione o cliente existente em vez de duplicar.';
             return;
           }
         }
         warn.style.display='none';
       });
     }}
    // Mascara de CPF: 000.000.000-00
    {const cpfEl=document.getElementById('qr-cpf');if(cpfEl)cpfEl.addEventListener('input',e=>{
      const d=(e.target.value||'').replace(/\D/g,'').slice(0,11);
      let v=d;
      if(d.length>9)      v=d.replace(/^(\d{3})(\d{3})(\d{3})(\d{0,2}).*/,'$1.$2.$3-$4');
      else if(d.length>6) v=d.replace(/^(\d{3})(\d{3})(\d{0,3}).*/,'$1.$2.$3');
      else if(d.length>3) v=d.replace(/^(\d{3})(\d{0,3}).*/,'$1.$2');
      e.target.value=v;
    });}
    {const _el=document.getElementById('btn-qr-save');if(_el){
      // \u2500\u2500 Anti-double-click: lock em variavel global (window._qrSaving)
      // sobrevive a re-renders. Se ja esta salvando, ignora clique.
      _el.onclick=async()=>{
        if (window._qrSaving) {
          toast('\u23F3 J\u00E1 estamos cadastrando, aguarde...', false);
          return;
        }
        const name=document.getElementById('qr-name')?.value.trim()||'';
        const phone=document.getElementById('qr-phone')?.value.trim()||'';
        if(!name) return toast('\u274C Nome completo \u00E9 obrigat\u00F3rio', true);
        const _semFoneQR = ['iFood','Giuliana'].includes(PDV.salesChannel);
        if(!phone && !_semFoneQR) return toast('\u274C WhatsApp \u00E9 obrigat\u00F3rio', true);
        const phoneClean = phone.replace(/\D/g,'');
        // VALIDA TAMANHO: se digitou poucos digitos (6-9), provavelmente confundiu
        // o campo de cadastro com o de busca (que aceita 6 ultimos).
        if (phoneClean && phoneClean.length < 10) {
          const warn = document.getElementById('qr-phone-warn');
          const msg = phoneClean.length === 6
            ? '\u26A0\uFE0F Apenas os \u00DALTIMOS 6 D\u00CDGITOS do celular s\u00E3o pra BUSCAR cliente existente. Para CADASTRAR um novo, digite o n\u00FAmero completo com DDD (10 ou 11 d\u00EDgitos).'
            : '\u26A0\uFE0F Telefone incompleto \u2014 digite o n\u00FAmero completo com DDD (10 ou 11 d\u00EDgitos).';
          if(warn){ warn.style.display='block'; warn.textContent = msg; }
          document.getElementById('qr-phone')?.focus();
          return toast(msg.slice(0, 110), true);
        }
        const dup = phoneClean ? S.clients.find(c=>{const t=(c.phone||c.telefone||'').replace(/\D/g,'');return t===phoneClean||(t.length>=8&&phoneClean.length>=8&&t.slice(-8)===phoneClean.slice(-8));}) : null;
        if(dup){
          const warn = document.getElementById('qr-phone-warn');
          if(warn){ warn.style.display='block'; warn.textContent='\u26A0\uFE0F Telefone j\u00E1 cadastrado para: '+dup.name+'. Selecione o cliente existente.'; }
          return toast('\u26A0\uFE0F Telefone j\u00E1 cadastrado para '+dup.name, true);
        }
        // LOCK + feedback visual
        window._qrSaving = true;
        const btn = _el;
        const origHtml = btn.innerHTML;
        btn.disabled = true;
        btn.style.opacity = '0.7';
        btn.style.cursor = 'not-allowed';
        btn.innerHTML = '\u23F3 Cadastrando...';
        try{
          const validUnits=['Loja Novo Aleixo','Loja Allegro Mall','CDLE'];
          const cUnit=validUnits.includes(S.user?.unit)?S.user.unit:'Loja Novo Aleixo';
          // O servidor dá o código definitivo; aqui só um provisório (maior + 1).
          const qrCode=String(1+(S.clients||[]).reduce((mx,cl)=>{const m=String(cl.code||'').match(/^(\d+)$/);return m?Math.max(mx,+m[1]):mx;},42000-1));
          const payload={
            code: qrCode,
            name,
            phone,
            cpf: document.getElementById('qr-cpf')?.value?.trim()||'',
            birthday: document.getElementById('qr-bday')?.value||undefined,
            unit: cUnit,
          };
          const c = await POST('/clients', payload);
          // Backend retorna _alreadyExisted=true se cliente ja existia (race condition)
          const jaExistia = c?._alreadyExisted;
          // So adiciona ao cache se nao estiver la
          if (!S.clients.some(x => String(x._id) === String(c._id))) {
            S.clients.unshift(c);
          }
          PDV.clientId = c._id;
          PDV.clientName = c.name || name;
          PDV.clientPhone = c.phone || phone;
          PDV.clientSearch = '';
          PDV._showQuickReg = false;
          // Feedback visual de SUCESSO
          btn.style.background = '#15803D';
          btn.style.opacity = '1';
          btn.innerHTML = jaExistia
            ? '\u2705 Cliente j\u00e1 existia \u2014 selecionado'
            : '\u2705 Cliente cadastrado com sucesso!';
          toast(jaExistia
            ? '\u2139\ufe0f '+name+' j\u00e1 estava cadastrado \u2014 selecionado pra voc\u00ea'
            : '\u2705 Cliente '+name+' cadastrado!');
          // Aguarda 800ms pra usuario ver o sucesso, depois re-renderiza
          setTimeout(()=>{ window._qrSaving = false; render(); }, 800);
        }catch(e){
          // Mensagem de erro detalhada
          const msg = e?.message || 'Erro desconhecido';
          const isDup = /j\u00E1 existe|duplicad|409|E11000|already exists/i.test(msg);
          const detalhado = isDup
            ? '\u26A0\uFE0F Cliente j\u00E1 cadastrado (telefone/CPF duplicado). Busque pelo telefone.'
            : '\u274C Erro ao cadastrar: '+msg;
          toast(detalhado, true);
          console.error('[quick-reg] Erro completo:', e);
          // Restaura botao pra permitir nova tentativa
          window._qrSaving = false;
          btn.disabled = false;
          btn.style.opacity = '1';
          btn.style.cursor = 'pointer';
          btn.innerHTML = origHtml;
        }
      };
    }}
    document.getElementById('pdv-city-sel')?.addEventListener('change',e=>{PDV.city=e.target.value;PDV.zone='';PDV.deliveryFee=0;render();});
    document.getElementById('pdv-zone-sel')?.addEventListener('change',e=>{PDV.zone=e.target.value;if(PDV.city&&e.target.value&&DELIVERY_FEES[PDV.city]){PDV.deliveryFee=DELIVERY_FEES[PDV.city][e.target.value]||0;}render();});
    // ── Autocomplete de produtos no PDV ────────────────────────
    (() => {
      const pdvSearchInput = document.getElementById('pdv-prod-search');
      const suggBox = document.getElementById('pdv-prod-suggestions');
      if(!pdvSearchInput || !suggBox) return;
      let _pdvSearchTimer = null;
      let _pdvHighlight = -1;
      let _pdvCurrentResults = [];

      // Helper: produto está em promoção AGORA?
      const _isOnPromo = (prod) => {
        if (!prod) return false;
        const promo = Number(prod.promoPrice || 0);
        const cheio = Number(prod.salePrice || prod.preco || 0);
        if (promo <= 0 || promo >= cheio) return false;
        // Compara por DATA de Manaus (dia inteiro): o admin salva a data como
        // meia-noite, então "fim = 15/09" vale o dia 15 todo. Antes usava
        // getTime() e a promo "expirava" às 20h do dia anterior (Manaus).
        const hojeMan = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
        const _sd = prod.promoStart ? new Date(prod.promoStart).toISOString().slice(0,10) : '';
        const _ed = prod.promoEnd   ? new Date(prod.promoEnd).toISOString().slice(0,10)   : '';
        if (_sd && _sd > hojeMan) return false;
        if (_ed && _ed < hojeMan) return false;
        return true;
      };
      // Expoe globalmente pra uso em outros pontos (suggestions, modal de cor)
      window._fvIsOnPromo = _isOnPromo;

      const addProdToCart = (prod, colorChoice) => {
        if(!prod) return;
        const colors = Array.isArray(prod.colors) ? prod.colors : [];
        // Se tem variacoes de cor e ainda nao escolheu, mostra modal
        if (colors.length > 0 && !colorChoice) {
          showColorPicker(prod);
          return;
        }
        const baseName = prod.name || prod.nome || '';
        // Cada kit pronto é uma linha própria: dois kits podem ter itens diferentes.
        const _pronto = ehKitPronto(baseName);
        const id = prod._id + (colorChoice ? ':' + colorChoice.name : '') + (_pronto ? ':kit' + Date.now() : '');
        const name = colorChoice ? `${baseName} (${colorChoice.name})` : baseName;
        const basePrice = prod.salePrice || prod.preco || 0;
        // priceAdjust no admin eh PRECO CHEIO da variante (nao acrescimo).
        // Se a variante tem priceAdjust > 0, usa direto. Senao usa o preco-base.
        const variantFull = Number(colorChoice?.priceAdjust || 0);
        const hasColorOverride = (colorChoice && variantFull > 0);
        const promoActive = _isOnPromo(prod) && !hasColorOverride;
        // Preço final: promo > variante > base
        const price = hasColorOverride ? variantFull
                    : promoActive       ? Number(prod.promoPrice)
                    : basePrice;
        const ex = PDV.cart.find(i => i.id === id);
        const _kitNovo = !ex && ehKitCliente(baseName);
        if(ex) PDV.cart = PDV.cart.map(i => i.id === id ? {...i, qty: i.qty + 1} : i);
        else PDV.cart.push({
          id, name, price, qty: 1,
          kitCliente: ehKitCliente(baseName) || undefined,
          kitPronto: _pronto || undefined,
          // Guarda codigo/SKU pra busca posterior (aba Pedidos)
          code: prod.code || prod.sku || prod.codigo || '',
          sku:  prod.sku  || prod.code || '',
          productId: prod._id,
          category: prod.category || prod.categoria || '',
          colorName: colorChoice?.name, colorHex: colorChoice?.hex,
          // Sinaliza no carrinho que foi com preço promocional (pra exibição)
          promoApplied: promoActive,
          originalPrice: promoActive ? basePrice : null,
          promoLabel: promoActive ? (prod.promoLabel || '') : '',
        });
        if (promoActive) {
          const pct = Math.round(((basePrice - Number(prod.promoPrice)) / basePrice) * 100);
          toast(`🎯 ${name} adicionado com -${pct}% OFF (Promo)`);
        }
        render();
        // Kit personalizado pelo cliente: já abre para escolher o que vai dentro.
        if (_kitNovo) abrirKitItens(id, () => render());
      };

      // A grade de produtos do PDV usa a MESMA função (promo, cores, kit) — Marcia 02/dez.
      window._fvPdvAddProd = (id) => addProdToCart((S.products || []).find(p => String(p._id) === String(id)));
      // Modal simples de seleção de cor
      const showColorPicker = (prod) => {
        const colors = prod.colors || [];
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;';
        const baseName = prod.name || prod.nome || '';
        const basePrice = prod.salePrice || prod.preco || 0;
        overlay.innerHTML = `
          <div style="background:#fff;border-radius:16px;max-width:480px;width:100%;overflow:hidden;box-shadow:0 25px 70px rgba(0,0,0,.3);">
            <div style="background:#C8736A;color:#fff;padding:14px 20px;display:flex;justify-content:space-between;align-items:center;">
              <strong>🎨 Escolha a cor — ${baseName}</strong>
              <button data-cp-close style="background:rgba(255,255,255,.25);color:#fff;border:none;width:30px;height:30px;border-radius:50%;font-size:16px;cursor:pointer;">×</button>
            </div>
            <div style="padding:20px;display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              ${colors.map((c, i) => {
                // priceAdjust = PRECO CHEIO da variante (nao acrescimo).
                // Variante com priceAdjust > 0 -> usa direto, senao usa preco-base.
                const variantFull = Number(c.priceAdjust || 0);
                const finalP = variantFull > 0 ? variantFull : basePrice;
                const totalP = finalP.toFixed(2).replace('.', ',');
                const sem = (c.stock||0) === 0;
                const cImg = c.image || c.imagem || '';
                const visual = cImg
                  ? `<img src="${cImg}" style="width:80px;height:80px;border-radius:10px;object-fit:cover;border:2px solid ${c.hex||'#ccc'};"/>`
                  : `<div style="width:60px;height:60px;border-radius:50%;background:${c.hex||'#ccc'};border:2px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,.08);"></div>`;
                return `<button data-cp-color="${i}" ${sem?'disabled':''} style="background:#fff;border:2px solid ${c.hex||'#ccc'};border-radius:12px;padding:14px 12px;cursor:${sem?'not-allowed':'pointer'};display:flex;flex-direction:column;align-items:center;gap:8px;opacity:${sem?0.45:1};">
                  ${visual}
                  <div style="font-weight:700;font-size:13px;color:#1F2937;">${c.name}</div>
                  <div style="font-size:11px;color:#6B7280;">R$ ${totalP}</div>
                  <div style="font-size:10px;color:${sem?'var(--red)':'var(--leaf)'};">${sem?'Sem estoque':`${c.stock} em estoque`}</div>
                </button>`;
              }).join('')}
            </div>
          </div>`;
        document.body.appendChild(overlay);
        const close = () => overlay.remove();
        overlay.addEventListener('click', e => { if(e.target===overlay) close(); });
        overlay.querySelector('[data-cp-close]')?.addEventListener('click', close);
        overlay.querySelectorAll('[data-cp-color]').forEach(b => {
          b.onclick = () => {
            const c = colors[parseInt(b.dataset.cpColor)];
            close();
            addProdToCart(prod, c);
          };
        });
      };

      const renderSuggestions = (filtered) => {
        _pdvCurrentResults = filtered;
        _pdvHighlight = -1;
        if(filtered.length === 0){
          suggBox.innerHTML = '<div style="padding:16px;text-align:center;color:#94A3B8;font-size:13px;">Nenhum produto encontrado</div>';
          suggBox.style.display = 'block';
          return;
        }
        suggBox.innerHTML = filtered.map(p => {
          // Marcia (19/jun/2026): backend serve produtos em "lite mode" (sem
          // base64). productImgUrl monta a URL do endpoint cacheado pelo id
          // quando nao ha imagem inline — assim a foto preview aparece na busca.
          const img = productImgUrl(p);
          const cat = p.categoria || p.category || (Array.isArray(p.categories) ? p.categories[0] : '') || 'Sem categoria';
          const cheio = Number(p.salePrice || p.preco || 0);
          const promoActive = _isOnPromo(p);
          const promoVal = promoActive ? Number(p.promoPrice) : 0;
          const pct = promoActive ? Math.round(((cheio - promoVal) / cheio) * 100) : 0;
          const name = p.name || p.nome || '';
          const priceHTML = promoActive
            ? `<div style="display:flex;flex-direction:column;align-items:flex-end;flex-shrink:0;">
                 <div style="font-size:10px;color:#94A3B8;text-decoration:line-through;line-height:1;">R$ ${cheio.toFixed(2).replace('.', ',')}</div>
                 <div style="display:flex;align-items:center;gap:4px;margin-top:2px;">
                   <span style="background:#FEE2E2;color:#991B1B;font-size:9px;font-weight:800;padding:1px 5px;border-radius:4px;">-${pct}%</span>
                   <span style="font-weight:800;font-size:15px;color:#DC2626;">R$ ${promoVal.toFixed(2).replace('.', ',')}</span>
                 </div>
               </div>`
            : `<div style="font-weight:700;font-size:15px;color:#C8736A;flex-shrink:0;">R$ ${cheio.toFixed(2).replace('.', ',')}</div>`;
          return `<div class="pdv-sugg" data-add-prod="${p._id}" style="display:flex;align-items:center;gap:12px;padding:10px 12px;cursor:pointer;border-bottom:1px solid #F1F5F9;transition:background .15s;${promoActive?'background:linear-gradient(to right,#FFF7ED 0%,#fff 30%);':''}" onmouseover="this.style.background='#FAE8E6'" onmouseout="this.style.background='${promoActive?'linear-gradient(to right,#FFF7ED 0%,#fff 30%)':'#fff'}'">
            ${img ? `<img src="${img}" loading="lazy" decoding="async" style="width:48px;height:48px;border-radius:8px;object-fit:cover;flex-shrink:0;background:#FAE8E6;" onerror="this.onerror=null;this.replaceWith(Object.assign(document.createElement('div'),{style:'width:48px;height:48px;border-radius:8px;background:#FAE8E6;display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;',textContent:'\uD83C\uDF38'}))"/>` : `<div style="width:48px;height:48px;border-radius:8px;background:#FAE8E6;display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;">\uD83C\uDF38</div>`}
            <div style="flex:1;min-width:0;">
              <div style="font-weight:600;font-size:13px;color:#1E293B;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${name}${promoActive?` <span style="font-size:9px;background:#DC2626;color:#fff;padding:1px 5px;border-radius:4px;font-weight:700;">PROMO</span>`:''}</div>
              <div style="font-size:10px;color:#94A3B8;margin-top:2px;">${cat}${promoActive && p.promoLabel?` \u00B7 \uD83C\uDFAF ${p.promoLabel}`:''}</div>
            </div>
            ${priceHTML}
          </div>`;
        }).join('');
        suggBox.style.display = 'block';
      };

      const updateHighlight = () => {
        const rows = suggBox.querySelectorAll('[data-add-prod]');
        rows.forEach((r, idx) => {
          r.style.background = idx === _pdvHighlight ? '#FAE8E6' : '#fff';
          if(idx === _pdvHighlight) r.scrollIntoView({block:'nearest'});
        });
      };

      // Mostra os 8 produtos mais "fresquinhos" ao focar input vazio
      // — resposta instantanea (zero busca).
      const _showRecent = () => {
        const recent = (S.products || [])
          .filter(p => p.archived !== true)
          .slice(0, 12);
        if (recent.length) renderSuggestions(recent);
      };
      // Com a grade (lançar em fichas), a busca filtra a GRADE em vez da listinha (Marcia 03/dez).
      const _temGrade = () => !!document.querySelector('.pdv-grade');
      pdvSearchInput.addEventListener('focus', () => {
        if (_temGrade()) return;
        const q = pdvSearchInput.value.trim();
        if (!q) _showRecent();
      });
      pdvSearchInput.addEventListener('input', (e) => {
        if (!_temGrade()) return;
        e.stopImmediatePropagation();
        suggBox.style.display = 'none';
        clearTimeout(_pdvSearchTimer);
        _pdvSearchTimer = setTimeout(() => { PDV._gradeBusca = pdvSearchInput.value; PDV._gradeQtd = 3; window.pdvGradeAtualizar && window.pdvGradeAtualizar(); }, 180);
      });
      pdvSearchInput.addEventListener('keydown', (e) => {
        if (!_temGrade() || e.key !== 'Enter') return;
        e.preventDefault(); e.stopImmediatePropagation();
        const p = (window._pdvGradeLista || [])[0];
        if (p) { PDV._gradeBusca = ''; addProdToCart(p); }
      });

      pdvSearchInput.addEventListener('input', (e) => {
        clearTimeout(_pdvSearchTimer);
        const q = e.target.value.trim().toLowerCase();
        if(!q){
          // Vazio: mostra recentes em vez de esconder (resposta visual imediata)
          _showRecent();
          _pdvCurrentResults = [];
          return;
        }
        _pdvSearchTimer = setTimeout(() => {
          // Normalizacao agressiva: lowercase, remove acentos/diacriticos,
          // pontuacao, colapsa espacos. 'Rósa-Único!!' → 'rosa unico'
          const norm = (s) => String(s||'')
            .toLowerCase()
            .normalize('NFD').replace(/[̀-ͯ]/g, '') // remove acentos
            .replace(/[^\w\s]/g, ' ')   // pontuacao -> espaco
            .replace(/\s+/g, ' ').trim();

          // Lemmatizacao basica PT-BR: tira terminacao 's' (plural).
          // 'rosas' e 'rosa' batem; 'unidades' e 'unidade' batem.
          const stem = (w) => {
            if (w.length > 3 && w.endsWith('s')) return w.slice(0, -1);
            return w;
          };
          const tokenize = (s) => norm(s).split(' ').filter(Boolean).map(stem);

          const qTokens = tokenize(q);

          // Pre-indexa cada produto (lazy, so se nao tem cache)
          const filtered = S.products
            .filter(p => {
              // PDV: so esconde se EXPLICITAMENTE marcado como arquivado.
              // Nao filtra mais por active/ativo (legacy desativava produtos
              // novos por engano).
              if (p.archived === true) return false;
              const name = (p.name || p.nome || '');
              const sku  = (p.sku || p.code || '');
              const cat  = (p.categoria || p.category || (Array.isArray(p.categories) ? p.categories[0] : '') || '');
              const desc = (p.descricao || p.description || '');
              // Tokens do produto (todos os campos relevantes)
              const haystack = tokenize(name + ' ' + sku + ' ' + cat + ' ' + desc);
              // TODAS as palavras-tronco da busca precisam aparecer
              // como prefixo de algum token do produto. Permite:
              // 'ros' → encontra 'rosas', 'rosa', 'rosado'
              // 'unid' → encontra 'unidade', 'unidades'
              return qTokens.every(qt =>
                haystack.some(ht => ht.startsWith(qt) || ht.includes(qt))
              );
            })
            .sort((a, b) => {
              const an = norm(a.name || a.nome);
              const bn = norm(b.name || b.nome);
              const qNorm = norm(q);
              // Score: 0 = match exato, 1 = comeca com, 2 = contem inicio
              const score = (s) => {
                if (s === qNorm) return 0;
                if (s.startsWith(qNorm)) return 1;
                // Conta quantas palavras do nome batem em prefixo
                const bonus = qTokens.filter(qt => s.split(' ').some(w => w.startsWith(qt))).length;
                return bonus > 0 ? 2 - bonus*0.1 : 3;
              };
              const sa = score(an), sb = score(bn);
              if (sa !== sb) return sa - sb;
              return an.localeCompare(bn);
            })
            .slice(0, 20);

          if (filtered.length === 0) {
            console.log(`[pdv-search] "${q}" → 0 resultados local. Buscando no backend...`);
            // Fallback: busca no backend (regex case-insensitive)
            // Cobre o caso de produtos novos ainda nao sincronizados em S.products
            renderSuggestions([]); // loading
            suggBox.innerHTML = '<div style="padding:16px;text-align:center;color:#94A3B8;font-size:13px;">Buscando no servidor...</div>';
            suggBox.style.display = 'block';
            const tk = S.token||localStorage.getItem('fv2_token')||'';
            fetch(API+'/products?search='+encodeURIComponent(q)+'&limit=20',{
              headers:{'Authorization':'Bearer '+tk}
            }).then(r => r.ok ? r.json() : []).then(remote => {
              if (!Array.isArray(remote)) remote = [];
              // Adiciona ao S.products os que ainda nao existem
              for (const p of remote) {
                const exists = S.products.find(x => String(x._id||x.id) === String(p._id));
                if (!exists) S.products.push(p);
              }
              const ativos = remote.filter(p => p.archived !== true);
              console.log(`[pdv-search] backend retornou ${remote.length} (${ativos.length} ativos)`);
              renderSuggestions(ativos.slice(0, 20));
            }).catch(()=>{
              renderSuggestions([]);
            });
            return;
          }
          renderSuggestions(filtered);
        }, 120); // Reduzido de 300 -> 120ms (busca local eh barata)
      });

      pdvSearchInput.addEventListener('keydown', (e) => {
        if(suggBox.style.display === 'none' || _pdvCurrentResults.length === 0) return;
        if(e.key === 'ArrowDown'){
          e.preventDefault();
          _pdvHighlight = Math.min(_pdvHighlight + 1, _pdvCurrentResults.length - 1);
          updateHighlight();
        } else if(e.key === 'ArrowUp'){
          e.preventDefault();
          _pdvHighlight = Math.max(_pdvHighlight - 1, -1);
          updateHighlight();
        } else if(e.key === 'Enter'){
          e.preventDefault();
          const idx = _pdvHighlight >= 0 ? _pdvHighlight : 0;
          const prod = _pdvCurrentResults[idx];
          if(prod){
            addProdToCart(prod);
            pdvSearchInput.value = '';
            suggBox.style.display = 'none';
            suggBox.innerHTML = '';
            _pdvCurrentResults = [];
            pdvSearchInput.focus();
          }
        } else if(e.key === 'Escape'){
          suggBox.style.display = 'none';
        }
      });

      suggBox.addEventListener('click', (e) => {
        const row = e.target.closest('[data-add-prod]');
        if(!row) return;
        const pid = row.dataset.addProd;
        const prod = S.products.find(p => p._id === pid);
        if(!prod) return;
        addProdToCart(prod);
        pdvSearchInput.value = '';
        suggBox.style.display = 'none';
        suggBox.innerHTML = '';
        _pdvCurrentResults = [];
        pdvSearchInput.focus();
      });

      // Click outside closes dropdown (instala uma única vez)
      if(!window._pdvOutsideHandlerInstalled){
        window._pdvOutsideHandlerInstalled = true;
        document.addEventListener('click', (e) => {
          const box = document.getElementById('pdv-prod-suggestions');
          const input = document.getElementById('pdv-prod-search');
          if(box && input && !box.contains(e.target) && e.target !== input){
            box.style.display = 'none';
          }
        });
      }
    })();
    // Numero de slots de foto do item = qty × fotos por unidade
    // (polaroid=1, cone/LE0456=3, trilho=3+). BUG (jun/2026): usar so
    // it.qty truncava o array e apagava fotos 2/3 dos trilhos/cones.
    const _polaroidSlots = (it) => {
      const { porUni } = _pdvFotoInfo(it);
      return Math.max(1, (it.qty || 1) * (porUni || 1));
    };
    // Reconstroi o array de fotos com o tamanho certo, preservando as
    // ja anexadas (cresce ate idx quando necessario).
    const _fotoArr = (it, ensureIdx = -1) => {
      const total = Math.max(_polaroidSlots(it), ensureIdx + 1);
      return Array.from({ length: total }, (_, i) => (it.userPhotos || [])[i] || '');
    };
    // Ajusta userPhotos quando qty muda (mantem qty × fotos por unidade).
    const _resizePolaroidArr = (it, newQty) => {
      if (!Array.isArray(it.userPhotos)) return it;
      const { porUni } = _pdvFotoInfo(it);
      const total = Math.max(0, newQty * (porUni || 1));
      const arr = it.userPhotos.slice(0, total);
      while (arr.length < total) arr.push('');
      return { ...it, userPhotos: arr };
    };
    document.querySelectorAll('[data-dec]').forEach(b=>{const id=b.dataset.dec;b.onclick=()=>{PDV.cart=PDV.cart.map(i=>i.id===id?_resizePolaroidArr({...i,qty:i.qty-1},i.qty-1):i).filter(i=>i.qty>0);render();};});
    document.querySelectorAll('[data-inc]').forEach(b=>{const id=b.dataset.inc;b.onclick=()=>{PDV.cart=PDV.cart.map(i=>i.id===id?_resizePolaroidArr({...i,qty:i.qty+1},i.qty+1):i);render();};});
    // ── POLAROID: upload de foto / remocao / trocar ──
    // Combos com fotos (Combo Apaixonado): a lista de quem leva foto chega à parte.
    if (PDV.cart.length) import('./utils/fotosCombo.js').then(m => m.carregarFotosCombo()).then(novo => { if (novo && S.page === 'pdv') render(); }).catch(() => {});
    document.querySelectorAll('[data-pdv-polaroid-file]').forEach(input => {
      input.addEventListener('change', e => {
        // Várias de uma vez (Marcia 23/dez): preenche os espaços vazios, a partir do tocado.
        const todas = [...(e.target.files || [])];
        const files = todas.filter(f => f.type.startsWith('image/') && f.size <= 25 * 1024 * 1024);
        if (!todas.length) return;
        if (!files.length) { toast('❌ Selecione imagens de até 25MB', true); return; }
        const id = input.dataset.pdvPolaroidFile;
        const idx = Math.max(0, Number(input.dataset.pdvPolaroidIdx || 0));
        const alvo = PDV.cart.find(it => it.id === id);
        if (!alvo) return;
        const livres = _fotoArr(alvo).filter(f => !f).length;
        Promise.all(files.slice(0, livres).map(f => _fotoReduzida(f).catch(() => ''))).then(lidas => {
          const fotos = lidas.filter(Boolean);
          let postas = 0;
          PDV.cart = PDV.cart.map(it => {
            if (it.id !== id) return it;
            const arr = _fotoArr(it);
            const ordem = arr.map((_, i) => (i + idx) % arr.length).filter(i => !arr[i]);
            ordem.slice(0, fotos.length).forEach((pos, k) => { arr[pos] = fotos[k]; postas++; });
            return { ...it, userPhotos: arr };
          });
          render();
          const ruins = todas.length - files.length + (lidas.length - fotos.length);
          if (ruins) toast(`⚠️ ${ruins} arquivo(s) não abriram. Escolha outra foto.`, true);
          else if (files.length > livres) toast(`⚠️ Cabiam ${livres}: usei as primeiras ${livres} de ${files.length} fotos`, true);
          else if (postas > 1) toast(`📸 ${postas} fotos anexadas`);
        });
      });
    });
    // Clique numa thumb ja preenchida = abre seletor pra trocar
    document.querySelectorAll('[data-pdv-polaroid-pick]').forEach(img => {
      img.addEventListener('click', () => {
        const id = img.dataset.pdvPolaroidPick;
        const idx = img.dataset.pdvPolaroidIdx;
        const fileInput = document.querySelector(`[data-pdv-polaroid-file="${id}"][data-pdv-polaroid-idx="${idx}"]`);
        if (fileInput) {
          fileInput.click();
        } else {
          // Cria input temporario (caso o slot ja esteja preenchido e nao tenha o file input no DOM)
          const tmp = document.createElement('input');
          tmp.type = 'file'; tmp.accept = 'image/*';
          tmp.onchange = e => {
            const f = e.target.files?.[0];
            if (!f || !f.type.startsWith('image/')) return;
            if (f.size > 25 * 1024 * 1024) { toast('❌ Foto maior que 25MB', true); return; }
            _fotoReduzida(f).then(foto => {
              PDV.cart = PDV.cart.map(it => {
                if (it.id !== id) return it;
                const arr = _fotoArr(it, Number(idx));
                arr[Number(idx)] = foto;
                return { ...it, userPhotos: arr };
              });
              render();
            }).catch(err => toast('❌ ' + (err.message || 'Foto inválida'), true));
          };
          tmp.click();
        }
      });
    });
    document.querySelectorAll('[data-pdv-polaroid-rm]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.pdvPolaroidRm;
        const idx = Number(btn.dataset.pdvPolaroidIdx || 0);
        PDV.cart = PDV.cart.map(it => {
          if (it.id !== id) return it;
          const arr = _fotoArr(it, idx);
          arr[idx] = '';
          return { ...it, userPhotos: arr };
        });
        render();
      });
    });
    // ── Produto personalizado pelo cliente (kit/buque) no PDV ──
    // Edita nome, preco, descricao (producao) e foto de referencia.
    document.querySelectorAll('[data-pdv-kit-itens]').forEach(btn=>{
      btn.addEventListener('click',()=>abrirKitItens(btn.dataset.pdvKitItens,()=>render()));
    });
    document.querySelectorAll('[data-pdv-custom-name]').forEach(inp=>{
      inp.addEventListener('input',e=>{const id=inp.dataset.pdvCustomName;PDV.cart=PDV.cart.map(it=>it.id===id?{...it,name:e.target.value}:it);});
    });
    document.querySelectorAll('[data-pdv-custom-price]').forEach(inp=>{
      inp.addEventListener('input',e=>{const id=inp.dataset.pdvCustomPrice;const v=Math.max(0,parseFloat(e.target.value)||0);PDV.cart=PDV.cart.map(it=>it.id===id?{...it,price:v,kitPrecoManual:true}:it);});
      inp.addEventListener('change',()=>render()); // atualiza subtotal/total ao sair do campo
    });
    document.querySelectorAll('[data-pdv-custom-notes]').forEach(inp=>{
      inp.addEventListener('input',e=>{const id=inp.dataset.pdvCustomNotes;PDV.cart=PDV.cart.map(it=>it.id===id?{...it,notes:e.target.value}:it);});
    });
    document.querySelectorAll('[data-pdv-custom-photo]').forEach(input=>{
      input.addEventListener('change',e=>{
        const file=e.target.files?.[0];if(!file)return;
        if(!file.type.startsWith('image/')){toast('❌ Selecione uma imagem',true);return;}
        if(file.size>25*1024*1024){toast('❌ Foto maior que 25MB',true);return;}
        const id=input.dataset.pdvCustomPhoto;
        _fotoReduzida(file).then(foto=>{PDV.cart=PDV.cart.map(it=>it.id===id?{...it,userPhotos:[foto]}:it);render();}).catch(err=>toast('❌ '+(err.message||'Foto inválida'),true));
      });
    });
    document.querySelectorAll('[data-pdv-custom-photo-rm]').forEach(btn=>{
      btn.addEventListener('click',()=>{const id=btn.dataset.pdvCustomPhotoRm;PDV.cart=PDV.cart.map(it=>it.id===id?{...it,userPhotos:[]}:it);render();});
    });
    document.querySelectorAll('[data-type]').forEach(b=>{b.onclick=()=>{PDV.type=b.dataset.type;render();};});
    document.getElementById('pdv-condo')?.addEventListener('change',e=>{PDV.isCondominium=e.target.checked;render();});
    document.getElementById('pdv-cond-name')?.addEventListener('input',e=>{PDV.condName=e.target.value});
    document.getElementById('pdv-time-from')?.addEventListener('change',e=>{PDV.deliveryTimeFrom=e.target.value});
    document.getElementById('pdv-time-to')?.addEventListener('change',e=>{PDV.deliveryTimeTo=e.target.value});
    document.querySelectorAll('[data-pod]').forEach(b=>{b.onclick=()=>{PDV.paymentOnDelivery=b.dataset.pod;if(b.dataset.pod!=='Dinheiro')PDV.trocoPara='';render();};});
    // Troco
    {const _el=document.getElementById('pdv-troco-para');if(_el){
      _el.addEventListener('input',e=>{PDV.trocoPara=e.target.value;});
      _el.addEventListener('change',e=>{PDV.trocoPara=e.target.value;render();});
    }}
    {const _el=document.getElementById('pdv-troco-sem');if(_el)_el.onclick=()=>{PDV.trocoPara='0';render();};}
    document.querySelectorAll('[data-pay]').forEach(b=>{b.onclick=()=>{PDV.payment=b.dataset.pay;PDV.paymentOnDelivery='';render();};});

    // ── 06/jun/2026: Multiplas formas de pagamento (split) ────────
    document.querySelectorAll('[data-split-method]').forEach(sel => {
      sel.addEventListener('change', e => {
        const i = Number(e.target.dataset.splitMethod);
        if (PDV.paymentSplits[i]) { PDV.paymentSplits[i].method = e.target.value; render(); }
      });
    });
    document.querySelectorAll('[data-split-amount]').forEach(inp => {
      // Marcia (jul/2026): NÃO re-renderiza a cada tecla — antes perdia o
      // cursor e travava digitar os centavos (tinha que usar as setinhas).
      // Atualiza só o estado enquanto digita; recalcula a soma ao SAIR do campo.
      inp.addEventListener('input', e => {
        const i = Number(e.target.dataset.splitAmount);
        if (PDV.paymentSplits[i]) PDV.paymentSplits[i].amount = e.target.value;
      });
      inp.addEventListener('change', () => render());
    });
    document.querySelectorAll('[data-split-remove]').forEach(b => {
      b.onclick = () => {
        const i = Number(b.dataset.splitRemove);
        if (PDV.paymentSplits.length > 2) {
          PDV.paymentSplits.splice(i, 1);
          render();
        }
      };
    });
    { const _el = document.getElementById('pdv-split-add');
      if (_el) _el.onclick = () => {
        if (!Array.isArray(PDV.paymentSplits)) PDV.paymentSplits = [];
        if (PDV.paymentSplits.length < 4) {
          PDV.paymentSplits.push({ method:'', amount:'' });
          render();
        }
      };
    }

    // ── Retirada na loja: como o cliente quer pagar ──────────────
    document.querySelectorAll('[data-pickup-mode]').forEach(b => {
      b.onclick = () => {
        PDV.pickupPayMode = b.dataset.pickupMode;
        // Reseta sub-config quando troca de modo
        if (PDV.pickupPayMode !== 'parcial') {
          PDV.pickupParcialMethod = '';
          PDV.pickupParcialPago = '';
        }
        render();
      };
    });
    document.querySelectorAll('[data-pickup-parcial-method]').forEach(b => {
      b.onclick = () => {
        PDV.pickupParcialMethod = b.dataset.pickupParcialMethod;
        render();
      };
    });
    {
      const _el = document.getElementById('pdv-pickup-parcial-amt');
      if (_el) {
        _el.addEventListener('input', e => { PDV.pickupParcialPago = e.target.value; });
        _el.addEventListener('change', e => { PDV.pickupParcialPago = e.target.value; render(); });
      }
    }
    {
      const _el = document.getElementById('pdv-pickup-parcial-50');
      if (_el) _el.onclick = () => {
        // Calcula 50% do total atual (pega do display do total)
        const totEl = document.querySelector('[data-pdv-total]');
        // Fallback: re-calcula do PDV.cart
        let tot = 0;
        try {
          tot = (PDV.cart||[]).reduce((s,i) => s + (Number(i.price)||0)*(Number(i.qty)||0), 0)
              - (Number(PDV.discount)||0)
              + (Number(PDV.surcharge)||0)
              + (Number(PDV.deliveryFee)||0);
        } catch(_){}
        if (tot > 0) PDV.pickupParcialPago = (tot/2).toFixed(2);
        render();
      };
    }
    document.getElementById('pdv-sale-unit')?.addEventListener('change',e=>{PDV.saleUnit=e.target.value});
    document.getElementById('pdv-vendedor')?.addEventListener('change', e => {
      const v = String(e.target.value||'').split('|');
      PDV.vendedorId = v[0] || '';
      PDV.vendedorNome = v[1] || '';
      PDV.vendedorEmail = v[2] || '';
      render();
    });
    // Atalho 'Sou eu' — define vendedor como o user logado em 1 clique
    document.getElementById('pdv-vendedor-eu')?.addEventListener('click', () => {
      if (!S.user) return;
      PDV.vendedorId    = String(S.user._id || S.user.colabId || '');
      PDV.vendedorNome  = S.user.name || S.user.nome || '';
      PDV.vendedorEmail = S.user.email || '';
      render();
    });
    // Localizador do pedido (iFood / Giuliana)
    document.getElementById('pdv-localizador')?.addEventListener('input',e=>{PDV.localizador=e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g,'');if(e.target.value!==PDV.localizador)e.target.value=PDV.localizador;});
    // Cadastro rápido: se digitar número no nome, vai pro WhatsApp; letras no WhatsApp vão pro nome.
    {const qn=document.getElementById('qr-name'),qp=document.getElementById('qr-phone');
     if(qn&&qp&&!qn._rota){qn._rota=true;
       qn.addEventListener('input',()=>{const v=qn.value;if(/^[\d\s()+.-]{3,}$/.test(v)&&!qp.value){qp.value=v;qn.value='';qp.focus();}});
       qp.addEventListener('input',()=>{const v=qp.value;if(/[A-Za-zÀ-ÿ]/.test(v)&&!qn.value){qn.value=v;qp.value='';qn.focus();}});}}
    document.getElementById('pdv-sales-channel')?.addEventListener('change',e=>{PDV.salesChannel=e.target.value;render();});
    document.getElementById('pdv-notify')?.addEventListener('change',e=>{PDV.notifyClient=e.target.checked});
    document.getElementById('pdv-identify')?.addEventListener('change',e=>{PDV.identifyClient=e.target.checked});
    document.getElementById('pdv-pickup-unit')?.addEventListener('change',e=>{PDV.pickupUnit=e.target.value});
    ['pdv-client','pdv-cname','pdv-cphone','pdv-recipient','pdv-recip-phone','pdv-cardmsg','pdv-cardpara','pdv-cardde','pdv-notes','pdv-date','pdv-period','pdv-time','pdv-street','pdv-number','pdv-neighborhood','pdv-city','pdv-cep','pdv-compl','pdv-ref','pdv-block','pdv-apt','pdv-disc','pdv-surcharge'].forEach(id=>{
      const el=document.getElementById(id);if(!el)return;
      const map={'pdv-client':'clientId','pdv-cname':'clientName','pdv-cphone':'clientPhone','pdv-recipient':'recipient','pdv-recip-phone':'recipientPhone','pdv-cardmsg':'cardMessage','pdv-cardpara':'cardPara','pdv-cardde':'cardDe','pdv-notes':'notes','pdv-date':'deliveryDate','pdv-period':'deliveryPeriod','pdv-time':'deliveryTime','pdv-street':'street','pdv-number':'number','pdv-neighborhood':'neighborhood','pdv-city':'city','pdv-cep':'cep','pdv-compl':'complement','pdv-ref':'reference','pdv-block':'block','pdv-apt':'apt','pdv-disc':'discount','pdv-surcharge':'surcharge','pdv-pay':'payment','pdv-pickup-unit':'pickupUnit'};
      const key=map[id];
      const isNumKey = (k)=> k==='discount' || k==='surcharge';
      el.addEventListener('change',e=>{PDV[key]=isNumKey(key)?parseFloat(e.target.value)||0:e.target.value;if(['deliveryPeriod','payment'].includes(key)){if(key==='payment')PDV.paymentOnDelivery='';render();}else if(isNumKey(key)){render();}});
      el.addEventListener('input',e=>{PDV[key]=isNumKey(key)?parseFloat(e.target.value)||0:e.target.value});
    });
    // Marcia (19/jun/2026): contador + alerta do limite de 200 chars no
    // cartao do PDV. Com Pergaminho no carrinho vira ilimitado (sem alerta).
    // Nao bloqueia o texto — so avisa a vendedora.
    {
      const cm = document.getElementById('pdv-cardmsg');
      if (cm) {
        const updWarn = () => {
          const len = (cm.value||'').length;
          const temPerg = (PDV.cart||[]).some(it=>/pergaminho/i.test(String(it.name||'')));
          const cnt = document.getElementById('pdv-cardmsg-count');
          const warn = document.getElementById('pdv-cardmsg-warn');
          if (cnt) cnt.textContent = temPerg ? (len+' (ilimitado)') : (len+'/200');
          if (warn) warn.style.display = (!temPerg && len>200) ? 'block' : 'none';
        };
        cm.addEventListener('input', updWarn);
      }
    }
    // Cartao em branco: marca o pedido pra sair so com a moldura (sem msg).
    {
      const cb = document.getElementById('pdv-card-blank');
      if (cb) cb.addEventListener('change', e => { PDV.cardBlank = e.target.checked; render(); });
    }
    // Cartao extra (Marcia nov/2026): mais um cartao no mesmo pedido.
    {
      if (!Array.isArray(PDV.cartoesExtras)) PDV.cartoesExtras = [];
      const add = document.getElementById('pdv-cx-add');
      if (add) add.addEventListener('click', () => {
        PDV.cartoesExtras = [...(PDV.cartoesExtras||[]), { mensagem:'', para:'', de:'' }];
        render();
        setTimeout(() => {
          const els = document.querySelectorAll('[data-cx-field="mensagem"]');
          els[els.length-1]?.focus();
        }, 50);
      });
      document.querySelectorAll('[data-cx-del]').forEach(b => b.addEventListener('click', () => {
        const i = Number(b.dataset.cxDel);
        PDV.cartoesExtras = (PDV.cartoesExtras||[]).filter((_, j) => j !== i);
        render();
      }));
      document.querySelectorAll('[data-cx-idx]').forEach(el => {
        const upd = () => {
          const i = Number(el.dataset.cxIdx), f = el.dataset.cxField;
          if (!PDV.cartoesExtras[i]) return;
          PDV.cartoesExtras[i] = { ...PDV.cartoesExtras[i], [f]: el.value };
        };
        el.addEventListener('input', upd);
        el.addEventListener('change', upd);
      });
    }
    {const _el=document.getElementById('btn-fin');if(_el)_el.onclick=finalizePDV;}

    // Marcia (09/jun/2026): toggle R$ ↔ % no desconto + input em %
    document.querySelectorAll('[data-pdv-disc-mode]').forEach(b => {
      b.onclick = () => {
        PDV.discountMode = b.dataset.pdvDiscMode || 'rs';
        // Ao trocar pra % zera os valores antigos pra evitar confusão
        if (PDV.discountMode === 'pct') {
          PDV.discount = 0;
        } else {
          PDV.discountPct = 0;
        }
        render();
      };
    });
    document.getElementById('pdv-disc-pct')?.addEventListener('input', e => {
      const pct = Math.max(0, Math.min(100, parseFloat(e.target.value)||0));
      PDV.discountPct = pct;
      // Calcula desconto em R$ sobre subtotal+frete
      try {
        const sub = (PDV.cart||[]).reduce((s,i) => s + (Number(i.price)||0)*(Number(i.qty)||1), 0);
        const baseCalc = sub + (PDV.type==='Delivery'?(Number(PDV.deliveryFee)||0):0) + (Number(PDV.surcharge)||0);
        PDV.discount = Math.round(baseCalc * pct) / 100;
      } catch(_) { PDV.discount = 0; }
      render();
    });

    // Atalhos "Hoje" e "Amanhã" para data de entrega
    const _setPdvDate = (offsetDays)=>{
      const d = new Date();
      d.setDate(d.getDate() + offsetDays);
      const y = d.getFullYear();
      const m = String(d.getMonth()+1).padStart(2,'0');
      const dd = String(d.getDate()).padStart(2,'0');
      PDV.deliveryDate = `${y}-${m}-${dd}`;
      if (_domingoFechadoPDV(PDV.deliveryDate)) { toast('🚫 Esse dia é domingo — a partir de dezembro não abrimos. Escolha outra data.', true); PDV.deliveryDate = ''; }
      const inp = document.getElementById('pdv-date');
      if(inp) inp.value = PDV.deliveryDate;
    };
    // Marcia (06/jun/2026): tambem re-renderiza pra que turno Comercial
    // (data especial) atualize no dropdown imediatamente
    {const _el=document.getElementById('pdv-date-hoje');if(_el)_el.onclick=()=>{_setPdvDate(0); _checkVagasPDV(); render();};}
    {const _el=document.getElementById('pdv-date-amanha');if(_el)_el.onclick=()=>{_setPdvDate(1); _checkVagasPDV(); render();};}

    // ── BANNER DE VAGAS (DATA ESPECIAL — Dia das Maes/Namorados/etc) ──
    // Quando vendedora seleciona data com limite configurado, mostra
    // 'Restam X vagas pra Manha · X pra Tarde · X pra Noite'.
    async function _checkVagasPDV(){
      const date = document.getElementById('pdv-date')?.value || PDV.deliveryDate;
      const banner = document.getElementById('pdv-vagas-banner');
      if (!banner || !date) { if (banner) banner.style.display='none'; return; }
      try {
        const tk = S.token || localStorage.getItem('fv2_token') || '';
        const res = await fetch(API + '/public/turnos-status?date=' + encodeURIComponent(date), {
          headers: { 'Authorization': 'Bearer ' + tk },
        });
        if (!res.ok) { banner.style.display='none'; return; }
        const data = await res.json();
        if (!data.hasLimits) { banner.style.display='none'; return; }
        const t = data.turnos;
        // Marcia (07/jun/2026): SEMPRE mostra TODOS os 5 buckets (manha,
        // tarde, noite, comercial, especifico) com a contagem real,
        // mesmo turnos sem limite. Antes ocultava buckets sem limite,
        // entao Comercial e Horario Especifico nao apareciam — Marcia
        // viu divergencia entre painel (45) e relatorio (48).
        const _row = (key, label, emoji) => {
          const s = t[key];
          if (!s) return '';
          // Sem limite: mostra so a contagem (informativo)
          if (!s.limit) {
            if (!s.used) return ''; // se 0 e sem limite, nao polui
            return `<div style="flex:1;min-width:100px;background:#EFF6FF;color:#1E40AF;border-radius:6px;padding:6px 10px;font-size:11px;font-weight:600;text-align:center;">
              ${emoji} <strong>${label}:</strong> ${s.used} pedido(s)
            </div>`;
          }
          // Com limite: cor por nivel
          const color = s.full ? '#DC2626' : s.warning ? '#B45309' : '#15803D';
          const bg    = s.full ? '#FEE2E2' : s.warning ? '#FEF3C7' : '#DCFCE7';
          const text  = s.full ? `ESGOTADO (${s.used}/${s.limit})`
                     : s.warning ? `⚠️ Restam ${s.remaining} de ${s.limit}`
                     : `${s.remaining} vagas (${s.used}/${s.limit})`;
          return `<div style="flex:1;min-width:100px;background:${bg};color:${color};border-radius:6px;padding:6px 10px;font-size:11px;font-weight:600;text-align:center;">
            ${emoji} <strong>${label}:</strong> ${text}
          </div>`;
        };
        const totalDia = (t.manha?.used||0)+(t.tarde?.used||0)+(t.noite?.used||0)+(t.comercial?.used||0)+(t.especifico?.used||0);
        banner.innerHTML = `
          <div style="background:#FFF7ED;border:2px solid #FB923C;border-radius:8px;padding:8px 10px;">
            <div style="font-size:11px;font-weight:700;color:#9A3412;margin-bottom:6px;letter-spacing:.3px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:4px;">
              <span>🎯 Vagas — ${date.split('-').reverse().join('/')}</span>
              <span style="background:#9A3412;color:#fff;padding:2px 8px;border-radius:10px;font-size:10px;">Total no dia: ${totalDia}</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${_row('manha','MANHÃ','🌅')}${_row('tarde','TARDE','☀️')}${_row('noite','NOITE','🌙')}${_row('comercial','COMERCIAL','🏢')}${_row('especifico','HORÁRIO ESPECÍFICO','🕐')}
            </div>
          </div>`;
        banner.style.display = 'block';
      } catch(e) {
        banner.style.display = 'none';
        console.warn('[pdv-vagas]', e.message);
      }
    }
    // Hook nos change da data e periodo
    // Marcia (06/jun/2026): tambem atualiza PDV.deliveryDate e re-renderiza
    // pra que o turno 'Comercial' apareca/desapareca conforme a data tem
    // ou nao tem essa configuracao em datas comemorativas.
    document.getElementById('pdv-date')?.addEventListener('change', e => {
      PDV.deliveryDate = e.target.value || '';
      if (_domingoFechadoPDV(PDV.deliveryDate)) { toast('🚫 A partir de dezembro não abrimos aos domingos. Escolha outra data.', true); PDV.deliveryDate = ''; e.target.value = ''; }
      _checkVagasPDV();
      render();
    });
    document.getElementById('pdv-period')?.addEventListener('change', e => {
      const antes = PDV.deliveryPeriod;
      PDV.deliveryPeriod = e.target.value || '';
      // ⚡ Express é sempre para hoje (2h após o pagamento) — Marcia 29/out/2026.
      if (PDV.deliveryPeriod === 'Express') PDV.deliveryDate = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
      if ((antes === 'Express') !== (PDV.deliveryPeriod === 'Express')) { render(); return; }
      _checkVagasPDV();
    });
    // Checa ao montar
    setTimeout(_checkVagasPDV, 300);

    // ── ViaCEP: preenchimento automático de rua/bairro ────────────
    (function setupCepLookup(){
      const cepInput = document.getElementById('pdv-cep');
      if(!cepInput) return;

      const statusEl = document.getElementById('pdv-cep-status');
      const msgEl = document.getElementById('pdv-cep-msg');
      let lastCep = '';

      // Formatar visualmente: 69000-000
      const formatCep = (v) => {
        const d = (v||'').replace(/\D/g,'').slice(0,8);
        if(d.length>5) return d.slice(0,5)+'-'+d.slice(5);
        return d;
      };

      const showMsg = (text, type='info') => {
        if(!msgEl) return;
        const colors = {
          info:  {bg:'#DBEAFE', color:'#1E40AF', border:'#93C5FD'},
          ok:    {bg:'#D1FAE5', color:'#065F46', border:'#6EE7B7'},
          warn:  {bg:'#FEF3C7', color:'#92400E', border:'#FCD34D'},
          error: {bg:'#FEE2E2', color:'#991B1B', border:'#FCA5A5'},
        }[type] || {};
        msgEl.style.display = 'block';
        msgEl.style.background = colors.bg;
        msgEl.style.color = colors.color;
        msgEl.style.border = '1px solid '+colors.border;
        msgEl.style.borderRadius = '6px';
        msgEl.style.padding = '5px 8px';
        msgEl.innerHTML = text;
      };

      const hideMsg = () => { if(msgEl) msgEl.style.display='none'; };

      cepInput.addEventListener('input', async (e) => {
        // Formatar em tempo real
        const formatted = formatCep(e.target.value);
        if(formatted !== e.target.value){
          const pos = e.target.selectionStart;
          e.target.value = formatted;
          PDV.cep = formatted;
          try { e.target.setSelectionRange(pos+1, pos+1); } catch(_){}
        } else {
          PDV.cep = formatted;
        }

        const digits = formatted.replace(/\D/g,'');

        // Esconde msg se ainda não completou 8 dígitos
        if(digits.length < 8){
          hideMsg();
          if(statusEl) statusEl.textContent = '';
          lastCep = '';
          return;
        }

        // Evita re-consultar mesmo CEP
        if(digits === lastCep) return;
        lastCep = digits;

        // Valida faixa de Manaus-AM: 69000-000 a 69099-999
        const num = parseInt(digits, 10);
        const inManausRange = num >= 69000000 && num <= 69099999;

        // Loading
        if(statusEl) statusEl.innerHTML = '<span style="color:#94A3B8;">⏳</span>';
        showMsg('🔍 Buscando endereço...', 'info');

        try {
          const res = await fetch('https://viacep.com.br/ws/'+digits+'/json/', {
            signal: AbortSignal.timeout(8000)
          });
          const data = await res.json();

          if(data.erro){
            if(statusEl) statusEl.innerHTML = '<span style="color:#DC2626;">⚠️</span>';
            showMsg('❌ CEP não encontrado. Preencha manualmente.', 'error');
            return;
          }

          // Alerta se fora de Manaus
          if(!inManausRange){
            if(statusEl) statusEl.innerHTML = '<span style="color:#D97706;">⚠️</span>';
            const cidadeDetectada = data.localidade || '—';
            if(!confirm(`⚠️ CEP fora da área cadastrada (Manaus-AM).\n\nCEP pertence a: ${cidadeDetectada}/${data.uf||''}\n\nDeseja preencher o endereço mesmo assim?`)){
              showMsg('🚫 CEP fora de Manaus — preencha manualmente', 'warn');
              return;
            }
          }

          // Preenche rua e bairro (não preenche número nem complemento)
          const rua = data.logradouro || '';
          const bairro = data.bairro || '';

          const streetEl = document.getElementById('pdv-street');
          const neighEl = document.getElementById('pdv-neighborhood');

          if(rua){
            if(streetEl) streetEl.value = rua;
            PDV.street = rua;
          }
          if(bairro){
            if(neighEl) neighEl.value = bairro;
            PDV.neighborhood = bairro;
          }

          if(statusEl) statusEl.innerHTML = '<span style="color:#059669;">✓</span>';
          if(rua || bairro){
            showMsg(`✅ Endereço preenchido: <strong>${rua||'(sem rua)'}</strong>${bairro?' — '+bairro:''}`, 'ok');
            // Foca no campo número pra agilizar preenchimento
            setTimeout(()=>document.getElementById('pdv-number')?.focus(), 100);
          } else {
            showMsg('⚠️ CEP válido mas sem rua/bairro cadastrados. Preencha manualmente.', 'warn');
          }
        } catch(err){
          if(statusEl) statusEl.innerHTML = '<span style="color:#DC2626;">⚠️</span>';
          showMsg('❌ Erro ao consultar CEP. Preencha manualmente.', 'error');
        }
      });
    })();
  }

  // ── Relatórios ────────────────────────────────────────────────
  if(S.page==='relatorios'){
    document.querySelectorAll('[data-rel-period]').forEach(b=>{b.onclick=()=>{S._relPeriod=b.dataset.relPeriod;render();};});
    document.querySelectorAll('[data-rel-tab]').forEach(b=>{b.onclick=()=>{S._relTab=b.dataset.relTab;render();};});
    document.getElementById('rel-unit-filter')?.addEventListener('change',e=>{S._relUnit=e.target.value;render();});
    // Filtro por datas especificas (aparece quando period==='custom')
    document.getElementById('rel-date-1')?.addEventListener('change',e=>{ S._relDate1 = e.target.value; render(); });
    document.getElementById('rel-date-2')?.addEventListener('change',e=>{ S._relDate2 = e.target.value; render(); });
    document.getElementById('rel-date-clear')?.addEventListener('click',()=>{ S._relDate1=''; S._relDate2=''; render(); });

    // ── Filtros da aba Produtos (Marcia jun/2026) ──
    document.getElementById('rel-prod-sort')?.addEventListener('change', e=>{ S._relProdSort = e.target.value; render(); });
    document.getElementById('rel-prod-cat')?.addEventListener('change', e=>{ S._relProdCat = e.target.value; render(); });
    document.getElementById('rel-prod-zero')?.addEventListener('change', e=>{ S._relProdZero = e.target.checked; render(); });
    { const s = document.getElementById('rel-prod-search'); if (s) { let _t; s.addEventListener('input', ()=>{ S._relProdSearch = s.value; clearTimeout(_t); _t = setTimeout(()=>{ render(); const ns = document.getElementById('rel-prod-search'); if (ns){ ns.focus(); try{ ns.setSelectionRange(ns.value.length, ns.value.length); }catch(_){} } }, 350); }); } }

    document.querySelectorAll('[data-rel-prod-view]').forEach(b=>{b.onclick=()=>{S._relProdView=b.dataset.relProdView;render();};});
    document.getElementById('rel-it-base')?.addEventListener('change', e=>{ S._relItBase = e.target.value; render(); });
    document.getElementById('rel-it-csv')?.addEventListener('click', ()=>{ const r = linhasItensCombo(); if (r) _chaoCSVDownload(r.linhas, r.nome); });

    // ── Botao "Recibo Detalhado" — gera PDF imprimivel por periodo ──
    document.getElementById('btn-rel-recibo')?.addEventListener('click', ()=>{
      showReciboPeriodoModal();
    });
    document.getElementById('rel-driver-filter')?.addEventListener('change',e=>{S._relDriver=e.target.value;render();});
    // Filtro exclusivo da aba Entregadores (Marcia 23/mai/2026)
    document.querySelectorAll('[data-entreg-per]').forEach(b=>{
      b.addEventListener('click', ()=>{
        S._relEntregPeriodo = b.dataset.entregPer;
        if (S._relEntregPeriodo !== 'custom') { S._relEntregD1=''; S._relEntregD2=''; }
        render();
      });
    });
    document.getElementById('rel-entreg-d1')?.addEventListener('change', e=>{ S._relEntregD1 = e.target.value; render(); });
    document.getElementById('rel-entreg-d2')?.addEventListener('change', e=>{ S._relEntregD2 = e.target.value; render(); });
    document.getElementById('rel-colab-filter')?.addEventListener('change',e=>{S._relColab=e.target.value;render();});
    document.querySelectorAll('[data-rel-usuarios-sub]').forEach(b=>{b.onclick=()=>{S._relUsuariosSub=b.dataset.relUsuariosSub;render();};});
    // Sub-abas da tab Entregadores: delivery vs pickup
    document.querySelectorAll('[data-rel-entreg-sub]').forEach(b=>{b.onclick=()=>{S._relEntregSub=b.dataset.relEntregSub;S._relDriver='';render();};});

    // ── Relatório por Colaborador ────────────────────────────
    document.getElementById('rel-colab-id')?.addEventListener('change', e => { S._relColabId = e.target.value; render(); });
    document.getElementById('rel-setor')?.addEventListener('change', e => { S._relSetor = e.target.value; render(); });
    document.getElementById('rel-ordenar')?.addEventListener('change', e => { S._relOrdenar = e.target.value; render(); });
    document.getElementById('btn-export-por-colab')?.addEventListener('click', () => {
      const orders = (S._relFiltered || S.orders).filter(o => {
        const id = String(S._relColabId);
        const setor = S._relSetor || 'todos';
        if (setor === 'vendas')    return String(o.vendedorId||o.createdByColabId||'') === id;
        if (setor === 'montagem')  return String(o.montadorId||'') === id;
        if (setor === 'expedicao') return String(o.expedidorId||'') === id;
        return [o.vendedorId, o.createdByColabId, o.montadorId, o.expedidorId].some(x => String(x||'') === id);
      });
      const rows = [['Pedido','Cliente','Produto','Cod','Qtd','Vlr Unit','Vlr Total','Vlr Pedido','Data Venda','Data Expedicao']];
      for (const o of orders) {
        for (const it of (o.items||[])) {
          rows.push([
            o.orderNumber||'', o.clientName||'', it.name||'', it.code||it.product||'',
            it.qty, it.unitPrice||'', it.totalPrice||(it.unitPrice*it.qty)||'',
            o.total||'',
            o.createdAt ? new Date(o.createdAt).toLocaleDateString('pt-BR') : '',
            o.expedidoEm ? new Date(o.expedidoEm).toLocaleDateString('pt-BR') : '',
          ]);
        }
      }
      const csv = '﻿' + rows.map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(';')).join('\n');
      const blob = new Blob([csv], { type:'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `relatorio-colaborador-${Date.now()}.csv`; a.click();
      URL.revokeObjectURL(url);
      toast('✅ CSV exportado');
    });

    // ── Relatório Chão de Datas Comemorativas (3 sub-abas) ────
    // Sub-aba (produtos / zonas / comandas)
    document.querySelectorAll('[data-chao-sub]').forEach(b => {
      b.addEventListener('click', () => { S._chaoSub = b.dataset.chaoSub; render(); });
    });
    // Filtros de data (range)
    document.getElementById('chao-d1')?.addEventListener('change', e => { S._chaoD1 = e.target.value; render(); });
    document.getElementById('chao-d2')?.addEventListener('change', e => { S._chaoD2 = e.target.value; render(); });
    document.getElementById('chao-clear-dates')?.addEventListener('click', () => { S._chaoD1=''; S._chaoD2=''; render(); });

    // Helper: pega a base EXATA que a tela renderizou (relatorios.js
    // expoe em S._chaoBaseList apos aplicar TODOS os filtros: data,
    // unidade/canal, status != Cancelado). Marcia (06/jun/2026 pre
    // Namorados): antes esse helper re-fazia o filtro lendo S.orders
    // cru — divergia da tela e podia imprimir cancelados / fora do
    // periodo / outras unidades. Risco enorme com 300 comandas no D-day.
    const _chaoPedidosFiltered = () => {
      if (Array.isArray(S._chaoBaseList)) return S._chaoBaseList;
      // Fallback (caso a tela ainda nao tenha renderizado)
      const d1 = S._chaoD1 || '', d2 = S._chaoD2 || '';
      let p = (S.orders || []).filter(o => o && o.status !== 'Cancelado');
      if (d1 || d2) p = p.filter(o => {
        const d = String(o.scheduledDate||'').slice(0,10);
        if (!d) return false;
        if (d1 && d < d1) return false;
        if (d2 && d > d2) return false;
        return true;
      });
      return p;
    };
    const _chaoCSVDownload = (rows, name) => {
      const csv = '﻿' + rows.map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(';')).join('\n');
      const blob = new Blob([csv], { type:'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; a.click();
      URL.revokeObjectURL(url);
    };

    // ── Sub-aba A: Produtos a Montar ──
    document.getElementById('chao-prod-ordem')?.addEventListener('change', e => { S._chaoProdOrdem = e.target.value; render(); });
    document.getElementById('btn-export-chao-prod')?.addEventListener('click', () => {
      const ped = _chaoPedidosFiltered();
      const map = {};
      for (const o of ped) for (const it of (o.items||[])) {
        const k = String(it.code || it.product || it.name || '?');
        if (!map[k]) map[k] = { code: it.code||it.product||'', name: it.name||'', qty:0 };
        map[k].qty += Number(it.qty)||0;
      }
      const ordem = S._chaoProdOrdem || 'alfa';
      const prods = Object.values(map);
      if (ordem === 'qtd') prods.sort((a,b) => b.qty - a.qty || a.name.localeCompare(b.name));
      else                 prods.sort((a,b) => a.name.localeCompare(b.name,'pt-BR'));
      const rows = [['#','Codigo','Produto','Qtd a Montar']];
      prods.forEach((p,i) => rows.push([i+1, p.code, p.name, p.qty]));
      _chaoCSVDownload(rows, `produtos-montar-${S._chaoD1||'inicio'}-a-${S._chaoD2||'fim'}.csv`);
      toast('✅ CSV exportado');
    });
    document.getElementById('btn-print-chao-prod')?.addEventListener('click', () => {
      // Marcia (04/jun/2026): bug — seletor antigo era '#main table' mas
      // nao existia id="main" no app, retornava null e o botao nao fazia
      // nada. Agora usa id especifico 'tbl-chao-produtos'.
      const tbl = document.getElementById('tbl-chao-produtos');
      if (!tbl) {
        toast('❌ Nenhuma tabela para imprimir — selecione um período com pedidos', true);
        return;
      }
      const w = window.open('', '_blank');
      if (!w) {
        toast('❌ Pop-up bloqueado — habilite no navegador', true);
        return;
      }
      const periodo = (S._chaoD1 && S._chaoD2)
        ? `${S._chaoD1.split('-').reverse().join('/')} a ${S._chaoD2.split('-').reverse().join('/')}`
        : (S._chaoD1 || S._chaoD2 || 'Período não definido');
      const totalProd = tbl.querySelectorAll('tbody tr').length;
      const totalUni = Array.from(tbl.querySelectorAll('tbody tr td:nth-child(4) span'))
        .reduce((s, el) => s + (parseInt(el.textContent) || 0), 0);
      w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"/>
        <title>Produtos a Montar — ${periodo}</title>
        <style>
          @page { size: A4 portrait; margin: 15mm; }
          body { font-family: Arial, sans-serif; color: #1E293B; }
          h1 { color: #9F1239; font-size: 22px; margin: 0 0 6px; }
          .sub { font-size: 12px; color: #64748B; margin-bottom: 12px; }
          .kpis { display: flex; gap: 12px; margin-bottom: 14px; }
          .kpi { flex: 1; background: #FAE8E6; padding: 10px; border-radius: 8px; text-align: center; }
          .kpi .v { font-size: 22px; font-weight: 900; color: #9F1239; }
          .kpi .l { font-size: 10px; color: #64748B; text-transform: uppercase; letter-spacing: .5px; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th, td { padding: 8px 10px; border-bottom: 1px solid #E5E7EB; text-align: left; vertical-align: top; }
          th { background: #FAE8E6; color: #9F1239; font-size: 10px; text-transform: uppercase; }
          td:nth-child(4) { text-align: center; }
          td:nth-child(4) span { background: #15803D; color: #fff; padding: 4px 12px; border-radius: 999px; font-weight: 900; }
          td:nth-child(5) span { background: #FAE8E6; color: #9F1239; border: 1px solid #FECDD3; border-radius: 5px; padding: 2px 6px; font-size: 10px; font-weight: 700; margin: 1px 2px; display: inline-block; }
          .footer { margin-top: 20px; font-size: 10px; color: #94A3B8; text-align: center; }
          @media print { .no-print { display: none; } }
        </style>
        </head><body>
        <h1>🌸 Produtos a Montar</h1>
        <div class="sub">📅 Entrega: <strong>${periodo}</strong> · Gerado em ${new Date().toLocaleString('pt-BR')}</div>
        <div class="kpis">
          <div class="kpi"><div class="v">${totalProd}</div><div class="l">Produtos diferentes</div></div>
          <div class="kpi"><div class="v" style="color:#15803D;">${totalUni}</div><div class="l">Total de unidades</div></div>
        </div>
        ${tbl.outerHTML}
        <div class="footer">Floricultura Laços Eternos · Lista pronta pra equipe de montagem</div>
        </body></html>`);
      w.document.close();
      w.focus();
      // Espera fontes/layout antes do print
      setTimeout(() => w.print(), 400);
    });

    // ── Sub-aba B': Entregas Detalhadas ──
    // Marcia (04/jun/2026): relatorio item-por-item com filtros
    // de ordem, turno, cliente, bairro e produto, mais resumo
    // de quantidades por produto no rodape.
    document.getElementById('chao-ent-ordem')?.addEventListener('change', e => { S._chaoEntOrdem = e.target.value; render(); });
    document.getElementById('chao-ent-fturno')?.addEventListener('change', e => { S._chaoEntFTurno = e.target.value; render(); });
    let _entDebTimer = null;
    const _entDebounce = (key, value) => {
      clearTimeout(_entDebTimer);
      _entDebTimer = setTimeout(() => { S[key] = value; render(); }, 250);
    };
    document.getElementById('chao-ent-fcli')?.addEventListener('input', e => _entDebounce('_chaoEntFCli', e.target.value));
    document.getElementById('chao-ent-fbairro')?.addEventListener('input', e => _entDebounce('_chaoEntFBairro', e.target.value));
    document.getElementById('chao-ent-fprod')?.addEventListener('input', e => _entDebounce('_chaoEntFProd', e.target.value));
    document.getElementById('chao-ent-limpar')?.addEventListener('click', () => {
      S._chaoEntFTurno = ''; S._chaoEntFCli = ''; S._chaoEntFBairro = ''; S._chaoEntFProd = '';
      S._chaoEntOrdem = 'cliente';
      render();
    });
    document.getElementById('btn-export-chao-ent')?.addEventListener('click', () => {
      const tbl = document.getElementById('tbl-chao-entregas');
      const resumo = document.getElementById('tbl-chao-ent-resumo');
      if (!tbl) { toast('❌ Nada para exportar', true); return; }
      const rows = [['#','Pedido','Cliente','Produto','Cod. Produto','Qtd','Turno','Bairro']];
      tbl.querySelectorAll('tbody tr').forEach(tr => {
        const tds = tr.querySelectorAll('td');
        rows.push([
          tds[0]?.textContent.trim() || '',
          tds[1]?.textContent.trim() || '',
          tds[2]?.textContent.trim() || '',
          tds[3]?.querySelector('div')?.textContent.trim() || '',
          tds[3]?.querySelectorAll('div')[1]?.textContent.trim() || '',
          tds[4]?.textContent.trim() || '',
          tds[5]?.textContent.trim() || '',
          tds[6]?.textContent.trim() || '',
        ]);
      });
      rows.push([]);
      rows.push(['RESUMO POR PRODUTO']);
      rows.push(['#','Codigo','Produto','Qtd Total']);
      resumo?.querySelectorAll('tbody tr').forEach(tr => {
        const tds = tr.querySelectorAll('td');
        if (tds.length === 4) {
          rows.push([
            tds[0]?.textContent.trim() || '',
            tds[1]?.textContent.trim() || '',
            tds[2]?.textContent.trim() || '',
            tds[3]?.textContent.trim() || '',
          ]);
        } else if (tds.length === 2) {
          rows.push([tds[0]?.textContent.trim() || '', '', '', tds[1]?.textContent.trim() || '']);
        }
      });
      _chaoCSVDownload(rows, `entregas-detalhadas-${S._chaoD1||'inicio'}-a-${S._chaoD2||'fim'}.csv`);
      toast('✅ CSV exportado');
    });
    document.getElementById('btn-print-chao-ent')?.addEventListener('click', () => {
      const tbl    = document.getElementById('tbl-chao-entregas');
      const resumo = document.getElementById('tbl-chao-ent-resumo');
      if (!tbl) { toast('❌ Nenhuma entrega para imprimir — ajuste os filtros', true); return; }
      const w = window.open('', '_blank');
      if (!w) { toast('❌ Pop-up bloqueado — habilite no navegador', true); return; }
      const periodo = (S._chaoD1 && S._chaoD2)
        ? `${S._chaoD1.split('-').reverse().join('/')} a ${S._chaoD2.split('-').reverse().join('/')}`
        : (S._chaoD1 || S._chaoD2 || 'Período não definido');
      const pedidos = new Set();
      tbl.querySelectorAll('tbody tr td:nth-child(2)').forEach(td => pedidos.add(td.textContent.trim()));
      const totalItens = tbl.querySelectorAll('tbody tr').length;
      w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"/>
        <title>Entregas Detalhadas — ${periodo}</title>
        <style>
          @page { size: A4 landscape; margin: 12mm; }
          body { font-family: Arial, sans-serif; color: #1E293B; }
          h1 { color: #9F1239; font-size: 20px; margin: 0 0 4px; }
          h2 { color: #15803D; font-size: 15px; margin: 18px 0 8px; border-top: 1px dashed #BBF7D0; padding-top: 10px; }
          .sub { font-size: 11px; color: #64748B; margin-bottom: 10px; }
          .kpis { display: flex; gap: 10px; margin-bottom: 12px; }
          .kpi { flex: 1; background: #FAE8E6; padding: 8px; border-radius: 6px; text-align: center; }
          .kpi .v { font-size: 18px; font-weight: 900; color: #9F1239; }
          .kpi .l { font-size: 9px; color: #64748B; text-transform: uppercase; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; }
          th, td { padding: 6px 8px; border-bottom: 1px solid #E5E7EB; text-align: left; vertical-align: top; }
          th { background: #FAE8E6; color: #9F1239; font-size: 9px; text-transform: uppercase; }
          td:nth-child(5) { text-align: center; }
          td:nth-child(5) span { background: #15803D; color: #fff; padding: 3px 10px; border-radius: 999px; font-weight: 900; }
          td:nth-child(6) span { color: #fff; padding: 2px 7px; border-radius: 4px; font-weight: 700; font-size: 10px; }
          #tbl-chao-ent-resumo td:nth-child(4) span { background: #15803D; color: #fff; padding: 4px 12px; border-radius: 999px; font-weight: 900; }
          #tbl-chao-ent-resumo tr:last-child { background: #FAE8E6; font-weight: 900; }
          #tbl-chao-ent-resumo tr:last-child td:last-child span { background: #9F1239 !important; }
          .footer { margin-top: 18px; font-size: 9px; color: #94A3B8; text-align: center; }
        </style>
        </head><body>
        <h1>🚚 Entregas Detalhadas</h1>
        <div class="sub">📅 Entrega: <strong>${periodo}</strong> · Gerado em ${new Date().toLocaleString('pt-BR')}</div>
        <div class="kpis">
          <div class="kpi"><div class="v">${pedidos.size}</div><div class="l">Pedidos</div></div>
          <div class="kpi"><div class="v" style="color:#7C3AED;">${totalItens}</div><div class="l">Itens</div></div>
        </div>
        ${tbl.outerHTML}
        ${resumo ? `<h2>📦 Resumo de produtos (quantidade total)</h2>${resumo.outerHTML}` : ''}
        <div class="footer">Floricultura Laços Eternos · Relatório de entregas para a equipe de logística</div>
        </body></html>`);
      w.document.close();
      w.focus();
      setTimeout(() => w.print(), 400);
    });

    // ── Sub-aba B: Zonas ──
    document.getElementById('btn-export-chao-zonas')?.addEventListener('click', async () => {
      const ped = _chaoPedidosFiltered();
      const { resolveZona, getTurnoPedido, TURNOS, ZONAS_MANAUS } = await import('./utils/zonasManaus.js');
      const rows = [['Turno','Zona','Bairro','Pedido','Produtos','Hora']];
      const sorted = [...ped].sort((a,b) => {
        const wt = { manha:0, tarde:1, noite:2, sem:3 };
        const ta = wt[getTurnoPedido(a)], tb = wt[getTurnoPedido(b)];
        if (ta!==tb) return ta-tb;
        const za = resolveZona(a), zb = resolveZona(b);
        if (za!==zb) return za.localeCompare(zb);
        return (a.deliveryNeighborhood||'').localeCompare(b.deliveryNeighborhood||'');
      });
      for (const o of sorted) {
        const num = (o.orderNumber||'').toString().replace(/^PED-?/i,'');
        const prods = (o.items||[]).map(i=>`${i.qty}x ${i.name||'?'}`).join(' | ');
        const hora = (o.scheduledTime && o.scheduledTime!=='00:00') ? o.scheduledTime : (o.scheduledPeriod||'');
        rows.push([
          TURNOS[getTurnoPedido(o)]?.label || '',
          ZONAS_MANAUS[resolveZona(o)]?.label || '',
          o.deliveryNeighborhood||o.deliveryZone||'',
          '#'+num, prods, hora
        ]);
      }
      _chaoCSVDownload(rows, `zonas-entregas-${S._chaoD1||'inicio'}-a-${S._chaoD2||'fim'}.csv`);
      toast('✅ CSV exportado');
    });

    // ── Sub-aba C: Comandas ──
    document.getElementById('chao-comanda-org')?.addEventListener('change', e => { S._chaoComandaOrg = e.target.value; render(); });

    // Chips de filtro (turno/zona/bairro/prioridade) — toggle multi-select
    document.querySelectorAll('[data-chao-fil]').forEach(b => {
      b.addEventListener('click', () => {
        const kind = b.dataset.chaoFil;
        const val  = b.dataset.chaoFilVal;
        const stateKey = { turno:'_chaoFilTurnos', zona:'_chaoFilZonas', bairro:'_chaoFilBairros', prioridade:'_chaoFilPrioridades' }[kind];
        if (!stateKey) return;
        const arr = S[stateKey] || [];
        const idx = arr.indexOf(val);
        if (idx >= 0) arr.splice(idx, 1); else arr.push(val);
        S[stateKey] = [...arr];
        render();
      });
    });

    // Limpar filtros
    document.getElementById('btn-chao-fil-clear')?.addEventListener('click', () => {
      S._chaoFilTurnos = []; S._chaoFilZonas = []; S._chaoFilBairros = []; S._chaoFilPrioridades = [];
      render();
    });

    // Selecao individual e por grupo
    document.querySelectorAll('[data-chao-sel]').forEach(cb => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.chaoSel;
        const arr = S._chaoSelecionados || [];
        const idx = arr.indexOf(id);
        if (cb.checked && idx < 0) arr.push(id);
        else if (!cb.checked && idx >= 0) arr.splice(idx, 1);
        S._chaoSelecionados = [...arr];
        render();
      });
    });
    document.querySelectorAll('[data-chao-sel-grupo]').forEach(cb => {
      cb.addEventListener('change', () => {
        const ids = (cb.dataset.chaoSelGrupo||'').split(',').filter(Boolean);
        const arr = new Set(S._chaoSelecionados || []);
        if (cb.checked) ids.forEach(id => arr.add(id));
        else            ids.forEach(id => arr.delete(id));
        S._chaoSelecionados = [...arr];
        render();
      });
    });

    // Selecionar todas / Limpar selecao
    document.getElementById('btn-chao-sel-all')?.addEventListener('click', () => {
      const ped = _chaoPedidosFiltered();
      const ids = ped.map(o => String(o._id));
      S._chaoSelecionados = ids;
      render();
    });
    document.getElementById('btn-chao-sel-none')?.addEventListener('click', () => {
      S._chaoSelecionados = [];
      render();
    });

    document.querySelectorAll('[data-chao-print]').forEach(b => {
      b.addEventListener('click', () => {
        const id = b.dataset.chaoPrint;
        if (typeof window.printComanda === 'function') window.printComanda(id);
      });
    });
    document.getElementById('btn-print-chao-comandas')?.addEventListener('click', async () => {
      const ped = _chaoPedidosFiltered();
      const org = S._chaoComandaOrg || 'turno';
      const { resolveZona, getTurnoPedido } = await import('./utils/zonasManaus.js');

      // Aplica MESMO filtro multi-select do render
      const filT = new Set(S._chaoFilTurnos||[]);
      const filZ = new Set(S._chaoFilZonas||[]);
      const filB = new Set(S._chaoFilBairros||[]);
      const filP = new Set(S._chaoFilPrioridades||[]);
      const _prio = (o) => {
        if (!o.createdAt || !o.scheduledDate) return 'normal';
        const dd = Math.floor((new Date(o.scheduledDate) - new Date(o.createdAt))/86400000);
        if (dd >= 14) return 'alta';
        if (dd >= 7)  return 'media';
        if (dd >= 3)  return 'baixa';
        return 'normal';
      };
      let filtrados = ped.filter(o => {
        if (filT.size && !filT.has(getTurnoPedido(o))) return false;
        if (filZ.size && !filZ.has(resolveZona(o))) return false;
        if (filB.size) {
          const b = (o.deliveryNeighborhood || o.deliveryZone || '').trim();
          if (!filB.has(b)) return false;
        }
        if (filP.size && !filP.has(_prio(o))) return false;
        return true;
      });

      // Se ha selecao manual, prioriza ela (apos filtros)
      const selSet = new Set(S._chaoSelecionados||[]);
      if (selSet.size > 0) filtrados = filtrados.filter(o => selSet.has(String(o._id)));

      let ord = [...filtrados];
      if (org === 'turno') {
        const w = { manha:0, tarde:1, noite:2, sem:3 };
        ord.sort((a,b) => {
          const ta = w[getTurnoPedido(a)], tb = w[getTurnoPedido(b)];
          if (ta!==tb) return ta-tb;
          return String(a.scheduledTime||'99').localeCompare(String(b.scheduledTime||'99'));
        });
      } else if (org === 'zona') {
        ord.sort((a,b) => {
          const za = resolveZona(a), zb = resolveZona(b);
          if (za!==zb) return za.localeCompare(zb);
          return (a.deliveryNeighborhood||'').localeCompare(b.deliveryNeighborhood||'');
        });
      } else if (org === 'prioridade') {
        const w = { alta:0, media:1, baixa:2, normal:3 };
        ord.sort((a,b) => w[_prio(a)] - w[_prio(b)]);
      } else {
        ord.sort((a,b) => (a.deliveryNeighborhood||'zzz').localeCompare(b.deliveryNeighborhood||'zzz','pt-BR'));
      }
      if (!ord.length) { toast('Nenhuma comanda para imprimir', true); return; }
      if (!confirm(`Imprimir ${ord.length} comanda(s) na ordem (${org})?\n\nTodas serao geradas em UM UNICO documento — voce so precisa clicar em "Imprimir" uma vez no preview que vai aparecer.`)) return;

      // FIX: antes abria N overlays (um por pedido) com setTimeout encadeado
      // → navegador travava com 10+. Agora gera UM documento com N paginas
      // separadas por page-break, abre 1 overlay so, 1 click imprime tudo.
      const ids = ord.map(o => o._id);
      const stopBtn = document.getElementById('btn-print-chao-comandas');
      const origLabel = stopBtn ? stopBtn.innerHTML : '';
      if (stopBtn) { stopBtn.innerHTML = `⏳ Gerando ${ids.length}...`; stopBtn.disabled = true; }
      try {
        const { printComandasBatch } = await import('./pages/impressao.js');
        await printComandasBatch(ids);
        toast(`✅ ${ids.length} comanda(s) prontas — clique em IMPRIMIR no preview`);
      } catch(e) {
        console.error('[chao-print] erro:', e);
        toast('❌ Erro ao gerar lote: ' + (e?.message||'erro'), true);
      } finally {
        if (stopBtn) { stopBtn.innerHTML = origLabel; stopBtn.disabled = false; }
      }
    });

    // ── PREVIEW LIVE: conta quantos pedidos da data caem no intervalo ──
    // Marcia (09/jun/2026): atualiza enquanto digita pra ela ver
    // exatamente quantas comandas vao sair ANTES de clicar imprimir.
    (function _wireRangePreview() {
      const inpFrom = document.getElementById('chao-print-from');
      const inpTo   = document.getElementById('chao-print-to');
      const prev    = document.getElementById('chao-print-range-preview');
      if (!inpFrom || !inpTo || !prev) return;
      const numerosCsv = inpFrom.dataset.chaoNumeros || '';
      const numeros = numerosCsv ? numerosCsv.split(',').map(n => parseInt(n,10)).filter(Boolean) : [];
      const dataLabel = inpFrom.dataset.chaoData || '';
      const fmt5 = n => '#' + String(n).padStart(5,'0');
      const atualizar = () => {
        const f = parseInt(inpFrom.value||'0',10);
        const t = parseInt(inpTo.value||'0',10);
        if (!f || !t || f > t) {
          prev.innerHTML = `🔍 Digite o intervalo acima pra ver quantos pedidos pra <strong>${dataLabel}</strong> caem nele.`;
          prev.style.background = '#EFF6FF';
          prev.style.borderColor = '#93C5FD';
          prev.style.color = '#1E40AF';
          return;
        }
        const dentro = numeros.filter(n => n >= f && n <= t).length;
        if (dentro === 0) {
          prev.innerHTML = `🔍 <strong>0</strong> pedido(s) para <strong>${dataLabel}</strong> entre <strong>${fmt5(f)}</strong> e <strong>${fmt5(t)}</strong> · <span>⚠️ nada vai ser impresso</span>`;
          prev.style.background = '#FEE2E2';
          prev.style.borderColor = '#FCA5A5';
          prev.style.color = '#991B1B';
        } else {
          prev.innerHTML = `🔍 Encontrados <strong>${dentro}</strong> pedido(s) para <strong>${dataLabel}</strong> entre <strong>${fmt5(f)}</strong> e <strong>${fmt5(t)}</strong>`;
          prev.style.background = '#DCFCE7';
          prev.style.borderColor = '#86EFAC';
          prev.style.color = '#14532D';
        }
      };
      inpFrom.addEventListener('input', atualizar);
      inpTo.addEventListener('input', atualizar);
      atualizar(); // estado inicial
    })();

    // ── IMPRIMIR INTERVALO POR CÓDIGO (Chão Datas Comem.) ────────
    // Marcia (09/jun/2026): pedido pra rastrear o que ja foi pro chao
    // sem misturar com backup PDF diario. Imprime de #X a #Y, depois
    // pergunta se registra no historico (localStorage por data).
    document.getElementById('btn-chao-print-range')?.addEventListener('click', async () => {
      const inpFrom = document.getElementById('chao-print-from');
      const inpTo   = document.getElementById('chao-print-to');
      const from = parseInt(inpFrom?.value || '0', 10);
      const to   = parseInt(inpTo?.value   || '0', 10);
      if (!from || !to || from > to) {
        toast('❌ Informe intervalo válido: De ≤ Até', true);
        return;
      }
      const d1 = S._chaoD1 || '';
      if (!d1 || d1 !== (S._chaoD2 || '')) {
        toast('❌ Selecione UMA data de entrega (mesma em inicial e final)', true);
        return;
      }
      const ped = _chaoPedidosFiltered();
      // Filtra por intervalo de orderNumber
      const _num = (o) => {
        const raw = o?.orderNumber || o?.numero || '';
        const m = String(raw).match(/\d+/);
        return m ? parseInt(m[0], 10) : 0;
      };
      const noIntervalo = ped.filter(o => {
        const n = _num(o);
        return n >= from && n <= to;
      });
      // Ordena CRESCENTE por numero (ordem natural pra producao)
      noIntervalo.sort((a,b) => _num(a) - _num(b));
      if (!noIntervalo.length) {
        toast(`❌ Nenhum pedido entre #${String(from).padStart(5,'0')} e #${String(to).padStart(5,'0')} para a data ${d1}`, true);
        return;
      }
      const fmt5 = n => '#' + String(n).padStart(5,'0');
      const minImpresso = _num(noIntervalo[0]);
      const maxImpresso = _num(noIntervalo[noIntervalo.length - 1]);
      if (!confirm(`Imprimir ${noIntervalo.length} comanda(s) — ${fmt5(minImpresso)} → ${fmt5(maxImpresso)} para entrega em ${d1}?\n\nVai gerar UM documento com ${noIntervalo.length} pagina(s).`)) {
        return;
      }
      const ids = noIntervalo.map(o => o._id);
      const btn = document.getElementById('btn-chao-print-range');
      const origLabel = btn?.innerHTML || '';
      if (btn) { btn.innerHTML = `⏳ Gerando ${ids.length}...`; btn.disabled = true; }
      try {
        const { printComandasBatch } = await import('./pages/impressao.js');
        await printComandasBatch(ids);
        // Apos imprimir, pergunta se registra no historico — agora NO BANCO
        setTimeout(async () => {
          const sairam = confirm(`Saíram OK as ${noIntervalo.length} comanda(s)?\n\nRegistrar no histórico que voce imprimiu ${fmt5(minImpresso)} → ${fmt5(maxImpresso)} para ${d1}?\n\n[OK] = registra · [Cancelar] = nao registra (caso impressora falhe)`);
          if (!sairam) {
            toast('⏸️ Não registrado — intervalo continua disponível');
            return;
          }
          try {
            const r = await POST('/print-history', {
              deliveryDate: d1,
              from: minImpresso,
              to: maxImpresso,
              count: noIntervalo.length,
              user: S.user?.name || S.user?.nome || 'admin',
              userId: S.user?._id || S.user?.id || '',
              tipo: 'producao',
            });
            // Atualiza cache local imediato
            if (!S._printHistByDate) S._printHistByDate = {};
            const arr = (S._printHistByDate[d1] || []).slice();
            const ent = r?.entry || {};
            arr.push({
              id: ent._id || ('h'+Date.now().toString(36)),
              from: minImpresso,
              to: maxImpresso,
              count: noIntervalo.length,
              user: S.user?.name || S.user?.nome || 'admin',
              ts: Date.now(),
              tsLabel: new Date().toLocaleString('pt-BR', { timeZone: 'America/Manaus', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }),
            });
            S._printHistByDate[d1] = arr;
            toast(`✅ Registrado no banco: ${fmt5(minImpresso)} → ${fmt5(maxImpresso)}`);
            render();
          } catch(e) {
            console.error('[print-range] erro ao registrar no backend:', e);
            // Safety net: salva como PENDENTE em localStorage pra retry posterior.
            // Marcia (09/jun/2026): caso o backend rejeite agora (deploy em curso,
            // cold start, etc), ela nao perde a intencao de registrar.
            try {
              const K = 'fv_print_hist_pending';
              const raw = localStorage.getItem(K);
              const arr = raw ? (JSON.parse(raw) || []) : [];
              arr.push({
                pendingId: 'p' + Date.now().toString(36),
                deliveryDate: d1,
                from: minImpresso,
                to: maxImpresso,
                count: noIntervalo.length,
                user: S.user?.name || S.user?.nome || 'admin',
                userId: S.user?._id || S.user?.id || '',
                tipo: 'producao',
                categoria: 'comandas',
                erroMsg: e?.message || 'erro',
                tentadoEm: Date.now(),
              });
              localStorage.setItem(K, JSON.stringify(arr));
              toast(`⚠️ Backend recusou (${e?.message||'erro'}) — registro salvo como PENDENTE. Clique 🔄 no painel pra tentar de novo.`, true);
              render();
            } catch(_) {
              toast('❌ Impresso, mas falhou ao registrar no banco: ' + (e?.message||'erro'), true);
            }
          }
        }, 800);
      } catch(e) {
        console.error('[print-range] erro:', e);
        toast('❌ Erro ao gerar: ' + (e?.message||'erro'), true);
      } finally {
        if (btn) { btn.innerHTML = origLabel; btn.disabled = false; }
      }
    });

    // ── IMPRIMIR INTERVALO — MODO BACKUP PDF (nao mexe no historico) ──
    // Marcia (09/jun/2026): backup diario sem risco de "marcar como impresso".
    // Mesma logica do botao de producao, MAS sem confirm de registro ao final.
    document.getElementById('btn-chao-print-range-backup')?.addEventListener('click', async () => {
      const inpFrom = document.getElementById('chao-print-from');
      const inpTo   = document.getElementById('chao-print-to');
      const from = parseInt(inpFrom?.value || '0', 10);
      const to   = parseInt(inpTo?.value   || '0', 10);
      if (!from || !to || from > to) {
        toast('❌ Informe intervalo válido: De ≤ Até', true);
        return;
      }
      const d1 = S._chaoD1 || '';
      if (!d1 || d1 !== (S._chaoD2 || '')) {
        toast('❌ Selecione UMA data de entrega (mesma em inicial e final)', true);
        return;
      }
      const ped = _chaoPedidosFiltered();
      const _num = (o) => {
        const raw = o?.orderNumber || o?.numero || '';
        const m = String(raw).match(/\d+/);
        return m ? parseInt(m[0], 10) : 0;
      };
      const noIntervalo = ped.filter(o => {
        const n = _num(o);
        return n >= from && n <= to;
      });
      noIntervalo.sort((a,b) => _num(a) - _num(b));
      if (!noIntervalo.length) {
        toast(`❌ Nenhum pedido entre #${String(from).padStart(5,'0')} e #${String(to).padStart(5,'0')} para a data ${d1}`, true);
        return;
      }
      const fmt5 = n => '#' + String(n).padStart(5,'0');
      const minImp = _num(noIntervalo[0]);
      const maxImp = _num(noIntervalo[noIntervalo.length - 1]);
      if (!confirm(`💾 MODO BACKUP — Imprimir/Salvar PDF de ${noIntervalo.length} comanda(s) (${fmt5(minImp)} → ${fmt5(maxImp)})?\n\n⚠️ Este modo NÃO marca nada no histórico. Use pra backup diário em PDF.`)) {
        return;
      }
      const ids = noIntervalo.map(o => o._id);
      const btn = document.getElementById('btn-chao-print-range-backup');
      const origLabel = btn?.innerHTML || '';
      if (btn) { btn.innerHTML = `⏳ Gerando ${ids.length}...`; btn.disabled = true; }
      try {
        const { printComandasBatch } = await import('./pages/impressao.js');
        await printComandasBatch(ids);
        toast(`💾 Backup pronto: ${ids.length} comanda(s) — salve em PDF. Histórico NÃO foi alterado.`);
      } catch(e) {
        console.error('[print-range-backup] erro:', e);
        toast('❌ Erro ao gerar: ' + (e?.message||'erro'), true);
      } finally {
        if (btn) { btn.innerHTML = origLabel; btn.disabled = false; }
      }
    });

    // Remover 1 entrada do historico — agora via DELETE no backend
    document.querySelectorAll('[data-print-hist-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.printHistDel;
        const date = btn.dataset.printHistDate;
        if (!id || !date) return;
        if (!confirm('Remover esta entrada do histórico? (o intervalo ficará disponível pra reimpressão)')) return;
        try {
          await DELETE('/print-history/' + encodeURIComponent(id));
          // Atualiza cache local
          if (S._printHistByDate?.[date]) {
            S._printHistByDate[date] = S._printHistByDate[date].filter(e => e.id !== id);
          }
          toast('✅ Entrada removida do banco');
          render();
        } catch(e) {
          console.error('[print-hist-del] erro:', e);
          toast('❌ Erro: ' + (e?.message||'erro'), true);
        }
      });
    });

    // Limpar TODO historico desta data — DELETE em loop
    document.getElementById('btn-chao-print-hist-clear')?.addEventListener('click', async () => {
      const d1 = S._chaoD1 || '';
      if (!d1) return;
      const entries = (S._printHistByDate?.[d1] || []);
      if (!entries.length) { toast('Nenhuma entrada para apagar'); return; }
      if (!confirm(`Apagar TODO histórico de impressão para ${d1}?\n\nVai remover ${entries.length} entrada(s) do banco. Use so se quiser comecar do zero.`)) return;
      try {
        for (const e of entries) {
          if (e.id) await DELETE('/print-history/' + encodeURIComponent(e.id));
        }
        S._printHistByDate[d1] = [];
        toast(`🗑️ ${entries.length} entrada(s) apagada(s)`);
        render();
      } catch(e) {
        console.error('[print-hist-clear] erro:', e);
        toast('❌ Erro ao apagar: ' + (e?.message||'erro'), true);
      }
    });

    // ── Imprimir CARTÕES de todos pedidos filtrados (Chão Datas Comem.) ──
    // Aplica os mesmos filtros multi-select e selecao manual da aba comandas,
    // mas em vez de gerar comandas, gera CARTÕES (mensagem do cartão) usando
    // o template padrão salvo. 16 cartões por folha A4.
    document.getElementById('btn-print-chao-cartoes')?.addEventListener('click', async () => {
      try {
        const ped = _chaoPedidosFiltered();
        const { resolveZona, getTurnoPedido } = await import('./utils/zonasManaus.js');
        const filT = new Set(S._chaoFilTurnos||[]);
        const filZ = new Set(S._chaoFilZonas||[]);
        const filB = new Set(S._chaoFilBairros||[]);
        const filP = new Set(S._chaoFilPrioridades||[]);
        const _prio = (o) => {
          if (!o.createdAt || !o.scheduledDate) return 'normal';
          const dd = Math.floor((new Date(o.scheduledDate) - new Date(o.createdAt))/86400000);
          if (dd >= 14) return 'alta';
          if (dd >= 7)  return 'media';
          if (dd >= 3)  return 'baixa';
          return 'normal';
        };
        let filtrados = ped.filter(o => {
          if (filT.size && !filT.has(getTurnoPedido(o))) return false;
          if (filZ.size && !filZ.has(resolveZona(o))) return false;
          if (filB.size) {
            const b = (o.deliveryNeighborhood || o.deliveryZone || '').trim();
            if (!filB.has(b)) return false;
          }
          if (filP.size && !filP.has(_prio(o))) return false;
          return true;
        });
        const selSet = new Set(S._chaoSelecionados||[]);
        if (selSet.size > 0) filtrados = filtrados.filter(o => selSet.has(String(o._id)));
        // So pedidos com mensagem de cartao preenchida
        const comMsg = filtrados.filter(o => o.cardMessage && String(o.cardMessage).trim());
        if (!comMsg.length) {
          toast('❌ Nenhum dos pedidos filtrados tem mensagem de cartão preenchida', true);
          return;
        }
        // Cartão extra (nov/2026): cada extra é um cartão a mais na conta.
        const _nCart = comMsg.length + comMsg.reduce((n,o)=>n+((Array.isArray(o.cartoesExtras)?o.cartoesExtras:[]).filter(c=>c&&(String(c.mensagem||'').trim()||String(c.para||'').trim()||String(c.de||'').trim())).length),0);
        if (!confirm(`Imprimir ${_nCart} cartão(ões) em ${Math.ceil(_nCart/16)} folha(s) A4?\n\n(Pedidos sem mensagem de cartão serão ignorados.)`)) return;
        const { imprimirCartoesDePedidos } = await import('./pages/cartoes.js');
        imprimirCartoesDePedidos(comMsg, 'Chão de Datas Comemorativas');
      } catch (e) {
        console.error('[btn-print-chao-cartoes]', e);
        toast('❌ Erro ao gerar cartões: ' + (e?.message||'erro'), true);
      }
    });

    // ── ABA CARTOES (Chao Datas Comem.): preview live + 2 botoes intervalo ──
    // Marcia (09/jun/2026): mesma logica da aba Comandas, mas pra cartoes.
    // Filtro automatico: so pedidos COM cardMessage preenchida.
    // Historico separado (categoria='cartoes' no banco).
    (function _wireCartRangePreview() {
      const inpFrom = document.getElementById('chao-cart-from');
      const inpTo   = document.getElementById('chao-cart-to');
      const prev    = document.getElementById('chao-cart-range-preview');
      if (!inpFrom || !inpTo || !prev) return;
      const numerosCsv = inpFrom.dataset.chaoCartNumeros || '';
      const numeros = numerosCsv ? numerosCsv.split(',').map(n => parseInt(n,10)).filter(Boolean) : [];
      const dataLabel = inpFrom.dataset.chaoCartData || '';
      const fmt5 = n => '#' + String(n).padStart(5,'0');
      const atualizar = () => {
        const f = parseInt(inpFrom.value||'0',10);
        const t = parseInt(inpTo.value||'0',10);
        if (!f || !t || f > t) {
          prev.innerHTML = `🔍 Digite o intervalo acima pra ver quantos cartões pra <strong>${dataLabel}</strong> caem nele.`;
          prev.style.background = '#EFF6FF'; prev.style.borderColor = '#93C5FD'; prev.style.color = '#1E40AF';
          return;
        }
        const dentro = numeros.filter(n => n >= f && n <= t).length;
        if (dentro === 0) {
          prev.innerHTML = `🔍 <strong>0</strong> cartão(ões) para <strong>${dataLabel}</strong> entre <strong>${fmt5(f)}</strong> e <strong>${fmt5(t)}</strong> · <span>⚠️ nada vai ser impresso</span>`;
          prev.style.background = '#FEE2E2'; prev.style.borderColor = '#FCA5A5'; prev.style.color = '#991B1B';
        } else {
          prev.innerHTML = `🔍 Encontrados <strong>${dentro}</strong> cartão(ões) para <strong>${dataLabel}</strong> entre <strong>${fmt5(f)}</strong> e <strong>${fmt5(t)}</strong>`;
          prev.style.background = '#DCFCE7'; prev.style.borderColor = '#86EFAC'; prev.style.color = '#14532D';
        }
      };
      inpFrom.addEventListener('input', atualizar);
      inpTo.addEventListener('input', atualizar);
      atualizar();
    })();

    // Helper compartilhado: filtra cartoes da data + intervalo, ordena por numero
    function _filtrarCartoesIntervalo() {
      const inpFrom = document.getElementById('chao-cart-from');
      const inpTo   = document.getElementById('chao-cart-to');
      const from = parseInt(inpFrom?.value || '0', 10);
      const to   = parseInt(inpTo?.value   || '0', 10);
      if (!from || !to || from > to) { toast('❌ Informe intervalo válido: De ≤ Até', true); return null; }
      const d1 = S._chaoD1 || '';
      if (!d1 || d1 !== (S._chaoD2 || '')) { toast('❌ Selecione UMA data de entrega (mesma em inicial e final)', true); return null; }
      const ped = _chaoPedidosFiltered();
      const _num = (o) => { const m = String(o?.orderNumber||o?.numero||'').match(/\d+/); return m ? parseInt(m[0],10) : 0; };
      const noIntervalo = ped.filter(o => {
        if (!o.cardMessage || !String(o.cardMessage).trim()) return false; // so com mensagem
        const n = _num(o); return n >= from && n <= to;
      }).sort((a,b) => _num(a) - _num(b));
      if (!noIntervalo.length) {
        toast(`❌ Nenhum cartão entre #${String(from).padStart(5,'0')} e #${String(to).padStart(5,'0')} para a data ${d1}`, true);
        return null;
      }
      return { d1, noIntervalo, from, to, minImp: _num(noIntervalo[0]), maxImp: _num(noIntervalo[noIntervalo.length-1]) };
    }

    // Backup PDF de cartoes — nao mexe no historico
    document.getElementById('btn-chao-cart-range-backup')?.addEventListener('click', async () => {
      const r = _filtrarCartoesIntervalo(); if (!r) return;
      const fmt5 = n => '#' + String(n).padStart(5,'0');
      if (!confirm(`💾 BACKUP — Imprimir/Salvar PDF de ${r.noIntervalo.length} cartão(ões) (${fmt5(r.minImp)} → ${fmt5(r.maxImp)}) em ${Math.ceil(r.noIntervalo.length/16)} folha(s) A4?\n\n⚠️ NÃO marca histórico. Use pra backup diário.`)) return;
      const btn = document.getElementById('btn-chao-cart-range-backup');
      const orig = btn?.innerHTML; if (btn) { btn.innerHTML = `⏳ Gerando...`; btn.disabled = true; }
      try {
        const { imprimirCartoesDePedidos } = await import('./pages/cartoes.js');
        imprimirCartoesDePedidos(r.noIntervalo, `Backup PDF · ${r.d1}`);
        toast(`💾 Backup pronto: ${r.noIntervalo.length} cartão(ões) — salve em PDF. Histórico NÃO foi alterado.`);
      } catch(e) {
        console.error('[cart-range-backup] erro:', e);
        toast('❌ Erro ao gerar cartões: ' + (e?.message||'erro'), true);
      } finally { if (btn) { btn.innerHTML = orig; btn.disabled = false; } }
    });

    // Produção: imprime + pergunta se registra no historico (categoria=cartoes)
    document.getElementById('btn-chao-cart-range')?.addEventListener('click', async () => {
      const r = _filtrarCartoesIntervalo(); if (!r) return;
      const fmt5 = n => '#' + String(n).padStart(5,'0');
      if (!confirm(`Imprimir ${r.noIntervalo.length} cartão(ões) — ${fmt5(r.minImp)} → ${fmt5(r.maxImp)} para entrega em ${r.d1}?\n\nVai gerar ${Math.ceil(r.noIntervalo.length/16)} folha(s) A4 com 16 cartões cada.`)) return;
      const btn = document.getElementById('btn-chao-cart-range');
      const orig = btn?.innerHTML; if (btn) { btn.innerHTML = `⏳ Gerando ${r.noIntervalo.length}...`; btn.disabled = true; }
      try {
        const { imprimirCartoesDePedidos } = await import('./pages/cartoes.js');
        imprimirCartoesDePedidos(r.noIntervalo, `Chão · ${r.d1}`);
        setTimeout(async () => {
          const sairam = confirm(`Saíram OK os ${r.noIntervalo.length} cartão(ões)?\n\nRegistrar no histórico que voce imprimiu ${fmt5(r.minImp)} → ${fmt5(r.maxImp)} para ${r.d1}?`);
          if (!sairam) { toast('⏸️ Não registrado — intervalo continua disponível'); return; }
          try {
            const resp = await POST('/print-history', {
              deliveryDate: r.d1, from: r.minImp, to: r.maxImp, count: r.noIntervalo.length,
              user: S.user?.name || S.user?.nome || 'admin',
              userId: S.user?._id || S.user?.id || '',
              tipo: 'producao', categoria: 'cartoes',
            });
            if (!S._printHistByDate) S._printHistByDate = {};
            const cacheKey = 'cartoes:' + r.d1;
            const arr = (S._printHistByDate[cacheKey] || []).slice();
            const ent = resp?.entry || {};
            arr.push({
              id: ent._id || ('h'+Date.now().toString(36)),
              from: r.minImp, to: r.maxImp, count: r.noIntervalo.length,
              user: S.user?.name || S.user?.nome || 'admin',
              ts: Date.now(),
              tsLabel: new Date().toLocaleString('pt-BR', { timeZone:'America/Manaus', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }),
            });
            S._printHistByDate[cacheKey] = arr;
            toast(`✅ Registrado no banco: ${fmt5(r.minImp)} → ${fmt5(r.maxImp)}`);
            render();
          } catch(e) {
            console.error('[cart-range] erro ao registrar backend:', e);
            // Safety net pra cartoes
            try {
              const K = 'fv_print_hist_pending';
              const raw = localStorage.getItem(K);
              const arr = raw ? (JSON.parse(raw) || []) : [];
              arr.push({
                pendingId: 'p' + Date.now().toString(36),
                deliveryDate: r.d1,
                from: r.minImp,
                to: r.maxImp,
                count: r.noIntervalo.length,
                user: S.user?.name || S.user?.nome || 'admin',
                userId: S.user?._id || S.user?.id || '',
                tipo: 'producao',
                categoria: 'cartoes',
                erroMsg: e?.message || 'erro',
                tentadoEm: Date.now(),
              });
              localStorage.setItem(K, JSON.stringify(arr));
              toast(`⚠️ Backend recusou (${e?.message||'erro'}) — registro salvo como PENDENTE. Clique 🔄 no painel pra tentar de novo.`, true);
              render();
            } catch(_) {
              toast('❌ Impresso, mas falhou ao registrar no banco: ' + (e?.message||'erro'), true);
            }
          }
        }, 800);
      } catch(e) {
        console.error('[cart-range] erro:', e);
        toast('❌ Erro ao gerar cartões: ' + (e?.message||'erro'), true);
      } finally { if (btn) { btn.innerHTML = orig; btn.disabled = false; } }
    });

    // Remover 1 entrada do historico de cartoes
    document.querySelectorAll('[data-print-hist-del-cartoes]').forEach(b => {
      b.addEventListener('click', async () => {
        const id = b.dataset.printHistDelCartoes;
        const date = b.dataset.printHistDate;
        if (!id || !date) return;
        if (!confirm('Remover esta entrada do histórico de cartões?')) return;
        try {
          await DELETE('/print-history/' + encodeURIComponent(id));
          const cacheKey = 'cartoes:' + date;
          if (S._printHistByDate?.[cacheKey]) {
            S._printHistByDate[cacheKey] = S._printHistByDate[cacheKey].filter(e => e.id !== id);
          }
          toast('✅ Entrada removida do banco');
          render();
        } catch(e) {
          console.error('[cart-hist-del] erro:', e);
          toast('❌ Erro: ' + (e?.message||'erro'), true);
        }
      });
    });

    // Limpar TODO historico de cartoes desta data
    document.getElementById('btn-chao-cart-hist-clear')?.addEventListener('click', async () => {
      const d1 = S._chaoD1 || '';
      if (!d1) return;
      const cacheKey = 'cartoes:' + d1;
      const entries = (S._printHistByDate?.[cacheKey] || []);
      if (!entries.length) { toast('Nenhuma entrada para apagar'); return; }
      if (!confirm(`Apagar TODO histórico de cartões para ${d1}?\n\nVai remover ${entries.length} entrada(s) do banco.`)) return;
      try {
        for (const e of entries) { if (e.id) await DELETE('/print-history/' + encodeURIComponent(e.id)); }
        S._printHistByDate[cacheKey] = [];
        toast(`🗑️ ${entries.length} entrada(s) apagada(s)`);
        render();
      } catch(e) {
        console.error('[cart-hist-clear] erro:', e);
        toast('❌ Erro ao apagar: ' + (e?.message||'erro'), true);
      }
    });

    // ── RETRY PENDENTES (banner amarelo) — comandas ou cartoes ──
    // Marcia (09/jun/2026): se o backend recusou no primeiro POST,
    // a entry fica em localStorage como pendente. Botoes abaixo
    // re-tentam POST em loop e limpam da lista pendente quando sobe.
    document.querySelectorAll('[data-print-pending-retry-all]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const cat = btn.dataset.printPendingRetryAll;
        const date = btn.dataset.printPendingDate;
        if (!cat || !date) return;
        const K = 'fv_print_hist_pending';
        let arr = [];
        try { arr = JSON.parse(localStorage.getItem(K)||'[]') || []; } catch(_){}
        const meus = arr.filter(p => p.deliveryDate === date && p.categoria === cat);
        if (!meus.length) { toast('Nada pendente'); return; }
        const origLabel = btn.innerHTML;
        btn.innerHTML = `⏳ Tentando ${meus.length}...`; btn.disabled = true;
        let ok = 0, falhou = 0;
        for (const p of meus) {
          try {
            const resp = await POST('/print-history', {
              deliveryDate: p.deliveryDate,
              from: p.from, to: p.to, count: p.count,
              user: p.user, userId: p.userId,
              tipo: p.tipo || 'producao',
              categoria: p.categoria || 'comandas',
            });
            ok++;
            // Remove da lista pendente
            arr = arr.filter(x => x.pendingId !== p.pendingId);
            // Atualiza cache local de historico
            if (!S._printHistByDate) S._printHistByDate = {};
            const cacheKey = (p.categoria||'comandas') + ':' + p.deliveryDate;
            const hist = (S._printHistByDate[cacheKey] || []).slice();
            const ent = resp?.entry || {};
            hist.push({
              id: ent._id || ('h'+Date.now().toString(36)),
              from: p.from, to: p.to, count: p.count, user: p.user,
              ts: Date.now(),
              tsLabel: new Date().toLocaleString('pt-BR', { timeZone:'America/Manaus', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }),
            });
            S._printHistByDate[cacheKey] = hist;
          } catch(e) {
            console.error('[print-pending-retry] erro:', e);
            // Atualiza erroMsg do pendente
            const idx = arr.findIndex(x => x.pendingId === p.pendingId);
            if (idx >= 0) { arr[idx].erroMsg = e?.message || 'erro'; arr[idx].tentadoEm = Date.now(); }
            falhou++;
          }
        }
        try { localStorage.setItem(K, JSON.stringify(arr)); } catch(_){}
        if (ok && !falhou)        toast(`✅ ${ok} registro(s) salvo(s) no banco`);
        else if (ok && falhou)    toast(`⚠️ ${ok} salvo(s), ${falhou} ainda falhando`, true);
        else if (falhou)          toast(`❌ Todas falharam (${falhou}) — backend pode estar fora`, true);
        render();
      });
    });

    document.querySelectorAll('[data-print-pending-clear]').forEach(btn => {
      btn.addEventListener('click', () => {
        const cat = btn.dataset.printPendingClear;
        const date = btn.dataset.printPendingDate;
        if (!cat || !date) return;
        if (!confirm(`Descartar pendentes de ${cat} para ${date}?\n\nVoce vai perder esses registros sem subir pro banco.`)) return;
        try {
          const K = 'fv_print_hist_pending';
          let arr = JSON.parse(localStorage.getItem(K)||'[]') || [];
          const antes = arr.length;
          arr = arr.filter(p => !(p.deliveryDate === date && p.categoria === cat));
          localStorage.setItem(K, JSON.stringify(arr));
          toast(`🗑️ ${antes - arr.length} pendente(s) descartado(s)`);
          render();
        } catch(e) { toast('❌ Erro: ' + (e?.message||'erro'), true); }
      });
    });

    // Link rapido: vai DIRETO pra modulo Cartoes (S.page='cartoes') na
    // aba 'configs' (editor de template), pre-selecionando o formato
    // chaoDatas. CORRIGIDO 09/jun/2026: antes mandava pra S.page='config'
    // que nao tem editor de cartoes — caia em uma pagina vazia.
    document.querySelectorAll('[data-go-config-cartao]').forEach(a => {
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        S.page = 'cartoes';            // modulo Cartoes (pagina propria)
        S._cartTab = 'configs';        // aba interna de configuracao
        S._cartFormato = 'chaoDatas';
        S._cartCfgFormato = 'chaoDatas'; // o seletor do editor de config
        render();
        setTimeout(() => toast('🌹 Editando template do Chão de Datas — afeta SO esta impressão, não os outros cartões.'), 200);
      });
    });

    // Vendas por Unidade
    document.getElementById('rep-prod-filter')?.addEventListener('input', e => {
      clearTimeout(window._repProdTimer);
      window._repProdTimer = setTimeout(() => { S._relProdFilter = e.target.value; render(); }, 350);
    });
    document.getElementById('rep-val-min')?.addEventListener('change', e => { S._relValMin = e.target.value; render(); });
    document.getElementById('rep-val-max')?.addEventListener('change', e => { S._relValMax = e.target.value; render(); });
    document.getElementById('rep-pag-filter')?.addEventListener('change', e => { S._relPagFilter = e.target.value; render(); });
    // (filtros de data da aba Vendas por Unidade removidos — usar o filtro
    //  global de periodo do relatorio)
    document.getElementById('btn-rep-vu-clear')?.addEventListener('click', () => {
      S._relProdFilter = ''; S._relValMin = ''; S._relValMax = '';
      S._relPagFilter = '';
      render();
    });
    // Caixa Completo (relatorio administrativo de fechamentos)
    document.getElementById('rep-caixa-unit')?.addEventListener('change', e => { S._relCaixaUnit = e.target.value; render(); });
    document.getElementById('rep-caixa-op')  ?.addEventListener('change', e => { S._relCaixaOp   = e.target.value; render(); });
    document.getElementById('btn-caixa-reload')?.addEventListener('click', () => {
      S._relCaixaRegs = undefined; // forca re-fetch
      render();
    });
    // Aba "Acessos Fora do Horario" — filtros + recarregar
    document.getElementById('oh-colab')?.addEventListener('input', e => {
      clearTimeout(window._ohT); window._ohT = setTimeout(()=>{ S._offHoursColab = e.target.value; render(); }, 300);
    });
    document.getElementById('oh-device')?.addEventListener('change', e => { S._offHoursDevice = e.target.value; render(); });
    document.getElementById('oh-date1') ?.addEventListener('change', e => { S._offHoursDate1 = e.target.value; render(); });
    document.getElementById('oh-date2') ?.addEventListener('change', e => { S._offHoursDate2 = e.target.value; render(); });
    document.getElementById('oh-reload')?.addEventListener('click', () => { S._offHoursLogs = undefined; render(); });
    document.getElementById('oh-clear') ?.addEventListener('click', () => {
      S._offHoursColab = ''; S._offHoursDevice = ''; S._offHoursDate1 = ''; S._offHoursDate2 = ''; render();
    });
    // Botao "Gerar Recibo" — abre janela print-friendly com fechamento detalhado
    document.querySelectorAll('[data-caixa-recibo]').forEach(b => {
      b.onclick = () => {
        import('./pages/relatorios.js').then(m => {
          if (typeof m.gerarReciboCaixa === 'function') {
            m.gerarReciboCaixa({
              id: b.dataset.caixaRecibo,
              date: b.dataset.caixaDate,
              unit: b.dataset.caixaUnit,
            });
          }
        }).catch(()=>{});
      };
    });
    {const _el=document.getElementById('btn-export-pdf');if(_el)_el.onclick=()=>window.print();}
    document.querySelectorAll('[data-meta-per]').forEach(b=>{b.onclick=()=>{S._relMetaPer=b.dataset.metaPer;render();};});

    // ── Aba Alta Demanda: presets + filtros + exportar ──
    document.querySelectorAll('[data-rel-alta-preset]').forEach(b=>{
      b.onclick=()=>{ S._relAltaPreset=b.dataset.relAltaPreset; S._relAltaDate=''; render(); };
    });
    document.getElementById('rel-alta-date')?.addEventListener('change',e=>{ S._relAltaDate=e.target.value; render(); });
    document.getElementById('rel-alta-range')?.addEventListener('change',e=>{ S._relAltaRange=e.target.value; render(); });
    // Filtros com debounce (texto)
    const _altaDebounce = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      let t = null;
      el.addEventListener('input', e => {
        clearTimeout(t);
        t = setTimeout(()=>{ S[key]=e.target.value; render(); setTimeout(()=>{ const x=document.getElementById(id); if(x){x.focus();x.setSelectionRange(x.value.length,x.value.length);} },10); }, 300);
      });
    };
    _altaDebounce('rel-alta-prod','_relAltaProd');
    _altaDebounce('rel-alta-bairro','_relAltaBairro');
    document.getElementById('rel-alta-hora1')?.addEventListener('change',e=>{ S._relAltaHora1=e.target.value; render(); });
    document.getElementById('rel-alta-hora2')?.addEventListener('change',e=>{ S._relAltaHora2=e.target.value; render(); });
    document.getElementById('rel-alta-turno') ?.addEventListener('change',e=>{ S._relAltaTurno=e.target.value;  render(); });
    document.getElementById('rel-alta-prio')  ?.addEventListener('change',e=>{ S._relAltaPrio=e.target.value;   render(); });
    document.getElementById('rel-alta-status')?.addEventListener('change',e=>{ S._relAltaStatus=e.target.value; render(); });
    document.querySelectorAll('[data-rel-alta-secao]').forEach(b=>{
      b.onclick = () => { S._relAltaSecao = b.dataset.relAltaSecao; render(); };
    });
    document.getElementById('btn-rel-alta-clear')?.addEventListener('click',()=>{
      S._relAltaProd=''; S._relAltaBairro=''; S._relAltaHora1=''; S._relAltaHora2='';
      S._relAltaDate=''; S._relAltaTurno=''; S._relAltaPrio=''; S._relAltaStatus=''; render();
    });
    document.getElementById('btn-rel-alta-export')?.addEventListener('click',()=>{ try{ exportAltaDemandaCSV(); }catch(e){ console.error(e); } });
    const _si = document.getElementById('order-search-input');
    if(_si){
      let _searchTimer=null;
      _si.addEventListener('input', e=>{S._orderSearch=e.target.value;import('./utils/helpers.js').then(m=>m.triggerServerOrderSearch?.(e.target.value));clearTimeout(_searchTimer);_searchTimer=setTimeout(()=>{ requestAnimationFrame(()=>{ render(); requestAnimationFrame(()=>{ const el=document.getElementById('order-search-input'); if(el){el.focus();el.setSelectionRange(el.value.length,el.value.length);} }); }); }, 550);});
      _si.addEventListener('keydown', e=>{ if(e.key==='Escape'){S._orderSearch='';render();} if(e.key==='Enter'){clearTimeout(_searchTimer);render();} });
    }
    {const _el=document.getElementById('order-search-clear');if(_el)_el.onclick=()=>{S._orderSearch='';render();};}
  }

  // ── Caixa ─────────────────────────────────────────────────────
  if(S.page==='caixa'){
    try{ bindCaixaEvents(); }catch(e){ console.error('bindCaixaEvents', e); }
  }

  // ── RH ────────────────────────────────────────────────────────
  if(S.page==='rh'){
    try{ bindRHEvents(); }catch(e){ console.error('bindRHEvents', e); }
  }

  // ── Avisos & Comunicados ──────────────────────────────────────
  if(S.page==='mensagens'){
    try{ bindMensagens(); }catch(e){ console.error('bindMensagens', e); }
  }
  if(S.page==='avisos'){
    try{ bindAvisos(); }catch(e){ console.error('bindAvisos', e); }
  }


  // ── Pedidos ───────────────────────────────────────────────────
  if(S.page==='pedidos'){
    document.querySelectorAll('[data-pay-pending]').forEach(b=>{
      b.addEventListener('click', ()=>{
        const orderId = b.dataset.payPending;
        const amount  = parseFloat(b.dataset.payAmount)||0;
        showPayPendingModal(orderId, amount);
      });
    });
    // Dropdown inline para alterar Status de Pagamento direto na lista
    document.querySelectorAll('select[data-pay-status]').forEach(sel => {
      sel.addEventListener('change', async (e) => {
        e.stopPropagation();
        const orderId = sel.dataset.payStatus;
        const novo = sel.value;
        const antigo = sel.dataset.current;
        if (novo === antigo) return;
        const order = S.orders.find(o => o._id === orderId);
        const num = order?.orderNumber || order?.numero || orderId.slice(-5);
        if (!confirm(`Alterar pagamento do pedido ${num} de "${antigo}" para "${novo}"?`)) {
          sel.value = antigo;
          return;
        }
        // Aprovacao manual de pagamento: exige senha (operacao sensivel)
        let _forma = null;
        if (['Aprovado','Pago','Pago na Entrega','Recebido'].includes(novo)) {
          const _ap = await window.aprovarComSenha(order);
          if (!_ap) { sel.value = antigo; return; }
          if (typeof _ap === 'object') _forma = _ap; // atendente: já veio com a forma e o comprovante
        }
        // Aprovação manual: por onde o pagamento entrou? (Marcia 10/dez)
        { const fr = await import('./services/formaRecebimento.js');
          if (!_forma && fr.ehAprovacaoManual(antigo, novo)) {
            _forma = await fr.perguntarFormaRecebimento(order);
            if (!_forma) { sel.value = antigo; return; }
          } }
        // Aprovado → Cancelado: estornado ou crédito na loja? (Marcia 09/dez)
        let _dest = null;
        { const cc = await import('./services/creditoCliente.js');
          if (cc.precisaPerguntarDestino(antigo, novo)) {
            _dest = await cc.perguntarDestinoPagamentoCancelado(order);
            if (!_dest) { sel.value = antigo; return; }
          } }
        try {
          const updated = await PUT('/orders/' + orderId, { paymentStatus: novo, ...(_forma || {}), ...(_dest ? { pagamentoCanceladoDestino: _dest.destino, pagamentoCanceladoValorCredito: _dest.valor || 0, pagamentoCanceladoPor: S.user?.name || '', pagamentoCanceladoEm: new Date().toISOString() } : {}) });
          // Atualiza estado local com o objeto retornado pelo backend
          if (updated && updated._id) {
            S.orders = S.orders.map(o => o._id === orderId ? { ...o, ...updated } : o);
          } else {
            S.orders = S.orders.map(o => o._id === orderId ? { ...o, paymentStatus: novo } : o);
          }
          sel.dataset.current = novo;
          toast(`✅ Pagamento atualizado: ${novo}`);
          // Re-render para refletir cor + sumir notificacao se aprovado
          render();
        } catch (err) {
          toast('❌ ' + (err.message || 'Erro ao atualizar'), true);
          sel.value = antigo;
        }
      });
      // Evita que clicar abrir o modal de visualizacao
      sel.addEventListener('click', e => e.stopPropagation());
    });

    // ── BOTAO "Verificar MP" ─────────────────────────────────────
    // Forca consulta ao Mercado Pago para um pedido Link/Pix/Cartao
    // que ainda esta pendente. Util quando o webhook falhou.
    document.querySelectorAll('[data-verify-mp]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const orderId = btn.dataset.verifyMp;
        const order = S.orders.find(o => o._id === orderId);
        const num = order?.orderNumber || orderId.slice(-5);
        const oldHtml = btn.innerHTML;
        btn.innerHTML = '⏳ Verificando…';
        btn.disabled = true;
        try {
          const r = await GET('/public/mp/payment-status?orderId=' + encodeURIComponent(orderId));
          if (r?.approved) {
            // Marcia (25/mai/2026): NAO muda status — so aprova o pagamento
            S.orders = S.orders.map(x => x._id === orderId
              ? { ...x, paymentStatus: 'Aprovado', mpPaymentId: r.mpPaymentId || x.mpPaymentId, paymentApprovedAt: x.paymentApprovedAt || new Date() }
              : x);
            toast(`🎉 Pedido ${num} aprovado pelo Mercado Pago!`);
            render();
          } else if (r?.paymentStatus === 'Aprovado') {
            toast(`✅ Pedido ${num} já consta como aprovado`);
            render();
          } else {
            const detail = r?.mpStatus ? ` (MP: ${r.mpStatus})` : '';
            toast(`⏳ Ainda não consta pagamento aprovado no MP${detail}. Verifique se cliente concluiu.`, true);
            btn.innerHTML = oldHtml;
            btn.disabled = false;
          }
        } catch (err) {
          toast(`❌ Erro ao consultar MP: ${err.message || ''}`, true);
          btn.innerHTML = oldHtml;
          btn.disabled = false;
        }
      });
    });

    // Marcia (09/jun/2026): Status do PEDIDO editavel inline no modulo
    // Pedidos (mesma UX do Dashboard). Optimistic update + revert.
    // Log de atividade (status_change/montagem/expedicao) e receita ao
    // virar Entregue sao feitos via import dinamico de helpers/pedidos.
    document.querySelectorAll('select[data-order-status]').forEach(sel => {
      sel.addEventListener('click', e => e.stopPropagation());
      sel.addEventListener('change', async (e) => {
        e.stopPropagation();
        const orderId = sel.dataset.orderStatus;
        const novo = sel.value;
        const antigo = sel.dataset.currentStatus;
        if (novo === antigo) return;
        const order = S.orders.find(o => o._id === orderId);
        if (!order) return;
        const num = order.orderNumber || order.numero || orderId.slice(-5);
        let _motivoCancel = '';
        if (novo === 'Cancelado' && antigo !== 'Cancelado') {
          const rC = await window.pedirSenhaOperacao({ titulo:`🚫 Cancelar pedido #${num}`, subtitulo:'Informe o motivo e a senha para confirmar', pedirMotivo:true, corHeader:'#DC2626' });
          if (!rC) { sel.value = antigo; return; }
          _motivoCancel = rC.motivo;
        }
        const escolha = await (await import('./services/escolhaPronto.js')).escolherNoPronto(order, novo);
        if (!escolha) { sel.value = antigo; return; }
        // 1) UI imediata
        S.orders = S.orders.map(x => x._id === orderId ? { ...x, status: novo, ...(_motivoCancel ? { motivoCancelamento:_motivoCancel, canceladoEm:new Date().toISOString() } : {}) } : x);
        const updated = S.orders.find(x => x._id === orderId);
        // Log + side-effects (best-effort, via imports dinamicos)
        import('./utils/helpers.js').then(m => {
          try { m.logActivity?.('status_change', updated || order, { de: antigo, para: novo }); } catch(_){}
          if (novo === 'Pronto')          { try { m.logActivity?.('montagem',  updated || order); } catch(_){} }
          if (novo === 'Saiu p/ entrega') { try { m.logActivity?.('expedicao', updated || order); } catch(_){} }
        }).catch(()=>{});
        if (novo === 'Entregue') {
          import('./pages/impressao.js').then(m => {
            try { m.sendDeliveryNotification?.(updated || order); } catch(_){}
          }).catch(()=>{});
          import('./pages/financeiro.js').then(m => {
            try { m.registrarReceitaVenda?.(updated || order); } catch(_){}
          }).catch(()=>{});
        }
        sel.dataset.currentStatus = novo;
        invalidateCache('orders');
        toast('✅ Status: ' + novo);
        render();
        // 2) Persiste em background — reverte se falhar
        try {
          if (novo === 'Cancelado' && _motivoCancel) {
            await PUT('/orders/' + orderId, { status:'Cancelado', motivoCancelamento:_motivoCancel, canceladoEm:new Date().toISOString(), canceladoPor:(S.user?.name||S.user?.nome||'') });
          } else {
            await PATCH('/orders/' + orderId + '/status', { status: novo });
            escolha.gravar();
          }
        } catch (err) {
          console.error('[ped-status] PATCH falhou, revertendo:', err);
          S.orders = S.orders.map(x => x._id === orderId ? { ...x, status: antigo } : x);
          render();
          toast('❌ Servidor recusou — revertido para ' + antigo, true);
        }
      });
    });

    document.querySelectorAll('[data-ped-status]').forEach(b=>{b.onclick=()=>{S._fStatus=b.dataset.pedStatus; render();};});
    document.querySelectorAll('[data-ped-turno]').forEach(b=>{b.onclick=()=>{S._fTurno=b.dataset.pedTurno; render();};});
    document.querySelectorAll('[data-ped-agrupar]').forEach(b=>{b.onclick=()=>{S._pedAgrupar=b.dataset.pedAgrupar; render();};});
    // Abas Vendas Hoje | Operacao
    // (sistema de abas removido — Pedidos agora eh lista unica)
    const todayStr=new Date().toLocaleDateString('en-CA',{timeZone:'America/Manaus'});
    const tmrw=new Date(); tmrw.setDate(tmrw.getDate()+1);
    const tmrwStr=tmrw.toLocaleDateString('en-CA',{timeZone:'America/Manaus'});
    {const _el=document.getElementById('btn-ped-hoje');if(_el)_el.onclick=()=>{S._fDate1=todayStr; S._fDate2=todayStr; render();};}
    {const _el=document.getElementById('btn-ped-ontem');if(_el)_el.onclick=()=>{
      // Calcula ontem de forma TZ-safe (a partir do todayStr Manaus)
      const [y,m,d]=todayStr.split('-').map(Number);
      const dt=new Date(Date.UTC(y,m-1,d));dt.setUTCDate(dt.getUTCDate()-1);
      const y2=dt.getUTCFullYear(),m2=String(dt.getUTCMonth()+1).padStart(2,'0'),d2=String(dt.getUTCDate()).padStart(2,'0');
      const yStr=`${y2}-${m2}-${d2}`;
      S._fDate1=yStr; S._fDate2=yStr; render();
    };}
    {const _el=document.getElementById('btn-ped-amanha');if(_el)_el.onclick=()=>{S._fDate1=tmrwStr; S._fDate2=tmrwStr; render();};}
    document.getElementById('ped-date1')?.addEventListener('change',e=>{S._fDate1=e.target.value;render();});
    document.getElementById('ped-date2')?.addEventListener('change',e=>{S._fDate2=e.target.value;render();});
    const bairroInput = document.getElementById('ped-filter-bairro');
    if(bairroInput){
      bairroInput.addEventListener('change',e=>{S._fBairro=e.target.value;render();});
      bairroInput.addEventListener('keydown',e=>{ if(e.key==='Enter'){S._fBairro=e.target.value;render();} });
    }
    document.getElementById('ped-filter-unidade')?.addEventListener('change',e=>{S._fUnidade=e.target.value;render();});
    document.getElementById('ped-filter-canal')?.addEventListener('change',e=>{S._fCanal=e.target.value;render();});
    // Filtro por OBSERVACAO do pedido (vale junto com a busca)
    const obsInput = document.getElementById('ped-filter-obs');
    if(obsInput){
      obsInput.addEventListener('change',e=>{S._fObs=e.target.value;S._pedPage=1;render();});
      obsInput.addEventListener('keydown',e=>{ if(e.key==='Enter'){S._fObs=e.target.value;S._pedPage=1;render();} });
    }
    // Filtro por LOCALIZADOR (iFood/Giuliana): filtra o que já está na tela e
    // busca sozinho no histórico do servidor (Marcia 15/dez).
    const locInput = document.getElementById('ped-filter-localizador');
    if(locInput){
      const aplicar = async () => {
        const v = locInput.value.trim().toUpperCase();
        if (v === (S._fLocalizador||'')) return;
        S._fLocalizador = v; S._pedPage = 1; render();
        if (v.replace(/[^A-Z0-9]/g,'').length < 3) return;
        try {
          const { fetchOrdersAdvanced } = await import('./utils/helpers.js');
          await fetchOrdersAdvanced({ localizador: v });
          if (S._fLocalizador === v && S.page === 'pedidos') render();
        } catch(e) { toast('❌ Não consegui buscar o localizador no servidor. Tente de novo.', true); }
      };
      locInput.addEventListener('change', aplicar);
      locInput.addEventListener('keydown', e=>{ if(e.key==='Enter') aplicar(); });
    }
    // ⚡ FORCAR BUSCA NO SERVIDOR — traz pedido antigo que nao esta no cache
    {const _fs=document.getElementById('btn-ped-force-search');if(_fs)_fs.onclick=async()=>{
      const st=document.getElementById('ped-force-search-status');
      const setSt=(txt,cor)=>{ if(st){ st.textContent=txt; st.style.color=cor||'var(--muted)'; } };
      _fs.disabled=true; const txtOrig=_fs.textContent; _fs.textContent='⏳ Buscando...';
      setSt('procurando no histórico completo…');
      try{
        const { fetchOrdersAdvanced } = await import('./utils/helpers.js');
        const r = await fetchOrdersAdvanced({
          q:      S._orderSearch || '',
          notes:  S._fObs || '',
          localizador: S._fLocalizador || '',
          source: S._fCanal || '',
          from:   S._fDate1 || '',
          to:     S._fDate2 || '',
        });
        if (r.vazio) {
          setSt('preencha a busca, a observação, o canal ou o período antes.', 'var(--red)');
        } else {
          // O render() abaixo recria a barra de filtros (some o texto de
          // status), entao o resultado vai por toast pra ela conseguir ler.
          toast(r.total
            ? `🔎 ${r.total} pedido(s) no servidor · ${r.added} novo(s) carregado(s)`
            : '🔎 Nenhum pedido encontrado no servidor com esses filtros.');
          render();
        }
      }catch(e){
        setSt('❌ falha ao buscar: '+(e?.message||'servidor indisponível'), 'var(--red)');
      }finally{
        const b=document.getElementById('btn-ped-force-search');
        if(b){ b.disabled=false; b.textContent=txtOrig; }
      }
    };}
    document.getElementById('ped-filter-pagamento')?.addEventListener('change',e=>{S._fPagamento=e.target.value;S._pedPage=1;render();});
    document.getElementById('ped-filter-pagstatus')?.addEventListener('change',e=>{S._fPagStatus=e.target.value;S._pedPage=1;render();});
    document.getElementById('ped-filter-vendedor')?.addEventListener('change',e=>{S._fVendedor=e.target.value;S._pedPage=1;render();});
    document.getElementById('ped-filter-criadopor')?.addEventListener('change',e=>{S._fCriadoPor=e.target.value;S._pedPage=1;render();});
    document.getElementById('ped-filter-prioridade')?.addEventListener('change',e=>{S._fPrioridade=e.target.value;S._pedPage=1;render();});
    document.getElementById('ped-filter-tipo')?.addEventListener('change',e=>{S._fTipo=e.target.value;S._pedPage=1;render();});
    // Movimentacao de vendas: filtro de dia proprio (so admin/gerente)
    document.getElementById('mov-dia-filter')?.addEventListener('change',e=>{S._movDia=e.target.value;render();});
    document.getElementById('mov-dia-hoje')?.addEventListener('click',()=>{S._movDia=null;render();});
    // Paginacao Pedidos
    {const _el = document.getElementById('ped-per-page'); if(_el) _el.onchange = e => { S._pedPerPage = Number(e.target.value)||30; S._pedPage=1; render(); };}
    document.querySelectorAll('[data-ped-page]').forEach(b => { b.onclick = () => { S._pedPage = Number(b.dataset.pedPage)||1; render(); window.scrollTo({top:200,behavior:'smooth'}); };});
    const clearFilters=()=>{S._fStatus='Todos';S._fBairro='';S._fTurno='';S._fUnidade='';S._fCanal='';S._fObs='';S._fLocalizador='';S._fPagamento='';S._fPagStatus='';S._fVendedor='';S._fCriadoPor='';S._fPrioridade='';S._fTipo='';S._fDate1='';S._fDate2='';S._orderSearch=''; render();};
    {const _el=document.getElementById('btn-clear-ped-filters');if(_el)_el.onclick=clearFilters;}
    {const _el=document.getElementById('btn-clear-ped-filters2');if(_el)_el.onclick=clearFilters;}
    {const _el=document.getElementById('btn-rel-orders');if(_el)_el.onclick=async()=>{S.loading=true;render();S.orders=await GET('/orders').catch(()=>S.orders);S.loading=false;render();};}
    // ── Import/Export pedidos (admin only) ──
    {const _bi=document.getElementById('btn-import-ped');if(_bi)_bi.onclick=()=>document.getElementById('file-import-ped')?.click();}
    {const _fi=document.getElementById('file-import-ped');if(_fi)_fi.onchange=async e=>{
      const file=e.target.files?.[0]; if(!file) return;
      try{
        const text=await file.text();
        const rows=file.name.toLowerCase().endsWith('.json')?JSON.parse(text):(function(t){const l=t.replace(/^\uFEFF/,'').split(/\r?\n/).filter(x=>x.trim());if(!l.length)return[];const h=l[0].split(';');return l.slice(1).map(ln=>{const v=ln.split(';');const o={};h.forEach((hh,i)=>o[hh.trim()]=(v[i]||'').trim());return o;});})(text);
        if(!Array.isArray(rows)||!rows.length) return toast('❌ Arquivo vazio ou invalido');
        let ok=0, fail=0;
        for(let i=0;i<rows.length;i++){
          toast(`📥 Importando ${i+1} de ${rows.length}...`);
          const r=rows[i];
          const payload={
            orderNumber: r.orderNumber||'',
            clientName: r.clientName||'',
            clientPhone: r.clientPhone||'',
            total: parseFloat(r.total||0)||0,
            status: r.status||'Aguardando',
            scheduledDate: r.scheduledDate||'',
            scheduledTime: r.scheduledTime||'',
            recipient: r.recipient||'',
            deliveryNeighborhood: r.deliveryNeighborhood||'',
            payment: r.payment||'',
          };
          try{
            const o=await POST('/orders', payload);
            if(o?._id && !S.orders.some(x=>String(x._id)===String(o._id))) S.orders.unshift(o);
            ok++;
          }catch(er){ fail++; }
        }
        render();
        toast(`✅ Importados: ${ok} · Falhas: ${fail}`);
      }catch(er){ toast('❌ Erro ao importar: '+(er.message||'')); }
      e.target.value='';
    };}
    {const _be=document.getElementById('btn-export-ped');if(_be)_be.onclick=()=>{
      const cols=['orderNumber','clientName','clientPhone','total','status','scheduledDate','scheduledTime','recipient','deliveryNeighborhood','payment'];
      const src=Array.isArray(S._filteredOrders)&&S._filteredOrders.length?S._filteredOrders:S.orders;
      const rows=src.map(o=>({
        orderNumber:o.orderNumber||'',
        clientName:o.clientName||o.client?.name||'',
        clientPhone:o.clientPhone||o.client?.phone||'',
        total:o.total||0,
        status:o.status||'',
        scheduledDate:o.scheduledDate||'',
        scheduledTime:o.scheduledTime||'',
        recipient:o.recipient||'',
        deliveryNeighborhood:o.deliveryNeighborhood||o.deliveryZone||'',
        payment:o.payment||'',
      }));
      const header=cols.join(';');
      const body=rows.map(r=>cols.map(c=>{const s=String(r[c]??'').replace(/"/g,'""');return /[;"\n]/.test(s)?`"${s}"`:s;}).join(';')).join('\n');
      const csv='\uFEFF'+header+'\n'+body;
      const blob=new Blob([csv],{type:'text/csv'});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url; a.download='pedidos-'+new Date().toISOString().split('T')[0]+'.csv'; a.click();
      URL.revokeObjectURL(url);
      toast('✅ Exportados '+rows.length+' pedidos');
    };}
    document.querySelectorAll('[data-view-order]').forEach(b=>{b.onclick=()=>showOrderViewModal(b.dataset.viewOrder);});
    document.querySelectorAll('[data-edit-order]').forEach(b=>{b.onclick=()=>{
      if (typeof window._tryEditOrder === 'function') window._tryEditOrder(b.dataset.editOrder);
      else showEditOrderModal(b.dataset.editOrder);
    };});
    document.querySelectorAll('[data-print-comanda]').forEach(b=>{b.onclick=()=>printComanda(b.dataset.printComanda);});
    document.querySelectorAll('[data-nfe]').forEach(b=>{b.onclick=()=>showFiscalModal(b.dataset.nfe,'NF-e');});
    document.querySelectorAll('[data-nfce]').forEach(b=>{b.onclick=()=>showFiscalModal(b.dataset.nfce,'NFC-e');});
    document.querySelectorAll('[data-adv]').forEach(b=>{b.onclick=()=>advanceOrder(b.dataset.adv);});
    const _si = document.getElementById('order-search-input');
    if(_si){
      let _searchTimer=null;
      _si.addEventListener('input', e=>{S._orderSearch=e.target.value;import('./utils/helpers.js').then(m=>m.triggerServerOrderSearch?.(e.target.value));clearTimeout(_searchTimer);_searchTimer=setTimeout(()=>{ requestAnimationFrame(()=>{ render(); requestAnimationFrame(()=>{ const el=document.getElementById('order-search-input'); if(el){el.focus();el.setSelectionRange(el.value.length,el.value.length);} }); }); }, 550);});
      _si.addEventListener('keydown', e=>{ if(e.key==='Escape'){S._orderSearch='';render();} if(e.key==='Enter'){clearTimeout(_searchTimer);render();} });
    }
    {const _el=document.getElementById('order-search-clear');if(_el)_el.onclick=()=>{S._orderSearch='';render();};}
  }


  // ── Etiquetas ────────────────────────────────────────────────
  if(S.page==='etiquetas'){
    try{ bindEtiquetasEvents(); }catch(e){ console.error('bindEtiquetasEvents', e); }
  }

  // ── Cartões ──────────────────────────────────────────────────
  if(S.page==='cartoes'){
    try{ bindCartoesEvents(); }catch(e){ console.error('bindCartoesEvents', e); }
  }

  // ── Recibos ──────────────────────────────────────────────────
  if(S.page==='recibos'){
    try{ bindRecibos(); }catch(e){ console.error('bindRecibos', e); }
  }

  // ── Polaroids ────────────────────────────────────────────────
  if(S.page==='escala'){
    try{ bindEscala(); }catch(e){ console.error('bindEscala', e); }
  }
  if(S.page==='canecas'){
    try{ bindCanecas(); }catch(e){ console.error('bindCanecas', e); }
  }
  if(S.page==='polaroids'){
    try{ bindPolaroidsEvents(); }catch(e){ console.error('bindPolaroidsEvents', e); }
  }

  // ── Saúde do Sistema ─────────────────────────────────────────
  if(S.page==='saude'){
    try{ bindSaudeEvents(); }catch(e){ console.error('bindSaudeEvents', e); }
  }

  // ── Clientes ──────────────────────────────────────────────────
  // Out/2026: Cupons e Fidelidade são abas de Clientes (só Administrador).
  if(S.page==='clientes' || S.page==='cupons' || S.page==='fidelidade'){
    const _t = _cliTabAtiva();
    try{
      if (_t === 'cupons') bindCuponsEvents();
      else if (_t === 'fidelidade') bindFidelidadeEvents();
      else bindClientesEvents();
    }catch(e){ console.error('bind clientes/'+_t, e); }
  }

  // ── Produtos ──────────────────────────────────────────────────
  if(S.page==='produtos'){
    // Lazy-load das imagens dos produtos visiveis (placeholder -> img real)
    // Backend nao manda mais base64 na listagem (pesado demais), entao
    // buscamos thumbnails dos produtos na tela em lotes de 60.
    setTimeout(() => {
      try{
        const phs = Array.from(document.querySelectorAll('.prod-img-placeholder[data-pid]')).slice(0, 60);
        const ids = phs.map(el => el.dataset.pid).filter(Boolean);
        if (!ids.length) return;
        // Filtra IDs ja com imagem em S.products
        const need = ids.filter(id => {
          const p = S.products.find(x => String(x._id||x.id) === String(id));
          return p && !(p.imagem || p.images?.[0] || p.image);
        });
        if (!need.length) return;
        fetch(API+'/products/images?ids='+encodeURIComponent(need.join(',')), {
          headers:{ 'Authorization':'Bearer '+(S.token||localStorage.getItem('fv2_token')||'') }
        }).then(r => r.ok ? r.json() : {}).then(map => {
          let touched = 0;
          for (const id of Object.keys(map||{})){
            const p = S.products.find(x => String(x._id||x.id) === String(id));
            if (p && map[id]) { p.imagem = map[id]; touched++; }
          }
          if (touched) render();
        }).catch(()=>{});
      }catch(_){}
    }, 50);
    {const _el=document.getElementById('btn-new-prod');if(_el)_el.onclick=()=>showNewProductModal();}
    {const _el=document.getElementById('btn-new-prod2');if(_el)_el.onclick=()=>showNewProductModal();}
    {const _el=document.getElementById('btn-rel-prods');if(_el)_el.onclick=async()=>{S.loading=true;render();const pr=await GET('/products').catch(()=>null);if(pr?.length){S.products=pr;saveCachedData();}S.loading=false;render();toast('✅ '+S.products.length+' produtos carregados');};}
    // ── Advanced search / filters ──
    {const _el=document.getElementById('prod-search');if(_el){
      // Debounce input (300ms) to avoid re-rendering 560 products on every keystroke
      let _prodSearchTimer = null;
      _el.addEventListener('input', e=>{
        S._prodSearch = e.target.value;
        S._prodPage = 1; // reset pagination when search changes
        clearTimeout(_prodSearchTimer);
        _prodSearchTimer = setTimeout(()=>render(), 300);
      });
      _el.addEventListener('keydown', e=>{
        if(e.key==='Escape'){ clearTimeout(_prodSearchTimer); S._prodSearch=''; S._prodLimit=50; render(); }
        if(e.key==='Enter'){ clearTimeout(_prodSearchTimer); render(); }
      });
      // Keep focus & caret at end after re-render while user is typing
      if(S._prodSearch){ _el.focus(); const v=_el.value; try{ _el.setSelectionRange(v.length,v.length); }catch(_e){} }
    }}
    {const _el=document.getElementById('prod-filter-cat');if(_el)_el.addEventListener('change', e=>{ S._prodCat = e.target.value; S._prodPage = 1; render(); });}
    {const _el=document.getElementById('prod-filter-status');if(_el)_el.addEventListener('change', e=>{ S._prodStatus = e.target.value; S._prodPage = 1; render(); });}
    {const _el=document.getElementById('btn-clear-filters');if(_el)_el.onclick=()=>{ S._prodSearch=''; S._prodCat=''; S._prodStatus=''; S._prodPage=1; render(); };}
    // ── Pagination: per-page selector + page numbers ──
    {const _el=document.getElementById('prod-per-page');if(_el)_el.onchange = e => {
      S._prodPerPage = Number(e.target.value) || 30;
      S._prodPage = 1;
      render();
    };}
    // ── TABS de status (Todos / Destaques / Estoque baixo / Arquivados)
    document.querySelectorAll('[data-tab-status]').forEach(btn => {
      btn.onclick = () => {
        S._prodStatus = btn.dataset.tabStatus || '';
        S._prodPage = 1;
        render();
      };
    });

    // ── EDICAO INLINE DE PRECO (coluna "Vendas") ─────────────────
    // Salva ao Enter, Tab ou blur (clicar fora). Toast indica sucesso/erro.
    // Reverte ao valor anterior se a chamada falhar.
    document.querySelectorAll('[data-quick-price]').forEach(inp => {
      const salvar = async () => {
        const id = inp.dataset.quickPrice;
        const orig = parseFloat(inp.dataset.orig) || 0;
        const novo = parseFloat(inp.value) || 0;
        if (Math.abs(novo - orig) < 0.005) return; // sem mudança
        if (novo < 0) {
          toast('❌ Preço inválido', true);
          inp.value = orig.toFixed(2);
          return;
        }
        const prod = S.products.find(p => p._id === id);
        if (!prod) return;
        try {
          inp.style.background = '#FEF3C7';
          inp.disabled = true;
          await PUT('/products/' + id, { salePrice: novo });
          prod.salePrice = novo;
          inp.dataset.orig = novo.toFixed(2);
          inp.value = novo.toFixed(2);
          inp.style.background = '#DCFCE7';
          toast('✅ ' + (prod.name||prod.nome) + ': R$ ' + novo.toFixed(2).replace('.', ','));
          // Pisca verde por meio segundo e volta ao branco
          setTimeout(() => { inp.style.background = '#fff'; }, 600);
        } catch (e) {
          inp.value = orig.toFixed(2);
          inp.style.background = '#FEE2E2';
          toast('❌ Erro ao salvar preço: ' + (e.message || ''), true);
          setTimeout(() => { inp.style.background = '#fff'; }, 800);
        } finally {
          inp.disabled = false;
        }
      };
      inp.addEventListener('blur', salvar);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
        if (e.key === 'Escape') {
          inp.value = inp.dataset.orig;
          inp.blur();
        }
      });
      // Evita que clique em outros botoes da linha dispare blur duas vezes
      inp.addEventListener('click', (e) => e.stopPropagation());
    });

    // ── ACOES POR LINHA (data-act)
    document.querySelectorAll('[data-act]').forEach(btn => {
      btn.onclick = async () => {
        const act = btn.dataset.act;
        const id = btn.dataset.id;
        const prod = S.products.find(x => x._id === id);
        if (!prod) return;

        if (act === 'edit') {
          // FIX Marcia (02/jun/2026): a lista de produtos (S.products) NAO
          // traz colors[i].image (backend strip pra leveza). Antes de abrir
          // o modal, busca o produto completo via GET — assim as fotos das
          // variacoes aparecem e nao somem ao salvar.
          const originalHtml = btn.innerHTML;
          btn.disabled = true; btn.innerHTML = '⏳';
          try {
            const full = await GET('/products/' + id);
            // Merge cuidadoso: usa full mas mantem campos do cache se backend
            // veio sem (improvavel mas defensivo).
            const merged = { ...prod, ...(full || {}) };
            return showNewProductModal(merged);
          } catch (e) {
            toast('⚠️ Falha ao carregar produto completo: ' + (e.message||'') + ' — abrindo com cache.', true);
            return showNewProductModal(prod);
          } finally {
            btn.disabled = false; btn.innerHTML = originalHtml;
          }
        }
        if (act === 'stock') return showProductStockModal(id);
        if (act === 'delete') {
          if (!confirm(`Excluir DEFINITIVAMENTE "${prod.name||prod.nome}"?`)) return;
          try {
            const r = await DELETE('/products/' + id);
            // Em pedido(s): o servidor ARQUIVA em vez de apagar (Marcia 30/out).
            if (r?.arquivado) { S.products = S.products.map(x => x._id === id ? { ...x, archived: true, activeOnSite: false, ativo: false } : x); toast(`📁 Arquivado — está em ${r.pedidos} pedido(s). Saiu do PDV e do site, mas continua nos pedidos.`); }
            else { S.products = S.products.filter(x => x._id !== id); toast('✅ Excluído'); }
            render();
          }
          catch(e){ toast('❌ '+(e.message||'erro'), true); }
          return;
        }

        // Acoes que usam PUT
        const updates = {
          destaque:  { destaque: !prod.destaque },
          ativar:    { activeOnSite: true },
          desativar: { activeOnSite: false },
        }[act];
        if (!updates) return;
        try {
          await PUT('/products/' + id, updates);
          Object.assign(prod, updates);
          const labels = {
            destaque: prod.destaque?'⭐ Em destaque':'☆ Destaque removido',
            ativar:    '⚡ Ativado no site',
            desativar: '⏻ Desativado no site',
          };
          toast(labels[act] || '✅ OK');
          render();
        } catch(e) { toast('❌ '+(e.message||'erro'), true); }
      };
    });

    // ── SELEÇÃO EM MASSA / AÇÕES BULK ─────────────────────────
    if (!(S._prodSelected instanceof Set)) S._prodSelected = new Set();
    // checkbox "selecionar todos" da pagina visivel
    {const _selAll=document.getElementById('prod-sel-all'); if(_selAll){
      const visiveis = (S._prodFiltered||[]).slice(((S._prodPage||1)-1)*(S._prodPerPage||30), (S._prodPage||1)*(S._prodPerPage||30));
      const allSel = visiveis.length>0 && visiveis.every(p => S._prodSelected.has(p._id));
      _selAll.checked = allSel;
      _selAll.onchange = () => {
        if (_selAll.checked) visiveis.forEach(p => S._prodSelected.add(p._id));
        else visiveis.forEach(p => S._prodSelected.delete(p._id));
        render();
      };
    }}
    // checkbox de cada linha
    document.querySelectorAll('[data-prod-sel]').forEach(cb => {
      cb.onchange = () => {
        const id = cb.dataset.prodSel;
        if (cb.checked) S._prodSelected.add(id);
        else S._prodSelected.delete(id);
        render();
      };
    });
    // Botoes de acao em massa
    // Ações em massa RÁPIDAS (Marcia 02/dez): a tela muda na hora e os pedidos ao
    // servidor vão em paralelo (8 por vez) — antes era um produto de cada vez.
    const _emLotes = async (ids, fn, n = 8) => {
      let i = 0, ok = 0; const falhas = [];
      const worker = async () => { while (i < ids.length) { const id = ids[i++]; try { await fn(id); ok++; } catch (_) { falhas.push(id); } } };
      await Promise.all(Array.from({ length: Math.min(n, ids.length) }, worker));
      return { ok, falhas };
    };
    document.querySelectorAll('[data-bulk]').forEach(btn => {
      btn.onclick = async () => {
        const action = btn.dataset.bulk;
        const ids = Array.from(S._prodSelected);
        if (action === 'clear') { S._prodSelected.clear(); render(); return; }
        if (ids.length === 0) return;

        if (action === 'excluir') {
          if (!confirm(`Excluir DEFINITIVAMENTE ${ids.length} produto(s)? Não dá para desfazer.`)) return;
          const conf = prompt('Para confirmar, digite EXCLUIR:');
          if (conf !== 'EXCLUIR') return toast('Cancelado', true);
          let ok = 0, arq = 0;
          toast(`⏳ Excluindo ${ids.length} produto(s)…`);
          await _emLotes(ids, async (id) => { const r = await DELETE('/products/' + id); if (r?.arquivado) arq++; else ok++; });
          S._prodSelected.clear();
          await GET('/products').then(p => { if(Array.isArray(p)) S.products = p; }).catch(()=>{});
          toast(`✅ ${ok} produto(s) excluído(s)` + (arq ? ` · 📁 ${arq} arquivado(s) por estarem em pedidos` : ''));
          render();
          return;
        }

        if (action === 'estoque') {
          const v = prompt(`Definir estoque para ${ids.length} produto(s):\n(número inteiro, ex: 50)`);
          if (v === null) return;
          const n = parseInt(v);
          if (isNaN(n) || n < 0) return toast('❌ Valor inválido', true);
          for (const id of ids) { const p = S.products.find(x => x._id === id); if (p) { p.estoque = n; p.stock = n; } }
          render();
          const { ok, falhas } = await _emLotes(ids, (id) => PUT('/products/' + id, { estoque: n, stock: n }));
          toast(falhas.length ? `⚠️ Estoque definido em ${ok}; ${falhas.length} falharam — tente de novo` : `✅ Estoque definido em ${ok} produto(s)`, !!falhas.length);
          return;
        }

        // Ativar/Desativar/Destacar (afeta activeOnSite ou destaque)
        const updates = {
          ativar:    { activeOnSite: true },
          desativar: { activeOnSite: false },
          destacar:  { destaque: true },
          undestacar:{ destaque: false },
        }[action];
        if (!updates) return;

        // Muda na tela NA HORA; se algum falhar no servidor, volta como estava.
        const antes = {};
        for (const id of ids) { const p = S.products.find(x => x._id === id); if (p) { antes[id] = Object.fromEntries(Object.keys(updates).map(k => [k, p[k]])); Object.assign(p, updates); } }
        S._prodSelected.clear();
        const labels = { ativar:'ativados no site', desativar:'desativados', destacar:'destacados', undestacar:'sem destaque' };
        toast(`⏳ ${ids.length} produto(s) ${labels[action]}…`);
        render();
        const { ok, falhas } = await _emLotes(ids, (id) => PUT('/products/' + id, updates));
        for (const id of falhas) { const p = S.products.find(x => x._id === id); if (p && antes[id]) Object.assign(p, antes[id]); }
        try { saveCachedData(); } catch (_) {}
        toast(falhas.length ? `⚠️ ${ok} ${labels[action]}; ${falhas.length} não salvaram — tente de novo` : `✅ ${ok} produto(s) ${labels[action]}`, !!falhas.length);
        if (falhas.length) render();
      };
    });

    document.querySelectorAll('[data-prod-page]').forEach(b => {
      b.onclick = () => { S._prodPage = Number(b.dataset.prodPage) || 1; render(); window.scrollTo({top:0,behavior:'smooth'}); };
    });
    // ── Import/Export (admin only) ──
    {const _bi=document.getElementById('btn-import-prod');if(_bi)_bi.onclick=()=>document.getElementById('file-import-prod')?.click();}
    {const _fi=document.getElementById('file-import-prod');if(_fi)_fi.onchange=async e=>{
      const file=e.target.files?.[0]; if(!file) return;
      try{
        const text=await file.text();
        const rows=file.name.toLowerCase().endsWith('.json')?JSON.parse(text):(function(t){const l=t.replace(/^\uFEFF/,'').split(/\r?\n/).filter(x=>x.trim());if(!l.length)return[];const h=l[0].split(';');return l.slice(1).map(ln=>{const v=ln.split(';');const o={};h.forEach((hh,i)=>o[hh.trim()]=(v[i]||'').trim());return o;});})(text);
        if(!Array.isArray(rows)||!rows.length) return toast('❌ Arquivo vazio ou invalido');
        let ok=0, fail=0;
        for(let i=0;i<rows.length;i++){
          toast(`📥 Importando ${i+1} de ${rows.length}...`);
          const r=rows[i];
          const payload={
            name: r.nome||r.name||'',
            category: r.categorias||r.category||'',
            salePrice: parseFloat(r.preco||r.salePrice||0)||0,
            costPrice: parseFloat(r.custo||r.costPrice||0)||0,
            stock: parseInt(r.estoque||r.stock||0)||0,
            minStock: parseInt(r.estoqueMinimo||r.minStock||5)||5,
            code: r.sku||r.code||'',
            description: r.descricao||r.description||'',
            activeOnSite: String(r.ativo||r.activeOnSite||'').toLowerCase()==='true'||r.ativo===true,
          };
          if(!payload.name || produtoComMesmoNome(payload.name)){ fail++; continue; }
          try{ const p=await POST('/products', payload); if(p?._id) S.products.unshift(p); ok++; }catch(er){ fail++; }
        }
        saveCachedData();
        render();
        toast(`✅ Importados: ${ok} · Falhas: ${fail}`);
      }catch(er){ toast('❌ Erro ao importar: '+(er.message||'')); }
      e.target.value='';
    };}
    {const _be=document.getElementById('btn-export-prod');if(_be)_be.onclick=()=>{
      const cols=['nome','categorias','preco','custo','estoque','estoqueMinimo','sku','descricao','ativo'];
      const source = Array.isArray(S._prodFiltered) ? S._prodFiltered : S.products;
      const rows=source.map(p=>({
        nome:p.name||'', categorias:(Array.isArray(p.categories)&&p.categories.length?p.categories.join(','):(p.category||'')),
        preco:p.salePrice||0, custo:p.costPrice||0,
        estoque:p.stock||0, estoqueMinimo:p.minStock||0,
        sku:p.code||'', descricao:p.description||'',
        ativo:p.activeOnSite?'true':'false',
      }));
      const header=cols.join(';');
      const body=rows.map(r=>cols.map(c=>{const s=String(r[c]??'').replace(/"/g,'""');return /[;"\n]/.test(s)?`"${s}"`:s;}).join(';')).join('\n');
      const csv='\uFEFF'+header+'\n'+body;
      const blob=new Blob([csv],{type:'text/csv'});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url; a.download='produtos-'+new Date().toISOString().split('T')[0]+'.csv'; a.click();
      URL.revokeObjectURL(url);
      toast('✅ Exportados '+rows.length+' produtos');
    };}
    // ── Composições de produção: baixar planilha ────────────────
    // Gera CSV com TODOS os produtos pra Marcia preencher a "Composição"
    // (vira a Descrição de Produção do produto → aparece em cada pedido).
    {const _bc=document.getElementById('btn-export-comp');if(_bc)_bc.onclick=()=>{
      const esc=s=>{const v=String(s??'').replace(/"/g,'""');return /[;"\n]/.test(v)?`"${v}"`:v;};
      const cols=['ID','Produto','Categoria','Composição'];
      const source=(S.products||[]).slice().sort((a,b)=>String(a.name||'').localeCompare(String(b.name||'')));
      const body=source.map(p=>[
        esc(p._id||''),
        esc(p.name||p.nome||''),
        esc((Array.isArray(p.categories)&&p.categories.length?p.categories.join(', '):(p.category||p.categoria||''))),
        esc(p.productionNotes||''),
      ].join(';')).join('\n');
      const csv='﻿'+cols.join(';')+'\n'+body;
      const blob=new Blob([csv],{type:'text/csv'});const url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download='composicoes-'+new Date().toISOString().split('T')[0]+'.csv';a.click();
      URL.revokeObjectURL(url);
      toast('📋 Planilha de composições baixada ('+source.length+' produtos). Preencha a coluna "Composição" e use "Aplicar composições".');
    };}
    // ── Composições de produção: aplicar planilha preenchida ────
    {const _bi=document.getElementById('btn-import-comp');if(_bi)_bi.onclick=()=>document.getElementById('file-import-comp')?.click();}
    {const _fi=document.getElementById('file-import-comp');if(_fi)_fi.onchange=async e=>{
      const file=e.target.files?.[0]; if(!file) return;
      try{
        const text=await file.text();
        const linhas=text.replace(/^﻿/,'').split(/\r?\n/).filter(l=>l.trim());
        if(linhas.length<2){ toast('Planilha vazia',true); e.target.value=''; return; }
        // Parser simples de CSV com ; e aspas (suporta quebra só por linha)
        const parseLine=(line)=>{const out=[];let cur='';let q=false;for(let i=0;i<line.length;i++){const ch=line[i];if(q){if(ch==='"'){if(line[i+1]==='"'){cur+='"';i++;}else q=false;}else cur+=ch;}else{if(ch==='"')q=true;else if(ch===';'){out.push(cur);cur='';}else cur+=ch;}}out.push(cur);return out;};
        const header=parseLine(linhas[0]).map(h=>h.trim().toLowerCase());
        const idIdx=header.findIndex(h=>h==='id');
        const compIdx=header.findIndex(h=>h.includes('ompos')); // "composição"/"composicao"
        const nomeIdx=header.findIndex(h=>h.includes('produto')||h==='nome');
        if(compIdx<0){ toast('Não achei a coluna "Composição" na planilha',true); e.target.value=''; return; }
        let alterados=0, iguais=0, naoAchou=0;
        const changes=[];
        for(let i=1;i<linhas.length;i++){
          const cells=parseLine(linhas[i]);
          const id=idIdx>=0?String(cells[idIdx]||'').trim():'';
          const comp=String(cells[compIdx]||'').trim();
          let p=id?S.products.find(x=>String(x._id)===id):null;
          if(!p && nomeIdx>=0){const nm=String(cells[nomeIdx]||'').trim().toLowerCase();if(nm)p=S.products.find(x=>String(x.name||x.nome||'').trim().toLowerCase()===nm);}
          if(!p){ if(id||(nomeIdx>=0&&cells[nomeIdx])) naoAchou++; continue; }
          if(String(p.productionNotes||'').trim()===comp){ iguais++; continue; }
          p.productionNotes=comp; // atualiza local
          changes.push({id:p._id, comp});
          alterados++;
        }
        if(!changes.length){ toast('Nada pra atualizar ('+iguais+' já iguais'+(naoAchou?', '+naoAchou+' não encontrados':'')+').'); e.target.value=''; return; }
        if(!confirm(`Aplicar composições em ${alterados} produto(s)?`+(naoAchou?`\n(${naoAchou} linha(s) sem produto correspondente serão ignoradas)`:''))){ e.target.value=''; render(); return; }
        render();
        let ok=0;
        for(const ch of changes){ try{ await PUT('/products/'+ch.id,{productionNotes:ch.comp}); ok++; }catch(_){} }
        try{ const { invalidateCache }=await import('./services/cache.js'); invalidateCache('products'); }catch(_){}
        toast(`✅ ${ok}/${changes.length} composições aplicadas. Aparecem em cada pedido na Produção.`);
      }catch(err){ toast('❌ Erro ao ler a planilha: '+(err?.message||err),true); }
      finally{ e.target.value=''; }
    };}
    document.querySelectorAll('[data-edit-prod]').forEach(b=>{b.onclick=async()=>{
      const id = b.dataset.editProd;
      const p = S.products.find(x=>x._id===id);
      if (!p) return;
      // Busca produto completo (com imagens das variacoes) antes de abrir
      const orig = b.innerHTML;
      b.disabled = true; b.innerHTML = '⏳';
      try {
        const full = await GET('/products/' + id);
        showNewProductModal({ ...p, ...(full || {}) });
      } catch (e) {
        toast('⚠️ Falha ao carregar — abrindo com cache', true);
        showNewProductModal(p);
      } finally {
        b.disabled = false; b.innerHTML = orig;
      }
    };});
    document.querySelectorAll('[data-stock-prod]').forEach(b=>{b.onclick=()=>showProductStockModal(b.dataset.stockProd);});
    document.querySelectorAll('[data-del-prod]').forEach(b=>{b.onclick=()=>deleteProduct(b.dataset.delProd);});
  }

  // ── Produção ──────────────────────────────────────────────────
  if(S.page==='producao'){
    // Lazy-load das imagens dos produtos visiveis na producao (ate 80)
    setTimeout(() => {
      try{
        const phs = Array.from(document.querySelectorAll('.prod-img-placeholder-prod[data-pid]')).slice(0, 80);
        const ids = Array.from(new Set(phs.map(el => el.dataset.pid).filter(Boolean)));
        const need = ids.filter(id => {
          const p = S.products.find(x => String(x._id||x.id) === String(id));
          return p && !(p.imagem || p.images?.[0] || p.image);
        });
        if (!need.length) return;
        fetch(API+'/products/images?ids='+encodeURIComponent(need.join(',')), {
          headers:{ 'Authorization':'Bearer '+(S.token||localStorage.getItem('fv2_token')||'') }
        }).then(r => r.ok ? r.json() : {}).then(map => {
          let touched = 0;
          for (const id of Object.keys(map||{})){
            const p = S.products.find(x => String(x._id||x.id) === String(id));
            if (p && map[id]) { p.imagem = map[id]; touched++; }
          }
          if (touched) render();
        }).catch(()=>{});
      }catch(_){}
    }, 50);
    {const _el=document.getElementById('btn-rel-orders');if(_el)_el.onclick=async()=>{S.loading=true;render();S.orders=await GET('/orders');S.loading=false;render();};}
    {const _el=document.getElementById('btn-prod-today');if(_el)_el.onclick=()=>{S._prodFuture=false;S._prodDate=new Date().toISOString().split('T')[0];render();};}
    {const _et=document.getElementById('btn-prod-tomorrow');if(_et)_et.onclick=()=>{S._prodFuture=false;const t=new Date();t.setDate(t.getDate()+1);S._prodDate=t.toISOString().split('T')[0];render();};}
    {const _ef=document.getElementById('btn-prod-future');if(_ef)_ef.onclick=()=>{S._prodFuture=true;render();};}
    document.getElementById('prod-date-picker')?.addEventListener('change',e=>{S._prodFuture=false;S._prodDate=e.target.value;render();});
    document.querySelectorAll('[data-shift]').forEach(b=>{b.onclick=()=>{S._prodShift=b.dataset.shift;render();};});
    document.querySelectorAll('[data-prod-start]').forEach(b=>{b.onclick=()=>advanceOrder(b.dataset.prodStart);});
    // Iniciar Produção agora abre o seletor de florista ("Sou eu" / outra).
    document.querySelectorAll('[data-prod-pick]').forEach(b=>{b.onclick=()=>window._prodAbrirPick?.(b.dataset.prodPick);});
    document.querySelectorAll('[data-prod-done]').forEach(b=>{b.onclick=()=>advanceOrder(b.dataset.prodDone);});
    const _si = document.getElementById('order-search-input');
    if(_si){
      let _searchTimer=null;
      _si.addEventListener('input', e=>{S._orderSearch=e.target.value;import('./utils/helpers.js').then(m=>m.triggerServerOrderSearch?.(e.target.value));clearTimeout(_searchTimer);_searchTimer=setTimeout(()=>{ requestAnimationFrame(()=>{ render(); requestAnimationFrame(()=>{ const el=document.getElementById('order-search-input'); if(el){el.focus();el.setSelectionRange(el.value.length,el.value.length);} }); }); }, 550);});
      _si.addEventListener('keydown', e=>{ if(e.key==='Escape'){S._orderSearch='';render();} if(e.key==='Enter'){clearTimeout(_searchTimer);render();} });
    }
    {const _el=document.getElementById('order-search-clear');if(_el)_el.onclick=()=>{S._orderSearch='';render();};}
  }

  // ── Expedição ─────────────────────────────────────────────────
  if(S.page==='expedicao'){
    try{ bindExpedicaoEvents(); }catch(e){ console.error('bindExpedicaoEvents', e); }
  }

  // ── Entregador ────────────────────────────────────────────────
  if(S.page==='entregador'){
    document.querySelectorAll('[data-open-confirm]').forEach(b=>{b.onclick=()=>showConfirmDeliveryModal(b.dataset.openConfirm);});
    document.querySelectorAll('[data-confirm]').forEach(b=>{b.onclick=()=>showConfirmDeliveryModal(b.dataset.confirm);});
    document.querySelectorAll('[data-print-card]').forEach(b=>{b.onclick=()=>printCard(b.dataset.printCard);});
    document.querySelectorAll('[data-print-comanda]').forEach(b=>{b.onclick=()=>printComanda(b.dataset.printComanda);});
    try{ bindRotaButtons(); }catch(e){ console.error('bindRotaButtons', e); }
    // Toggle Hoje/Semana no resumo de entregas
    document.querySelectorAll('[data-entregador-periodo]').forEach(b => {
      b.onclick = () => { S._entregadorPeriodo = b.dataset.entregadorPeriodo; render(); };
    });
  }

  // ── Ponto Eletrônico ──────────────────────────────────────────
  if(S.page==='ponto'){
    try{ bindPontoEvents(); }catch(e){ console.error('bindPontoEvents', e); }
  }

  // ── Backup ────────────────────────────────────────────────────
  if(S.page==='backup'){
    {const _el=document.getElementById('btn-backup-now');if(_el)_el.onclick=()=>{doAutoBackup();toast('✅ Backup realizado!');render();};}
    {const _el=document.getElementById('btn-backup-download');if(_el)_el.onclick=downloadBackup;}
    {const _el=document.getElementById('btn-backup-restore');if(_el)_el.onclick=()=>document.getElementById('backup-file')?.click();}
    {const _el=document.getElementById('backup-drop');if(_el)_el.onclick=()=>document.getElementById('backup-file')?.click();}
    document.getElementById('backup-file')?.addEventListener('change',e=>{
      const f=e.target.files?.[0]; if(!f)return;
      const r=new FileReader();
      r.onload=ev=>{ if(restoreBackup(ev.target.result)) setTimeout(()=>window.location.reload(),2000); };
      r.readAsText(f);
    });
  }

  // ── WhatsApp ──────────────────────────────────────────────────
  if(S.page==='whatsapp'){
    try{ bindWhatsAppEvents(); }catch(e){ console.error('bindWhatsAppEvents', e); }
  }

  // ── Notas Fiscais ─────────────────────────────────────────────
  if(S.page==='notasFiscais'){
    try{ bindNotasFiscaisEvents(); }catch(e){ console.error('bindNotasFiscaisEvents', e); }
  }

  // ── Categorias ────────────────────────────────────────────────
  if(S.page==='categorias'){
    // Window assignments handled by categorias module
    {
      const _el = document.getElementById('cat-search');
      if(_el){
        _el.addEventListener('input', e => { S._catSearch = e.target.value; render(); });
        if(S._catSearch){
          _el.focus();
          try { const v = _el.value; _el.setSelectionRange(v.length, v.length); } catch(_){}
        }
      }
    }
    // Busca dentro do modal de bulk add — sem re-render pesado
    {
      const _bs = document.getElementById('bulk-search-input');
      if(_bs){
        _bs.addEventListener('input', e => {
          import('./pages/categorias.js').then(m => m.setBulkSearch(e.target.value));
        });
        // Preserva foco
        if(S._catBulkSearch){
          _bs.focus();
          try { const v = _bs.value; _bs.setSelectionRange(v.length, v.length); } catch(_){}
        }
      }
      // Atualiza contador na footer quando checkboxes mudam
      const updateSel = () => {
        const n = (S._catBulkSelected || new Set()).size;
        document.querySelectorAll('#bulk-sel-count').forEach(el => el.textContent = n);
      };
      document.querySelectorAll('[data-bulk-toggle]').forEach(cb => {
        cb.addEventListener('change', updateSel);
      });

      // Filtro por categoria — re-renderiza a lista filtrada
      document.getElementById('bulk-cat-filter')?.addEventListener('change', e => {
        S._catBulkFilterCat = e.target.value;
        render();
      });

      // Selecionar todos os visíveis (atual filtro)
      document.getElementById('bulk-select-all')?.addEventListener('click', () => {
        import('./pages/categorias.js').then(m => {
          if (!S._catBulkSelected) S._catBulkSelected = new Set();
          // Coleta IDs visíveis no DOM atual
          document.querySelectorAll('[data-bulk-toggle]').forEach(cb => {
            S._catBulkSelected.add(cb.dataset.bulkToggle);
          });
          render();
        });
      });
      // Limpar seleção
      document.getElementById('bulk-clear-sel')?.addEventListener('click', () => {
        S._catBulkSelected = new Set();
        render();
      });
    }
  }


  // ── Alertas / Notificações ─────────────────────────────────────
  if(S.page==='alertas'){
    try{ bindAlertasActions(); }catch(e){ console.error('bindAlertasActions', e); }
  }

  // ── Config ────────────────────────────────────────────────────
  if(S.page==='config'){
    try{ bindConfigActions(); }catch(e){ console.error('bindConfigActions', e); }
  }

  // ── Audit Logs (admin only) ──────────────────────────────────
  if(S.page==='auditLogs'){
    try{ bindAuditLogsEvents(); }catch(e){ console.error('bindAuditLogsEvents', e); }
  }

  // ── Agente de TI ─────────────────────────────────────────────
  if(S.page==='agenteTI'){
    try{ bindAgenteTIEvents(); }catch(e){ console.error('bindAgenteTIEvents', e); }
  }

  // ── Estoque ───────────────────────────────────────────────────
  if(S.page==='estoque'){
    document.getElementById('stock-unit-filter')?.addEventListener('change',e=>{S._stockUnit=e.target.value;render();});
    document.getElementById('stock-unit')?.addEventListener('change', e => { S._stockUnit = e.target.value; render(); });
    // Export / Import CSV estoque por unidade
    document.getElementById('btn-stock-export')?.addEventListener('click', exportStockCSV);
    document.getElementById('btn-stock-import')?.addEventListener('click', ()=>document.getElementById('stock-import-file')?.click());
    document.getElementById('stock-import-file')?.addEventListener('change', e=>{ const f=e.target.files?.[0]; if(f) importStockCSV(f); e.target.value=''; });
    // Edição inline de estoque por unidade
    document.querySelectorAll('.stock-unit-inline').forEach(inp=>{
      inp.addEventListener('change', e=>{
        const pid = e.target.dataset.pid;
        const unit = e.target.dataset.unit;
        updateStockByUnit(pid, unit, e.target.value);
      });
    });
    {const _el=document.getElementById('btn-stock-entry');if(_el)_el.onclick=()=>showStockModal('','','Entrada');}
    {const _el=document.getElementById('btn-stock-exit');if(_el)_el.onclick=()=>showStockModal('','','Saída');}
    {const _el=document.getElementById('btn-new-transfer');if(_el)_el.onclick=showTransferModal;}
    {const _el=document.getElementById('btn-new-transfer2');if(_el)_el.onclick=showTransferModal;}
    {const _el=document.getElementById('btn-rel-prods');if(_el)_el.onclick=async()=>{S.loading=true;render();const [prods,moves]=await Promise.all([GET('/products'),GET('/stock/moves').catch(()=>[])]);if(prods?.length) S.products=prods; if(prods?.length||moves?.length) saveCachedData(); S.stockMoves=moves||[];S.loading=false;render();};}
    document.querySelectorAll('[data-sf]').forEach(b=>{b.onclick=()=>{S._stockFilter=b.dataset.sf;render();};});
    document.querySelectorAll('[data-stock-add]').forEach(b=>{b.onclick=()=>showStockModal(b.dataset.stockAdd,b.dataset.stockName,'Entrada');});
    document.querySelectorAll('[data-stock-rem]').forEach(b=>{b.onclick=()=>showStockModal(b.dataset.stockRem,b.dataset.stockName,'Saída');});

    // Filtros de busca — debounce 400ms + preserva foco/cursor apos render
    {const _el=document.getElementById('stock-search');if(_el){
      // Restaura foco + cursor se o user estava digitando (sobrevive ao render)
      if (S._stockSearchFocused) {
        _el.focus();
        const pos = S._stockSearchCursor != null ? S._stockSearchCursor : _el.value.length;
        try { _el.setSelectionRange(pos, pos); } catch(_){}
        S._stockSearchFocused = false;
      }
      _el.addEventListener('input', e => {
        S._stockSearch = e.target.value;
        S._stockSearchFocused = true;
        S._stockSearchCursor = e.target.selectionStart;
        clearTimeout(window._stockSearchT);
        window._stockSearchT = setTimeout(render, 400);
      });
      _el.addEventListener('blur', () => { S._stockSearchFocused = false; });
    }}
    {const _el=document.getElementById('stock-filter-cat');if(_el)_el.addEventListener('change', e=>{ S._stockCat = e.target.value; render(); });}
    {const _el=document.getElementById('stock-sort');if(_el)_el.addEventListener('change', e=>{ S._stockSort = e.target.value; render(); });}
    {const _el=document.getElementById('btn-stock-clear');if(_el)_el.onclick=()=>{ S._stockSearch=''; S._stockCat=''; S._stockSort='nome-asc'; S._stockStatus=''; render(); };}

    // Ajuste em lote — toggle
    {const _el=document.getElementById('btn-toggle-adjust');if(_el)_el.onclick=()=>{ S._stockAdjustOpen=!S._stockAdjustOpen; render(); };}
    // Ajuste — campos
    {const _el=document.getElementById('adj-scope');if(_el)_el.addEventListener('change', e=>{ S._stockAdjust.scope = e.target.value; });}
    document.querySelectorAll('input[name="adj-op"]').forEach(r=>{ r.addEventListener('change', e=>{ if(e.target.checked) S._stockAdjust.op = e.target.value; }); });
    {const _el=document.getElementById('adj-type');if(_el)_el.addEventListener('change', e=>{ S._stockAdjust.type = e.target.value; });}
    {const _el=document.getElementById('adj-value');if(_el)_el.addEventListener('input', e=>{ S._stockAdjust.value = parseFloat(e.target.value)||0; });}
    {const _el=document.getElementById('adj-venda');if(_el)_el.addEventListener('change', e=>{ S._stockAdjust.applyVenda = e.target.checked; });}
    {const _el=document.getElementById('adj-custo');if(_el)_el.addEventListener('change', e=>{ S._stockAdjust.applyCusto = e.target.checked; });}
    {const _el=document.getElementById('btn-preview-adjust');if(_el)_el.onclick=previewPriceAdjust;}
    {const _el=document.getElementById('btn-apply-adjust');if(_el)_el.onclick=applyPriceAdjust;}

    // Checkboxes de seleção
    document.querySelectorAll('[data-stock-sel]').forEach(c=>{
      c.addEventListener('change', e=>{
        const id = e.target.dataset.stockSel;
        S._stockSelected = S._stockSelected || [];
        if(e.target.checked){
          if(!S._stockSelected.includes(id)) S._stockSelected.push(id);
        } else {
          S._stockSelected = S._stockSelected.filter(x=>x!==id);
        }
        // re-render só o contador — para simplicidade, render completo
        render();
      });
    });

    // Edição inline de price/costPrice/stock
    document.querySelectorAll('.stock-inline-price').forEach(inp=>{
      inp.addEventListener('change', e=>{
        const pid = e.target.dataset.pid;
        const field = e.target.dataset.field;
        updateProductFieldInline(pid, field, e.target.value);
      });
    });

    // Editar detalhes — abre modal de produto
    document.querySelectorAll('[data-stock-edit]').forEach(b=>{
      b.onclick=()=>{
        const pid = b.dataset.stockEdit;
        const p = S.products.find(x=>x._id===pid);
        if(p && window.showProductModal) window.showProductModal(p);
        else S.page='produtos', render();
      };
    });
  }

  // ── Financeiro ────────────────────────────────────────────────
  if(S.page==='financeiro'){
    document.getElementById('fin-unit-filter')?.addEventListener('change',e=>{S._finUnit=e.target.value;render();});
    {const _el=document.getElementById('btn-new-receita');if(_el)_el.onclick=()=>showFinModal('Receita');}
    {const _el=document.getElementById('btn-new-despesa');if(_el)_el.onclick=()=>showFinModal('Despesa');}
    {const _el=document.getElementById('btn-new-despesa2');if(_el)_el.onclick=()=>showFinModal('Despesa');}
    {const _el=document.getElementById('btn-fin-meta-dia');if(_el)_el.onclick=()=>{S._finMetaPer='dia';render();};}
    {const _el=document.getElementById('btn-fin-meta-semana');if(_el)_el.onclick=()=>{S._finMetaPer='semana';render();};}
    {const _el=document.getElementById('btn-fin-meta-mes');if(_el)_el.onclick=()=>{S._finMetaPer='mes';render();};}
    {const _el=document.getElementById('btn-rel-fin');if(_el)_el.onclick=async()=>{S.loading=true;render();S.orders=await GET('/orders');S.loading=false;render();};}
    // Recuperacao manual: refaz fetch de /financial/entries e mescla
    document.getElementById('btn-fin-recuperar')?.addEventListener('click', async () => {
      toast('⏳ Buscando lançamentos do servidor...');
      try {
        const beFe = await GET('/financial/entries');
        if (!Array.isArray(beFe)) throw new Error('Resposta inválida');
        const localFe = JSON.parse(localStorage.getItem('fv_financial')||'[]');
        const mapa = new Map();
        localFe.forEach(e => { const k = e._id || e.id; if (k) mapa.set(String(k), e); });
        beFe.forEach(e => { const k = e._id || e.id; if (k) mapa.set(String(k), e); });
        const merged = [...mapa.values()];
        localStorage.setItem('fv_financial', JSON.stringify(merged));
        S.financialEntries = merged;
        toast(`✅ ${beFe.length} lançamentos recuperados (${merged.length} no total)`);
        render();
      } catch (e) {
        toast('❌ Erro ao buscar do servidor: ' + (e?.message||e), true);
      }
    });
    document.querySelectorAll('[data-mark-paid]').forEach(b=>{b.onclick=async()=>{const _oMP=S.orders.find(o=>o._id===b.dataset.markPaid);const _apMP=await window.aprovarComSenha(_oMP);if(!_apMP)return;try{await PUT('/orders/'+b.dataset.markPaid,{paymentStatus:'Pago',...(typeof _apMP==='object'?_apMP:{})});S.orders=S.orders.map(o=>o._id===b.dataset.markPaid?{...o,paymentStatus:'Pago'}:o);render();toast('✅ Pagamento confirmado!');}catch(e){toast('Erro: '+(e.message||''),true);}}});
    document.querySelectorAll('[data-pay-bill]').forEach(b=>{b.onclick=()=>{
      // Abre modal de pagamento (metodo + caixa se Dinheiro)
      import('./pages/financeiro.js').then(m => m.showPagarContaModal && m.showPagarContaModal(b.dataset.payBill));
    };});
    // Marcar receita como recebida
    document.querySelectorAll('[data-receive-bill]').forEach(b=>{b.onclick=()=>{
      const id = b.dataset.receiveBill;
      const _match = e => (e._id||e.id) === id;
      const entries = JSON.parse(localStorage.getItem('fv_financial')||'[]');
      const updated = entries.map(e=>_match(e)?{...e,status:'Recebido',paidAt:new Date().toISOString()}:e);
      localStorage.setItem('fv_financial',JSON.stringify(updated));
      S.financialEntries = (S.financialEntries||[]).map(e=>_match(e)?{...e,status:'Recebido',paidAt:new Date().toISOString()}:e);
      render(); toast('✅ Receita marcada como recebida!');
    };});
    // Excluir entrada financeira (tambem deleta no backend best-effort)
    document.querySelectorAll('[data-fin-del]').forEach(b=>{b.onclick=async()=>{
      if (!confirm('Excluir este lançamento financeiro?')) return;
      const id = b.dataset.finDel;
      const _match = e => (e._id||e.id) === id;
      // Backend (best effort)
      if (id && /^[a-f0-9]{24}$/.test(id)) {
        try { await DELETE('/financial/entries/' + id); } catch(_){}
      }
      const entries = JSON.parse(localStorage.getItem('fv_financial')||'[]').filter(e=>!_match(e));
      localStorage.setItem('fv_financial',JSON.stringify(entries));
      S.financialEntries = (S.financialEntries||[]).filter(e=>!_match(e));
      render(); toast('🗑️ Lançamento excluído');
    };});

    // Editar entrada financeira — abre modal pre-populado
    document.querySelectorAll('[data-fin-edit]').forEach(b=>{b.onclick=()=>{
      const id = b.dataset.finEdit;
      const entry = (S.financialEntries||[]).find(e => (e._id||e.id) === id);
      if (!entry) { toast('Lançamento não encontrado', true); return; }
      const tipo = String(entry.type||'').toLowerCase() === 'receita' ? 'Receita' : 'Despesa';
      import('./pages/financeiro.js').then(m => m.showFinModal && m.showFinModal(tipo, entry));
    };});

    // Filtros da Central Financeira (legado)
    document.querySelectorAll('[data-fin-tab]').forEach(b=>{b.onclick=()=>{S._finTab=b.dataset.finTab;render();};});
    document.querySelectorAll('[data-fin-periodo]').forEach(b=>{b.onclick=()=>{S._finPeriodo=b.dataset.finPeriodo;render();};});
    document.getElementById('fin-categoria')?.addEventListener('change',e=>{S._finCategoria=e.target.value;render();});
    document.getElementById('fin-cd1')?.addEventListener('change',e=>{S._finCD1=e.target.value;render();});
    document.getElementById('fin-cd2')?.addEventListener('change',e=>{S._finCD2=e.target.value;render();});

    // Sistema de abas do novo Financeiro
    document.querySelectorAll('[data-fin-aba]').forEach(b=>{b.onclick=()=>{
      S._finAba = b.dataset.finAba;
      // Reset filtros de periodo ao trocar aba
      S._finAbaPeriodo = S._finAbaPeriodo || 'todos';
      render();
    };});
    document.querySelectorAll('[data-fin-aba-periodo]').forEach(b=>{b.onclick=()=>{
      S._finAbaPeriodo = b.dataset.finAbaPeriodo;
      render();
    };});
    document.getElementById('fin-aba-d1')?.addEventListener('change',e=>{S._finAbaD1=e.target.value;render();});
    document.getElementById('fin-aba-d2')?.addEventListener('change',e=>{S._finAbaD2=e.target.value;render();});

    // ── VALES (financeiro) ──────────────────────────────────────
    document.getElementById('vale-filtro-colab')?.addEventListener('change',e=>{S._valeFiltroColab=e.target.value;render();});
    document.getElementById('vale-filtro-status')?.addEventListener('change',e=>{S._valeFiltroStatus=e.target.value;render();});
    document.getElementById('vale-filtro-tipo')?.addEventListener('change',e=>{S._valeFiltroTipo=e.target.value;render();});
    document.getElementById('btn-novo-vale')?.addEventListener('click',()=>{
      import('./pages/financeiro.js').then(m => m.showValeModal && m.showValeModal());
    });
    // ⚠️ BUG CRITICO CORRIGIDO (23/mai/2026): antes alterava SO localStorage
    // → ao recarregar/sync, backend devolvia status antigo e sobrescrevia.
    // Marcia perdeu os vales marcados como pagos por causa disso.
    // Agora: localStorage + PUT/DELETE no backend (autoritativo).
    document.querySelectorAll('[data-vale-baixar]').forEach(b => b.addEventListener('click', async () => {
      const id = b.dataset.valeBaixar;
      const list = JSON.parse(localStorage.getItem('fv_vales')||'[]');
      const idx = list.findIndex(x => x.id === id || x._id === id); if (idx<0) return;
      const vale = list[idx];
      // Otimista: atualiza local primeiro
      vale.status = 'Descontado';
      vale.descontadoEm = new Date().toISOString();
      localStorage.setItem('fv_vales', JSON.stringify(list));
      render();
      // Persiste no backend — usa _id (Mongo) ou id local
      const beId = vale._id || vale.id;
      try {
        await PUT('/vales/'+beId, { status:'Descontado', descontadoEm: vale.descontadoEm });
        toast('✅ Marcado como descontado');
      } catch(err) {
        // Reverte local se backend falhou
        vale.status = 'Aberto'; delete vale.descontadoEm;
        localStorage.setItem('fv_vales', JSON.stringify(list));
        render();
        toast('❌ Erro ao salvar: '+(err.message||err), true);
        console.warn('[vales] falha ao baixar vale '+beId+':', err);
      }
    }));
    document.querySelectorAll('[data-vale-reabrir]').forEach(b => b.addEventListener('click', async () => {
      const id = b.dataset.valeReabrir;
      const list = JSON.parse(localStorage.getItem('fv_vales')||'[]');
      const idx = list.findIndex(x => x.id === id || x._id === id); if (idx<0) return;
      const vale = list[idx];
      vale.status = 'Aberto'; delete vale.descontadoEm;
      localStorage.setItem('fv_vales', JSON.stringify(list));
      render();
      const beId = vale._id || vale.id;
      try {
        await PUT('/vales/'+beId, { status:'Aberto', descontadoEm: null });
        toast('↩️ Reaberto');
      } catch(err) {
        toast('❌ Erro ao salvar: '+(err.message||err), true);
        console.warn('[vales] falha ao reabrir vale '+beId+':', err);
      }
    }));
    document.querySelectorAll('[data-vale-del]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('Excluir este vale?')) return;
      const id = b.dataset.valeDel;
      const all = JSON.parse(localStorage.getItem('fv_vales')||'[]');
      const vale = all.find(x => x.id === id || x._id === id);
      const beId = vale?._id || vale?.id;
      // Otimista: remove local
      const list = all.filter(x => x.id !== id && x._id !== id);
      localStorage.setItem('fv_vales', JSON.stringify(list));
      render();
      try {
        if (beId) await DELETE('/vales/'+beId);
        toast('🗑️ Excluído');
      } catch(err) {
        // Reverte: re-insere local
        list.push(vale);
        localStorage.setItem('fv_vales', JSON.stringify(list));
        render();
        toast('❌ Erro ao excluir: '+(err.message||err), true);
        console.warn('[vales] falha ao deletar vale '+beId+':', err);
      }
    }));

    // ── FOLHA A PAGAR (acoes) ────────────────────────────────────
    document.querySelectorAll('[data-folha-print]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.folhaPrint;
      import('./pages/rh-folha.js').then(m => m.imprimirFolha && m.imprimirFolha(id));
    }));
    document.querySelectorAll('[data-folha-gerar]').forEach(b => b.addEventListener('click', () => {
      const [colabKey, tipo, mesAno] = b.dataset.folhaGerar.split('|');
      // Vai direto para RH > Folha > Gerar com tudo pre-preenchido
      S._rhSub = 'folha';
      S._rhFolhaSub = 'gerar';
      S._rhFolhaColab = colabKey;
      S._rhFolhaMes   = mesAno;
      S._rhFolhaTipo  = tipo === 'salario' ? 'contracheque' : 'adiantamento';
      setPage('rh');
    }));

    // ── FILTROS de periodo da Folha a Pagar ──
    document.querySelectorAll('[data-folha-per]').forEach(b => b.addEventListener('click', () => {
      S._folhaPeriodo = b.dataset.folhaPer; render();
    }));
    document.getElementById('folha-d1')?.addEventListener('change', e => { S._folhaD1 = e.target.value; render(); });
    document.getElementById('folha-d2')?.addEventListener('change', e => { S._folhaD2 = e.target.value; render(); });

    // ── SELECAO em lote da Folha a Pagar ──
    document.querySelectorAll('[data-folha-sel]').forEach(cb => cb.addEventListener('change', () => {
      const k = cb.dataset.folhaSel;
      const arr = S._folhaSelecionadas || [];
      const i = arr.indexOf(k);
      if (cb.checked && i < 0) arr.push(k);
      else if (!cb.checked && i >= 0) arr.splice(i, 1);
      S._folhaSelecionadas = [...arr];
      render();
    }));
    document.getElementById('folha-sel-todos')?.addEventListener('change', e => {
      // Coleta as chaves de todas as linhas pendentes mostradas
      const pendentes = [...document.querySelectorAll('[data-folha-sel]')].map(c => c.dataset.folhaSel);
      S._folhaSelecionadas = e.target.checked ? pendentes : [];
      render();
    });

    // ── PAGAR EM LOTE — marca como pago + pergunta sobre impressao ──
    document.getElementById('btn-folha-pagar-lote')?.addEventListener('click', async () => {
      const chaves = S._folhaSelecionadas || [];
      if (!chaves.length) { toast('Selecione pelo menos uma conta', true); return; }
      if (!confirm(`Marcar ${chaves.length} conta(s) como paga(s)?`)) return;
      const querImprimir = confirm('🖨️ Quer também imprimir o RECIBO de cada uma agora?\n\nOK = Sim, imprimir os recibos\nCancelar = Não, só marcar como pago');

      // Helpers do rh-folha
      const RHF = await import('./pages/rh-folha.js');
      const folhasExistentes = RHF.getFolhas ? RHF.getFolhas() : [];
      const hojeISO = new Date().toISOString().slice(0,10);
      const novasFolhas = [...folhasExistentes];
      const idsParaImprimir = [];
      let okCount = 0, dupCount = 0;

      for (const ch of chaves) {
        const [colabKey, tipo, mesAno] = ch.split('|');
        // Verifica duplicata
        const ja = folhasExistentes.find(f => f.colabKey === colabKey && f.tipo === (tipo==='salario'?'contracheque':'adiantamento') && f.mesAno === mesAno);
        if (ja) {
          dupCount++;
          if (querImprimir) idsParaImprimir.push(ja.id);
          continue;
        }
        // Calcula valor estimado (mesmo do bloco renderizado)
        const dadosAll = JSON.parse(localStorage.getItem('fv_rh_dados')||'{}');
        const dados = dadosAll[String(colabKey)] || {};
        const colabs = JSON.parse(localStorage.getItem('fv_colabs')||'[]');
        const colab = colabs.find(c => String(c._id||c.id||c.email) === String(colabKey)) || {};
        const sal = Number(dados.salarioBase)||0;
        // INSS calc (mesma tabela 2026)
        const F = [{ate:1621,a:0.075},{ate:2902.84,a:0.09},{ate:4354.27,a:0.12},{ate:8475.55,a:0.14}];
        let inssV = 0, ant = 0;
        const teto = F[F.length-1].ate;
        const baseI = Math.min(sal, teto);
        for (const f of F) {
          if (baseI <= ant) break;
          const trib = Math.min(baseI, f.ate) - ant;
          if (trib > 0) inssV += trib * f.a;
          ant = f.ate;
          if (baseI <= f.ate) break;
        }
        inssV = Math.round(inssV*100)/100;
        const vt = Number(dados.valeTransporte)||0;
        const vales = JSON.parse(localStorage.getItem('fv_vales')||'[]');
        const valeAberto = vales.filter(v => v.colabKey === colabKey && v.status === 'Aberto').reduce((s,v)=>s+(v.valor||0),0);
        const valeMes = sal * 0.5;
        let valor = 0;
        if (tipo === 'salario') {
          valor = sal - inssV - vt - valeMes - valeAberto;
        } else {
          valor = valeMes;
        }
        const tipoFinal = tipo === 'salario' ? 'contracheque' : 'adiantamento';
        const folha = {
          id: 'fl_'+Date.now()+'_'+Math.random().toString(36).slice(2,7),
          colabKey, colabNome: colab?.name||'',
          tipo: tipoFinal, mesAno, createdAt: Date.now(),
          dataPagamento: (() => { const [y,m] = mesAno.split('-').map(Number); const dt = tipo==='salario' ? new Date(y, m, 5) : new Date(y, m-1, 20); return `${String(dt.getDate()).padStart(2,'0')}/${String(dt.getMonth()+1).padStart(2,'0')}/${dt.getFullYear()}`; })(),
          totalVencimentos: tipo==='salario' ? sal : valor,
          totalDescontos:   tipo==='salario' ? (inssV+vt+valeMes+valeAberto) : 0,
          valorLiquido:     valor,
          ...(tipo==='salario' ? { contracheque: {
            salarioBase: sal, diasTrab:31, horaExtra:0, horaExtraQtd:0, dsr:0, adicVT:0, outroVenc:0,
            inss: inssV, inssAliq: sal?(inssV/sal)*100:0,
            baseINSS: sal, fgts: Math.round(sal*0.08*100)/100, baseFGTS: sal, baseIRRF: sal-inssV,
            adiantamento: valeMes, descVT: vt, outroDesc: valeAberto,
          }} : { valorAdiantamento: valor }),
          marcadoEmLote: true,
        };
        novasFolhas.unshift(folha);
        idsParaImprimir.push(folha.id);
        okCount++;
      }

      // Salva
      if (RHF.setFolhas) RHF.setFolhas(novasFolhas);
      else localStorage.setItem('fv_rh_folhas', JSON.stringify(novasFolhas));

      // Limpa selecao
      S._folhaSelecionadas = [];
      toast(`✅ ${okCount} criada(s) · ${dupCount} já existiam(m)`);
      render();

      // Imprime se foi pedido
      if (querImprimir && idsParaImprimir.length && RHF.imprimirFolha) {
        for (const id of idsParaImprimir) {
          try { RHF.imprimirFolha(id); } catch(_){}
          await new Promise(r => setTimeout(r, 1800));
        }
      }
    });
  }

  // ── Delivery / Entregador ─────────────────────────────────────
  if(S.page==='delivery'||S.page==='entregador'){
    {const _el=document.getElementById('btn-rel-orders');if(_el)_el.onclick=async()=>{S.loading=true;render();S.orders=await GET('/orders');S.loading=false;render();};}
  }

  // ── Usuários ──────────────────────────────────────────────────
  if(S.page==='usuarios'){
    document.getElementById('user-search')?.addEventListener('input', e=>{ S._userSearch=e.target.value; render(); });
    {const _el=document.getElementById('btn-rel-users');if(_el)_el.onclick=async()=>{S.loading=true; render();const raw = await GET('/users').catch(()=>[]);const hidden = getHiddenUsers();S.users = (raw||[]).filter(x=>!hidden.includes(x._id)).map(mergeUserExtra);S.loading=false; render();};}
  }

  // ── E-commerce: tab Site (avancado) + Integracoes ─────────────
  if (S.page === 'ecommerce' && S.user?.role === 'Administrador') {
    // Datas bloqueadas (estado local)
    if (!Array.isArray(window._ecBlockedDates2)) window._ecBlockedDates2 = [];
    const _renderBlocked = () => {
      const list = document.getElementById('ec2-blocked-dates-list');
      if (!list) return;
      list.innerHTML = window._ecBlockedDates2.length
        ? window._ecBlockedDates2.map(d => `<span style="display:inline-flex;align-items:center;gap:4px;background:#FEE2E2;color:#991B1B;padding:3px 8px;border-radius:12px;font-size:11px;font-weight:700;">📅 ${d}<button type="button" data-del-d="${d}" style="background:rgba(220,38,38,.2);border:none;color:#991B1B;width:16px;height:16px;border-radius:50%;cursor:pointer;font-size:11px;line-height:1;padding:0;">×</button></span>`).join('')
        : '<span style="font-size:11px;color:var(--muted);font-style:italic;">Nenhuma data bloqueada.</span>';
      list.querySelectorAll('[data-del-d]').forEach(b => {
        b.onclick = () => { window._ecBlockedDates2 = window._ecBlockedDates2.filter(x => x !== b.dataset.delD); _renderBlocked(); };
      });
    };
    {const _el = document.getElementById('btn-add-blocked-date2'); if (_el) _el.onclick = () => {
      const inp = document.getElementById('ec2-block-date-input');
      const v = inp?.value;
      if (!v) return;
      if (!window._ecBlockedDates2.includes(v)) window._ecBlockedDates2.push(v);
      window._ecBlockedDates2.sort();
      if (inp) inp.value = '';
      _renderBlocked();
    };}

    // ── DATAS ESPECIAIS (horarios customizados + limites por turno) ──
    if (!window._ecSpecialDates) window._ecSpecialDates = {};
    const _renderSpecialDates = () => {
      const list = document.getElementById('ec2-special-dates-list');
      if (!list) return;
      const entries = Object.entries(window._ecSpecialDates);
      if (entries.length === 0) {
        list.innerHTML = '<span style="font-size:11px;color:var(--muted);font-style:italic;">Nenhuma data especial cadastrada. Clique em "+ Adicionar data" pra começar.</span>';
        return;
      }
      const TURNOS_META = [
        { k:'manha',     label:'Manhã',     emoji:'🌅' },
        { k:'tarde',     label:'Tarde',     emoji:'☀️' },
        { k:'noite',     label:'Noite',     emoji:'🌙' },
        { k:'comercial', label:'Comercial', emoji:'🏢' },
      ];
      list.innerHTML = entries
        .sort(([a],[b]) => a.localeCompare(b))
        .map(([date, cfg]) => {
        const h = cfg.hours || {};
        const l = cfg.limits || {};
        return `
        <div style="background:#fff;border:1px solid #FDBA74;border-radius:8px;padding:10px 12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:13px;color:#9A3412;">📅 ${date.split('-').reverse().join('/')}</strong>
            <button type="button" data-del-sd="${date}" style="background:#FEE2E2;color:#991B1B;border:none;padding:3px 8px;border-radius:6px;cursor:pointer;font-size:11px;">🗑️ Remover</button>
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;font-size:11px;">
            ${TURNOS_META.map(({k:t, label, emoji}) => {
              const hour = (h[t]?.label) || '';
              const ativo = h[t]?.ativo !== false;
              const limit = l[t] || 0;
              const isComercial = t === 'comercial';
              return `<div style="background:${isComercial?'#EFF6FF':'#FFF7ED'};border:1px solid ${isComercial?'#93C5FD':'#FED7AA'};border-radius:6px;padding:6px 8px;">
                <div style="font-weight:700;color:${isComercial?'#1E40AF':'#9A3412'};margin-bottom:3px;">${emoji} ${label}</div>
                <div style="margin-bottom:3px;">
                  <input type="text" data-sd-hour="${date}|${t}" value="${hour}" placeholder="${isComercial?'08h-17h':t==='manha'?'08h-12h':t==='tarde'?'12h-15h':'15h-17h'}" style="width:100%;padding:3px 6px;border:1px solid ${isComercial?'#93C5FD':'#FDBA74'};border-radius:4px;font-size:10px;"/>
                </div>
                <div style="display:flex;gap:4px;align-items:center;">
                  <input type="number" data-sd-limit="${date}|${t}" value="${limit||''}" placeholder="0" min="0" title="Limite de pedidos pra este turno (0 = sem limite)" style="flex:1;padding:3px 6px;border:1px solid ${isComercial?'#93C5FD':'#FDBA74'};border-radius:4px;font-size:10px;"/>
                  <label style="display:flex;align-items:center;gap:2px;font-size:9px;color:${isComercial?'#1E40AF':'#9A3412'};cursor:pointer;font-weight:700;" title="Se desligado, esse turno NÃO aparece como opção no site">
                    <input type="checkbox" data-sd-ativo="${date}|${t}" ${ativo?'checked':''} style="accent-color:${isComercial?'#1E40AF':'#FB923C'};width:13px;height:13px;"/>ativo
                  </label>
                </div>
              </div>`;
            }).join('')}
          </div>
          <div style="font-size:9px;color:var(--muted);margin-top:4px;font-style:italic;line-height:1.5;">
            🌅🌷🌙 <strong>Manhã/Tarde/Noite</strong> = turnos curtos para clientes que querem janela específica.<br/>
            🏢 <strong>Comercial</strong> = janela contínua única (08h-17h). Limite INDEPENDENTE dos outros 3. Pode coexistir com os outros se você marcar.
          </div>
        </div>`;
      }).join('');
      // Bindings
      list.querySelectorAll('[data-del-sd]').forEach(b => {
        b.onclick = () => {
          if (!confirm('Remover essa data especial?')) return;
          delete window._ecSpecialDates[b.dataset.delSd];
          _renderSpecialDates();
        };
      });
      list.querySelectorAll('[data-sd-hour]').forEach(inp => {
        inp.addEventListener('input', e => {
          const [date, turno] = e.target.dataset.sdHour.split('|');
          window._ecSpecialDates[date].hours = window._ecSpecialDates[date].hours || {};
          window._ecSpecialDates[date].hours[turno] = window._ecSpecialDates[date].hours[turno] || {};
          window._ecSpecialDates[date].hours[turno].label = e.target.value;
        });
      });
      list.querySelectorAll('[data-sd-limit]').forEach(inp => {
        inp.addEventListener('input', e => {
          const [date, turno] = e.target.dataset.sdLimit.split('|');
          window._ecSpecialDates[date].limits = window._ecSpecialDates[date].limits || {};
          window._ecSpecialDates[date].limits[turno] = parseInt(e.target.value) || 0;
        });
      });
      list.querySelectorAll('[data-sd-ativo]').forEach(cb => {
        cb.addEventListener('change', e => {
          const [date, turno] = e.target.dataset.sdAtivo.split('|');
          window._ecSpecialDates[date].hours = window._ecSpecialDates[date].hours || {};
          window._ecSpecialDates[date].hours[turno] = window._ecSpecialDates[date].hours[turno] || {};
          window._ecSpecialDates[date].hours[turno].ativo = e.target.checked;
        });
      });
    };
    // Máscara DD/MM/YYYY no input de data
    {
      const dEl = document.getElementById('sd-new-date');
      if (dEl) {
        dEl.addEventListener('input', e => {
          let v = e.target.value.replace(/\D/g, '').slice(0,8);
          if (v.length >= 5) v = v.slice(0,2) + '/' + v.slice(2,4) + '/' + v.slice(4);
          else if (v.length >= 3) v = v.slice(0,2) + '/' + v.slice(2);
          e.target.value = v;
        });
      }
    }

    // Helper: divide horário comercial em 3 turnos (Manhã/Tarde/Noite)
    // + retorna o turno "Comercial" como a JANELA INTEIRA (08h-17h).
    const _divideTurnos = (openStr, closeStr) => {
      const parseH = s => {
        const m = String(s||'').match(/(\d{1,2})/);
        return m ? Math.min(23, Math.max(0, parseInt(m[1]))) : null;
      };
      const oh = parseH(openStr);
      const ch = parseH(closeStr);
      if (oh == null || ch == null || ch <= oh) {
        return {
          manha: '08h-12h', tarde: '12h-15h', noite: '15h-17h', comercial: '08h-17h',
        };
      }
      const total = ch - oh;
      const t1 = oh + Math.round(total/3);
      const t2 = oh + Math.round(2*total/3);
      const fmt = h => String(h).padStart(2,'0') + 'h';
      return {
        manha:     `${fmt(oh)}-${fmt(t1)}`,
        tarde:     `${fmt(t1)}-${fmt(t2)}`,
        noite:     `${fmt(t2)}-${fmt(ch)}`,
        comercial: `${fmt(oh)}-${fmt(ch)}`, // janela inteira
      };
    };

    {const _el = document.getElementById('btn-add-special-date'); if (_el) _el.onclick = () => {
      const dateStr = (document.getElementById('sd-new-date')?.value || '').trim();
      const openStr = (document.getElementById('sd-new-open')?.value || '08h').trim();
      const closeStr = (document.getElementById('sd-new-close')?.value || '17h').trim();
      if (!dateStr) {
        toast('❌ Informe a data (DD/MM/AAAA)', true);
        document.getElementById('sd-new-date')?.focus();
        return;
      }
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(dateStr)) {
        toast('❌ Data inválida. Use DD/MM/AAAA (ex: 10/05/2026)', true);
        return;
      }
      const [d,m,y] = dateStr.split('/');
      const iso = `${y}-${m}-${d}`;
      // Valida data real
      const testDate = new Date(`${iso}T12:00:00`);
      if (isNaN(testDate.getTime()) || testDate.getDate() !== parseInt(d) || (testDate.getMonth()+1) !== parseInt(m)) {
        toast('❌ Data inexistente no calendário', true);
        return;
      }
      if (window._ecSpecialDates[iso]) {
        toast('⚠️ Esta data já está cadastrada', true);
        return;
      }
      const t = _divideTurnos(openStr, closeStr);
      window._ecSpecialDates[iso] = {
        hours: {
          manha:     { label: t.manha,     ativo: true  },
          tarde:     { label: t.tarde,     ativo: true  },
          noite:     { label: t.noite,     ativo: true  },
          comercial: { label: t.comercial, ativo: false }, // padrão: desativado (admin liga se quiser)
        },
        limits: { manha: 0, tarde: 0, noite: 0, comercial: 0 },
      };
      // Limpa form
      document.getElementById('sd-new-date').value = '';
      _renderSpecialDates();
      toast(`✅ Data ${dateStr} adicionada — turnos: 🌅 ${t.manha} · ☀️ ${t.tarde} · 🌙 ${t.noite} · 🏢 ${t.comercial} (Comercial inativo por padrão)`);
    };}
    const _applyMode = () => { /* Modo 'catalogo' removido — sempre 'loja' */ };

    // ── LOJAS FÍSICAS (editor) ──
    if (!Array.isArray(window._ecStores)) window._ecStores = [];

    const _renderStores = () => {
      const list = document.getElementById('ec2-stores-list');
      if (!list) return;
      if (window._ecStores.length === 0) {
        list.innerHTML = '<span style="font-size:11px;color:var(--muted);font-style:italic;">Nenhuma loja cadastrada. Clique em "+ Nova Loja" pra começar.</span>';
        return;
      }
      list.innerHTML = window._ecStores.map((s, idx) => `
        <div style="background:#fff;border:1px solid #FCD34D;border-radius:10px;padding:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;flex-wrap:wrap;gap:6px;">
            <div style="display:flex;align-items:center;gap:8px;">
              <input type="text" data-st-icon="${idx}" value="${(s.icon||'🏪').replace(/"/g,'&quot;')}" maxlength="3" style="width:36px;text-align:center;font-size:18px;padding:4px;border:1px solid #FCD34D;border-radius:6px;"/>
              <input type="text" data-st-nome="${idx}" value="${(s.nome||'').replace(/"/g,'&quot;')}" placeholder="Nome da loja" style="flex:1;min-width:160px;font-size:14px;font-weight:700;padding:6px 9px;border:1px solid #FCD34D;border-radius:6px;color:#92400E;"/>
            </div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <label style="display:flex;align-items:center;gap:3px;font-size:10px;color:#78350F;cursor:pointer;background:#FEF3C7;padding:4px 8px;border-radius:6px;font-weight:600;">
                <input type="checkbox" data-st-site="${idx}" ${s.exibirNoSite !== false ? 'checked':''} style="accent-color:#F59E0B;"/>Exibir no site
              </label>
              <label style="display:flex;align-items:center;gap:3px;font-size:10px;color:#78350F;cursor:pointer;background:#FEF3C7;padding:4px 8px;border-radius:6px;font-weight:600;">
                <input type="checkbox" data-st-ret="${idx}" ${s.ativaRetirada ? 'checked':''} style="accent-color:#F59E0B;"/>Ativa retirada
              </label>
              <button type="button" data-st-del="${idx}" style="background:#FEE2E2;color:#991B1B;border:none;padding:5px 10px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:700;">🗑️</button>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;font-size:11px;">
            <div>
              <label style="font-size:10px;color:#92400E;font-weight:600;">Endereço completo</label>
              <input type="text" data-st-endereco="${idx}" value="${(s.endereco||'').replace(/"/g,'&quot;')}" placeholder="Av. ..., 123" style="width:100%;padding:5px 8px;border:1px solid #FCD34D;border-radius:6px;font-size:11px;"/>
            </div>
            <div>
              <label style="font-size:10px;color:#92400E;font-weight:600;">Bairro / Cidade / UF</label>
              <input type="text" data-st-bairro="${idx}" value="${(s.bairro||'').replace(/"/g,'&quot;')}" placeholder="Centro, Manaus — AM" style="width:100%;padding:5px 8px;border:1px solid #FCD34D;border-radius:6px;font-size:11px;"/>
            </div>
            <div>
              <label style="font-size:10px;color:#92400E;font-weight:600;">CEP</label>
              <input type="text" data-st-cep="${idx}" value="${(s.cep||'').replace(/"/g,'&quot;')}" placeholder="69000-000" maxlength="9" style="width:100%;padding:5px 8px;border:1px solid #FCD34D;border-radius:6px;font-size:11px;"/>
            </div>
            <div>
              <label style="font-size:10px;color:#92400E;font-weight:600;">Horário de funcionamento</label>
              <input type="text" data-st-horario="${idx}" value="${(s.horario||'').replace(/"/g,'&quot;')}" placeholder="Seg-Sáb · 8h às 19h" style="width:100%;padding:5px 8px;border:1px solid #FCD34D;border-radius:6px;font-size:11px;"/>
            </div>
            <div style="grid-column:span 2;">
              <label style="font-size:10px;color:#92400E;font-weight:600;">Telefones (separe com vírgula)</label>
              <input type="text" data-st-tels="${idx}" value="${(s.telefones||[]).join(', ').replace(/"/g,'&quot;')}" placeholder="(92) 99999-9999, (92) 88888-8888" style="width:100%;padding:5px 8px;border:1px solid #FCD34D;border-radius:6px;font-size:11px;"/>
            </div>
            <div style="grid-column:span 2;">
              <label style="font-size:10px;color:#92400E;font-weight:600;">Endereço Google Maps (para botão "Como chegar")</label>
              <input type="text" data-st-maps="${idx}" value="${(s.mapsQuery||'').replace(/"/g,'&quot;')}" placeholder="Av. ..., 123, Manaus - AM, 69000-000 (deixe vazio se for CD/delivery)" style="width:100%;padding:5px 8px;border:1px solid #FCD34D;border-radius:6px;font-size:11px;"/>
            </div>
            <div>
              <label style="font-size:10px;color:#92400E;font-weight:600;">Badge (opcional)</label>
              <input type="text" data-st-badge="${idx}" value="${(s.badge||'').replace(/"/g,'&quot;')}" placeholder="Ex: Delivery, Nova" style="width:100%;padding:5px 8px;border:1px solid #FCD34D;border-radius:6px;font-size:11px;"/>
            </div>
            <div>
              <label style="font-size:10px;color:#92400E;font-weight:600;">Cor (hex)</label>
              <input type="text" data-st-cor="${idx}" value="${(s.cor||'#c8736a').replace(/"/g,'&quot;')}" placeholder="#c8736a" maxlength="7" style="width:100%;padding:5px 8px;border:1px solid #FCD34D;border-radius:6px;font-size:11px;font-family:monospace;"/>
            </div>
          </div>
        </div>
      `).join('');

      // Bindings — atualiza o objeto em memória a cada input
      const _bind = (sel, prop, transform = v => v) => {
        list.querySelectorAll(`[${sel}]`).forEach(el => {
          el.addEventListener('input', e => {
            const i = parseInt(e.target.getAttribute(sel));
            if (!isNaN(i) && window._ecStores[i]) window._ecStores[i][prop] = transform(e.target.value);
          });
        });
      };
      _bind('data-st-icon',     'icon');
      _bind('data-st-nome',     'nome');
      _bind('data-st-endereco', 'endereco');
      _bind('data-st-bairro',   'bairro');
      _bind('data-st-cep',      'cep');
      _bind('data-st-horario',  'horario');
      _bind('data-st-tels',     'telefones', v => v.split(',').map(x => x.trim()).filter(Boolean));
      _bind('data-st-maps',     'mapsQuery');
      _bind('data-st-badge',    'badge');
      _bind('data-st-cor',      'cor');

      list.querySelectorAll('[data-st-site]').forEach(cb => {
        cb.addEventListener('change', e => {
          const i = parseInt(e.target.getAttribute('data-st-site'));
          if (!isNaN(i) && window._ecStores[i]) window._ecStores[i].exibirNoSite = e.target.checked;
        });
      });
      list.querySelectorAll('[data-st-ret]').forEach(cb => {
        cb.addEventListener('change', e => {
          const i = parseInt(e.target.getAttribute('data-st-ret'));
          if (!isNaN(i) && window._ecStores[i]) window._ecStores[i].ativaRetirada = e.target.checked;
        });
      });
      list.querySelectorAll('[data-st-del]').forEach(b => {
        b.onclick = () => {
          const i = parseInt(b.getAttribute('data-st-del'));
          if (isNaN(i)) return;
          if (!confirm(`Remover a loja "${window._ecStores[i]?.nome || ''}"?`)) return;
          window._ecStores.splice(i, 1);
          _renderStores();
        };
      });
    };

    {const _el = document.getElementById('btn-add-store'); if (_el) _el.onclick = () => {
      const slug = 'loja-' + (Date.now() % 100000);
      window._ecStores.push({
        id: slug, nome: 'Nova loja', endereco: '', bairro: 'Manaus — AM', cep: '',
        telefones: [], horario: 'Seg a Sáb · 8h às 19h', icon: '🏪', cor: '#c8736a',
        badge: '', mapsQuery: '', exibirNoSite: true, ativaRetirada: false,
      });
      _renderStores();
    };}

    // Carregar config E-commerce
    if (document.getElementById('ec2-accepting')) {
      (async () => {
        try {
          const r = await GET('/settings/ecommerce').catch(()=>null);
          const cfg = r?.value || {};
          const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
          const setCb = (id, v) => { const el = document.getElementById(id); if (el) el.checked = v !== false; };
          // Modo sempre 'loja' (catalogo removido).
          const modeEl = document.getElementById('ec2-mode');
          if (modeEl) modeEl.value = 'loja';
          _applyMode();
          setCb('ec2-accepting', cfg.acceptingOrders);
          set('ec2-delivery-fee',   cfg.deliveryFee);
          set('ec2-free-above',     cfg.freeShippingAbove);
          set('ec2-min-order',      cfg.minOrderValue);
          set('ec2-shipping-note',  cfg.shippingNote);
          set('ec2-closed-msg',     cfg.closedMessage);
          set('ec2-wpp-order-msg',  cfg.whatsappOrderMsg);
          window._ecBlockedDates2 = Array.isArray(cfg.blockedDates) ? [...cfg.blockedDates] : [];
          _renderBlocked();
          // ── DATAS ESPECIAIS ──
          // Bug anterior: este async re-rodava sempre que o admin re-renderizava
          // a aba e SOBRESCREVIA o que a usuária acabou de adicionar localmente.
          // Fix: faz MERGE — backend é fonte, mas datas adicionadas localmente
          // (que ainda nao foram salvas) sao preservadas.
          const sh = cfg.dateSpecialHours || {};
          const sl = cfg.dateSpecialLimits || {};
          const allDates = new Set([...Object.keys(sh), ...Object.keys(sl)]);
          // Helper: garante que o registro de data tem os 4 turnos (legado
          // pode ter só 3). Comercial novo entra como inativo por default.
          const _ensureComercial = (date) => {
            const rec = sh[date] || {};
            const lim = sl[date] || {};
            return {
              hours: {
                manha:     rec.manha     || { label:'',     ativo:true  },
                tarde:     rec.tarde     || { label:'',     ativo:true  },
                noite:     rec.noite     || { label:'',     ativo:true  },
                comercial: rec.comercial || { label:'',     ativo:false },
              },
              limits: {
                manha:     Number(lim.manha     || 0),
                tarde:     Number(lim.tarde     || 0),
                noite:     Number(lim.noite     || 0),
                comercial: Number(lim.comercial || 0),
              },
            };
          };
          if (!window._ecSpecialDatesLoaded) {
            window._ecSpecialDates = {};
            for (const d of allDates) window._ecSpecialDates[d] = _ensureComercial(d);
            window._ecSpecialDatesLoaded = true;
          } else {
            if (!window._ecSpecialDates) window._ecSpecialDates = {};
            for (const d of allDates) {
              if (!window._ecSpecialDates[d]) window._ecSpecialDates[d] = _ensureComercial(d);
            }
          }
          _renderSpecialDates();
          // ── LOJAS FÍSICAS ──
          // Mesmo fix de race: so substitui na primeira carga; em re-renders, preserva edições locais.
          if (!window._ecStoresLoaded) {
            window._ecStores = Array.isArray(cfg.stores) ? cfg.stores.map(s => ({ ...s })) : [];
            if (window._ecStores.length === 0) {
              window._ecStores = [
                { id:'allegro', nome:'Allegro Mall', endereco:'Av. Torquato Tapajós, 6584 — loja 10', bairro:'Colônia Terra Nova, Manaus — AM', cep:'69093-415', telefones:['(92) 99406-4132'], horario:'Seg a Sáb · 9h às 21h', icon:'🏬', cor:'#c8736a', badge:'', mapsQuery:'Allegro Mall, Av. Torquato Tapajós, 6584, Manaus - AM', exibirNoSite:true, ativaRetirada:true },
                { id:'novo-aleixo', nome:'Novo Aleixo', endereco:'Conjunto Arco Íris — Av. João Câmara, 1492', bairro:'Novo Aleixo, Manaus — AM', cep:'69098-165', telefones:['(92) 99530-4145'], horario:'Seg a Sáb · 8h às 19h', icon:'🏪', cor:'#c8736a', badge:'', mapsQuery:'Av. João Câmara, 1492, Manaus - AM', exibirNoSite:true, ativaRetirada:true },
                { id:'cd', nome:'Centro de Distribuição', endereco:'Manaus — AM', bairro:'Atendimento delivery em toda a cidade', cep:'', telefones:['(92) 99300-2433','(92) 98125-0925'], horario:'Seg a Dom · entrega rápida', icon:'🚚', cor:'#B45309', badge:'Delivery', mapsQuery:'', exibirNoSite:true, ativaRetirada:false },
              ];
            }
            window._ecStoresLoaded = true;
          }
          _renderStores();
          // Turnos por dia da semana
          const turnoSched = cfg.turnoSchedule && typeof cfg.turnoSchedule === 'object' ? cfg.turnoSchedule : {};
          document.querySelectorAll('[data-turno-day]').forEach(cb => {
            const d = cb.dataset.turnoDay;
            const t = cb.dataset.turno;
            const turnos = Array.isArray(turnoSched[d]) ? turnoSched[d] : ['manha','tarde','noite'];
            cb.checked = turnos.includes(t);
          });
        } catch(_){}
      })();
    }
    // Mostra estado atual do modo no backend (debug)
    (async () => {
      try {
        const r = await fetch('https://florevita-backend-2-0.onrender.com/api/settings/public/ecommerce', { cache:'no-store' });
        const d = await r.json();
        const status = document.getElementById('ecommerce2-status');
        if (status) {
          status.innerHTML = `<span style="color:var(--muted);">No site agora: <strong>🛒 LOJA COMPLETA</strong></span>`;
        }
      } catch(_){}
    })();

    {const _el = document.getElementById('btn-save-ecommerce2'); if (_el) _el.onclick = async () => {
      const get = (id) => document.getElementById(id)?.value?.trim() || '';
      // Modo sempre 'loja' (catalogo removido)
      const modeR = { value: 'loja' };
      // Turnos por dia da semana (0=Dom..6=Sab)
      const turnoSchedule = { '0':[], '1':[], '2':[], '3':[], '4':[], '5':[], '6':[] };
      document.querySelectorAll('[data-turno-day]:checked').forEach(cb => {
        turnoSchedule[cb.dataset.turnoDay].push(cb.dataset.turno);
      });

      const value = {
        mode: 'loja',
        acceptingOrders: document.getElementById('ec2-accepting')?.checked !== false,
        deliveryFee: Number(get('ec2-delivery-fee')) || 0,
        freeShippingAbove: Number(get('ec2-free-above')) || 0,
        minOrderValue: Number(get('ec2-min-order')) || 0,
        shippingNote: get('ec2-shipping-note') || 'Entrega em toda Manaus.',
        closedMessage: get('ec2-closed-msg') || 'No momento estamos fechados.',
        whatsappOrderMsg: get('ec2-wpp-order-msg') || 'Olá! Tenho interesse no produto.',
        blockedDates: [...(window._ecBlockedDates2||[])],
        turnoSchedule,
        // Datas especiais — extrai hours/limits dos objetos consolidados
        dateSpecialHours: (() => {
          const out = {};
          for (const [d, cfg] of Object.entries(window._ecSpecialDates || {})) {
            if (cfg.hours) out[d] = cfg.hours;
          }
          return out;
        })(),
        dateSpecialLimits: (() => {
          const out = {};
          for (const [d, cfg] of Object.entries(window._ecSpecialDates || {})) {
            if (cfg.limits) out[d] = cfg.limits;
          }
          return out;
        })(),
        // Lojas físicas (vem do editor visual)
        stores: Array.isArray(window._ecStores) ? window._ecStores : [],
      };
      const status = document.getElementById('ecommerce2-status');
      if (status) status.textContent = 'Salvando...';
      try {
        await PUT('/settings/ecommerce', { value });
        if (status) {
          const modoLbl = value.mode === 'loja' ? '🛒 LOJA COMPLETA' : '📚 CATÁLOGO';
          status.innerHTML = `<span style="color:#15803D;">✅ Salvo como <strong>${modoLbl}</strong>! Site reflete em até 15s.</span>`;
        }
        toast(`✅ Salvo: ${value.mode === 'loja' ? 'Loja Completa' : 'Catálogo'}`);
        // Re-checa servidor apos 12s para confirmar propagacao
        setTimeout(async () => {
          try {
            const r2 = await fetch('https://florevita-backend-2-0.onrender.com/api/settings/public/ecommerce', { cache:'no-store' });
            const d2 = await r2.json();
            if (status) {
              const ok = d2.mode === value.mode;
              status.innerHTML = ok
                ? `<span style="color:#15803D;">✅ Confirmado no servidor: <strong>${d2.mode==='loja'?'🛒 LOJA':'📚 CATÁLOGO'}</strong></span>`
                : `<span style="color:#DC2626;">⚠️ Servidor ainda mostra ${d2.mode}. Aguarde mais 30s ou recarregue.</span>`;
            }
          } catch(_){}
        }, 12000);
      } catch(e) {
        if (status) { status.textContent = '❌ '+(e.message||'erro'); status.style.color = '#DC2626'; }
      }
    };}

    // Carregar Integracoes
    if (document.getElementById('int2-ga-id')) {
      (async () => {
        try {
          const r = await GET('/settings/integracoes').catch(()=>null);
          const cfg = r?.value || {};
          const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v||''; };
          set('int2-ga-id',     cfg.google?.analyticsId);
          set('int2-gtm-id',    cfg.google?.tagManagerId);
          set('int2-gads-id',   cfg.google?.adsConversionId);
          set('int2-meta-pixel',cfg.meta?.pixelId);
          set('int2-meta-token',cfg.meta?.conversionsToken);
          set('int2-mp-token',  cfg.mercadoPago?.accessToken);
          set('int2-mp-public', cfg.mercadoPago?.publicKey);
          set('int2-wpp-num',   cfg.whatsapp?.number);
          set('int2-wpp-msg',   cfg.whatsapp?.defaultMessage);
        } catch(_){}
      })();
    }
    {const _el = document.getElementById('btn-save-integracoes2'); if (_el) _el.onclick = async () => {
      const get = (id) => document.getElementById(id)?.value?.trim() || '';
      const value = {
        google: { analyticsId: get('int2-ga-id'), tagManagerId: get('int2-gtm-id'), adsConversionId: get('int2-gads-id') },
        meta: { pixelId: get('int2-meta-pixel'), conversionsToken: get('int2-meta-token') },
        mercadoPago: { accessToken: get('int2-mp-token'), publicKey: get('int2-mp-public') },
        whatsapp: { number: get('int2-wpp-num') || '5592993002433', defaultMessage: get('int2-wpp-msg') },
      };
      const status = document.getElementById('integracoes2-status');
      if (status) status.textContent = 'Salvando...';
      try {
        await PUT('/settings/integracoes', { value });
        if (status) { status.textContent = '✅ Salvo!'; status.style.color = '#15803D'; }
        toast('✅ Integrações salvas');
      } catch(e) {
        if (status) { status.textContent = '❌ '+(e.message||'erro'); status.style.color = '#DC2626'; }
      }
    };}

    // ── Categorias do Site (tab "categorias") ─────────────────────
    // Modelo ADD-only: state.cats contem apenas as cats explicitamente
    // adicionadas pelo admin. Bindings tambem precisam disparar quando
    // a lista esta vazia (pra capturar btn-cs-add).
    if (S._ecTab === 'categorias') {
      const st = window._csState;
      if (st) {
        const _findCat = (nome) => st.cats.find(c => c.nome === nome);
        const _markDirty = () => { st._dirty = true; render(); };

        // + Adicionar categoria selecionada no dropdown
        {const _el = document.getElementById('btn-cs-add'); if (_el) _el.onclick = () => {
          const sel = document.getElementById('cs-add-select');
          const nome = sel?.value;
          if (!nome) { toast('❌ Escolha uma categoria primeiro'); return; }
          if (st.cats.find(c => c.nome === nome)) return;
          st.cats.push({ nome, posicoes: ['inicial'], ordem: st.cats.length });
          _markDirty();
        };}

        // + Adicionar TODAS as categorias do sistema de uma vez
        {const _el = document.getElementById('btn-cs-add-all'); if (_el) _el.onclick = () => {
          let allCats = [];
          try { allCats = JSON.parse(localStorage.getItem('fv_categorias')||'[]'); } catch(_){}
          const catNames = allCats.map(c => typeof c === 'string' ? c : (c?.name || c?.nome || '')).filter(Boolean);
          catNames.forEach(n => {
            if (!st.cats.find(c => c.nome === n)) {
              st.cats.push({ nome: n, posicoes: ['inicial'], ordem: st.cats.length });
            }
          });
          _markDirty();
        };}

        // Chips de posição (multi-select: toggle individual por posição)
        document.querySelectorAll('[data-cs-pos]').forEach(btn => {
          btn.onclick = () => {
            const c = _findCat(btn.dataset.csPos);
            if (!c) return;
            if (!Array.isArray(c.posicoes)) c.posicoes = [];
            const v = btn.dataset.csPosVal;
            const idx = c.posicoes.indexOf(v);
            if (idx >= 0) c.posicoes.splice(idx, 1); // remove
            else c.posicoes.push(v); // adiciona
            // Garante pelo menos uma posição (senão fica órfã)
            if (c.posicoes.length === 0) c.posicoes = ['inicial'];
            _markDirty();
          };
        });

        // Mover acima/abaixo
        const _move = (nome, dir) => {
          const idx = st.cats.findIndex(c => c.nome === nome);
          const t = idx + dir;
          if (idx < 0 || t < 0 || t >= st.cats.length) return;
          [st.cats[idx], st.cats[t]] = [st.cats[t], st.cats[idx]];
          st.cats.forEach((c, i) => { c.ordem = i; });
          _markDirty();
        };
        document.querySelectorAll('[data-cs-move-up]').forEach(b => {
          b.onclick = () => _move(b.dataset.csMoveUp, -1);
        });
        document.querySelectorAll('[data-cs-move-down]').forEach(b => {
          b.onclick = () => _move(b.dataset.csMoveDown, 1);
        });

        // 🗑️ Remover do site (NÃO apaga do sistema)
        document.querySelectorAll('[data-cs-rm]').forEach(b => {
          b.onclick = () => {
            const nome = b.dataset.csRm;
            const i = st.cats.findIndex(c => c.nome === nome);
            if (i >= 0) {
              st.cats.splice(i, 1);
              st.cats.forEach((c, j) => { c.ordem = j; });
              _markDirty();
            }
          };
        });

      // Descartar alterações
      {const _el = document.getElementById('btn-cs-descartar'); if (_el) _el.onclick = () => {
        window._csState = null;
        render();
      };}

      // 💾 Salvar tudo (PUT atômico)
      {const _el = document.getElementById('btn-cs-salvar'); if (_el) _el.onclick = async () => {
        const status = document.getElementById('cs-status');
        if (status) { status.textContent = '💾 Salvando...'; status.style.color = '#1E40AF'; }
        try {
          // Reatribui ordem sequencial para garantir consistência
          st.cats.forEach((c, i) => { c.ordem = i; });
          // Monta map { nome: { posicoes[], ordem, icone } }
          // Mantém também 'posicao' (string) por compatibilidade com leitores antigos do site
          // Lê icone das categorias do sistema pra enviar pro site
          let allCatsForIcone = [];
          try { allCatsForIcone = JSON.parse(localStorage.getItem('fv_categorias')||'[]'); } catch(_){}
          const iconeBy = {};
          allCatsForIcone.forEach(c => {
            if (c && typeof c === 'object' && c.name && c.icone) iconeBy[c.name] = c.icone;
          });
          const categoriasSite = {};
          st.cats.forEach(c => {
            const posicoes = Array.isArray(c.posicoes) ? c.posicoes : [];
            categoriasSite[c.nome] = {
              ativo: true, // sempre true (UX add-only — se tá na lista, tá ativo)
              posicoes,
              posicao: posicoes[0] || 'inicial', // fallback compat
              ordem: c.ordem,
              icone: iconeBy[c.nome] || c.icone || '',
            };
          });
          // GET → merge → PUT (preserva outros campos do cfg)
          // IMPORTANTE: req tem { _id, key, value, ... } — pega r.value
          // como base. Se vier undefined (notFound), comeca vazio.
          const r = await GET('/settings/ecommerce').catch(()=>null);
          const cfg = (r && r.value && typeof r.value === 'object') ? r.value : {};
          cfg.categoriasSite = categoriasSite;
          await PUT('/settings/ecommerce', { value: cfg });
          // Atualiza tambem o localStorage do ecommerce.js pra que outros
          // saves (saveEcCfgSync) leiam ja com as categorias atualizadas
          // e nao sobrescrevam com vazio.
          try {
            const ls = JSON.parse(localStorage.getItem('fv_ec_cfg') || '{}');
            ls.categoriasSite = categoriasSite;
            localStorage.setItem('fv_ec_cfg', JSON.stringify(ls));
          } catch(_) {}

          // Verifica propagação no endpoint público
          if (status) status.textContent = '✅ Salvo! Verificando propagação no site...';
          setTimeout(async () => {
            try {
              const r2 = await fetch('https://florevita-backend-2-0.onrender.com/api/settings/public/ecommerce', { cache:'no-store' });
              const d2 = await r2.json();
              const ok = d2 && d2.categoriasSite && Object.keys(d2.categoriasSite).length === st.cats.length;
              if (status) {
                status.style.color = '#15803D';
                status.textContent = ok
                  ? `✅ Publicado! ${st.cats.filter(c=>c.ativo).length} categoria(s) ativa(s) no site.`
                  : '✅ Salvo (servidor pode levar 30s pra propagar).';
              }
            } catch(_) {
              if (status) { status.textContent = '✅ Salvo localmente.'; status.style.color = '#15803D'; }
            }
          }, 1500);

          st._dirty = false;
          toast('✅ Categorias publicadas no site!');
        } catch(e) {
          if (status) { status.textContent = '❌ ' + (e.message||'erro'); status.style.color = '#DC2626'; }
          toast('❌ Erro ao salvar: ' + (e.message||'erro'));
        }
      };}
      } // fim if(st)
    } // fim if (S._ecTab === 'categorias')

    // ── ANALYTICS REAL-TIME (aba 📊 Analytics) ─────────────────
    if (S._ecTab === 'analytics') {
      const renderRealtime = (d) => {
        const grid = document.getElementById('ec-realtime-grid');
        if (!grid || !d) return;
        const fmt = n => (n||0).toLocaleString('pt-BR');
        const _fmtVar = (a, b) => {
          if (!b) return a > 0 ? '+∞%' : '0%';
          const p = ((a-b)/b)*100;
          return (p>=0?'+':'') + p.toFixed(1) + '%';
        };
        const corVar = (a, b) => a >= b ? '#15803D' : '#991B1B';
        const fontesIcons = { google:'🔍', social:'📱', whatsapp:'💬', search:'🔎', referral:'🔗', direct:'🌐', facebook:'📘', instagram:'📷' };
        const devices = d.deviceBreakdown || [];
        const totalDevices = devices.reduce((s,x)=>s+(x.count||0),0) || 1;
        const onlineColor = d.onlineNow > 10 ? '#15803D' : d.onlineNow > 0 ? '#9F1239' : '#94A3B8';

        // Pega nomes dos produtos pelo ID (busca em S.products)
        const _prodById = (id) => {
          const p = (S.products||[]).find(x => String(x._id) === String(id));
          return p ? (p.name || p.nome || id) : 'Produto ' + String(id).slice(-6);
        };

        grid.innerHTML = `
          <!-- KPIs principais -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:14px;">
            <!-- AGORA -->
            <div style="background:#fff;border:2px solid ${onlineColor};border-radius:12px;padding:14px;text-align:center;position:relative;overflow:hidden;">
              ${d.onlineNow>0?`<div style="position:absolute;top:8px;right:8px;width:8px;height:8px;background:#15803D;border-radius:50%;animation:fv-pulse 2s infinite;"></div>`:''}
              <div style="font-size:10px;color:#475569;text-transform:uppercase;letter-spacing:1px;font-weight:700;">🟢 AGORA</div>
              <div style="font-size:32px;font-weight:900;color:${onlineColor};line-height:1;margin-top:6px;">${fmt(d.onlineNow)}</div>
              <div style="font-size:11px;color:var(--muted);margin-top:4px;">${d.onlineNow===1?'visitante online':'visitantes online'}</div>
              ${d.onlineLastMin > 0 ? `<div style="font-size:9px;color:#15803D;margin-top:3px;font-weight:700;">⚡ ${d.onlineLastMin} ativo${d.onlineLastMin>1?'s':''} no último min</div>` : ''}
            </div>
            <!-- HOJE -->
            <div style="background:linear-gradient(135deg,#FAE8E6,#fff);border:1px solid #FCD9D2;border-radius:12px;padding:14px;">
              <div style="font-size:10px;color:#9F1239;text-transform:uppercase;letter-spacing:1px;font-weight:700;">VISITAS HOJE</div>
              <div style="font-size:24px;font-weight:800;color:#9F1239;margin-top:4px;line-height:1;">${fmt(d.viewsToday)}</div>
              <div style="font-size:10px;color:var(--muted);margin-top:3px;">
                <strong>${fmt(d.uniqueVisitorsToday)}</strong> visitantes únicos
              </div>
              <div style="font-size:10px;color:${corVar(d.viewsToday, d.viewsYesterday)};font-weight:700;margin-top:3px;">
                ${_fmtVar(d.viewsToday, d.viewsYesterday)} vs ontem
              </div>
            </div>
            <!-- 7 DIAS -->
            <div style="background:linear-gradient(135deg,#DBEAFE,#fff);border:1px solid #93C5FD;border-radius:12px;padding:14px;">
              <div style="font-size:10px;color:#1E40AF;text-transform:uppercase;letter-spacing:1px;font-weight:700;">ÚLTIMOS 7 DIAS</div>
              <div style="font-size:24px;font-weight:800;color:#1E3A8A;margin-top:4px;line-height:1;">${fmt(d.views7d)}</div>
              <div style="font-size:10px;color:var(--muted);margin-top:3px;">
                <strong>${fmt(d.uniqueVisitors7d)}</strong> únicos
              </div>
            </div>
            <!-- 30 DIAS -->
            <div style="background:linear-gradient(135deg,#DCFCE7,#fff);border:1px solid #86EFAC;border-radius:12px;padding:14px;">
              <div style="font-size:10px;color:#166534;text-transform:uppercase;letter-spacing:1px;font-weight:700;">ÚLTIMOS 30 DIAS</div>
              <div style="font-size:24px;font-weight:800;color:#14532D;margin-top:4px;line-height:1;">${fmt(d.views30d)}</div>
              <div style="font-size:10px;color:var(--muted);margin-top:3px;">
                <strong>${fmt(d.uniqueVisitors30d)}</strong> únicos
              </div>
            </div>
          </div>

          <!-- Top páginas + fontes + dispositivos -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;">
            <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:14px;">
              <div style="font-weight:700;font-size:13px;margin-bottom:10px;">📄 Páginas mais visitadas (7d)</div>
              ${(d.topPages||[]).length === 0
                ? `<div style="font-size:12px;color:var(--muted);font-style:italic;">Aguardando primeiros acessos…</div>`
                : (d.topPages||[]).map((p,i) => {
                    const max = d.topPages[0].views;
                    const pct = Math.round((p.views/max)*100);
                    const pathShort = p.path.length > 40 ? p.path.slice(0,38)+'…' : p.path;
                    return `<div style="margin-bottom:7px;">
                      <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px;">
                        <span style="color:#1E293B;font-family:Monaco,monospace;">${pathShort||'/'}</span>
                        <strong style="color:#9F1239;">${fmt(p.views)} · ${fmt(p.uniqueVisitors)} únicos</strong>
                      </div>
                      <div style="background:#F1F5F9;height:5px;border-radius:3px;overflow:hidden;">
                        <div style="background:linear-gradient(90deg,#C8736A,#9F1239);height:100%;width:${pct}%;"></div>
                      </div>
                    </div>`;
                  }).join('')}
            </div>
            <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:14px;">
              <div style="font-weight:700;font-size:13px;margin-bottom:10px;">🌍 Fontes de tráfego (7d)</div>
              ${(d.topSources||[]).length === 0
                ? `<div style="font-size:12px;color:var(--muted);font-style:italic;">Sem dados ainda.</div>`
                : (d.topSources||[]).map(s => {
                    const total = d.views7d || 1;
                    const pct = Math.round((s.visits/total)*100);
                    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:12px;">
                      <span style="font-size:14px;">${fontesIcons[s.source]||'🔗'}</span>
                      <span style="flex:1;color:#1E293B;text-transform:capitalize;">${s.source}</span>
                      <div style="flex:2;background:#F1F5F9;height:6px;border-radius:3px;overflow:hidden;">
                        <div style="background:#3B82F6;height:100%;width:${pct}%;"></div>
                      </div>
                      <strong style="min-width:64px;text-align:right;font-size:11px;">${fmt(s.visits)} (${pct}%)</strong>
                    </div>`;
                  }).join('')}
            </div>
          </div>

          <!-- Devices + Produtos mais vistos -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-top:12px;">
            <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:14px;">
              <div style="font-weight:700;font-size:13px;margin-bottom:10px;">📱 Dispositivos (7d)</div>
              ${devices.length === 0
                ? `<div style="font-size:12px;color:var(--muted);font-style:italic;">Sem dados.</div>`
                : devices.map(dev => {
                    const pct = Math.round((dev.count/totalDevices)*100);
                    const icon = dev.device==='mobile'?'📱':dev.device==='tablet'?'📋':'💻';
                    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:12px;">
                      <span style="font-size:14px;">${icon}</span>
                      <span style="flex:1;color:#1E293B;text-transform:capitalize;">${dev.device}</span>
                      <strong style="color:#9F1239;">${fmt(dev.count)} (${pct}%)</strong>
                    </div>`;
                  }).join('')}
            </div>
            <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:14px;">
              <div style="font-weight:700;font-size:13px;margin-bottom:10px;">🏆 Produtos mais vistos (7d)</div>
              ${(d.topProducts||[]).length === 0
                ? `<div style="font-size:12px;color:var(--muted);font-style:italic;">Sem produtos visualizados ainda.</div>`
                : (d.topProducts||[]).map((p,i) => {
                    const medals = ['🥇','🥈','🥉','4️⃣','5️⃣'];
                    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:12px;">
                      <span style="font-size:14px;">${medals[i]}</span>
                      <span style="flex:1;color:#1E293B;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_prodById(p.productId)}</span>
                      <strong style="color:#9F1239;min-width:48px;text-align:right;">${fmt(p.views)} views</strong>
                    </div>`;
                  }).join('')}
            </div>
          </div>

          <div style="text-align:center;font-size:10px;color:var(--muted);margin-top:14px;">
            Atualizado às ${new Date(d.generatedAt).toLocaleTimeString('pt-BR')} · Próxima atualização em 15s
          </div>
          <style>@keyframes fv-pulse { 0%,100% { opacity:1; } 50% { opacity:.3; } }</style>
        `;
      };

      const loadRealtime = async () => {
        try {
          const r = await GET('/analytics/summary');
          renderRealtime(r);
        } catch (e) {
          const grid = document.getElementById('ec-realtime-grid');
          if (grid) grid.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted);font-size:12px;">⚠️ Erro ao carregar: ${e.message||'sem conexão'}.<br/>Aguardando primeiros visitantes ou verifique se o tracker do site está ativo.</div>`;
        }
      };

      // Carrega imediatamente + recarrega a cada 15s
      loadRealtime();
      if (window._ecAnalyticsTimer) clearInterval(window._ecAnalyticsTimer);
      window._ecAnalyticsTimer = setInterval(() => {
        if (S._ecTab === 'analytics' && S.page === 'ecommerce') loadRealtime();
        else { clearInterval(window._ecAnalyticsTimer); window._ecAnalyticsTimer = null; }
      }, 15000);

      const btn = document.getElementById('btn-rt-refresh');
      if (btn) btn.onclick = loadRealtime;
    }
  }

  // ── Colaboradores ─────────────────────────────────────────────
  if(S.page==='colaboradores'){
    // Busca com debounce 300ms + foco preservado (evita perder cursor ao digitar)
    {
      const _si = document.getElementById('colab-search');
      if (_si) {
        let _searchTimer = null;
        _si.addEventListener('input', e => {
          S._colabSearch = e.target.value;
          clearTimeout(_searchTimer);
          _searchTimer = setTimeout(() => {
            render();
            setTimeout(() => {
              const el = document.getElementById('colab-search');
              if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
            }, 10);
          }, 300);
        });
        _si.addEventListener('keydown', e => {
          if (e.key === 'Escape') { S._colabSearch = ''; render(); }
          if (e.key === 'Enter')  { clearTimeout(_searchTimer); render(); }
        });
      }
    }
    document.querySelectorAll('[data-sync-colab]').forEach(b=>{b.onclick=()=>syncColabToBackend(b.dataset.syncColab);});
    {const _el=document.getElementById('btn-sync-all-colabs');if(_el)_el.onclick=syncAllColabs;}
  }
}

// Stub for showFiscalModal (requires backend fiscal)
function showFiscalModal(id, type){
  toast('📄 '+type+' — Funcionalidade requer backend fiscal configurado');
}

// ── WINDOW ASSIGNMENTS ──────────────────────────────────────────
// Make functions available for inline onclick handlers in templates
window.render = render;
window.setPage = setPage;

// ── Modal de operação sensível: motivo (opcional) + senha configurável ──
// Reutilizado no CANCELAMENTO (com motivo) e na APROVAÇÃO MANUAL (só senha).
// A senha vem de fv_config.senhaCancelamento (definida por admin/gerente em
// Config → Sistema). Se não houver senha configurada, a exigência é ignorada
// (só o motivo continua obrigatório quando pedirMotivo=true).
// Retorna Promise: { ok:true, motivo } ao confirmar, ou null se cancelar.
function pedirSenhaOperacao({ titulo='Confirmar operação', subtitulo='', pedirMotivo=false, corHeader='#DC2626' } = {}){
  return new Promise(resolve => {
    const MOTIVOS = ['Cliente desistiu','Endereço/dados incorretos','Pedido duplicado','Pagamento não confirmado','Erro de lançamento','Produto indisponível/sem estoque','Cliente não encontrado','Outro'];
    let senhaCfg = '';
    try { senhaCfg = String(JSON.parse(localStorage.getItem('fv_config')||'{}').senhaCancelamento || '').trim(); } catch(_){ senhaCfg = ''; }

    // IMPORTANTE: NAO usa S._modal/render() — anexa direto ao body pra NAO
    // destruir o modal que estiver aberto por baixo (ex.: modal de edicao,
    // cujo formulario ainda sera lido apos a confirmacao).
    const overlay = document.createElement('div');
    overlay.className = 'mo';
    overlay.style.zIndex = '10060';
    overlay.innerHTML = `
  <div class="mo-box" style="max-width:440px;">
    <div style="background:${corHeader};color:#fff;padding:14px 18px;margin:-20px -20px 16px;border-radius:14px 14px 0 0;">
      <div style="font-weight:800;font-size:16px;">${esc(titulo)}</div>
      ${subtitulo?`<div style="font-size:11px;opacity:.9;margin-top:2px;">${esc(subtitulo)}</div>`:''}
    </div>
    ${pedirMotivo?`
      <div class="fg"><label class="fl">Motivo *</label>
        <select class="fi" id="op-motivo">
          <option value="">— selecione —</option>
          ${MOTIVOS.map(m=>`<option value="${esc(m)}">${esc(m)}</option>`).join('')}
        </select>
      </div>
      <div class="fg"><label class="fl">Detalhes (opcional)</label>
        <input class="fi" id="op-detalhes" placeholder="complemento do motivo"/>
      </div>
    `:''}
    ${senhaCfg?`
      <div class="fg"><label class="fl">Senha 🔒 *</label>
        <input class="fi" id="op-senha" type="password" placeholder="senha de operações" autocomplete="off"/>
      </div>
    `:`<div style="font-size:11px;color:#92400E;background:#FEF3C7;border:1px solid #FCD34D;border-radius:8px;padding:8px 10px;margin-bottom:12px;">⚠️ Nenhuma senha configurada — a exigência de senha está desativada. Configure em <strong>Configurações → Sistema</strong>.</div>`}
    <div id="op-erro" style="color:#B91C1C;font-size:12px;margin-bottom:8px;min-height:14px;"></div>
    <div style="display:flex;gap:8px;">
      <button class="btn btn-ghost" id="op-cancelar" style="flex:1;">Cancelar</button>
      <button class="btn btn-primary" id="op-confirmar" style="flex:2;background:${corHeader};">Confirmar</button>
    </div>
  </div>`;

    let done = false;
    const fechar = (val) => { if(done) return; done = true; try{ overlay.remove(); }catch(_){}; resolve(val); };
    overlay.addEventListener('click', e => { if(e.target===overlay) fechar(null); });
    document.body.appendChild(overlay);

    const box = overlay.querySelector('.mo-box');
    box.addEventListener('click', e => e.stopPropagation());
    overlay.querySelector('#op-cancelar')?.addEventListener('click', ()=>fechar(null));
    overlay.querySelector('#op-confirmar')?.addEventListener('click', ()=>{
      const erro = overlay.querySelector('#op-erro');
      let motivo = '';
      if(pedirMotivo){
        const m = overlay.querySelector('#op-motivo')?.value || '';
        if(!m){ if(erro) erro.textContent='❌ Selecione o motivo.'; return; }
        const det = (overlay.querySelector('#op-detalhes')?.value||'').trim();
        motivo = det ? `${m} — ${det}` : m;
      }
      if(senhaCfg){
        const s = (overlay.querySelector('#op-senha')?.value||'').trim();
        if(s !== senhaCfg){ if(erro) erro.textContent='❌ Senha incorreta.'; return; }
      }
      fechar({ ok:true, motivo });
    });
    overlay.querySelector('#op-senha')?.addEventListener('keydown', e=>{ if(e.key==='Enter') overlay.querySelector('#op-confirmar')?.click(); });
    (overlay.querySelector('#op-motivo') || overlay.querySelector('#op-senha'))?.focus();
  });
}
window.pedirSenhaOperacao = pedirSenhaOperacao;

// Formas de pagamento / canais que NAO exigem senha pra aprovar manualmente,
// por QUALQUER funcionaria e de QUALQUER unidade (Marcia, out/2026):
//   Bemol, Giuliana, iFood e venda Balcão.
// As DEMAIS formas (Pix, Cartão, Link, Dinheiro, Pagar na Entrega...) seguem
// exigindo a senha de admin/gerente. Checa tanto a FORMA DE PAGAMENTO
// (o.payment) quanto o CANAL (source/type) — Giuliana/iFood às vezes vêm como
// forma de pagamento, às vezes como canal.
window.canalIsentoSenha = (o) => {
  const src  = String(o?.source || '').toLowerCase();
  const tipo = String(o?.type || o?.tipo || '').toLowerCase();
  const pay  = String(o?.payment || o?.paymentMethod || o?.formaPagamento || '').toLowerCase();
  if (src.includes('ifood') || pay.includes('ifood')) return true;   // iFood
  if (src.includes('giuli') || pay.includes('giuli')) return true;   // Giuliana
  if (pay.includes('bemol')) return true;                            // Bemol
  if (tipo.includes('balc') || src.includes('balc')) return true;    // Balcão
  return false;
};
// Porta única de aprovação manual de pagamento. Retorna true se pode prosseguir.
// Canais isentos passam direto. Gerência: senha. Atendente: forma + comprovante
// (devolve os campos para gravar no pedido) — Marcia 17/dez.
window.aprovarComSenha = async (o, opts = {}) => {
  if (window.canalIsentoSenha(o)) return true;
  if (!ehGerencia()) {
    const fr = await import('./services/formaRecebimento.js');
    return (await fr.aprovarComComprovante(o || {}, opts)) || false;
  }
  const r = await window.pedirSenhaOperacao({
    titulo: opts.titulo || '✅ Aprovar pagamento',
    subtitulo: opts.subtitulo || 'Confirme a senha para aprovar manualmente',
    pedirMotivo: false,
    corHeader: '#16A34A',
  });
  return !!r;
};
// Atalho rápido de relatório (topbar admin/gerente): abre o modal já com o
// período escolhido (Hoje/Ontem/Datas), onde ela marca quais seções entram
// no PDF (seleção lembrada). O modal busca os pedidos e gera o recibo.
window.relRapido = (periodo) => {
  document.querySelectorAll('details.rel-quick[open]').forEach(d => d.removeAttribute('open'));
  showReciboPeriodoModal(periodo || 'hoje');
};
window.toast = toast;
window.abrirComprovantes = abrirComprovantes;
window.logout = logout;
window.showClientModal = showClientModal;
window.saveClient = saveClient;
window.deleteClient = deleteClient;
window.repeatOrder = repeatOrder;
window.showOrderViewModal = showOrderViewModal;
window.showEditOrderModal = showEditOrderModal;
window.advanceOrder = advanceOrder;
window.printCard = printCard;
window.printLabel = printLabel;
window.printComanda = printComanda;
window.showConfirmDeliveryModal = showConfirmDeliveryModal;
window.showReentregaModal = showReentregaModal;
window.showColabModal = showColabModal;
window.deleteColab = deleteColab;
window.syncColabToBackend = syncColabToBackend;
window.syncAllColabs = syncAllColabs;
window.showNewUserModal = showNewUserModal;
window.showEditUserModal = showEditUserModal;
window.saveUser = saveUser;
window.deleteUser = deleteUser;
window.confirmDeleteUser = confirmDeleteUser;
window.toggleUserActive = toggleUserActive;
window.toggleUser = toggleUserActive;
window.showNewProductModal = showNewProductModal;
window.deleteProduct = deleteProduct;
window.showProductStockModal = showProductStockModal;
window.showStockModal = showStockModal;
window.showTransferModal = showTransferModal;
window.showFinModal = showFinModal;
window.showFiscalModal = showFiscalModal;
window.showFullImg = showFullImg;
window.finalizePDV = finalizePDV;
window.salvarRascunhoPDV = salvarRascunhoPDV;
window.carregarRascunhoPDV = carregarRascunhoPDV;
window.descartarRascunhoPDV = descartarRascunhoPDV;
window.togglePdvQuickBalcao = togglePdvQuickBalcao;
window.doAutoBackup = doAutoBackup;
window.downloadBackup = downloadBackup;
window.restoreBackup = restoreBackup;
window.showAddDataEspecialModal = showAddDataEspecialModal;
window.getDatasEspeciais = getDatasEspeciais;
window.saveDatasEspeciais = saveDatasEspeciais;
window.saveProduct = saveProduct;
window.S = S;
window.PDV = PDV;
window.DELIVERY_FEES = DELIVERY_FEES;
window.saveDeliveryFees = saveDeliveryFees;
window.$c = $c;
window.can = can;

// ── INIT ────────────────────────────────────────────────────────
async function init(){
  try{
  // ── CLEANUP PREVENTIVO: se localStorage > 4MB, limpa caches descartavies
  // antes que o navegador estoure o quota (~5-10MB de limite por dominio).
  // Resolve o erro 'QuotaExceededError ao Setting fv_notif_logs'.
  try {
    const { preemptiveCheck } = await import('./utils/safeStorage.js');
    preemptiveCheck();
  } catch(_) {}

  // ── LIMPA DADOS LOCAIS NA PRIMEIRA VEZ (instalação limpa) ──
  const VERSAO = 'florevita-v2-clean-2026';
  if(localStorage.getItem('fv_versao') !== VERSAO){
    const keepKeys = ['fv_versao','fv_machine_id'];
    Object.keys(localStorage).forEach(k=>{ if(!keepKeys.includes(k)) localStorage.removeItem(k); });
    localStorage.setItem('fv_versao', VERSAO);
    console.log('[init] ✅ Sistema iniciado limpo (versão '+VERSAO+')');
  }

  S.financialEntries = JSON.parse(localStorage.getItem('fv_financial')||'[]');

  // (módulo de licença/trial completamente removido em 15/05/2026)

  // ── Remove qualquer Service Worker antigo que possa interferir ──────
  if('serviceWorker' in navigator){
    navigator.serviceWorker.getRegistrations().then(regs=>{
      regs.forEach(reg=>{
        if(reg.scope && !reg.scope.includes('app-entregador')){
          reg.unregister().then(()=>console.log('[SW] Removido SW antigo:', reg.scope));
        }
      });
    }).catch(()=>{});
  }

  seedColaboradores();

  // Carrega branding do backend. Render (free tier) pode levar até 60s para
  // acordar — aplicamos o cache local imediatamente e atualizamos quando
  // o servidor responder (sem bloquear a tela inicial).
  try{
    const { applyFaviconFromConfig, loadPublicBranding } = await import('./pages/config.js');
    applyFaviconFromConfig(); // cache local → instantâneo
    // Dispara o load em background; quando terminar, re-renderiza
    loadPublicBranding().then(() => {
      console.log('[init] Branding sincronizado com servidor. fv_config:',
        (()=>{ const c = JSON.parse(localStorage.getItem('fv_config')||'{}'); return {hasLogo:!!c.loginLogo,hasFavicon:!!c.favicon}; })());
      try{ render(); applyFaviconFromConfig(); }catch(_){}
    });
  }catch(e){ console.warn('[init] branding erro:', e); }

  // ── Limpa cache velho automaticamente na inicialização ────────
  try{
    const raw = localStorage.getItem('fv_data_cache');
    if(raw){
      const cache = JSON.parse(raw);
      const ageMin = (Date.now()-(cache.savedAt||0))/60000;
      if(ageMin > 120){
        localStorage.removeItem('fv_data_cache');
        console.log('[init] Cache expirado removido ('+Math.round(ageMin)+'min)');
      }
    }
  }catch(e){}

  // ── QR Code de entrega: escanear dá baixa automática ──────────
  const urlParams = new URLSearchParams(window.location.search);
  const deliverOrderId = urlParams.get('deliver');
  if(deliverOrderId){
    window.history.replaceState({}, '', window.location.pathname);
    S._pendingDeliveryQR = deliverOrderId;
  }

  // ── URL routing: botão voltar do navegador ──────────────────
  window.addEventListener('popstate', e=>{
    const page = e.state?.page || getPageFromURL() || 'dashboard';
    if(S.user && page !== S.page){
      setPage(page, false); // false = não fazer pushState de novo
    }
  });

  // ── Defesa global: dentro de modais (.mo) o Enter NAO submete form
  // automaticamente (em <textarea> permite quebra de linha normal).
  // Antes: pressionar Enter num input dentro de modal podia clicar no
  // primeiro botao da pagina (incluindo botoes que fechavam o modal).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const t = e.target;
    if (!t || !t.closest) return;
    // Se esta dentro de modal e nao e textarea/button → previne submit acidental
    if (t.closest('.mo') && t.tagName !== 'TEXTAREA' && t.tagName !== 'BUTTON') {
      // Permite Enter funcional em selects (abre opcoes)
      if (t.tagName === 'SELECT') return;
      e.preventDefault();
    }
  }, true);

  // ── Wake-up ping: acorda o Render antes do login ──────────────
  fetch(API+'/health', {method:'GET', signal:AbortSignal.timeout(5000)}).catch(()=>{});

  if(loadSession()){
    // 1. Mostra cache imediatamente (< 100ms)
    loadCachedData();
    // Ler página da URL (ex: /pedidos → page='pedidos')
    const urlPage = getPageFromURL();
    if(urlPage) S.page = urlPage;
    if(_isEntregador()) S.page='entregador';
    // Atualizar URL para refletir a página atual
    const slug = S.page === 'config' ? 'configuracoes' : S.page;
    history.replaceState({page:S.page}, '', '/'+slug);
    S.loading = false;
    render();              // user sees UI immediately (com cache)
    // Check de acesso fora do horario (20:30-06:30 Manaus) — pra colabs
    // que NAO sao admin/gerente/entregador. Pede justificativa + registra
    // em AuditLog (module='off_hours') pra admin visualizar no relatorio.
    setTimeout(() => { try { checkOffHoursAccess(); } catch(_){} }, 500);
    // 2. Revalida permissões AGORA no backend (sem esperar — UI já renderizou)
    refreshUserFromBackend(true).catch(()=>{});
    // 3. Busca dados frescos em background — NÃO espera
    loadData();            // não-bloqueante: fase crítica + background interno
    // Taxas de entrega: sincroniza do backend (evita sumir em outro dispositivo)
    import('./services/deliveryFeesSync.js').then(m => {
      if(m.loadDeliveryFeesFromBackend) m.loadDeliveryFeesFromBackend().catch(()=>{});
    }).catch(()=>{});
    startPolling(5000);
    startAutoBackup();
    startPermissionPolling();  // revalida permissões a cada 60s
    startAdmIdleWatchdog();    // auto-logout 10min para ADM (no-op se nao admin)
    // Idle watcher (7min sem atividade -> avisa pra atualizar pagina)
    import('./services/colabAlerts.js').then(m => m.startIdleWatcher?.()).catch(()=>{});
    // Avisos & Comunicados — popup automatico pra usuario logado
    import('./services/avisoPopup.js').then(m => m.startAvisosPopup?.()).catch(()=>{});
    // Polling do banner system-wide (avisos pras colabs) — 30s
    const checkSysAlert = () => {
      fetch('https://florevita-backend-2-0.onrender.com/api/settings/public/system-alert', { cache: 'no-store' })
        .then(r => r.json())
        .then(d => {
          const prev = JSON.stringify(S._systemAlert||{});
          S._systemAlert = d;
          if (JSON.stringify(d) !== prev) render();
        }).catch(()=>{});
    };
    checkSysAlert();
    setInterval(checkSysAlert, 30000);
    // Chat interno (Socket.IO) — todos os funcionarios com login
    // Chat interno DESATIVADO — pedido da usuaria (15/05/2026).
    // import('./components/chatPanel.js').then(m => m.initChat?.()).catch(()=>{});
    // Sincroniza relogio com o servidor (corrige devices com hora/fuso errado)
    // Critico para o modulo Ponto Eletronico.
    import('./services/serverClock.js').then(m => m.syncServerClock()).catch(()=>{});
    // Alertas de pagamento pendente (canto da tela) — religados (Marcia 03/dez);
    // admin/gerente têm "Fechar todas".
    // Marcia (08/dez): DESLIGADOS — a aba Recuperação (10 min) substitui esses avisos.
    // import('./services/paymentAlerts.js').then(m => m.startPaymentAlerts?.()).catch(()=>{});
    // ✅ Pagamento aprovado: aviso com o número do cliente e a mensagem de confirmação (Marcia 03/dez)
    import('./services/pagamentoAprovadoAlert.js').then(m => m.startPagamentoAprovado?.()).catch(()=>{});
    // Real-time: SSE para sincronizacao automatica entre maquinas
    // (elimina F5 manual quando outra unidade lanca/atualiza pedido).
    import('./services/realtime.js').then(m => m.startRealtime?.()).catch(()=>{});
    // ⚡ Metas Relâmpago — card flutuante em tempo real (Programa Estrelas).
    import('./services/relampagoWidget.js').then(m => m.startRelampagoWidget?.()).catch(()=>{});
    // 🎯 Aviso "falta pouco" das missões no canto da tela (Marcia 25/nov)
    import('./services/missaoNudge.js').then(m => m.startMissaoNudge?.()).catch(()=>{});
    // ⭐ Sexta: lembrete de pagar as Estrelas e definir a próxima semana (Marcia 02/dez)
    import('./services/lembreteEstrelas.js').then(m => m.startLembreteEstrelas?.()).catch(()=>{});
    // ⚡ Entrega Express liberada/pausada (aviso no canto + selo no PDV)
    import('./services/expressStatus.js').then(m => m.startExpressStatus?.()).catch(()=>{});


    // ── Ponto: lembretes de horário ──────────────────────────
    import('./pages/ponto.js').then(m => {
      if(m.startPontoReminder) m.startPontoReminder();
    }).catch(()=>{});

    // ── Caixa: lembrete insistente de abertura (a partir das 9h) ──
    import('./services/caixaGuard.js').then(m => {
      if(m.startCaixaAberturaReminder) m.startCaixaAberturaReminder();
    }).catch(()=>{});

    // ── Estrelas: aviso do dia de pagar o bônus (gerente e admin, 1x por dia) ──
    setTimeout(() => {
      import('./pages/campanha.js').then(m => m.avisoPagamentoEstrelas?.(S.user)).catch(()=>{});
    }, 8000);

    // ── Alerta sonoro de retirada HOJE (só unidade Novo Aleixo) ────
    // Destrava o áudio no primeiro toque — navegador bloqueia som antes
    // de qualquer gesto do usuário.
    import('./services/pickupAlert.js').then(m => {
      if(m.initPickupAlertAudio) m.initPickupAlertAudio();
    }).catch(()=>{});

    // ── Processa QR de entrega após dados carregarem ──────────────
    if(S._pendingDeliveryQR){
      const qrOrderId = S._pendingDeliveryQR;
      S._pendingDeliveryQR = null;
      setTimeout(()=>confirmDeliveryByQR(qrOrderId), 600);
    }

    // ── Mensagem motivacional ──────────────────────────────────
    setTimeout(()=>{
      showMensagemMotivacional(S.user?.name, S.user?._id).catch(()=>{});
    }, 1500);
  }
  render();
  }catch(e){
    console.error('Erro na inicialização:', e);
    const root=document.getElementById('root');
    if(root) root.innerHTML=`
    <div style="padding:40px;text-align:center;font-family:sans-serif;max-width:600px;margin:80px auto;">
      <div style="font-size:48px;margin-bottom:16px">🌸</div>
      <h2 style="color:#8B2252;margin-bottom:8px">Laços Eternos</h2>
      <p style="color:#c0392b;margin-bottom:16px;font-weight:500">Erro ao inicializar o sistema</p>
      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:16px;text-align:left;margin-bottom:16px;">
        <code style="font-size:12px;color:#991b1b;word-break:break-all">${e.message}</code>
      </div>
      <button onclick="localStorage.clear();location.reload()"
        style="background:#8B2252;color:#fff;border:none;padding:12px 28px;border-radius:8px;font-size:14px;cursor:pointer;margin-right:8px">
        🔄 Limpar cache e recarregar
      </button>
      <button onclick="location.reload()"
        style="background:#f3f4f6;color:#374151;border:1px solid #d1d5db;padding:12px 20px;border-radius:8px;font-size:14px;cursor:pointer">
        ↩ Só recarregar
      </button>
    </div>`;
  }
}
init();

// ── EVENT DELEGATION GLOBAL ─────────────────────────────────────
// Bindings que sobrevivem a re-renders (handler unico no document).
// Marcia (20/05): tab switch dentro do modal de Visualizar Pedido nao
// funcionava porque o handler era setado uma vez no setTimeout e perdia
// no re-render. Agora delegacao no body resolve.
document.addEventListener('click', (e) => {
  // Tabs do modal "Visualizar Pedido" (Detalhes / Logs)
  const tabBtn = e.target.closest('[data-vo-tab]');
  if (tabBtn) {
    const oid = tabBtn.dataset.voId;
    S._viewOrderTab = tabBtn.dataset.voTab;
    if (oid) {
      // Re-abre o modal pra refazer o HTML + setTimeout interno
      import('./pages/pedidos.js').then(m => {
        if (m.showOrderViewModal) m.showOrderViewModal(oid);
      }).catch(() => render());
    } else {
      render();
    }
    return;
  }
});

// 🚫 Domingo fechado a partir de 01/12/2026 (Marcia 25/nov).
function _domingoFechadoPDV(ymd) {
  if (!ymd || ymd < '2026-12-01') return false;
  return new Date(ymd + 'T12:00:00Z').getUTCDay() === 0;
}
