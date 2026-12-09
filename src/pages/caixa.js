// ── CAIXA ─────────────────────────────────────────────────────
import { S } from '../state.js';
import { dinheiroDoDia, totaisDinheiro, ehNovoAleixo } from '../utils/dinheiroCaixa.js';
import { $c, $d, fmtOrderNum } from '../utils/formatters.js';
import { GET, POST } from '../services/api.js';
import { toast } from '../utils/helpers.js';
import { can, findColab } from '../services/auth.js';
import { manausDateStr as _manausDateStrSrv } from '../services/serverClock.js';

// ── DATA — migrado de localStorage para API ──────────────────

export async function getCaixaRegistros() {
  try { return await GET('/caixa'); }
  catch { return JSON.parse(localStorage.getItem('fv_caixa') || '[]'); }
}

export async function saveCaixaRegistro(registro) {
  try { return await POST('/caixa', registro); }
  catch {
    // fallback localStorage
    const registros = JSON.parse(localStorage.getItem('fv_caixa') || '[]');
    const idx = registros.findIndex(r => r.id === registro.id);
    if (idx >= 0) registros[idx] = registro; else registros.push(registro);
    localStorage.setItem('fv_caixa', JSON.stringify(registros));
  }
}

// sync version for backward compat
export function getCaixaRegistrosSync() {
  return JSON.parse(localStorage.getItem('fv_caixa') || '[]');
}
export function saveCaixaRegistrosSync(r) {
  localStorage.setItem('fv_caixa', JSON.stringify(r));
}

// ── SYNC: backend é fonte de verdade. localStorage = cache para paint rápido ──
let _syncing = false;
let _pollTimer = null;
let _lastSyncAt = 0;
let _lastSyncHash = '';

// Retorna true se confirmou o estado do caixa com o servidor (fetch OK),
// false se não conseguiu (offline/servidor dormindo). Usado pelo lembrete
// pra NÃO alertar "caixa fechado" com base em dado local desatualizado.
let _lastSyncOk = false;
export async function syncCaixaFromBackend({ silent = true, force = false } = {}) {
  if (_syncing) return _lastSyncOk;
  if (!force && (Date.now() - _lastSyncAt) < 8000) return _lastSyncOk; // throttle
  _syncing = true;
  try {
    const remote = await GET('/caixa');
    _lastSyncAt = Date.now();
    if (Array.isArray(remote)) {
      _lastSyncOk = true;
      const norm = remote.map(r => ({ ...r, id: r.id || (r._id ? String(r._id) : '') }));
      const map = new Map();
      norm.forEach(r => {
        const k = `${r.date}|${r.unit}`;
        const prev = map.get(k);
        if (!prev) { map.set(k, r); return; }
        const tPrev = new Date(prev.updatedAt || prev.createdAt || 0).getTime();
        const tCur  = new Date(r.updatedAt    || r.createdAt    || 0).getTime();
        if (tCur >= tPrev) map.set(k, r);
      });
      const merged = Array.from(map.values());
      // Hash conteúdo — só re-renderiza se mudou (evita loop e evita matar clique do usuário)
      const hash = JSON.stringify(merged.map(r => [r.date, r.unit, r.updatedAt || r.createdAt, (r.movimentos||[]).length, !!r.fechamento]));
      if (hash !== _lastSyncHash) {
        _lastSyncHash = hash;
        localStorage.setItem('fv_caixa', JSON.stringify(merged));
        try {
          if (S._page === 'caixa' && !S._modal) {
            const m = await import('../main.js');
            m.render?.();
          }
        } catch {}
      }
    } else {
      _lastSyncOk = false;
    }
  } catch (e) {
    _lastSyncOk = false;
    if (!silent) toast('⚠️ Sem conexão com servidor (caixa em modo local)', true);
  } finally {
    _syncing = false;
  }
  return _lastSyncOk;
}

export function startCaixaPolling() {
  stopCaixaPolling();
  _pollTimer = setInterval(() => {
    if (S._page === 'caixa') {
      if (!S._modal) syncCaixaFromBackend({ silent: true });
    } else stopCaixaPolling();
  }, 20000);
}
export function stopCaixaPolling() {
  if (_pollTimer) { clearInterval(_pollTimer); _pollTimer = null; }
}

// Previsto por forma (Marcia 13/nov): Pix/Cartão/Outro pelas vendas do dia
// (pagamento múltiplo dividido); o DINHEIRO segue a regra de onde ele fica
// (utils/dinheiroCaixa.js): balcão + baixas do "Falta pagar" de retirada na loja.
// Marcia 09/dez: o Pix/Cartão previsto é SÓ o que passa na MAQUINETA da loja
// (é de lá que elas tiram o relatório): vendas de balcão da loja + retiradas
// de WhatsApp pagas no balcão (sem Mercado Pago, sem link), no dia em que o
// pagamento foi recebido. Pix/cartão de WhatsApp pago online (mpPaymentId) cai
// na conta, não na maquineta — era isso que gerava diferença de R$ 1.000+ por dia.
// Conferido com os fechamentos de 20/nov a 09/dez.
const _PAGOS_MAQ = ['Pago', 'Aprovado', 'Pago na Entrega', 'Recebido'];
const _chaveUnid = (u) => { const t = String(u || '').toLowerCase(); return t.includes('aleixo') ? 'aleixo' : t.includes('allegro') ? 'allegro' : t; };
const _diaMz = (d) => d ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Manaus' }) : '';
export function pedidosMaquinetaDoDia(orders, unidade, hoje) {
  const k = _chaveUnid(unidade);
  return (orders || []).filter(o => {
    if (o.status === 'Cancelado' || !_PAGOS_MAQ.includes(o.paymentStatus)) return false;
    const balcao = /balc/i.test(String(o.source || '')) && _chaveUnid(o.saleUnit || o.unit) === k;
    if (balcao) return _diaMz(o.createdAt) === hoje;
    const retirada = o.type === 'Retirada' && (_chaveUnid(o.pickupUnit) === k || _chaveUnid(o.unit) === k);
    if (!retirada || o.mpPaymentId) return false;               // pago online → não é maquineta
    if (/link/i.test(String(o.pagamentoQuitacao?.metodo || o.payment || ''))) return false;
    return _diaMz(o.pagamentoQuitacao?.data || o.paymentApprovedAt || o.createdAt) === hoje;
  });
}
function _previstoFormas(_pedidosIgnorado, unidade, hoje, bucket) {
  const prev = { Dinheiro: 0, Pix: 0, 'Cartão': 0, Outro: 0 };
  for (const o of pedidosMaquinetaDoDia(S.orders || [], unidade, hoje)) {
    const splits = Array.isArray(o.paymentSplits) ? o.paymentSplits : [];
    if (splits.length) { for (const sp of splits) { const b = bucket(sp.method); if (b !== 'Dinheiro') prev[b] += Number(sp.amount) || 0; } continue; }
    const b = bucket(o.pagamentoQuitacao?.metodo || o.payment);
    if (b !== 'Dinheiro' && !/m[uú]ltiplo/i.test(String(o.payment || ''))) prev[b] += (o.total || 0);
  }
  const lista = dinheiroDoDia(S.orders || [], hoje);
  prev.Dinheiro = ehNovoAleixo(unidade) ? totaisDinheiro(lista).novoAleixo : 0;
  return prev;
}

