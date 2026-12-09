import { S, BAIRROS_MANAUS } from '../state.js';
import { $c, $d, sc, ini, segc, esc } from '../utils/formatters.js';
import { GET, POST, PUT, DELETE } from '../services/api.js';
import { toast } from '../utils/helpers.js';
import { can } from '../services/auth.js';
import { invalidateCache } from '../services/cache.js';
import { isVendaRealizada } from '../utils/sales.js';
import { cartaoCreditoHTML, htmlCreditosPendentes } from '../services/creditoCliente.js';

// ── CSV/JSON Import/Export helpers ────────────────────────────
function toCSV(rows, columns){
  const header = columns.join(';');
  const lines = rows.map(r => columns.map(c => {
    const val = c.split('.').reduce((o,k)=>o?.[k], r) ?? '';
    const str = String(val).replace(/"/g,'""');
    return /[;"\n]/.test(str) ? `"${str}"` : str;
  }).join(';'));
  return '\uFEFF' + header + '\n' + lines.join('\n');
}
function downloadFile(content, filename, mime='text/csv'){
  const blob = new Blob([content], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
function parseCSV(text){
  const lines = text.replace(/^\uFEFF/,'').split(/\r?\n/).filter(l=>l.trim());
  if(!lines.length) return [];
  const header = lines[0].split(';');
  return lines.slice(1).map(line => {
    const values = line.split(';');
    const obj = {};
    header.forEach((h,i) => obj[h.trim()] = (values[i]||'').trim());
    return obj;
  });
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

// ── DATAS ESPECIAIS — Funções de acesso (migrado para API) ───
export async function getDatasEspeciais(clientId){
  if(!clientId) return [];
  try {
    const data = await GET('/settings/datas-especiais-'+clientId);
    return data?.value || [];
  } catch {
    // fallback localStorage
    const all = JSON.parse(localStorage.getItem('fv_datas_especiais')||'{}');
    return all[clientId] || [];
  }
}

export async function saveDatasEspeciais(clientId, datas){
  if(!clientId) return;
  try {
    await PUT('/settings/datas-especiais-'+clientId, { value: datas });
  } catch {
    // fallback localStorage
    const all = JSON.parse(localStorage.getItem('fv_datas_especiais')||'{}');
    all[clientId] = datas;
    localStorage.setItem('fv_datas_especiais', JSON.stringify(all));
  }
}

// ── VERIFICA DATAS ESPECIAIS -> gera alertas (executar diariamente) ─
export function checkDatasEspeciaisAlertas(){
  // Leitura sincrona do localStorage como fallback para alertas em render
  const all = JSON.parse(localStorage.getItem('fv_datas_especiais')||'{}');
  const alertas = [];
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const amanha = new Date(hoje); amanha.setDate(hoje.getDate()+1);
  const emDoisDias = new Date(hoje); emDoisDias.setDate(hoje.getDate()+2);

  Object.entries(all).forEach(([clientId, datas])=>{
    const client = S.clients.find(c=>c._id===clientId);
    if(!client) return;
    (datas||[]).forEach(d=>{
      if(!d.data) return;
      // Reconstroi a data com o ANO ATUAL para ver se bate amanha
      const parts = d.data.split('-'); // YYYY-MM-DD ou MM-DD
      const mes = parts.length===3 ? parseInt(parts[1])-1 : parseInt(parts[0])-1;
      const dia = parts.length===3 ? parseInt(parts[2]) : parseInt(parts[1]);
      const dataEsteAno = new Date(hoje.getFullYear(), mes, dia);
      dataEsteAno.setHours(0,0,0,0);
      // Se ja passou este ano, verifica no proximo
      if(dataEsteAno < hoje) dataEsteAno.setFullYear(hoje.getFullYear()+1);

      const diffDias = Math.round((dataEsteAno - hoje) / (1000*60*60*24));

      if(diffDias === 1 || diffDias === 0){
        const urgencia = diffDias === 0 ? 'HOJE' : 'AMANHA';
        alertas.push({
          clientId, client,
          tipo: d.tipo, pessoa: d.pessoa, motivo: d.motivo,
          data: d.data, dataEsteAno, diffDias, urgencia,
        });
      }
    });
  });
  return alertas;
}

// ── Helper sincrono para datas especiais no render ───────────
function getDatasEspeciaisSync(clientId){
  if(!clientId) return [];
  const all = JSON.parse(localStorage.getItem('fv_datas_especiais')||'{}');
  return all[clientId] || [];
}

// ── SISTEMA DE TIERS (CRM) ─────────────────────────────────
// Classifica cliente por quantidade de pedidos concluídos
// Exportado para uso em PDV, Comanda e outros módulos
const TIER_DEFS = {
  diamante:   { tier:'diamante',   label:'Diamante',   icon:'💎', color:'#7C3AED', bg:'#EDE9FE', border:'#C4B5FD' },
  vip:        { tier:'vip',        label:'VIP',        icon:'⭐', color:'#D97706', bg:'#FEF3C7', border:'#FCD34D' },
  recorrente: { tier:'recorrente', label:'Recorrente', icon:'💐', color:'#1D4ED8', bg:'#DBEAFE', border:'#93C5FD' },
  novo:       { tier:'novo',       label:'Novo',       icon:'🌱', color:'#059669', bg:'#D1FAE5', border:'#6EE7B7' },
};

export const TIER_ORDER = ['novo','recorrente','vip','diamante'];

// Permissão para alterar tier manualmente / configurar numeração
// Admin sempre pode; delegável via modulos.clientTier = true
export function canManageClientTier(){
  const u = S.user;
  if(!u) return false;
  if(u.cargo === 'admin' || u.role === 'Administrador') return true;
  if(u.modulos && u.modulos.clientTier === true) return true;
  return false;
}

// Regra (Marcia 03/dez/2026):
//   0-2 pedidos   = Novo
//   3+ pedidos    = Recorrente
//   5+ pedidos    = VIP
//   10+ pedidos   = Diamante — OU 5+ pedidos com ticket médio acima de R$ 350
export const TIER_TICKET_DIAMANTE = 350;
function tierByCount(totalOrders = 0, totalSpent = 0){
  const n = parseInt(totalOrders) || 0;
  const ticket = n > 0 ? (Number(totalSpent) || 0) / n : 0;
  if(n >= 10 || (n >= 5 && ticket > TIER_TICKET_DIAMANTE)) return TIER_DEFS.diamante;
  if(n >= 5)  return TIER_DEFS.vip;
  if(n >= 3)  return TIER_DEFS.recorrente;
  return TIER_DEFS.novo;
}

// Aceita número (legado) OU objeto cliente; respeita tierOverride quando definido
export function getClientTier(input = 0){
  if(input && typeof input === 'object'){
    const ov = input.tierOverride;
    if(ov && TIER_DEFS[ov]) return { ...TIER_DEFS[ov], overridden: true };
    return tierByCount(input.totalOrders || 0, input.totalSpent || 0);
  }
  return tierByCount(input);
}

// Helper: badge HTML do tier (usado em PDV e comanda)
// Aceita número (compat) ou objeto cliente (para respeitar tierOverride)
export function tierBadgeHTML(totalOrdersOrClient, opts = {}){
  const t = getClientTier(totalOrdersOrClient);
  const totalOrders = (totalOrdersOrClient && typeof totalOrdersOrClient === 'object')
    ? (totalOrdersOrClient.totalOrders || 0)
    : totalOrdersOrClient;
  const size = opts.size || 'md'; // xs|sm|md|lg
  const padding = size==='xs' ? '2px 7px' : size==='sm' ? '3px 9px' : size==='lg' ? '6px 14px' : '4px 11px';
  const fontSize = size==='xs' ? '10px' : size==='sm' ? '11px' : size==='lg' ? '14px' : '12px';
  const iconSize = size==='xs' ? '11px' : size==='sm' ? '13px' : size==='lg' ? '18px' : '15px';
  const gap = size==='xs' ? '3px' : '5px';
  const showCount = opts.showCount !== false;
  return `<span title="Nível ${t.label}" style="display:inline-flex;align-items:center;gap:${gap};background:${t.bg};color:${t.color};border:1px solid ${t.border};border-radius:20px;padding:${padding};font-size:${fontSize};font-weight:700;white-space:nowrap;line-height:1.2;">
    <span style="font-size:${iconSize};line-height:1;">${t.icon}</span><span>${t.label}</span>${showCount ? `<span style="opacity:.75;font-weight:500;">· ${totalOrders} ped.</span>` : ''}
  </span>`;
}

// Busca cliente + stats por id/telefone (usado por PDV e comanda)
export function getClientWithStats(identifier){
  if(!identifier) return null;
  const id = identifier._id || identifier;
  const phone = String(identifier.phone || identifier.clientPhone || '').replace(/\D/g,'');

  let client = null;
  if(id && typeof id === 'string'){
    client = (S.clients||[]).find(c => c._id === id);
  }
  if(!client && phone){
    client = (S.clients||[]).find(c => String(c.phone||c.telefone||'').replace(/\D/g,'') === phone);
  }
  if(!client) return null;
  const stats = computeClientStats(client);
  return { ...client, ...stats };
}

// ── ESTATÍSTICAS DE CLIENTE (calculadas dinamicamente a partir de S.orders) ──
function computeClientStats(client){
  const cleanPhone = (p) => (p||'').replace(/\D/g,'');
  const clientPhone = cleanPhone(client.phone || client.telefone);
  const clientId = client._id;
  const clientName = (client.name || client.nome || '').toLowerCase().trim();

  const orders = (S.orders || []).filter(o => {
    // Não conta cancelados nas estatísticas
    if(o.status === 'Cancelado') return false;
    // Match por id/clientId
    if(o.client === clientId || o.clientId === clientId) return true;
    // Match por telefone (mais confiável em pedidos legados)
    if(clientPhone){
      const op = cleanPhone(o.clientPhone || o.cliente?.telefone || '');
      if(op && op === clientPhone) return true;
    }
    // Match por nome exato como fallback (evita match errado)
    if(clientName){
      const on = (o.clientName || o.cliente?.nome || '').toLowerCase().trim();
      if(on && on === clientName) return true;
    }
    return false;
  });

  const totalOrders = orders.length;
  // "Total gasto" só conta vendas realizadas (não cancelado + pagamento válido).
  // Antes somava tudo, inflando o histórico do cliente com pedidos não pagos/cancelados.
  const totalSpent  = orders.filter(isVendaRealizada).reduce((sum, o) => sum + (parseFloat(o.total) || 0), 0);
  // Última compra (mais recente)
  const lastOrder = orders.length > 0
    ? orders.reduce((a, b) => new Date(a.createdAt||0) > new Date(b.createdAt||0) ? a : b)
    : null;
  const ultimaCompra = lastOrder ? lastOrder.createdAt : null;

  return { totalOrders, totalSpent, ultimaCompra, ordersCache: orders };
}

// Enriquece todos os clientes com estatísticas calculadas (não persiste)
function enrichClientsWithStats(clients){
  return clients.map(c => {
    const stats = computeClientStats(c);
    return { ...c, totalOrders: stats.totalOrders, totalSpent: stats.totalSpent, ultimaCompra: stats.ultimaCompra };
  });
}

// ── CLIENTES (out/2026) ───────────────────────────────────────
// Sem busca: RESUMO (números do mês + rankings + datas especiais), calculado
// no servidor com todos os pedidos. Com busca (2+ letras) ou cliente aberto:
// lista de resultados + painel do cliente com o histórico completo.
// Cliente antigo (≈1.600 no banco) só tem os campos em português (nome,
// telefone, endereco{rua,numero,bairro...}). A tela lia name/phone/address e
// abria a edição em branco — salvar dava "Nome é obrigatório". Marcia 30/out.
const _normCliDoc = (c) => {
  if (!c) return c;
  const a = c.address && typeof c.address === 'object' ? c.address : {};
  const e = c.endereco && typeof c.endereco === 'object' ? c.endereco : {};
  return { ...c,
    name: c.name || c.nome || '', phone: c.phone || c.telefone || c.celular || c.whatsapp || '',
    email: c.email || '', birthday: c.birthday || c.aniversario || c.dataNascimento || '',
    address: {
      street: a.street || e.rua || e.logradouro || '', number: a.number || e.numero || '',
      complement: a.complement || e.complemento || '', neighborhood: a.neighborhood || e.bairro || '',
      city: a.city || e.cidade || 'Manaus', state: a.state || a.uf || e.estado || e.uf || 'AM', cep: a.cep || e.cep || '',
    },
  };
};
export const normalizarCliente = _normCliDoc;
let _ins = null, _insLoading = false, _insErr = '';
const _busca = new Map(); // termo → { at, carregando, lista }
const _hist = new Map();  // clientId → { at, carregando, dados }

function _carregarInsights(forcar = false) {
  if (_insLoading || (_ins && !forcar && Date.now() - _ins._at < 5 * 60_000)) return;
  _insLoading = true; _insErr = '';
  GET('/clients/insights').then(r => { _ins = { ...r, _at: Date.now() }; })
    .catch(e => { _insErr = e.message || 'Erro ao carregar'; })
    .finally(() => { _insLoading = false; render(); });
}
function _buscarNoServidor(q) {
  const k = q.toLowerCase();
  const c = _busca.get(k);
  if (c && (c.carregando || Date.now() - c.at < 60_000)) return c;
  const novo = { at: Date.now(), carregando: true, lista: c?.lista || null };
  _busca.set(k, novo);
  GET('/clients/buscar?q=' + encodeURIComponent(q)).then(r => { novo.lista = (r || []).map(_normCliDoc); })
    .catch(() => { novo.lista = novo.lista || []; })
    .finally(() => { novo.carregando = false; novo.at = Date.now(); if ((S._clientSearch || '').trim().toLowerCase() === k) render(); });
  if (_busca.size > 30) _busca.delete(_busca.keys().next().value);
  return novo;
}
function _historicoDe(id) {
  const c = _hist.get(id);
  if (c && (c.carregando || Date.now() - c.at < 60_000)) return c;
  const novo = { at: Date.now(), carregando: true, dados: c?.dados || null };
  _hist.set(id, novo);
  GET('/clients/' + id + '/historico').then(r => { novo.dados = r; })
    .catch(() => {}).finally(() => { novo.carregando = false; novo.at = Date.now(); render(); });
  return novo;
}
// Abre um cliente do resumo (pode não estar entre os carregados no navegador).
export async function abrirClientePorId(id) {
  let c = (S.clients || []).find(x => x._id === id);
  if (!c) { try { c = _normCliDoc(await GET('/clients/' + id)); } catch (_) { c = null; } }
  if (!c) return toast('Cliente não encontrado', true);
  S._clientSel = c; render();
}

const _cc = (c) => $c((Number(c) || 0) / 100);
// Dados financeiros do cliente (gasto, ticket, valores) só para gerência/admin.
// O servidor também não manda os valores para as funcionárias.
function _verValores() {
  const r = String(S.user?.role || '').toLowerCase(), c = String(S.user?.cargo || '').toLowerCase();
  return r === 'administrador' || c === 'admin' || c === 'administrador' || r === 'gerente' || c === 'gerente';
}
const _br = (d) => d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—';
const _wa = (tel) => { let d = String(tel || '').replace(/\D/g, ''); if (d.length >= 12 && d.startsWith('55')) d = d.slice(2); return d ? 'https://wa.me/55' + d : ''; };

function _cabecalhoClientes() {
  return `
<div style="display:flex;gap:8px;margin-bottom:14px;align-items:center;flex-wrap:wrap;">
  <div class="search-box" style="flex:1;min-width:160px;">
    <span class="si">&#128269;</span>
    <input class="fi" id="cli-search" placeholder="Buscar cliente por nome, telefone, e-mail, CPF ou código..." value="${esc(S._clientSearch||'')}"/>
  </div>
  ${S.user?.role === 'Administrador' ? `
    <button class="btn btn-blue btn-sm" id="btn-import-cli">&#128229; Importar</button>
    <button class="btn btn-green btn-sm" id="btn-export-cli">&#128228; Exportar</button>
    <input type="file" id="file-import-cli" accept=".csv,.json" style="display:none" />
  ` : ''}
  <button class="btn btn-primary" id="btn-new-cli">&#10133; Novo Cliente</button>
</div>`;
}

function _linhaRank(i, l, valor, sub) {
  const wa = _wa(l.telefone);
  const abrir = l.clientId ? `data-cli-open="${esc(l.clientId)}"` : `data-cli-tel="${esc(String(l.telefone || '').replace(/\D/g, ''))}"`;
  return `<div ${abrir} style="display:flex;align-items:center;gap:10px;padding:8px 4px;border-bottom:1px solid var(--border);cursor:pointer;">
    <div style="width:22px;text-align:center;font-weight:800;color:var(--muted);font-size:12px;">${i < 3 ? ['🥇','🥈','🥉'][i] : i + 1}</div>
    <div style="flex:1;min-width:0;">
      <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(l.nome)}${l.code ? ` <span style="font-size:10px;color:var(--rose);">#${esc(l.code)}</span>` : ''}</div>
      <div style="font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${sub}</div>
    </div>
    <div style="text-align:right;font-weight:800;font-size:13px;color:var(--leaf);white-space:nowrap;">${valor}</div>
    ${wa ? `<a href="${wa}" target="_blank" title="WhatsApp" onclick="event.stopPropagation()" style="text-decoration:none;font-size:16px;">💬</a>` : ''}
  </div>`;
}

function _cardRank(titulo, ajuda, lista, linha) {
  return `<div class="card" style="padding:12px 14px;">
    <div class="card-title" style="margin-bottom:2px;">${titulo}</div>
    <div style="font-size:11px;color:var(--muted);margin-bottom:6px;">${ajuda}</div>
    ${lista.length ? lista.map(linha).join('') : '<div style="color:var(--muted);font-size:12px;padding:14px 0;text-align:center;">Nada por aqui ainda.</div>'}
  </div>`;
}

// ── RESUMO DE CLIENTES (Marcia 13/nov/2026: mais limpo, só o essencial) ──
// 4 números, um gráfico de novos × voltaram, os últimos pedidos lançados e
// UMA lista com abas (Melhores do mês · Datas especiais · Para reativar).
function _ultimosPedidos(n = 8) {
  const ver = _verValores();
  const lista = [...(S.orders || [])].filter(o => o && o.createdAt && o.status !== 'Cancelado')
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, n);
  const agoTxt = (d) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 1 ? 'agora' : m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : new Date(d).toLocaleDateString('pt-BR'); };
  const canal = (o) => { const t = String(o.source || o.salesChannel || '').toLowerCase(); return t.includes('ecomm') || t === 'site' ? '🌐' : t.includes('ifood') ? '🛵' : String(o.type || o.tipo || '').toLowerCase().includes('balc') ? '🏪' : '💬'; };
  return lista.length ? lista.map(o => `<div ${o.clientPhone ? `data-cli-tel="${esc(String(o.clientPhone).replace(/\D/g, ''))}"` : ''} class="cli-ult">
      <span class="cli-ult-ic">${canal(o)}</span>
      <div style="flex:1;min-width:0;"><div class="cli-ult-n">${esc(o.clientName || 'Cliente')}</div>
        <div class="cli-ult-s">#${esc(o.orderNumber || o.numero || '')} · ${agoTxt(o.createdAt)}${o.createdByName ? ' · ' + esc(o.createdByName) : ''}</div></div>
      ${ver ? `<b class="cli-ult-v">${$c(o.total || 0)}</b>` : ''}
    </div>`).join('') : '<div class="cli-vazio">Nenhum pedido carregado ainda.</div>';
}

function _painelResumoClientes() {
  _carregarInsights();
  if (!_ins) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">${_insErr ? '⚠️ ' + esc(_insErr) : '⏳ Calculando o resumo dos clientes...'}</div>`;
  }
  const k = _ins.kpis;
  const ver = _verValores() && !_ins.semValores;
  const pctN = Math.round((k.taxaRecompra90 || 0) * 100);
  const kpi = (icone, l, v, sub) => `<div class="cli-kpi"><div class="cli-kpi-ic">${icone}</div><div><div class="cli-kpi-v">${v}</div><div class="cli-kpi-l">${l}</div>${sub ? `<div class="cli-kpi-s">${sub}</div>` : ''}</div></div>`;
  // Gráfico: dos que compraram no mês, quantos são novos e quantos já eram clientes.
  const novos = k.novosNoMes || 0, mes = k.compraramNoMes || 0, antigos = Math.max(0, mes - novos);
  const pN = mes ? Math.round(novos / mes * 100) : 0;
  const datasTxt = (d) => d.diasAte === 0 ? '🎉 hoje' : d.diasAte === 1 ? 'amanhã' : `em ${d.diasAte} dias`;
  const aba = ['melhores', 'datas', 'reativar'].includes(S._cliAba) ? S._cliAba : 'melhores';
  const abas = [['melhores', '🏆 Melhores do mês'], ['datas', '🎂 Datas especiais'], ['reativar', '💤 Para reativar']]
    .map(([id, l]) => `<button type="button" class="cli-aba ${aba === id ? 'on' : ''}" onclick="cliAba('${id}')">${l}</button>`).join('');
  const lista = aba === 'melhores' ? _ins.melhoresDoMes.slice(0, 8).map((l, i) => _linhaRank(i, l, ver ? _cc(l.gastoMes) : l.pedidosMes + ' ped.', `${l.pedidosMes} pedido(s) no mês${l.favorito ? ' · ' + esc(l.favorito) : ''}`))
    : aba === 'datas' ? _ins.datasEspeciais.slice(0, 8).map((d, i) => _linhaRank(i, d, datasTxt(d), `${esc(d.tipo)}${d.pessoa ? ' de ' + esc(d.pessoa) : ''} · ${_br(d.quando)}`))
    : _ins.paraReativar.slice(0, 8).map((l, i) => _linhaRank(i, l, l.pedidosTotal + ' ped.', `última compra ${_br(l.ultimaCompra)}`));
  return `<style>
    .cli-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:14px}@media(max-width:760px){.cli-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
    .cli-kpi{background:#fff;border:1px solid var(--border);border-radius:14px;padding:14px 16px;display:flex;gap:12px;align-items:center}
    .cli-kpi-ic{width:40px;height:40px;border-radius:12px;background:#FDF2F8;display:flex;align-items:center;justify-content:center;font-size:19px;flex-shrink:0}
    .cli-kpi-v{font-size:22px;font-weight:800;color:#1E293B;line-height:1.1}.cli-kpi-l{font-size:12px;color:#475569;font-weight:600}.cli-kpi-s{font-size:10.5px;color:var(--muted)}
    .cli-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px}
    .cli-box{background:#fff;border:1px solid var(--border);border-radius:14px;padding:14px 16px}
    .cli-box h3{font-size:14px;font-weight:800;margin:0 0 10px;color:#1E293B}
    .cli-barra{display:flex;height:14px;border-radius:999px;overflow:hidden;background:#F1F5F9;margin:8px 0 6px}
    .cli-leg{display:flex;gap:14px;font-size:11.5px;color:#475569}.cli-leg i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:5px}
    .cli-ult{display:flex;align-items:center;gap:10px;padding:8px 2px;border-bottom:1px solid var(--border);cursor:pointer}.cli-ult:last-child{border-bottom:none}
    .cli-ult-ic{width:30px;height:30px;border-radius:9px;background:#F8FAFC;display:flex;align-items:center;justify-content:center}
    .cli-ult-n{font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.cli-ult-s{font-size:11px;color:var(--muted)}.cli-ult-v{font-size:13px;color:var(--leaf);white-space:nowrap}
    .cli-abas{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px}.cli-aba{border:1px solid var(--border);background:#fff;border-radius:999px;padding:5px 11px;font-size:12px;font-weight:700;cursor:pointer;color:#475569}
    .cli-aba.on{background:#9D174D;border-color:#9D174D;color:#fff}.cli-vazio{color:var(--muted);font-size:12px;padding:14px 0;text-align:center}
  </style>
  <div class="cli-kpis">
    ${kpi('🛍️', 'Compraram no mês', mes.toLocaleString('pt-BR'), ver ? 'ticket médio ' + _cc(k.ticketMedioMes) : '')}
    ${kpi('✨', 'Clientes novos no mês', novos.toLocaleString('pt-BR'), 'primeira compra')}
    ${kpi('🔁', 'Voltaram a comprar', pctN + '%', 'dos ativos em 90 dias')}
    ${kpi('👥', 'Cadastrados', (k.cadastrados || 0).toLocaleString('pt-BR'), (k.ativos90 || 0).toLocaleString('pt-BR') + ' ativos em 90 dias')}
  </div>
  <div class="cli-grid">
    <div class="cli-box">
      <h3>🕘 Últimos pedidos lançados</h3>
      ${_ultimosPedidos(8)}
    </div>
    <div class="cli-box">
      <h3>📊 Quem comprou este mês</h3>
      <div class="cli-barra"><div style="width:${pN}%;background:#F472B6;"></div><div style="width:${100 - pN}%;background:#9D174D;"></div></div>
      <div class="cli-leg"><span><i style="background:#F472B6;"></i>Novos: <b>${novos}</b> (${pN}%)</span><span><i style="background:#9D174D;"></i>Já eram clientes: <b>${antigos}</b> (${100 - pN}%)</span></div>
      <div style="height:1px;background:var(--border);margin:14px 0 10px;"></div>
      <div class="cli-abas">${abas}</div>
      ${lista.length ? lista.join('') : '<div class="cli-vazio">Nada por aqui ainda.</div>'}
    </div>
  </div>
  <div style="font-size:11px;color:var(--muted);margin-top:10px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
    <span>Vendas com pagamento confirmado. Balcão sem cliente identificado fica de fora.</span>
    <a href="#" onclick="event.preventDefault();cliRecarregarResumo()" style="color:var(--muted);">Atualizado ${new Date(_ins.geradoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · atualizar</a>
  </div>`;
}
window.cliAba = (a) => { S._cliAba = a; render(); };
window.cliRecarregarResumo = () => { _ins = null; _carregarInsights(true); render(); };

window._cliHistToggle = () => { S._cliHistTodos = !S._cliHistTodos; render(); };
export function renderClientes(){
  const q = (S._clientSearch||'').trim();
  if (!S._clientSel && q.length < 2) return htmlCreditosPendentes() + _cabecalhoClientes() + _painelResumoClientes();
  return htmlCreditosPendentes() + _renderBuscaEDetalhe();
}

function _renderBuscaEDetalhe(){
  const q = (S._clientSearch||'').trim().toLowerCase();
  // Marcia (jul/2026): busca robusta — nome sem acento e telefone só por
  // dígitos (antes "92 99300" não achava "5592993002433", e "jose" não
  // achava "José"). Casa nome, telefone (dígitos), e-mail e CPF/CNPJ.
  const _normCli = s => String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
  const qn = _normCli(q);
  const qDig = q.replace(/\D/g,'');
  // Busca primeiro no que está carregado; o servidor completa (todos os clientes).
  const _locais = (q.length >= 2 ? (S.clients || []) : []).map(_normCliDoc).filter(c=>{
    if(!q) return true;
    if(_normCli(c.name).includes(qn)) return true;
    if(_normCli(c.email).includes(qn)) return true;
    if(qDig){
      const telDig = String(c.phone||'').replace(/\D/g,'');
      if(telDig.includes(qDig)) return true;
      const docDig = String(c.cpf||c.cnpj||c.cpfCnpj||'').replace(/\D/g,'');
      if(docDig && docDig.includes(qDig)) return true;
    }
    return false;
  });
  const _srv = q.length >= 2 ? _buscarNoServidor(q) : null;
  const _vistos = new Set();
  const _totSrv = new Map(((_srv && _srv.lista) || []).map(c => [c._id, Number(c._pedidos) || 0]));
  const list = enrichClientsWithStats([..._locais, ...((_srv && _srv.lista) || [])]
    .filter(c => c && c._id && !_vistos.has(c._id) && _vistos.add(c._id))).slice(0, 100)
    .map(c => {
      // Total de pedidos: o do servidor (todos) ou o do histórico já aberto.
      const h = _hist.get(c._id)?.dados?.resumo?.pedidos;
      const n = Math.max(c.totalOrders || 0, _totSrv.get(c._id) || 0, Number(h) || 0);
      return n !== c.totalOrders ? { ...c, totalOrders: n } : c;
    });
  const clientsWithStats = list;
  S._filteredClients = list;
  // Se há cliente selecionado, recalcula suas estatísticas (para refletir novos pedidos)
  let sel = S._clientSel
    ? clientsWithStats.find(c => c._id === S._clientSel._id) || enrichClientsWithStats([_normCliDoc(S._clientSel)])[0]
    : null;
  // Totais do cliente vêm do histórico COMPLETO no servidor (o navegador só tem os pedidos recentes).
  const _h = sel ? _historicoDe(sel._id) : null;
  if (sel && _h?.dados?.resumo) sel = { ...sel, totalOrders: _h.dados.resumo.pedidos, totalSpent: _h.dados.resumo.gasto / 100 };

  return`${_cabecalhoClientes()}

<div class="g2">
  <!-- Lista -->
  <div class="card" style="padding:0;overflow:hidden;">
    <div style="padding:12px 14px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
      <span style="font-weight:600">${q ? 'Resultado da busca' : 'Cliente'}</span>
      <span style="font-size:11px;color:var(--muted)">${q ? list.length + ' encontrado(s)' + (_srv && _srv.carregando ? ' · buscando em todos…' : '') : '<a href="#" onclick="event.preventDefault();window.cliVoltarResumo()">← voltar ao resumo</a>'}</span>
    </div>
    ${list.length===0?`<div class="empty" style="padding:30px"><div class="empty-icon">&#128101;</div><p>${q ? ((_srv && _srv.carregando) ? 'Buscando...' : 'Nenhum cliente encontrado') : 'Use a busca para encontrar outro cliente'}</p></div>`:`
    <div style="overflow-x:auto;">
    <table>
      <thead><tr><th>Cliente</th><th>WhatsApp</th><th>Pedidos</th><th></th></tr></thead>
      <tbody>${list.map(c=>`<tr style="cursor:pointer" data-cli="${c._id}">
        <td>
          <div style="display:flex;align-items:center;gap:8px;">
            <div class="av" style="width:30px;height:30px;font-size:11px;">${ini(c.name)}</div>
            <div>
              <div style="font-weight:600;font-size:13px">${c.name}${(()=>{const al=checkDatasEspeciaisAlertas().filter(a=>a.clientId===c._id);const ds=getDatasEspeciaisSync(c._id);return al.length?`<span style="background:var(--red);color:#fff;border-radius:10px;padding:0 5px;font-size:9px;margin-left:4px">&#127874; ${al[0].urgencia}</span>`:ds.length?`<span style="font-size:11px;margin-left:4px;color:var(--muted)">&#127874;&times;${ds.length}</span>`:'';})()}</div>
              ${c.code?`<div style="font-size:10px;color:var(--rose);font-weight:700;letter-spacing:.5px;">#${c.code}</div>`:''}
              ${c.email?`<div style="font-size:10px;color:var(--muted)">${c.email}</div>`:''}
            </div>
          </div>
        </td>
        <td style="color:var(--muted);font-size:12px">${c.phone||'\u2014'}</td>
        <td>
          <div style="display:flex;flex-direction:row;align-items:center;gap:6px;white-space:nowrap;">
            <span style="font-weight:800;color:var(--rose);font-size:16px;line-height:1;">${c.totalOrders||0}</span>
            ${tierBadgeHTML(c, {size:'xs', showCount:false})}
          </div>
        </td>
        <td style="white-space:nowrap;">
          <button type="button" class="btn btn-ghost btn-xs btn-edit-cli" data-cid="${c._id}" title="Editar">&#9998;&#65039; Editar</button>
          <button type="button" class="btn-del-cli" data-cid="${c._id}" style="background:var(--red-l);color:var(--red);border:1px solid rgba(220,38,38,.2);border-radius:6px;padding:3px 7px;cursor:pointer;font-size:12px;">&#128465;&#65039; Excluir</button>
        </td>
      </tr>`).join('')}</tbody>
    </table>
    </div>`}
  </div>

  <!-- Painel direito: detalhe ou vazio -->
  ${sel ? `
  <div>
  <div class="card">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
      <div style="display:flex;align-items:center;gap:10px;">
        <div class="av" style="width:44px;height:44px;font-size:16px;">${ini(sel.name)}</div>
        <div>
          <div style="font-weight:700;font-size:15px">${sel.name}</div>
          <div style="display:flex;align-items:center;gap:6px;margin-top:2px;flex-wrap:wrap;">
            ${sel.code?`<span style="font-size:11px;color:var(--rose);font-weight:700;background:var(--rose-l);padding:1px 7px;border-radius:10px;">#${sel.code}</span>`:''}
            <span style="font-size:10px;font-weight:700;background:${sel.tipoPessoa==='PJ'?'#5B21B6':'#059669'};color:#fff;padding:2px 7px;border-radius:10px;">${sel.tipoPessoa==='PJ'?'🏢 PJ':'👤 PF'}</span>
          </div>
          ${(() => {
            if(sel.tipoPessoa==='PJ' && sel.cnpj) return `<div style="font-size:10px;color:var(--muted);margin-top:2px;font-family:monospace;">CNPJ: ${sel.cnpj}${sel.inscEstadual?' · IE: '+sel.inscEstadual:''}</div>`;
            if(sel.cpf) return `<div style="font-size:10px;color:var(--muted);margin-top:2px;font-family:monospace;">CPF: ${sel.cpf}</div>`;
            return '';
          })()}
        </div>
      </div>
      <button class="btn btn-ghost btn-sm" id="btn-cli-close">&times;</button>
    </div>

    ${(()=>{
      const t = getClientTier(sel);
      const canEdit = canManageClientTier();
      const ad = sel.address || {};
      const end = [ad.street && (ad.street + (ad.number ? ', ' + ad.number : '')), ad.complement, ad.neighborhood, ad.cep && 'CEP ' + ad.cep].filter(Boolean).map(esc).join(' · ');
      const info = (rot, val) => val ? `<div style="min-width:0;"><div style="font-size:10px;color:var(--muted);">${rot}</div><div style="font-size:12.5px;font-weight:600;overflow-wrap:anywhere;">${val}</div></div>` : '';
      return `
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <span style="background:${t.bg};border:1.5px solid ${t.border};color:${t.color};border-radius:999px;padding:3px 10px;font-size:12px;font-weight:800;">${t.icon} ${t.label}${t.overridden?' · manual':''}</span>
        ${canEdit ? `<button type="button" class="btn btn-ghost btn-xs" id="btn-edit-tier" data-cid="${sel._id}" title="Alterar nível manualmente">✏️ nível</button>` : ''}
        <span style="font-size:12px;color:var(--muted);"><b style="color:var(--rose);font-size:15px;">${sel.totalOrders||0}</b> pedido(s)${_verValores() ? ` · <b style="color:var(--leaf);">${$c(sel.totalSpent||0)}</b>` : ''}</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px 12px;margin-bottom:10px;">
        ${info('WhatsApp', esc(sel.phone||''))}${info('E-mail', esc(sel.email||''))}${info('Aniversário', sel.birthday ? '🎂 ' + esc(sel.birthday) : '')}
      </div>
      ${end ? `<div style="padding:8px 10px;background:var(--cream);border-radius:8px;margin-bottom:10px;font-size:12px;">📍 ${end}</div>` : ''}`;
    })()}

    ${sel.notes?`<div style="padding:10px;background:var(--petal);border-radius:8px;margin-bottom:12px;font-size:12px;">
      <div style="font-size:10px;color:var(--muted);margin-bottom:3px;">&#128221; Observacoes</div>
      ${sel.notes}
    </div>`:''}

    <div style="display:flex;gap:6px;flex-wrap:wrap;">
      <a href="https://wa.me/55${(sel.phone||'').replace(/\\D/g,'')}" target="_blank" class="btn btn-green btn-sm">&#128241; WhatsApp</a>
      <button type="button" class="btn btn-primary btn-sm btn-edit-cli-detail" data-cid="${sel._id}">&#9998;&#65039; Editar</button>
      <button class="btn btn-ghost btn-sm" id="btn-cli-new-order">&#128722; Novo Pedido</button>
      <button type="button" class="btn-del-cli-detail" data-cid="${sel._id}" style="background:var(--red-l);color:var(--red);border:1px solid rgba(220,38,38,.2);border-radius:8px;padding:8px 16px;cursor:pointer;font-size:13px;font-weight:600;">&#128465;&#65039; Excluir</button>
    </div>
  </div>

  ${cartaoCreditoHTML(sel)}

  ${(()=>{
    const client = sel;
    // Histórico completo do servidor; enquanto carrega, usa os pedidos já baixados.
    const clientOrders = (_h?.dados?.pedidos) || S.orders
      .filter(o => {
        if (o.client === client._id || o.clientId === client._id) return true;
        const clientPhone = (client.phone || client.telefone || '').replace(/\D/g,'');
        const orderPhone = (o.clientPhone || o.cliente?.telefone || '').replace(/\D/g,'');
        if (clientPhone && orderPhone && clientPhone === orderPhone) return true;
        return false;
      })
      .sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
    const _r = _h?.dados?.resumo;
    return `
    <div class="card" style="margin-top:16px;">
      <div class="card-title" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <span>&#128230; Historico de Compras</span>
        <span style="font-size:11px;color:var(--muted);">${clientOrders.length} ${clientOrders.length===1?'pedido':'pedidos'}${_h?.carregando && !_h?.dados ? ' · carregando todos…' : ''}</span>
      </div>
      ${_r ? `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px;font-size:11px;">
        <div style="background:var(--cream);border-radius:8px;padding:6px;"><div style="color:var(--muted);">Compras</div><strong>${_r.compras}</strong></div>
        ${_verValores() && _r.ticket != null ? `<div style="background:var(--cream);border-radius:8px;padding:6px;"><div style="color:var(--muted);">Ticket médio</div><strong>${_cc(_r.ticket)}</strong></div>` : ''}
        <div style="background:var(--cream);border-radius:8px;padding:6px;"><div style="color:var(--muted);">Primeira</div><strong>${_br(_r.primeira)}</strong></div>
        <div style="background:var(--cream);border-radius:8px;padding:6px;"><div style="color:var(--muted);">Última</div><strong>${_br(_r.ultima)}</strong></div>
      </div>` : ''}
      ${clientOrders.length === 0 ? `
        <div style="text-align:center;padding:30px 20px;color:var(--muted);">
          <div style="font-size:36px;margin-bottom:8px;opacity:.5;">&#128203;</div>
          <div style="font-size:13px;">Nenhum pedido registrado</div>
        </div>
      ` : `
        <div style="max-height:500px;overflow-y:auto;">
          ${clientOrders.slice(0, S._cliHistTodos ? 200 : 10).map(o => {
            const num = ((o.orderNumber||o.numero||'')+'').replace(/^PED-?/i,'');
            const numFmt = num ? '#'+num.padStart(5,'0') : '\u2014';
            const itemsList = (o.items||[]).map(i => `${i.qty||i.quantidade||1}x ${esc(i.name||i.nome||'')}`).join(', ');
            return `
            <div style="display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--border);padding:7px 2px;flex-wrap:wrap;">
              <span style="font-weight:800;color:var(--rose);font-size:12px;min-width:58px;">${numFmt}</span>
              <span style="color:var(--muted);font-size:11px;min-width:70px;">${$d(o.createdAt)}</span>
              <span style="flex:1;min-width:140px;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${itemsList}${o.recipient ? ' · para ' + esc(o.recipient) : ''}">${itemsList || '\u2014'}</span>
              ${_verValores() ? `<span style="font-weight:700;font-size:12px;">${$c(o.total||0)}</span>` : ''}
              <span class="tag ${sc(o.status)}" style="font-size:9px;">${o.status||'\u2014'}</span>
              <button class="btn btn-ghost btn-xs" data-repeat-order="${o._id}" title="Repetir pedido">🔄</button>
              <button class="btn btn-ghost btn-xs" data-view-order="${o._id}" title="Ver detalhes">👁️</button>
            </div>`;
          }).join('')}
          ${clientOrders.length > 10 ? `<div style="text-align:center;margin-top:8px;"><button type="button" class="btn btn-ghost btn-sm" onclick="window._cliHistToggle()">${S._cliHistTodos ? '▲ Mostrar só os 10 últimos' : '▼ Ver todos os ' + clientOrders.length + ' pedidos'}</button></div>` : ''}
        </div>
      `}
    </div>`;
  })()}
  </div>
  ` : `
  <div class="card" style="display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;min-height:220px;color:var(--muted);">
    <div style="font-size:42px">&#128100;</div>
    <div style="font-size:13px">Selecione um cliente para ver detalhes</div>
  </div>`}
</div>`;
}

// ── MODAL: ADICIONAR DATA ESPECIAL ────────────────────────────
export async function showAddDataEspecialModal(clientId, onSave){
  const TIPOS = ['Aniversario','Namoro','Casamento','Dia das Maes','Dia dos Pais','Formatura','Outro'];
  const prevModal = S._modal;
  S._modal=`<div class="mo" id="mo-data" onclick="if(event.target===this){document.getElementById('mo-data').remove();}">
  <div class="mo-box" style="max-width:420px;" onclick="event.stopPropagation()">
    <div style="font-family:'Playfair Display',serif;font-size:17px;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid var(--border);">
      &#127874; Nova Data Especial
    </div>
    <div class="fr2" style="gap:10px;">
      <div class="fg">
        <label class="fl">Tipo da data *</label>
        <select class="fi" id="de-tipo">
          ${TIPOS.map(t=>`<option>${t}</option>`).join('')}
        </select>
      </div>
      <div class="fg">
        <label class="fl">Nome da pessoa *</label>
        <input class="fi" id="de-pessoa" placeholder="Ex: Maria, Esposa, Mae"/>
      </div>
      <div class="fg">
        <label class="fl">Data (dia/mes) *</label>
        <input class="fi" id="de-data" type="date" max="2099-12-31"/>
      </div>
      <div class="fg">
        <label class="fl">Motivo / Observacao</label>
        <input class="fi" id="de-motivo" placeholder="Ex: Bouquet surpresa"/>
      </div>
    </div>
    <div style="background:var(--petal);border-radius:8px;padding:10px;font-size:11px;color:var(--rose);margin-top:8px;margin-bottom:16px;">
      &#128161; O sistema alertara automaticamente 1 dia antes desta data todo ano.
    </div>
    <div style="display:flex;gap:8px;">
      <button class="btn btn-primary" id="btn-de-save" style="flex:1;justify-content:center;">&#128190; Salvar Data</button>
      <button class="btn btn-ghost" id="btn-de-cancel">Cancelar</button>
    </div>
  </div></div>`;
  await render();

  document.getElementById('btn-de-cancel')?.addEventListener('click',()=>{
    S._modal=''; render();
    if(onSave) onSave();
  });
  document.getElementById('btn-de-save')?.addEventListener('click', async ()=>{
    const tipo   = document.getElementById('de-tipo')?.value||'';
    const pessoa = document.getElementById('de-pessoa')?.value?.trim()||'';
    const data   = document.getElementById('de-data')?.value||'';
    const motivo = document.getElementById('de-motivo')?.value?.trim()||'';

    if(!pessoa) return toast('Nome da pessoa e obrigatorio');
    if(!data)   return toast('Data e obrigatoria');

    // Valida data
    const d = new Date(data);
    if(isNaN(d.getTime())) return toast('Data invalida');

    const datas = await getDatasEspeciais(clientId||'');
    // Evita duplicata
    const existe = datas.find(x=>x.tipo===tipo&&x.pessoa===pessoa&&x.data===data);
    if(existe) return toast('Esta data ja esta cadastrada');

    datas.push({tipo, pessoa, data, motivo, criadoEm: new Date().toISOString()});
    await saveDatasEspeciais(clientId||'', datas);
    toast(`Data "${tipo} de ${pessoa}" cadastrada!`);
    S._modal=''; render();
    if(onSave) onSave();
  });
}

// ── MODAL CLIENTE ─────────────────────────────────────────────
export async function showClientModal(client=null){
  if (client) client = _normCliDoc(client);
  const edit = !!client;
  // Reset de senha do cliente (loja): só na EDIÇÃO e só Admin/Gerente.
  const podeTrocarSenha = edit && (
    S.user?.role === 'Administrador' || S.user?.role === 'Gerente' ||
    ['admin','gerente'].includes(String(S.user?.cargo||'').toLowerCase())
  );
  const SEGMENTS = ['Novo','Frequente','VIP','Corporativo','Inativo'];
  const datasSync = getDatasEspeciaisSync(client?._id||'');

  S._modal=`<div class="mo" id="mo" onclick="if(event.target===this){S._modal='';render();}">
  <div class="mo-box" style="max-width:560px;" onclick="event.stopPropagation()">
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid var(--border);">
    <div style="font-family:'Playfair Display',serif;font-size:18px;">${edit?'&#9998;&#65039; Editar':'&#10133; Novo'} Cliente</div>
    <button onclick="S._modal='';render();" style="background:none;border:none;font-size:22px;cursor:pointer;color:var(--muted)">&times;</button>
  </div>

  <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin-bottom:8px;">&#128100; Dados do Cliente</div>

  <!-- Tipo: PF ou PJ (obrigatório) -->
  <div class="fg" style="margin-bottom:10px;">
    <label class="fl">Tipo de cliente <span style="color:var(--red)">*</span></label>
    <div style="display:flex;gap:8px;">
      <label style="flex:1;background:${(client?.tipoPessoa||'PF')==='PF'?'var(--rose-l)':'var(--cream)'};border:2px solid ${(client?.tipoPessoa||'PF')==='PF'?'var(--rose)':'var(--border)'};border-radius:10px;padding:10px 14px;cursor:pointer;display:flex;align-items:center;gap:8px;transition:all .15s;">
        <input type="radio" name="cm-tipo" value="PF" ${(client?.tipoPessoa||'PF')==='PF'?'checked':''} id="cm-tipo-pf" style="cursor:pointer;"/>
        <span style="font-weight:600;">👤 Pessoa Física (CPF)</span>
      </label>
      <label style="flex:1;background:${client?.tipoPessoa==='PJ'?'var(--rose-l)':'var(--cream)'};border:2px solid ${client?.tipoPessoa==='PJ'?'var(--rose)':'var(--border)'};border-radius:10px;padding:10px 14px;cursor:pointer;display:flex;align-items:center;gap:8px;transition:all .15s;">
        <input type="radio" name="cm-tipo" value="PJ" ${client?.tipoPessoa==='PJ'?'checked':''} id="cm-tipo-pj" style="cursor:pointer;"/>
        <span style="font-weight:600;">🏢 Pessoa Jurídica (CNPJ)</span>
      </label>
    </div>
  </div>

  <div class="fr2">
    <div class="fg" style="grid-column:span 2"><label class="fl" id="cm-name-label">${client?.tipoPessoa==='PJ'?'Razão Social':'Nome completo'} <span style="color:var(--red)">*</span></label>
      <input class="fi" id="cm-name" value="${esc(client?.name||'')}" placeholder="${client?.tipoPessoa==='PJ'?'Razão Social da empresa':'Nome do cliente'}"/></div>
    <div class="fg"><label class="fl">Celular/WhatsApp *</label>
      <input class="fi" id="cm-phone" value="${esc(client?.phone||'')}" placeholder="(92) 9xxxx-xxxx"/></div>
    <!-- CPF (PF) -->
    <div class="fg" id="cm-cpf-wrap" style="${client?.tipoPessoa==='PJ'?'display:none;':''}">
      <label class="fl">CPF <span style="font-size:10px;color:var(--muted);font-weight:400;">(opcional — usado para emitir NFC-e)</span></label>
      <input class="fi" id="cm-cpf" value="${esc(client?.cpf||'')}" placeholder="000.000.000-00" maxlength="14" inputmode="numeric"/>
    </div>
    <!-- CNPJ (PJ) -->
    <div class="fg" id="cm-cnpj-wrap" style="${client?.tipoPessoa==='PJ'?'':'display:none;'}">
      <label class="fl">CNPJ <span style="font-size:10px;color:var(--muted);font-weight:400;">(obrigatório para emitir NF-e)</span></label>
      <input class="fi" id="cm-cnpj" value="${esc(client?.cnpj||'')}" placeholder="00.000.000/0000-00" maxlength="18" inputmode="numeric"/>
    </div>
    <!-- Inscrição Estadual (PJ) -->
    <div class="fg" id="cm-ie-wrap" style="${client?.tipoPessoa==='PJ'?'':'display:none;'}">
      <label class="fl">Inscrição Estadual <span style="font-size:10px;color:var(--muted);font-weight:400;">(deixe em branco se ISENTO)</span></label>
      <input class="fi" id="cm-ie" value="${esc(client?.inscEstadual||'')}" placeholder="Número da IE ou ISENTO"/>
    </div>
    <div class="fg" id="cm-bday-wrap" style="${client?.tipoPessoa==='PJ'?'display:none;':''}">
      <label class="fl">Aniversário</label>
      <input class="fi" id="cm-bday" type="date" value="${client?.birthday||''}"/>
    </div>
    <div class="fg"><label class="fl">Segmento</label>
      <select class="fi" id="cm-seg">
        ${SEGMENTS.map(s=>`<option ${client?.segment===s?'selected':''}>${s}</option>`).join('')}
      </select>
    </div>
  </div>

  <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin:12px 0 8px;">&#128205; Endereço</div>
  <div class="fr2">
    <div class="fg" style="grid-column:span 2"><label class="fl">Rua</label>
      <input class="fi" id="cm-street" value="${esc(client?.address?.street||'')}" placeholder="Rua, Avenida..."/></div>
    <div class="fg"><label class="fl">Número</label>
      <input class="fi" id="cm-number" value="${esc(client?.address?.number||'')}" placeholder="123"/></div>
    <div class="fg"><label class="fl">Complemento</label>
      <input class="fi" id="cm-compl" value="${esc(client?.address?.complement||'')}" placeholder="Casa 2, apto 101..."/></div>
    <div class="fg"><label class="fl">Bairro</label>
      <input class="fi" id="cm-neigh" value="${esc(client?.address?.neighborhood||'')}" placeholder="Bairro"/></div>
    <div class="fg"><label class="fl">Cidade</label>
      <input class="fi" id="cm-city" value="${esc(client?.address?.city||'Manaus')}" placeholder="Manaus"/></div>
    <div class="fg"><label class="fl">Estado (UF)</label>
      <select class="fi" id="cm-uf">
        ${(()=>{
          const ufs = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
          const sel = client?.address?.state || client?.address?.uf || 'AM';
          return ufs.map(u=>`<option ${u===sel?'selected':''}>${u}</option>`).join('');
        })()}
      </select>
    </div>
    <div class="fg"><label class="fl">CEP</label>
      <input class="fi" id="cm-cep" value="${esc(client?.address?.cep||'')}" placeholder="00000-000" maxlength="9"/></div>
  </div>

  <!-- ── DATAS ESPECIAIS ──────────────────────────────────── -->
  <hr style="margin:14px 0;border-color:var(--border)"/>
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
    <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;">&#127874; Datas Especiais</div>
    <button type="button" id="btn-add-data-especial" class="btn btn-ghost btn-sm">+ Adicionar data</button>
  </div>
  <div id="datas-especiais-list">
    ${(()=>{
      const datas = datasSync;
      if(!datas.length) return '<div style="font-size:11px;color:var(--muted);padding:8px 0;">Nenhuma data cadastrada.</div>';
      return datas.map((d,i)=>`
      <div class="data-especial-item" style="background:var(--cream);border-radius:8px;padding:8px 10px;margin-bottom:6px;display:flex;align-items:center;gap:8px;">
        <span style="font-size:18px;">${d.tipo==='Aniversario'?'&#127874;':d.tipo==='Namoro'?'&#128149;':d.tipo==='Casamento'?'&#128141;':d.tipo==='Dia das Maes'?'&#128105;':d.tipo==='Dia dos Pais'?'&#128104;':'&#127800;'}</span>
        <div style="flex:1;">
          <div style="font-weight:700;font-size:12px;">${d.tipo} \u2014 ${d.pessoa}</div>
          <div style="font-size:11px;color:var(--muted);">${d.data} ${d.motivo?'\u00B7 '+d.motivo:''}</div>
        </div>
        <button type="button" class="btn-del-data" data-di="${i}" style="background:none;border:none;cursor:pointer;color:var(--red);font-size:14px;">&#128465;&#65039;</button>
      </div>`).join('');
    })()}
  </div>

  ${podeTrocarSenha ? `
  <hr style="margin:14px 0;border-color:var(--border)"/>
  <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1.5px;margin-bottom:8px;">&#128274; Senha de acesso (loja online)</div>
  <div class="fg">
    <label class="fl">Nova senha <span style="font-size:10px;color:var(--muted);font-weight:400;">(deixe em branco para não alterar)</span></label>
    <input class="fi" id="cm-password" type="text" autocomplete="new-password" value="" placeholder="Definir/redefinir senha do cliente" minlength="4"/>
    <div style="font-size:10px;color:var(--muted);margin-top:4px;">Só Admin/Gerente. Útil quando o cliente esquece a senha da loja. Mínimo 4 caracteres.</div>
  </div>
  ` : ''}

  <div class="mo-foot">
    <button class="btn btn-primary" id="btn-cm-save" style="flex:1;justify-content:center;">&#128190; ${edit?'Atualizar':'Cadastrar'}</button>
    <button class="btn btn-ghost" id="btn-cm-cancel">Cancelar</button>
  </div>
  </div></div>`;

  await render();
  document.getElementById('btn-cm-cancel')?.addEventListener('click',()=>{S._modal='';render();});
  document.getElementById('btn-cm-save')?.addEventListener('click',()=>saveClient(client?._id));

  // Mascara CPF no modal
  {
    const cpfEl = document.getElementById('cm-cpf');
    if(cpfEl) cpfEl.addEventListener('input', e => { e.target.value = maskCPF(e.target.value); });
  }
  // Mascara CEP (XXXXX-XXX) + auto-preenchimento via ViaCEP
  {
    const cepEl = document.getElementById('cm-cep');
    if(cepEl){
      let lastCep = '';
      cepEl.addEventListener('input', e => {
        const d = e.target.value.replace(/\D/g,'').slice(0,8);
        e.target.value = d.length > 5 ? d.slice(0,5) + '-' + d.slice(5) : d;
        if(d.length === 8 && d !== lastCep){
          lastCep = d;
          buscarViaCEP(d);
        }
      });
      // Também busca ao colar ou ao sair do campo
      cepEl.addEventListener('blur', () => {
        const d = cepEl.value.replace(/\D/g,'');
        if(d.length === 8 && d !== lastCep){
          lastCep = d;
          buscarViaCEP(d);
        }
      });
    }
  }
  // ViaCEP: preenche rua, bairro, cidade e UF automaticamente
  async function buscarViaCEP(cep){
    try{
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch('https://viacep.com.br/ws/'+cep+'/json/', { signal: ctrl.signal });
      if(!res.ok) return;
      const data = await res.json();
      if(data?.erro) { toast('⚠️ CEP não encontrado'); return; }
      const setIfEmpty = (id, val) => {
        const el = document.getElementById(id);
        if(el && val && !el.value.trim()) el.value = val;
      };
      // Sempre atualiza cidade e UF (são do CEP, não subjetivos)
      const cityEl = document.getElementById('cm-city');
      if(cityEl && data.localidade) cityEl.value = data.localidade;
      const ufEl = document.getElementById('cm-uf');
      if(ufEl && data.uf){
        Array.from(ufEl.options).forEach(o => { if(o.value === data.uf) o.selected = true; });
      }
      // Rua e bairro só preenche se estiverem vazios (respeita edição manual)
      setIfEmpty('cm-street', data.logradouro);
      setIfEmpty('cm-neigh', data.bairro);
      // Foca no campo de número (o que sobra preencher)
      document.getElementById('cm-number')?.focus();
      toast('📍 Endereço preenchido pelo CEP');
    }catch(e){
      if(e.name !== 'AbortError') console.warn('ViaCEP:', e);
    }
  }
  // Mascara CNPJ
  {
    const cnpjEl = document.getElementById('cm-cnpj');
    if(cnpjEl) cnpjEl.addEventListener('input', e => {
      let v = e.target.value.replace(/\D/g,'').slice(0,14);
      if(v.length > 12) v = v.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{0,2})/, '$1.$2.$3/$4-$5');
      else if(v.length > 8) v = v.replace(/^(\d{2})(\d{3})(\d{3})(\d{0,4})/, '$1.$2.$3/$4');
      else if(v.length > 5) v = v.replace(/^(\d{2})(\d{3})(\d{0,3})/, '$1.$2.$3');
      else if(v.length > 2) v = v.replace(/^(\d{2})(\d{0,3})/, '$1.$2');
      e.target.value = v;
    });
  }
  // Toggle PF/PJ — mostra/esconde CPF vs CNPJ+IE e ajusta label do nome
  function applyTipoToggle(tipo){
    const isPJ = tipo === 'PJ';
    const cpfW = document.getElementById('cm-cpf-wrap');
    const cnpjW = document.getElementById('cm-cnpj-wrap');
    const ieW = document.getElementById('cm-ie-wrap');
    const bdayW = document.getElementById('cm-bday-wrap');
    const nameLbl = document.getElementById('cm-name-label');
    const nameInp = document.getElementById('cm-name');
    if(cpfW) cpfW.style.display = isPJ ? 'none' : '';
    if(cnpjW) cnpjW.style.display = isPJ ? '' : 'none';
    if(ieW) ieW.style.display = isPJ ? '' : 'none';
    if(bdayW) bdayW.style.display = isPJ ? 'none' : '';
    if(nameLbl) nameLbl.firstChild.textContent = (isPJ ? 'Razão Social ' : 'Nome completo ');
    if(nameInp) nameInp.placeholder = isPJ ? 'Razão Social da empresa' : 'Nome do cliente';
    // Atualiza highlight das radios
    document.querySelectorAll('input[name="cm-tipo"]').forEach(r => {
      const lbl = r.closest('label');
      if(lbl){
        const selected = r.checked;
        lbl.style.background = selected ? 'var(--rose-l)' : 'var(--cream)';
        lbl.style.borderColor = selected ? 'var(--rose)' : 'var(--border)';
      }
    });
  }
  document.querySelectorAll('input[name="cm-tipo"]').forEach(r => {
    r.addEventListener('change', () => applyTipoToggle(r.value));
  });

  // Datas especiais — adicionar
  document.getElementById('btn-add-data-especial')?.addEventListener('click',()=>{
    showAddDataEspecialModal(client?._id, ()=>showClientModal(client));
  });
  // Datas especiais — remover
  document.querySelectorAll('.btn-del-data').forEach(btn=>btn.addEventListener('click', async ()=>{
    const i = parseInt(btn.dataset.di);
    const datas = await getDatasEspeciais(client?._id||'');
    datas.splice(i,1);
    await saveDatasEspeciais(client?._id||'', datas);
    showClientModal(client);
  }));
}

// ── MASCARA DE CPF ────────────────────────────────────────────
function maskCPF(v){
  const d=(v||'').replace(/\D/g,'').slice(0,11);
  if(d.length>9) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{0,2}).*/,'$1.$2.$3-$4');
  if(d.length>6) return d.replace(/^(\d{3})(\d{3})(\d{0,3}).*/,'$1.$2.$3');
  if(d.length>3) return d.replace(/^(\d{3})(\d{0,3}).*/,'$1.$2');
  return d;
}

// ── SALVAR CLIENTE ────────────────────────────────────────────
export async function saveClient(editId=null){
  // Rastreia cliques impacientes em 'Salvar Cliente' (cadastro novo/edit).
  import('../services/colabAlerts.js').then(m => m.trackImpatientClick?.('Salvar Cliente')).catch(()=>{});
  // Anti-double-click — lock em variavel global
  if (window._savingClient) {
    toast('⏳ Já estamos salvando, aguarde...', false);
    return;
  }
  // Feedback visual no botao
  const _btn = document.getElementById('btn-cm-save');
  const _origHtml = _btn?.innerHTML;
  if (_btn) {
    _btn.disabled = true;
    _btn.style.opacity = '0.7';
    _btn.style.cursor = 'not-allowed';
    _btn.innerHTML = '⏳ Salvando...';
  }
  const _restoreBtn = () => {
    if (_btn) {
      _btn.disabled = false;
      _btn.style.opacity = '1';
      _btn.style.cursor = 'pointer';
      _btn.innerHTML = _origHtml || '💾 Salvar';
    }
  };

  // Tipo (PF/PJ) — obrigatório
  const tipoRadio = document.querySelector('input[name="cm-tipo"]:checked');
  const tipoPessoa = tipoRadio?.value || 'PF';

  const name  = document.getElementById('cm-name')?.value?.trim()||'';
  const phone = document.getElementById('cm-phone')?.value?.trim()||'';
  const cpf   = tipoPessoa === 'PF' ? (document.getElementById('cm-cpf')?.value?.trim()||'') : '';
  const cnpj  = tipoPessoa === 'PJ' ? (document.getElementById('cm-cnpj')?.value?.trim()||'') : '';
  const ie    = tipoPessoa === 'PJ' ? (document.getElementById('cm-ie')?.value?.trim()||'') : '';
  const bday  = tipoPessoa === 'PF' ? (document.getElementById('cm-bday')?.value||'') : '';
  const seg   = document.getElementById('cm-seg')?.value||'Novo';
  const addr  = {
    street:       document.getElementById('cm-street')?.value?.trim()||'',
    number:       document.getElementById('cm-number')?.value?.trim()||'',
    neighborhood: document.getElementById('cm-neigh')?.value?.trim()||'',
    cep:          document.getElementById('cm-cep')?.value?.trim()||'',
    complement:   document.getElementById('cm-compl')?.value?.trim()||'',
    city:         document.getElementById('cm-city')?.value?.trim()||'Manaus',
    state:        document.getElementById('cm-uf')?.value||'AM',
  };

  const _bail = (m) => { _restoreBtn(); toast(m, true); return; };
  if(!tipoPessoa) return _bail('❌ Selecione se é Pessoa Física ou Jurídica');
  if(!name)  return _bail(`❌ ${tipoPessoa==='PJ'?'Razão Social':'Nome'} é obrigatório`);
  if(!phone) return _bail('❌ Celular é obrigatório');
  if(tipoPessoa === 'PJ' && cnpj){
    const d = cnpj.replace(/\D/g,'');
    if(d.length !== 14) return _bail('❌ CNPJ deve ter 14 dígitos');
  }
  if(tipoPessoa === 'PF' && cpf){
    const d = cpf.replace(/\D/g,'');
    if(d.length !== 11) return _bail('❌ CPF deve ter 11 dígitos');
  }

  // Duplicate check: same name + same phone (digits only)
  const duplicate = S.clients.find(c => {
    if (editId && c._id === editId) return false; // Skip self when editing
    const sameName = (c.name||c.nome||'').toLowerCase().trim() === name.toLowerCase().trim();
    const samePhone = (c.phone||c.telefone||'').replace(/\D/g,'') === phone.replace(/\D/g,'');
    return sameName && samePhone;
  });
  if (duplicate) {
    _restoreBtn();
    toast('\u26A0\uFE0F J\u00E1 existe um cliente com esse nome e celular \u2014 busque pela lista', true);
    return;
  }

  // Lock global durante o POST (sobrevive a re-renders)
  window._savingClient = true;
  S.loading=true; try{render();}catch(e){}
  try{
    const payload={
      name, phone,
      tipoPessoa,
      cpf: cpf || undefined,
      cnpj: cnpj || undefined,
      inscEstadual: ie || undefined,
      birthday: bday || undefined,
      segment: seg,
      address: addr,
      // Espelho em português (site e cadastros antigos leem esses campos).
      nome: name, telefone: phone,
      endereco: { rua: addr.street, numero: addr.number, complemento: addr.complement, bairro: addr.neighborhood, cidade: addr.city, estado: addr.state, cep: addr.cep },
      unit: S.user.unit === 'Todas' ? 'Loja Novo Aleixo' : S.user.unit,
    };
    let c;
    if(editId){
      // Nova senha do cliente (campo só existe pra admin/gerente). Vai SÓ no
      // PUT — não entra no cache local (não guardamos senha em memória).
      const _novaSenha = document.getElementById('cm-password')?.value?.trim();
      const putBody = _novaSenha ? { ...payload, newPassword: _novaSenha } : payload;
      c = await PUT('/clients/'+editId, putBody);
      S.clients = S.clients.map(x=>x._id===editId?{...x,...payload,...(c||{})}:x);
      if(S._clientSel?._id===editId) S._clientSel={...S._clientSel,...payload,...(c||{})};
    } else {
      // Numeração inicial configurável em /config (apenas permissionados alteram)
      const cfg = JSON.parse(localStorage.getItem('fv_config')||'{}');
      const start = parseInt(cfg.clientCodeStart) || 1;
      // Maior código numérico já existente (ignora formatos não-numéricos)
      const maxExisting = (S.clients||[]).reduce((max, cl) => {
        const m = String(cl.code||'').match(/(\d+)$/);
        const n = m ? parseInt(m[1]) : 0;
        return n > max ? n : max;
      }, 0);
      const nextNum = Math.max(start, maxExisting + 1);
      // Sem prefixo "CLI-" — apenas o número, mostrado como #1001 nas telas
      const code = String(nextNum).padStart(4, '0');
      c = await POST('/clients',{...payload,code});
      // So adiciona se nao esta no cache (idempotente)
      if(c?._id && !S.clients.some(x => String(x._id) === String(c._id))) {
        S.clients.unshift(c);
      }
    }
    invalidateCache('clients');
    // SUCESSO: fecha modal, libera lock, mostra confirmacao destacada
    const jaExistia = c?._alreadyExisted;
    S._modal = '';
    window._savingClient = false;
    S.loading=false; render();
    toast(editId
      ? `✅ ${name} atualizado!`
      : (jaExistia
          ? `ℹ️ ${name} ja estava cadastrado — selecionado`
          : `✅ ${name} cadastrado com sucesso!`));
  }catch(e){
    // ERRO: NAO fecha modal — user pode corrigir e salvar de novo.
    // Mensagem detalhada conforme tipo de erro.
    window._savingClient = false;
    S.loading=false; render();
    _restoreBtn();
    const msg = e?.message || 'Erro desconhecido';
    const isDup = /já existe|duplicad|409|E11000|already exists/i.test(msg);
    const isNet = /network|fetch|failed|timeout|abort/i.test(msg);
    const detalhado = isDup
      ? '⚠️ Cliente duplicado (telefone ou CPF/CNPJ ja existe no banco). Busque pela lista.'
      : isNet
        ? '🌐 Sem conexão com o servidor. Verifique a internet e tente novamente.'
        : '❌ Erro ao salvar: '+msg;
    toast(detalhado, true);
    console.error('[saveClient] Erro completo:', e);
  }
}

// ── EXCLUIR CLIENTE ───────────────────────────────────────────
export async function deleteClient(id){
  const c = S.clients.find(x=>x._id===id);
  if(!c) return;
  // Validacao de exclusao: admin direto, demais com senha 2233
  const { autorizaExclusao } = await import('../utils/helpers.js');
  if (!autorizaExclusao('cliente')) return;
  window._delClientId = id;
  S._modal=`<div class="mo" id="mo" onclick="if(event.target===this){S._modal='';render();}">
  <div class="mo-box" style="max-width:360px;text-align:center;" onclick="event.stopPropagation()">
  <div style="font-size:40px;margin-bottom:10px">&#9888;&#65039;</div>
  <div style="font-family:'Playfair Display',serif;font-size:17px;margin-bottom:6px">Excluir Cliente?</div>
  <div style="font-size:12px;color:var(--muted);margin-bottom:18px;"><strong>${c.name}</strong><br>${c.phone||''}</div>
  <div style="display:flex;gap:8px;justify-content:center;">
    <button class="btn btn-red" id="btn-confirm-del-cli" style="padding:10px 20px;">&#128465;&#65039; Excluir</button>
    <button class="btn btn-ghost" id="btn-cancel-del-cli">Cancelar</button>
  </div></div></div>`;
  await render();

  document.getElementById('btn-confirm-del-cli')?.addEventListener('click',()=>confirmDeleteClient());
  document.getElementById('btn-cancel-del-cli')?.addEventListener('click',()=>{S._modal='';render();});
}

export function confirmDeleteClient(){
  const id = window._delClientId; if(!id) return;
  const c = S.clients.find(x=>x._id===id);
  DELETE('/clients/'+id).then(()=>{
    S.clients=S.clients.filter(x=>x._id!==id);
    if(S._clientSel?._id===id) S._clientSel=null;
    S._modal=''; window._delClientId=null;
    invalidateCache('clients');
    render();
    toast((c?.name||'Cliente')+' excluido');
  }).catch(e=>toast('Erro: '+e.message));
}

// ── OVERRIDE MANUAL DE TIER ───────────────────────────────────
export async function showTierOverrideModal(clientId){
  if(!canManageClientTier()){ toast('Sem permissão para alterar nível'); return; }
  const c = S.clients.find(x=>x._id===clientId);
  if(!c) return;
  const current = c.tierOverride || '';
  const auto = tierByCount(c.totalOrders||0);
  const options = TIER_ORDER.map(k=>{
    const d = TIER_DEFS[k];
    const sel = current===k ? 'selected' : '';
    return `<option value="${k}" ${sel}>${d.icon} ${d.label}</option>`;
  }).join('');
  S._modal = `<div class="mo" id="mo" onclick="if(event.target===this){S._modal='';render();}">
  <div class="mo-box" style="max-width:420px;" onclick="event.stopPropagation()">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
      <div style="font-family:'Playfair Display',serif;font-size:18px;">Alterar Nível</div>
      <button class="btn btn-ghost btn-sm" id="btn-tier-close">&times;</button>
    </div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">
      <strong>${c.name}</strong> — ${c.totalOrders||0} pedido(s)<br>
      Nível automático: ${auto.icon} ${auto.label}
    </div>
    <label style="display:block;font-size:12px;margin-bottom:4px;">Nível manual</label>
    <select class="fi" id="tier-select" style="margin-bottom:10px;">
      <option value="">— Automático (por pedidos) —</option>
      ${options}
    </select>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">
      ${current ? `<button class="btn btn-ghost" id="btn-tier-clear">Remover override</button>` : ''}
      <button class="btn btn-primary" id="btn-tier-save">Salvar</button>
    </div>
  </div></div>`;
  await render();
  document.getElementById('btn-tier-close')?.addEventListener('click',()=>{S._modal='';render();});
  document.getElementById('btn-tier-save')?.addEventListener('click',()=>{
    const val = document.getElementById('tier-select').value;
    saveTierOverride(clientId, val || null);
  });
  document.getElementById('btn-tier-clear')?.addEventListener('click',()=>{
    saveTierOverride(clientId, null);
  });
}

export async function saveTierOverride(clientId, tierKey){
  if(!canManageClientTier()){ toast('Sem permissão'); return; }
  try{
    const payload = { tierOverride: tierKey || null };
    const c = await PUT('/clients/'+clientId, payload);
    S.clients = S.clients.map(x=>x._id===clientId?{...x,tierOverride:payload.tierOverride,...(c||{})}:x);
    if(S._clientSel?._id===clientId) S._clientSel = {...S._clientSel, tierOverride: payload.tierOverride};
    invalidateCache('clients');
    S._modal=''; render();
    toast(tierKey ? 'Nível alterado manualmente' : 'Voltou para nível automático');
  }catch(e){
    toast('Erro: '+(e.message||''));
  }
}

// ── BIND EVENTS (chamado apos render) ─────────────────────────
export function bindClientesEvents(){
  // Busca com debounce — evita re-render a cada tecla (perde foco do input)
  const _si = document.getElementById('cli-search');
  if (_si) {
    let _searchTimer = null;
    _si.addEventListener('input', e => {
      S._clientSearch = e.target.value;
      clearTimeout(_searchTimer);
      _searchTimer = setTimeout(() => {
        render();
        // Restaura foco + cursor no final apos o render
        setTimeout(() => {
          const el = document.getElementById('cli-search');
          if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        }, 10);
      }, 300);
    });
    _si.addEventListener('keydown', e => {
      if (e.key === 'Escape') { S._clientSearch = ''; render(); }
      if (e.key === 'Enter')  { clearTimeout(_searchTimer); render(); }
    });
  }

  // Novo cliente
  document.getElementById('btn-new-cli')?.addEventListener('click',()=>showClientModal());

  // ── Importar (admin) ──
  document.getElementById('btn-import-cli')?.addEventListener('click',()=>{
    document.getElementById('file-import-cli')?.click();
  });
  document.getElementById('file-import-cli')?.addEventListener('change', async e=>{
    const file = e.target.files?.[0]; if(!file) return;
    try{
      const text = await file.text();
      const rows = file.name.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseCSV(text);
      if(!Array.isArray(rows) || !rows.length) return toast('Arquivo vazio ou invalido');
      let ok=0, fail=0;
      for(let i=0;i<rows.length;i++){
        toast(`Importando ${i+1} de ${rows.length}...`);
        const r = rows[i];
        const payload = {
          name:    r.nome || r.name || '',
          phone:   r.telefone || r.phone || '',
          email:   r.email || '',
          cpf:     r.cpf || '',
          address: {
            neighborhood: r['endereco.bairro'] || r.bairro || '',
            city:         r['endereco.cidade'] || r.cidade || 'Manaus',
          },
          unit: S.user?.unit==='Todas' ? 'Loja Novo Aleixo' : (S.user?.unit||'Loja Novo Aleixo'),
        };
        if(!payload.name){ fail++; continue; }
        try{
          const c = await POST('/clients', payload);
          if(c?._id) S.clients.unshift(c);
          ok++;
        }catch(err){ fail++; }
      }
      invalidateCache('clients');
      render();
      toast(`Importados: ${ok} · Falhas: ${fail}`);
    }catch(err){ toast('Erro ao importar: '+(err.message||'')); }
    e.target.value = '';
  });

  // ── Exportar (admin) ──
  document.getElementById('btn-export-cli')?.addEventListener('click',()=>{
    const cols = ['nome','telefone','email','cpf','endereco.bairro','endereco.cidade'];
    const src  = Array.isArray(S._filteredClients) ? S._filteredClients : S.clients;
    const rows = src.map(c=>({
      nome: c.name||'',
      telefone: c.phone||'',
      email: c.email||'',
      cpf: c.cpf||'',
      endereco: { bairro: c.address?.neighborhood||'', cidade: c.address?.city||'' },
    }));
    const csv = toCSV(rows, cols);
    downloadFile(csv, 'clientes-'+new Date().toISOString().split('T')[0]+'.csv');
    toast('Exportados '+rows.length+' clientes');
  });

  // Selecionar cliente na tabela
  document.querySelectorAll('[data-cli]').forEach(row=>{
    row.addEventListener('click', e=>{
      if(e.target.closest('button')) return;
      const id = row.dataset.cli;
      // Resultado da busca pode vir do servidor (não está em S.clients).
      S._clientSel = S.clients.find(c=>c._id===id) || (S._filteredClients||[]).find(c=>c._id===id) || null;
      render();
    });
  });

  // Resumo: abrir cliente dos rankings / datas especiais
  document.querySelectorAll('[data-cli-open]').forEach(el => el.addEventListener('click', () => abrirClientePorId(el.dataset.cliOpen)));
  // Sem cadastro: busca pelo telefone
  document.querySelectorAll('[data-cli-tel]').forEach(el => el.addEventListener('click', () => {
    const t = el.dataset.cliTel; if (!t) return;
    S._clientSearch = t; S._clientSel = null; render();
  }));

  // Fechar painel detalhe
  document.getElementById('btn-cli-close')?.addEventListener('click',()=>{
    S._clientSel=null; render();
  });
  window.cliVoltarResumo = () => { S._clientSel = null; S._clientSearch = ''; render(); };

  // Novo pedido a partir do detalhe
  document.getElementById('btn-cli-new-order')?.addEventListener('click',()=>setPage('pdv'));

  // Override manual de tier (botão no card de nível do detalhe)
  document.getElementById('btn-edit-tier')?.addEventListener('click',()=>{
    const cid = document.getElementById('btn-edit-tier').dataset.cid;
    showTierOverrideModal(cid);
  });

  // Editar da tabela
  document.querySelectorAll('.btn-edit-cli').forEach(btn=>btn.addEventListener('click',()=>{
    const c = S.clients.find(x=>x._id===btn.dataset.cid);
    if(c) showClientModal(c);
  }));

  // Editar do detalhe
  document.querySelectorAll('.btn-edit-cli-detail').forEach(btn=>btn.addEventListener('click',()=>{
    const c = S.clients.find(x=>x._id===btn.dataset.cid);
    if(c) showClientModal(c);
  }));

  // Excluir da tabela
  document.querySelectorAll('.btn-del-cli').forEach(btn=>btn.addEventListener('click',()=>{
    deleteClient(btn.dataset.cid);
  }));

  // Excluir do detalhe
  document.querySelectorAll('.btn-del-cli-detail').forEach(btn=>btn.addEventListener('click',()=>{
    deleteClient(btn.dataset.cid);
  }));

  // Historico de Compras — Repetir pedido
  document.querySelectorAll('[data-repeat-order]').forEach(btn=>btn.addEventListener('click',()=>{
    repeatOrder(btn.dataset.repeatOrder);
  }));

  // Historico de Compras — Ver detalhes
  document.querySelectorAll('[data-view-order]').forEach(btn=>btn.addEventListener('click',()=>{
    if(typeof window.showOrderViewModal === 'function'){
      window.showOrderViewModal(btn.dataset.viewOrder);
    }
  }));
}

// ── REPETIR PEDIDO ────────────────────────────────────────────
export function repeatOrder(orderId){
  const o = S.orders.find(x => x._id === orderId);
  if(!o){ toast('Pedido nao encontrado'); return; }

  import('../state.js').then(m => {
    const PDV = m.PDV;
    if(typeof m.resetPDV === 'function'){ try{ m.resetPDV(); }catch(e){} }

    PDV.cart = (o.items||[]).map((i, idx) => ({
      id: i.product || i.produtoId || 'it_'+idx,
      name: i.name || i.nome || '',
      price: i.unitPrice || i.preco || 0,
      qty:   i.qty   || i.quantidade || 1,
    }));
    PDV.clientId    = o.client || o.clientId || '';
    PDV.clientName  = o.clientName  || o.cliente?.nome     || '';
    PDV.clientPhone = o.clientPhone || o.cliente?.telefone || '';
    PDV.type        = o.type || 'Delivery';
    PDV.street            = o.deliveryStreet       || '';
    PDV.number            = o.deliveryNumber       || '';
    PDV.neighborhood      = o.deliveryNeighborhood || '';
    PDV.cep               = o.deliveryCep          || '';
    PDV.recipient         = o.recipient            || '';
    PDV.recipientPhone    = o.recipientPhone       || '';
    PDV.payment           = o.payment              || PDV.payment;
    PDV.notes             = o.notes                || '';
    PDV.cardMessage       = o.cardMessage          || '';
    PDV.cartoesExtras     = Array.isArray(o.cartoesExtras) ? o.cartoesExtras.map(c => ({ mensagem: c?.mensagem||'', para: c?.para||'', de: c?.de||'' })) : [];

    setPage('pdv');
    toast('\u2705 Pedido carregado no PDV \u2014 revise e finalize');
  }).catch(err => {
    toast('Erro ao repetir pedido: '+(err?.message||''));
  });
}
