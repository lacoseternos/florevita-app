// ── 📋 FECHAMENTO DO MÊS (Marcia 30/dez/2026) ────────────────
// Tudo que a contabilidade precisa, por pessoa, junto dos outros módulos.
// Nenhum número é digitado aqui: vem da escala, do ponto, das extras e das comissões.
import { S } from '../state.js';
import { $c, esc } from '../utils/formatters.js';
import { GET } from '../services/api.js';
import { toast } from '../utils/helpers.js';
import { getColabs } from '../services/auth.js';
import { minutosTrabalhados } from '../utils/ponto.js';
import { beneficios, carregarEscala, dBR, escalaDoMes, fmtH, hojeMa, idsDaEscala, nomeMes, resumoEscala } from '../utils/escala.js';
import { navMes, bindNavMes, abrirAnexo, veRH } from './escala.js';
import { comissoesDoPeriodo, extraPaga, feriadosDoAno, folgasCompradas, problemasPorRegistro, todasExtras } from './rh.js';
import { getDadosColab, syncRHDadosFromBackend } from './rh-folha.js';

const render = () => import('../main.js').then(m => m.render()).catch(() => {});
const so = (v) => String(v || '').replace(/^cb_api_/, '');
const r2 = (n) => Math.round(n * 100) / 100;
const hN = (n) => String(r2(n)).replace('.', ',') + 'h';
let _vales = null, _erro = '', _tentou = 0;

function carregar(mes) {
  syncRHDadosFromBackend();
  const d = escalaDoMes(mes);
  if ((!d || Date.now() - d._em > 120000) && Date.now() - _tentou > 15000) { _tentou = Date.now(); carregarEscala(mes).then(() => { _erro = ''; render(); }).catch(e => { _erro = e.message; render(); }); }
  if (_vales === null) { _vales = false; GET('/vales').then(l => { _vales = Array.isArray(l) ? l : false; render(); }).catch(() => {}); }
}
const br = (iso) => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '';
// Período aquisitivo de férias em curso no mês, pela data de admissão.
function periodoFerias(adm, mes) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(adm || '')) return '';
  const [a, m, d] = adm.slice(0, 10).split('-').map(Number), alvo = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5), 0));
  let ini = new Date(Date.UTC(alvo.getUTCFullYear(), m - 1, d)); if (ini > alvo) ini = new Date(Date.UTC(alvo.getUTCFullYear() - 1, m - 1, d));
  if (ini.getUTCFullYear() < a) return '';
  const fim = new Date(Date.UTC(ini.getUTCFullYear() + 1, m - 1, d - 1)); return `${br(ini.toISOString())} a ${br(fim.toISOString())}`;
}

function linhas(mes, doc) {
  const ini = mes + '-01', fim = mes + '-31', colabs = getColabs(), hoje = hojeMa();
  const ex = todasExtras(ini, fim), fc = folgasCompradas(ini, fim), com = ini <= hoje ? comissoesDoPeriodo(ini, [fim, hoje].sort()[0] === fim ? new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5), 0)).toISOString().slice(0, 10) : hoje) : { lista: [] };
  const rev = problemasPorRegistro(doc.pontos), fer = feriadosDoAno(+mes.slice(0, 4)).filter(f => f.data.startsWith(mes) && !/Páscoa/.test(f.nome));
  const l = idsDaEscala(doc).map(id => {
    const c = colabs.find(x => [x._id, x.id, x.backendId].map(so).includes(id)), dados = c ? getDadosColab(c._id || c.id) : {}, r = resumoEscala(doc, id), da = (e) => so(e.colabKey) === id;
    const sal = Number(dados.salarioBase) || 0, extras = ex.filter(da), folgas = fc.filter(da), cm = (com.lista || []).find(x => so(x.colabId) === id);
    const feriados = (doc.pontos || []).filter(p => so(p.userId) === id && fer.some(f => f.data === p.date)).map(p => ({ data: p.date, min: minutosTrabalhados(p) }));
    const vales = _vales ? _vales.filter(v => (so(v.colabKey) === id || String(v.colabNome || '').toLowerCase() === String(c?.name || '-').toLowerCase()) && v.status !== 'Descontado' && String(v.data || '').startsWith(mes)).reduce((t, v) => t + (Number(v.valor) || 0), 0) : null;
    const revisar = [...rev.keys()].filter(k => so(k.split('|')[0]) === id && k.split('|')[1].startsWith(mes)).map(k => ({ data: k.split('|')[1], msgs: rev.get(k).msgs }));
    return { id, nome: doc.pessoas[id].nome, ativa: !!c && c.active !== false, codigo: dados.codigo || '', adm: dados.dataAdmissao || '', sal, r, extras, hExtras: extras.reduce((t, e) => t + (Number(e.horas) || 0), 0), hAbertas: extras.filter(e => !extraPaga(e)).reduce((t, e) => t + (Number(e.horas) || 0), 0), folgas, vFolgas: folgas.reduce((t, e) => t + (Number(e.valor) || 0), 0),
      feriados, com: com.lista ? (cm ? cm.total / 100 : 0) : null, desc: sal ? r2(sal / 30 * r.faltas.length) : null, vales, b: beneficios(doc, id), revisar, falta: [!sal && 'salário', !dados.dataAdmissao && 'admissão', !dados.cpf && 'CPF'].filter(Boolean) };
  });
  const fora = [...new Map((doc.pontos || []).filter(p => !doc.pessoas[so(p.userId)]).map(p => [so(p.userId), p.userName])).entries()].filter(([id]) => { const c = colabs.find(x => [x._id, x.id, x.backendId].map(so).includes(id)); return c && c.active !== false && !/entregador/i.test(c.cargo || ''); }).map(x => x[1]);
  return { l, fora, comErro: !com.lista && com.erro };
}

