// ── HELPERS ──────────────────────────────────────────────────
import { S, papelReal } from '../state.js';
import { _isEntregador } from '../services/auth.js';

// ── TOAST ────────────────────────────────────────────────────
export function toast(msg, err = false){
  S.toast = { msg, err };
  // Se modal aberto: atualiza toast in-place sem re-render (preserva event listeners)
  if(S._modal){
    let t = document.getElementById('_fv_toast');
    if(!t){
      t = document.createElement('div');
      t.id = '_fv_toast';
      t.className = 'toast';
      document.getElementById('root')?.appendChild(t);
    }
    t.textContent = msg;
    t.style.background = err ? 'var(--red)' : '';
    t.style.display = 'flex';
    clearTimeout(t._timer);
    t._timer = setTimeout(()=>{ t.style.display='none'; S.toast=null; }, 3500);
    return;
  }
  import('../main.js').then(m => m.render()).catch(()=>{});
  clearTimeout(toast._hideTimer);
  toast._hideTimer = setTimeout(()=>{ S.toast=null; import('../main.js').then(m => m.render()).catch(()=>{}); }, 3500);
}

// ── SET PAGE ─────────────────────────────────────────────────
// Mapa de nomes de página para URL slug
const PAGE_SLUGS = {
  dashboard:'dashboard', pdv:'vendas', caixa:'caixa', pedidos:'pedidos',
  clientes:'clientes', produtos:'produtos', categorias:'categorias',
  estoque:'estoque', producao:'producao', expedicao:'expedicao',
  ponto:'ponto', financeiro:'financeiro', relatorios:'relatorios',
  alertas:'alertas', whatsapp:'whatsapp', usuarios:'usuarios',
  colaboradores:'colaboradores', impressao:'impressao', backup:'backup',
  config:'configuracoes', ecommerce:'ecommerce', orcamento:'orcamentos',
  entregador:'entregador', notasFiscais:'notas-fiscais',
  cartoes:'cartoes', polaroids:'polaroids', canecas:'canecas', escala:'escala', recibos:'recibos', acompanhamento:'acompanhamento',
};
// SLUG_TO_PAGE: aceita tanto /vendas (novo) quanto /pdv (legado) para compat
const SLUG_TO_PAGE = Object.fromEntries(Object.entries(PAGE_SLUGS).map(([k,v])=>[v,k]));
SLUG_TO_PAGE['pdv'] = 'pdv'; // redirect legado

// Mapeamento de página → módulo de permissão
// 'alertas' (Notificacoes) NAO requer permissao especifica — qualquer
// usuario logado pode ver suas proprias notificacoes operacionais.
const PAGE_TO_MOD = {
  dashboard:'dashboard', pdv:'pdv', caixa:'caixa', pedidos:'orders',
  clientes:'clients', produtos:'products', categorias:'products',
  estoque:'stock', producao:'production', expedicao:'delivery',
  ponto:'ponto', financeiro:'financial', relatorios:'reports',
  whatsapp:'whatsapp', usuarios:'users',
  colaboradores:'users', impressao:'impressao', backup:'backup',
  config:'config', ecommerce:'ecommerce', orcamento:'pdv', // orçamento fica no PDV (Marcia 21/dez)
  entregador:'delivery', notasFiscais:'notasFiscais',
  rh:'rh', metas:'reports', meuPainel:'_alwaysOn', escala:'_alwaysOn',
  alertas:'alertas', auditLogs:'auditLogs', agenteTI:'agenteTI',
};

export function setPage(p, pushHistory=true){
  if(_isEntregador()){ toast('❌ Acesso restrito'); return; }

  // Valida permissão da página destino
  const mod = PAGE_TO_MOD[p];
  // '_alwaysOn' = pagina liberada para qualquer colab logado (Meu Painel)
  if (mod === '_alwaysOn') { _doSetPage(p, pushHistory); return; }
  if(mod){
    // Import dinâmico do can() para evitar circular dep
    import('../services/auth.js').then(({ can }) => {
      if(!can(mod)){
        toast('🔒 Você não tem permissão para acessar este módulo', true);
        return;
      }
      _doSetPage(p, pushHistory);
    });
    return;
  }
  _doSetPage(p, pushHistory);
}