// Quadro da gerência: dinheiro do dia no Novo Aleixo e no CDLE.
function _cardDinheiroUnidades(hoje) {
  const lista = dinheiroDoDia(S.orders || [], hoje);
  const t = totaisDinheiro(lista);
  const linhas = (u) => lista.filter(x => x.unidade === u).map(x => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:11.5px;padding:3px 0;border-top:1px dashed #E5E7EB;">
      <span>#${x.pedido.orderNumber || x.pedido.numero || '—'} · ${x.origem}${x.pedido.clientName ? ' · ' + String(x.pedido.clientName).slice(0, 22) : ''}</span><b>${$c(x.valor)}</b></div>`).join('') || '<div style="font-size:11.5px;color:var(--muted);">Nada em dinheiro hoje.</div>';
  return `<div class="card" style="margin-bottom:14px;">
    <div style="font-weight:800;font-size:14px;">💵 Dinheiro de hoje por unidade</div>
    <div style="font-size:11px;color:var(--muted);margin:2px 0 10px;">Novo Aleixo: balcão + "Falta pagar" de retirada na loja · CDLE: entregas em dinheiro (vem com o entregador) e retiradas no CD.</div>
    <div class="g2" style="gap:12px;">
      <div><div style="display:flex;justify-content:space-between;font-weight:800;"><span>🏪 Novo Aleixo</span><span style="color:var(--leaf);">${$c(t.novoAleixo)}</span></div>${linhas('novoAleixo')}</div>
      <div><div style="display:flex;justify-content:space-between;font-weight:800;"><span>🏭 CDLE</span><span style="color:var(--leaf);">${$c(t.cdle)}</span></div>${linhas('cdle')}</div>
    </div></div>`;
}

// ── RENDER ───────────────────────────────────────────────────

export function renderCaixa() {
  const unit = S.user.unit;
  const unitOk = ['Loja Novo Aleixo', 'Loja Allegro Mall'].includes(unit) || (S.user.role === 'Administrador');
  if (!unitOk) return `<div class="empty card"><div class="empty-icon">\uD83D\uDEAB</div><p>Modulo Caixa disponivel apenas para Loja Novo Aleixo e Loja Allegro Mall.</p></div>`;

  const registros = getCaixaRegistrosSync();
  const hoje = _manausDateStrSrv(); // relogio do servidor (tablet pode estar com data errada)
  const caixaHoje = registros.find(r => String(r.date||'').slice(0,10) === hoje && r.unit === (unit === 'Todas' ? S._caixaUnit || 'Loja Novo Aleixo' : unit));
  const unidadeSel = unit === 'Todas' ? (S._caixaUnit || 'Loja Novo Aleixo') : unit;
  const historico = registros.filter(r => r.unit === unidadeSel).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);

  // Marcia (04/jun/2026): SEPARA vendas do PDV fisico vs pedidos do site
  // retirados aqui. Antes o caixa misturava os 2 e nao batia com o
  // relatorio "Vendas por Unidade" (que exclui E-commerce). Agora os
  // numeros conferem linha a linha.
  // - "Vendas PDV" = source != E-commerce (mesma regra do relatorio)
  // - "Site retirados aqui" = source == E-commerce, mostrado em
  //   linha separada (pode ter sido pago online OU no balcao)
  const PAGOS_CX = ['Pago','Aprovado','Pago na Entrega','Recebido'];
  const _isEcomm = o => String(o.source||'').toLowerCase().includes('ecomm') || o.source === 'E-commerce';
  const pedidosHojeAll = S.orders.filter(o => {
    const d = new Date(o.createdAt).toLocaleDateString('en-CA',{timeZone:'America/Manaus'});
    return d === hoje && o.unit === unidadeSel && o.status !== 'Cancelado' && PAGOS_CX.includes(o.paymentStatus);
  });
  const pedidosHoje    = pedidosHojeAll.filter(o => !_isEcomm(o));
  const pedidosSiteRet = pedidosHojeAll.filter(o =>  _isEcomm(o));
  const totalVendas     = pedidosHoje.reduce((s, o) => s + (o.total || 0), 0);
  const totalSiteRet    = pedidosSiteRet.reduce((s, o) => s + (o.total || 0), 0);

  // ── DINHEIRO RECEBIDO POR ENTREGADORES (Pago na Entrega + Dinheiro) ──
  const entregasDinheiroHoje = S.orders.filter(o => {
    const d = new Date(o.updatedAt||o.createdAt).toLocaleDateString('en-CA',{timeZone:'America/Manaus'});
    return d === hoje && o.unit === unidadeSel &&
           o.status === 'Entregue' &&
           o.payment === 'Pagar na Entrega' &&
           o.paymentOnDelivery === 'Dinheiro' &&
           o.paymentStatus === 'Pago na Entrega';
  });
  // Agrupa por entregador
  const dinheiroPorEntregador = {};
  entregasDinheiroHoje.forEach(o => {
    const driver = o.driverName || 'Sem entregador';
    if(!dinheiroPorEntregador[driver]) dinheiroPorEntregador[driver] = { total:0, pedidos:[] };
    dinheiroPorEntregador[driver].total += (o.total||0);
    dinheiroPorEntregador[driver].pedidos.push(o);
  });
  const totalDinheiroEntregadores = Object.values(dinheiroPorEntregador).reduce((s,d) => s + d.total, 0);

  const statusCaixa = !caixaHoje ? 'fechado' : !caixaHoje.fechamento ? 'aberto' : 'encerrado';

  // Marcia (jul/2026): SÓ admin/gerente veem previsto/estimado/histórico/movimentos.
  const podeVerCaixaAdmin = S.user?.role === 'Administrador' || S.user?.role === 'Gerente'
    || ['admin','gerente'].includes(String(S.user?.cargo||'').toLowerCase());
  // Saldo estimado POR FORMA (Dinheiro/Pix/Cartão/Outro) — exibido só pro admin.
  const _bucketFormaCX = p => { const s = String(p||'').toLowerCase();
    if (s.includes('dinheiro')) return 'Dinheiro';
    if (s.includes('pix')) return 'Pix';
    if (s.includes('cart') || s.includes('déb') || s.includes('deb') || s.includes('créd') || s.includes('cred') || s.includes('link')) return 'Cartão';
    return 'Outro'; };
  const previstoPorFormaCaixa = _previstoFormas(pedidosHoje, unidadeSel, hoje, _bucketFormaCX);
  {
    const _sang = (caixaHoje?.movimentos||[]).filter(m=>m.tipo==='Sangria').reduce((s,m)=>s+m.valor,0);
    const _sup  = (caixaHoje?.movimentos||[]).filter(m=>m.tipo==='Suprimento').reduce((s,m)=>s+m.valor,0);
    previstoPorFormaCaixa.Dinheiro += (caixaHoje?.abertura?.saldo||0) - _sang + _sup;
  }

  return `
${S.user.role === 'Administrador' ? `
<div style="display:flex;gap:8px;margin-bottom:14px;align-items:center;">
  <label class="fl" style="margin:0">Unidade:</label>
  <select class="fi" id="caixa-unit-sel" style="width:auto;">
    <option value="Loja Novo Aleixo" ${unidadeSel === 'Loja Novo Aleixo' ? 'selected' : ''}>Loja Novo Aleixo</option>
    <option value="Loja Allegro Mall" ${unidadeSel === 'Loja Allegro Mall' ? 'selected' : ''}>Loja Allegro Mall</option>
  </select>
</div>` : ''}

<!-- Status do Caixa -->
<div class="card" style="margin-bottom:16px;border-left:4px solid ${statusCaixa === 'aberto' ? 'var(--leaf)' : statusCaixa === 'encerrado' ? 'var(--muted)' : 'var(--gold)'};">
  <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
    <div>
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:4px">${unidadeSel} \u2014 ${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}</div>
      <div style="font-size:20px;font-weight:700;color:${statusCaixa === 'aberto' ? 'var(--leaf)' : statusCaixa === 'encerrado' ? 'var(--muted)' : 'var(--gold)'};">
        ${statusCaixa === 'aberto' ? '\uD83D\uDFE2 Caixa Aberto' : statusCaixa === 'encerrado' ? '\uD83D\uDD12 Caixa Encerrado' : '\uD83D\uDD34 Caixa Fechado'}
      </div>
      ${caixaHoje ? `<div style="font-size:11px;color:var(--muted);margin-top:4px">
        ${caixaHoje.abertura ? 'Aberto as ' + caixaHoje.abertura.hora + ' por ' + caixaHoje.abertura.usuario : ''}
        ${caixaHoje.fechamento ? ' \u00B7 Fechado as ' + caixaHoje.fechamento.hora : ''}
      </div>` : ''}
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      ${statusCaixa === 'fechado' ? `<button class="btn btn-green" id="btn-abrir-caixa">\uD83D\uDCB5 Abrir Caixa</button>` : ''}
      ${statusCaixa === 'aberto' ? `
        <button class="btn btn-outline btn-sm" id="btn-sangria">\uD83D\uDCE4 Sangria</button>
        <button class="btn btn-outline btn-sm" id="btn-suprimento">\uD83D\uDCE5 Suprimento</button>
        <button class="btn btn-red" id="btn-fechar-caixa">\uD83D\uDD12 Fechar Caixa</button>
      ` : ''}
      ${statusCaixa === 'encerrado' ? `<button class="btn btn-ghost btn-sm" id="btn-reimprimir-caixa">\uD83D\uDDA8\uFE0F Reimprimir Fechamento</button>` : ''}
      ${statusCaixa === 'encerrado' && podeVerCaixaAdmin ? `<button class="btn btn-outline btn-sm" id="btn-reabrir-caixa">🔓 Reabrir (gerência)</button>` : ''}
    </div>
  </div>
</div>

<!-- Metricas do dia -->
${caixaHoje ? `
<div class="g4" style="margin-bottom:16px;">
  <div class="mc leaf"><div class="mc-label">Saldo Abertura</div><div class="mc-val">${$c(caixaHoje.abertura?.saldo || 0)}</div></div>
  ${podeVerCaixaAdmin ? `<div class="mc rose">
    <div class="mc-label">Vendas PDV (físico)</div>
    <div class="mc-val">${$c(totalVendas)}</div>
    <div style="font-size:10px;opacity:.75;margin-top:2px;">Exclui site · alinhado com Relatório</div>
  </div>` : ''}
  <div class="mc gold"><div class="mc-label">Sangrias</div><div class="mc-val">${$c((caixaHoje.movimentos || []).filter(m => m.tipo === 'Sangria').reduce((s, m) => s + m.valor, 0))}</div></div>
  ${podeVerCaixaAdmin ? `<div class="mc blue">
    <div class="mc-label">Saldo Atual Estimado</div>
    <div class="mc-val">${$c(
      (caixaHoje.abertura?.saldo || 0) + totalVendas + totalSiteRet
      - (caixaHoje.movimentos || []).filter(m => m.tipo === 'Sangria').reduce((s, m) => s + m.valor, 0)
      + (caixaHoje.movimentos || []).filter(m => m.tipo === 'Suprimento').reduce((s, m) => s + m.valor, 0)
    )}</div>
    ${totalSiteRet > 0 ? `<div style="font-size:10px;opacity:.75;margin-top:2px;">Inclui ${$c(totalSiteRet)} de retiradas do site</div>` : ''}
  </div>` : ''}
</div>

${podeVerCaixaAdmin ? `
<div class="card" style="margin-bottom:16px;border-left:4px solid var(--blue);">
  <div class="card-title">💳 Saldo Estimado por Forma de Pagamento <span style="font-size:10px;font-weight:400;color:var(--muted)">(só gerência)</span></div>
  <div class="g4">
    ${[['Dinheiro','💵','var(--leaf)'],['Pix','⚡','var(--rose)'],['Cartão','💳','var(--blue)'],['Outro','📦','var(--gold)']].map(([f,ic,cor])=>{
      const est = previstoPorFormaCaixa[f]||0;
      const inf = caixaHoje?.fechamento?.valoresInformados ? (caixaHoje.fechamento.valoresInformados[f]||0) : null;
      const dif = inf!==null ? inf - est : null;
      return `
    <div class="mc" style="border-left:4px solid ${cor};">
      <div class="mc-label">${ic} ${f}</div>
      <div class="mc-val" style="color:${cor}">${$c(est)}</div>
      ${inf!==null ? `<div style="font-size:10px;margin-top:4px;color:var(--muted)">informado: <strong style="color:#374151">${$c(inf)}</strong></div>
      <div style="font-size:10px;font-weight:800;color:${Math.abs(dif)<0.01?'var(--leaf)':dif<0?'var(--red)':'var(--gold)'}">${dif>=0?'+':''}${$c(dif)}</div>` : ''}
    </div>`;}).join('')}
  </div>
  ${caixaHoje?.fechamento ? `<div style="font-size:10px;color:var(--muted);margin-top:8px;line-height:1.5">
    <strong>Estimado</strong> = previsto do sistema · <strong>Informado</strong> = o que a colaboradora contou (pode ser menor). A diferença aparece só aqui, pra vocês.
  </div>` : `<div style="font-size:10px;color:var(--muted);margin-top:8px">O valor informado por ela aparece aqui do lado assim que o caixa for fechado, pra comparar.</div>`}
</div>` : ''}

${totalSiteRet > 0 ? `
<div class="card" style="margin-bottom:16px;border-left:4px solid #8B5CF6;background:linear-gradient(135deg,#F5F3FF,#fff);">
  <div class="card-title" style="display:flex;align-items:center;justify-content:space-between;">
    <span>🌐 Pedidos do site retirados nesta unidade</span>
    <span style="background:#8B5CF6;color:#fff;padding:3px 10px;border-radius:12px;font-size:13px;font-weight:800;">${$c(totalSiteRet)}</span>
  </div>
  <div style="font-size:11px;color:var(--muted);margin-bottom:8px;">
    ${pedidosSiteRet.length} pedido(s) E-commerce com retirada hoje em ${unidadeSel}. Pagamento pode ter sido online (Pix/cartão) ou no balcão — verifique caso a caso.
  </div>
  <div style="display:grid;gap:6px;">
    ${pedidosSiteRet.slice(0,20).map(o => {
      const num = (o.orderNumber||o.numero||String(o._id||'').slice(-4)).toString().replace(/^PED-?/i,'');
      const pgto = o.payment || o.paymentMethod || '—';
      return `<div style="display:flex;justify-content:space-between;background:#fff;padding:7px 10px;border-radius:6px;font-size:12px;border:1px solid #EDE9FE;">
        <span><strong style="color:#7C3AED;font-family:Monaco,monospace;">#${num}</strong> · ${o.clientName||'—'} <span style="opacity:.6;">(${pgto})</span></span>
        <span style="font-weight:700;color:#15803D;">${$c(o.total||0)}</span>
      </div>`;
    }).join('')}
    ${pedidosSiteRet.length > 20 ? `<div style="text-align:center;font-size:11px;color:var(--muted);">+${pedidosSiteRet.length-20} pedido(s)</div>` : ''}
  </div>
</div>
` : ''}

${podeVerCaixaAdmin ? _cardDinheiroUnidades(hoje) : ''}
<!-- Dinheiro recebido por entregadores -->
${Object.keys(dinheiroPorEntregador).length > 0 ? `
<div class="card" style="margin-bottom:16px;border-left:4px solid #F97316;background:linear-gradient(135deg,#FFF7ED,#fff);">
  <div class="card-title" style="display:flex;align-items:center;justify-content:space-between;">
    <span>💵 Dinheiro recebido por entregadores</span>
    <span style="background:#F97316;color:#fff;padding:3px 10px;border-radius:12px;font-size:13px;font-weight:800;">${$c(totalDinheiroEntregadores)}</span>
  </div>
  <div style="font-size:11px;color:var(--muted);margin-bottom:10px;">
    Valores recebidos em dinheiro nas entregas de hoje (precisam ser devolvidos ao caixa)
  </div>
  ${Object.entries(dinheiroPorEntregador).sort((a,b)=>b[1].total-a[1].total).map(([driver, info]) => `
  <div style="background:#fff;border:1px solid #FED7AA;border-radius:10px;padding:12px 14px;margin-bottom:8px;">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
      <div style="font-weight:700;font-size:14px;color:#7C2D12;">🚚 ${driver}</div>
      <div style="font-weight:800;font-size:16px;color:#F97316;">${$c(info.total)}</div>
    </div>
    <div style="font-size:11px;color:var(--muted);">
      ${info.pedidos.length} entrega(s): ${info.pedidos.map(p => fmtOrderNum(p)).join(', ')}
    </div>
  </div>`).join('')}
</div>` : ''}

${podeVerCaixaAdmin ? `
<!-- Movimentos do dia -->
<div class="card" style="margin-bottom:16px;">
  <div class="card-title">\uD83D\uDCCB Movimentos do Dia</div>
  ${pedidosHoje.length === 0 && (caixaHoje.movimentos || []).length === 0 ? `<div class="empty"><p>Nenhum movimento ainda</p></div>` : `
  <div class="tw"><table><thead><tr><th>Hora</th><th>Tipo</th><th>Descricao</th><th>Valor</th></tr></thead><tbody>
    <tr><td>${caixaHoje.abertura?.hora || '\u2014'}</td><td><span class="tag t-green">Abertura</span></td><td>Saldo inicial</td><td style="font-weight:600;color:var(--leaf)">${$c(caixaHoje.abertura?.saldo || 0)}</td></tr>
    ${(caixaHoje.movimentos || []).map(m => `<tr>
      <td>${m.hora}</td>
      <td><span class="tag ${m.tipo === 'Sangria' ? 't-red' : 't-blue'}">${m.tipo}</span></td>
      <td>${m.descricao}</td>
      <td style="font-weight:600;color:${m.tipo === 'Sangria' ? 'var(--red)' : 'var(--blue)'}">${m.tipo === 'Sangria' ? '\u2212' : '+'} ${$c(m.valor)}</td>
    </tr>`).join('')}
    ${pedidosHoje.map(o => `<tr>
      <td>${new Date(o.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</td>
      <td><span class="tag t-rose">Venda</span></td>
      <td>${fmtOrderNum(o)} \u2014 ${o.client?.name || o.clientName || '\u2014'} (${o.payment})</td>
      <td style="font-weight:600;color:var(--rose)">+ ${$c(o.total)}</td>
    </tr>`).join('')}
    ${caixaHoje.fechamento ? `<tr style="background:var(--cream)">
      <td>${caixaHoje.fechamento.hora}</td><td><span class="tag t-gray">Fechamento</span></td>
      <td>Caixa encerrado por ${caixaHoje.fechamento.usuario}</td>
      <td style="font-weight:700">${$c(caixaHoje.fechamento.saldoFinal)}</td>
    </tr>` : ''}
  </tbody></table></div>`}
</div>` : ''}
` : ''}

${podeVerCaixaAdmin ? `
<!-- Historico -->
<div class="card">
  <div class="card-title">\uD83D\uDCC5 Historico de Caixas</div>
  ${historico.length === 0 ? `<div class="empty"><p>Nenhum caixa registrado ainda</p></div>` : `
  <div class="tw"><table><thead><tr><th>Data</th><th>Unidade</th><th>Abertura</th><th>Fechamento</th><th>Saldo Abertura</th><th>Saldo Final</th><th>Status</th></tr></thead><tbody>
  ${historico.map(r => `<tr>
    <td>${new Date(r.date + 'T12:00').toLocaleDateString('pt-BR')}</td>
    <td style="font-size:11px">${r.unit}</td>
    <td>${r.abertura?.hora || '\u2014'}</td>
    <td>${r.fechamento?.hora || '\u2014'}</td>
    <td>${$c(r.abertura?.saldo || 0)}${r.abertura?.diferencaFundo ? `<div style="font-size:10px;color:var(--red);" title="${String(r.abertura.justificativa||'').replace(/"/g,'&quot;')}">⚠ ${r.abertura.diferencaFundo>0?'+':''}${$c(r.abertura.diferencaFundo)} vs troco</div>` : ''}${(r.reaberturas||[]).length ? `<div style="font-size:10px;color:var(--gold);">🔓 reaberto ${r.reaberturas.length}×</div>` : ''}</td>
    <td style="font-weight:600">${r.fechamento ? $c(r.fechamento.saldoFinal) : '\u2014'}</td>
    <td><span class="tag ${r.fechamento ? 't-gray' : 't-green'}">${r.fechamento ? 'Encerrado' : 'Aberto'}</span></td>
  </tr>`).join('')}
  </tbody></table></div>`}
</div>` : ''}`;
}

