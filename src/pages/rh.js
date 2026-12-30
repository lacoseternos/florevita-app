// ── MODULO RH (Recursos Humanos) ─────────────────────────────
// Visao consolidada para o ADM/Gerente:
//   1. Pontos Eletronicos (diario / semanal / mensal) por colaborador
//   2. Comissoes (semanais / mensais) por colaborador
//
// Filtros: por data range, mes, semana, ou colaborador especifico.
import { S } from '../state.js';
import { $c, esc } from '../utils/formatters.js';
import { GET, PUT, POST } from '../services/api.js';
import { toast } from '../utils/helpers.js';
import { getColabs } from '../services/auth.js';
import { renderRHFolha, bindRHFolhaEvents } from './rh-folha.js';
// Marcia (02/jun/2026): fonte unica de verdade pros calculos por colab.
import { calcColabStats, makeInPeriod, isMineForColab, PG_APROV } from '../utils/colabStats.js';
// Fonte unica do calculo de HORAS (desconta almoco + intervalo da tarde).
import { minutosTrabalhados, fmtHorasPonto } from '../utils/ponto.js';

// ── CACHE ────────────────────────────────────────────────────
let _pontosCache = null;
let _pontosCacheAt = 0;
let _ordersCache = null;
let _ordersCacheAt = 0;

async function loadPontos() {
  if (_pontosCache && (Date.now() - _pontosCacheAt) < 30_000) return _pontosCache;
  try {
    const r = await GET('/ponto').catch(() => null);
    _pontosCache = Array.isArray(r) ? r : (r?.records || r?.data || []);
    _pontosCacheAt = Date.now();
    return _pontosCache;
  } catch { return []; }
}
async function loadOrders() {
  if (_ordersCache && (Date.now() - _ordersCacheAt) < 5*60_000) return _ordersCache;
  try {
    const r = await GET('/orders?limit=2000').catch(() => null);
    _ordersCache = Array.isArray(r) ? r : [];
    _ordersCacheAt = Date.now();
    return _ordersCache;
  } catch { return []; }
}

// ── HORAS EXTRAS PAGAS (Marcia 02/dez/2026) ───────────────────
// Registro manual, por funcionária, das horas extras que serão PAGAS no
// holerite — independente do banco de horas. Fica em settings 'rh-horas-extras'.
let _extrasCarregando = false;
async function loadExtras() {
  if (_extrasCarregando) return;
  _extrasCarregando = true;
  try {
    const [r, p] = await Promise.all([GET('/settings/rh-horas-extras'), GET('/settings/rh-extras-pagas')]);
    S._rhExtras = Array.isArray(r?.value) ? r.value : []; S._rhPagas = p?.value || {};
  }
  catch { S._rhExtras = S._rhExtras || []; }
  finally { _extrasCarregando = false; import('../main.js').then(m => m.render()).catch(()=>{}); }
}
// Sempre muda a lista ATUAL do servidor: uma tela aberta há horas não apaga o
// que outra pessoa registrou nesse meio tempo (Marcia 30/dez).
async function salvarExtras(mudar) {
  const r = await GET('/settings/rh-horas-extras');
  if (!Array.isArray(r?.value) && !r?.notFound) throw new Error('não consegui ler os registros atuais, tente de novo');
  const lista = mudar(r.value || []);
  await PUT('/settings/rh-horas-extras', { value: lista });
  S._rhExtras = lista;
}
// ── PAGO / A PAGAR (Marcia 30/dez) ── settings 'rh-extras-pagas':
//   ate → toda hora extra até essa data já foi paga (folga comprada não entra)
//   ids → marcação de cada registro: { pago, por, em } (vale mais que o "ate").
//   As automáticas das quartas não ficam gravadas, por isso a marca é separada.
export function extraPaga(e) {
  const p = S._rhPagas || {}, m = p.ids?.[e.id];
  return m ? !!m.pago : tipoExtra(e) !== 'folga' && !!p.ate && e.data <= p.ate;
}
async function marcarPagas(ids, pago) {
  const r = await GET('/settings/rh-extras-pagas');
  if (!r?.value && !r?.notFound) throw new Error('não consegui ler as marcações atuais, tente de novo');
  const v = { ...(r.value || {}), ids: { ...(r.value?.ids || {}) } };
  for (const id of ids) v.ids[id] = { pago, por: S.user?.name || '', em: new Date().toISOString() };
  await PUT('/settings/rh-extras-pagas', { value: v });
  S._rhPagas = v;
}
const _ehAdm = () => S.user?.role === 'Administrador' || S.user?.cargo === 'admin';
const _seloPago = (e) => {
  const pg = extraPaga(e), txt = pg ? '✅ Paga' : 'A pagar', cor = pg ? 'background:#DCFCE7;color:#166534;border:1px solid #86EFAC;' : 'background:#FEF3C7;color:#92400E;border:1px solid #FCD34D;';
  const est = `${cor}border-radius:20px;padding:2px 9px;font-size:11px;font-weight:700;white-space:nowrap;`;
  return _ehAdm() ? `<button type="button" data-rhx-pago="${escHtml(e.id)}" data-para="${pg ? '0' : '1'}" title="${pg ? 'Clique para voltar para A pagar' : 'Clique para marcar como paga'}" style="${est}cursor:pointer;">${txt}</button>` : `<span style="${est}">${txt}</span>`;
};
// 🤖 Quartas-feiras (Marcia 02/dez): hora extra paga AUTOMÁTICA, vinda do ponto.
//   Jessica e Ana Paula: 2h fixas em toda quarta trabalhada.
//   (Michele e Natasha tinham a quarta como folga até 19/dez — saíram da regra.)
const _EXTRA_QUARTA = [
  { id: '69de926b76458b65d2f60204', nome: 'Jessica', fixo: 2, exceto: ['2026-12-23'] }, // 23/12: Marcia pediu pra não pagar
  { id: '69e988fb787b522b10cf95ab', nome: 'Ana Paula', fixo: 2 },
  // Michele e Natasha saíram daqui em 19/dez: a folga delas agora é segunda, não quarta.
];
function extrasAutomaticas(ini, fimS) {
  const pontos = _pontosCache || [];
  if (!pontos.length) return [];
  const colabs = getColabs();
  const out = [];
  for (const q of _EXTRA_QUARTA) {
    const c = colabs.find(x => [x._id, x.id, x.backendId].map(String).includes(q.id)) || { _id: q.id, name: q.nome };
    const dias = pontosColabPeriodo(c, pontos, new Date(ini + 'T00:00:00'), new Date(fimS + 'T23:59:59'));
    for (const g of dias) {
      if (new Date(g.data + 'T12:00:00').getDay() !== 3 || !g.entrada || q.exceto?.includes(g.data)) continue;
      const completo = !!(g.entrada && g.saida);
      const horas = q.fixo != null ? q.fixo : (completo ? Math.round(minutosTrabalhados(g) / 15) / 4 : 0);
      out.push({ id: 'auto_' + q.id + '_' + g.data, auto: true, colabKey: _colabKey(c), colabNome: c.name || q.nome, data: g.data, horas,
        obs: q.fixo != null ? 'Quarta-feira — 2h fixas' : (completo ? 'Quarta-feira — horas trabalhadas na folga' : '⚠️ Quarta trabalhada, ponto sem saída — corrija o ponto') });
    }
  }
  return out;
}
// ── Tipos de registro (Marcia 19/dez) ──
//   fixo      → horas combinadas (ex.: 2h), pagas mesmo que o ponto mostre outra coisa.
//   excedente → o que passar da jornada normal do dia, calculado pelo ponto.
//   folga     → folga comprada (trabalhou no dia de folga). Não soma em horas.
// Fora dos dias registrados, a hora a mais vai pro banco de horas e não é paga.
const tipoExtra = (e) => e?.tipo || 'fixo';
function _diaPontoDe(colabKey, data) {
  const c = getColabs().find(x => _colabKey(x) === colabKey) || { _id: String(colabKey).replace(/^cb_api_/, '') };
  return pontosColabPeriodo(c, _pontosCache || [], new Date(data + 'T00:00:00'), new Date(data + 'T23:59:59'))[0] || null;
}
function _horasExcedente(e) {
  const g = _diaPontoDe(e.colabKey, e.data);
  const jorn = Math.round((Number(e.jornada) || JORNADA_DIA_MIN / 60) * 60);
  if (!g || !g.entrada) return { horas: 0, aviso: 'sem ponto nesse dia' };
  if (!g.saida) return { horas: 0, aviso: e.data === _ymd(new Date()) ? 'calcula quando ela bater a saída' : '⚠️ ponto sem saída — corrija o ponto' };
  const trab = minutosTrabalhados(g);
  return { horas: Math.max(0, Math.round((trab - jorn) / 15) / 4), aviso: `trabalhou ${fmtHorasPonto(trab)}, jornada ${fmtHorasPonto(jorn)}` };
}
// Todas as horas extras pagas do período (registradas à mão + automáticas das quartas).
// Folga comprada fica de fora (é contada em folgasCompradas).
export function todasExtras(ini, fimS) {
  const manuais = (S._rhExtras || []).filter(e => e.data >= ini && e.data <= fimS && tipoExtra(e) !== 'folga')
    .map(e => tipoExtra(e) === 'excedente' ? (() => { const x = _horasExcedente(e); return { ...e, horas: x.horas, calc: x.aviso }; })() : e);
  return [...manuais, ...extrasAutomaticas(ini, fimS)];
}
export function folgasCompradas(ini, fimS) {
  return (S._rhExtras || []).filter(e => e.data >= ini && e.data <= fimS && tipoExtra(e) === 'folga');
}

// Jornada mensal antes de virar hora extra: 200h até nov/2026, 210h a partir de dez/2026.
export const limiteMensalH = (ym) => (String(ym) >= '2026-12' ? 210 : 200);