function _doSetPage(p, pushHistory){
  if(p==='producao') S._prodDate = new Date().toISOString().split('T')[0];
  // Orçamento: módulo removido
  if(p==='relatorios'){ S._repView='list'; S._repDraft=null; }
  if(p==='categorias'){ S._catExpanded=null; }
  S.page=p; S.sidebarOpen=false;
  localStorage.setItem('fv_page', p);
  const slug = PAGE_SLUGS[p] || p;
  if(pushHistory) history.pushState({page:p}, '', '/'+slug);
  import('../main.js').then(m => m.render()).catch(()=>{});
}

// Ler página da URL ao carregar
export function getPageFromURL(){
  const path = window.location.pathname.replace(/^\/+/,'').replace(/\/+$/,'');
  return SLUG_TO_PAGE[path] || null;
}

// ── SEARCH ORDERS ────────────────────────────────────────────
// Filtra por numero do pedido, nome do cliente ou telefone (correspondencia exata)
// Busca flexivel em pedidos: numero (parcial), nome (parcial) ou
// ultimos digitos do telefone (a partir de 4 digitos).
// Exemplos:
//   "12"       → acha #0012, #0123, #1200
//   "maria"    → acha todas as Marias
//   "1234"     → acha telefones que TERMINAM em 1234
//   "929123"   → acha telefones que TERMINAM em 929123
// ── BUSCA SERVER-SIDE ────────────────────────────────────────
// Quando o cache local (S.orders) nao contem o pedido antigo, faz uma
// busca no backend em /orders?q=termo e mescla os resultados em S.orders.
// Executado em background (nao bloqueia a UI) — sem duplicacao de pedidos.
let _serverSearchTimer = null;
let _lastServerSearchQ = '';

// Mescla uma lista de pedidos vinda do servidor dentro de S.orders sem
// duplicar. Pedido que ja existe no cache e ATUALIZADO (o do servidor pode
// trazer campos que a versao light nao tinha). Retorna quantos entraram novos.
async function _mergeOrders(results){
  const { S } = await import('../state.js');
  if (!Array.isArray(results) || !results.length) return 0;
  const idx = new Map();
  (S.orders || []).forEach((o, i) => { if (o?._id) idx.set(String(o._id), i); });
  let added = 0;
  for (const o of results) {
    if (!o?._id) continue;
    const id = String(o._id);
    if (idx.has(id)) S.orders[idx.get(id)] = { ...S.orders[idx.get(id)], ...o };
    else { S.orders.push(o); idx.set(id, S.orders.length - 1); added++; }
  }
  return added;
}

// Código do pedido no iFood/Giuliana (Marcia 15/dez). Antes de 13/nov ele era
// anotado na observação: procura lá também, só nesses dois canais.
export function casaLocalizador(o, termo) {
  const t = String(termo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!t) return true;
  const rx = new RegExp(t.split('').join('[\\s-]*'), 'i');
  if (rx.test(String(o.localizador || '')) || rx.test(String(o.ifoodOrderId || ''))) return true;
  return /ifood|giuli/i.test(String(o.source || '')) && rx.test(String(o.notes || o.observacoes || ''));
}

// ── BUSCA AVANÇADA NO SERVIDOR (forçar carregamento) ─────────
// Busca direto no backend combinando termo + observação + canal + período,
// e mescla o resultado no cache local. Diferente do debounce automático:
// roda na hora, sem limite de termo curto e sem cache de termo repetido.
// Usada pelo botão "⚡ Forçar busca no servidor" no módulo de Pedidos.
export async function fetchOrdersAdvanced({ q = '', notes = '', source = '', from = '', to = '', localizador = '' } = {}){
  const { GET } = await import('../services/api.js');
  const params = [];
  if (String(q||'').trim())      params.push('q='      + encodeURIComponent(String(q).trim()));
  if (String(notes||'').trim())  params.push('notes='  + encodeURIComponent(String(notes).trim()));
  if (String(localizador||'').trim()) params.push('localizador=' + encodeURIComponent(String(localizador).trim()));
  if (String(source||'').trim()) params.push('source=' + encodeURIComponent(String(source).trim()));
  if (/^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
    params.push('from=' + from, 'to=' + to);
  }
  if (!params.length) return { added: 0, total: 0, vazio: true };
  // light=true reduz muito o payload (o backend já devolve notes no light).
  params.push('light=true');
  const results = await GET('/orders?' + params.join('&'));
  const added = await _mergeOrders(results);
  // Zera o cache de termo pra não bloquear uma busca automática seguinte
  _lastServerSearchQ = '';
  return { added, total: Array.isArray(results) ? results.length : 0, vazio: false };
}