// Valores do mês que entram no contracheque. Extra e folga já pagas ficam de
// fora, senão sairiam em dobro; folga sem valor usa salário / 30 x 2.
export function dadosHolerite(colab, mes) {
  const r = { carregando: false, horas: 0, horasPagas: 0, comissao: 0, folgas: 0, qtdFolgas: 0, faltas: 0, datasFaltas: [], avisos: [] };
  carregar(mes);
  const doc = escalaDoMes(mes);
  if (_erro && !doc) return { ...r, avisos: ['Não consegui buscar o fechamento: ' + _erro + '. Preencha à mão ou tente de novo.'] };
  if (!doc?.situacoes || !Array.isArray(S._rhExtras)) return { ...r, carregando: true };
  const ids = [colab._id, colab.id, colab.backendId].map(so), tudo = linhas(mes, doc), x = tudo.l.find(y => ids.includes(y.id));
  if (!x) return { ...r, avisos: ['Não está na escala deste mês. Faltas, extras e comissões precisam ser preenchidas à mão.'] };
  if (x.com === null && !tudo.comErro) return { ...r, carregando: true };
  if (x.com === null) r.avisos.push('Não consegui buscar as comissões. Preencha à mão.');
  const ab = x.folgas.filter(e => !extraPaga(e));
  r.horas = r2(x.hAbertas); r.horasPagas = r2(x.hExtras - x.hAbertas); r.comissao = r2(x.com || 0); r.qtdFolgas = ab.length;
  r.folgas = r2(ab.reduce((t, e) => t + (Number(e.valor) || r2(x.sal / 30 * 2)), 0));
  r.faltas = x.desc || 0; r.datasFaltas = x.r.faltas.map(f => dBR(f.data));
  if (hojeMa().slice(0, 7) <= mes) r.avisos.push('O mês ainda não terminou. Os valores podem mudar.');
  if (x.r.confirmar.length) r.avisos.push(`Faltas para confirmar: ${x.r.confirmar.map(f => dBR(f.data)).join(', ')}. Ainda não foram descontadas.`);
  if (x.revisar.length) r.avisos.push(`Pontos para conferir: ${x.revisar.map(v => dBR(v.data)).join(', ')}.`);
  if (r.faltas) r.avisos.push('Falta sem justificativa também pode descontar o descanso semanal (DSR). Confirme o valor com a contabilidade.');
  if (x.vales) r.avisos.push(`Há ${$c(x.vales)} em vales em aberto. Se for descontar agora, use "Outro desconto".`);
  return r;
}