// ── PONTO FORA DO NORMAL (Marcia 02/dez/2026) ────────────────
// Marca o dia pra revisão: batida faltando, fora de ordem, almoço/intervalo
// fora do padrão, jornada estranha e ATRASO (entrada > horário habitual dela
// naquele dia da semana + 10 min — o habitual vem do próprio histórico).
const _mm = (h) => { if (!h) return null; const [a, b] = String(h).split(':').map(Number); return (a || 0) * 60 + (b || 0); };
const _hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
// 🗓️ ESCALA 5x2 (Marcia 19/dez/2026) — jornada de 8h24 por dia.
//   06:00–15:20 Alcimar · 07:00–16:20 Thayssa e Sarah · 08:00–17:20 Ana Paula e Igor
//   09:00–18:20 Fátima (Novo Aleixo) · 10:00–19:20 Natasha, Jessica, Michele e Ana Maria
//   Sábado: quem trabalha entra às 08:00 (como vinha no ponto).
//   Folgas (0=dom … 6=sáb): todas no domingo; Natasha e Michele segunda; Thayssa e
//   Ana Maria quarta; Fátima sexta; as demais sábado (como vinha no ponto).
//   datas: troca de turno combinada (ex.: Jessica no Novo Aleixo de 21 a 24/12, às 9h).
export const JORNADA_DIA_MIN = 504; // 8h24
const _ESCALA_ENTRADA = {
  '69f7cc4a8a469cf3d3ba6e53': { base: '06:00', folgas: [0, 6] },                      // Alcimar (Dona Mara)
  '69e0919814df7512e64e6dd2': { base: '07:00', 6: '08:00', folgas: [0, 3] },          // Thayssa
  '6ae21324d054306771c8f2e4': { base: '07:00', folgas: [0, 6] },                      // Sarah (Cristina)
  '69e988fb787b522b10cf95ab': { base: '08:00', folgas: [0, 6] },                      // Ana Paula
  '6afd9facb77154aad77c8edd': { base: '08:00', folgas: [0, 6] },                      // Igor
  '69de79ef76458b65d2f5bff7': { base: '09:00', 6: '08:00', folgas: [0, 5] },          // Fátima
  '69de768276458b65d2f5ba5d': { base: '10:00', 6: '08:00', folgas: [0, 1] },          // Natasha
  '69de926b76458b65d2f60204': { base: '10:00', folgas: [0, 6],                        // Jessica
    datas: { '2026-12-21': '09:00', '2026-12-22': '09:00', '2026-12-23': '09:00', '2026-12-24': '09:00' } },
  '69ddd06874868a2965b4c555': { base: '10:00', 6: '08:00', folgas: [0, 1] },          // Michele
  '69eb2a929dc221e5330014bc': { base: '10:00', 6: '08:00', folgas: [0, 3] },          // Ana Maria
};
function _escalaDe(colab) {
  const ids = [colab?._id, colab?.id, colab?.backendId].filter(Boolean).map(String);
  const e = ids.map(i => _ESCALA_ENTRADA[i]).find(Boolean);
  if (!e) return null;
  const out = {};
  for (let w = 0; w < 7; w++) out[w] = _mm(e[w] || e.base);
  out.folgas = e.folgas || [0];
  out.datas = Object.fromEntries(Object.entries(e.datas || {}).map(([d, h]) => [d, _mm(h)]));
  return out;
}
// Entrada prevista na escala ('HH:MM') ou null (folga / sem escala). Usada na
// conferência do ponto com a colaboradora.
export function entradaPrevista(userId, data) {
  const e = _escalaDe({ _id: userId });
  if (!e) return null;
  if (e.datas[data] != null) return _hhmm(e.datas[data]);
  const w = new Date(data + 'T12:00:00').getDay();
  return e.folgas.includes(w) ? null : _hhmm(e[w]);
}
function _entradaHabitual(diasTodos) {
  const porDow = {}, geral = {};
  for (const g of diasTodos) {
    const e = _mm(g.entrada); if (e == null) continue;
    const k = Math.round(e / 15) * 15, w = new Date(g.data + 'T12:00:00').getDay();
    (porDow[w] = porDow[w] || {})[k] = (porDow[w][k] || 0) + 1;
    geral[k] = (geral[k] || 0) + 1;
  }
  const moda = (o) => { const e = Object.entries(o || {}).sort((a, b) => b[1] - a[1]); return e.length && e[0][1] >= 2 ? Number(e[0][0]) : null; };
  const out = {}; const g = moda(geral);
  for (let w = 0; w < 7; w++) out[w] = moda(porDow[w]) ?? g;
  return out;
}
export function problemasDoDia(g, habitual) {
  const msgs = [], campos = new Set();
  const c = _mm(g.entrada), sa = _mm(g.saidaAlmoco), va = _mm(g.voltaAlmoco), si = _mm(g.saidaIntervalo), vi = _mm(g.voltaIntervalo), s = _mm(g.saida);
  if (c == null) { msgs.push('sem entrada'); campos.add('entrada'); }
  if (s == null) { msgs.push('sem saída'); campos.add('saida'); }
  if (sa != null && va == null) { msgs.push('saiu pro almoço e não voltou'); campos.add('voltaAlmoco'); }
  if (sa == null && va != null) { msgs.push('volta do almoço sem saída'); campos.add('saidaAlmoco'); }
  if (si != null && vi == null) { msgs.push('saiu pro intervalo e não voltou'); campos.add('voltaIntervalo'); }
  const seq = [['entrada', c], ['saidaAlmoco', sa], ['voltaAlmoco', va], ['saidaIntervalo', si], ['voltaIntervalo', vi], ['saida', s]].filter(x => x[1] != null);
  for (let i = 1; i < seq.length; i++) if (seq[i][1] < seq[i - 1][1]) { msgs.push('horário fora de ordem'); campos.add(seq[i][0]); }
  if (sa != null && va != null) { const a = va - sa; if (a < 58) { msgs.push(`almoço curto (${a} min)`); campos.add('voltaAlmoco'); } if (a > 65) { msgs.push(`almoço longo (${Math.floor(a / 60)}h${String(a % 60).padStart(2, '0')})`); campos.add('voltaAlmoco'); } }
  // Só p/ CONFERIR (não muda horas) — Marcia 02/dez: almoço de 1h e intervalo de 15 min;
  // marca almoço < 58 ou > 65 min e intervalo < 14 ou > 17 min (1 min a menos é arredondamento do relógio).
  if (si != null && vi != null) { const iv = vi - si; if (iv === 0) { msgs.push('intervalo não feito (batido 2x seguidas)'); campos.add('voltaIntervalo'); } else if (iv < 14) { msgs.push(`intervalo curto (${iv} min)`); campos.add('voltaIntervalo'); } else if (iv > 17) { msgs.push(`intervalo longo (${iv} min)`); campos.add('voltaIntervalo'); } }
  if (c != null && s != null && sa == null && s - c > 375) { msgs.push('sem almoço registrado'); campos.add('saidaAlmoco'); }
  if (c != null && c < 330) { msgs.push(`entrada muito cedo (${g.entrada})`); campos.add('entrada'); }
  if (s != null && s > 21 * 60) { msgs.push(`saída muito tarde (${g.saida})`); campos.add('saida'); }
  if (c != null && s != null && s > c) {
    const liq = minutosTrabalhados(g);
    if (liq > 11 * 60) msgs.push(`jornada longa (${fmtHorasPonto(liq)})`);
    if (liq < 3 * 60) msgs.push(`jornada curta (${fmtHorasPonto(liq)})`);
  }
  const dow = new Date(g.data + 'T12:00:00').getDay();
  const hab = habitual ? (habitual.datas?.[g.data] ?? habitual[dow]) : null;
  if (c != null && habitual?.folgas?.includes(dow)) msgs.push('trabalhou no dia de folga — folga comprada ou troca?');
  else if (c != null && hab != null && c - hab > 10) {
    // Atraso de ~1h ou mais costuma ser troca de turno (ex.: foi pro Novo Aleixo às 9h).
    msgs.push(c - hab >= 50 ? `entrada ${g.entrada}, turno das ${_hhmm(hab)} — troca de turno ou atraso?` : `atraso ${c - hab} min (entrada ${_hhmm(hab)})`); campos.add('entrada');
  } else if (c != null && hab != null && hab - c >= 50 && dow !== 6) msgs.push(`entrou às ${g.entrada}, turno das ${_hhmm(hab)} — troca de turno?`);
  if (c != null && s != null && s > c) { const liq = minutosTrabalhados(g); if (liq - JORNADA_DIA_MIN >= 30) msgs.push(`+${fmtHorasPonto(liq - JORNADA_DIA_MIN)} além da jornada (vai pro banco, salvo hora extra registrada)`); }
  return { msgs, campos };
}

// Para o módulo PONTO (Marcia 02/dez): mesma conferência do RH, direto nos
// registros crus { userId, date, chegada, … }. Devolve Map 'userId|date' → { msgs, campos }.
export function problemasPorRegistro(registros) {
  const porUser = {};
  for (const r of registros || []) (porUser[String(r.userId || '')] = porUser[String(r.userId || '')] || []).push(r);
  const out = new Map();
  for (const [uid, lista] of Object.entries(porUser)) {
    const dias = lista.map(r => ({ data: r.date, entrada: r.chegada || '', saidaAlmoco: r.saidaAlmoco || '', voltaAlmoco: r.voltaAlmoco || '', saidaIntervalo: r.saidaIntervalo || '', voltaIntervalo: r.voltaIntervalo || '', saida: r.saida || '' }));
    const hab = _escalaDe({ _id: uid }) || _entradaHabitual(dias);
    const hoje = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
    for (const g of dias) {
      const p = problemasDoDia(g, hab);
      // Hoje ainda em andamento: falta de saída/volta não é erro.
      if (g.data === hoje) p.msgs = p.msgs.filter(m => !/^sem saída|não voltou|jornada curta/.test(m));
      if (p.msgs.length) out.set(uid + '|' + g.data, p);
    }
  }
  return out;
}

// ── HELPERS ──────────────────────────────────────────────────
function _colabKey(c) { return String(c?._id || c?.id || c?.backendId || c?.email || c?.name || ''); }
// Aliases pra compat — TUDO vem do utils/colabStats.js agora
const _isMine = isMineForColab;
const _PG_APROV = PG_APROV;

// Calcula range a partir de tipo de filtro
function getRange(tipo, dataBase = new Date()) {
  const d = new Date(dataBase); d.setHours(0,0,0,0);
  let inicio, fim;
  if (tipo === 'dia') {
    inicio = new Date(d);
    fim = new Date(d); fim.setHours(23,59,59,999);
  } else if (tipo === 'semana') {
    const dow = d.getDay();
    inicio = new Date(d); inicio.setDate(d.getDate() - dow);
    fim = new Date(inicio); fim.setDate(inicio.getDate() + 6); fim.setHours(23,59,59,999);
  } else if (tipo === 'mes_ant') {
    inicio = new Date(d.getFullYear(), d.getMonth()-1, 1);
    fim = new Date(d.getFullYear(), d.getMonth(), 0); fim.setHours(23,59,59,999);
  } else if (tipo === 'todos') {
    inicio = new Date(2020,0,1); fim = new Date(2099,11,31,23,59,59,999);
  } else { // mes
    inicio = new Date(d.getFullYear(), d.getMonth(), 1);
    fim = new Date(d.getFullYear(), d.getMonth()+1, 0); fim.setHours(23,59,59,999);
  }
  return { inicio, fim };
}

