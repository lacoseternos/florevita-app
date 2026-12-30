// Escala de trabalho: carga e contas (Marcia 30/dez/2026).
// Fonte única dos totais: a tela da Escala, o RH e o Fechamento usam daqui.
import { GET } from '../services/api.js';
import { minutosTrabalhados } from './ponto.js';
import { usarEscala } from './pontoRevisao.js';

export const JORNADA_ESCALA = 500;               // 8h20 por dia, fora o almoço
const PERMANENCIA = 560;                         // entrada + 9h20 = saída (10h → 19h20)
export const HORA = /^\d{2}:\d{2}$/;
export const DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const hojeMa = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
export const mesAtual = () => hojeMa().slice(0, 7);
export const somaMes = (m, n) => { const [a, b] = m.split('-').map(Number), d = new Date(Date.UTC(a, b - 1 + n, 1)); return d.toISOString().slice(0, 7); };
export const nomeMes = (m) => `${MESES[Number(m.slice(5)) - 1]} de ${m.slice(0, 4)}`;
export const diasDoMes = (m) => { const [a, b] = m.split('-').map(Number), n = new Date(Date.UTC(a, b, 0)).getUTCDate(); return Array.from({ length: n }, (_, i) => String(i + 1).padStart(2, '0')); };
export const diaSem = (data) => new Date(data + 'T12:00:00Z').getUTCDay();
export const mm = (h) => { const [a, b] = String(h || '').split(':').map(Number); return (a || 0) * 60 + (b || 0); };
export const hm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
export const hCurta = (h) => { const [a, b] = h.split(':'); return Number(a) + 'h' + (b === '00' ? '' : b); };
export const fmtH = (n) => `${Math.floor(n / 60)}h${String(n % 60).padStart(2, '0')}`;
export const dBR = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

const _docs = {}, _pedindo = {};
export const escalaDoMes = (mes) => _docs[mes] || null;
export function carregarEscala(mes, forcar) {
  const c = _docs[mes];
  if (!forcar && c && Date.now() - c._em < 120000) return Promise.resolve(c);
  if (_pedindo[mes]) return _pedindo[mes];
  _pedindo[mes] = GET('/escala/' + mes).then(d => {
    if (!d || !d.pessoas) throw new Error('A escala ainda não está disponível no servidor');
    d._em = Date.now(); _docs[mes] = d; usarEscala(d); return d;
  }).finally(() => { delete _pedindo[mes]; });
  return _pedindo[mes];
}

// O que está previsto pra pessoa no dia.
export function previsto(doc, id, dia) {
  const data = `${doc.mes}-${dia}`, v = doc.pessoas[id]?.dias?.[dia] || '', f = doc.fechados?.[dia];
  if (f?.tipo === 'fechado') return { t: 'fechado', data, motivo: f.motivo, era: v };
  if (v === 'F') return { t: 'folga', data };
  if (v === 'FER') return { t: 'ferias', data };
  if (HORA.test(v)) return f?.tipo === 'curto' ? { t: 'trabalho', curto: true, data, entrada: f.entrada, saida: f.saida, min: mm(f.saida) - mm(f.entrada) }
    : { t: 'trabalho', data, entrada: v, saida: hm(mm(v) + PERMANENCIA), min: JORNADA_ESCALA };
  return { t: diaSem(data) === 0 ? 'domingo' : 'vazio', data };
}
const _so = (v) => String(v || '').replace(/^cb_api_/, '');
export function pontosDe(doc, id) {
  const m = new Map(); for (const p of doc.pontos || []) if (_so(p.userId) === id && (p.chegada || p.saida)) m.set(p.date, p); return m;
}
// Totais do mês de uma pessoa.
export function resumoEscala(doc, id) {
  const pts = pontosDe(doc, id), sit = doc.situacoes?.[id] || {}, hoje = hojeMa(), veRH = !!doc.situacoes;
  const r = { escalados: 0, minEsperado: 0, folgas: 0, ferias: 0, sabados: 0, trabalhados: 0, minFeito: 0, faltas: [], justificadas: [], dispensas: [], confirmar: [], foraDaEscala: [] };
  for (const dia of diasDoMes(doc.mes)) {
    const p = previsto(doc, id, dia), pt = pts.get(p.data);
    if (pt) { r.trabalhados++; r.minFeito += minutosTrabalhados(pt); }
    if (p.t === 'folga') r.folgas++;
    if (p.t === 'ferias') r.ferias++;
    if (p.t === 'trabalho') {
      r.escalados++; r.minEsperado += p.min; if (diaSem(p.data) === 6) r.sabados++;
      const s = sit[dia];
      if (s?.tipo === 'falta') r.faltas.push({ data: p.data, ...s });
      else if (s?.tipo === 'justificada') r.justificadas.push({ data: p.data, ...s });
      else if (s?.tipo === 'dispensada') r.dispensas.push({ data: p.data, ...s });
      else if (veRH && !pt && p.data < hoje) r.confirmar.push({ data: p.data, entrada: p.entrada });
    } else if (pt) r.foraDaEscala.push({ data: p.data, t: p.t });
  }
  return r;
}
export const idsDaEscala = (doc) => Object.keys(doc?.pessoas || {}).sort((a, b) => (doc.pessoas[a].ordem || 99) - (doc.pessoas[b].ordem || 99) || doc.pessoas[a].nome.localeCompare(doc.pessoas[b].nome));
export const faltasParaConfirmar = (doc) => doc?.situacoes ? idsDaEscala(doc).flatMap(id => resumoEscala(doc, id).confirmar.map(x => ({ id, nome: doc.pessoas[id].nome, ...x }))).sort((a, b) => a.data.localeCompare(b.data)) : [];
// Se ela trabalhou numa folga da mesma semana, deve ter sido troca.
export function trocaProvavel(doc, id, data) {
  const ini = (d) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - x.getUTCDay()); return x.toISOString().slice(0, 10); };
  return resumoEscala(doc, id).foraDaEscala.find(x => x.t === 'folga' && ini(x.data) === ini(data))?.data || '';
}
// Passes (um por dia de trabalho) e almoços de sábado do mês, menos os bônus já pagos.
export function beneficios(doc, id) {
  const r = resumoEscala(doc, id), bonus = (doc.bonus || []).filter(b => b.colabs.includes(id)), sab = bonus.filter(b => diaSem(b.data) === 6);
  const passes = Math.max(0, r.escalados - bonus.length), almocos = Math.max(0, r.sabados - sab.length);
  return { dias: r.escalados, bonus, passes, sabados: r.sabados, bonusAlmoco: sab, almocos, vPasses: passes * (doc.valorPasse || 0), vAlmocos: almocos * (doc.valorAlmoco || 0) };
}