export function renderFechamento() {
  const nav = navMes(), mes = S._esc.mes; carregar(mes); // navMes define o mês
  const doc = escalaDoMes(mes), topo = (b = '') => `<div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;margin-bottom:12px;">${nav}<div style="display:flex;gap:6px;">${b}</div></div>`;
  if (!doc?.situacoes || !Array.isArray(S._rhExtras)) return topo() + `<div class="card" style="text-align:center;padding:34px;color:#64748B;">${_erro ? '⚠️ ' + esc(_erro) : 'Carregando o fechamento…'}</div>`;
  const { l, fora } = linhas(mes, doc), s = (f) => l.reduce((t, x) => t + f(x), 0), aberto = hojeMa().slice(0, 7) <= mes;
  if (!l.length) return topo() + '<div class="card" style="text-align:center;padding:34px;color:#64748B;">Este mês ainda não tem escala. Preencha em Escala e faltas.</div>';
  const conf = s(x => x.r.confirmar.length), rev = s(x => x.revisar.length), semDados = l.filter(x => x.ativa && x.falta.length), semAnexo = s(x => x.r.justificadas.filter(j => !j.anexoId).length), abertas = l.filter(x => x.hAbertas || x.folgas.some(e => !extraPaga(e)));
  const item = (n, ok, txt, sub, ir) => `<${n ? `button type="button" data-fec-ir="${ir}"` : 'div'} style="display:flex;gap:9px;align-items:flex-start;text-align:left;font:inherit;background:${n ? '#FFFBEB' : '#F0FDF4'};border:1px solid ${n ? '#FCD34D' : '#BBF7D0'};border-radius:11px;padding:10px 12px;${n ? 'cursor:pointer;' : ''}"><span>${n ? '⚠️' : '✅'}</span><span style="font-size:13px;color:#1E293B;"><b>${n ? txt : ok}</b>${n && sub ? `<br><span style="font-size:12px;color:#64748B;">${sub}</span>` : ''}</span></${n ? 'button' : 'div'}>`;
  const pend = conf + rev + semDados.length + semAnexo;
  const td = (v, e = '') => `<td style="text-align:right;${e}">${v}</td>`, ds = (a) => a.map(x => dBR(x.data)).join(', ');
  const det = (t, v) => `<div style="border:1px solid #EEF2F6;border-radius:9px;padding:7px 10px;"><div style="font-size:11.5px;color:#64748B;">${t}</div><div style="font-size:13px;font-weight:600;color:#1E293B;">${v}</div></div>`;
  return topo(`<button type="button" class="btn btn-primary btn-sm" id="fec-csv">📥 Baixar planilha</button><button type="button" class="btn btn-ghost btn-sm" id="fec-imp">🖨️ Imprimir ou PDF</button>`) + `
  <div class="card" style="margin-bottom:12px;"><div class="card-title">${aberto ? 'Mês em andamento' : pend ? `Antes de enviar: ${pend} item(ns) para resolver` : '✅ Mês pronto para enviar à contabilidade'}</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;">
      ${item(rev, 'Pontos conferidos', `${rev} ponto(s) para corrigir`, l.filter(x => x.revisar.length).map(x => `${esc(x.nome)} (${x.revisar.length})`).join(', '), 'pontos')}
      ${item(conf, 'Faltas confirmadas', `${conf} falta(s) para confirmar`, l.filter(x => x.r.confirmar.length).map(x => `${esc(x.nome)} (${x.r.confirmar.length})`).join(', '), 'escala')}
      ${item(semAnexo, 'Atestados anexados', `${semAnexo} falta(s) justificada(s) sem anexo`, '', 'escala')}
      ${item(semDados.length, 'Cadastros completos', `${semDados.length} cadastro(s) incompleto(s)`, semDados.map(x => `${esc(x.nome)}: ${x.falta.join(', ')}`).join(' · '), 'folha')}
    </div>
    ${abertas.length ? `<div style="font-size:12.5px;color:#64748B;margin-top:9px;">Extras ou folgas ainda a pagar: ${abertas.map(x => esc(x.nome)).join(', ')}.</div>` : ''}
    ${fora.length ? `<div style="font-size:12.5px;color:#92400E;margin-top:6px;">Bateram ponto, mas não estão na escala: <b>${fora.map(esc).join(', ')}</b>. Coloque na escala para entrarem no fechamento.</div>` : ''}</div>
  <div class="card"><div class="tw"><table><thead><tr><th>Colaboradora</th>${['Dias', 'Horas', 'Faltas', 'Justificadas', 'Horas extras', 'Folgas compradas', 'Comissão', 'Desconto de faltas'].map(t => `<th style="text-align:right;">${t}</th>`).join('')}</tr></thead><tbody>
    ${l.map(x => `<tr data-fec-ver="${x.id}" style="cursor:pointer;"><td><button type="button" aria-expanded="${S._fecVer === x.id}" style="background:none;border:none;padding:0;font:inherit;font-weight:700;color:#1E293B;cursor:pointer;text-align:left;">${S._fecVer === x.id ? '▾' : '▸'} ${esc(x.nome)}</button>${x.ativa ? '' : '<div style="font-size:11.5px;color:#64748B;">Saiu da equipe</div>'}</td>${td(`<b>${x.r.trabalhados}</b><span style="color:#64748B;"> de ${x.r.escalados}</span>`, "white-space:nowrap;")}${td(fmtH(x.r.minFeito))}${td(x.r.faltas.length || '–', x.r.faltas.length ? 'color:#B91C1C;font-weight:700;' : '')}${td(x.r.justificadas.length || '–')}${td(x.hExtras ? hN(x.hExtras) : '–')}${td(x.folgas.length ? `${x.folgas.length} · ${x.vFolgas ? $c(x.vFolgas) : 'valor a definir'}` : '–')}${td(x.com === null ? '…' : x.com ? $c(x.com) : '–')}${td(x.r.faltas.length ? (x.desc === null ? 'Falta o salário' : $c(x.desc)) : '–', 'color:#B91C1C;')}</tr>
    ${S._fecVer === x.id ? `<tr><td colspan="9" style="background:#FAFAFA;"><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:7px;padding:5px 0;">
      ${det('Código e admissão', `${esc(x.codigo) || '–'} · ${br(x.adm) || 'sem data'}`)}${det('Salário base', x.sal ? $c(x.sal) : 'Não informado')}${det('Período aquisitivo de férias', periodoFerias(x.adm, mes) || '–')}${det('Férias no mês', x.r.ferias ? x.r.ferias + ' dia(s) na escala' : '–')}
      ${det('Horas esperadas', fmtH(x.r.minEsperado))}${det('Faltas sem justificativa', ds(x.r.faltas) || '–')}${det('Faltas justificadas', x.r.justificadas.map(j => dBR(j.data) + (j.anexoId ? ` <button type="button" class="btn btn-ghost btn-xs" data-fec-anexo="${esc(j.anexoId)}">📎</button>` : ' (sem anexo)')).join(' ') || '–')}${det('Para confirmar', ds(x.r.confirmar) || '–')}
      ${det('Feriados trabalhados', x.feriados.map(f => `${dBR(f.data)} (${fmtH(f.min)})`).join(', ') || '–')}${det('Horas extras', x.extras.map(e => `${dBR(e.data)}: ${hN(Number(e.horas) || 0)}${extraPaga(e) ? ' paga' : ' a pagar'}`).join('<br>') || '–')}${det('Folgas compradas', x.folgas.map(e => `${dBR(e.data)} ${Number(e.valor) ? $c(e.valor) : 'valor a definir'}${extraPaga(e) ? ' paga' : ' a pagar'}`).join('<br>') || '–')}${det('Vales em aberto do mês', x.vales === null ? 'Não disponível' : x.vales ? $c(x.vales) : '–')}
      ${det('Passes do mês', `${x.b.passes}${x.b.bonus.length ? ` (${x.b.dias} menos ${x.b.bonus.length} de bônus)` : ''}`)}${det('Almoços de sábado', `${x.b.almocos}${x.b.bonusAlmoco.length ? ` (${x.b.sabados} menos ${x.b.bonusAlmoco.length} de bônus)` : ''}`)}${det('Pontos para corrigir', x.revisar.map(v => `${dBR(v.data)}: ${esc(v.msgs.join(', '))}`).join('<br>') || '–')}</div></td></tr>` : ''}`).join('')}
    <tr style="background:#FAFAFA;font-weight:800;"><td>Total</td>${td(s(x => x.r.trabalhados))}${td(fmtH(s(x => x.r.minFeito)))}${td(s(x => x.r.faltas.length))}${td(s(x => x.r.justificadas.length))}${td(hN(s(x => x.hExtras)))}${td($c(s(x => x.vFolgas)))}${td($c(s(x => x.com || 0)))}${td($c(s(x => x.desc || 0)))}</tr></tbody></table></div>
    <div style="font-size:12px;color:#64748B;margin-top:9px;">Clique no nome para ver tudo. O desconto mostra o salário dividido por 30 para cada falta sem justificativa; o descanso semanal (DSR) da semana da falta fica para a contabilidade calcular.</div></div>`;
}