function fmtData(iso) { if (!iso) return '—'; const [y,m,d] = String(iso).slice(0,10).split('-'); return `${d}/${m}/${y}`; }
function escHtml(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

// ── CALCULO DE PONTOS POR COLAB E PERIODO ────────────────────
// Retorna lista de dias para a colab no range, com horas trabalhadas.
function pontosColabPeriodo(colab, pontos, inicio, fim) {
  const ck = _colabKey(colab);
  const meusIds = new Set([colab._id, colab.id, colab.backendId].filter(Boolean).map(String));
  const meuEmail = String(colab.email||'').toLowerCase();
  const meusNomes = new Set([(colab.name||'').toLowerCase()].filter(Boolean));

  const meus = pontos.filter(r => {
    const rid = String(r.userId||r.colabId||r.user||'');
    if (rid && meusIds.has(rid)) return true;
    const remail = String(r.userEmail||r.email||'').toLowerCase();
    if (meuEmail && remail === meuEmail) return true;
    const rnome = String(r.userName||r.name||'').toLowerCase();
    if (rnome && meusNomes.has(rnome)) return true;
    return false;
  });

  // Para cada record, monta { data, entrada, saidaAlmoco, voltaAlmoco, saida, horas }
  // Aceita formato consolidado (chegada/saida etc.) ou eventos antigos
  const grupos = {};
  for (const r of meus) {
    const data = r.date || (r.createdAt||'').slice(0,10); if (!data) continue;
    const d = new Date(data + 'T12:00:00');
    if (d < inicio || d > fim) continue;
    if (!grupos[data]) grupos[data] = { data, uid: String(r.userId||''), uname: r.userName||'', urole: r.userRole||'', entrada:'', saidaAlmoco:'', voltaAlmoco:'', saidaIntervalo:'', voltaIntervalo:'', saida:'' };
    if (r.chegada || r.entrada || r.saidaAlmoco || r.voltaAlmoco || r.saidaIntervalo || r.voltaIntervalo || r.saida) {
      // Formato consolidado
      grupos[data].entrada     = grupos[data].entrada     || r.chegada || r.entrada || '';
      grupos[data].saidaAlmoco = grupos[data].saidaAlmoco || r.saidaAlmoco || '';
      grupos[data].voltaAlmoco = grupos[data].voltaAlmoco || r.voltaAlmoco || '';
      grupos[data].saidaIntervalo = grupos[data].saidaIntervalo || r.saidaIntervalo || '';
      grupos[data].voltaIntervalo = grupos[data].voltaIntervalo || r.voltaIntervalo || '';
      grupos[data].saida       = grupos[data].saida       || r.saida       || '';
    } else if (r.type) {
      // Formato eventos antigo
      const t = String(r.type||'').toLowerCase(); const hora = r.time||'';
      if (t.includes('entrada') || t === 'chegada') grupos[data].entrada = hora;
      else if (t.includes('saida_almoco') || t.includes('saidaalmoco')) grupos[data].saidaAlmoco = hora;
      else if (t.includes('volta_almoco') || t.includes('voltaalmoco') || t === 'volta') grupos[data].voltaAlmoco = hora;
      // Intervalo/lanche da tarde — ANTES do 'saida' genérico, senão
      // 'saida_intervalo' caía no branch de saída final e sumia o intervalo.
      else if (t.includes('saida_intervalo') || t.includes('saidaintervalo')) grupos[data].saidaIntervalo = hora;
      else if (t.includes('volta_intervalo') || t.includes('voltaintervalo')) grupos[data].voltaIntervalo = hora;
      else if (t.includes('saida')) grupos[data].saida = hora;
    }
  }

  // Calcula horas trabalhadas
  const lista = Object.values(grupos).map(g => ({ ...g, horas: calcHorasStr(g) }));
  return lista.sort((a,b) => a.data.localeCompare(b.data));
}

function toMin(hm) { if (!hm) return 0; const [h,m] = hm.split(':').map(Number); return (h||0)*60 + (m||0); }
function calcHorasStr(g) {
  if (!g.entrada || !g.saida) return '—';
  return fmtHorasPonto(minutosTrabalhados(g)); // desconta almoço + intervalo
}

// ── COMISSÕES — FUNÇÃO ÚNICA DO BACKEND (Marcia out/2026) ─────────────
// O RH é a base oficial da comissão, e o número vem do servidor
// (GET /comissoes/periodo → services/comissaoUnica.js), o MESMO que o Meu
// Painel, o filtro Metas, a Comissão detalhada e os PDFs mostram. Nada é
// recalculado no navegador. Valores em centavos.
const _comCache = new Map(); // 'from|to' → { at, carregando, lista, erro }
const _ymd = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
function comissoesDoPeriodo(from, to) {
  const k = from + '|' + to;
  const c = _comCache.get(k);
  if (c && (c.carregando || Date.now() - c.at < 60_000)) return c;
  const novo = { at: Date.now(), carregando: true, lista: c?.lista || null, erro: null };
  _comCache.set(k, novo);
  GET(`/comissoes/periodo?from=${from}&to=${to}`)
    .then(r => { novo.lista = r?.colaboradores || []; })
    .catch(e => { novo.erro = e.message || 'Erro ao carregar comissões'; })
    .finally(() => { novo.carregando = false; novo.at = Date.now(); import('../main.js').then(m => m.render()).catch(()=>{}); });
  return novo;
}

// ─────────────────────────────────────────────────────────────
//                          RENDER
// ─────────────────────────────────────────────────────────────
export function renderRH() {
  const sub = S._rhSub || 'pontos';
  const subBtn = (k, label) => `<button type="button" class="tab ${sub===k?'active':''}" data-rh-sub="${k}" style="font-size:12px;">${label}</button>`;

  // Dispara cargas em background — re-renderiza quando chega
  if (_pontosCache === null) loadPontos().then(() => import('../main.js').then(m => m.render()).catch(()=>{}));
  if (_ordersCache === null) loadOrders().then(() => import('../main.js').then(m => m.render()).catch(()=>{}));
  if (!Array.isArray(S._rhExtras)) loadExtras();

  return `
<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
  <div>
    <div style="font-family:'Playfair Display',serif;font-size:22px;color:#9F1239;">🧑‍💼 RH — Recursos Humanos</div>
    <div style="font-size:12px;color:var(--muted);">Pontos eletrônicos · Comissões · Filtros por período e colab</div>
  </div>
</div>

${renderRHFiltros()}

<div class="tabs" style="margin-bottom:14px;gap:5px;">
  ${subBtn('pontos',    '🕐 Pontos Eletrônicos')}
  ${subBtn('horas',     '⏱️ Relatório de Horas')}
  ${subBtn('extras',    '⏰ Horas Extras')}
  ${subBtn('feriados',  '🎉 Trabalho em Feriados')}
  ${subBtn('comissoes', '💰 Comissões')}
  ${subBtn('folha',     '🧾 Folha de Pagamento')}
</div>

${sub === 'pontos'    ? renderRHPontos()    : ''}
${sub === 'horas'     ? renderRHHoras()     : ''}
${sub === 'extras'    ? renderRHExtras()    : ''}
${sub === 'feriados'  ? renderRHFeriados()  : ''}
${sub === 'comissoes' ? renderRHComissoes() : ''}
${sub === 'folha'     ? renderRHFolha()     : ''}
`;
}

// ─── FILTROS GLOBAIS ─────────────────────────────────────────
function renderRHFiltros() {
  const periodo  = S._rhPeriodo || 'mes';
  const colabId  = S._rhColabId || '';
  const d1       = S._rhDate1 || '';
  const d2       = S._rhDate2 || '';
  const colabs   = getColabs().filter(c => c.active !== false).sort((a,b) => (a.name||'').localeCompare(b.name||''));

  const perBtn = (k, l) => `<button class="btn btn-sm ${periodo===k?'btn-primary':'btn-ghost'}" data-rh-periodo="${k}">${l}</button>`;

  return `<div class="card" style="margin-bottom:14px;">
  <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
    <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;">📅 Período:</div>
    ${perBtn('dia',     'Hoje')}
    ${perBtn('semana',  'Semana')}
    ${perBtn('mes',     'Este Mês')}
    ${perBtn('mes_ant', 'Mês Anterior')}
    ${perBtn('todos',   'Todos')}
    ${perBtn('custom',  '📅 Datas')}

    <div style="margin-left:auto;display:flex;gap:8px;align-items:center;">
      <span style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;">👤 Colab:</span>
      <select class="fi" id="rh-colab" style="width:auto;min-width:200px;">
        <option value="">Todos os colaboradores</option>
        ${colabs.map(c => { const k = _colabKey(c); return `<option value="${k}" ${colabId===k?'selected':''}>${escHtml(c.name||'')} (${escHtml(c.cargo||'')})</option>`; }).join('')}
      </select>
    </div>
  </div>

  ${periodo === 'custom' ? `
  <div style="display:flex;gap:10px;align-items:center;margin-top:10px;padding-top:10px;border-top:1px solid var(--border);">
    <span style="font-size:11px;font-weight:700;color:var(--muted);">📅 Custom:</span>
    <div class="fg" style="margin:0;"><label class="fl" style="font-size:10px;">Início</label>
      <input type="date" class="fi" id="rh-date1" value="${d1}" style="width:auto;"/></div>
    <div class="fg" style="margin:0;"><label class="fl" style="font-size:10px;">Fim</label>
      <input type="date" class="fi" id="rh-date2" value="${d2}" style="width:auto;"/></div>
  </div>` : ''}
</div>`;
}

// ─── PONTOS ──────────────────────────────────────────────────
function renderRHPontos() {
  const periodo = S._rhPeriodo || 'mes';
  const colabId = S._rhColabId || '';
  let inicio, fim;
  if (periodo === 'custom' && (S._rhDate1 || S._rhDate2)) {
    inicio = S._rhDate1 ? new Date(S._rhDate1+'T00:00:00') : new Date(2020,0,1);
    fim    = S._rhDate2 ? new Date(S._rhDate2+'T23:59:59') : new Date(2099,11,31);
  } else {
    const r = getRange(periodo); inicio = r.inicio; fim = r.fim;
  }

  const pontos = _pontosCache || [];
  const colabs = getColabs().filter(c => c.active !== false);
  const alvo = colabId ? colabs.filter(c => _colabKey(c) === colabId) : colabs;

  if (!pontos.length) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
      <div style="font-size:36px;">🕐</div><p>Carregando pontos...</p>
    </div>`;
  }

  // Para cada colab, calcula dias do periodo
  const dadosCol = alvo.map(c => {
    const dias = pontosColabPeriodo(c, pontos, inicio, fim);
    // Fora do normal (Marcia 02/dez): habitual pelo histórico inteiro dela.
    const habitual = _escalaDe(c) || _entradaHabitual(pontosColabPeriodo(c, pontos, new Date(2020,0,1), new Date(2099,11,31)));
    for (const g of dias) g.prob = problemasDoDia(g, habitual);
    const revisar = dias.filter(g => g.prob.msgs.length).length;
    const totalDias = dias.length;
    const totalMin = dias.reduce((s,g) => s + minutosTrabalhados(g), 0); // desconta almoço + intervalo
    const totalH = `${Math.floor(totalMin/60)}h${String(totalMin%60).padStart(2,'0')}`;
    return { colab: c, dias, totalDias, totalH, revisar };
  }).filter(d => d.dias.length > 0 || colabId); // se filtrou por 1 colab mostra mesmo se vazio

  if (!dadosCol.length) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
      <div style="font-size:36px;">📭</div><p>Nenhum ponto registrado no período.</p>
    </div>`;
  }

  // Quadro único com tudo que precisa de correção no período (Marcia 02/dez).
  const pend = dadosCol.flatMap(d => d.dias.filter(g => g.prob && g.prob.msgs.length).map(g => ({ nome: d.colab.name || '', g })));
  const _btnEd = (nome, g) => `<button type="button" class="btn btn-ghost btn-xs" title="Corrigir este dia" data-rh-edit="${escHtml(JSON.stringify({ uid: g.uid, uname: g.uname, urole: g.urole, nome, data: g.data, chegada: g.entrada, saidaAlmoco: g.saidaAlmoco, voltaAlmoco: g.voltaAlmoco, saidaIntervalo: g.saidaIntervalo, voltaIntervalo: g.voltaIntervalo, saida: g.saida }))}">✏️</button>`;
  const quadro = !pend.length ? `<div class="card" style="background:#F0FDF4;border:1.5px solid #86EFAC;color:#166534;font-weight:700;font-size:13px;">✅ Nenhum ponto fora do normal no período.</div>` : `<div class="card" style="border:2px solid #FCA5A5;background:#FFF7F7;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
        <div style="font-weight:900;color:#B91C1C;font-size:14px;">🔴 Pontos para revisar e corrigir — ${pend.length} dia(s)</div>
        <div style="font-size:11px;color:var(--muted);">Corrija no módulo <b>Ponto</b> (editar o dia da funcionária). Some daqui sozinho quando estiver certo.</div>
      </div>
      <div style="max-height:320px;overflow:auto;">
      <table style="width:100%;font-size:12px;border-collapse:collapse;">
        <thead><tr style="background:#FEE2E2;"><th style="padding:6px;text-align:left;">Funcionária</th><th style="padding:6px;text-align:left;">Dia</th><th style="padding:6px;text-align:left;">Batidas</th><th style="padding:6px;text-align:left;">O que conferir</th><th></th></tr></thead>
        <tbody>${pend.sort((a, b) => a.nome.localeCompare(b.nome) || a.g.data.localeCompare(b.g.data)).map(({ nome, g }) => `<tr style="border-top:1px solid #FECACA;">
          <td style="padding:6px;font-weight:700;">${escHtml(nome)}</td>
          <td style="padding:6px;white-space:nowrap;">${fmtData(g.data)} ${['dom','seg','ter','qua','qui','sex','sáb'][new Date(g.data + 'T12:00:00').getDay()]}</td>
          <td style="padding:6px;font-family:Monaco,monospace;font-size:11px;white-space:nowrap;">${[g.entrada, g.saidaAlmoco, g.voltaAlmoco, g.saidaIntervalo, g.voltaIntervalo, g.saida].map(x => x || '--').join(' · ')}</td>
          <td style="padding:6px;color:#B91C1C;font-weight:700;">${escHtml(g.prob.msgs.join(' · '))}</td>
          <td style="padding:6px;text-align:right;">${_btnEd(nome, g)}</td></tr>`).join('')}</tbody>
      </table></div></div>`;

  // ✏️ Corrigir ponto direto no RH (Marcia 02/dez) — grava como edição da gerência.
  const ed = S._rhEdit;
  const painelEd = !ed ? '' : `<div class="card" id="rh-edit-card" style="border:2px solid #3B82F6;background:#EFF6FF;">
      <div style="font-weight:900;color:#1E40AF;margin-bottom:8px;">✏️ Corrigir ponto — ${escHtml(ed.nome)} · ${fmtData(ed.data)}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;">
        ${[['chegada','Entrada'],['saidaAlmoco','Saída almoço'],['voltaAlmoco','Volta almoço'],['saidaIntervalo','Saída interv.'],['voltaIntervalo','Volta interv.'],['saida','Saída']].map(([k,l]) => `<div class="fg" style="margin:0;"><label class="fl">${l}</label><input type="time" class="fi" id="rhe-${k}" value="${escHtml(ed[k]||'')}"/></div>`).join('')}
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px;">
        <button type="button" class="btn btn-ghost btn-sm" id="rhe-cancel">Cancelar</button>
        <button type="button" class="btn btn-primary btn-sm" id="rhe-save">💾 Salvar correção</button>
      </div>
      <div style="font-size:11px;color:#1E40AF;margin-top:6px;">Deixe em branco o horário que não existe (ex.: dia sem intervalo).</div>
    </div>`;

  return `<div style="display:grid;gap:14px;">
    ${painelEd}
    ${quadro}
    ${dadosCol.map(d => `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--border);">
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:40px;height:40px;border-radius:50%;background:var(--primary);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;">${(d.colab.name||'?').charAt(0).toUpperCase()}</div>
          <div>
            <div style="font-size:15px;font-weight:800;">${escHtml(d.colab.name||'')}</div>
            <div style="font-size:11px;color:var(--muted);">${escHtml(d.colab.cargo||'')}</div>
          </div>
          ${d.revisar ? `<span title="Dias com ponto fora do normal — confira e corrija" style="background:#FEE2E2;color:#B91C1C;border:1.5px solid #FCA5A5;border-radius:999px;padding:3px 10px;font-size:11px;font-weight:800;">🔴 ${d.revisar} dia(s) para revisar</span>` : ''}
        </div>
        <div style="display:flex;gap:14px;">
          <div style="text-align:center;">
            <div style="font-size:10px;color:var(--muted);text-transform:uppercase;">Dias</div>
            <div style="font-size:20px;font-weight:900;color:#1E293B;">${d.totalDias}</div>
          </div>
          <div style="text-align:center;">
            <div style="font-size:10px;color:var(--muted);text-transform:uppercase;">Horas Trab.</div>
            <div style="font-size:20px;font-weight:900;color:#15803D;">${d.totalH}</div>
          </div>
        </div>
      </div>
      ${d.dias.length === 0 ? `<div style="text-align:center;color:var(--muted);font-size:12px;padding:10px;">Sem pontos no período</div>` : `
      <div style="overflow-x:auto;">
        <table style="width:100%;font-size:12px;border-collapse:collapse;">
          <thead><tr style="background:#FAFAFA;">
            <th style="padding:8px 6px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Data</th>
            <th style="padding:8px 6px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Entrada</th>
            <th style="padding:8px 6px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Almoço</th>
            <th style="padding:8px 6px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Retorno</th>
            <th style="padding:8px 6px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">S.Interv</th>
            <th style="padding:8px 6px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">V.Interv</th>
            <th style="padding:8px 6px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Saída</th>
            <th style="padding:8px 6px;text-align:right;font-size:10px;color:#94A3B8;text-transform:uppercase;">Horas</th>
            <th style="padding:8px 6px;text-align:left;font-size:10px;color:#B91C1C;text-transform:uppercase;">Revisar</th>
          </tr></thead>
          <tbody>
            ${d.dias.slice().reverse().map(g => { const P = g.prob || { msgs: [], campos: new Set() }; const cel = (k, v, cor, peso) => `<td style="padding:6px;text-align:center;font-family:Monaco,monospace;color:${cor};${peso ? 'font-weight:600;' : ''}"><span style="${P.campos.has(k) ? 'display:inline-block;border:2px solid #DC2626;border-radius:999px;padding:1px 6px;color:#B91C1C;font-weight:800;background:#fff;' : ''}">${v || '—'}</span></td>`; return `<tr style="border-bottom:1px solid #F1F5F9;${P.msgs.length ? 'background:#FEF2F2;' : ''}">
              <td style="padding:6px;font-weight:600;font-size:11px;">${P.msgs.length ? '🔴 ' : ''}${fmtData(g.data)}</td>
              ${cel('entrada', g.entrada, '#15803D', 1)}
              ${cel('saidaAlmoco', g.saidaAlmoco, '#D97706')}
              ${cel('voltaAlmoco', g.voltaAlmoco, '#D97706')}
              ${cel('saidaIntervalo', g.saidaIntervalo, '#B45309')}
              ${cel('voltaIntervalo', g.voltaIntervalo, '#B45309')}
              ${cel('saida', g.saida, '#DC2626', 1)}
              <td style="padding:6px;text-align:right;font-weight:700;color:#15803D;">${g.horas}</td>
              <td style="padding:6px;font-size:10.5px;color:#B91C1C;font-weight:700;">${escHtml(P.msgs.join(' · '))} ${_btnEd(d.colab.name || '', g)}</td>
            </tr>`; }).join('')}
          </tbody>
        </table>
      </div>
      `}
    </div>`).join('')}
  </div>`;
}

