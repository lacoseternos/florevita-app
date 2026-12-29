// ── REAL-TIME via Server-Sent Events ─────────────────────────
// Conecta uma vez apos login e mantem aberto. Backend envia push quando
// pedidos sao criados/atualizados/deletados. Reconecta automaticamente
// se a conexao cair (EventSource faz isso nativamente).
//
// Eventos suportados:
//   order:created  → adiciona em S.orders + render
//   order:updated  → substitui em S.orders + render
//   order:deleted  → remove de S.orders + render
//   hello          → conexao confirmada (so loga)

import { S, API } from '../state.js';
import { invalidateCache } from './cache.js';

let _es = null;
let _backoffMs = 1000;

function lightSig(arr){
  return Array.isArray(arr) ? arr.map(o => `${o?._id||''}:${o?.updatedAt||''}`).join('|') : '';
}

// Marcia (08/dez): no PDV não redesenha a cada pedido da loja — a tela piscava
// e a atendente perdia o que digitava. Fora do PDV, se estiver digitando,
// espera parar de digitar.
let _rrPend = null;
async function reRender(){
  clearTimeout(_rrPend);
  if (S.page === 'pdv') return;
  const ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && document.getElementById('root')?.contains(ae)) { _rrPend = setTimeout(reRender, 4000); return; }
  try { const { render } = await import('../main.js'); render(); } catch(_){}
}

function blinkSyncDot(color = '#3B82F6'){
  const ind = document.getElementById('sync-dot');
  if (!ind) return;
  ind.style.background = color;
  setTimeout(() => { if(ind) ind.style.background='rgba(255,255,255,.3)'; }, 800);
}

function applyOrderEvent(type, payload) {
  if (!payload) return;
  const list = S.orders || [];

  if (type === 'order:created') {
    if (!list.some(o => o._id === payload._id)) {
      list.unshift(payload);
      S.orders = list;
      invalidateCache('orders');
      blinkSyncDot('#10B981'); // verde para novo
      reRender();
      // Alerta sonoro de RETIRADA HOJE (só nos aparelhos do Novo Aleixo).
      // Marcia (jul/2026): pedido de retirada no mesmo dia não pode passar
      // despercebido — a cliente aparece no balcão pra buscar.
      import('./pickupAlert.js')
        .then(m => m.avisarSeRetiradaHoje && m.avisarSeRetiradaHoje(payload))
        .catch(() => {});
    }
  } else if (type === 'order:updated') {
    const idx = list.findIndex(o => o._id === payload._id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...payload };
    } else {
      list.unshift(payload);
    }
    S.orders = list;
    invalidateCache('orders');
    blinkSyncDot('#3B82F6'); // azul para update
    reRender();
  } else if (type === 'order:deleted') {
    S.orders = list.filter(o => o._id !== payload._id);
    invalidateCache('orders');
    blinkSyncDot('#F97316'); // laranja para deletar
    reRender();
  }
}

