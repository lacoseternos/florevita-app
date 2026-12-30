// ── 📅 ESCALA, FALTAS E BENEFÍCIOS (Marcia 30/dez/2026) ──────
// Equipe: vê escala, almoço e suporte. Gerência: altera. Contadora: só consulta.
import { S } from '../state.js';
import { GET, PUT, DELETE } from '../services/api.js';
import { toast } from '../utils/helpers.js';
import { $c, esc } from '../utils/formatters.js';
import { getColabs } from '../services/auth.js';
import {
  DOW, HORA, beneficios, carregarEscala, dBR, diaSem, diasDoMes, escalaDoMes, faltasParaConfirmar, fmtH, hCurta, hojeMa,
  idsDaEscala, mesAtual, nomeMes, previsto, pontosDe, resumoEscala, somaMes, trocaProvavel,
} from '../utils/escala.js';

const papel = () => `${S.user?.cargo || ''} ${S.user?.role || ''}`.toLowerCase();
const podeEditar = () => /admin|gerente/.test(papel());
export const veRH = () => /admin|gerente|contador/.test(papel());
const render = () => import('../main.js').then(m => m.render()).catch(() => {});
const est = S._esc = S._esc || { mes: '', aba: 'cal', pessoa: null };
const COR = { '06': '#CFE6DD;color:#1F5A4C', '07': '#DDEFD4;color:#33592F', '08': '#FBEFD7;color:#7A5A1D', '09': '#EFE7F3;color:#66488A', 10: '#E2ECF5;color:#2F5076' };
const TIPO = { falta: ['Falta sem justificativa', '#FEE2E2;color:#991B1B'], justificada: ['Falta justificada', '#E0F2FE;color:#075985'], dispensada: ['Dispensada, sem desconto', '#F1F5F9;color:#334155'] };
let _erro = '';

function garantir(mes, forcar) {
  if (!forcar && escalaDoMes(mes) && Date.now() - escalaDoMes(mes)._em < 120000) return;
  if (_erro && !forcar && Date.now() - garantir._em < 20000) return;
  garantir._em = Date.now();
  carregarEscala(mes, forcar).then(() => { _erro = ''; render(); }).catch(e => { _erro = e.message || 'Não consegui carregar a escala'; render(); });
}
const recarregar = async () => { await carregarEscala(est.mes, true); render(); };
const salvar = async (f, ok) => { try { await f(); await recarregar(); if (ok) toast(ok); return true; } catch (e) { toast('❌ ' + (e.message || 'Não consegui salvar'), true); return false; } };

// Aviso no menu: faltas deste mês e do anterior esperando confirmação.
let _avisoEm = 0;
export function pendenciasEscala() {
  if (!podeEditar()) return 0;
  const ms = [mesAtual(), somaMes(mesAtual(), -1)];
  if (Date.now() - _avisoEm > 30 * 60000) { _avisoEm = Date.now(); Promise.all(ms.map(m => carregarEscala(m))).then(render).catch(() => {}); }
  return ms.reduce((t, m) => t + faltasParaConfirmar(escalaDoMes(m)).length, 0);
}

export function navMes() {
  est.mes = est.mes || mesAtual();
  return `<div style="display:flex;align-items:center;gap:6px;"><button type="button" class="btn btn-ghost btn-sm" data-esc-mes="-1" aria-label="Mês anterior">‹</button><b style="min-width:150px;text-align:center;font-size:15px;color:#1E293B;">${nomeMes(est.mes)}</b><button type="button" class="btn btn-ghost btn-sm" data-esc-mes="1" aria-label="Próximo mês">›</button></div>`;
}

const celula = (doc, id, dia, pts, grande) => {
  const p = previsto(doc, id, dia), sit = doc.situacoes?.[id]?.[dia], pt = pts?.get(p.data);
  let txt = '–', cor = '#F1EFEA;color:#8A867C', dica = 'Fechado';
  if (p.t === 'fechado') dica = 'Fechado' + (p.motivo ? ': ' + p.motivo : '');
  if (p.t === 'vazio') { txt = ''; cor = '#fff;color:#94A3B8'; dica = 'Sem horário definido'; }
  if (p.t === 'folga') { txt = grande ? 'Folga' : 'F'; cor = '#FBE1D9;color:#9A4430'; dica = 'Folga'; }
  if (p.t === 'ferias') { txt = grande ? 'Férias' : 'FÉR'; cor = '#FCE4CE;color:#8A4F1F'; dica = 'Férias'; }
  if (p.t === 'trabalho') { txt = grande ? `${p.entrada}<br>às ${p.saida}` : hCurta(p.entrada); cor = COR[p.entrada.slice(0, 2)] || '#E2E8F0;color:#334155'; dica = `${p.entrada} às ${p.saida}`; }
  let marca = '';
  if (sit) { marca = sit.tipo === 'falta' ? 'Falta' : sit.tipo === 'justificada' ? 'Just.' : 'Disp.'; dica += ' · ' + TIPO[sit.tipo][0]; if (sit.tipo === 'falta') cor = '#DC2626;color:#fff'; if (sit.tipo === 'justificada') cor = '#0369A1;color:#fff'; if (!grande && sit.tipo !== 'dispensada') txt = marca === 'Falta' ? 'FT' : 'FJ'; }
  else if (doc.situacoes && p.t === 'trabalho' && !pt && p.data < hojeMa()) { marca = 'Sem ponto'; dica += ' · sem ponto, falta confirmar'; if (!grande) txt = '?'; cor = '#FEF3C7;color:#92400E;box-shadow:inset 0 0 0 2px #F59E0B'; }
  else if (p.t === 'folga' && pt) { dica += ' · trabalhou neste dia'; if (!grande) txt = 'F•'; marca = 'Trabalhou'; }
  return { txt, cor, marca, dica: `${doc.pessoas[id].nome}, ${dBR(p.data)}: ${dica}` };
};