// ─── RELATORIO DE HORAS (mensal/dia/colab) ──────────────────
// ─── FERIADOS NACIONAIS + MANAUS/AM ─────────────────────────
// Lista de feriados nacionais (fixos) + alguns regionais de Manaus.
// Pascoa/Carnaval/Corpus Christi sao MOVEIS — calculados via algoritmo
// de Gauss para qualquer ano.
function _feriadosDoAno(ano) {
  // Pascoa pelo algoritmo de Gauss (Catholic Easter)
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19*a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2*e + 2*i - h - k) % 7;
  const m = Math.floor((a + 11*h + 22*l) / 451);
  const month = Math.floor((h + l - 7*m + 114) / 31);
  const day = ((h + l - 7*m + 114) % 31) + 1;
  const pascoa = new Date(ano, month-1, day);
  // Datas derivadas
  const carnavalTer = new Date(pascoa); carnavalTer.setDate(pascoa.getDate() - 47);
  const carnavalSeg = new Date(pascoa); carnavalSeg.setDate(pascoa.getDate() - 48);
  const sextaSanta  = new Date(pascoa); sextaSanta.setDate(pascoa.getDate() - 2);
  const corpus      = new Date(pascoa); corpus.setDate(pascoa.getDate() + 60);
  const fmt = (d) => `${ano}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  return [
    { data: `${ano}-01-01`, nome: 'Confraternização Universal',     escopo: 'Nacional' },
    { data: fmt(carnavalSeg), nome: 'Carnaval (segunda)',           escopo: 'Nacional (facultativo)' },
    { data: fmt(carnavalTer), nome: 'Carnaval (terça)',             escopo: 'Nacional (facultativo)' },
    { data: fmt(sextaSanta),  nome: 'Sexta-feira Santa',            escopo: 'Nacional' },
    { data: fmt(pascoa),      nome: 'Páscoa',                       escopo: 'Religioso' },
    { data: `${ano}-04-21`, nome: 'Tiradentes',                     escopo: 'Nacional' },
    { data: `${ano}-05-01`, nome: 'Dia do Trabalho',                escopo: 'Nacional' },
    { data: fmt(corpus),      nome: 'Corpus Christi',               escopo: 'Nacional (facultativo)' },
    { data: `${ano}-07-05`, nome: 'Adesão do Amazonas à Independência', escopo: 'Estadual (AM)' },
    { data: `${ano}-09-05`, nome: 'Elevação do Amazonas à Província', escopo: 'Estadual (AM)' },
    { data: `${ano}-09-07`, nome: 'Independência do Brasil',        escopo: 'Nacional' },
    { data: `${ano}-10-12`, nome: 'Nossa Senhora Aparecida',        escopo: 'Nacional' },
    { data: `${ano}-10-24`, nome: 'Aniversário de Manaus',          escopo: 'Municipal' },
    { data: `${ano}-11-02`, nome: 'Finados',                        escopo: 'Nacional' },
    { data: `${ano}-11-15`, nome: 'Proclamação da República',       escopo: 'Nacional' },
    { data: `${ano}-11-20`, nome: 'Consciência Negra',              escopo: 'Nacional' },
    { data: `${ano}-12-08`, nome: 'Nossa Senhora da Conceição',     escopo: 'Municipal (Manaus)' },
    { data: `${ano}-12-25`, nome: 'Natal',                          escopo: 'Nacional' },
  ];
}

function renderRHFeriados() {
  const ano = Number(S._rhFeriadoAno) || new Date().getFullYear();
  const colabFiltro = S._rhFeriadoColab || '';
  const feriados = _feriadosDoAno(ano);

  const pontos = _pontosCache || [];
  if (!pontos.length) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
      <div style="font-size:36px;">⏳</div><p>Carregando registros de ponto...</p>
    </div>`;
  }

  const colabs = getColabs().filter(c => c.active !== false);
  // Colab de cada registro de ponto (lookup por userId)
  const colabPorId = {};
  colabs.forEach(c => {
    [c._id, c.id, c.backendId].filter(Boolean).forEach(k => { colabPorId[String(k)] = c; });
  });

  // Para cada feriado, lista quem trabalhou (tem qualquer registro
  // chegada/saida naquele dia)
  const dadosFeriados = feriados.map(f => {
    const trabalhou = [];
    for (const r of pontos) {
      const dataReg = r.date || (r.createdAt ? String(r.createdAt).slice(0,10) : '');
      if (dataReg !== f.data) continue;
      // Considera "trabalhou" se tem chegada OU entrada OU saida
      const tem = !!(r.chegada || r.entrada || r.saida || r.saidaAlmoco || r.voltaAlmoco);
      if (!tem) continue;
      const colab = colabPorId[String(r.userId||'')] || { name: r.userName||'?', cargo:'—', _id: r.userId };
      // Aplica filtro de colab se houver
      if (colabFiltro && _colabKey(colab) !== colabFiltro) continue;
      // Horas trabalhadas — fonte única (desconta almoço + intervalo).
      const horasMin = minutosTrabalhados(r);
      trabalhou.push({
        colab,
        entrada: r.chegada || r.entrada || '',
        saidaAlmoco: r.saidaAlmoco || '',
        voltaAlmoco: r.voltaAlmoco || '',
        saidaIntervalo: r.saidaIntervalo || '',
        voltaIntervalo: r.voltaIntervalo || '',
        saida: r.saida || '',
        horasMin,
      });
    }
    // Ordena por nome
    trabalhou.sort((a,b) => (a.colab.name||'').localeCompare(b.colab.name||''));
    return { ...f, trabalhou };
  });

  // Filtra para mostrar so os que tem alguem que trabalhou (ou todos
  // se o ADM nao filtrou colab — assim ele ve feriados sem trabalho tb)
  const fmtH = (mins) => `${Math.floor(mins/60)}h${String(mins%60).padStart(2,'0')}`;
  const fmtData = (yyyymmdd) => { const [y,m,d] = yyyymmdd.split('-'); const dt = new Date(y,m-1,d); const dn = ['Dom','Seg','Ter','Qua','Qui','Sex','Sab'][dt.getDay()]; return `${d}/${m}/${y} (${dn})`; };

  const totalTrab = dadosFeriados.reduce((s,f) => s+f.trabalhou.length, 0);
  const feriadosComTrab = dadosFeriados.filter(f => f.trabalhou.length>0).length;

  return `
<!-- Filtros -->
<div class="card" style="margin-bottom:14px;padding:12px;background:linear-gradient(135deg,#FAE8E6,#FFF7F5);border:1px solid #FECDD3;">
  <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
    <span style="font-size:11px;font-weight:800;color:#9F1239;text-transform:uppercase;">📅 Ano:</span>
    <select class="fi" id="rh-feriado-ano" style="width:auto;font-size:12px;">
      ${[ano-2, ano-1, ano, ano+1].map(y => `<option value="${y}" ${y===ano?'selected':''}>${y}</option>`).join('')}
    </select>
    <span style="font-size:11px;font-weight:800;color:#9F1239;text-transform:uppercase;">👤 Colab:</span>
    <select class="fi" id="rh-feriado-colab" style="width:auto;font-size:12px;">
      <option value="">Todos</option>
      ${colabs.sort((a,b)=>(a.name||'').localeCompare(b.name||'')).map(c => {
        const k = _colabKey(c);
        return `<option value="${k}" ${colabFiltro===k?'selected':''}>${c.name||'?'}</option>`;
      }).join('')}
    </select>
    <span style="margin-left:auto;font-size:11px;color:#9F1239;font-weight:700;">${feriadosComTrab} feriado(s) com trabalho · ${totalTrab} registro(s)</span>
  </div>
</div>

<div style="display:grid;gap:10px;">
${dadosFeriados.map(f => {
  const dt = new Date(f.data+'T12:00:00');
  const passado = dt < new Date();
  const cor = f.trabalhou.length > 0 ? '#DC2626' : passado ? '#94A3B8' : '#15803D';
  const corBg = f.trabalhou.length > 0 ? '#FEE2E2' : passado ? '#F3F4F6' : '#DCFCE7';
  return `<div style="background:${corBg};border-left:5px solid ${cor};border-radius:8px;padding:12px 14px;">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:${f.trabalhou.length?'10px':'0'};">
      <div>
        <div style="font-size:14px;font-weight:800;color:#1E293B;">🎉 ${esc(f.nome)}</div>
        <div style="font-size:11px;color:var(--muted);">📅 ${fmtData(f.data)} · ${esc(f.escopo)}</div>
      </div>
      <div style="text-align:right;">
        ${f.trabalhou.length > 0
          ? `<div style="background:${cor};color:#fff;border-radius:20px;padding:4px 12px;font-size:12px;font-weight:800;">⚠️ ${f.trabalhou.length} trabalhou${f.trabalhou.length>1?'ram':''}</div>`
          : passado
            ? `<span style="font-size:11px;color:var(--muted);">Sem registros</span>`
            : `<span style="font-size:11px;color:#15803D;font-weight:700;">📅 Próximo</span>`}
      </div>
    </div>
    ${f.trabalhou.length > 0 ? `
    <div style="background:#fff;border-radius:6px;padding:8px;margin-top:6px;">
      <table style="width:100%;font-size:12px;border-collapse:collapse;">
        <thead><tr style="border-bottom:1px solid var(--border);">
          <th style="padding:5px 8px;text-align:left;font-size:10px;color:var(--muted);text-transform:uppercase;">Colab</th>
          <th style="padding:5px 8px;text-align:left;font-size:10px;color:var(--muted);text-transform:uppercase;">Cargo</th>
          <th style="padding:5px 8px;text-align:center;font-size:10px;color:var(--muted);text-transform:uppercase;">Entrada</th>
          <th style="padding:5px 8px;text-align:center;font-size:10px;color:var(--muted);text-transform:uppercase;">Almoço</th>
          <th style="padding:5px 8px;text-align:center;font-size:10px;color:var(--muted);text-transform:uppercase;">Retorno</th>
          <th style="padding:5px 8px;text-align:center;font-size:10px;color:var(--muted);text-transform:uppercase;">Saída</th>
          <th style="padding:5px 8px;text-align:right;font-size:10px;color:#DC2626;text-transform:uppercase;">Horas</th>
        </tr></thead>
        <tbody>
        ${f.trabalhou.map(t => `<tr style="border-bottom:1px solid #F1F5F9;">
          <td style="padding:5px 8px;font-weight:700;">${esc(t.colab.name||'')}</td>
          <td style="padding:5px 8px;font-size:11px;color:var(--muted);">${esc(t.colab.cargo||'')}</td>
          <td style="padding:5px 8px;text-align:center;font-family:Monaco,monospace;color:#15803D;">${t.entrada||'—'}</td>
          <td style="padding:5px 8px;text-align:center;font-family:Monaco,monospace;color:#D97706;">${t.saidaAlmoco||'—'}</td>
          <td style="padding:5px 8px;text-align:center;font-family:Monaco,monospace;color:#D97706;">${t.voltaAlmoco||'—'}</td>
          <td style="padding:5px 8px;text-align:center;font-family:Monaco,monospace;color:#DC2626;">${t.saida||'—'}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:800;color:#DC2626;">${t.horasMin?fmtH(t.horasMin):'⚠️ incompl.'}</td>
        </tr>`).join('')}
        </tbody>
        <tfoot><tr style="background:#FEF2F2;font-weight:800;">
          <td colspan="6" style="padding:6px 8px;text-align:right;color:#DC2626;">Total horas em feriado:</td>
          <td style="padding:6px 8px;text-align:right;color:#DC2626;font-size:14px;">${fmtH(f.trabalhou.reduce((s,t)=>s+t.horasMin,0))}</td>
        </tr></tfoot>
      </table>
    </div>
    ` : ''}
  </div>`;
}).join('')}
</div>

<div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;padding:10px;margin-top:14px;font-size:11px;color:#1E40AF;">
  💡 <strong>Como funciona:</strong> O sistema cruza a tabela de feriados (Nacional + AM + Manaus) com os pontos batidos.
  Quem aparece "trabalhou" tem direito a hora extra/folga compensatória conforme acordo trabalhista. Use para auditar
  e calcular adicionais devidos.
</div>
`;
}

