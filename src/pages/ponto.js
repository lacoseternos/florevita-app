// ── PONTO ELETRONICO ─────────────────────────────────────────
import { S } from '../state.js';
import { $d } from '../utils/formatters.js';
import { GET, POST, PUT, DELETE } from '../services/api.js';
import { toast } from '../utils/helpers.js';
import { findColab, getColabs } from '../services/auth.js';
import { minutosTrabalhados } from '../utils/ponto.js';
import { rolec } from '../utils/formatters.js';
import { problemasPorRegistro, entradaPrevista } from './rh.js';
import { htmlMinhasCorrecoes, htmlPainelCorrecoes, celHoraPonto, podePedirCorrecao, conferirMeuPonto } from './pontoCorrecoes.js';

// ── TIMEZONE MANAUS (UTC-4, sem horario de verao) ────────────
// Delegado ao serverClock.js — que sincroniza com o servidor e
// neutraliza devices com relogio/fuso errado (bug real: colaboradora
// batendo 07:10 mas registrando 06:10 porque o PC estava em Brasilia).
//
// Os 4 helpers abaixo sao importados do serverClock e re-exportados
// via `export { ... }` para manter compatibilidade com imports existentes.
import {
  manausDateStr,
  manausTimeHM,
  manausTimeHMS,
  manausDateParts,
} from '../services/serverClock.js';
export { manausDateStr, manausTimeHM, manausTimeHMS, manausDateParts };

// ☕ Intervalo de 15 min da tarde (seg–sex). Marcia 01/dez: Thayssa, Sarah e
// Dona Mara NÃO têm intervalo; a Jessica também não na QUARTA (fica no
// horário da Thayssa). Os demais seguem com intervalo de seg a sex.
const _SEM_INTERVALO_IDS = new Set(['69e0919814df7512e64e6dd2' /* Thayssa */, '6ae21324d054306771c8f2e4' /* Sarah */, '69f7cc4a8a469cf3d3ba6e53' /* Alcimar = Dona Mara */]);
const _SEM_INTERVALO_NOME = /^(thayssa|sarah|mara|dona mara)\b/i;
const _JESSICA_ID = '69de926b76458b65d2f60204';
export function temIntervalo(user, dow) {
  if (!(dow >= 1 && dow <= 5)) return false;           // sáb/dom não têm
  const id = String(user?._id || user?.id || user?.colabId || '');
  const nome = String(user?.name || user?.nome || '').trim();
  if (_SEM_INTERVALO_IDS.has(id) || _SEM_INTERVALO_NOME.test(nome)) return false;
  if (dow === 3 && (id === _JESSICA_ID || /^jessica\b/i.test(nome))) return false; // quarta
  return true;
}

// ── PERMISSÃO: Análise Estratégica de Operação ───────────────
// Admin sempre pode; delegável via modulos.reportsOperacao = true
export function canViewReportsOperacao(){
  const u = S.user;
  if(!u) return false;
  if(u.cargo === 'admin' || u.role === 'Administrador') return true;
  if(u.modulos && u.modulos.reportsOperacao === true) return true;
  return false;
}

// ── SCHEDULES (horários configurados por colaborador) ───────
let _schedules = null;
export async function loadSchedules(){
  try {
    const r = await GET('/settings/ponto-schedules');
    _schedules = r?.value || {};
    return _schedules;
  } catch { _schedules = {}; return {}; }
}
export async function saveSchedules(data){
  _schedules = data;
  try { await PUT('/settings/ponto-schedules', { value: data }); } catch {}
}
export function getScheduleForUser(userId){
  return (_schedules || {})[userId] || null;
}
export function getAllSchedules(){ return _schedules || {}; }

// ── REMINDER SYSTEM ──────────────────────────────────────────
let _pontoReminderTimer = null;
let _pontoLastReminded = {}; // { 'entrada_2026-04-16': true }

function playBeep(freq = 440, duration = 200){
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration/1000);
    osc.start(); osc.stop(ctx.currentTime + duration/1000);
  } catch(e){}
}

export function startPontoReminder(){
  if(_pontoReminderTimer) return;

  _pontoReminderTimer = setInterval(async () => {
    if(!S.user) return;

    // Garante schedules carregados
    if(_schedules === null) await loadSchedules();

    const sched = getScheduleForUser(S.user._id || S.user.id);
    if(!sched) return;

    const now = new Date();
    const { dayOfWeek: dow } = manausDateParts(now);
    if(!(sched.diasSemana||[]).includes(dow)) return;

    const today = manausDateStr(now);
    const records = getPontoRecordsSync();
    const todayRec = records.find(r => r.userId === S.user._id && r.date === today);

    const momentos = [
      { key:'entrada',     label:'Entrada',      targetField:'chegada',     time: sched.entrada },
      { key:'saidaAlmoco', label:'Saída Almoço', targetField:'saidaAlmoco', time: sched.saidaAlmoco },
      { key:'voltaAlmoco', label:'Volta Almoço', targetField:'voltaAlmoco', time: sched.voltaAlmoco },
      { key:'saida',       label:'Saída',        targetField:'saida',       time: sched.saida },
    ];

    for(const m of momentos){
      if(!m.time) continue;
      if(todayRec && todayRec[m.targetField]) continue; // já bateu

      const [h, mn] = m.time.split(':').map(Number);
      const target = new Date(now);
      target.setHours(h, mn, 0, 0);
      const diffMin = (target - now) / 60000;

      const reminderKey = `${m.key}_${today}`;
      const lateKey = `late_${m.key}_${today}`;

      // Lembrete 5min ANTES
      if(diffMin > 0 && diffMin <= 5 && !_pontoLastReminded[reminderKey]){
        _pontoLastReminded[reminderKey] = true;
        toast(`⏰ Hora de bater o ponto: ${m.label} às ${m.time}`, false);
        playBeep(440, 200);
      }

      // Atraso: até 30min depois
      if(diffMin < 0 && diffMin > -30){
        const atrasoMin = Math.abs(Math.floor(diffMin));
        if((atrasoMin === 5 || atrasoMin === 15 || atrasoMin === 30) && !_pontoLastReminded[lateKey+'_'+atrasoMin]){
          _pontoLastReminded[lateKey+'_'+atrasoMin] = true;
          toast(`🚨 ATRASO: ${m.label} era ${m.time} — atrasado ${atrasoMin} min!`, true);
          playBeep(800, 500);
        }
      }
    }
  }, 30000);
}

// ── DATA — migrado de localStorage para API ──────────────────

export async function getPontoRecords() {
  try { return await GET('/ponto'); }
  catch { return JSON.parse(localStorage.getItem('fv_ponto') || '[]'); }
}

export async function savePontoRecord(record) {
  // Retenta o POST algumas vezes — o backend (Render free) hiberna e o 1º
  // request "acorda" mas dá timeout; sem retry, a batida ia só pro local e
  // sumia depois. Marcia (set/2026): "clicam, falha e não registra".
  // Cada tentativa espera no máximo 12 s (antes eram 90 s: a tela ficava
  // "confirmando..." por minutos e elas clicavam de novo / recarregavam —
  // Marcia 30/out: "clicam, buga e volta ao botão anterior").
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await POST('/ponto', record, { timeoutMs: 12000 }); }
    catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); // 1.5s, 3s
    }
  }
  // Falhou 3x: guarda local + FILA de pendentes pra reenviar depois.
  try {
    const records = JSON.parse(localStorage.getItem('fv_ponto') || '[]');
    const idx = records.findIndex(r => r.id === record.id);
    if (idx >= 0) records[idx] = record; else records.push(record);
    localStorage.setItem('fv_ponto', JSON.stringify(records));
    const pend = JSON.parse(localStorage.getItem('fv_ponto_pending') || '[]');
    pend.push({ record, at: Date.now() });
    localStorage.setItem('fv_ponto_pending', JSON.stringify(pend.slice(-50)));
  } catch (_) {}
  // Recuperacao IMEDIATA: acorda o backend (Render cold-start ~30-60s) e
  // reenvia a fila por ~1min, sem esperar o keep-alive de 10min. Assim a
  // batida de almoco aparece pro admin em menos de 1 minuto.
  _wakeAndFlushSoon();
  throw lastErr || new Error('Falha ao registrar ponto');
}

// Dispara, em background, uma sequencia de wake(/time)+flush ate a fila
// esvaziar (ou ~8 tentativas / ~1min). Idempotente — se ja estiver rodando,
// nao abre outra.
let _wakeFlushRunning = false;
async function _wakeAndFlushSoon() {
  if (_wakeFlushRunning) return;
  _wakeFlushRunning = true;
  try {
    for (let n = 0; n < 8; n++) {
      await new Promise(r => setTimeout(r, 8000)); // 8s entre tentativas
      try { await GET('/time'); } catch (_) {}      // acorda a Render
      await flushPendingPonto();
      let pend = [];
      try { pend = JSON.parse(localStorage.getItem('fv_ponto_pending') || '[]'); } catch (_) {}
      if (!Array.isArray(pend) || !pend.length) break; // sincronizou tudo
      // NÃO re-renderiza aqui: a batida já aparece pelo estado local e um
      // render em background na tela de ponto pode "engolir" um toque da
      // colaboradora (clica e não registra). Marcia (out/2026).
    }
  } finally {
    _wakeFlushRunning = false;
  }
}

// Reenvia batidas que ficaram pendentes (POST falhou). Chamado ao carregar
// o ponto — garante que a batida cheque ao servidor assim que ele voltar.
export async function flushPendingPonto() {
  let pend;
  try { pend = JSON.parse(localStorage.getItem('fv_ponto_pending') || '[]'); } catch { pend = []; }
  if (!Array.isArray(pend) || !pend.length) return;
  const restantes = [];
  for (const item of pend) {
    if (!item || !item.record) continue;
    // Batida guardada há mais de 2 min vai SEM punchField: vale a hora do
    // CLIQUE (já acertada pelo relógio do servidor), não a hora em que o
    // servidor voltou. Recente, vai como batida (servidor carimba). Marcia 30/out.
    const { punchField, ...semPunch } = item.record;
    const recente = Date.now() - (Number(item.at) || 0) < 120000;
    try { await POST('/ponto', recente ? item.record : { ...semPunch, reenvioDe: punchField }); }
    catch { restantes.push(item); }   // ainda falhou — mantém na fila
  }
  try { localStorage.setItem('fv_ponto_pending', JSON.stringify(restantes)); } catch (_) {}
}

export async function deletePontoRecord(id) {
  try { await DELETE('/ponto/' + id); }
  catch { /* ignore */ }
  // Always clean localStorage too
  const records = JSON.parse(localStorage.getItem('fv_ponto') || '[]');
  const filtered = records.filter(r => r.id !== id && r._id !== id);
  localStorage.setItem('fv_ponto', JSON.stringify(filtered));
}

// sync version for backward compat
export function getPontoRecordsSync() {
  return JSON.parse(localStorage.getItem('fv_ponto') || '[]');
}
export function savePontoRecordsSync(r) {
  localStorage.setItem('fv_ponto', JSON.stringify(r));
}

// Campos de hora que AINDA estão indo pro servidor (batida em envio ou na
// fila de pendentes) — nenhuma atualização em segundo plano pode apagá-los da
// tela, nem em dia editado pela gerência. Marcia (30/out/2026).
export function camposEmEnvio(userId, date) {
  const out = new Set();
  const env = S._pontoEnviando;
  if (env && String(env.userId) === String(userId) && env.date === date) out.add(env.campo);
  try {
    for (const it of JSON.parse(localStorage.getItem('fv_ponto_pending') || '[]')) {
      const r = it?.record;
      if (!r || String(r.userId) !== String(userId) || r.date !== date) continue;
      if (r.punchField) out.add(r.punchField);
      ['chegada','saidaAlmoco','voltaAlmoco','saidaIntervalo','voltaIntervalo','saida'].forEach(f => { if (r[f]) out.add(f); });
    }
  } catch (_) {}
  return out;
}