function calendarioGeral(doc, ids) {
  const dias = diasDoMes(doc.mes), hoje = hojeMa(), ed = podeEditar();
  let un = null;
  return `<div class="esc-rola"><table class="esc-cal"><thead><tr><th class="esc-nome">Colaboradora</th><th>Dias</th><th>Horas</th>${dias.map(d => {
    const data = `${doc.mes}-${d}`, w = diaSem(data), f = doc.fechados[d];
    return `<th style="${data === hoje ? 'background:#9F1239;color:#fff;' : f ? 'background:#ECE7F3;' : w === 0 ? 'background:#ECEAE3;' : ''}" title="${esc(f ? (f.tipo === 'curto' ? `Horário reduzido, ${f.entrada} às ${f.saida}` : 'Fechado') + (f.motivo ? ': ' + f.motivo : '') : '')}">${ed ? `<button type="button" class="esc-dia" data-esc-dia="${d}">` : ''}<b>${Number(d)}</b><small>${DOW[w][0]}</small>${ed ? '</button>' : ''}</th>`;
  }).join('')}</tr></thead><tbody>${ids.map(id => {
    const p = doc.pessoas[id], r = resumoEscala(doc, id), pts = doc.pontos ? pontosDe(doc, id) : null;
    const grupo = p.unidade !== un ? `<tr><td class="esc-grupo" colspan="${dias.length + 3}">${/Aleixo/.test(un = p.unidade) ? '🏪 Loja Novo Aleixo' : '📦 ' + esc(un || 'CDLE')}</td></tr>` : '';
    return grupo + `<tr><td class="esc-nome"><button type="button" data-esc-ver="${id}" class="esc-link">${esc(p.nome)}</button><small>${esc(p.setor)}</small></td><td><b>${r.escalados}</b></td><td>${fmtH(r.minEsperado)}</td>${dias.map(d => {
      const c = celula(doc, id, d, pts);
      return `<td><${ed ? `button type="button" data-esc-cel="${id}|${d}"` : 'span'} class="esc-c" style="background:${c.cor}" title="${esc(c.dica)}">${c.txt}</${ed ? 'button' : 'span'}></td>`;
    }).join('')}</tr>`;
  }).join('')}</tbody></table></div>`;
}

function calendarioDeUma(doc, id) {
  const dias = diasDoMes(doc.mes), pts = doc.pontos ? pontosDe(doc, id) : null, ed = podeEditar();
  return `<div class="esc-uma">${DOW.map(w => `<div class="esc-w">${w}</div>`).join('')}${'<div></div>'.repeat(diaSem(`${doc.mes}-01`))}${dias.map(d => {
    const c = celula(doc, id, d, pts, true), hoje = `${doc.mes}-${d}` === hojeMa();
    return `<${ed ? `button type="button" data-esc-cel="${id}|${d}"` : 'div'} class="esc-g" style="background:${c.cor};${hoje ? 'outline:3px solid #9F1239;' : ''}" title="${esc(c.dica)}"><b>${Number(d)}</b><span>${c.txt}</span>${c.marca ? `<small>${c.marca}</small>` : ''}</${ed ? 'button' : 'div'}>`;
  }).join('')}</div>`;
}

function resumoTabela(doc, ids) {
  const rh = !!doc.situacoes, th = (t) => `<th style="text-align:right;">${t}</th>`, td = (v, cor) => `<td style="text-align:right;font-weight:700;${cor ? 'color:' + cor : ''}">${v}</td>`;
  const l = ids.map(id => ({ id, p: doc.pessoas[id], r: resumoEscala(doc, id) })), s = (f) => l.reduce((t, x) => t + f(x.r), 0);
  const linha = (n, r) => `<td><b>${n}</b></td>${td(r.escalados)}${td(fmtH(r.minEsperado))}${td(r.folgas)}${td(r.ferias || '–')}${rh ? td(r.trabalhados, '#15803D') + td(fmtH(r.minFeito), '#15803D') + td(r.nf || '–', r.nf ? '#B91C1C' : '') + td(r.nj || '–', r.nj ? '#0369A1' : '') : ''}`;
  const n = (r) => ({ ...r, nf: r.faltas.length, nj: r.justificadas.length });
  return `<div class="card" style="margin-top:12px;"><div class="card-title">Total do mês</div><div class="tw"><table><thead><tr><th>Colaboradora</th>${th('Dias')}${th('Horas esperadas')}${th('Folgas')}${th('Férias')}${rh ? th('Trabalhou') + th('Horas feitas') + th('Faltas') + th('Justificadas') : ''}</tr></thead><tbody>${l.map(x => `<tr>${linha(esc(x.p.nome), n(x.r))}</tr>`).join('')}${l.length > 1 ? `<tr style="background:#FAFAFA;">${linha('Total', { escalados: s(r => r.escalados), minEsperado: s(r => r.minEsperado), folgas: s(r => r.folgas), ferias: s(r => r.ferias), trabalhados: s(r => r.trabalhados), minFeito: s(r => r.minFeito), nf: s(r => r.faltas.length), nj: s(r => r.justificadas.length) })}</tr>` : ''}</tbody></table></div></div>`;
}