const COLS = [['Código', x => x.codigo], ['Colaboradora', x => x.nome], ['Admissão', x => br(x.adm)], ['Salário base', x => x.sal || ''], ['Dias na escala', x => x.r.escalados], ['Dias trabalhados', x => x.r.trabalhados], ['Horas esperadas', x => fmtH(x.r.minEsperado)], ['Horas trabalhadas', x => fmtH(x.r.minFeito)],
  ['Faltas sem justificativa', x => x.r.faltas.length], ['Datas das faltas', x => x.r.faltas.map(f => dBR(f.data)).join(' ')], ['Desconto de faltas (sem DSR)', x => x.desc ?? ''], ['Faltas justificadas', x => x.r.justificadas.length], ['Datas justificadas', x => x.r.justificadas.map(f => dBR(f.data)).join(' ')], ['Faltas a confirmar', x => x.r.confirmar.map(f => dBR(f.data)).join(' ')],
  ['Dias de férias', x => x.r.ferias], ['Feriados trabalhados', x => x.feriados.map(f => dBR(f.data)).join(' ')], ['Horas extras', x => r2(x.hExtras)], ['Horas extras a pagar', x => r2(x.hAbertas)], ['Folgas compradas', x => x.folgas.length], ['Valor das folgas', x => x.vFolgas], ['Comissão', x => x.com ?? ''], ['Vales em aberto', x => x.vales ?? ''], ['Passes', x => x.b.passes], ['Almoços de sábado', x => x.b.almocos]];