function renderRHHoras() {
  const periodo = S._rhPeriodo || 'mes';
  const colabId = S._rhColabId || '';
  let inicio, fim;
  if (periodo === 'custom' && (S._rhDate1 || S._rhDate2)) {
    inicio = S._rhDate1 ? new Date(S._rhDate1+'T00:00:00') : new Date(2020,0,1);
    fim    = S._rhDate2 ? new Date(S._rhDate2+'T23:59:59') : new Date(2099,11,31);
  } else {
    const r = getRange(periodo); inicio = r.inicio; fim = r.fim;
  }

  const pontos = _pontosCache || [];
  if (!pontos.length) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
      <div style="font-size:36px;">⏱️</div><p>Carregando registros...</p>
    </div>`;
  }

  const colabs = getColabs().filter(c => c.active !== false);
  const alvo = colabId ? colabs.filter(c => _colabKey(c) === colabId) : colabs;

  // Para cada colab, calcula totais + lista de dias
  const dadosCol = alvo.map(c => {
    const dias = pontosColabPeriodo(c, pontos, inicio, fim);
    // FONTE ÚNICA: usa minutosTrabalhados() (igual ao detalhamento de Pontos),
    // que desconta almoço E intervalo da tarde. Antes, este relatório tinha
    // cálculo próprio que descontava SÓ o almoço — por isso divergia do
    // detalhamento. Marcia (out/2026): proibido divergir.
    const minPorDia = dias.map(g => {
      const completo = !!(g.entrada && g.saida);
      return { data: g.data, min: minutosTrabalhados(g), completo,
        entrada: g.entrada, saidaAlmoco: g.saidaAlmoco, voltaAlmoco: g.voltaAlmoco,
        saidaIntervalo: g.saidaIntervalo, voltaIntervalo: g.voltaIntervalo, saida: g.saida };
    });
    const totalMin = minPorDia.reduce((s,d) => s+d.min, 0);
    const diasCompletos = minPorDia.filter(d => d.completo).length;
    const diasIncompletos = minPorDia.length - diasCompletos;
    return { colab: c, minPorDia, totalMin, diasCompletos, diasIncompletos, totalDias: minPorDia.length };
  }).filter(d => d.totalDias > 0 || colabId)
    .sort((a,b) => b.totalMin - a.totalMin);

  if (!dadosCol.length) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
      <div style="font-size:36px;">📭</div><p>Nenhum ponto registrado no período selecionado.</p>
    </div>`;
  }

  const totalGeralMin = dadosCol.reduce((s,d) => s+d.totalMin, 0);
  const totalGeralDias = dadosCol.reduce((s,d) => s+d.diasCompletos, 0);
  const fmtH = (mins) => `${Math.floor(mins/60)}h${String(mins%60).padStart(2,'0')}`;
  // Limite do mês (200h até nov · 210h desde dez/2026) — só em período de 1 mês.
  const _ymI = _ymd(inicio).slice(0,7), _ymF = _ymd(fim).slice(0,7);
  const limH = _ymI === _ymF ? limiteMensalH(_ymI) : null;
  const _ini = _ymd(inicio), _fim = _ymd(fim);
  const _todas = todasExtras(_ini, _fim);
  const extrasDe = (c) => _todas.filter(e => e.colabKey === _colabKey(c)).reduce((t, e) => t + (Number(e.horas) || 0), 0);

  return `
<!-- KPI consolidado do periodo -->
<div class="card" style="margin-bottom:14px;background:linear-gradient(135deg,#DBEAFE,#EFF6FF);border:2px solid #93C5FD;">
  <div style="display:flex;justify-content:space-around;align-items:center;flex-wrap:wrap;gap:14px;">
    <div style="text-align:center;">
      <div style="font-size:11px;color:#1E40AF;text-transform:uppercase;font-weight:700;">Colaboradores</div>
      <div style="font-size:28px;font-weight:900;color:#1E40AF;">${dadosCol.length}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:#1E40AF;text-transform:uppercase;font-weight:700;">Dias Trabalhados (total)</div>
      <div style="font-size:28px;font-weight:900;color:#1E40AF;">${totalGeralDias}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:#15803D;text-transform:uppercase;font-weight:700;">Horas Trabalhadas (total)</div>
      <div style="font-size:28px;font-weight:900;color:#15803D;">${fmtH(totalGeralMin)}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:#1E40AF;text-transform:uppercase;font-weight:700;">Período</div>
      <div style="font-size:14px;font-weight:700;color:#1E40AF;">${fmtData(inicio.toISOString())}<br/>→ ${fmtData(fim.toISOString())}</div>
    </div>
  </div>
</div>

<!-- Tabela RESUMO por colab -->
<div class="card" style="margin-bottom:14px;">
  <div class="card-title">📊 Resumo por Colaboradora — ${dadosCol.length} pessoa(s)</div>
  <div style="overflow-x:auto;">
    <table style="width:100%;font-size:12px;border-collapse:collapse;">
      <thead><tr style="background:#FAFAFA;border-bottom:2px solid var(--border);">
        <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Colaborador</th>
        <th style="padding:10px;text-align:right;font-size:10px;color:#94A3B8;text-transform:uppercase;">Cargo</th>
        <th style="padding:10px;text-align:right;font-size:10px;color:#94A3B8;text-transform:uppercase;">Dias Completos</th>
        <th style="padding:10px;text-align:right;font-size:10px;color:#94A3B8;text-transform:uppercase;">Dias Incompletos</th>
        <th style="padding:10px;text-align:right;font-size:10px;color:#15803D;text-transform:uppercase;">Total Horas</th>
        <th style="padding:10px;text-align:right;font-size:10px;color:#94A3B8;text-transform:uppercase;">Média/dia</th>
        <th style="padding:10px;text-align:right;font-size:10px;color:#B45309;text-transform:uppercase;">Acima de ${limH ? limH + 'h' : 'limite'}</th>
        <th style="padding:10px;text-align:right;font-size:10px;color:#7C3AED;text-transform:uppercase;">Extras pagas</th>
      </tr></thead>
      <tbody>
        ${dadosCol.map(d => {
          const media = d.diasCompletos > 0 ? Math.round(d.totalMin / d.diasCompletos) : 0;
          return `<tr style="border-bottom:1px solid #F1F5F9;">
            <td style="padding:10px;font-weight:700;">${escHtml(d.colab.name||'')}</td>
            <td style="padding:10px;text-align:right;font-size:11px;color:var(--muted);">${escHtml(d.colab.cargo||'')}</td>
            <td style="padding:10px;text-align:right;color:#15803D;font-weight:700;">${d.diasCompletos}</td>
            <td style="padding:10px;text-align:right;color:${d.diasIncompletos>0?'#DC2626':'var(--muted)'};font-weight:600;">${d.diasIncompletos}</td>
            <td style="padding:10px;text-align:right;color:#15803D;font-weight:900;font-size:14px;">${fmtH(d.totalMin)}</td>
            <td style="padding:10px;text-align:right;color:#475569;font-weight:600;">${fmtH(media)}</td>
            <td style="padding:10px;text-align:right;font-weight:800;color:${limH && d.totalMin > limH*60 ? '#B45309' : 'var(--muted)'};">${limH ? (d.totalMin > limH*60 ? '+' + fmtH(d.totalMin - limH*60) : '—') : '<span title="Escolha um mês no filtro">—</span>'}</td>
            <td style="padding:10px;text-align:right;font-weight:800;color:#7C3AED;">${extrasDe(d.colab) ? String(extrasDe(d.colab)).replace('.', ',') + 'h' : '—'}</td>
          </tr>`;
        }).join('')}
      </tbody>
      <tfoot><tr style="background:#FAFAFA;font-weight:800;">
        <td style="padding:10px;">TOTAL</td>
        <td></td>
        <td style="padding:10px;text-align:right;">${dadosCol.reduce((s,d)=>s+d.diasCompletos,0)}</td>
        <td style="padding:10px;text-align:right;">${dadosCol.reduce((s,d)=>s+d.diasIncompletos,0)}</td>
        <td style="padding:10px;text-align:right;color:#15803D;font-size:15px;">${fmtH(totalGeralMin)}</td>
        <td></td><td></td><td></td>
      </tr></tfoot>
    </table>
  </div>
</div>

<!-- DETALHE: dia a dia de cada colab (expandivel) -->
<div style="font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:8px;letter-spacing:.5px;">📅 Detalhe Dia a Dia (clique para expandir)</div>
<div style="display:grid;gap:8px;">
  ${dadosCol.map(d => `
  <details class="card" style="padding:0;">
    <summary style="padding:12px 14px;cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
      <div style="display:flex;align-items:center;gap:10px;">
        <div style="width:32px;height:32px;border-radius:50%;background:var(--primary);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;">${(d.colab.name||'?').charAt(0).toUpperCase()}</div>
        <div>
          <div style="font-weight:700;font-size:13px;">${escHtml(d.colab.name||'')}</div>
          <div style="font-size:10px;color:var(--muted);">${escHtml(d.colab.cargo||'')} · ${d.totalDias} dia(s) registrado(s)</div>
        </div>
      </div>
      <div style="display:flex;gap:14px;align-items:center;">
        <div style="text-align:right;">
          <div style="font-size:9px;color:var(--muted);text-transform:uppercase;">Total Mês</div>
          <div style="font-size:18px;font-weight:900;color:#15803D;">${fmtH(d.totalMin)}</div>
        </div>
        <span style="font-size:18px;color:var(--muted);">▼</span>
      </div>
    </summary>
    <div style="padding:0 14px 14px;border-top:1px solid var(--border);">
      <table style="width:100%;font-size:12px;border-collapse:collapse;margin-top:10px;">
        <thead><tr style="background:#FAFAFA;">
          <th style="padding:8px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Data</th>
          <th style="padding:8px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Entrada</th>
          <th style="padding:8px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Almoço</th>
          <th style="padding:8px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Retorno</th>
          <th style="padding:8px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Saída</th>
          <th style="padding:8px;text-align:right;font-size:10px;color:#15803D;text-transform:uppercase;">Horas</th>
        </tr></thead>
        <tbody>
          ${d.minPorDia.slice().reverse().map(g => `<tr style="border-bottom:1px solid #F1F5F9;${g.completo?'':'background:#FEF3C7;'}">
            <td style="padding:6px 8px;font-weight:600;">${fmtData(g.data)}</td>
            <td style="padding:6px 8px;text-align:center;font-family:Monaco,monospace;color:#15803D;">${g.entrada||'—'}</td>
            <td style="padding:6px 8px;text-align:center;font-family:Monaco,monospace;color:#D97706;">${g.saidaAlmoco||'—'}</td>
            <td style="padding:6px 8px;text-align:center;font-family:Monaco,monospace;color:#D97706;">${g.voltaAlmoco||'—'}</td>
            <td style="padding:6px 8px;text-align:center;font-family:Monaco,monospace;color:#DC2626;">${g.saida||'—'}</td>
            <td style="padding:6px 8px;text-align:right;font-weight:800;color:${g.completo?'#15803D':'#DC2626'};">${g.completo?fmtH(g.min):'⚠️ incompl.'}</td>
          </tr>`).join('')}
        </tbody>
        <tfoot><tr style="background:#DCFCE7;font-weight:800;">
          <td colspan="5" style="padding:8px;text-align:right;color:#15803D;">Total ${escHtml(d.colab.name||'')}:</td>
          <td style="padding:8px;text-align:right;color:#15803D;font-size:14px;">${fmtH(d.totalMin)}</td>
        </tr></tfoot>
      </table>
    </div>
  </details>
  `).join('')}
</div>

<div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;padding:10px;margin-top:14px;font-size:11px;color:#1E40AF;">
  💡 <strong>Cálculo:</strong> Horas trabalhadas = (Saída − Entrada) − (Volta Almoço − Saída Almoço). Dias com pontos faltando aparecem em amarelo como <strong>incompletos</strong>.
</div>
`;
}