export function triggerServerOrderSearch(q){
  const term = String(q||'').trim();
  if (term.length < 2) return; // nao busca termos muito curtos
  if (term === _lastServerSearchQ) return; // ja buscou o mesmo termo
  clearTimeout(_serverSearchTimer);
  _serverSearchTimer = setTimeout(async () => {
    try {
      const { GET } = await import('../services/api.js');
      // light=true: payload ~70% menor. O backend inclui `notes` no light,
      // entao a busca por observacao continua funcionando no cache local.
      const results = await GET('/orders?light=true&q=' + encodeURIComponent(term));
      // Marca termo como buscado SEMPRE (mesmo se vazio) — evita DDoS
      // interno se o usuario continuar digitando algo que nao existe.
      _lastServerSearchQ = term;
      const added = await _mergeOrders(results);
      if (added) {
        console.log(`[search] +${added} pedidos do servidor para termo "${term}"`);
        const { render } = await import('../main.js');
        render();
      }
    } catch(e) {
      console.warn('[search] servidor indisponivel:', e.message);
    }
  }, 400);
}

// ── DATA SEGURA (sem bug de fuso) ────────────────────────────
// Recebe uma data em qualquer formato comum do sistema e retorna um Date
// fixado em 12:00 do dia LOCAL — evita o bug classico onde 'YYYY-MM-DD'
// e parseado como UTC e em Manaus (UTC-4) volta um dia.
//   '2026-04-29'              → Date local 2026-04-29 12:00
//   '2026-04-29T00:00:00.000Z'→ Date local 2026-04-29 12:00
//   Date | timestamp           → mesma data local 12:00
export function parseLocalDate(input){
  if (!input) return null;
  // Se ja e Date
  if (input instanceof Date) {
    if (isNaN(input.getTime())) return null;
    return new Date(input.getFullYear(), input.getMonth(), input.getDate(), 12, 0, 0);
  }
  const s = String(input);
  // Formato YYYY-MM-DD ou YYYY-MM-DDTxx:yy:zz
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10) - 1;
    const d = parseInt(m[3], 10);
    return new Date(y, mo, d, 12, 0, 0); // 12h LOCAL evita off-by-one
  }
  // Outros formatos: tenta parse padrao + corrige para 12h local
  const d = new Date(s);
  if (isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
}

// Formata uma data do pedido em pt-BR sem bug de fuso.
// fmt: 'curta' (28/04/26), 'longa' (qua, 28 de abril 2026), 'iso' (2026-04-28)
export function formatOrderDate(input, fmt = 'curta'){
  const d = parseLocalDate(input);
  if (!d) return '';
  if (fmt === 'iso') {
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }
  if (fmt === 'longa') {
    return d.toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'long', year:'numeric' });
  }
  if (fmt === 'comanda') {
    return d.toLocaleDateString('pt-BR', { weekday:'short', day:'2-digit', month:'2-digit', year:'2-digit' });
  }
  return d.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'2-digit' });
}

// ── EXCLUSAO COM SENHA ──────────────────────────────────────
// Senha de protecao para colaboradoras nao-admin excluirem registros
// (Cliente / Pedido / Produto / Categoria). Admin nao precisa.
export const SENHA_EXCLUSAO = '2233';

// Cache em memoria por sessao: uma vez digitada a senha correta,
// nao pede de novo no mesmo modulo por 5 minutos (UX — evita prompt
// a cada exclusao em massa).
const _exclSessao = new Map(); // module → expiresAt