function abaCalendario(doc) {
  const todos = idsDaEscala(doc), meus = [S.user?.colabId, S.user?._id, S.user?.id, S.user?.backendId].map(v => String(v || '').replace(/^cb_api_/, '')), nm = (v) => String(v || '').trim().toLowerCase();
  const meu = todos.find(i => meus.includes(i)) || todos.find(i => nm(doc.pessoas[i].nome) === nm(S.user?.name));
  if (est.pessoa === null) est.pessoa = !veRH() && meu ? meu : '';
  const ids = est.pessoa && todos.includes(est.pessoa) ? [est.pessoa] : todos, uma = ids.length === 1 && est.pessoa;
  const avisos = Object.entries(doc.fechados).sort().map(([d, f]) => `<span class="esc-aviso">${d}/${doc.mes.slice(5)} ${f.tipo === 'curto' ? `${hCurta(f.entrada)} às ${hCurta(f.saida)}` : 'fechado'}${f.motivo ? ' · ' + esc(f.motivo) : ''}${f.bonusMes && doc.situacoes ? ' · bônus' : ''}</span>`).join('');
  return `<div class="card"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px;">
      <select class="fi" id="esc-pessoa" aria-label="Colaboradora" style="width:auto;min-width:190px;"><option value="">Todas as colaboradoras</option>${todos.map(id => `<option value="${id}" ${est.pessoa === id ? 'selected' : ''}>${esc(doc.pessoas[id].nome)}</option>`).join('')}</select>
      <span style="flex:1;"></span>${podeEditar() ? `<button type="button" class="btn btn-ghost btn-sm" id="esc-add">+ Colocar pessoa na escala</button>${uma ? `<button type="button" class="btn btn-ghost btn-sm" id="esc-tirar" style="color:var(--red);">Tirar deste mês</button>` : ''}` : ''}</div>
    ${avisos ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">${avisos}</div>` : ''}
    ${!todos.length ? `<div style="text-align:center;padding:26px;color:#64748B;font-size:13px;">Este mês ainda não tem escala.${podeEditar() ? '<br><button type="button" class="btn btn-primary btn-sm" id="esc-copiar" style="margin-top:10px;">Repetir a escala do mês anterior</button>' : ''}</div>` : uma ? calendarioDeUma(doc, ids[0]) : calendarioGeral(doc, ids)}
    ${todos.length ? `<div style="font-size:12px;color:#64748B;margin-top:10px;">O número é a hora de entrada. F = folga · FÉR = férias · – = fechado${doc.situacoes ? ' · ? = sem ponto, falta confirmar · FT = falta · FJ = falta justificada · F• = trabalhou na folga' : ''}.${podeEditar() ? ' Clique em um dia para mudar.' : ''}</div>` : ''}</div>
  ${todos.length ? resumoTabela(doc, ids) : ''}`;
}

// ── Almoço e suporte ─────────────────────────────────────────
const SEMANA = [1, 2, 3, 4, 5, 6, 0], DIA_LONGO = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const FAIXAS = ['11:00-12:00', '12:00-13:00', '13:00-14:00'];
const pessoas = (l) => (l || []).map(n => `<span style="display:inline-block;background:#FDF2F4;color:#9F1239;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600;margin:2px;">${esc(n)}</span>`).join('') || '<span style="color:#94A3B8;font-size:12px;">–</span>';
function abaAlmoco(doc) {
  const alm = doc.almoco || Object.fromEntries(FAIXAS.map(f => [f, {}])), fx = Object.keys(alm).sort(), ed = podeEditar(), sup = doc.suporte || {};
  const nada = !doc.almoco && !doc.suporte;
  const cel = (tipo, w, f, l) => ed ? `<button type="button" class="esc-ed" data-esc-quadro="${tipo}|${w}|${f}" aria-label="Mudar ${tipo === 'alm' ? 'almoço' : 'suporte'} de ${DIA_LONGO[w]}">${pessoas(l)}</button>` : pessoas(l);
  return `${nada ? `<div class="card" style="font-size:13px;color:#64748B;">${ed ? 'Clique em um quadro para escolher quem fica em cada horário.' : 'A escala de almoço e de suporte ainda não foi preenchida.'}</div>` : ''}
  ${nada && !ed ? '' : `<div class="card"><div class="card-title">🍽️ Almoço</div><div class="tw"><table><thead><tr><th>Dia</th>${fx.map(f => `<th>${f.split('-').map(hCurta).join(' às ')}</th>`).join('')}</tr></thead><tbody>${SEMANA.slice(0, 6).map(w => `<tr><td><b>${DIA_LONGO[w]}</b></td>${fx.map(f => `<td>${cel('alm', w, f, alm[f]?.[w])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
  <div class="card" style="margin-top:12px;"><div class="card-title">🙋 Suporte: quem fica</div><div class="tw"><table><tbody>${SEMANA.map(w => `<tr><td style="width:120px;"><b>${DIA_LONGO[w]}</b></td><td>${cel('sup', w, '', sup[w])}</td></tr>`).join('')}</tbody></table></div></div>`}`;
}

// ── Faltas ───────────────────────────────────────────────────
function abaFaltas(doc) {
  const conf = faltasParaConfirmar(doc), ed = podeEditar();
  const reg = idsDaEscala(doc).flatMap(id => Object.entries(doc.situacoes[id] || {}).map(([d, s]) => ({ id, data: `${doc.mes}-${d}`, ...s }))).filter(s => TIPO[s.tipo]).sort((a, b) => a.data.localeCompare(b.data));
  const fora = idsDaEscala(doc).flatMap(id => resumoEscala(doc, id).foraDaEscala.filter(x => x.t === 'folga').map(x => ({ id, ...x })));
  const quando = (d) => `${dBR(d)} ${DOW[diaSem(d)].toLowerCase()}`;
  return `<div class="card" style="${conf.length ? 'border:2px solid #FCD34D;background:#FFFBEB;' : ''}"><div class="card-title">${conf.length ? `Faltou mesmo? ${conf.length} dia(s) para confirmar` : '✅ Nenhuma falta para confirmar'}</div>
    ${conf.length ? `<div style="font-size:12.5px;color:#64748B;margin-bottom:8px;">Estava na escala e não tem ponto. Nada é descontado antes de você confirmar.</div><div class="tw"><table><tbody>${conf.map(x => { const t = trocaProvavel(doc, x.id, x.data); return `<tr><td><b>${esc(x.nome)}</b></td><td>${quando(x.data)}</td><td style="font-size:12.5px;color:#64748B;">Entrada ${x.entrada}${t ? `<br><b style="color:#92400E;">Trabalhou na folga de ${quando(t)}. Deve ser troca.</b>` : ''}</td><td style="text-align:right;">${ed ? `<button type="button" class="btn btn-primary btn-sm" data-esc-falta="${x.id}|${x.data}|${t}">O que aconteceu?</button>` : 'Aguardando a gerência'}</td></tr>`; }).join('')}</tbody></table></div>` : ''}
    ${ed ? '<button type="button" class="btn btn-ghost btn-sm" id="esc-falta-nova" style="margin-top:10px;">+ Registrar falta ou atestado</button>' : ''}</div>
  <div class="card" style="margin-top:12px;"><div class="card-title">Registradas no mês</div>${reg.length ? `<div class="tw"><table><thead><tr><th>Colaboradora</th><th>Dia</th><th>Situação</th><th>Observação</th><th>Atestado</th><th></th></tr></thead><tbody>${reg.map(s => `<tr><td><b>${esc(doc.pessoas[s.id]?.nome)}</b></td><td>${quando(s.data)}</td><td><span style="background:${TIPO[s.tipo][1]};border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;white-space:nowrap;">${TIPO[s.tipo][0]}</span><div style="font-size:11.5px;color:#64748B;margin-top:2px;">${s.tipo === 'falta' ? 'Será descontada' : 'Sem desconto'}</div></td><td style="font-size:12.5px;">${esc(s.obs) || '–'}</td><td>${s.anexoId ? `<button type="button" class="btn btn-ghost btn-xs" data-esc-anexo="${esc(s.anexoId)}">📎 Abrir</button>` : s.tipo === 'justificada' ? '<span style="font-size:12px;color:#B45309;">Sem anexo</span>' : '–'}</td><td style="text-align:right;">${ed ? `<button type="button" class="btn btn-ghost btn-xs" data-esc-falta="${s.id}|${s.data}|">Alterar</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div style="font-size:13px;color:#64748B;">Nenhuma falta registrada.</div>'}</div>
  ${fora.length ? `<div class="card" style="margin-top:12px;"><div class="card-title">Trabalharam em dia de folga</div><div style="font-size:13px;line-height:1.8;">${fora.map(x => `<b>${esc(doc.pessoas[x.id].nome)}</b>, ${quando(x.data)}${(S._rhExtras || []).some(e => String(e.colabKey).replace(/^cb_api_/, '') === x.id && e.data === x.data && e.tipo === 'folga') ? ' · folga comprada' : ''}`).join('<br>')}</div></div>` : ''}`;
}

// ── Passes e almoços ─────────────────────────────────────────
function abaBeneficios(doc) {
  const ids = idsDaEscala(doc), l = ids.map(id => ({ p: doc.pessoas[id], b: beneficios(doc, id) })), ed = podeEditar(), s = (k) => l.reduce((t, x) => t + (typeof x.b[k] === 'number' ? x.b[k] : x.b[k].length), 0);
  const td = (v, e = '') => `<td style="text-align:right;${e}">${v}</td>`, r$ = (v, base) => base ? $c(v) : '–';
  const linha = (n, d, bp, pp, vp, sb, ba, al, va) => `<td><b>${n}</b></td>${td(d)}${td(bp ? '−' + bp : '–', 'color:#15803D;')}${td(`<b>${pp}</b>`)}${td(r$(vp, doc.valorPasse))}${td(sb, 'border-left:1px solid #E2E8F0;')}${td(ba ? '−' + ba : '–', 'color:#15803D;')}${td(`<b>${al}</b>`)}${td(r$(va, doc.valorAlmoco))}${td(doc.valorPasse || doc.valorAlmoco ? `<b>${$c(vp + va)}</b>` : '–')}`;
  return `<div class="card"><div style="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;">
      ${[['valorPasse', 'Passe por dia (R$)'], ['valorAlmoco', 'Almoço de sábado (R$)']].map(([k, t]) => `<div><label class="fl" for="esc-${k}">${t}</label><input class="fi" id="esc-${k}" type="number" min="0" step="0.01" value="${doc[k] || ''}" placeholder="0,00" style="width:150px;" ${ed ? '' : 'disabled'}/></div>`).join('')}
      ${ed ? '<button type="button" class="btn btn-primary btn-sm" id="esc-valores">Salvar valores</button>' : ''}</div>
    ${(doc.bonus || []).length ? `<div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:10px;padding:9px 12px;margin-top:12px;font-size:12.5px;color:#166534;">Bônus deste mês, já pago antes: ${doc.bonus.map(b => `<b>${dBR(b.data)}</b>${b.motivo ? ' (' + esc(b.motivo) + ')' : ''}`).join(' e ')}. Desconta só de quem ia trabalhar nesses dias.</div>` : ''}</div>
  <div class="card" style="margin-top:12px;"><div class="card-title">A pagar em ${nomeMes(doc.mes).toLowerCase()}</div>${ids.length ? `<div class="tw"><table><thead><tr><th>Colaboradora</th>${['Dias', 'Bônus', 'Passes', 'Valor', 'Sábados', 'Bônus', 'Almoços', 'Valor', 'Total'].map(t => `<th style="text-align:right;">${t}</th>`).join('')}</tr></thead><tbody>${l.map(({ p, b }) => `<tr>${linha(esc(p.nome), b.dias, b.bonus.length, b.passes, b.vPasses, b.sabados, b.bonusAlmoco.length, b.almocos, b.vAlmocos)}</tr>`).join('')}<tr style="background:#FAFAFA;">${linha('Total', s('dias'), s('bonus'), s('passes'), s('vPasses'), s('sabados'), s('bonusAlmoco'), s('almocos'), s('vAlmocos'))}</tr></tbody></table></div>` : 'Este mês ainda não tem escala.'}</div>`;
}

const CSS = `<style>
.esc-rola{overflow-x:auto;border:1px solid #ECE7DC;border-radius:10px;}
.esc-cal{border-collapse:separate;border-spacing:0;font-size:11.5px;width:100%;}
.esc-cal th{background:#FAF6EF;color:#41603F;padding:5px 2px;text-align:center;border-bottom:1px solid #DED8CC;font-size:11px;text-transform:none;letter-spacing:0;}
.esc-cal th small,.esc-cal td.esc-nome small{display:block;font-size:10px;font-weight:500;color:inherit;opacity:.75;}
.esc-cal td{padding:1px;text-align:center;border-bottom:1px solid #F5F1E8;white-space:nowrap;}
.esc-cal .esc-nome{position:sticky;left:0;z-index:1;background:#fff;text-align:left;padding:5px 9px;min-width:122px;border-right:1px solid #DED8CC;}
.esc-cal th.esc-nome{background:#FAF6EF;}
.esc-cal td.esc-grupo{background:#2F4A2E;color:#fff;text-align:left;padding:5px 10px;font-weight:700;}
.esc-link,.esc-dia{background:none;border:none;padding:0;font:inherit;color:inherit;cursor:pointer;}
.esc-link{font-weight:700;font-size:12.5px;color:#1E293B;} .esc-dia{width:100%;}
.esc-c{display:block;width:100%;min-width:29px;border:none;border-radius:5px;padding:7px 1px;font:inherit;font-weight:700;} button.esc-c,button.esc-g{cursor:pointer;}
.esc-c:hover,.esc-g:hover{filter:brightness(.95);}
.esc-uma{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;} .esc-w{text-align:center;font-size:11.5px;color:#64748B;font-weight:700;}
.esc-g{border:none;border-radius:9px;min-height:72px;padding:6px;display:flex;flex-direction:column;align-items:flex-start;gap:2px;font:inherit;text-align:left;font-size:12px;} .esc-g b{font-size:12px;opacity:.75;} .esc-g span{font-weight:700;line-height:1.25;} .esc-g small{font-size:10.5px;font-weight:700;}
.esc-aviso{background:#ECE7F3;color:#5B4A78;border-radius:999px;padding:4px 11px;font-size:12px;font-weight:600;}
.esc-ed{background:none;border:1px dashed #CBD5E1;border-radius:9px;padding:4px 7px;min-height:34px;width:100%;text-align:left;cursor:pointer;}
@media(max-width:640px){.esc-g{min-height:60px;padding:4px;font-size:10.5px;}.esc-g small{font-size:9.5px;}}
</style>`;

export function renderEscala() {
  est.mes = est.mes || mesAtual(); garantir(est.mes);
  const doc = escalaDoMes(est.mes), rh = veRH();
  if (!rh && !['cal', 'alm'].includes(est.aba)) est.aba = 'cal';
  const n = doc ? faltasParaConfirmar(doc).length : 0;
  const abas = [['cal', '📅 Calendário'], ['alm', '🍽️ Almoço e suporte'], ...(rh ? [['fal', `⚠️ Faltas${n ? ` (${n})` : ''}`], ['ben', '🚌 Passes e almoços']] : [])];
  return `${CSS}<div style="display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;justify-content:space-between;margin-bottom:12px;">${navMes()}
    <div style="display:flex;flex-wrap:wrap;gap:6px;">${abas.map(([k, t]) => `<button type="button" class="btn ${est.aba === k ? 'btn-primary' : 'btn-ghost'} btn-sm" data-esc-aba="${k}">${t}</button>`).join('')}</div></div>
  ${!doc ? `<div class="card" style="text-align:center;padding:34px;color:#64748B;">${_erro ? '⚠️ ' + esc(_erro) + '<br><button type="button" class="btn btn-ghost btn-sm" id="esc-tentar" style="margin-top:10px;">Tentar de novo</button>' : 'Carregando a escala…'}</div>`
    : est.aba === 'alm' ? abaAlmoco(doc) : est.aba === 'fal' ? abaFaltas(doc) : est.aba === 'ben' ? abaBeneficios(doc) : abaCalendario(doc)}`;
}

// ── JANELAS ──────────────────────────────────────────────────
function janela(titulo, corpo, aoSalvar, { salvar: txt = 'Salvar', extra = '' } = {}) {
  document.getElementById('esc-jan')?.remove();
  const j = document.createElement('div'); j.id = 'esc-jan';
  j.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px;';
  j.innerHTML = `<div role="dialog" aria-modal="true" aria-label="${esc(titulo)}" style="background:#fff;border-radius:16px;padding:18px;width:100%;max-width:460px;max-height:92vh;overflow:auto;"><div style="font-family:'Playfair Display',serif;font-size:18px;color:#1E293B;margin-bottom:12px;">${esc(titulo)}</div>${corpo}<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap;">${extra}<span style="flex:1;"></span><button type="button" class="btn btn-ghost" data-x>Cancelar</button><button type="button" class="btn btn-primary" data-ok>${txt}</button></div></div>`;
  document.body.appendChild(j);
  const q = (s) => j.querySelector(s), fechar = () => { j.remove(); document.removeEventListener('keydown', tecla); };
  const tecla = (e) => { if (e.key === 'Escape') fechar(); };
  document.addEventListener('keydown', tecla); q('[data-x]').onclick = fechar; j.onmousedown = (e) => { if (e.target === j) fechar(); };
  q('[data-ok]').onclick = async () => { const b = q('[data-ok]'); b.disabled = true; try { if (await aoSalvar(q) !== false) fechar(); } finally { b.disabled = false; } };
  return { q, fechar };
}
const optsHora = (v) => ['06:00', '07:00', '08:00', '09:00', '10:00'].concat(HORA.test(v) && !/^(06|07|08|09|10):00$/.test(v) ? [v] : []).map(h => `<option value="${h}" ${v === h ? 'selected' : ''}>Trabalha, entra ${hCurta(h)}</option>`).join('') + `<option value="F" ${v === 'F' ? 'selected' : ''}>Folga</option><option value="FER" ${v === 'FER' ? 'selected' : ''}>Férias</option>`;

function mudarDia(id, dia) {
  const doc = escalaDoMes(est.mes), v = doc.pessoas[id].dias?.[dia] || '', data = `${est.mes}-${dia}`;
  const passado = data <= hojeMa() && previsto(doc, id, dia).t === 'trabalho';
  const j = janela(`${doc.pessoas[id].nome}, ${dBR(data)} (${DIA_LONGO[diaSem(data)].toLowerCase()})`, `<label class="fl" for="ej-v">Neste dia</label><select class="fi" id="ej-v">${optsHora(v)}<option value="" ${v ? '' : 'selected'}>Sem horário</option></select>
    <label class="fl" for="ej-ate" style="margin-top:10px;">Repetir até (opcional, para férias)</label><input type="date" class="fi" id="ej-ate" min="${data}" max="${est.mes}-${diasDoMes(est.mes).at(-1)}"/>`,
  async (q) => {
    const valor = q('#ej-v').value, ate = q('#ej-ate').value || data;
    const dias = { ...doc.pessoas[id].dias };
    for (const d of diasDoMes(est.mes)) { const x = `${est.mes}-${d}`; if (x >= data && x <= ate && (x === data || (diaSem(x) !== 0 && !(valor === 'FER' && dias[d] === 'F')))) { if (valor) dias[d] = valor; else delete dias[d]; } }
    return salvar(() => ate === data ? PUT(`/escala/${est.mes}/dia`, { colabId: id, dia, valor }) : PUT(`/escala/${est.mes}/pessoas`, { pessoas: { [id]: { ...doc.pessoas[id], dias } } }), '✅ Escala atualizada');
  }, { extra: passado ? '<button type="button" class="btn btn-ghost" data-falta style="color:#B91C1C;">Registrar falta</button>' : '' });
  const b = j.q('[data-falta]'); if (b) b.onclick = () => { j.fechar(); registrarFalta(id, data); };
}

function mudarFechado(dia) {
  const f = escalaDoMes(est.mes).fechados[dia] || {}, data = `${est.mes}-${dia}`, prox = somaMes(est.mes, 1);
  const j = janela(`Loja em ${dBR(data)}`, `<label class="fl" for="ej-t">Como a loja funciona</label><select class="fi" id="ej-t"><option value="">Normal</option><option value="fechado" ${f.tipo === 'fechado' ? 'selected' : ''}>Fechada</option><option value="curto" ${f.tipo === 'curto' ? 'selected' : ''}>Horário reduzido</option></select>
    <div id="ej-det"><label class="fl" for="ej-m" style="margin-top:10px;">Motivo</label><input class="fi" id="ej-m" maxlength="80" value="${esc(f.motivo || '')}" placeholder="Ex.: feriado"/></div>
    <div id="ej-h" style="margin-top:10px;"><label class="fl">Horário</label><div style="display:flex;gap:8px;align-items:center;"><input type="time" class="fi" id="ej-e" aria-label="Entrada" value="${f.entrada || '07:00'}"/> às <input type="time" class="fi" id="ej-s" aria-label="Saída" value="${f.saida || '12:00'}"/></div></div>
    <div id="ej-b" style="margin-top:10px;"><label class="fl" for="ej-bonus">Passe e almoço deste dia</label><select class="fi" id="ej-bonus"><option value="">Não foram pagos</option>${[est.mes, prox, ...(f.bonusMes && ![est.mes, prox].includes(f.bonusMes) ? [f.bonusMes] : [])].map(m => `<option value="${m}" ${f.bonusMes === m ? 'selected' : ''}>Já pagos: bônus em ${nomeMes(m).toLowerCase()}</option>`).join('')}</select></div>`,
  (q) => salvar(() => PUT(`/escala/${est.mes}/fechado`, { dia, tipo: q('#ej-t').value, motivo: q('#ej-m').value, entrada: q('#ej-e').value, saida: q('#ej-s').value, bonusMes: q('#ej-bonus').value }), '✅ Dia atualizado'));
  const ver = () => { const t = j.q('#ej-t').value; j.q('#ej-det').hidden = !t; j.q('#ej-h').hidden = t !== 'curto'; j.q('#ej-b').hidden = t !== 'fechado'; }; j.q('#ej-t').onchange = ver; ver();
}

// Foto vira JPEG menor; PDF vai como está.
async function lerAnexo(file) {
  const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
  if (file.type === 'application/pdf') { if (file.size > 5 * 1024 * 1024) throw new Error('PDF grande demais (máximo 5 MB)'); return { nome: file.name, mime: file.type, arquivo: await b64(file) }; }
  let im; try { im = await createImageBitmap(file); } catch (_) { throw new Error('Anexe uma foto ou um PDF'); }
  const e = Math.min(1, 1800 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = im.width * e; c.height = im.height * e;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
  return { nome: file.name, mime: 'image/jpeg', arquivo: c.toDataURL('image/jpeg', .82).split(',')[1] };
}

function registrarFalta(id, data, troca) {
  const doc = escalaDoMes(est.mes), at = id ? doc.situacoes?.[id]?.[data?.slice(8)] : null, tipo = at?.tipo || (troca ? 'troca' : '');
  const op = [['justificada', 'Falta justificada', 'Com atestado ou outro comprovante. Não desconta.'], ['falta', 'Falta sem justificativa', 'Será descontada no fechamento.'], ['dispensada', 'Dispensada pela loja', 'Não desconta.'], ['troca', 'Trocou o dia', 'Trabalhou em outro dia no lugar.'], ['folga', 'Era dia de folga', 'A escala será corrigida para folga.']];
  const j = janela(id ? `${doc.pessoas[id].nome}, ${dBR(data)}` : 'Registrar falta ou atestado', `
    ${id ? '' : `<label class="fl" for="ej-p">Colaboradora</label><select class="fi" id="ej-p"><option value="">Escolha…</option>${idsDaEscala(doc).map(i => `<option value="${i}">${esc(doc.pessoas[i].nome)}</option>`).join('')}</select>`}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:${id ? 0 : 10}px 0 10px;"><div><label class="fl" for="ej-de">De</label><input type="date" class="fi" id="ej-de" value="${data || hojeMa()}" ${id ? 'disabled' : ''}/></div><div><label class="fl" for="ej-ate">Até</label><input type="date" class="fi" id="ej-ate" value="${data || hojeMa()}"/></div></div>
    <div role="radiogroup" aria-label="O que aconteceu" style="display:flex;flex-direction:column;gap:6px;">${op.map(([k, t, d]) => `<label style="display:flex;gap:9px;align-items:flex-start;border:1px solid #E2E8F0;border-radius:10px;padding:8px 11px;cursor:pointer;"><input type="radio" name="ej-tipo" value="${k}" ${tipo === k ? 'checked' : ''} style="margin-top:3px;"/><span style="font-size:13px;"><b>${t}</b><br><span style="color:#64748B;font-size:12px;">${d}</span></span></label>`).join('')}</div>
    <div id="ej-troca" style="margin-top:10px;"><label class="fl" for="ej-no">Trabalhou no dia</label><input type="date" class="fi" id="ej-no" value="${troca || ''}"/></div>
    <div id="ej-comp"><label class="fl" for="ej-arq" style="margin-top:10px;">Atestado ou comprovante (foto ou PDF)</label><input type="file" class="fi" id="ej-arq" accept="image/*,application/pdf"/>${at?.anexoId ? '<div style="font-size:12px;color:#15803D;margin-top:3px;">📎 Já tem um anexo. Escolha outro só se quiser trocar.</div>' : ''}</div>
    <label class="fl" for="ej-o" style="margin-top:10px;">Observação (opcional)</label><input class="fi" id="ej-o" maxlength="200" value="${esc(at?.obs || '')}"/>`,
  async (q) => {
    const quem = id || q('#ej-p').value, t = q('[name=ej-tipo]:checked')?.value, de = q('#ej-de').value, ate = q('#ej-ate').value || de;
    if (!quem) { toast('Escolha a colaboradora', true); return false; }
    if (!t) { toast('Escolha o que aconteceu', true); return false; }
    if (!de || ate < de) { toast('Confira as datas', true); return false; }
    const datas = []; for (let d = new Date(de + 'T12:00:00Z'); d.toISOString().slice(0, 10) <= ate && datas.length < 61; d.setUTCDate(d.getUTCDate() + 1)) datas.push(d.toISOString().slice(0, 10));
    if (datas.length > 60) { toast('Registre no máximo 60 dias por vez', true); return false; }
    try {
      const docs = {}; for (const m of new Set(datas.map(d => d.slice(0, 7)))) docs[m] = await carregarEscala(m);
      const dias = datas.filter(d => previsto(docs[d.slice(0, 7)], quem, d.slice(8)).t === 'trabalho'); // folga e fechado não contam
      if (!dias.length) { toast('Não estava na escala nesses dias', true); return false; }
      const no = q('#ej-no').value;
      if (t === 'troca' && (!no || dias.length > 1)) { toast(no ? 'Registre a troca um dia por vez' : 'Informe o dia trabalhado no lugar', true); return false; }
      const anexo = q('#ej-arq').files[0] && ['justificada', 'falta', 'dispensada'].includes(t) ? await lerAnexo(q('#ej-arq').files[0]) : undefined;
      return await salvar(async () => {
        if (t === 'troca' || t === 'folga') {
          if (t === 'troca') { const m = no.slice(0, 7), dn = await carregarEscala(m); if (!dn.pessoas[quem]) throw new Error('Esta pessoa não está na escala do mês da troca'); await PUT(`/escala/${m}/dia`, { colabId: quem, dia: no.slice(8), valor: docs[dias[0].slice(0, 7)].pessoas[quem].dias[dias[0].slice(8)] }); if (m !== est.mes) await carregarEscala(m, true); }
          for (const d of dias) await PUT(`/escala/${d.slice(0, 7)}/dia`, { colabId: quem, dia: d.slice(8), valor: 'F' });
          if (at) await PUT('/escala/situacao', { colabId: quem, datas: dias, tipo: '' });
        } else await PUT('/escala/situacao', { colabId: quem, datas: dias, tipo: t, obs: q('#ej-o').value, anexo, anexoId: at?.anexoId || '' }, { timeoutMs: 60000 });
        for (const m of Object.keys(docs)) if (m !== est.mes) await carregarEscala(m, true);
      }, `✅ Registrado${dias.length > 1 ? ` em ${dias.length} dias` : ''}`);
    } catch (e) { toast('❌ ' + (e.message || 'Não consegui registrar'), true); return false; }
  }, { extra: at ? '<button type="button" class="btn btn-ghost" data-desfaz style="color:#B91C1C;">Apagar registro</button>' : '' });
  const ver = () => { const t = j.q('[name=ej-tipo]:checked')?.value; j.q('#ej-troca').hidden = t !== 'troca'; j.q('#ej-comp').hidden = !['justificada', 'falta', 'dispensada'].includes(t); };
  j.q('[role=radiogroup]').onchange = ver; ver();
  const d = j.q('[data-desfaz]'); if (d) d.onclick = async () => { if (confirm('Apagar este registro? O dia volta para "confirmar" se não tiver ponto.') && await salvar(() => PUT('/escala/situacao', { colabId: id, datas: [data], tipo: '' }), 'Registro apagado')) j.fechar(); };
}

function novaPessoa() {
  const doc = escalaDoMes(est.mes), livres = getColabs().filter(c => c.active !== false && !/entregador|contador/i.test(c.cargo || '')).map(c => ({ id: String(c._id || c.backendId || '').replace(/^cb_api_/, ''), c })).filter(x => /^[0-9a-f]{24}$/i.test(x.id) && !doc.pessoas[x.id]).sort((a, b) => a.c.name.localeCompare(b.c.name));
  janela(`Colocar na escala de ${nomeMes(est.mes).toLowerCase()}`, `<label class="fl" for="ej-p">Colaboradora</label><select class="fi" id="ej-p"><option value="">Escolha…</option>${livres.map(x => `<option value="${x.id}">${esc(x.c.name)}</option>`).join('')}</select>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;"><div><label class="fl" for="ej-u">Unidade</label><select class="fi" id="ej-u"><option>CDLE</option><option>Loja Novo Aleixo</option></select></div><div><label class="fl" for="ej-i">A partir de</label><input type="date" class="fi" id="ej-i" value="${est.mes}-01" min="${est.mes}-01" max="${est.mes}-${diasDoMes(est.mes).at(-1)}"/></div></div>
    <label class="fl" style="margin-top:10px;">Semana normal</label><div style="display:grid;gap:6px;">${SEMANA.slice(0, 6).map(w => `<div style="display:grid;grid-template-columns:90px 1fr;align-items:center;gap:8px;font-size:13px;"><label for="ej-w${w}">${DIA_LONGO[w]}</label><select class="fi" id="ej-w${w}">${optsHora(w === 6 ? 'F' : '10:00')}</select></div>`).join('')}</div>`,
  (q) => {
    const x = livres.find(l => l.id === q('#ej-p').value); if (!x) { toast('Escolha a colaboradora', true); return false; }
    const dias = {}; for (const d of diasDoMes(est.mes)) { const data = `${est.mes}-${d}`, w = diaSem(data); if (w && data >= q('#ej-i').value) dias[d] = q('#ej-w' + w).value; }
    return salvar(() => PUT(`/escala/${est.mes}/pessoas`, { pessoas: { [x.id]: { nome: x.c.name, setor: x.c.cargo || '', unidade: q('#ej-u').value, ordem: q('#ej-u').value === 'CDLE' ? 9 : 20, dias } } }), `✅ ${x.c.name} entrou na escala`);
  });
}

// Mês novo: repete o padrão de cada dia da semana do mês anterior (o mais comum).
async function repetirMes() {
  await salvar(async () => {
    const ant = await carregarEscala(somaMes(est.mes, -1), true), ps = {};
    for (const id of idsDaEscala(ant)) {
      const cont = {}, ds = Object.entries(ant.pessoas[id].dias || {}); if (!ds.some(([d]) => Number(d) > 20)) continue; // já tinha saído
      for (const [d, v] of ds) if (v !== 'FER') { const w = diaSem(`${ant.mes}-${d}`); (cont[w] ??= {})[v] = (cont[w][v] || 0) + 1; }
      const dias = {}; for (const d of diasDoMes(est.mes)) { const w = diaSem(`${est.mes}-${d}`), m = Object.entries(cont[w] || {}).sort((a, b) => b[1] - a[1])[0]; if (m) dias[d] = m[0]; }
      ps[id] = { ...ant.pessoas[id], dias };
    }
    if (!Object.keys(ps).length) throw new Error('O mês anterior também não tem escala');
    await PUT(`/escala/${est.mes}/pessoas`, { pessoas: ps });
  }, '✅ Escala criada. Marque os feriados e as férias do mês.');
}

function mudarQuadro(tipo, w, f) {
  const doc = escalaDoMes(est.mes), alm = structuredClone(doc.almoco || Object.fromEntries(FAIXAS.map(x => [x, {}]))), sup = structuredClone(doc.suporte || {}), atual = (tipo === 'alm' ? alm[f]?.[w] : sup[w]) || [];
  const nomes = [...new Set([...idsDaEscala(doc).map(i => doc.pessoas[i].nome), ...atual])];
  janela(`${tipo === 'alm' ? 'Almoço ' + f.split('-').map(hCurta).join(' às ') : 'Suporte'}, ${DIA_LONGO[w].toLowerCase()}`, `<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">${nomes.map(n => `<label style="display:flex;gap:8px;align-items:center;font-size:13px;padding:6px 8px;border:1px solid #E2E8F0;border-radius:8px;cursor:pointer;"><input type="checkbox" value="${esc(n)}" ${atual.includes(n) ? 'checked' : ''}/>${esc(n)}</label>`).join('')}</div>`,
  (q) => {
    const l = [...q('[role=dialog]').querySelectorAll('input:checked')].map(x => x.value);
    if (tipo === 'alm') (alm[f] ??= {})[w] = l; else sup[w] = l;
    return salvar(() => PUT('/escala/config', tipo === 'alm' ? { almoco: alm } : { suporte: sup }), '✅ Salvo');
  });
}

export async function abrirAnexo(id) {
  const w = window.open('', '_blank');
  try {
    const a = await GET('/escala/anexos/' + id), b = Uint8Array.from(atob(a.arquivo), c => c.charCodeAt(0));
    const u = URL.createObjectURL(new Blob([b], { type: a.mime })); if (w) w.location = u; else window.location = u; setTimeout(() => URL.revokeObjectURL(u), 60000);
  } catch (e) { w?.close(); toast('❌ ' + (e.message || 'Não consegui abrir o atestado'), true); }
}

export function bindNavMes() {
  document.querySelectorAll('[data-esc-mes]').forEach(b => b.onclick = () => { est.mes = somaMes(est.mes, +b.dataset.escMes); render(); });
}
export function bindEscala() {
  const $ = (i) => document.getElementById(i), on = (i, f) => { const e = $(i); if (e) e.onclick = f; }, cada = (a, f) => document.querySelectorAll(`[${a}]`).forEach(b => b.onclick = () => f(b.getAttribute(a)));
  bindNavMes();
  cada('data-esc-aba', (k) => { est.aba = k; render(); });
  cada('data-esc-ver', (id) => { est.pessoa = id; render(); });
  cada('data-esc-cel', (v) => mudarDia(...v.split('|')));
  cada('data-esc-dia', mudarFechado);
  cada('data-esc-falta', (v) => registrarFalta(...v.split('|')));
  cada('data-esc-anexo', abrirAnexo);
  cada('data-esc-quadro', (v) => { const [t, w, f] = v.split('|'); mudarQuadro(t, +w, f); });
  on('esc-falta-nova', () => registrarFalta('', ''));
  on('esc-add', novaPessoa); on('esc-copiar', repetirMes); on('esc-tentar', () => garantir(est.mes, true));
  on('esc-tirar', () => { const n = escalaDoMes(est.mes).pessoas[est.pessoa]?.nome; if (confirm(`Tirar ${n} da escala de ${nomeMes(est.mes).toLowerCase()}? Os dias desta pessoa neste mês serão apagados.`)) salvar(async () => { await DELETE(`/escala/${est.mes}/pessoas/${est.pessoa}`); est.pessoa = ''; }, 'Pronto'); });
  on('esc-valores', () => salvar(() => PUT('/escala/config', { valorPasse: Number($('esc-valorPasse').value) || 0, valorAlmoco: Number($('esc-valorAlmoco').value) || 0 }), '✅ Valores salvos'));
  if ($('esc-pessoa')) $('esc-pessoa').onchange = (e) => { est.pessoa = e.target.value; render(); };
}