// ── MERGE BACKEND + LOCALSTORAGE ─────────────────────────────
export async function loadAndMergePonto(retryCount = 0) {
  // Reenvia batidas que ficaram pendentes (POST tinha falhado no cold-start).
  if (retryCount === 0) flushPendingPonto().catch(() => {});
  // Distingue FALHA (throw / resposta nao-array) de sucesso-vazio.
  // BUG REAL (Marcia, 28/jun/2026): ponto aparecia VAZIO ("0 registros")
  // com 600+ registros no banco. Causa: backend do Render hiberna (free
  // tier) e o 1o GET /ponto dava timeout; o codigo antigo engolia o erro
  // (api=[]), gravava [] no cache e marcava carregado — SEM RETENTAR. Em
  // device com cache vazio = tela zerada ate recarregar a pagina inteira.
  // FIX: em falha, NAO sobrescreve cache, NAO marca carregado, retenta 4x.
  S._pontoLoading = true;
  let api = null;
  try {
    const res = await GET('/ponto');
    api = Array.isArray(res) ? res : null; // nao-array = resposta de erro
  } catch { api = null; }

  if (api === null) {
    S._pontoRecords = getPontoRecordsSync(); // mantem o que ja tinha
    if (retryCount < 4) {
      setTimeout(() => {
        loadAndMergePonto(retryCount + 1)
          .then(() => import('../main.js').then(m => m.render()).catch(()=>{}))
          .catch(()=>{});
      }, 3000 * (retryCount + 1)); // 3s,6s,9s,12s — cobre o cold start
    } else {
      S._pontoLoaded = true;       // desiste apos ~30s pra nao travar a UI
      S._pontoLoading = false;
    }
    return S._pontoRecords;
  }

  // Registros que a GERÊNCIA excluiu: o aparelho apaga a cópia local (antes ela
  // voltava e ainda era reenviada ao servidor). Marcia 28/out.
  await _carregarExcluidos();
  const local = getPontoRecordsSync().filter(r => !_foiExcluido(r));
  const map = new Map();
  // Chave canônica: userId__date — garante 1 registro por colaborador por dia
  // (evita duplicação quando id local != _id do backend)
  const keyOf = r => `${r.userId || 'nouser'}__${r.date || 'nodate'}`;

  // API tem prioridade (fonte da verdade), mas preserva campos locais que
  // ainda não foram sincronizados (ex: último momento batido offline)
  // Cópia: o merge abaixo preenche campos e não pode mexer na lista do
  // servidor — o reconcile compara com ela pra saber o que reenviar.
  api.forEach(r => map.set(keyOf(r), { ...r }));
  local.forEach(r => {
    const k = keyOf(r);
    const existing = map.get(k);
    if (!existing) { map.set(k, r); return; }
    // Merge: preserva momentos já batidos no local mas ausentes no backend —
    // EXCETO se a gerência editou o registro: aí vale o que está no servidor
    // (inclusive horário que ela apagou). Marcia 28/out.
    const emEnvio = camposEmEnvio(r.userId, r.date);
    ['chegada','saidaAlmoco','voltaAlmoco','saidaIntervalo','voltaIntervalo','saida'].forEach(f => {
      if (existing.editadoEm && !emEnvio.has(f)) return;
      if (!existing[f] && r[f]) existing[f] = r[f];
    });
    // Garante que _id do backend é preservado (para updates subsequentes)
    if (!existing._id && r._id) existing._id = r._id;
    if (!existing.id && r.id) existing.id = r.id;
  });
  const merged = Array.from(map.values());
  savePontoRecordsSync(merged);
  S._pontoRecords = merged;
  S._pontoLoaded = true;
  S._pontoLoadedAt = Date.now();
  S._pontoLoading = false;
  // RECUPERACAO: reenvia ao backend batidas que ficaram SO no local (ex.:
  // POST falhou no cold-start E a fila de pendentes nao gravou por cota de
  // localStorage cheia no pico). Sem isso, a batida (ex.: almoço) some pro
  // admin pra sempre. Idempotente — backend protege campos ja gravados.
  reconcileMyPunches(api).catch(() => {});
  return merged;
}

// Reenvia ao backend as batidas do PROPRIO usuario que existem localmente mas
// faltam no servidor. So mexe nos registros da pessoa logada (seguro). Envia
// SEM punchField pra preservar a hora local original (backend so preenche o
// que falta — nunca sobrescreve). Marcia (out/2026).
const TIME_FIELDS_SYNC = ['chegada','saidaAlmoco','voltaAlmoco','saidaIntervalo','voltaIntervalo','saida'];

// Lápides: registros excluídos pela gerência (GET /ponto/excluidos). Marcia 28/out.
let _excluidos = new Set();
async function _carregarExcluidos() {
  try {
    const l = await GET('/ponto/excluidos');
    if (Array.isArray(l)) _excluidos = new Set(l.map(x => `${x.userId}__${x.date}`));
  } catch (_) { /* servidor antigo/offline: segue sem */ }
}
const _foiExcluido = (r) => _excluidos.has(`${r?.userId}__${r?.date}`);
export async function reconcileMyPunches(apiList) {
  try {
    const myUid = String(S.user?._id || S.user?.id || '');
    if (!myUid) return;
    const local = getPontoRecordsSync().filter(r => String(r.userId) === myUid);
    if (!local.length) return;

    // Mapa do que o servidor ja tem (por data) — usa a lista ja carregada se veio.
    let server = Array.isArray(apiList) ? apiList : null;
    if (!server) { try { const all = await GET('/ponto'); server = Array.isArray(all) ? all : []; } catch { return; } }
    const srvByDate = {};
    server.forEach(r => { if (String(r.userId) === myUid) srvByDate[r.date] = r; });

    let enviou = false;
    for (const r of local) {
      const srv = srvByDate[r.date];
      // Editado ou excluído pela gerência: o servidor manda — não reenvia a cópia.
      if (srv?.editadoEm || (!srv && _foiExcluido(r))) continue;
      const faltando = TIME_FIELDS_SYNC.some(f => r[f] && (!srv || !srv[f]));
      if (!faltando) continue;
      const { _id, id, __v, createdAt, updatedAt, ...clean } = r;
      try { await POST('/ponto', clean); enviou = true; }
      catch (_) { /* tenta na proxima carga */ }
    }
    // Se subiu algo, recarrega do backend em memória (sem re-renderizar).
    // IMPORTANTE: não chamar render() aqui — um re-render em segundo plano na
    // tela de ponto pode "engolir" um toque e a colaboradora clica sem
    // registrar ("clica e não acontece nada"). A batida já aparece pelo estado
    // local; o servidor só confirma por trás. Marcia (out/2026).
    if (enviou) {
      try {
        const all = await GET('/ponto');
        if (Array.isArray(all)) {
          const keyOf = r => `${r.userId||'nouser'}__${r.date||'nodate'}`;
          const map = new Map();
          all.forEach(r => map.set(keyOf(r), r));
          // CRÍTICO (Marcia out/2026): preserva batida local CAMPO A CAMPO —
          // nunca descarta uma batida que o backend ainda não devolveu (lag de
          // replicação do Atlas) ou que o POST deste reconcile não persistiu.
          // Antes: só mantinha registros cuja CHAVE inteira faltava → a batida
          // (ex.: volta do almoço) SUMIA do device da colab e nunca chegava
          // ao admin. Agora o local sobrevive e o flush/reconcile seguinte
          // reenvia até o servidor confirmar.
          getPontoRecordsSync().filter(r => !_foiExcluido(r)).forEach(r => {
            const k = keyOf(r);
            const existing = map.get(k);
            if (!existing) { map.set(k, r); return; }
            if (!existing.editadoEm) TIME_FIELDS_SYNC.forEach(f => { if (!existing[f] && r[f]) existing[f] = r[f]; });
            if (!existing._id && r._id) existing._id = r._id;
            if (!existing.id && r.id) existing.id = r.id;
          });
          const merged = Array.from(map.values());
          savePontoRecordsSync(merged);
          S._pontoRecords = merged;
          // Se AINDA faltar alguma batida local no servidor, deixa na fila de
          // pendentes pra reenviar — garante que chega no admin eventualmente.
          try {
            const pend = JSON.parse(localStorage.getItem('fv_ponto_pending') || '[]');
            let mudou = false;
            merged.filter(r => String(r.userId) === myUid).forEach(r => {
              const srv = (all.find(s => String(s.userId) === myUid && s.date === r.date)) || null;
              const faltaNoServidor = !srv?.editadoEm && TIME_FIELDS_SYNC.some(f => r[f] && (!srv || !srv[f]));
              if (faltaNoServidor) {
                const { _id, id, __v, createdAt, updatedAt, ...clean } = r;
                if (!pend.some(p => p?.record?.userId === clean.userId && p?.record?.date === clean.date)) {
                  pend.push({ record: clean, at: Date.now() });
                  mudou = true;
                }
              }
            });
            if (mudou) localStorage.setItem('fv_ponto_pending', JSON.stringify(pend.slice(-50)));
          } catch (_) {}
        }
      } catch (_) {}
    }
  } catch (_) {}
}

// ── Edição da gerência aparece pra ela (Marcia 28/out) ─────────────────
// Antes a tela buscava o servidor UMA vez por sessão: sair e voltar ao Ponto
// (ou deixar aberto) não trazia o horário que a gerência corrigiu. Agora busca
// de novo ao entrar no Ponto e a cada 1 min com a tela aberta — e só
// redesenha se o ponto DELA mudou (re-render à toa pode engolir um toque).
function _assinaturaMinha() {
  const id = String(S.user?._id || S.user?.id || '');
  return JSON.stringify((S._pontoRecords || []).filter(r => String(r.userId) === id)
    .map(r => [r.date, ...TIME_FIELDS_SYNC.map(f => r[f] || '')]).sort());
}
export function atualizarPontoSeVelho(maxIdadeMs) {
  if (S._pontoLoading || !S._pontoLoaded || S._pontoEnviando) return;
  if (Date.now() - (S._pontoLoadedAt || 0) < maxIdadeMs) return;
  const antes = _assinaturaMinha();
  S._pontoLoadedAt = Date.now(); // não dispara de novo enquanto busca
  loadAndMergePonto().then(() => {
    if (_assinaturaMinha() !== antes) import('../main.js').then(m => m.render()).catch(() => {});
  }).catch(() => {});
}