// ── BIND EVENTS ──────────────────────────────────────────────

export function bindCaixaEvents() {
  const render = () => import('../main.js').then(m => m.render()).catch(() => {});
  const unit = S.user.unit === 'Todas' ? (S._caixaUnit || 'Loja Novo Aleixo') : S.user.unit;
  const hoje = _manausDateStrSrv(); // relogio do servidor (tablet pode estar com data errada)

  // 🔄 SYNC: ao entrar na página, busca do backend (fonte de verdade)
  //   e inicia polling enquanto estiver no módulo caixa.
  syncCaixaFromBackend({ silent: true });
  startCaixaPolling();

  // Selector unidade (admin)
  document.getElementById('caixa-unit-sel')?.addEventListener('change', e => {
    S._caixaUnit = e.target.value;
    render();
  });

  // Abrir Caixa
  {
    const _el = document.getElementById('btn-abrir-caixa');
    if (_el) _el.onclick = async () => {
      // Fase 1 (Marcia 08/dez/2026): o fundo vem do troco deixado no último
      // fechamento. Se ela abrir com outro valor, precisa explicar.
      let esp = { valor: null };
      try { esp = await GET('/caixa/fundo-esperado?unit=' + encodeURIComponent(unit)); } catch (_) {}
      const temEsp = esp && esp.valor != null;
      S._modal = `<div class="mo" id="mo"><div class="mo-box" style="max-width:440px" onclick="event.stopPropagation()">
        <div class="mo-title">💵 Abrir Caixa — ${unit}</div>
        <div class="alert al-info" style="margin-bottom:14px;">${temEsp
          ? `No último fechamento (${new Date(esp.data + 'T12:00').toLocaleDateString('pt-BR')}) ficaram <strong>${$c(esp.valor)}</strong> de troco na gaveta. Conte o dinheiro e confirme.`
          : `Conte o troco que está na gaveta e informe abaixo.${esp?.motivo ? ` <br><small>(${esp.motivo})</small>` : ''}`}</div>
        <div class="fg"><label class="fl">Fundo de Caixa contado (R$) *</label>
          <input class="fi" id="cx-saldo" type="number" step="0.01" min="0" placeholder="0,00" value="${temEsp ? esp.valor : ''}" style="font-size:20px;text-align:center;font-weight:700;"/>
        </div>
        <div class="fg" id="cx-just-box" style="display:none;">
          <label class="fl" style="color:#B91C1C;">O valor está diferente do troco deixado. Explique o motivo *</label>
          <input class="fi" id="cx-just" type="text" maxlength="300" placeholder="Ex.: usei R$ 20 para pagar o motoboy ontem à noite"/>
        </div>
        <div class="mo-foot">
          <button class="btn btn-green" id="btn-cx-confirm" style="flex:1;justify-content:center;padding:11px">✅ Abrir Caixa</button>
          <button class="btn btn-ghost" id="btn-mo-close">Cancelar</button>
        </div>
      </div></div>`;
      render();
      setTimeout(() => {
        document.getElementById('btn-mo-close')?.addEventListener('click', () => { S._modal = ''; render(); });
        const inp = document.getElementById('cx-saldo');
        const chkJust = () => {
          const v = parseFloat(inp?.value);
          const dif = temEsp && Number.isFinite(v) && Math.abs(v - esp.valor) >= 0.01;
          const box = document.getElementById('cx-just-box'); if (box) box.style.display = dif ? '' : 'none';
        };
        inp?.addEventListener('input', chkJust);
        inp?.focus();
        document.getElementById('btn-cx-confirm')?.addEventListener('click', async (ev) => {
          const btn = ev.currentTarget; if (btn.disabled) return;
          const saldo = parseFloat(inp?.value);
          if (!Number.isFinite(saldo) || saldo < 0) return toast('❌ Informe o fundo de caixa contado');
          btn.disabled = true;
          try {
            await POST('/caixa/abrir', { unit, saldo, justificativa: (document.getElementById('cx-just')?.value || '').trim() });
            S._modal = '';
            await syncCaixaFromBackend({ silent: true, force: true });
            render();
            toast('✅ Caixa aberto com fundo de ' + $c(saldo));
          } catch (e) {
            btn.disabled = false;
            if (e?.serverData?.precisaJustificativa) { chkJust(); document.getElementById('cx-just')?.focus(); }
            toast('❌ ' + (e.message || 'Não foi possível abrir o caixa'), true);
            if (e?.status === 409) { S._modal = ''; await syncCaixaFromBackend({ silent: true, force: true }); render(); }
          }
        });
      }, 50);
    };
  }

  // Sangria/Suprimento v\u00E3o direto pro servidor (Fase 1, Marcia 08/dez/2026):
  // hora e quem fez v\u00EAm do servidor; 2 aparelhos ao mesmo tempo n\u00E3o se apagam.
  let _enviandoMov = false;
  const _movimentoServidor = async (tipo, valor, descricao) => {
    if (_enviandoMov) return;
    _enviandoMov = true;
    try {
      await syncCaixaFromBackend({ silent: true, force: true });
      const reg = getCaixaRegistrosSync().find(r => String(r.date||'').slice(0,10) === hoje && r.unit === unit && !r.fechamento);
      if (!reg?._id) return toast('\u274C Caixa n\u00E3o est\u00E1 aberto');
      await POST('/caixa/' + reg._id + '/movimento', { tipo, valor, descricao });
      S._modal = '';
      await syncCaixaFromBackend({ silent: true, force: true });
      import('../main.js').then(m => m.render?.());
      toast((tipo === 'Sangria' ? '\uD83D\uDCE4 Sangria de ' : '\uD83D\uDCE5 Suprimento de ') + $c(valor) + ' registrado');
    } catch (e) {
      toast('\u274C ' + (e.message || 'N\u00E3o foi poss\u00EDvel registrar. Tente de novo.'), true);
    } finally { _enviandoMov = false; }
  };

  // Sangria \u2014 handlers inline (n\u00E3o dependem de timing nem de bindCaixaEvents)
  window._fvAbrirSangria = () => {
    const MOTIVOS = ['Recolhimento', 'Pagamento fornecedor', 'Despesa operacional', 'Troco', 'Combust\u00EDvel', 'Outro'];
    window._fvMotivoSel = (motivo) => {
      const inp = document.getElementById('cx-desc');
      if (inp) { inp.value = motivo === 'Outro' ? '' : motivo; try { inp.focus(); } catch(_){} }
      document.querySelectorAll('#cx-motivo-btns .cx-mt-btn').forEach(x => {
        x.style.background = '#fff'; x.style.borderColor = '#D1D5DB'; x.style.color = '#374151';
      });
      const btn = document.querySelector(`#cx-motivo-btns .cx-mt-btn[data-motivo="${motivo}"]`);
      if (btn) { btn.style.background = '#FEE2E2'; btn.style.borderColor = '#DC2626'; btn.style.color = '#991B1B'; }
    };
    window._fvCancelarSangria = () => { S._modal = ''; import('../main.js').then(m => m.render?.()); };
    window._fvConfirmarSangria = async () => {
      const valor = parseFloat(document.getElementById('cx-val')?.value) || 0;
      if (!valor || valor <= 0) return toast('\u274C Informe o valor da sangria');
      const desc = (document.getElementById('cx-desc')?.value || '').trim();
      if (!desc) return toast('\u274C Informe o motivo da sangria');
      await _movimentoServidor('Sangria', valor, desc);
    };

    S._modal = `<div class="mo" id="mo" onclick="if(event.target.id==='mo'){window._fvCancelarSangria();}"><div class="mo-box" style="max-width:460px" onclick="event.stopPropagation()">
      <div class="mo-title">\uD83D\uDCE4 Sangria de Caixa</div>
      <div class="alert al-info" style="margin-bottom:14px;font-size:12px;">Retirada de dinheiro do caixa. Informe o valor e o motivo.</div>

      <div class="fg"><label class="fl" style="font-weight:700;">Valor (R$) *</label>
        <input class="fi" id="cx-val" type="number" step="0.01" placeholder="0,00" value="" style="font-size:20px;text-align:center;font-weight:700;padding:12px;"/>
      </div>

      <div class="fg" style="margin-bottom:8px;">
        <label class="fl" style="display:block;margin-bottom:8px;font-weight:700;color:#7C2D12;font-size:14px;">Motivo da Sangria *</label>
        <div id="cx-motivo-btns" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
          ${MOTIVOS.map(m => `<button type="button" data-motivo="${m}" class="cx-mt-btn" onclick="window._fvMotivoSel('${m.replace(/'/g, "\\'")}')" style="background:#fff;border:2px solid #D1D5DB;border-radius:20px;padding:8px 14px;font-size:13px;cursor:pointer;font-weight:600;color:#374151;">${m}</button>`).join('')}
        </div>
        <input class="fi" id="cx-desc" type="text" placeholder="Descreva o motivo da sangria\u2026" autocomplete="off" style="width:100%;font-size:14px;padding:12px;border:2px solid #FCA5A5;background:#FFF7F7;"/>
        <div style="font-size:11px;color:#6B7280;margin-top:5px;">\uD83D\uDC46 Clique num motivo acima ou escreva livremente no campo.</div>
      </div>

      <div class="mo-foot">
        <button class="btn btn-red" onclick="window._fvConfirmarSangria()" style="flex:1;justify-content:center;padding:11px;font-weight:700;">\u2705 Registrar Sangria</button>
        <button class="btn btn-ghost" onclick="window._fvCancelarSangria()">Cancelar</button>
      </div>
    </div></div>`;
    import('../main.js').then(m => m.render?.());
  };

  {
    const _el = document.getElementById('btn-sangria');
    if (_el) _el.onclick = () => window._fvAbrirSangria();
  }

  // Suprimento
  // Suprimento \u2014 handlers inline
  window._fvAbrirSuprimento = () => {
    const MOTIVOS_S = ['Refor\u00E7o de caixa', 'Troco adicional', 'Devolu\u00E7\u00E3o entregador', 'Outro'];
    window._fvMotivoSelS = (motivo) => {
      const inp = document.getElementById('cx-desc');
      if (inp) { inp.value = motivo === 'Outro' ? '' : motivo; try { inp.focus(); } catch(_){} }
      document.querySelectorAll('#cx-motivo-btns .cx-mt-btn').forEach(x => {
        x.style.background = '#fff'; x.style.borderColor = '#D1D5DB'; x.style.color = '#374151';
      });
      const btn = document.querySelector(`#cx-motivo-btns .cx-mt-btn[data-motivo="${motivo}"]`);
      if (btn) { btn.style.background = '#DBEAFE'; btn.style.borderColor = '#1E40AF'; btn.style.color = '#1E3A8A'; }
    };
    window._fvCancelarSuprimento = () => { S._modal = ''; import('../main.js').then(m => m.render?.()); };
    window._fvConfirmarSuprimento = async () => {
      const valor = parseFloat(document.getElementById('cx-val')?.value) || 0;
      if (!valor || valor <= 0) return toast('\u274C Informe o valor do suprimento');
      const desc = (document.getElementById('cx-desc')?.value || '').trim() || 'Refor\u00E7o de caixa';
      await _movimentoServidor('Suprimento', valor, desc);
    };

    S._modal = `<div class="mo" id="mo" onclick="if(event.target.id==='mo'){window._fvCancelarSuprimento();}"><div class="mo-box" style="max-width:460px" onclick="event.stopPropagation()">
      <div class="mo-title">\uD83D\uDCE5 Suprimento de Caixa</div>
      <div class="alert al-info" style="margin-bottom:14px;font-size:12px;">Entrada de dinheiro no caixa. Informe o valor e o motivo.</div>

      <div class="fg"><label class="fl" style="font-weight:700;">Valor (R$) *</label>
        <input class="fi" id="cx-val" type="number" step="0.01" placeholder="0,00" value="" style="font-size:20px;text-align:center;font-weight:700;padding:12px;"/>
      </div>

      <div class="fg" style="margin-bottom:8px;">
        <label class="fl" style="display:block;margin-bottom:8px;font-weight:700;color:#1E40AF;font-size:14px;">Motivo do Suprimento *</label>
        <div id="cx-motivo-btns" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
          ${MOTIVOS_S.map(m => `<button type="button" data-motivo="${m}" class="cx-mt-btn" onclick="window._fvMotivoSelS('${m.replace(/'/g, "\\'")}')" style="background:#fff;border:2px solid #D1D5DB;border-radius:20px;padding:8px 14px;font-size:13px;cursor:pointer;font-weight:600;color:#374151;">${m}</button>`).join('')}
        </div>
        <input class="fi" id="cx-desc" type="text" placeholder="Descreva o motivo do suprimento\u2026" autocomplete="off" style="width:100%;font-size:14px;padding:12px;border:2px solid #93C5FD;background:#F0F9FF;"/>
        <div style="font-size:11px;color:#6B7280;margin-top:5px;">\uD83D\uDC46 Clique num motivo acima ou escreva livremente no campo.</div>
      </div>

      <div class="mo-foot">
        <button class="btn btn-blue" onclick="window._fvConfirmarSuprimento()" style="flex:1;justify-content:center;padding:11px;font-weight:700;">\u2705 Registrar Suprimento</button>
        <button class="btn btn-ghost" onclick="window._fvCancelarSuprimento()">Cancelar</button>
      </div>
    </div></div>`;
    import('../main.js').then(m => m.render?.());
  };

  {
    const _el = document.getElementById('btn-suprimento');
    if (_el) _el.onclick = () => window._fvAbrirSuprimento();
  }

  // Fechar Caixa
  {
    const _el = document.getElementById('btn-fechar-caixa');
    if (_el) _el.onclick = async () => {
      const registros = getCaixaRegistrosSync();
      const reg = registros.find(r => String(r.date||'').slice(0,10) === hoje && r.unit === unit && !r.fechamento);
      // Marcia (jul/2026): a colaboradora SEMPRE consegue fechar — não
      // bloqueamos mais por "quem abriu". Se for outra pessoa, só pedimos
      // uma confirmação leve; quem fechou fica registrado pra nós (auditoria).
      if (reg && reg.abertura) {
        const { isResponsavelAbertura } = await import('../services/caixaGuard.js');
        if (!isResponsavelAbertura(S.user, reg)) {
          const ok = confirm(`Este caixa foi aberto por ${reg.abertura.usuario}. Fechar mesmo assim? Vai ficar registrado que ${S.user.name} fez o fechamento.`);
          if (!ok) return;
        }
      }
      // Marcia (04/jun/2026): mesma separacao do KPI principal — PDV
      // fisico vs pedidos do site retirados aqui. So a parte do PDV
      // entra como "venda" no fechamento (alinha com o relatorio); a
      // parte do site eh mostrada em linha separada porque a maioria
      // ja foi paga online e nao vai pra gaveta fisica.
      const PAGOS_F = ['Pago','Aprovado','Pago na Entrega','Recebido'];
      const _isEcommF = o => String(o.source||'').toLowerCase().includes('ecomm') || o.source === 'E-commerce';
      const hoje_vendas_all = S.orders.filter(o => {
        const d = new Date(o.createdAt).toLocaleDateString('en-CA',{timeZone:'America/Manaus'});
        return d === hoje && o.unit === unit && o.status !== 'Cancelado' && PAGOS_F.includes(o.paymentStatus);
      });
      const hoje_vendas = hoje_vendas_all.filter(o => !_isEcommF(o));
      const hoje_site   = hoje_vendas_all.filter(o =>  _isEcommF(o));
      const totalVendas  = hoje_vendas.reduce((s, o) => s + (o.total || 0), 0);
      const totalSiteRet = hoje_site.reduce((s, o) => s + (o.total || 0), 0);

      // Dinheiro recebido por entregadores (não está no caixa ainda)
      const entregasDin = S.orders.filter(o => {
        const d = new Date(o.updatedAt||o.createdAt).toLocaleDateString('en-CA',{timeZone:'America/Manaus'});
        return d === hoje && o.unit === unit && o.status === 'Entregue' &&
               o.payment === 'Pagar na Entrega' && o.paymentOnDelivery === 'Dinheiro' &&
               o.paymentStatus === 'Pago na Entrega';
      });
      const dinPorDriver = {};
      entregasDin.forEach(o => {
        const drv = o.driverName || 'Sem entregador';
        if(!dinPorDriver[drv]) dinPorDriver[drv] = 0;
        dinPorDriver[drv] += (o.total||0);
      });
      const totalDinEntreg = Object.values(dinPorDriver).reduce((s,v) => s+v, 0);

      const saldoFundo = reg?.abertura?.saldo || 0;
      const sangrias = (reg?.movimentos || []).filter(m => m.tipo === 'Sangria').reduce((s, m) => s + m.valor, 0);
      const suprimentos = (reg?.movimentos || []).filter(m => m.tipo === 'Suprimento').reduce((s, m) => s + m.valor, 0);
      const saldoEsperado = saldoFundo + totalVendas - sangrias + suprimentos;

      // ── FECHAMENTO CEGO POR FORMA DE PAGAMENTO ─────────────
      // Marcia (jul/2026): a colaboradora INFORMA os valores contados por
      // forma de pagamento SEM ver o previsto. Só admin/gerente vê o previsto
      // e a diferença. O recibo dela sai só com o informado.
      const podeVerPrevisto = S.user?.role === 'Administrador' || S.user?.role === 'Gerente'
        || ['admin','gerente'].includes(String(S.user?.cargo||'').toLowerCase());
      // Marcia (jul/2026): resumo por 4 formas só — Dinheiro, Pix, Cartão, Outro.
      const FORMAS_CX = ['Dinheiro','Pix','Cartão','Outro'];
      const _iconeForma = f => ({Dinheiro:'💵', Pix:'⚡', 'Cartão':'💳', Outro:'📦'}[f] || '💰');
      const _bucketForma = p => { const s = String(p||'').toLowerCase();
        if (s.includes('dinheiro')) return 'Dinheiro';
        if (s.includes('pix')) return 'Pix';
        if (s.includes('cart') || s.includes('déb') || s.includes('deb') || s.includes('créd') || s.includes('cred') || s.includes('link')) return 'Cartão';
        return 'Outro'; };
      const previstoForma = _previstoFormas(hoje_vendas, unit, hoje, _bucketForma);
      // Dinheiro previsto = vendas em dinheiro + fundo − sangrias + suprimentos
      previstoForma.Dinheiro += saldoFundo - sangrias + suprimentos;
      const totalPrevisto = Object.values(previstoForma).reduce((s,v)=>s+v,0);

      S._modal = `<div class="mo" id="mo"><div class="mo-box" style="max-width:520px" onclick="event.stopPropagation()">
        <div class="mo-title">🔒 Fechar Caixa — ${unit}</div>

        ${podeVerPrevisto ? `
        <div style="background:var(--cream);border-radius:var(--r);padding:12px;margin-bottom:12px;font-size:12px;">
          ${[['Fundo de abertura', $c(saldoFundo)],['Vendas PDV', $c(totalVendas)],['Sangrias', '− '+$c(sangrias)],['Suprimentos', '+ '+$c(suprimentos)],['Previsto total', $c(totalPrevisto)]]
            .map(([l,v])=>`<div style="display:flex;justify-content:space-between;padding:3px 0;"><span style="color:var(--muted)">${l}</span><span style="font-weight:700">${v}</span></div>`).join('')}
          <div style="font-size:10px;color:var(--muted);margin-top:4px;">👁️ Só você (admin/gerente) vê o previsto. A colaboradora informa às cegas.</div>
        </div>` : `
        <div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:var(--r);padding:12px 14px;margin-bottom:12px;font-size:12px;color:#1E3A8A;line-height:1.5;">
          Conte e informe o valor de <strong>cada forma de pagamento</strong>. Digite exatamente o que apurou — o sistema não mostra o esperado.
        </div>`}

        ${totalDinEntreg > 0 ? `
        <div style="background:linear-gradient(135deg,#FFF7ED,#fff);border:2px solid #F97316;border-radius:12px;padding:10px 14px;margin-bottom:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-weight:700;color:#7C2D12;font-size:12px;">💵 Dinheiro a recolher dos entregadores</span>
            <span style="background:#F97316;color:#fff;padding:2px 10px;border-radius:10px;font-weight:800;font-size:12px;">${$c(totalDinEntreg)}</span>
          </div>
          ${Object.entries(dinPorDriver).sort((a,b)=>b[1]-a[1]).map(([drv,val])=>`<div style="display:flex;justify-content:space-between;padding:3px 0;font-size:11px;"><span style="color:#78350F;">🚚 ${drv}</span><strong style="color:#F97316;">${$c(val)}</strong></div>`).join('')}
        </div>` : ''}

        <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Valores contados por forma</div>
        ${FORMAS_CX.map(f=>`
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
          <label style="flex:1;font-weight:600;font-size:13px;">${_iconeForma(f)} ${f}</label>
          <input class="fi cx-forma" data-forma="${f}" type="number" step="0.01" placeholder="0,00" style="width:120px;text-align:right;font-weight:700;"/>
          ${podeVerPrevisto ? `<span class="cx-diff-forma" data-forma="${f}" style="font-size:10px;width:120px;text-align:right;color:var(--muted);">prev ${$c(previstoForma[f])}</span>` : ''}
        </div>`).join('')}

        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-top:2px solid var(--border);margin-top:6px;">
          <span style="font-weight:800;">Total informado</span>
          <span id="cx-total-inf" style="font-weight:900;font-size:16px;">${$c(0)}</span>
        </div>
        ${podeVerPrevisto ? `<div id="cx-diff-total" style="font-size:12px;text-align:right;margin-bottom:4px;"></div>` : ''}

        <div class="fg" style="margin-top:8px;background:#F0FDF4;border:1px solid #BBF7D0;border-radius:10px;padding:10px 12px;">
          <label class="fl" style="font-size:12px;font-weight:800;color:#166534;">💵 Quanto fica de troco na gaveta para amanhã? *</label>
          <input class="fi" id="cx-troco" type="number" step="0.01" min="0" placeholder="0,00" style="text-align:right;font-weight:700;"/>
          <div id="cx-recolhe" style="font-size:11px;color:#166534;margin-top:4px;">O resto do dinheiro contado vai para o envelope.</div>
        </div>

        <div class="fg" style="margin-top:8px;">
          <label class="fl" style="font-size:12px;">📝 Observações / justificativa (opcional)</label>
          <textarea class="fi" id="cx-obs" rows="2" placeholder="Ex: sobrou troco, valor a receber de entregador, algo fora do normal..."></textarea>
        </div>
        <div class="mo-foot">
          <button class="btn btn-red" id="btn-cx-confirm" style="flex:1;justify-content:center;padding:11px">🔒 Confirmar Fechamento</button>
          <button class="btn btn-ghost" id="btn-mo-close">Cancelar</button>
        </div>
      </div></div>`;
      render();
      setTimeout(() => {
        document.getElementById('btn-mo-close')?.addEventListener('click', () => { S._modal = ''; render(); });
        const _lerFormas = () => {
          const vals = {};
          document.querySelectorAll('.cx-forma').forEach(inp => { vals[inp.dataset.forma] = parseFloat(inp.value) || 0; });
          return vals;
        };
        const _recalc = () => {
          const vals = _lerFormas();
          const tot = Object.values(vals).reduce((s,v)=>s+v,0);
          const totEl = document.getElementById('cx-total-inf'); if (totEl) totEl.textContent = $c(tot);
          if (podeVerPrevisto) {
            FORMAS_CX.forEach(f => {
              const el = document.querySelector(`.cx-diff-forma[data-forma="${f}"]`);
              if (el) { const d = (vals[f]||0) - previstoForma[f]; el.innerHTML = `prev ${$c(previstoForma[f])} · <strong style="color:${Math.abs(d)<0.01?'var(--leaf)':d<0?'var(--red)':'var(--gold)'}">${d>=0?'+':''}${$c(d)}</strong>`; }
            });
            const dt = document.getElementById('cx-diff-total');
            if (dt) { const d = tot - totalPrevisto; dt.innerHTML = `Diferença total: <strong style="color:${Math.abs(d)<0.01?'var(--leaf)':d<0?'var(--red)':'var(--gold)'}">${d>=0?'+':''}${$c(d)}</strong>`; }
          }
        };
        document.querySelectorAll('.cx-forma').forEach(inp => inp.addEventListener('input', _recalc));
        const _recolhe = () => {
          const din = _lerFormas().Dinheiro || 0, tr = parseFloat(document.getElementById('cx-troco')?.value);
          const el = document.getElementById('cx-recolhe'); if (!el) return;
          if (!Number.isFinite(tr)) { el.innerHTML = 'O resto do dinheiro contado vai para o envelope.'; el.style.color = '#166534'; return; }
          el.innerHTML = tr > din + 0.001 ? '❌ O troco não pode ser maior que o dinheiro contado.' : `Vai para o envelope: <strong>${$c(din - tr)}</strong>`;
          el.style.color = tr > din + 0.001 ? '#B91C1C' : '#166534';
        };
        document.getElementById('cx-troco')?.addEventListener('input', _recolhe);
        document.querySelector('.cx-forma[data-forma="Dinheiro"]')?.addEventListener('input', _recolhe);

        document.getElementById('btn-cx-confirm')?.addEventListener('click', async (ev) => {
          if (!reg?._id) { toast('❌ Caixa não encontrado'); S._modal = ''; render(); return; }
          const btn = ev.currentTarget; if (btn.disabled) return;
          const valoresInformados = _lerFormas();
          const totalInformado = Object.values(valoresInformados).reduce((s,v)=>s+v,0);
          const observacao = (document.getElementById('cx-obs')?.value || '').trim();
          const trocoDeixado = parseFloat(document.getElementById('cx-troco')?.value);
          if (!Number.isFinite(trocoDeixado) || trocoDeixado < 0) { toast('❌ Informe quanto fica de troco na gaveta (pode ser 0)'); document.getElementById('cx-troco')?.focus(); return; }
          if (trocoDeixado > (valoresInformados.Dinheiro || 0) + 0.001) { toast('❌ O troco não pode ser maior que o dinheiro contado'); return; }
          // Fase 1 (Marcia 08/dez/2026): o servidor grava hora, quem fechou e
          // calcula a diferença; caixa fechado não muda mais.
          btn.disabled = true;
          let regFechado;
          try {
            regFechado = await POST('/caixa/' + reg._id + '/fechar', { valoresInformados, previstoForma, trocoDeixado, observacao });
            await syncCaixaFromBackend({ silent: true, force: true });
          } catch (e) {
            btn.disabled = false;
            toast('❌ ' + (e.message || 'Não foi possível fechar o caixa. Tente de novo.'), true);
            if (e?.status === 409) { S._modal = ''; await syncCaixaFromBackend({ silent: true, force: true }); render(); }
            return;
          }
          toast('🔒 Caixa encerrado com sucesso!');
          S._modal = `<div class="mo" id="mo"><div class="mo-box" style="max-width:480px;text-align:center;" onclick="event.stopPropagation()">
            <div style="font-size:56px;margin-bottom:10px;">✅</div>
            <div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:800;color:#15803D;margin-bottom:6px;">Caixa Fechado!</div>
            <div style="font-size:13px;color:var(--muted);margin-bottom:18px;line-height:1.5;">
              Fechamento registrado às <strong>${regFechado.fechamento.hora}</strong><br>
              Total informado: <strong>${$c(totalInformado)}</strong>
              ${podeVerPrevisto ? `<br>Diferença: <strong style="color:${Math.abs(regFechado.fechamento.diferenca)<0.01?'var(--leaf)':regFechado.fechamento.diferenca<0?'var(--red)':'var(--gold)'}">${regFechado.fechamento.diferenca>=0?'+':''}${$c(regFechado.fechamento.diferenca)}</strong>` : ''}
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              <button class="btn btn-primary" id="btn-gerar-recibo" style="padding:13px;font-weight:800;">🖨️ Gerar Recibo de Fechamento</button>
              <button class="btn btn-ghost" id="btn-mo-close-final">Fechar</button>
            </div>
          </div></div>`;
          render();
          setTimeout(() => {
            document.getElementById('btn-mo-close-final')?.addEventListener('click', () => { S._modal = ''; render(); });
            document.getElementById('btn-gerar-recibo')?.addEventListener('click', async () => {
              try {
                if (!Array.isArray(S._relCaixaRegs)) S._relCaixaRegs = [];
                const jaTem = S._relCaixaRegs.some(r => (r._id||r.id) === (regFechado._id||regFechado.id) || (r.date === regFechado.date && r.unit === regFechado.unit));
                if (!jaTem) S._relCaixaRegs.push(regFechado);
                const { gerarReciboCaixa } = await import('./relatorios.js');
                gerarReciboCaixa({ id: regFechado._id || regFechado.id || '', date: regFechado.date, unit: regFechado.unit });
              } catch(e) { toast('❌ Erro ao gerar recibo: ' + (e.message || ''), true); }
            });
          }, 50);
        });
      }, 50);
    };
  }

  // Reimprimir: o recibo de fechamento (antes imprimia a tela inteira).
  {
    const _el = document.getElementById('btn-reimprimir-caixa');
    if (_el) _el.onclick = async () => {
      const reg = getCaixaRegistrosSync().find(r => String(r.date||'').slice(0,10) === hoje && r.unit === unit && r.fechamento);
      if (!reg) return toast('❌ Fechamento não encontrado');
      if (!Array.isArray(S._relCaixaRegs)) S._relCaixaRegs = [];
      if (!S._relCaixaRegs.some(r => (r._id||r.id) === (reg._id||reg.id))) S._relCaixaRegs.push(reg);
      const { gerarReciboCaixa } = await import('./relatorios.js');
      gerarReciboCaixa({ id: reg._id || reg.id || '', date: reg.date, unit: reg.unit });
    };
  }

  // Reabrir (só gerência, com motivo — o fechamento antigo fica guardado).
  {
    const _el = document.getElementById('btn-reabrir-caixa');
    if (_el) _el.onclick = async () => {
      const reg = getCaixaRegistrosSync().find(r => String(r.date||'').slice(0,10) === hoje && r.unit === unit && r.fechamento);
      if (!reg?._id) return toast('❌ Fechamento não encontrado');
      const motivo = (prompt('Motivo para reabrir o caixa de hoje (fica registrado):') || '').trim();
      if (!motivo) return;
      try {
        await POST('/caixa/' + reg._id + '/reabrir', { motivo });
        await syncCaixaFromBackend({ silent: true, force: true });
        render();
        toast('🔓 Caixa reaberto');
      } catch (e) { toast('❌ ' + (e.message || 'Não foi possível reabrir'), true); }
    };
  }
}