// ─── HORAS EXTRAS PAGAS ──────────────────────────────────────
function renderRHExtras() {
  const periodo = S._rhPeriodo || 'mes';
  let inicio, fim;
  if (periodo === 'custom' && (S._rhDate1 || S._rhDate2)) {
    inicio = S._rhDate1 ? new Date(S._rhDate1+'T00:00:00') : new Date(2020,0,1);
    fim    = S._rhDate2 ? new Date(S._rhDate2+'T23:59:59') : new Date(2099,11,31);
  } else { const r = getRange(periodo); inicio = r.inicio; fim = r.fim; }
  const ini = _ymd(inicio), fimS = _ymd(fim);
  const colabs = getColabs().filter(c => c.active !== false).sort((a,b) => (a.name||'').localeCompare(b.name||''));
  const lista = todasExtras(ini, fimS).filter(e => !S._rhColabId || e.colabKey === S._rhColabId);
  const folgas = folgasCompradas(ini, fimS).filter(e => !S._rhColabId || e.colabKey === S._rhColabId).sort((a, b) => a.data.localeCompare(b.data));
  const tipoRx = S._rhxTipo || 'fixo';
  const campoRx = { fixo: ['Horas combinadas', 'Ex: 2', '0.25'], excedente: ['Jornada normal (h) — 8,4 = 8h24', '8.4', '0.01'], folga: ['Valor pago (R$, opcional)', 'Ex: 60', '0.01'] }[tipoRx];
  const porColab = {};
  for (const e of lista) { (porColab[e.colabKey] = porColab[e.colabKey] || { nome: e.colabNome, itens: [], total: 0 }); porColab[e.colabKey].itens.push(e); porColab[e.colabKey].total += Number(e.horas) || 0; }
  const abertas = [...lista, ...folgas].filter(e => !extraPaga(e));
  const hPagas = lista.filter(extraPaga).reduce((t, e) => t + (Number(e.horas) || 0), 0);
  const hAbertas = lista.filter(e => !extraPaga(e)).reduce((t, e) => t + (Number(e.horas) || 0), 0);
  const hoje = _ymd(new Date());
  const hNum = (n) => String(Math.round(n * 100) / 100).replace('.', ',') + 'h';
  if (!Array.isArray(S._rhExtras) || !(_pontosCache || []).length) return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">Carregando horas extras…</div>`;
  return `
<div class="card" style="margin-bottom:14px;border:2px solid #DDD6FE;">
  <div class="card-title">⏰ Registrar hora extra paga ou folga comprada</div>
  <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">Só é paga a hora extra <b>registrada aqui</b> (a pedido da loja). Nos outros dias, o que passar do horário vai para o <b>banco de horas</b>. Jornada do mês: <b>200h até novembro</b> · <b>210h a partir de dezembro</b>.<br>🤖 <b>Automático às quartas:</b> Jessica e Ana Paula 2h fixas · jornada normal <b>8h24</b> por dia.</div>
  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">${[['fixo', '⏱️ Horas combinadas', 'Ex.: ficou certo que ela faz 2h extras'], ['excedente', '📈 O que passar da jornada', 'Conta pelo ponto tudo o que ela trabalhar além da jornada nesse dia'], ['folga', '📅 Folga comprada', 'Trabalhou no dia de folga dela']].map(([k, l, t]) => `<button type="button" class="btn btn-sm ${tipoRx === k ? 'btn-primary' : 'btn-ghost'}" data-rhx-tipo="${k}" title="${t}">${l}</button>`).join('')}</div>
  <div style="display:grid;grid-template-columns:2fr 1fr 1fr 2fr auto;gap:8px;align-items:end;">
    <div class="fg" style="margin:0;"><label class="fl">Funcionária</label>
      <select class="fi" id="rhx-colab"><option value="">Escolha…</option>${colabs.map(c => `<option value="${escHtml(_colabKey(c))}" ${S._rhColabId === _colabKey(c) ? 'selected' : ''}>${escHtml(c.name||'')}</option>`).join('')}</select></div>
    <div class="fg" style="margin:0;"><label class="fl">Data</label><input type="date" class="fi" id="rhx-data" value="${hoje}"/></div>
    <div class="fg" style="margin:0;"><label class="fl">${campoRx[0]}</label><input type="number" class="fi" id="rhx-horas" min="0" step="${campoRx[2]}" placeholder="${campoRx[1]}" ${tipoRx === 'excedente' ? 'value="8.4"' : ''}/></div>
    <div class="fg" style="margin:0;"><label class="fl">Motivo (opcional)</label><input type="text" class="fi" id="rhx-obs" maxlength="120" placeholder="Ex: fechamento de novembro"/></div>
    <button type="button" class="btn btn-primary" id="rhx-add">+ Registrar</button>
  </div>
</div>
<div class="card">
  <div class="card-title">📋 Horas extras no período — ${fmtData(ini)} a ${fmtData(fimS)}</div>
  ${lista.length || folgas.length ? `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px;font-size:12.5px;"><span style="background:#DCFCE7;color:#166534;border-radius:8px;padding:5px 10px;">Já pagas: <b>${hNum(hPagas)}</b></span><span style="background:#FEF3C7;color:#92400E;border-radius:8px;padding:5px 10px;">A pagar: <b>${hNum(hAbertas)}</b></span>${_ehAdm() && abertas.length ? `<button type="button" class="btn btn-ghost btn-sm" id="rhx-pagar-todas" data-ids="${escHtml(JSON.stringify(abertas.map(e => e.id)))}">Marcar tudo do período como pago</button>` : ''}</div>` : ''}
  ${!lista.length ? '<div style="text-align:center;color:var(--muted);padding:20px;font-size:12px;">Nenhuma hora extra registrada neste período.</div>' : Object.values(porColab).sort((a,b) => b.total - a.total).map(g => `
    <div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;"><b>${escHtml(g.nome)}</b><span style="font-size:18px;font-weight:900;color:#7C3AED;">${hNum(g.total)}</span></div>
      <table style="width:100%;font-size:12px;border-collapse:collapse;">${g.itens.sort((a,b) => a.data.localeCompare(b.data)).map(e => `<tr style="border-top:1px solid #F1F5F9;">
        <td style="padding:5px;width:90px;">${fmtData(e.data)}</td><td style="padding:5px;font-weight:800;width:60px;">${hNum(Number(e.horas)||0)}</td>
        <td style="padding:5px;color:${(e.auto || tipoExtra(e) === 'excedente') && !e.horas ? '#B91C1C' : 'var(--muted)'};">${e.auto ? '🤖 ' : tipoExtra(e) === 'excedente' ? '📈 o que passar da jornada · ' + escHtml(e.calc || '') + (e.obs ? ' · ' : '') : '⏱️ combinadas' + (e.obs ? ' · ' : '')}${escHtml(e.obs||'')}${e.por ? ' · registrado por ' + escHtml(e.por) : ''}</td>
        <td style="padding:5px;width:80px;">${_seloPago(e)}</td><td style="padding:5px;text-align:right;">${e.auto ? '<span style="font-size:10px;color:var(--muted);">automático</span>' : `<button type="button" class="btn btn-ghost btn-xs" data-rhx-del="${escHtml(e.id)}">🗑️</button>`}</td></tr>`).join('')}</table>
    </div>`).join('')}
  ${lista.length ? `<div style="text-align:right;font-weight:900;color:#7C3AED;margin-top:6px;">Total do período: ${hNum(lista.reduce((t,e) => t + (Number(e.horas)||0), 0))}</div>` : ''}
</div>
<div class="card">
  <div class="card-title">📅 Folgas compradas no período — ${fmtData(ini)} a ${fmtData(fimS)}</div>
  ${!folgas.length ? '<div style="text-align:center;color:var(--muted);padding:16px;font-size:12px;">Nenhuma folga comprada neste período.</div>' : `<table style="width:100%;font-size:12.5px;border-collapse:collapse;">${folgas.map(e => `<tr style="border-top:1px solid #F1F5F9;"><td style="padding:6px;width:90px;">${fmtData(e.data)}</td><td style="padding:6px;font-weight:800;">${escHtml(e.colabNome || '')}</td><td style="padding:6px;font-weight:800;color:#047857;width:100px;">${Number(e.valor) > 0 ? 'R$ ' + Number(e.valor).toFixed(2).replace('.', ',') : '<span style="color:var(--muted);font-weight:400;">valor a definir</span>'}</td><td style="padding:6px;color:var(--muted);">${escHtml(e.obs || '')}${e.por ? ' · registrado por ' + escHtml(e.por) : ''}</td><td style="padding:6px;width:80px;">${_seloPago(e)}</td><td style="padding:6px;text-align:right;"><button type="button" class="btn btn-ghost btn-xs" data-rhx-del="${escHtml(e.id)}">🗑️</button></td></tr>`).join('')}</table>
  <div style="text-align:right;font-weight:900;color:#047857;margin-top:6px;">${folgas.length} folga(s) comprada(s)</div>`}
</div>`;
}

// ─── COMISSOES ───────────────────────────────────────────────
function renderRHComissoes() {
  const periodo = S._rhPeriodo || 'mes';
  const colabId = S._rhColabId || '';
  let inicio, fim;
  if (periodo === 'custom' && (S._rhDate1 || S._rhDate2)) {
    inicio = S._rhDate1 ? new Date(S._rhDate1+'T00:00:00') : new Date(2020,0,1);
    fim    = S._rhDate2 ? new Date(S._rhDate2+'T23:59:59') : new Date(2099,11,31);
  } else {
    const r = getRange(periodo); inicio = r.inicio; fim = r.fim;
  }

  const hojeYmd = _ymd(new Date());
  const from = _ymd(inicio) < '2025-01-01' ? '2025-01-01' : _ymd(inicio);
  const to = _ymd(fim) > hojeYmd ? hojeYmd : _ymd(fim);
  const res = comissoesDoPeriodo(from, to);
  if (res.erro && !res.lista) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--red);">⚠️ ${escHtml(res.erro)}</div>`;
  }
  if (!res.lista) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
      <div style="font-size:36px;">💰</div><p>Calculando comissões...</p>
    </div>`;
  }

  const colabs = getColabs().filter(c => c.active !== false);
  const sel = colabId ? colabs.find(c => _colabKey(c) === colabId) : null;
  const ehSel = (l) => !sel || [sel._id, sel.id, sel.backendId].filter(Boolean).map(String).includes(l.colabId)
    || String(sel.name||'').toLowerCase() === String(l.nome||'').toLowerCase();
  const R = (c) => c / 100;
  const linhas = res.lista.filter(l => l.active !== false && ehSel(l)).map(l => ({
    colab: { name: l.nome, cargo: l.cargo },
    com: {
      vendas: l.porTipo.venda.qtd, vendaValor: R(l.porTipo.venda.base), vendaComissao: R(l.porTipo.venda.comissao),
      montagens: l.porTipo.montagem.qtd, montagemComissao: R(l.porTipo.montagem.comissao),
      expedicoes: l.porTipo.expedicao.qtd, expedicaoComissao: R(l.porTipo.expedicao.comissao),
      entregas: l.porTipo.entrega.qtd + l.porTipo.reentrega.qtd,
      entregaComissao: R(l.porTipo.entrega.comissao + l.porTipo.reentrega.comissao),
      total: R(l.total),
    },
  })).filter(l => l.com.total > 0 || colabId)
    .sort((a,b) => b.com.total - a.com.total);

  const totGeral = linhas.reduce((s,l) => s + l.com.total, 0);

  if (!linhas.length) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
      <div style="font-size:36px;">📭</div><p>Sem comissões no período.</p>
    </div>`;
  }

  return `
<div class="card" style="margin-bottom:14px;background:linear-gradient(135deg,#DCFCE7,#F0FDF4);border:2px solid #86EFAC;">
  <div style="display:flex;justify-content:space-between;align-items:center;">
    <div>
      <div style="font-size:11px;color:#15803D;text-transform:uppercase;font-weight:700;">Total de Comissões no Período</div>
      <div style="font-size:28px;font-weight:900;color:#15803D;">${$c(totGeral)}</div>
    </div>
    <div style="text-align:right;font-size:13px;color:#15803D;">
      ${linhas.length} colaborador(es)<br/>
      <span style="font-size:11px;opacity:.8;">${fmtData(inicio.toISOString())} → ${fmtData(fim.toISOString())}</span>
    </div>
  </div>
</div>

<div class="card" style="overflow-x:auto;">
  <table style="width:100%;font-size:12px;border-collapse:collapse;">
    <thead><tr style="background:#FAFAFA;border-bottom:2px solid var(--border);">
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Colaborador</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#15803D;text-transform:uppercase;" title="Vendas">💰 Vendas</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#15803D;text-transform:uppercase;">Comissão Vendas</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#92400E;text-transform:uppercase;">🌹 Montagens</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#92400E;text-transform:uppercase;">Comissão Mont.</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#1E40AF;text-transform:uppercase;">📦 Expedições</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#1E40AF;text-transform:uppercase;">Comissão Exp.</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#0E7490;text-transform:uppercase;">🚚 Entregas</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#0E7490;text-transform:uppercase;">Comissão Entrega</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#9F1239;text-transform:uppercase;">Total</th>
    </tr></thead>
    <tbody>
      ${linhas.map(l => `<tr style="border-bottom:1px solid #F1F5F9;">
        <td style="padding:10px;">
          <div style="font-weight:700;">${escHtml(l.colab.name||'')}</div>
          <div style="font-size:10px;color:var(--muted);">${escHtml(l.colab.cargo||'')}</div>
        </td>
        <td style="padding:10px;text-align:right;color:#15803D;font-weight:600;">${l.com.vendas}<div style="font-size:10px;color:var(--muted);">${$c(l.com.vendaValor)}</div></td>
        <td style="padding:10px;text-align:right;color:#15803D;font-weight:800;">${$c(l.com.vendaComissao)}</td>
        <td style="padding:10px;text-align:right;color:#92400E;font-weight:600;">${l.com.montagens}</td>
        <td style="padding:10px;text-align:right;color:#92400E;font-weight:800;">${$c(l.com.montagemComissao)}</td>
        <td style="padding:10px;text-align:right;color:#1E40AF;font-weight:600;">${l.com.expedicoes}</td>
        <td style="padding:10px;text-align:right;color:#1E40AF;font-weight:800;">${$c(l.com.expedicaoComissao)}</td>
        <td style="padding:10px;text-align:right;color:#0E7490;font-weight:600;">${l.com.entregas}</td>
        <td style="padding:10px;text-align:right;color:#0E7490;font-weight:800;">${$c(l.com.entregaComissao)}</td>
        <td style="padding:10px;text-align:right;color:#9F1239;font-weight:900;font-size:14px;">${$c(l.com.total)}</td>
      </tr>`).join('')}
    </tbody>
    <tfoot><tr style="background:#FAFAFA;font-weight:800;">
      <td style="padding:10px;">TOTAL</td>
      <td style="padding:10px;text-align:right;">${linhas.reduce((s,l)=>s+l.com.vendas,0)}</td>
      <td style="padding:10px;text-align:right;color:#15803D;">${$c(linhas.reduce((s,l)=>s+l.com.vendaComissao,0))}</td>
      <td style="padding:10px;text-align:right;">${linhas.reduce((s,l)=>s+l.com.montagens,0)}</td>
      <td style="padding:10px;text-align:right;color:#92400E;">${$c(linhas.reduce((s,l)=>s+l.com.montagemComissao,0))}</td>
      <td style="padding:10px;text-align:right;">${linhas.reduce((s,l)=>s+l.com.expedicoes,0)}</td>
      <td style="padding:10px;text-align:right;color:#1E40AF;">${$c(linhas.reduce((s,l)=>s+l.com.expedicaoComissao,0))}</td>
      <td style="padding:10px;text-align:right;">${linhas.reduce((s,l)=>s+l.com.entregas,0)}</td>
      <td style="padding:10px;text-align:right;color:#0E7490;">${$c(linhas.reduce((s,l)=>s+l.com.entregaComissao,0))}</td>
      <td style="padding:10px;text-align:right;color:#9F1239;font-size:15px;">${$c(totGeral)}</td>
    </tr></tfoot>
  </table>
</div>

<div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;padding:10px;margin-top:12px;font-size:11px;color:#1E40AF;">
  💡 Base oficial da comissão (função única do sistema — o mesmo número do Meu Painel, das Metas e da Comissão detalhada). Venda: % sobre o total do pedido, no dia da aprovação do pagamento. Montagem: R$/item. Expedição: R$/pedido. Entrega: taxa de cada pedido entregue (e da reentrega).
</div>
`;
}

