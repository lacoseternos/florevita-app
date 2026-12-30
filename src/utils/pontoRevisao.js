// Ponto: escala de cada uma e conferência dos dias (o que precisa de correção).
import { minutosTrabalhados, fmtHorasPonto } from './ponto.js';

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
// Escala salva no sistema (módulo Escala): vale mais que a tabela acima.
const _salva = {};
export function usarEscala(doc) {
  for (const [id, p] of Object.entries(doc?.pessoas || {})) {
    const m = _salva[id] = _salva[id] || {};
    for (const k of Object.keys(m)) if (k.startsWith(doc.mes)) delete m[k];
    for (const [d, v] of Object.entries(p.dias || {})) m[doc.mes + '-' + d] = doc.fechados?.[d]?.tipo === 'curto' && v !== 'F' ? doc.fechados[d].entrada : v;
  }
}
export function escalaDe(colab) {
  const ids = [colab?._id, colab?.id, colab?.backendId].filter(Boolean).map(String);
  const e = ids.map(i => _ESCALA_ENTRADA[i]).find(Boolean);
  const salva = ids.map(i => _salva[i.replace(/^cb_api_/, '')]).find(Boolean);
  if (!e) return salva ? { folgas: [], datas: {}, salva } : null;
  const out = { salva };
  for (let w = 0; w < 7; w++) out[w] = _mm(e[w] || e.base);
  out.folgas = e.folgas || [0];
  out.datas = Object.fromEntries(Object.entries(e.datas || {}).map(([d, h]) => [d, _mm(h)]));
  return out;
}
// Entrada prevista na escala ('HH:MM') ou null (folga / sem escala). Usada na
// conferência do ponto com a colaboradora.
export function entradaPrevista(userId, data) {
  const e = escalaDe({ _id: userId });
  if (!e) return null;
  const sv = e.salva?.[data];
  if (sv) return /^\d/.test(sv) ? sv : null;
  if (e.datas[data] != null) return _hhmm(e.datas[data]);
  const w = new Date(data + 'T12:00:00').getDay();
  return e.folgas.includes(w) || e[w] == null ? null : _hhmm(e[w]);
}
export function entradaHabitual(diasTodos) {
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
// Almoço combinado de até 1h15 (Marcia 30/dez/2026): Alcimar, Thayssa e Sarah.
// Fazer menos é normal; passar de 1h15 é pra apontar (2 min de folga do relógio).
const _ALMOCO_LONGO = new Set(['69f7cc4a8a469cf3d3ba6e53', '69e0919814df7512e64e6dd2', '6ae21324d054306771c8f2e4']);
// Dias em que a loja fecha às 12h: não tem almoço nem intervalo pra conferir.
const _DIA_CURTO = /-12-(24|31)$/;
const _TURNOS = [360, 420, 480, 540, 600]; // 6h, 7h, 8h, 9h e 10h
const _hojeMa = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

// msgs = precisa corrigir ou conferir (vermelho) · obs = só informação (cinza).
// opt.uid = funcionária · opt.folgaComprada = o dia já está registrado como folga comprada.
export function problemasDoDia(g, habitual, opt = {}) {
  const msgs = [], obs = [], campos = new Set(), r = { msgs, obs, campos };
  if (g.data >= (opt.hoje || _hojeMa())) return r; // hoje ainda está em andamento
  const add = (m, c) => { msgs.push(m); if (c) campos.add(c); };
  const c = _mm(g.entrada), sa = _mm(g.saidaAlmoco), va = _mm(g.voltaAlmoco), si = _mm(g.saidaIntervalo), vi = _mm(g.voltaIntervalo), s = _mm(g.saida);
  const curto = _DIA_CURTO.test(g.data);
  if (c == null) add('sem entrada', 'entrada');
  if (s == null) add('sem saída', 'saida');
  if (!curto) {
    if (sa != null && va == null) add('saiu pro almoço e não voltou', 'voltaAlmoco');
    if (sa == null && va != null) add('volta do almoço sem saída', 'saidaAlmoco');
    if (si != null && vi == null) add('saiu pro intervalo e não voltou', 'voltaIntervalo');
  }
  const seq = [['entrada', c], ['saidaAlmoco', sa], ['voltaAlmoco', va], ['saidaIntervalo', si], ['voltaIntervalo', vi], ['saida', s]].filter(x => x[1] != null);
  for (let i = 1; i < seq.length; i++) if (seq[i][1] < seq[i - 1][1]) add('horário fora de ordem', seq[i][0]);
  if (!curto && sa != null && va != null) {
    const a = va - sa, longo = _ALMOCO_LONGO.has(String(opt.uid || '').replace(/^cb_api_/, ''));
    // Quem não bate o intervalo junta os 15 min no almoço: também vai até 1h15.
    const max = longo || si == null ? 77 : 65;
    if (a < (longo ? 45 : 58)) add(`almoço curto (${a} min)`, 'voltaAlmoco');
    if (a > max) add(`almoço longo (${Math.floor(a / 60)}h${String(a % 60).padStart(2, '0')})`, 'voltaAlmoco');
  }
  // Intervalo de 15 min (14 a 17: arredondamento do relógio).
  if (!curto && si != null && vi != null) {
    const iv = vi - si, antesDaSaida = s != null && s - vi <= 2;
    if (iv > 30 && antesDaSaida) add(`volta do intervalo só na saída (${iv} min)`, 'voltaIntervalo'); // esqueceu de bater a volta
    else if (iv <= 1) obs.push('não fez o intervalo');
    else if (iv < 14) add(`intervalo curto (${iv} min)`, 'voltaIntervalo');
    else if (iv > 17) add(`intervalo longo (${iv > 59 ? Math.floor(iv / 60) + 'h' + String(iv % 60).padStart(2, '0') : iv + ' min'})`, 'voltaIntervalo');
  }
  if (!curto && c != null && s != null && sa == null && s - c > 375) add('sem almoço registrado', 'saidaAlmoco');
  if (c != null && c < 330) add(`entrada muito cedo (${g.entrada})`, 'entrada');
  if (s != null && s > 21 * 60 + 30) add(`saída muito tarde (${g.saida})`, 'saida');
  if (c != null && s != null && s > c) {
    const liq = minutosTrabalhados(g);
    if (liq > 11 * 60) add(`jornada longa (${fmtHorasPonto(liq)})`);
    if (!curto && liq < 3 * 60) add(`jornada curta (${fmtHorasPonto(liq)})`);
  }
  // Entrada: no turno dela, ou no horário de outro turno (troca combinada), está certo.
  const dow = new Date(g.data + 'T12:00:00').getDay();
  const sv = habitual?.salva?.[g.data];
  const hab = /^\d/.test(sv || '') ? _mm(sv) : habitual ? (habitual.datas?.[g.data] ?? habitual[dow]) : null;
  if (c != null && !opt.folgaComprada && !curto) {
    if (sv ? sv === 'F' : habitual?.folgas?.includes(dow)) add('trabalhou no dia de folga: folga comprada ou troca?');
    else if (hab != null && c - hab > 10) {
      const turno = _TURNOS.find(t => t > hab && c >= t - 20 && c <= t + 10);
      if (turno) obs.push(`turno das ${_hhmm(turno)}`);
      else { const base = Math.max(hab, ..._TURNOS.filter(t => t <= c)), dif = c - (c - hab > 60 ? base : hab); add(`atraso ${dif} min (entrada ${_hhmm(c - dif)})`, 'entrada'); }
    }
  }
  return r;
}