// ── HELPERS ──────────────────────────────────────────────────
const toMin = t => { if(!t) return 0; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fmtHrs = (mins) => {
  if (mins <= 0) return '0h00min';
  return `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}min`;
};

// Minutos trabalhados (completo). Fonte única em utils/ponto.js — desconta
// almoço E intervalo da tarde. Se não tem saída final, retorna 0.
function calcMinutosTrabalhados(r) {
  return minutosTrabalhados(r);
}

// Minutos PARCIAIS trabalhados até agora (se ainda em andamento e for hoje)
function calcMinutosParciais(r) {
  if (!r.chegada) return 0;
  const todayStr = manausDateStr();
  // Se já tem saída, usa cálculo normal
  if (r.saida) return calcMinutosTrabalhados(r);
  // Se não é hoje, não há parcial
  if (r.date !== todayStr) return 0;
  // Calcula até agora (horario de Manaus)
  const nowHM = manausTimeHM();
  const nowMin = toMin(nowHM);
  const total = nowMin - toMin(r.chegada);
  let pausas = 0;
  // Almoço (completo ou em andamento)
  if (r.saidaAlmoco && r.voltaAlmoco) pausas += toMin(r.voltaAlmoco) - toMin(r.saidaAlmoco);
  else if (r.saidaAlmoco && !r.voltaAlmoco) pausas += nowMin - toMin(r.saidaAlmoco);
  // 2o intervalo (completo ou em andamento)
  if (r.saidaIntervalo && r.voltaIntervalo) pausas += toMin(r.voltaIntervalo) - toMin(r.saidaIntervalo);
  else if (r.saidaIntervalo && !r.voltaIntervalo) pausas += nowMin - toMin(r.saidaIntervalo);
  const liq = total - pausas;
  return liq > 0 ? liq : 0;
}

function calcHorasStr(r) {
  const m = calcMinutosTrabalhados(r);
  if (m > 0) return fmtHrs(m);
  const mp = calcMinutosParciais(r);
  return mp > 0 ? fmtHrs(mp) + ' (em andamento)' : '\u2014';
}

// Merge de registros duplicados do mesmo colaborador no mesmo dia:
// preserva o valor preenchido de cada campo (4 momentos), preferindo o mais recente.
function mergeRecords(records) {
  if (!Array.isArray(records) || records.length === 0) return null;
  if (records.length === 1) return records[0];
  // Ordena por updatedAt/createdAt ascendente para que o mais recente sobrescreva
  const sorted = [...records].sort((a,b) => {
    const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return ta - tb;
  });
  const merged = { ...sorted[0] };
  for (const r of sorted.slice(1)) {
    ['chegada','saidaAlmoco','voltaAlmoco','saidaIntervalo','voltaIntervalo','saida'].forEach(k => {
      if (r[k]) merged[k] = r[k];
    });
    if (r._id && !merged._id) merged._id = r._id;
    if (r.id && !merged.id) merged.id = r.id;
    if (r.updatedAt) merged.updatedAt = r.updatedAt;
  }
  return merged;
}

// Return entrada/saida pair shown for "Daily" simplified view
function getEntradaSaida(r) {
  return {
    entrada: r.chegada || null,
    saida: r.saida || null,
    total: calcMinutosTrabalhados(r)
  };
}

// Range start/end (inclusive) for filter selection — sempre em fuso Manaus
function getDateRange() {
  const { y: ty, m: tm, d: td, dayOfWeek } = manausDateParts();
  const today = `${ty}-${String(tm).padStart(2,'0')}-${String(td).padStart(2,'0')}`;
  const f = S._pontoFilter || 'mes';
  if (S._pontoDate) return { start: S._pontoDate, end: S._pontoDate, label: new Date(S._pontoDate+'T12:00').toLocaleDateString('pt-BR') };
  if (S._pontoMonth) {
    const [y,m] = S._pontoMonth.split('-').map(Number);
    const start = `${y}-${String(m).padStart(2,'0')}-01`;
    const lastDay = new Date(y, m, 0).getDate();
    const end = `${y}-${String(m).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`;
    return { start, end, label: new Date(y, m-1, 1).toLocaleDateString('pt-BR',{month:'long',year:'numeric'}) };
  }
  if (f === 'semana') {
    // Semana comeca na segunda (dayOfWeek 1). Domingo (0) = dia 7 da semana anterior.
    const diffToMon = (dayOfWeek === 0 ? -6 : 1 - dayOfWeek);
    const base = new Date(ty, tm - 1, td, 12, 0, 0, 0);
    const start = new Date(base); start.setDate(base.getDate() + diffToMon);
    const end = new Date(start); end.setDate(start.getDate() + 6);
    const fmt = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    return { start: fmt(start), end: fmt(end), label: 'Semana atual' };
  }
  if (f === 'mes') {
    const start = `${ty}-${String(tm).padStart(2,'0')}-01`;
    const lastDay = new Date(ty, tm, 0).getDate();
    const end = `${ty}-${String(tm).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`;
    const label = new Date(ty, tm-1, 1).toLocaleDateString('pt-BR',{month:'long',year:'numeric'});
    return { start, end, label };
  }
  if (f === 'ano') {
    return { start: `${ty}-01-01`, end: `${ty}-12-31`, label: `Ano ${ty}` };
  }
  return { start: today, end: today, label: 'Hoje' };
}

// ── RENDER ───────────────────────────────────────────────────


export function renderPonto() {
  const todayStr = manausDateStr();
  const now = manausTimeHM();

  // Trigger background load on first render. Guarda contra cargas
  // concorrentes: enquanto o retry-on-falha (cold start) nao resolve,
  // _pontoLoading fica true e impede disparar uma nova cadeia de loads.
  if (!S._pontoLoaded && !S._pontoLoading) {
    loadAndMergePonto().then(() => {
      import('../main.js').then(m => m.render()).catch(()=>{});
    }).catch(()=>{});
  } else {
    // Entrou de novo no Ponto: confere no servidor (edição da gerência).
    atualizarPontoSeVelho(15000);
  }

  // Carrega schedules (uma vez)
  if (_schedules === null) {
    loadSchedules().then(() => {
      import('../main.js').then(m => m.render()).catch(()=>{});
    }).catch(()=>{});
  }

  const records = (Array.isArray(S._pontoRecords) && S._pontoRecords.length)
    ? S._pontoRecords
    : getPontoRecordsSync();

  // IMPORTANTE: normalizar userId para STRING (local pode ser uuid,
  // backend retorna ObjectId stringificado — comparacao estrita falhava
  // quando S.user tinha .id local e o registro vinha com ._id do backend).
  const myUid = String(S.user._id || S.user.id || '');
  const today = records.find(r => String(r.userId) === myUid && r.date === todayStr);
  // Historico SO do mes atual (Manaus). Ao virar de mes, comeca zerado.
  // Antes mostrava 30 dias corridos — bagunçava no fim de mes (mesclava).
  const _mesAtualPonto = (() => {
    const p = manausDateParts();
    return `${p.y}-${String(p.m).padStart(2,'0')}`;
  })();
  const hist = records
    .filter(r => String(r.userId) === myUid)
    .filter(r => (r.date || '').slice(0,7) === _mesAtualPonto)
    .sort((a, b) => b.date.localeCompare(a.date));

  const calcHoras = r => calcHorasStr(r);

  // ── Card "Registrar Ponto" do usuario logado ─────────────
  const lastEvent = (() => {
    if (!today) return null;
    if (today.saida) return { tipo: 'Saída', hora: today.saida, color: 'var(--rose)' };
    if (today.voltaIntervalo) return { tipo: 'Volta do intervalo', hora: today.voltaIntervalo, color: 'var(--blue)' };
    if (today.saidaIntervalo) return { tipo: 'Saída para intervalo', hora: today.saidaIntervalo, color: 'var(--gold)' };
    if (today.voltaAlmoco) return { tipo: 'Volta do almoço', hora: today.voltaAlmoco, color: 'var(--blue)' };
    if (today.saidaAlmoco) return { tipo: 'Saída para almoço', hora: today.saidaAlmoco, color: 'var(--gold)' };
    if (today.chegada) return { tipo: 'Entrada', hora: today.chegada, color: 'var(--leaf)' };
    return null;
  })();

  // ── LÓGICA DOS 4 MOMENTOS DO PONTO ────────────────────────
  // Sequência: Entrada → Saída Almoço → Volta Almoço → Saída Final
  const hasCheg  = !!(today && today.chegada);
  const hasSaidA = !!(today && today.saidaAlmoco);
  const hasVoltA = !!(today && today.voltaAlmoco);
  const hasSaidInt = !!(today && today.saidaIntervalo);
  const hasVoltInt = !!(today && today.voltaIntervalo);
  const hasSaida = !!(today && today.saida);
  // Intervalo da tarde só existe de SEGUNDA a SEXTA (sáb/dom não têm).
  const _dow = manausDateParts().dayOfWeek;   // 0=Dom ... 6=Sáb
  const isWeekday = temIntervalo(S.user, _dow); // dia com intervalo pra esta pessoa

  // Botão VERDE (registra "entrada-like"):
  //   1. Sem chegada → registra chegada (Entrada)
  //   2. Com saidaAlmoco mas sem voltaAlmoco → registra voltaAlmoco (Volta do almoço)
  // Batida em envio: os dois botões ficam travados até o servidor responder.
  const enviando = S._pontoEnviando && String(S._pontoEnviando.userId) === myUid ? S._pontoEnviando : null;
  const canEntrada = !enviando && ((!hasCheg)
    || (hasSaidA && !hasVoltA)
    || (isWeekday && hasSaidInt && !hasVoltInt));

  // Botão LARANJA (registra "saida-like"):
  //   1. Com chegada mas sem saidaAlmoco → registra saidaAlmoco (Saída p/ almoço)
  //   2. Com voltaAlmoco mas sem saida → registra saida (Saída final)
  const canSaida = !enviando && ((hasCheg && !hasSaidA)
    || (hasVoltA && isWeekday && !hasSaidInt)
    || (hasVoltA && !hasSaida && (!isWeekday || hasVoltInt)));

  // Aviso fixo da última batida (enviando / guardada / confirmada).
  let aviso = S._pontoAviso && S._pontoAviso.ate > Date.now() ? S._pontoAviso : null;
  const pendentes = camposEmEnvio(myUid, todayStr);
  if (aviso && aviso.tipo === 'pend' && !pendentes.size) aviso = { tipo: 'ok', texto: '✅ Batida enviada e confirmada pelo servidor.' };
  if (!aviso && pendentes.size && !enviando) aviso = { tipo: 'pend', texto: '⏳ Há batida guardada neste aparelho — o sistema envia sozinho. Não precisa clicar de novo.' };
  if (enviando) aviso = { tipo: 'env', texto: `⏳ Registrando ${enviando.label} (${enviando.hora})… aguarde, não precisa clicar de novo.` };
  const avisoCor = !aviso ? null : aviso.tipo === 'ok' ? ['#ECFDF5', '#10B981', '#065F46'] : aviso.tipo === 'env' ? ['#EFF6FF', '#3B82F6', '#1E3A8A'] : ['#FFFBEB', '#F59E0B', '#92400E'];
  const avisoHtml = aviso ? `<div role="status" style="background:${avisoCor[0]};border:1.5px solid ${avisoCor[1]};color:${avisoCor[2]};border-radius:var(--r);padding:10px 12px;margin-bottom:10px;font-size:13px;font-weight:700;text-align:center;">${aviso.texto}</div>` : '';

  // Labels dinâmicos dos botões conforme o momento atual
  const entradaLabel = enviando ? '⏳ Registrando…' : !hasCheg ? '\u2600\uFE0F Registrar Entrada'
    : (hasSaidA && !hasVoltA) ? '\uD83D\uDD19 Volta do Almoço'
    : (isWeekday && hasSaidInt && !hasVoltInt) ? '\uD83D\uDD19 Volta do Intervalo'
    : '\u2600\uFE0F Entrada';
  const saidaLabel = enviando ? '⏳ Registrando…' : (hasCheg && !hasSaidA) ? '\uD83C\uDF7D\uFE0F Saída p/ Almoço'
    : (hasVoltA && isWeekday && !hasSaidInt) ? '\u2615\uFE0F Saída p/ Intervalo'
    : (hasVoltA && !hasSaida && (!isWeekday || hasVoltInt)) ? '\uD83C\uDF19 Registrar Saída'
    : '\uD83C\uDF19 Saída';

  const myCard = `
<div class="card" style="max-width:640px;margin:0 auto 16px;">
  <div style="text-align:center;padding:6px 0 18px;">
    <div style="font-family:'Playfair Display',serif;font-size:20px;margin-bottom:2px">${S.user.name}</div>
    <div style="font-size:12px;color:var(--muted)">${S.user.role} \u00B7 ${S.user.unit || '\u2014'}</div>
    <div style="font-size:46px;font-weight:800;color:var(--ink);margin:14px 0 4px;font-variant-numeric:tabular-nums;letter-spacing:1px;" id="ponto-clock">${now}</div>
    <div style="font-size:12px;color:var(--muted)">${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</div>
  </div>

  ${lastEvent ? `
    <div style="background:var(--cream);border-radius:var(--r);padding:10px 14px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;border:1px solid var(--border);">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:1px;">Último registro</div>
      <div style="font-weight:700;color:${lastEvent.color}">${lastEvent.tipo} \u00B7 ${lastEvent.hora}</div>
    </div>` : `
    <div style="background:var(--cream);border-radius:var(--r);padding:10px 14px;margin-bottom:14px;text-align:center;font-size:12px;color:var(--muted);border:1px solid var(--border);">
      Nenhum registro hoje ainda
    </div>`}

  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(72px,1fr));gap:8px;margin-bottom:18px;">
    ${[
      { k: 'chegada', l: 'Chegada', i: '\uD83D\uDFE2' },
      { k: 'saidaAlmoco', l: 'Saida Almoco', i: '\uD83D\uDFE1' },
      { k: 'voltaAlmoco', l: 'Volta Almoco', i: '\uD83D\uDD35' },
      ...(isWeekday ? [
        { k: 'saidaIntervalo', l: 'Saida Interv.', i: '\uD83D\uDFE0' },
        { k: 'voltaIntervalo', l: 'Volta Interv.', i: '\uD83D\uDFE3' },
      ] : []),
      { k: 'saida', l: 'Saida', i: '\uD83D\uDD34' },
    ].map(f => `
    <div style="text-align:center;padding:10px 6px;background:${today?.[f.k] ? 'var(--leaf-l)' : 'var(--cream)'};border-radius:var(--r);border:1px solid ${today?.[f.k] ? 'rgba(45,106,79,.2)' : 'var(--border)'};">
      <div style="font-size:18px">${f.i}</div>
      <div style="font-size:9px;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin:3px 0">${f.l}</div>
      <div style="font-size:14px;font-weight:700;color:${today?.[f.k] ? 'var(--leaf)' : 'var(--muted)'}">${today?.[f.k] || '--:--'}</div>
    </div>`).join('')}
  </div>

  ${avisoHtml}
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
    <button id="btn-ponto-entrada" ${!canEntrada ? 'disabled' : ''}
      style="padding:18px 14px;font-size:16px;font-weight:700;background:${canEntrada ? '#2D6A4F' : '#cbd5d1'};color:#fff;border:none;border-radius:var(--r);cursor:${canEntrada ? 'pointer' : 'not-allowed'};opacity:${canEntrada ? 1 : .55};transition:all .2s;">
      ${entradaLabel}
    </button>
    <button id="btn-ponto-saida" ${!canSaida ? 'disabled' : ''}
      style="padding:18px 14px;font-size:16px;font-weight:700;background:${canSaida ? '#E07B00' : '#cbd5d1'};color:#fff;border:none;border-radius:var(--r);cursor:${canSaida ? 'pointer' : 'not-allowed'};opacity:${canSaida ? 1 : .55};transition:all .2s;">
      ${saidaLabel}
    </button>
  </div>

  ${hasCheg && !hasSaida ? `
    <div style="margin-top:10px;text-align:center;font-size:11px;color:var(--muted)">
      ${!hasSaidA ? '\u2728 Pr\u00F3ximo: Sa\u00EDda para almo\u00E7o' : !hasVoltA ? '\u2728 Pr\u00F3ximo: Volta do almo\u00E7o' : (isWeekday && !hasSaidInt) ? '\u2728 Pr\u00F3ximo: Sa\u00EDda para intervalo' : (isWeekday && hasSaidInt && !hasVoltInt) ? '\u2728 Pr\u00F3ximo: Volta do intervalo' : '\u2728 Pr\u00F3ximo: Sa\u00EDda final'}
    </div>` : ''}

  ${today && today.saida ? `
    <div style="margin-top:14px;background:var(--leaf-l);border-radius:var(--r);padding:12px;text-align:center;border:1px solid rgba(45,106,79,.2);">
      <div style="font-weight:700;color:var(--leaf)">\u2705 Expediente encerrado \u2014 ${calcHoras(today)} trabalhadas hoje</div>
    </div>` : (today && today.chegada ? (()=>{
      const p = calcMinutosParciais(today);
      return p>0 ? `
      <div style="margin-top:14px;background:#FFF8E1;border-radius:var(--r);padding:12px;text-align:center;border:1px solid #FCD34D;">
        <div style="font-weight:700;color:#92400E">\u23F3 Em andamento \u2014 ${fmtHrs(p)} trabalhadas até agora</div>
      </div>`:'';
    })() : '')}
</div>`;

  // ── Histórico do funcionário (sempre visível) ────────────
  const myHistCard = `
<div class="card">
  <div class="card-title">\uD83D\uDCCB Meu Histórico de Ponto
    <span style="font-size:11px;font-weight:400;color:var(--muted)">Últimos 30 dias</span>
  </div>
  ${hist.length === 0 ? (S._pontoLoading ? `<div class="empty"><div class="empty-icon">\u23F3</div><p>Carregando\u2026</p></div>` : `<div class="empty"><div class="empty-icon">\uD83D\uDCC5</div><p>Nenhum registro ainda</p></div>`) : `
  <div class="tw"><table>
    <thead><tr><th>Data</th><th>Chegada</th><th>S. Almoço</th><th>V. Almoço</th><th>S. Interv.</th><th>V. Interv.</th><th>Saída</th><th>Total</th><th></th></tr></thead>
    <tbody>
    ${hist.map(r => `<tr>
      <td style="font-weight:600">${new Date(r.date + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' })}</td>
      <td style="color:var(--leaf)">${celHoraPonto(r, 'chegada')}</td>
      <td style="color:var(--gold)">${celHoraPonto(r, 'saidaAlmoco')}</td>
      <td style="color:var(--blue)">${celHoraPonto(r, 'voltaAlmoco')}</td>
      <td style="color:var(--gold)">${celHoraPonto(r, 'saidaIntervalo')}</td>
      <td style="color:var(--blue)">${celHoraPonto(r, 'voltaIntervalo')}</td>
      <td style="color:var(--rose)">${celHoraPonto(r, 'saida')}</td>
      <td style="font-weight:700">${calcHoras(r)}</td>
      <td>${podePedirCorrecao(r.date) ? `<button class="btn" data-pc="pedir" data-date="${r.date}" title="Pedir correção deste dia" style="padding:4px 8px;font-size:11px;background:var(--cream);border:1px solid var(--border);white-space:nowrap;">✏️ Corrigir</button>` : ''}</td>
    </tr>`).join('')}
    </tbody>
  </table></div>`}
</div>`;

  // Admin + Gerente: podem VER todos.
  // BUG (Marcia, out/2026): o cargo e salvo em MINUSCULO (enum do User.js:
  // 'admin'/'gerente') e o front seta S.user.role = colab.cargo. A checagem
  // antiga comparava com 'Administrador'/'Gerente' (maiusculo) e FALHAVA pra
  // admin E gerente — ambas caiam no ramo "so o proprio ponto". Agora e
  // tolerante a caixa e aceita role OU cargo.
  const _roleLow  = String(S.user.role  || '').toLowerCase();
  const _cargoLow = String(S.user.cargo || '').toLowerCase();
  const _ehAdmin   = ['admin','administrador'].includes(_roleLow) || ['admin','administrador'].includes(_cargoLow);
  const _ehGerente = ['gerente','manager'].includes(_roleLow)     || ['gerente','manager'].includes(_cargoLow);
  const canSeeAll = _ehAdmin || _ehGerente;
  if (!canSeeAll) {
    return myCard + htmlMinhasCorrecoes() + myHistCard;
  }
  // EDITAR/EXCLUIR registros de ponto: APENAS Administrador.
  // Gerente e demais cargos so podem visualizar e bater o proprio ponto.
  const canEditPonto = _ehAdmin;

  // ── ADMIN VIEW ───────────────────────────────────────────
  const filter = S._pontoFilter || 'mes';
  const range = getDateRange();
  // Marcia (30/mai/2026): colaboradoras apareciam duplicadas no ponto
  // porque havia 2 perfis (legado + backend) com mesmo nome. Aqui
  // de-duplicamos por nome normalizado, e construimos um mapa
  // userId→idCanonico pra agrupar TODOS os registros sob a 1a entrada.
  const _normNomePonto = s => String(s||'').toLowerCase().normalize('NFD')
    .replace(/[̀-ͯ]/g,'').replace(/\s+/g,' ').trim();
  const _rawColabs = getColabs();
  const _canonByNome = {};   // normName -> canonical id
  const _idToCanon = {};     // any id/email -> canonical id
  const colabs = [];
  for (const c of _rawColabs) {
    const nm = _normNomePonto(c.name || c.nome || '');
    if (!nm) continue;
    const cid = String(c._id || c.id || c.email || nm);
    if (!_canonByNome[nm]) {
      _canonByNome[nm] = cid;
      colabs.push(c);
    }
    _idToCanon[cid] = _canonByNome[nm];
    if (c._id)   _idToCanon[String(c._id)]   = _canonByNome[nm];
    if (c.id)    _idToCanon[String(c.id)]    = _canonByNome[nm];
    if (c.email) _idToCanon[String(c.email)] = _canonByNome[nm];
  }
  // Resolve canonical id pra um registro de ponto (usa userId, fallback nome)
  const _canonForRecord = r => {
    const idRaw = String(r.userId || '');
    if (_idToCanon[idRaw]) return _idToCanon[idRaw];
    const nm = _normNomePonto(r.userName);
    return _canonByNome[nm] || idRaw || nm;
  };
  const colabFilter = S._pontoColab || '';

  // Filtra registros por período + colaborador
  // IMPORTANTE: comparacao do colab via String() — userId pode vir como
  // ObjectId, uuid local ou string. Compara tambem com email/name como
  // fallback (compativel com colaboradores locais sem backendId).
  const colabFilterStr = String(colabFilter || '');
  const colabFilterCanon = _idToCanon[colabFilterStr] || colabFilterStr;
  const filtered = records.filter(r => {
    if (!r.date) return false;
    if (r.date < range.start || r.date > range.end) return false;
    if (colabFilterStr) {
      if (_canonForRecord(r) !== colabFilterCanon) return false;
    }
    return true;
  });

  const isDailyView = (range.start === range.end);

  // ── Card: Horários dos Colaboradores (admin) ─────────────
  const canEditSchedules = _ehAdmin;
  const schedulesCard = canEditSchedules ? `
<div class="card" style="margin-bottom:14px;">
  <div class="card-title">\u2699\uFE0F Horários dos Colaboradores
    <button id="btn-add-schedule" class="btn btn-primary btn-sm" style="margin-left:auto;padding:6px 12px;background:var(--leaf);color:#fff;border:none;border-radius:var(--r);font-size:12px;font-weight:600;cursor:pointer;">\u2795 Novo horário</button>
  </div>
  <div class="tw"><table>
    <thead>
      <tr><th>Colaborador</th><th>Entrada</th><th>S. Almoço</th><th>V. Almoço</th><th>Saída</th><th>Dias</th><th>Ações</th></tr>
    </thead>
    <tbody>
      ${colabs.map(c => {
        const cid = c._id || c.id || c.email;
        const sched = getScheduleForUser(cid);
        return `<tr>
          <td style="font-weight:600">${c.name || c.nome || c.email}</td>
          <td>${sched?.entrada || '\u2014'}</td>
          <td>${sched?.saidaAlmoco || '\u2014'}</td>
          <td>${sched?.voltaAlmoco || '\u2014'}</td>
          <td>${sched?.saida || '\u2014'}</td>
          <td>${(sched?.diasSemana || []).map(d => ['D','S','T','Q','Q','S','S'][d]).join(' ') || '\u2014'}</td>
          <td style="white-space:nowrap;">
            <button class="btn btn-ghost btn-xs" data-edit-sched="${cid}" style="padding:4px 8px;background:var(--cream);border:1px solid var(--border);border-radius:6px;cursor:pointer;">\u270F\uFE0F</button>
            ${sched ? `<button class="btn btn-ghost btn-xs" data-del-sched="${cid}" style="padding:4px 8px;background:#FFEBEE;border:1px solid #FCC;color:#C62828;border-radius:6px;cursor:pointer;margin-left:3px;">\uD83D\uDDD1\uFE0F</button>` : ''}
          </td>
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>
</div>` : '';

  // ── Filter Bar ───────────────────────────────────────────
  const filterBar = `
<div class="card" style="margin-bottom:14px;">
  <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
    <div style="display:flex;gap:6px;flex-wrap:wrap;">
      ${[
        { k: 'hoje', l: 'Hoje' },
        { k: 'semana', l: 'Semana' },
        { k: 'mes', l: 'Mês' },
        { k: 'ano', l: 'Ano' },
      ].map(p => `
        <button class="btn-period" data-period="${p.k}"
          style="padding:7px 14px;border-radius:var(--r);border:1px solid var(--border);font-size:12px;font-weight:600;cursor:pointer;
            background:${(filter===p.k && !S._pontoDate && !S._pontoMonth) ? 'var(--rose)' : 'var(--cream)'};
            color:${(filter===p.k && !S._pontoDate && !S._pontoMonth) ? '#fff' : 'var(--ink)'};">${p.l}</button>
      `).join('')}
    </div>

    <div style="display:flex;gap:6px;align-items:center;margin-left:auto;flex-wrap:wrap;">
      <label style="font-size:11px;color:var(--muted);">Data:</label>
      <input type="date" class="fi" id="ponto-date" value="${S._pontoDate || ''}" style="width:160px;font-size:12px;padding:6px 8px;"/>

      <label style="font-size:11px;color:var(--muted);margin-left:6px;">Mês:</label>
      <input type="month" class="fi" id="ponto-month" value="${S._pontoMonth || ''}" style="width:140px;font-size:12px;padding:6px 8px;"/>

      <label style="font-size:11px;color:var(--muted);margin-left:6px;">Colaborador:</label>
      <select class="fi" id="ponto-colab" style="min-width:200px;font-size:12px;padding:6px 8px;">
        <option value="">Todos os colaboradores</option>
        ${colabs.map(c => `<option value="${c._id || c.email}" ${colabFilter===(c._id || c.email)?'selected':''}>${c.name || c.nome || c.email}</option>`).join('')}
      </select>

      ${canEditPonto ? `<button id="btn-ponto-manual" class="btn"
        style="padding:7px 12px;background:var(--leaf);color:#fff;font-weight:600;font-size:12px;border-radius:var(--r);">
        \u2795 Registro Manual
      </button>` : ''}
    </div>
  </div>
  <div style="margin-top:8px;font-size:11px;color:var(--muted)">
    Período selecionado: <strong style="color:var(--ink)">${range.label}</strong>
    \u00B7 Total de registros: <strong style="color:var(--ink)">${filtered.length}</strong>
  </div>
</div>`;

  // ── Daily view (cards per collaborator) ──────────────────
  let mainPanel = '';
  if (isDailyView) {
    if (filtered.length === 0) {
      mainPanel = S._pontoLoading
        ? `<div class="card"><div class="empty"><div class="empty-icon">⏳</div><p>Carregando registros do servidor…</p></div></div>`
        : `<div class="card"><div class="empty"><p>Nenhum registro para este dia</p></div></div>`;
    } else {
      // Group by user + mescla registros duplicados do mesmo dia
      const byUser = {};
      filtered.forEach(r => {
        const k = _canonForRecord(r) + '|' + r.date;
        if (!byUser[k]) byUser[k] = [];
        byUser[k].push(r);
      });

      // 🔴 Fora do padrão (Marcia 02/dez): mesma conferência do RH.
      const _probs = problemasPorRegistro([...(S._pontoRecords || []).filter(x => x.date !== (filtered[0]||{}).date), ...Object.values(byUser).map(g => mergeRecords(g))]);
      const cards = Object.values(byUser).map(group => {
        const r = mergeRecords(group);
        const _p = _probs.get(String(r.userId || '') + '|' + r.date);
        const es = getEntradaSaida(r);
        const parcial = calcMinutosParciais(r);
        const totalDisplay = es.total > 0
          ? fmtHrs(es.total)
          : (parcial > 0 ? `${fmtHrs(parcial)} <span style="color:var(--gold);font-weight:600;">(em andamento)</span>` : '—');
        const dataFmt = new Date(r.date+'T12:00').toLocaleDateString('pt-BR');
        return `
<div class="card" style="margin-bottom:10px;border-left:4px solid ${_p ? '#DC2626' : 'var(--rose)'};${_p ? 'background:#FEF2F2;' : ''}">
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
    <div>
      <div style="font-size:15px;font-weight:700;color:var(--ink);">
        \uD83D\uDC64 ${r.userName || '—'}
        <span style="font-weight:400;color:var(--muted);font-size:12px;margin-left:6px;">— ${dataFmt}</span>
      </div>
      <div style="margin-top:6px;display:flex;gap:18px;flex-wrap:wrap;font-size:13px;">
        <span style="color:var(--leaf)">\u2705 Entrada: <strong>${celHoraPonto(r, 'chegada')}</strong></span>
        <span style="color:var(--rose)">\uD83D\uDEAA Saída: <strong>${celHoraPonto(r, 'saida')}</strong></span>
        <span style="color:var(--gold)">\uD83C\uDF7D\uFE0F S. Almoço: <strong>${celHoraPonto(r, 'saidaAlmoco')}</strong></span>
        <span style="color:var(--blue)">\uD83D\uDD19 V. Almoço: <strong>${celHoraPonto(r, 'voltaAlmoco')}</strong></span>
        <span style="color:var(--gold)">\u2615\uFE0F S. Interv.: <strong>${celHoraPonto(r, 'saidaIntervalo')}</strong></span>
        <span style="color:var(--blue)">\uD83D\uDD19 V. Interv.: <strong>${celHoraPonto(r, 'voltaIntervalo')}</strong></span>
      </div>
      <div style="margin-top:6px;font-size:13px;">
        \u23F1\uFE0F Total: <strong style="color:var(--ink)">${totalDisplay}</strong>
      </div>
      ${_p ? `<div style="margin-top:6px;display:inline-block;background:#FEE2E2;border:1.5px solid #FCA5A5;color:#B91C1C;border-radius:999px;padding:3px 10px;font-size:11.5px;font-weight:800;">🔴 Fora do padrão: ${_p.msgs.join(' · ').replace(/[<>&]/g,'')}</div>` : ''}
    </div>
    ${canEditPonto ? `<div style="display:flex;gap:6px;">
      <button class="btn-ponto-edit" data-rid="${r.id || r._id || ''}"
        style="padding:6px 10px;background:var(--cream);border:1px solid var(--border);border-radius:var(--r);font-size:11px;cursor:pointer;">\u270F\uFE0F Editar</button>
      <button class="btn-ponto-del" data-rid="${r.id || r._id || ''}"
        style="padding:6px 10px;background:#FFEBEE;border:1px solid #FCC;color:#C62828;border-radius:var(--r);font-size:11px;cursor:pointer;">\uD83D\uDDD1\uFE0F Excluir</button>
    </div>` : ''}
  </div>
</div>`;
      }).join('');

      const _nProb = Object.values(byUser).filter(g => { const r = mergeRecords(g); return _probs.has(String(r.userId || '') + '|' + r.date); }).length;
      mainPanel = `${_nProb ? `<div class="card" style="margin-bottom:10px;background:#FEF2F2;border:2px solid #FCA5A5;color:#B91C1C;font-weight:800;font-size:13px;">🔴 ${_nProb} ponto(s) fora do padrão neste dia — destacados em vermelho abaixo.</div>` : ''}<div>${cards}</div>`;
    }
  } else {
    // ── Weekly/Monthly: summary table ─────────────────────
    // Mescla duplicados do mesmo colab no mesmo dia antes de agregar
    const byUserDay = {};
    filtered.forEach(r => {
      const k = _canonForRecord(r) + '|' + r.date;
      if (!byUserDay[k]) byUserDay[k] = [];
      byUserDay[k].push(r);
    });
    const mergedRecords = Object.values(byUserDay).map(g => mergeRecords(g));
    // 🔴 Fora do padrão (Marcia 02/dez) — usa o histórico todo pro horário habitual.
    const _probs = problemasPorRegistro([...(S._pontoRecords || []).filter(x => !byUserDay[_canonForRecord(x) + '|' + x.date]), ...mergedRecords]);
    const _pDe = (r) => _probs.get(String(r.userId || '') + '|' + r.date);
    const _nProb = mergedRecords.filter(_pDe).length;
    const _cel = (r, k) => { const p = _pDe(r); const v = celHoraPonto(r, k); return p && p.campos.has(k === 'chegada' ? 'entrada' : k) ? `<span style="display:inline-block;border:2px solid #DC2626;border-radius:999px;padding:0 6px;color:#B91C1C;font-weight:800;background:#fff;">${v}</span>` : v; };

    // ── IP por colaborador (destaca IP incomum com 🚨) ───────────
    // Marcia (set/2026): mostra o IP usado no ponto; se for diferente dos que
    // a pessoa usa normalmente (usado só 1x no período), marca com sirene.
    const _ipFreq = {}; // { userId: { ip: contagem } }
    const _ipsDoReg = (r) => {
      const s = new Set();
      if (r && r.ips && typeof r.ips === 'object') Object.values(r.ips).forEach(v => v && s.add(String(v)));
      if (r && r.lastIp) s.add(String(r.lastIp));
      return [...s];
    };
    mergedRecords.forEach(r => {
      const u = String(r.userId || '');
      _ipsDoReg(r).forEach(ip => { (_ipFreq[u] = _ipFreq[u] || {})[ip] = (_ipFreq[u][ip] || 0) + 1; });
    });
    const _ipIncomum = (userId, ip) => ((_ipFreq[String(userId || '')] || {})[ip] || 0) < 2;
    const _cellIps = (r) => {
      const ips = _ipsDoReg(r);
      if (!ips.length) return '<span style="color:var(--muted)">—</span>';
      return ips.map(ip => {
        const alerta = _ipIncomum(r.userId, ip);
        return `<span title="${alerta ? 'IP diferente do habitual' : 'IP habitual'}" style="font-family:monospace;font-size:10px;${alerta ? 'color:#B91C1C;font-weight:800;' : 'color:#475569;'}">${alerta ? '🚨 ' : ''}${String(ip).replace(/[<>&]/g,'')}</span>`;
      }).join('<br>');
    };

    const agg = {};
    mergedRecords.forEach(r => {
      const k = _canonForRecord(r);
      if (!agg[k]) agg[k] = { name: r.userName || '—', role: r.userRole || '—', dias: new Set(), totalMin: 0 };
      const m = calcMinutosTrabalhados(r);
      if (m > 0) {
        agg[k].dias.add(r.date);
        agg[k].totalMin += m;
      } else if (r.chegada || r.saida) {
        agg[k].dias.add(r.date);
      }
    });

    const summary = Object.values(agg).sort((a,b) => (b.totalMin) - (a.totalMin));

    if (summary.length === 0) {
      mainPanel = S._pontoLoading
        ? `<div class="card"><div class="empty"><div class="empty-icon">⏳</div><p>Carregando registros do servidor…</p></div></div>`
        : `<div class="card"><div class="empty"><p>Nenhum registro para o período selecionado</p></div></div>`;
    } else {
      mainPanel = `
<div class="card">
  <div class="card-title">\uD83D\uDCCA Resumo do Período \u2014 ${range.label}</div>
  <div class="tw"><table>
    <thead>
      <tr><th>Colaborador</th><th>Cargo</th><th>Dias Trabalhados</th><th>Horas Total</th><th>Média/Dia</th></tr>
    </thead>
    <tbody>
      ${summary.map(u => {
        const dias = u.dias.size || 0;
        const media = dias > 0 ? Math.round(u.totalMin / dias) : 0;
        return `<tr>
          <td style="font-weight:700">${u.name}</td>
          <td><span class="tag ${rolec(u.role)}">${u.role}</span></td>
          <td>${dias}</td>
          <td style="font-weight:700">${fmtHrs(u.totalMin)}</td>
          <td>${dias>0 ? fmtHrs(media) : '—'}</td>
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>
</div>

${_nProb ? `<div class="card" style="background:#FEF2F2;border:2px solid #FCA5A5;color:#B91C1C;font-weight:800;font-size:13px;">🔴 ${_nProb} registro(s) fora do padrão no período — destacados em vermelho na lista abaixo (atraso, batida faltando, almoço/intervalo diferente…).</div>` : ''}
<div class="card">
  <div class="card-title">\uD83D\uDCC4 Registros Detalhados \u2014 ${range.label}
    <span style="font-size:11px;font-weight:400;color:var(--muted)">${mergedRecords.length} registros</span>
  </div>
  <div class="tw"><table>
    <thead><tr><th>Data</th><th>Funcionário</th><th>Cargo</th><th>Chegada</th><th>S. Almoço</th><th>V. Almoço</th><th>S. Interv.</th><th>V. Interv.</th><th>Saída</th><th>Total</th><th>IP</th>${canEditPonto ? '<th>Ações</th>' : ''}</tr></thead>
    <tbody>
    ${mergedRecords.sort((a,b) => b.date.localeCompare(a.date)).slice(0, 200).map(r => { const _p = _pDe(r); return `<tr style="${_p ? 'background:#FEF2F2;' : ''}">
      <td>${_p ? '🔴 ' : ''}${new Date(r.date + 'T12:00').toLocaleDateString('pt-BR')}${_p ? `<div style="font-size:10px;color:#B91C1C;font-weight:700;max-width:220px;">${_p.msgs.join(' · ').replace(/[<>&]/g,'')}</div>` : ''}</td>
      <td style="font-weight:600">${r.userName || '—'}</td>
      <td><span class="tag ${rolec(r.userRole)}">${r.userRole || '—'}</span></td>
      <td>${_cel(r,'chegada')}</td>
      <td>${_cel(r,'saidaAlmoco')}</td>
      <td>${_cel(r,'voltaAlmoco')}</td>
      <td>${_cel(r,'saidaIntervalo')}</td>
      <td>${_cel(r,'voltaIntervalo')}</td>
      <td>${_cel(r,'saida')}</td>
      <td style="font-weight:700">${calcHoras(r)}</td>
      <td>${_cellIps(r)}</td>
      ${canEditPonto ? `<td style="white-space:nowrap;">
        <button class="btn-ponto-edit" data-rid="${r.id || r._id || ''}"
          style="padding:4px 8px;background:var(--cream);border:1px solid var(--border);border-radius:6px;font-size:10px;cursor:pointer;margin-right:3px;">\u270F\uFE0F</button>
        <button class="btn-ponto-del" data-rid="${r.id || r._id || ''}"
          style="padding:4px 8px;background:#FFEBEE;border:1px solid #FCC;color:#C62828;border-radius:6px;font-size:10px;cursor:pointer;">\uD83D\uDDD1\uFE0F</button>
      </td>` : ''}
    </tr>`; }).join('')}
    </tbody>
  </table></div>
</div>`;
    }
  }

  return myCard + htmlPainelCorrecoes(records) + schedulesCard + filterBar + mainPanel + (_ehAdmin ? '' : htmlMinhasCorrecoes()) + myHistCard;
}

// ── MODAL: Editar horário do colaborador ─────────────────────
export function showScheduleModal(userId){
  const colabs = getColabs();
  const colab = colabs.find(c => (c._id || c.id || c.email) === userId);
  if(!colab){ toast('Colaborador não encontrado'); return; }
  const sched = getScheduleForUser(userId);
  S._schedEditUserId = userId;

  S._modal = `<div class="mo" id="mo">
  <div class="mo-box" style="max-width:500px;" onclick="event.stopPropagation()">
    <div class="mo-h">
      <div class="mo-title" style="font-weight:700;font-size:16px;">\u2699\uFE0F Horário de ${colab.name || colab.nome || colab.email}</div>
      <button data-action="close-modal" style="background:none;border:none;font-size:22px;cursor:pointer;line-height:1;">×</button>
    </div>
    <div style="padding:16px;">
      <div class="fr2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div class="fg"><label class="fl" style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">Entrada *</label><input type="time" class="fi" id="sch-entrada" value="${sched?.entrada||'08:00'}" style="width:100%;margin-top:4px;"/></div>
        <div class="fg"><label class="fl" style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">Saída Almoço</label><input type="time" class="fi" id="sch-saidaAlmoco" value="${sched?.saidaAlmoco||'12:00'}" style="width:100%;margin-top:4px;"/></div>
        <div class="fg"><label class="fl" style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">Volta Almoço</label><input type="time" class="fi" id="sch-voltaAlmoco" value="${sched?.voltaAlmoco||'13:00'}" style="width:100%;margin-top:4px;"/></div>
        <div class="fg"><label class="fl" style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">Saída *</label><input type="time" class="fi" id="sch-saida" value="${sched?.saida||'18:00'}" style="width:100%;margin-top:4px;"/></div>
      </div>
      <div class="fg" style="margin-top:14px;">
        <label class="fl" style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">Dias da semana</label>
        <div style="display:flex;gap:6px;margin-top:6px;">
          ${['D','S','T','Q','Q','S','S'].map((l,i) => `
            <label style="flex:1;text-align:center;padding:6px;border:1px solid var(--border);border-radius:6px;cursor:pointer;">
              <input type="checkbox" class="sch-dia" value="${i}" ${(sched?.diasSemana||[1,2,3,4,5]).includes(i)?'checked':''} style="display:block;margin:0 auto;"/>
              ${l}
            </label>
          `).join('')}
        </div>
      </div>
      <div class="mo-foot" style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px;">
        <button class="btn btn-ghost" data-action="close-modal" style="padding:10px 18px;background:var(--cream);border:1px solid var(--border);border-radius:var(--r);cursor:pointer;">Cancelar</button>
        <button class="btn btn-primary" id="btn-save-sched" style="padding:10px 18px;background:var(--leaf);color:#fff;font-weight:700;border:none;border-radius:var(--r);cursor:pointer;">\uD83D\uDCBE Salvar</button>
      </div>
    </div>
  </div>
</div>`;

  import('../main.js').then(m => m.render()).catch(()=>{});
}

// ── MODAL: Registro Manual / Edição ──────────────────────────
export async function showPontoManualModal(record = null) {
  const colabs = getColabs();
  const isEdit = !!record;
  const r = record || {
    userId: '',
    date: manausDateStr(),
    chegada: '',
    saidaAlmoco: '',
    voltaAlmoco: '',
    saida: ''
  };
  S._pontoEditId = r.id || r._id || null;
  // Guarda o registro original para o save ter acesso mesmo sem ID
  window._pontoEditOriginal = isEdit ? r : null;

  S._modal = `<div class="mo" id="mo">
  <div class="mo-box" style="max-width:520px;" onclick="event.stopPropagation()">
    <div class="mo-h">
      <div style="font-weight:700;font-size:16px;">${isEdit ? '\u270F\uFE0F Editar Registro de Ponto' : '\u2795 Registro Manual de Ponto'}</div>
      <button data-action="close-modal" style="background:none;border:none;font-size:22px;cursor:pointer;line-height:1;">×</button>
    </div>
    <div style="padding:16px;">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
        <div>
          <label style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">Colaborador</label>
          <select class="fi" id="pm-colab" ${isEdit ? 'disabled' : ''} style="width:100%;margin-top:4px;">
            <option value="">Selecione...</option>
            ${colabs.map(c => {
              const id = c.backendId || c._id || c.email; // código do cadastro (não o e-mail) — Marcia 28/out
              return `<option value="${id}" data-name="${c.name || c.nome || ''}" data-role="${c.role || c.cargo || ''}" ${id===r.userId?'selected':''}>${c.name || c.nome || c.email}</option>`;
            }).join('')}
          </select>
        </div>
        <div>
          <label style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">Data</label>
          <input type="date" class="fi" id="pm-date" value="${r.date || ''}" style="width:100%;margin-top:4px;"/>
        </div>
      </div>

      <div style="background:var(--cream);padding:12px;border-radius:var(--r);margin:10px 0;">
        <div style="font-size:12px;font-weight:700;color:var(--ink);margin-bottom:8px;">Horários (formato HH:MM)</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <label style="font-size:11px;color:var(--leaf);font-weight:600;">\u2600\uFE0F Chegada / Entrada</label>
            <input type="time" class="fi" id="pm-chegada" value="${r.chegada || ''}" style="width:100%;margin-top:4px;"/>
          </div>
          <div>
            <label style="font-size:11px;color:var(--gold);font-weight:600;">\uD83C\uDF7D\uFE0F Saída Almoço</label>
            <input type="time" class="fi" id="pm-saidaAlmoco" value="${r.saidaAlmoco || ''}" style="width:100%;margin-top:4px;"/>
          </div>
          <div>
            <label style="font-size:11px;color:var(--blue);font-weight:600;">\uD83D\uDD19 Volta Almoço</label>
            <input type="time" class="fi" id="pm-voltaAlmoco" value="${r.voltaAlmoco || ''}" style="width:100%;margin-top:4px;"/>
          </div>
          <div>
            <label style="font-size:11px;color:var(--gold);font-weight:600;">\u2615\uFE0F Saída Intervalo</label>
            <input type="time" class="fi" id="pm-saidaIntervalo" value="${r.saidaIntervalo || ''}" style="width:100%;margin-top:4px;"/>
          </div>
          <div>
            <label style="font-size:11px;color:var(--blue);font-weight:600;">\uD83D\uDD19 Volta Intervalo</label>
            <input type="time" class="fi" id="pm-voltaIntervalo" value="${r.voltaIntervalo || ''}" style="width:100%;margin-top:4px;"/>
          </div>
          <div>
            <label style="font-size:11px;color:var(--rose);font-weight:600;">\uD83C\uDF19 Saída</label>
            <input type="time" class="fi" id="pm-saida" value="${r.saida || ''}" style="width:100%;margin-top:4px;"/>
          </div>
        </div>
      </div>

      <div style="font-size:11px;color:var(--muted);margin:6px 0 10px;">
        Preencha apenas os horários necessários. Campos vazios não serão alterados.
      </div>
      <div style="margin-bottom:14px;">
        <label style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">Motivo da alteração (opcional)</label>
        <textarea class="fi" id="pm-motivo" rows="2" maxlength="500" style="width:100%;margin-top:4px;" placeholder="Ex.: esqueceu de bater a volta do almoço; conferido na câmera"></textarea>
        <div style="font-size:11px;color:var(--muted);margin-top:2px;">O horário anterior fica guardado no histórico.</div>
      </div>

      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button data-action="close-modal" class="btn"
          style="padding:10px 18px;background:var(--cream);border:1px solid var(--border);">Cancelar</button>
        <button id="pm-save" class="btn"
          style="padding:10px 18px;background:var(--leaf);color:#fff;font-weight:700;">
          ${isEdit ? '\uD83D\uDCBE Salvar Alterações' : '\u2795 Adicionar Registro'}
        </button>
      </div>
    </div>
  </div>
</div>`;

  // Render síncrono + bind dos botões do modal
  const m = await import('../main.js');
  m.render();

  // Bind AGORA que o modal está no DOM — não depende do bindPontoEvents
  // (que roda antes do modal ser injetado no modal-root)
  const closeModal = () => {
    S._modal = '';
    S._pontoEditId = null;
    window._pontoEditOriginal = null;
    m.render();
  };
  document.querySelectorAll('#mo [data-action="close-modal"]').forEach(b => {
    b.addEventListener('click', closeModal);
  });
  // Fechar clicando no fundo
  document.getElementById('mo')?.addEventListener('click', e => {
    if(e.target.id === 'mo') closeModal();
  });

  // Bind do salvar
  document.getElementById('pm-save')?.addEventListener('click', async () => {
    const sel = document.getElementById('pm-colab');
    let userId = sel?.value || r.userId || '';
    let userName = '';
    let userRole = '';
    if(sel){
      const opt = sel.options[sel.selectedIndex];
      userName = opt?.dataset?.name || opt?.textContent?.trim() || r.userName || '';
      userRole = opt?.dataset?.role || r.userRole || '';
    } else {
      userName = r.userName || '';
      userRole = r.userRole || '';
    }
    if (!userId) { toast('❌ Selecione um colaborador', true); return; }
    const date = document.getElementById('pm-date')?.value || '';
    if (!date) { toast('❌ Informe a data', true); return; }
    const motivoEdicao = (document.getElementById('pm-motivo')?.value || '').trim();
    // Motivo opcional para admin/gerente (Marcia 15/dez).
    const chegada = document.getElementById('pm-chegada')?.value || null;
    const saidaAlmoco = document.getElementById('pm-saidaAlmoco')?.value || null;
    const voltaAlmoco = document.getElementById('pm-voltaAlmoco')?.value || null;
    const saidaIntervalo = document.getElementById('pm-saidaIntervalo')?.value || null;
    const voltaIntervalo = document.getElementById('pm-voltaIntervalo')?.value || null;
    const saida = document.getElementById('pm-saida')?.value || null;

    const records = getPontoRecordsSync();
    const editId = S._pontoEditId;
    const orig = window._pontoEditOriginal;
    let rec;

    if (editId || orig) {
      // Busca pelo ID OU pelo par userId+date original (caso ID seja vazio)
      rec = records.find(x =>
        (editId && (x.id === editId || x._id === editId)) ||
        (orig && x.userId === orig.userId && x.date === orig.date)
      );
      if (rec) {
        rec.chegada = chegada;
        rec.saidaAlmoco = saidaAlmoco;
        rec.voltaAlmoco = voltaAlmoco;
        rec.saidaIntervalo = saidaIntervalo;
        rec.voltaIntervalo = voltaIntervalo;
        rec.saida = saida;
        rec.date = date;
      } else if(orig){
        // Não achou nos records locais — usa o orig e adiciona
        rec = { ...orig, chegada, saidaAlmoco, voltaAlmoco, saidaIntervalo, voltaIntervalo, saida, date };
        records.push(rec);
      }
    } else {
      const existing = records.find(x => x.userId === userId && x.date === date);
      if (existing) {
        existing.chegada = chegada;
        existing.saidaAlmoco = saidaAlmoco;
        existing.voltaAlmoco = voltaAlmoco;
        existing.saidaIntervalo = saidaIntervalo;
        existing.voltaIntervalo = voltaIntervalo;
        existing.saida = saida;
        rec = existing;
      } else {
        rec = {
          id: Date.now() + '_' + userId,
          userId, userName, userRole,
          date, chegada, saidaAlmoco, voltaAlmoco, saidaIntervalo, voltaIntervalo, saida,
          manual: true
        };
        records.push(rec);
      }
    }

    savePontoRecordsSync(records);
    S._pontoRecords = records;
    if (rec){
      try{
        const server = await savePontoRecord({ ...rec, motivoEdicao });
        if(server && server._id && !rec._id){
          rec._id = server._id;
          savePontoRecordsSync(records);
          S._pontoRecords = records;
        }
      }catch(e){ console.warn('[ponto] save backend falhou:', e); }
    }
    closeModal();
    toast(editId || orig ? '💾 Registro atualizado' : '✅ Registro adicionado');
  });
}

// ── BIND EVENTS ──────────────────────────────────────────────

// Timer global do relogio em tela
let _pontoClockTimer = null;

export function bindPontoEvents() {
  const render = () => import('../main.js').then(m => m.render()).catch(() => {});

  // ── Relogio em tempo real (fuso Manaus) ───────────────────
  // Atualiza a cada 1s enquanto a pagina do ponto estiver aberta
  if (_pontoClockTimer) { clearInterval(_pontoClockTimer); _pontoClockTimer = null; }
  let _tick = 0;
  const updateClock = () => {
    const el = document.getElementById('ponto-clock');
    if (!el) { clearInterval(_pontoClockTimer); _pontoClockTimer = null; return; }
    el.textContent = manausTimeHMS();
    // A cada 1 min com a tela aberta: confere no servidor (edição da gerência).
    if (++_tick % 60 === 0) atualizarPontoSeVelho(55000);
    // Batida guardada que já foi enviada: troca o aviso pra "confirmada".
    if (_tick % 5 === 0 && S._pontoAviso?.tipo === 'pend' && !S._pontoEnviando) {
      const _u = String(S.user?._id || S.user?.id || '');
      if (!camposEmEnvio(_u, manausDateStr()).size) render();
    }
  };
  updateClock();
  _pontoClockTimer = setInterval(updateClock, 1000);

  // ── Helper unificado: bate um momento de ponto ────────────
  // FONTE CANONICA DO HORARIO = SERVIDOR (fuso Manaus).
  // Evita bug de relogio errado no device do funcionario (ex: celular
  // com timezone mal configurado que salva 05:59 quando sao 06:59).
  // Fluxo:
  //  1. Envia punchField=<campo> para o backend; hora local apenas como fallback
  //  2. Backend sobrescreve o campo com sua propria hora Manaus
  //  3. Frontend atualiza UI com a hora CONFIRMADA pelo servidor
  //  4. Fallback: se backend offline, usa hora local (melhor que nada)
  const baterPonto = async (campo, toastLabel) => {
    const todayStr = manausDateStr();
    const localNow = manausTimeHM(); // fallback caso backend offline
    const uid = S.user?._id || S.user?.id || '';
    if (!uid) { toast('Sem usuario logado', true); return; }

    let records = Array.isArray(S._pontoRecords) ? [...S._pontoRecords] : getPontoRecordsSync();
    const idx = records.findIndex(r =>
      String(r.userId) === String(uid) && r.date === todayStr
    );
    let rec;
    if (idx >= 0) {
      rec = { ...records[idx] };
    } else {
      rec = {
        id: Date.now() + '_' + uid,
        userId: uid,
        userName: S.user.name || S.user.nome || '',
        userRole: S.user.role || '',
        date: todayStr,
        chegada: null, saidaAlmoco: null, voltaAlmoco: null,
        saidaIntervalo: null, voltaIntervalo: null, saida: null,
      };
    }

    if (rec[campo]) {
      toast(`${toastLabel} já registrado: ${rec[campo]}`);
      return;
    }

    // UI otimista: mostra hora local ja
    rec[campo] = localNow;
    if (idx >= 0) records[idx] = rec;
    else records.push(rec);
    S._pontoRecords = records;
    savePontoRecordsSync(records);
    // Enquanto envia: botões travados + aviso fixo "não precisa clicar de novo".
    S._pontoEnviando = { userId: uid, date: todayStr, campo, label: toastLabel, hora: localNow };
    S._pontoAviso = null;
    render();

    // Envia ao backend com punchField — SERVIDOR decide a hora real.
    // IMPORTANTE: remove _id, id e __v do payload — o backend upsert usa
    // {userId, date} como chave. Se mandamos _id, o mongoose tenta
    // sobrescrever o ObjectId e pode silenciosamente falhar.
    try {
      const { _id, id, __v, createdAt, updatedAt, ...clean } = rec;
      const payload = { ...clean, punchField: campo };
      console.log('[ponto] enviando:', campo, '→', payload);
      const server = await savePontoRecord(payload);
      console.log('[ponto] backend respondeu:', server);
      // Backend protegeu algum campo (ja batido)? Avisa a colab com clareza.
      if (server && Array.isArray(server._protegidos) && server._protegidos.length) {
        toast(`⚠️ ${campo} JÁ estava registrado no servidor — operação ignorada. UI atualizada.`, true);
      }
      if (server && server[campo]) {
        // Aplica hora corrigida pelo servidor (mantém o código da colaboradora
        // pra tela continuar achando o registro de hoje).
        const cur = Array.isArray(S._pontoRecords) ? [...S._pontoRecords] : getPontoRecordsSync();
        const i = cur.findIndex(r => String(r.userId) === String(uid) && r.date === todayStr);
        if (i >= 0) {
          cur[i] = { ...cur[i], ...server, _id: server._id, userId: cur[i].userId };
          S._pontoRecords = cur;
          savePontoRecordsSync(cur);
        }
        S._pontoAviso = { tipo: 'ok', texto: `✅ ${toastLabel} registrada às ${server[campo]} — confirmada pelo servidor.`, ate: Date.now() + 15000 };
      } else {
        S._pontoAviso = { tipo: 'pend', texto: `⏳ ${toastLabel} (${localNow}) guardada — o sistema confirma sozinho. Não precisa clicar de novo.`, ate: Date.now() + 120000 };
      }
    } catch (e) {
      console.warn('[ponto] backend offline, mantido hora local:', e.message);
      S._pontoAviso = { tipo: 'pend', texto: `⚠️ Servidor sem resposta agora. ${toastLabel} (${localNow}) ficou guardada e será enviada sozinha — não precisa clicar de novo.`, ate: Date.now() + 180000 };
    } finally {
      S._pontoEnviando = null;
      render();
    }
  };

  // ── Helper: sincroniza com backend ANTES de bater ────────
  // Crítico pra evitar sobrescrever batidas que ja estao no banco quando
  // o cache local esta vazio/desatualizado (Atlas lento, novo dispositivo).
  //
  // FIX Marcia (29/mai/2026): Ana Karoline bateu entrada mas ao tentar
  // bater almoco dava erro "registre entrada primeiro" — porque GET /ponto
  // demorava/falhava E essa funcao retornava null IGNORANDO o local
  // (que tinha a entrada). Agora: merge inteligente — backend complementa
  // o local, mas LOCAL sobrevive a backend offline.
  async function _refreshTodayFromBackend(uid, todayStr) {
    // Carrega o que ja temos localmente PRIMEIRO
    const records = Array.isArray(S._pontoRecords) ? [...S._pontoRecords] : getPontoRecordsSync();
    const idxLocal = records.findIndex(r => String(r.userId) === String(uid) && r.date === todayStr);
    const local = idxLocal >= 0 ? records[idxLocal] : null;

    let meu = null;
    try {
      const all = await Promise.race([
        GET('/ponto'),
        // 3 s no máximo: depois disso decide pelo que já está carregado (o
        // servidor protege o que já foi batido). Antes eram 8 s de "Verificando".
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 3s')), 3000)),
      ]);
      if (Array.isArray(all)) {
        meu = all.find(r => String(r.userId) === String(uid) && r.date === todayStr) || null;
      }
    } catch (e) {
      console.warn('[ponto] refresh falhou (mantendo cache local):', e.message);
    }

    // MERGE: backend prevalece pra campos que ele tem; local preserva o resto
    if (meu) {
      const merged = { ...(local || {}), ...meu };
      // Mas campos de hora ja batidos LOCALMENTE nao podem ser apagados
      // pelo backend (caso backend nao tenha persistido ainda)
      const TIME_FIELDS = ['chegada', 'saidaAlmoco', 'voltaAlmoco', 'saidaIntervalo', 'voltaIntervalo', 'saida'];
      // ...exceto se a gerência editou o dia: vale o servidor (Marcia 28/out).
      const emEnvio = camposEmEnvio(uid, todayStr);
      TIME_FIELDS.forEach(f => {
        if (meu.editadoEm && !emEnvio.has(f)) return;
        if (local && local[f] && !meu[f]) merged[f] = local[f];
      });
      if (idxLocal >= 0) records[idxLocal] = merged;
      else records.push(merged);
      S._pontoRecords = records;
      savePontoRecordsSync(records);
      return merged;
    }

    // Backend nao retornou nada (offline ou ainda nao persistiu) —
    // retorna LOCAL como fallback pra nao perder batida ja feita.
    return local;
  }

  // ── Botão Entrada / Volta do Almoço ──────────────────────
  const btnEnt = document.getElementById('btn-ponto-entrada');
  if (btnEnt) btnEnt.onclick = async () => {
    if (btnEnt.disabled || S._pontoEnviando) return;
    btnEnt.disabled = true;
    const _origText = btnEnt.textContent;
    btnEnt.textContent = '⏳ Verificando...';
    try {
      const uid = S.user?._id || S.user?.id || '';
      const todayStr = manausDateStr();

      // SEMPRE sincroniza com backend ANTES de bater — evita perder
      // batida ja feita em outro dispositivo / sessao.
      const today = await _refreshTodayFromBackend(uid, todayStr);

      if (!today || !today.chegada) {
        await baterPonto('chegada', '☀️ Entrada');
        // Ficou batida estranha ou sem saída nos últimos dias? Pergunta agora.
        conferirMeuPonto({ entradaPrevista }).catch(() => {});
        // Caixa NÃO é mais associado ao ponto (Marcia jul/2026): a abertura
        // do caixa é independente — há um lembrete próprio a partir das 9h.
      } else if (today.saidaAlmoco && !today.voltaAlmoco) {
        await baterPonto('voltaAlmoco', '🔙 Volta do almoço');
      } else if (temIntervalo(S.user, manausDateParts().dayOfWeek) && today.saidaIntervalo && !today.voltaIntervalo) {
        await baterPonto('voltaIntervalo', '🔙 Volta do intervalo');
      } else if (today.chegada && !today.saidaAlmoco) {
        toast(`Entrada já registrada às ${today.chegada}. Use o botão laranja pra Saída p/ Almoço.`);
      } else {
        toast('Todos os pontos do dia ja registrados.');
      }
    } finally {
      btnEnt.disabled = false;
      btnEnt.textContent = _origText;
    }
  };

  // ── Botão Saída p/ Almoço / Saída Final ──────────────────
  const btnSai = document.getElementById('btn-ponto-saida');
  if (btnSai) btnSai.onclick = async () => {
    if (btnSai.disabled || S._pontoEnviando) return;
    btnSai.disabled = true;
    const _origText = btnSai.textContent;
    btnSai.textContent = '⏳ Verificando...';
    try {
      const uid = S.user?._id || S.user?.id || '';
      const todayStr = manausDateStr();

      // Sincroniza com backend ANTES de bater (mesma protecao)
      const today = await _refreshTodayFromBackend(uid, todayStr);

      if (!today || !today.chegada) {
        toast('Registre a entrada primeiro (botão verde).');
        return;
      }
      const _isWeekday = temIntervalo(S.user, manausDateParts().dayOfWeek);
      if (!today.saidaAlmoco) {
        await baterPonto('saidaAlmoco', '🍽️ Saída para almoço');
      } else if (!today.voltaAlmoco) {
        toast('Registre a volta do almoço primeiro (botão verde).');
      } else if (_isWeekday && !today.saidaIntervalo) {
        await baterPonto('saidaIntervalo', '☕️ Saída para intervalo');
      } else if (_isWeekday && today.saidaIntervalo && !today.voltaIntervalo) {
        toast('Registre a volta do intervalo primeiro (botão verde).');
      } else if (!today.saida) {
        // Marcia (jul/2026): quem ABRIU o caixa só bate a SAÍDA depois de
        // FECHAR o próprio caixa. Se ainda estiver aberto por ela, bloqueia
        // e leva pro fechamento. As demais colaboradoras saem normalmente.
        const { podeBaterSaida } = await import('../services/caixaGuard.js');
        const liberado = await podeBaterSaida(S.user);
        if (!liberado) return; // caixa dela ainda aberto → não registra saída
        await baterPonto('saida', '🌙 Saída final');
        // Saída já registrada: se alguma batida do dia ficou estranha, pergunta.
        conferirMeuPonto({ hoje: true, entradaPrevista }).catch(() => {});
      } else {
        toast('Expediente já encerrado.');
      }
    } finally {
      btnSai.disabled = false;
      btnSai.textContent = _origText;
    }
  };

  // ── Filter buttons (período) ──────────────────────────────
  document.querySelectorAll('.btn-period').forEach(b => {
    b.onclick = () => {
      S._pontoFilter = b.dataset.period;
      S._pontoDate = '';
      S._pontoMonth = '';
      render();
    };
  });

  document.getElementById('ponto-date')?.addEventListener('change', e => {
    S._pontoDate = e.target.value;
    if (e.target.value) S._pontoMonth = '';
    render();
  });

  document.getElementById('ponto-month')?.addEventListener('change', e => {
    S._pontoMonth = e.target.value;
    if (e.target.value) S._pontoDate = '';
    render();
  });

  document.getElementById('ponto-colab')?.addEventListener('change', e => {
    S._pontoColab = e.target.value;
    render();
  });

  // ── Botão Registro Manual (admin only) ───────────────────
  document.getElementById('btn-ponto-manual')?.addEventListener('click', () => {
    const ehAdm = S.user?.role === 'Administrador' ||
                  String(S.user?.cargo||'').toLowerCase() === 'admin';
    if (!ehAdm) { toast('🔒 Apenas Administrador pode criar registros manualmente'); return; }
    showPontoManualModal();
  });

  // Permissao: apenas Administrador pode editar/excluir/registrar
  // manualmente. Gerente e demais cargos so visualizam.
  const _ehAdmPonto = S.user?.role === 'Administrador' ||
                      String(S.user?.cargo||'').toLowerCase() === 'admin';

  // ── Editar registro ──────────────────────────────────────
  document.querySelectorAll('.btn-ponto-edit').forEach(b => {
    b.onclick = () => {
      if (!_ehAdmPonto) { toast('🔒 Apenas Administrador pode editar registros de ponto'); return; }
      const rid = b.dataset.rid;
      if (!rid) return;
      const records = (S._pontoRecords && S._pontoRecords.length) ? S._pontoRecords : getPontoRecordsSync();
      const r = records.find(x => (x.id === rid) || (x._id === rid));
      if (r) showPontoManualModal(r);
    };
  });

  // ── Excluir registro ─────────────────────────────────────
  document.querySelectorAll('.btn-ponto-del').forEach(b => {
    b.onclick = async () => {
      if (!_ehAdmPonto) { toast('🔒 Apenas Administrador pode excluir registros de ponto'); return; }
      const rid = b.dataset.rid;
      if (!rid) return;
      if (!confirm('Excluir este registro de ponto? Esta ação não pode ser desfeita.')) return;
      await deletePontoRecord(rid);
      // Update in-memory cache
      const records = getPontoRecordsSync().filter(r => r.id !== rid && r._id !== rid);
      savePontoRecordsSync(records);
      S._pontoRecords = records;
      toast('\uD83D\uDDD1\uFE0F Registro excluído');
      render();
    };
  });

  // ── Schedules: botões de edição/exclusão ─────────────────
  document.getElementById('btn-add-schedule')?.addEventListener('click', () => {
    const colabs = getColabs();
    if(!colabs.length){ toast('Nenhum colaborador disponível'); return; }
    // Prompt simples para escolher colaborador
    const opts = colabs.map((c,i) => `${i+1}. ${c.name || c.nome || c.email}`).join('\n');
    const choice = prompt('Escolha o colaborador (número):\n\n' + opts);
    const idx = parseInt(choice, 10) - 1;
    if(isNaN(idx) || idx < 0 || idx >= colabs.length) return;
    const c = colabs[idx];
    showScheduleModal(c._id || c.id || c.email);
  });

  document.querySelectorAll('[data-edit-sched]').forEach(b => {
    b.onclick = () => showScheduleModal(b.dataset.editSched);
  });

  document.querySelectorAll('[data-del-sched]').forEach(b => {
    b.onclick = async () => {
      const uid = b.dataset.delSched;
      if(!uid) return;
      if(!confirm('Excluir o horário configurado deste colaborador?')) return;
      const all = { ...getAllSchedules() };
      delete all[uid];
      await saveSchedules(all);
      toast('\uD83D\uDDD1\uFE0F Horário removido');
      render();
    };
  });

  document.getElementById('btn-save-sched')?.addEventListener('click', async () => {
    const uid = S._schedEditUserId;
    if(!uid){ toast('Usuário não identificado'); return; }
    const entrada = document.getElementById('sch-entrada')?.value || '';
    const saidaAlmoco = document.getElementById('sch-saidaAlmoco')?.value || '';
    const voltaAlmoco = document.getElementById('sch-voltaAlmoco')?.value || '';
    const saida = document.getElementById('sch-saida')?.value || '';
    if(!entrada || !saida){ toast('Entrada e Saída são obrigatórias'); return; }
    const diasSemana = Array.from(document.querySelectorAll('.sch-dia:checked')).map(i => parseInt(i.value, 10));

    const all = { ...getAllSchedules() };
    all[uid] = { entrada, saidaAlmoco, voltaAlmoco, saida, diasSemana };
    await saveSchedules(all);
    S._schedEditUserId = null;
    S._modal = '';
    toast('\uD83D\uDCBE Horário salvo');
    render();
  });

  // Bind do pm-save agora é feito dentro de showPontoManualModal (após o
  // modal ser injetado no DOM). Não precisa mais aqui.
}