// ── BINDINGS ─────────────────────────────────────────────────
export function bindRHEvents() {
  const render = () => import('../main.js').then(m => m.render()).catch(()=>{});

  document.querySelectorAll('[data-rh-sub]').forEach(b => {
    b.addEventListener('click', () => { S._rhSub = b.dataset.rhSub; render(); });
  });
  document.querySelectorAll('[data-rh-periodo]').forEach(b => {
    b.addEventListener('click', () => { S._rhPeriodo = b.dataset.rhPeriodo; render(); });
  });
  document.getElementById('rh-colab')?.addEventListener('change', e => {
    S._rhColabId = e.target.value; render();
  });
  document.getElementById('rh-date1')?.addEventListener('change', e => { S._rhDate1 = e.target.value; render(); });
  document.getElementById('rh-date2')?.addEventListener('change', e => { S._rhDate2 = e.target.value; render(); });

  // Aba Feriados — filtros proprios
  document.getElementById('rh-feriado-ano')?.addEventListener('change', e => { S._rhFeriadoAno = e.target.value; render(); });
  document.getElementById('rh-feriado-colab')?.addEventListener('change', e => { S._rhFeriadoColab = e.target.value; render(); });

  // ✏️ Corrigir ponto direto no RH (Marcia 02/dez)
  document.querySelectorAll('[data-rh-edit]').forEach(b => b.addEventListener('click', () => {
    try { S._rhEdit = JSON.parse(b.dataset.rhEdit); } catch { return; }
    render(); setTimeout(() => document.getElementById('rh-edit-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }));
  document.getElementById('rhe-cancel')?.addEventListener('click', () => { S._rhEdit = null; render(); });
  document.getElementById('rhe-save')?.addEventListener('click', async (ev) => {
    const ed = S._rhEdit; if (!ed) return;
    if (!ed.uid) return toast('Não achei o cadastro desse ponto — corrija pelo módulo Ponto', true);
    const v = (k) => document.getElementById('rhe-' + k)?.value || '';
    const body = { userId: ed.uid, userName: ed.uname || ed.nome, userRole: ed.urole || '', date: ed.data,
      chegada: v('chegada'), saidaAlmoco: v('saidaAlmoco'), voltaAlmoco: v('voltaAlmoco'), saidaIntervalo: v('saidaIntervalo'), voltaIntervalo: v('voltaIntervalo'), saida: v('saida') };
    if (!body.chegada) return toast('Informe a entrada', true);
    ev.target.disabled = true; ev.target.textContent = '⏳ Salvando…';
    try {
      await POST('/ponto', body, { timeoutMs: 20000 });
      _pontosCache = null; _pontosCacheAt = 0; S._rhEdit = null;
      await loadPontos();
      toast('✅ Ponto corrigido');
      render();
    } catch (e) {
      toast('Não salvou: ' + (e.message || e), true);
      ev.target.disabled = false; ev.target.textContent = '💾 Salvar correção';
    }
  });

  // Horas extras pagas (Marcia 02/dez)
  document.getElementById('rhx-add')?.addEventListener('click', async () => {
    const ck = document.getElementById('rhx-colab')?.value || '';
    const data = document.getElementById('rhx-data')?.value || '';
    const tipo = S._rhxTipo || 'fixo';
    const horas = Number(String(document.getElementById('rhx-horas')?.value || '').replace(',', '.'));
    const obs = (document.getElementById('rhx-obs')?.value || '').trim();
    if (!ck) return toast('Escolha a funcionária', true);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return toast('Escolha a data', true);
    if (tipo === 'fixo' && !(horas > 0 && horas <= 24)) return toast('Informe as horas combinadas (ex: 2 ou 1,5)', true);
    if (tipo === 'excedente' && !(horas >= 1 && horas <= 12)) return toast('Informe a jornada normal do dia (ex: 8,4 = 8h24)', true);
    const c = getColabs().find(x => _colabKey(x) === ck);
    const ja = (S._rhExtras || []).find(e => e.colabKey === ck && e.data === data && tipoExtra(e) === tipo);
    if (ja && !confirm(`Já existe esse registro para ${c?.name || 'ela'} em ${fmtData(data)}. Registrar de novo?`)) return;
    const base = { id: 'hx' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), tipo, colabKey: ck, colabNome: c?.name || '', data, obs, por: S.user?.name || '', em: new Date().toISOString() };
    const novo = tipo === 'fixo' ? { ...base, horas } : tipo === 'excedente' ? { ...base, jornada: horas, horas: 0 } : { ...base, horas: 0, valor: horas > 0 ? Math.round(horas * 100) / 100 : 0 };
    try { await salvarExtras(l => [...l, novo]); toast(tipo === 'folga' ? '📅 Folga comprada registrada' : '⏰ Hora extra registrada'); render(); }
    catch (e) { toast('Não salvou: ' + (e.message || e), true); }
  });
  document.querySelectorAll('[data-rhx-tipo]').forEach(b => b.addEventListener('click', () => { S._rhxTipo = b.dataset.rhxTipo; render(); }));
  document.querySelectorAll('[data-rhx-pago]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true; const pago = b.dataset.para === '1';
    try { await marcarPagas([b.dataset.rhxPago], pago); toast(pago ? '✅ Marcada como paga' : 'Voltou para A pagar'); render(); }
    catch (e) { b.disabled = false; toast('Não salvou: ' + (e.message || e), true); }
  }));
  document.getElementById('rhx-pagar-todas')?.addEventListener('click', async (ev) => {
    const ids = JSON.parse(ev.target.dataset.ids || '[]');
    if (!confirm(`Marcar ${ids.length} registro(s) deste período como pagos?`)) return;
    ev.target.disabled = true;
    try { await marcarPagas(ids, true); toast('✅ Tudo do período marcado como pago'); render(); }
    catch (e) { ev.target.disabled = false; toast('Não salvou: ' + (e.message || e), true); }
  });
  document.querySelectorAll('[data-rhx-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Apagar este registro?')) return;
    try { await salvarExtras(l => l.filter(e => e.id !== b.dataset.rhxDel)); toast('Registro apagado'); render(); }
    catch (e) { toast('Não apagou: ' + (e.message || e), true); }
  }));

  // Sub-modulo Folha de Pagamento (binds proprios)
  if (S._rhSub === 'folha') {
    try { bindRHFolhaEvents(); } catch (e) { console.error('bindRHFolhaEvents', e); }
  }
}