export function startRealtime() {
  if (_es) { try { _es.close(); } catch(_){} }
  if (!S.token) return; // sem auth, nao tenta

  // EventSource nao aceita header Authorization — passa token via query
  // (validado no middleware do backend). HTTPS garante criptografia.
  const url = `${API}/events?token=${encodeURIComponent(S.token)}`;
  try {
    _es = new EventSource(url, { withCredentials: false });
  } catch (e) {
    console.warn('[realtime] EventSource indisponivel:', e?.message);
    return;
  }

  _es.addEventListener('hello', (e) => {
    console.log('[realtime] conectado:', e.data);
    _backoffMs = 1000; // reset backoff em conexao bem-sucedida
    // Pedidos de correção do ponto: contador no menu da gerência (Marcia 09/dez).
    import('../pages/pontoCorrecoes.js').then(m => m.carregarCorrecoesPonto?.(true)).catch(() => {});
    // Créditos aguardando aprovação: contador no menu da gerência (Marcia 09/dez).
    import('./creditoCliente.js').then(m => m.carregarCreditosPendentes?.(true)).catch(() => {});
  });
  _es.addEventListener('credito:atualizado', () => {
    import('./creditoCliente.js').then(m => m.carregarCreditosPendentes?.(true)).catch(() => {});
  });

  _es.addEventListener('order:created', (e) => {
    try { applyOrderEvent('order:created', JSON.parse(e.data)); } catch(_){}
  });
  _es.addEventListener('order:updated', (e) => {
    try { applyOrderEvent('order:updated', JSON.parse(e.data)); } catch(_){}
  });
  // Comanda confirmada/reaberta em outro computador (Marcia 29/dez).
  _es.addEventListener('comanda:impressa', (e) => {
    try {
      const { pedidos } = JSON.parse(e.data);
      import('./comandaImpressa.js').then(m => { if (m.aplicarComandas(pedidos)) { invalidateCache('orders'); reRender(); } }).catch(() => {});
    } catch(_){}
  });
  _es.addEventListener('order:deleted', (e) => {
    try { applyOrderEvent('order:deleted', JSON.parse(e.data)); } catch(_){}
  });

  // ── 🔔 Baixa de missão aguardando aprovação (Marcia 25/nov) ──
  _es.addEventListener('campanha:baixa-pendente', (e) => {
    try {
      const d = JSON.parse(e.data);
      const u = S.user || {};
      const ger = u.role === 'Administrador' || u.role === 'Gerente' || ['admin','gerente'].includes(String(u.cargo||'').toLowerCase());
      if (!ger) return;
      const msg = `🔔 ${d.colabNome || 'Alguém'} deu baixa em "${d.missao || 'missão'}" — aprove em Estrelas › Ajustes › Baixa manual`;
      import('../utils/helpers.js').then(m => m.toast && m.toast(msg)).catch(()=>{});
      import('./notifications.js').then(m => m.addNotification && m.addNotification({
        id: 'baixa-pend-' + d.id, type: 'info', title: '🔔 Missão aguardando aprovação',
        body: `${d.colabNome || ''} · ${d.missao || ''}`, meta: { baixaId: d.id },
      })).catch(()=>{});
    } catch(_){}
  });

  // ── Caixa mudou em outro aparelho (Marcia 08/dez/2026): busca de novo ──
  _es.addEventListener('caixa:atualizado', () => {
    import('../pages/caixa.js').then(m => m.syncCaixaFromBackend && m.syncCaixaFromBackend({ silent: true, force: true }))
      .then(() => import('./caixaGuard.js')).then(g => g.fecharLembreteSeAberto?.()).catch(()=>{});
  });

  // ── Divergência no fechamento do caixa (Marcia jul/2026) ──────
  // Só ADMIN/GERENTE recebem o aviso na hora — a colaboradora que fechou
  // recebe o evento mas IGNORA (não revela a diferença pra ela).
  _es.addEventListener('caixa:divergencia', (e) => {
    try {
      const d = JSON.parse(e.data);
      const u = S.user || {};
      const podeVer = u.role === 'Administrador' || u.role === 'Gerente'
        || ['admin','gerente'].includes(String(u.cargo||'').toLowerCase());
      if (!podeVer) return;
      const dif = Number(d.diferenca) || 0;
      const sinal = dif >= 0 ? '+' : '−';
      const valor = 'R$ ' + sinal + Math.abs(dif).toFixed(2).replace('.', ',');
      const msg = `⚠️ Caixa ${d.unit || ''} fechou com DIVERGÊNCIA de ${valor} (por ${d.usuario || '?'}${d.hora ? ', às ' + d.hora : ''}). Confira.`;
      import('../utils/helpers.js').then(m => m.toast && m.toast(msg, true)).catch(()=>{});
      import('./notifications.js').then(m => m.addNotification && m.addNotification({
        id: 'caixa-div-' + (d.unit || '') + '-' + (d.date || ''),
        type: 'alert',
        title: '⚠️ Divergência no fechamento do caixa',
        body: `${d.unit || ''} · ${d.usuario || '?'} · diferença ${valor}`,
        meta: { caixaDate: d.date, unit: d.unit },
      })).catch(()=>{});
    } catch(_){}
  });

  // ── Edição de pedido → avisa a EXPEDIÇÃO do dia (Marcia out/2026) ──
  // Quando qualquer pedido é editado no modal, a pessoa que está fazendo a
  // expedição hoje precisa saber (o pedido pode já estar na bancada dela).
  // "Expedição do dia" = está AGORA na tela de Expedição, OU já expediu
  // algum pedido hoje (expedidoEm = hoje e expedidor = ela). Nunca avisa
  // quem fez a própria edição.
  _es.addEventListener('order:edited', (e) => {
    try {
      const d = JSON.parse(e.data);
      const u = S.user || {};
      const meId    = String(u._id || u.id || '');
      const meEmail = String(u.email || '').toLowerCase();

      // Não avisa quem editou.
      if (meId && d.editorId && meId === String(d.editorId)) return;

      // Sinal 1: está na tela de Expedição agora.
      const naTelaExpedicao = S.page === 'expedicao';

      // Sinal 2: expediu algum pedido HOJE (fuso de Manaus).
      const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
      const expediuHoje = (S.orders || []).some(o => {
        if (!o?.expedidoEm) return false;
        const dia = new Date(o.expedidoEm).toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
        if (dia !== hoje) return false;
        const oExpId    = String(o.expedidorId || '');
        const oExpEmail = String(o.expedidorEmail || '').toLowerCase();
        return (meId && oExpId && oExpId === meId) ||
               (meEmail && oExpEmail && oExpEmail === meEmail);
      });

      if (!naTelaExpedicao && !expediuHoje) return;

      const num = d.orderNumber ? ('#' + d.orderNumber) : 'um pedido';
      const quem = d.editorName ? ` por ${d.editorName}` : '';
      const cli = d.customerName ? ` (${d.customerName})` : '';
      const msg = `✏️ Pedido ${num}${cli} foi editado${quem}. Confira antes de expedir.`;
      import('../utils/helpers.js').then(m => m.toast && m.toast(msg)).catch(()=>{});
      import('./notifications.js').then(m => m.addNotification && m.addNotification({
        id: 'order-edited-' + (d._id || '') + '-' + (d.editedAt || ''),
        type: 'alert',
        title: '✏️ Pedido editado',
        body: `${num}${cli}${quem ? ' ·' + quem : ''}`,
        meta: { orderId: d._id, orderNumber: d.orderNumber },
      })).catch(()=>{});
      blinkSyncDot('#8B5CF6'); // roxo p/ edição
    } catch(_){}
  });

  // ── ⚡ Meta Relâmpago criada/editada → o card flutuante aparece na hora ──
  // (o countdown e o progresso seguem no poll do próprio widget).
  // ── 📝 Rascunhos do PDV compartilhados (Marcia 08/dez): alguém salvou/recuperou ──
  // ── ✏️ Pedido de correção do ponto criado/aprovado/recusado (Marcia 09/dez) ──
  _es.addEventListener('ponto-correcao:atualizado', () => {
    import('../pages/pontoCorrecoes.js').then(m => m.carregarCorrecoesPonto?.(true)).catch(() => {});
  });
  // ── 👤 Correção de vendedora pedida/confirmada/decidida (Marcia 17/dez) ──
  _es.addEventListener('vendedora-correcao:atualizado', () => {
    import('./vendedoraCorrecao.js').then(m => m.carregarCorrecoesVendedora(true)).catch(() => {});
  });
  _es.addEventListener('ponto:atualizado', () => {
    if (S.page === 'ponto') import('../pages/ponto.js').then(m => m.atualizarPontoSeVelho?.(0)).catch(() => {});
  });
  _es.addEventListener('pdv-rascunho:atualizado', () => {
    import('../pages/pdv.js').then(m => m.atualizarRascunhosPDV?.(true)).catch(() => {});
  });
  // ── ⚡ Entrega Express liberada/pausada pela expedição → aviso na hora ──
  _es.addEventListener('express:status', (e) => {
    let v = {}; try { v = JSON.parse(e.data || '{}'); } catch (_) {}
    import('./expressStatus.js').then(m => m.expressEvento?.(v)).catch(() => {});
  });

  _es.addEventListener('relampago:nova', () => {
    import('./relampagoWidget.js').then(m => m.relampagoRefresh?.()).catch(() => {});
  });

  _es.onerror = () => {
    // Reconnect com backoff exponencial (max 30s). EventSource ja reconecta
    // sozinho a cada ~3s — o close() forca aguardar nosso backoff.
    if (_es) try { _es.close(); } catch(_){}
    _es = null;
    setTimeout(() => { startRealtime(); }, _backoffMs);
    _backoffMs = Math.min(_backoffMs * 2, 30000);
  };
}

export function stopRealtime() {
  if (_es) { try { _es.close(); } catch(_){} _es = null; }
}