export function bindFechamento() {
  bindNavMes();
  const mes = S._esc.mes, dados = () => linhas(mes, escalaDoMes(mes)).l;
  document.querySelectorAll('[data-fec-ver]').forEach(b => b.onclick = () => { S._fecVer = S._fecVer === b.dataset.fecVer ? '' : b.dataset.fecVer; render(); });
  document.querySelectorAll('[data-fec-anexo]').forEach(b => b.onclick = () => abrirAnexo(b.dataset.fecAnexo));
  document.querySelectorAll('[data-fec-ir]').forEach(b => b.onclick = () => { S._rhSub = b.dataset.fecIr; if (S._rhSub === 'escala') S._esc.aba = 'fal'; if (S._rhSub === 'pontos') { S._rhPeriodo = 'custom'; S._rhColabId = ''; S._rhDate1 = mes + '-01'; S._rhDate2 = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5), 0)).toISOString().slice(0, 10); } render(); });
  const pronto = () => { if (comissoesDoPeriodo && dados().some(x => x.com === null)) { toast('As comissões ainda estão carregando. Tente em alguns segundos.', true); return false; } return true; };
  const csv = document.getElementById('fec-csv'); if (csv) csv.onclick = () => {
    if (!pronto()) return;
    const c = (v) => { let t = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? ''); if (/^[=+\-@]/.test(t) && typeof v !== 'number') t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
    const txt = '\ufeff' + [COLS.map(([t]) => c(t)), ...dados().map(x => COLS.map(([, f]) => c(f(x))))].map(l => l.join(';')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })); a.download = `fechamento-${mes}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const imp = document.getElementById('fec-imp'); if (imp) imp.onclick = () => {
    if (!pronto()) return; const w = window.open('', '_blank'); if (!w) return toast('Libere a janela de impressão no navegador', true);
    const v = (x, f) => { const r = f(x); return typeof r === 'number' ? String(r).replace('.', ',') : r; };
    w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Fechamento de ${nomeMes(mes)}</title><style>@page{size:A4 portrait;margin:10mm}body{font:11px Arial,sans-serif;color:#111}h1{font-size:17px;margin:0 0 2px}section{border:1px solid #bbb;border-radius:6px;padding:8px 10px;margin-top:8px;break-inside:avoid}h2{font-size:13px;margin:0 0 5px}dl{display:grid;grid-template-columns:repeat(4,1fr);gap:4px 10px;margin:0}dt{color:#555;font-size:9.5px}dd{margin:0;font-weight:bold}</style></head><body><h1>Fechamento de ${nomeMes(mes).toLowerCase()}</h1><div>Floricultura Laços Eternos</div>${dados().map(x => `<section><h2>${esc(x.nome)}</h2><dl>${COLS.filter(([t]) => t !== 'Colaboradora').map(([t, f]) => `<div><dt>${t}</dt><dd>${esc(String(v(x, f))) || '–'}</dd></div>`).join('')}</dl></section>`).join('')}<script>onload=()=>setTimeout(()=>print(),300)</script></body></html>`); w.document.close();
  };
}
export const podeVerFechamento = veRH;