// Retorna true se pode excluir (admin OU senha correta digitada agora).
// Mostra prompt nativo se necessario.
export function autorizaExclusao(modulo = 'item') {
  const u = S.user || {};
  const isAdmin = u.role === 'Administrador' || u.cargo === 'admin' || u.cargo === 'Administrador';
  if (isAdmin) return true;

  // Cache de 5 min
  const now = Date.now();
  const exp = _exclSessao.get(modulo) || 0;
  if (now < exp) return true;

  const pwd = prompt(`🔒 Exclusão protegida.\n\nDigite a senha de alteração para excluir este ${modulo}:`);
  if (pwd === null) return false; // cancelou
  if (String(pwd).trim() !== SENHA_EXCLUSAO) {
    toast('❌ Senha incorreta. Exclusão bloqueada.', true);
    return false;
  }
  _exclSessao.set(modulo, now + 5 * 60 * 1000);
  return true;
}

export function searchOrders(orders, q){
  if(!q) return orders;
  const raw = q.trim();
  if(!raw) return orders;
  const t        = raw.toLowerCase();
  const tDigits  = raw.replace(/\D/g,''); // so os digitos do termo buscado
  const tNoHash  = t.replace(/^#/,'');
  const isOnlyDigits = tDigits.length > 0 && tDigits === raw.replace(/\s/g,'');

  // Tira zeros a esquerda — pra que "00333" e "333" sejam equivalentes
  const stripLeadZeros = (s) => String(s||'').replace(/^0+/, '') || '0';
  const tDigitsNoZ = stripLeadZeros(tDigits);

  return orders.filter(o=>{
    // ─ 1) Numero do pedido (parcial, com ou sem zeros a esquerda) ─
    // Aceita o numero salvo como '00333' OU '333' (pedidos antigos sem
    // padding). Tambem aceita prefixo 'LE', 'IF', etc — bate em qualquer
    // parte da string.
    const numRaw = String(o.orderNumber || o.numero || '').toLowerCase().replace('#','');
    const numDigits = numRaw.replace(/\D/g,'');
    const numDigitsNoZ = stripLeadZeros(numDigits);
    const matchNum =
      (tNoHash  && numRaw.includes(tNoHash))                        ||
      (tDigits  && numDigits && numDigits.includes(tDigits))        ||
      // Comparacao SEM zeros a esquerda (cobre 00333 vs 333)
      (tDigitsNoZ && numDigitsNoZ && (
        numDigitsNoZ === tDigitsNoZ ||
        numDigitsNoZ.includes(tDigitsNoZ)
      ));
    if (matchNum) {
      // Evita falso positivo quando termo for telefone longo
      if (tDigits.length <= 6 || numDigits === tDigits) return true;
    }

    // ─ 2) Telefone: aceita ULTIMOS N digitos (a partir de 4) ─
    // Ex: 92999998877 → busca por '8877', '998877', '9998877' todos acham
    const phone = (o.clientPhone||o.client?.phone||o.recipientPhone||'').replace(/\D/g,'');
    if(isOnlyDigits && tDigits.length >= 4 && phone.endsWith(tDigits)) return true;
    // Tambem mantem match exato para telefone completo
    if(tDigits.length >= 8 && phone === tDigits) return true;

    // ─ 3) Nome do CLIENTE que fez a compra (parcial, case-insensitive) ─
    const cname = (o.client?.name||o.clientName||'').toLowerCase();
    if(cname.includes(t)) return true;

    // ─ 3b) Nome do DESTINATARIO (recipient) — usuaria pediu pra incluir ─
    const rname = (o.recipient||o.recipientName||'').toLowerCase();
    if (rname && rname.includes(t)) return true;

    // ─ 3c) BAIRRO de entrega (delivery) ─
    const bairro = (o.deliveryNeighborhood||o.bairro||o.address?.neighborhood||'').toLowerCase();
    if (bairro && bairro.includes(t)) return true;

    // ─ 3d) UNIDADE DE RETIRADA (pickup / retirada na loja) ─
    const pickupUnit = (o.pickupUnit||o.retiradaLoja||o.unidade||o.unit||'').toLowerCase();
    if (pickupUnit && pickupUnit.includes(t)) return true;

    // ─ 3e) OBSERVAÇÕES do pedido (usuária pediu) ─
    const obs = String(o.notes||o.observacoes||o.obs||'').toLowerCase();
    if (obs && obs.includes(t)) return true;

    // Localizador do iFood/Giuliana também na busca geral (Marcia 15/dez).
    if (o.localizador && String(o.localizador).toLowerCase().includes(t)) return true;

    // ─ 3f) E-MAIL do cliente (pedidos do site / checkout) ─
    // Antes a busca NÃO cobria e-mail: procurar pelo e-mail do cliente não
    // achava o pedido mesmo ele existindo. Cobre clientEmail e variações.
    const cemail = String(o.clientEmail || o.client?.email || o.customerEmail || o.email || '').toLowerCase();
    if (cemail && cemail.includes(t)) return true;

    // ─ 3g) VENDEDORA (quem vendeu / lançou) — Marcia out/2026. Sem acento:
    // 'jessica' acha 'Jéssica'.
    const semAc = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const vend = semAc([o.vendedorNome, o.createdByName, o.criadoPorNome].filter(Boolean).join(' '));
    if (vend && t.length >= 3 && vend.includes(semAc(t))) return true;

    // ─ 4) Nome / SKU / categoria do produto nos itens do pedido ─
    // Usuaria buscando por "Cesta", "Buque", "LE0245" etc precisa
    // encontrar todos os pedidos que contem aquele produto.
    // Fallback p/ pedidos ANTIGOS (sem item.code): faz lookup em
    // S.products pelo item.id ou item.productId pra pegar o codigo.
    const items = Array.isArray(o.items) ? o.items : [];
    for (const it of items) {
      const pname = String(it.name || it.productName || it.nome || it.produto || '').toLowerCase();
      let pcode  = String(it.code || it.sku || it.productCode || it.codigo || '').toLowerCase();
      const pcat  = String(it.category || it.categoria || '').toLowerCase();
      // Fallback: procura o produto pelo id pra pegar o codigo
      if (!pcode && (it.id || it.productId)) {
        try {
          const pid = String(it.productId || it.id || '').split(':')[0]; // remove sufixo de cor
          const prod = (S.products || []).find(p => String(p._id) === pid);
          if (prod) pcode = String(prod.code || prod.sku || prod.codigo || '').toLowerCase();
        } catch(_){}
      }
      if (pname && pname.includes(t)) return true;
      if (pcode && pcode.includes(t)) return true;
      if (pcat && pcat.includes(t))   return true;
    }

    return false;
  });
}

// ── ACTIVITY LOG ─────────────────────────────────────────────
// Registra atividades (montagem/expedição/entrega) no cache local
// e sincroniza com o backend `/api/activities` para visibilidade
// entre dispositivos. Falha silenciosamente se a API estiver offline.
export function getActivities(){
  try{ return JSON.parse(localStorage.getItem('fv_activities')||'[]'); }
  catch(e){ return []; }
}

export function logActivity(type, order, meta){
  if(!S.user || !order) return;
  const activity = {
    id: Date.now()+'_'+Math.random().toString(36).slice(2,7),
    userId: S.user._id,
    userName: S.user.name||S.user.nome||'',
    userRole: papelReal(),
    userEmail: (S.user.email||'').toLowerCase(),
    userUnit: S.user.unit||S.user.unidade||'',  // 07/jun: registra unidade
    colabId: S.user.colabId||S.user.id||S.user._id,
    type,
    orderId: order._id,
    orderNumber: order.orderNumber||'—',
    clientName: order.clientName||order.cliente?.nome||'',
    // Histórico não leva foto: pesava no servidor e no aparelho (Marcia 04/nov).
    items: (order.items||[]).map(({ userPhotos, ...it }) => it),
    total: order.total||0,
    // Marcia (07/jun/2026): metadados extras pra log detalhado.
    // Ex: falta_pago → { metodo, valorRecebido, troco, jaPago, novoTotal }
    //     status_change → { de, para }
    //     edicao → { campos: ['endereco', 'recipient', ...] }
    //     cancelamento → { motivo }
    meta: meta || null,
    date: new Date().toISOString(),
  };
  // Cache local (sempre) — trimando pra ultimas 200 atividades
  // (antes acumulava infinitamente e enchia o localStorage)
  try{
    const acts = getActivities();
    acts.push(activity);
    // Mantem so as 200 mais recentes (antes da ordem importar)
    const trimmed = acts.length > 200 ? acts.slice(-200) : acts;
    try {
      localStorage.setItem('fv_activities', JSON.stringify(trimmed));
    } catch (quotaErr) {
      // Tenta de novo com menos atividades
      try { localStorage.setItem('fv_activities', JSON.stringify(trimmed.slice(-50))); }
      catch(_) { /* deixa pra la — fica so em memoria */ }
    }
  }catch(e){ /* localStorage cheio — ignora */ }

  // Sincroniza com backend (silencioso se offline)
  import('../services/api.js').then(m => {
    if(typeof m.POST !== 'function') return;
    // Descricao automatica enriquecida com metadados
    let desc = `${type} — ${order.orderNumber||''} ${activity.clientName||''}`.trim();
    if (meta) {
      if (type === 'falta_pago' && meta.valorRecebido) {
        desc = `Falta-pago R$ ${Number(meta.valorRecebido).toFixed(2)} via ${meta.metodo||'?'} — Pedido ${order.orderNumber||''} (${activity.clientName||'cliente'})`;
      } else if (type === 'status_change' && meta.de && meta.para) {
        desc = `Status: ${meta.de} → ${meta.para} — Pedido ${order.orderNumber||''}`;
      } else if (type === 'cancelamento' && meta.motivo) {
        desc = `Cancelado: ${meta.motivo} — Pedido ${order.orderNumber||''}`;
      } else if (type === 'edicao' && Array.isArray(meta.campos)) {
        desc = `Editou ${meta.campos.join(', ')} — Pedido ${order.orderNumber||''}`;
      } else if (type === 'mp_aprovado') {
        // 07/jun/2026: aprovacao automatica pelo Mercado Pago
        desc = `💳 Aprovado automaticamente pelo Mercado Pago${meta.mpPaymentId ? ` (ID ${meta.mpPaymentId})` : ''} — Pedido ${order.orderNumber||''}`;
      }
    }
    m.POST('/activities', {
      type,
      description: desc,
      orderId: order._id,
      user: activity.userName,
      userEmail: activity.userEmail,
      userId: activity.userId,
      userUnit: activity.userUnit,
      colabId: activity.colabId,
      total: activity.total,
      items: activity.items,
      meta: activity.meta,
      date: activity.date,
    }).catch(()=>{ /* fallback: localStorage já tem */ });
  }).catch(()=>{});
}

// ── BARRA DE BUSCA DE PEDIDOS (HTML reutilizavel) ────────────
// Placeholder padrao: NAO inclui emoji 🔍 (a lupa ja vem no <span> a esquerda).
// Chamadores antigos podem passar string com emoji — removemos antes de renderizar.
export function renderOrderSearchBar(placeholder='Cliente · Destinatário · Nº pedido · Vendedora · Produto · Bairro'){
  const q = S._orderSearch||'';
  // Sanitiza placeholder: remove lupa duplicada se algum chamador antigo passou.
  const cleanPlaceholder = String(placeholder).replace(/^\s*🔍\s*/, '').trim();
  return`<div style="position:relative;max-width:480px;">
    <span style="position:absolute;left:9px;top:50%;transform:translateY(-50%);font-size:14px;pointer-events:none;">🔍</span>
    <input class="fi" id="order-search-input" value="${q}"
      placeholder="${cleanPlaceholder}"
      title="Busque por: nº do pedido (ex: 12 ou 0012), nome do cliente, destinatário, produto, bairro de entrega, ou últimos dígitos do celular. Quando há busca, os outros filtros são ignorados."
      style="padding-left:30px;font-size:12px;"/>
    ${q?`<button id="order-search-clear" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;color:var(--muted);font-size:16px;line-height:1;" title="Limpar busca">✕</button>`:''}
  </div>`;
}
