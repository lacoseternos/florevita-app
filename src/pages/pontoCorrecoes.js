// ── PEDIDOS DE CORREÇÃO DO PONTO (Marcia 09/dez/2026) ─────────────────────────
// A colaboradora pede a correção de uma batida (hoje e até 3 dias atrás,
// motivo obrigatório). Admin ou gerente aprova/recusa (recusa com motivo).
// Gerente não decide o próprio pedido. O horário original nunca some: aparece
// riscado ao lado do corrigido, com o histórico no servidor.
import { S } from '../state.js';
import { GET, POST, DELETE } from '../services/api.js';
import { toast } from '../utils/helpers.js';
import { manausDateStr, manausTimeHM } from '../services/serverClock.js';
import { pontosParaConferir, erroNoHorario } from '../utils/pontoConferencia.js';

// Nomes claros pra não confundir "Saída" (fim do dia) com "Saída almoço"
// (Marcia 15/dez: as meninas não entendiam qual batida estavam corrigindo).
export const CAMPOS_PONTO = [
  { k: 'chegada',        l: 'Chegada',            i: '🌅', d: 'quando chegou na loja' },
  { k: 'saidaAlmoco',    l: 'Ida ao almoço',      i: '🍽️', d: 'quando saiu pro almoço' },
  { k: 'voltaAlmoco',    l: 'Volta do almoço',    i: '↩️', d: 'quando voltou do almoço' },
  { k: 'saidaIntervalo', l: 'Ida ao intervalo',   i: '☕', d: 'quando saiu pro intervalo' },
  { k: 'voltaIntervalo', l: 'Volta do intervalo', i: '↩️', d: 'quando voltou do intervalo' },
  { k: 'saida',          l: 'Saída (fim do dia)', i: '🏠', d: 'quando foi embora' },
];
const MOTIVOS = ['Esqueci de bater', 'Sistema ou celular com problema', 'Bati no horário errado', 'Saída a serviço da loja', 'Outro'];
const PRAZO_DIAS = 3;
const labelCampo = (k) => (CAMPOS_PONTO.find(c => c.k === k) || {}).l || k;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = (d) => new Date(d + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
function diaMenos(n) {
  const d = new Date(manausDateStr() + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
export function podePedirCorrecao(date) {
  return !!date && date <= manausDateStr() && date >= diaMenos(PRAZO_DIAS);
}

function _papel() {
  const u = S.user || {};
  const r = String(u.role || '').toLowerCase(), c = String(u.cargo || '').toLowerCase();
  const admin = ['admin', 'administrador'].includes(r) || ['admin', 'administrador'].includes(c);
  const gerente = ['gerente', 'manager'].includes(r) || ['gerente', 'manager'].includes(c);
  return { admin, gerente, gerencia: admin || gerente, meuId: String(u._id || u.id || '') };
}

// ── Carregar pedidos ──────────────────────────────────────────
let _carregando = null;
export function carregarCorrecoesPonto(forcar = false) {
  if (!S.token) return Promise.resolve();
  if (!forcar && S._pontoCorrEm && Date.now() - S._pontoCorrEm < 30000) return Promise.resolve();
  if (_carregando) return _carregando;
  S._pontoCorrEm = Date.now();
  _carregando = GET('/ponto/correcoes').then(lista => {
    if (!Array.isArray(lista)) return;
    const antes = JSON.stringify((S._pontoCorr || []).map(c => [c._id, c.status]));
    S._pontoCorr = lista;
    const p = _papel();
    S._pontoCorrPend = p.gerencia
      ? lista.filter(c => c.status === 'pendente' && (p.admin || c.userId !== p.meuId)).length
      : 0;
    if (antes !== JSON.stringify(lista.map(c => [c._id, c.status]))) _rerender();
  }).catch(() => {}).finally(() => { _carregando = null; });
  return _carregando;
}

let _rrT = null;
function _rerender() {
  clearTimeout(_rrT);
  const ae = document.activeElement;
  if (S._modal || (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) { _rrT = setTimeout(_rerender, 4000); return; }
  import('../main.js').then(m => m.render()).catch(() => {});
}

function _pendente(userId, date, campo) {
  return (S._pontoCorr || []).find(c => c.status === 'pendente' && c.userId === String(userId) && c.date === date && c.campo === campo);
}

// ── Célula de horário: original riscado + corrigido; ⏳ se tem pedido ─────
export function celHoraPonto(r, k) {
  const atual = r?.[k] || '';
  let html = esc(atual || '—');
  const orig = r?.originais;
  if (orig && Object.prototype.hasOwnProperty.call(orig, k) && (orig[k] || '') !== atual) {
    const ult = [...(r.correcoes || [])].reverse().find(c => c.campo === k);
    const tip = ult ? `Corrigido por ${ult.aprovadoPor || '—'}${ult.motivoTexto ? ': ' + ult.motivoTexto : ''}` : 'Horário corrigido';
    html = `<s style="color:var(--muted);font-weight:400;font-size:11px;" title="Horário original">${esc(orig[k] || 'vazio')}</s> <span title="${esc(tip)}">${html}</span>`;
  }
  const p = r && _pendente(r.userId, r.date, k);
  if (p) html += ` <span title="Pedido de correção para ${esc(p.horaPedida)} aguardando aprovação" style="font-size:11px;">⏳</span>`;
  return html;
}

// ── Card "Minhas correções" (colaboradora) ─────────────────────
const CHIP = {
  pendente: ['#FFFBEB', '#92400E', '⏳ Aguardando'],
  aprovada: ['#ECFDF5', '#065F46', '✅ Aprovada'],
  recusada: ['#FEF2F2', '#991B1B', '❌ Recusada'],
};
const chip = (st) => { const c = CHIP[st] || CHIP.pendente; return `<span style="background:${c[0]};color:${c[1]};padding:2px 8px;border-radius:99px;font-size:11px;font-weight:700;white-space:nowrap;">${c[2]}</span>`; };

export function htmlMinhasCorrecoes() {
  carregarCorrecoesPonto();
  const { meuId } = _papel();
  const minhas = (S._pontoCorr || []).filter(c => c.userId === meuId && c.date >= diaMenos(30));
  return `
<div class="card" style="margin-bottom:16px;">
  <div class="card-title" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
    <span>✏️ Correções do meu ponto</span>
    <button class="btn" data-pc="pedir" style="padding:8px 14px;background:var(--leaf);color:#fff;font-weight:700;">✏️ Pedir correção</button>
  </div>
  <div style="font-size:12px;color:var(--muted);margin:-4px 0 10px;">Esqueceu de bater ou bateu errado? Peça a correção de hoje ou de até ${PRAZO_DIAS} dias atrás. A gerência aprova.</div>
  ${!minhas.length ? `<div style="font-size:13px;color:var(--muted);padding:6px 0;">Nenhum pedido nos últimos 30 dias.</div>` : `
  <div style="display:flex;flex-direction:column;gap:8px;">
    ${minhas.map(c => `
    <div style="border:1px solid var(--border);border-radius:var(--r);padding:10px 12px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;">
      <div style="min-width:0;">
        <div style="font-weight:700;font-size:13px;">${dataBR(c.date)} · ${labelCampo(c.campo)}${c.campoPedido ? ` <span style="font-weight:400;color:var(--muted);">(você marcou ${esc(labelCampo(c.campoPedido))}; a gerência corrigiu)</span>` : ''}${c.datePedida ? ` <span style="font-weight:400;color:var(--muted);">(você marcou o dia ${esc(dataBR(c.datePedida))}; a gerência corrigiu)</span>` : ''}: ${c.horaAtual ? `<s style="color:var(--muted);font-weight:400;">${esc(c.horaAtual)}</s> → ` : ''}${esc(c.horaPedida)}</div>
        <div style="font-size:12px;color:var(--muted);">${esc(c.motivoTipo)} — ${esc(c.motivoTexto)}</div>
        ${c.status !== 'pendente' ? `<div style="font-size:12px;margin-top:2px;">${c.status === 'aprovada' ? 'Aprovado' : 'Recusado'} por ${esc(c.decididoPor || '—')}${c.obsDecisao ? ': <b>' + esc(c.obsDecisao) + '</b>' : ''}</div>` : ''}
      </div>
      <div style="display:flex;gap:6px;align-items:center;">
        ${chip(c.status)}
        ${c.status === 'pendente' ? `<button class="btn" data-pc="cancelar" data-id="${c._id}" style="padding:4px 10px;font-size:12px;background:var(--cream);border:1px solid var(--border);">Cancelar</button>` : ''}
      </div>
    </div>`).join('')}
  </div>`}
</div>`;
}

// ── Painel da gerência ─────────────────────────────────────────
export function htmlPainelCorrecoes(records = []) {
  carregarCorrecoesPonto();
  const p = _papel();
  if (!p.gerencia) return '';
  const lista = S._pontoCorr || [];
  const pend = lista.filter(c => c.status === 'pendente').sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const decididas = lista.filter(c => c.status !== 'pendente').slice(0, 15);
  const mes = manausDateStr().slice(0, 7);
  // Correções no mês por pessoa (pedidos aprovados + edições da gerência).
  const porPessoa = {};
  for (const r of records) {
    if (!String(r.date || '').startsWith(mes) || !Array.isArray(r.correcoes) || !r.correcoes.length) continue;
    const nome = r.userName || 'Sem nome';
    porPessoa[nome] = (porPessoa[nome] || 0) + r.correcoes.length;
  }
  const ranking = Object.entries(porPessoa).sort((a, b) => b[1] - a[1]);
  const aberto = S._pontoCorrHist ? 'open' : '';

  return `
<div class="card" style="margin-bottom:16px;${pend.length ? 'border:2px solid #F59E0B;' : ''}">
  <div class="card-title" style="display:flex;align-items:center;gap:8px;">
    📝 Pedidos de correção
    ${pend.length ? `<span style="background:#F59E0B;color:#fff;border-radius:99px;padding:1px 9px;font-size:12px;font-weight:800;">${pend.length}</span>` : '<span style="font-size:12px;font-weight:400;color:var(--muted);">nenhum aguardando</span>'}
  </div>
  ${pend.length ? `<div style="display:flex;flex-direction:column;gap:8px;">
    ${pend.map(c => {
      const proprio = !p.admin && c.userId === p.meuId;
      // Ponto do dia inteiro: a gerência vê se ela marcou a batida errada e troca.
      const rec = (records || []).find(r => String(r.userId) === String(c.userId) && r.date === c.date) || {};
      const diaTodo = CAMPOS_PONTO.filter(x => rec[x.k] || x.k === c.campo)
        .map(x => `<span style="${x.k === c.campo ? 'font-weight:700;' : ''}">${x.l} ${esc(rec[x.k] || '—')}</span>`).join(' · ');
      return `
    <div style="border:1px solid var(--border);border-radius:var(--r);padding:10px 12px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;background:#FFFDF7;">
      <div style="min-width:0;flex:1;">
        <div style="font-weight:700;font-size:14px;">${esc(c.userName || '—')}</div>
        <div style="font-size:13px;">${dataBR(c.date)} · ${labelCampo(c.campo)}: ${c.horaAtual ? `<s style="color:var(--muted);">${esc(c.horaAtual)}</s>` : '<span style="color:var(--muted);">sem batida</span>'} → <b>${esc(c.horaPedida)}</b></div>
        <div style="font-size:12px;color:var(--muted);">${esc(c.motivoTipo)} — ${esc(c.motivoTexto)}</div>
        <div style="font-size:12px;margin-top:4px;color:var(--muted);">Ponto do dia: ${diaTodo}</div>
        ${proprio ? '' : `<label style="font-size:12px;display:flex;align-items:center;gap:6px;margin-top:6px;flex-wrap:wrap;">Corrigir na batida:
          <select class="fi" data-pc-campo-ger="${c._id}" style="padding:4px 8px;font-size:12px;width:auto;">
            ${CAMPOS_PONTO.map(x => `<option value="${x.k}" ${x.k === ((S._pcCampoGer || {})[c._id] || c.campo) ? 'selected' : ''}>${x.l}${rec[x.k] ? ' (' + esc(rec[x.k]) + ')' : ''}</option>`).join('')}
          </select>
          <span style="color:var(--muted);">troque se ela marcou a errada</span></label>
        <label style="font-size:12px;display:flex;align-items:center;gap:6px;margin-top:6px;flex-wrap:wrap;">No dia:
          <select class="fi" data-pc-data-ger="${c._id}" style="padding:4px 8px;font-size:12px;width:auto;">
            ${(() => { const sel = (S._pcDataGer || {})[c._id] || c.date; const ds = Array.from({ length: 8 }, (_, i) => diaMenos(i)); if (!ds.includes(c.date)) ds.push(c.date);
              return ds.map(d => `<option value="${d}" ${d === sel ? 'selected' : ''}>${dataBR(d)}${d === c.date ? ' (o que ela marcou)' : ''}</option>`).join(''); })()}
          </select>
          <span style="color:var(--muted);">troque se ela marcou o dia errado</span></label>`}
      </div>
      ${proprio ? `<span style="font-size:12px;color:var(--muted);">Seu pedido — aguarda a administração</span>` : `
      <div style="display:flex;gap:6px;">
        <button class="btn" data-pc="aprovar" data-id="${c._id}" style="padding:8px 14px;background:var(--leaf);color:#fff;font-weight:700;">✅ Aprovar</button>
        <button class="btn" data-pc="recusar" data-id="${c._id}" style="padding:8px 14px;background:#fff;color:#B91C1C;border:1px solid #FCA5A5;font-weight:700;">Recusar</button>
      </div>`}
    </div>`;
    }).join('')}
  </div>` : ''}
  ${ranking.length ? `<div style="margin-top:12px;font-size:12px;">
    <div style="color:var(--muted);text-transform:uppercase;letter-spacing:.5px;font-size:11px;margin-bottom:4px;">Correções neste mês</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;">${ranking.map(([n, q]) => `<span style="background:var(--cream);border:1px solid var(--border);border-radius:99px;padding:2px 10px;">${esc(n)} <b>${q}</b></span>`).join('')}</div>
  </div>` : ''}
  ${decididas.length ? `<details ${aberto} data-pc-hist style="margin-top:12px;">
    <summary style="cursor:pointer;font-size:12px;color:var(--muted);">Decididos recentemente (${decididas.length})</summary>
    <div style="display:flex;flex-direction:column;gap:4px;margin-top:6px;">
      ${decididas.map(c => `<div style="font-size:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        ${chip(c.status)} <b>${esc(c.userName)}</b> ${dataBR(c.date)} · ${labelCampo(c.campo)}${c.campoPedido || c.datePedida ? ` <span style="color:var(--muted);">(ela marcou ${esc([c.datePedida ? dataBR(c.datePedida) : '', c.campoPedido ? labelCampo(c.campoPedido) : ''].filter(Boolean).join(' · '))})</span>` : ''} ${esc(c.horaAtual || '—')} → ${esc(c.horaPedida)}
        <span style="color:var(--muted);">por ${esc(c.decididoPor || '—')}${c.obsDecisao ? ' — ' + esc(c.obsDecisao) : ''}</span>
      </div>`).join('')}
    </div>
  </details>` : ''}
</div>`;
}

// ── Modais ────────────────────────────────────────────────────
function _meusRegistros() {
  const { meuId } = _papel();
  const recs = (Array.isArray(S._pontoRecords) && S._pontoRecords.length) ? S._pontoRecords
    : (() => { try { return JSON.parse(localStorage.getItem('fv_ponto') || '[]'); } catch { return []; } })();
  return recs.filter(r => String(r.userId) === meuId);
}
function _horaRegistrada(date, campo) {
  const r = _meusRegistros().find(x => x.date === date);
  return r?.[campo] || '';
}
function _abrirModal(html) {
  S._modal = `<div class="mo" id="mo"><div class="mo-box" style="max-width:460px;">${html}</div></div>`;
  import('../main.js').then(m => m.render()).catch(() => {});
}
function _fecharModal() {
  S._modal = '';
  import('../main.js').then(m => m.render()).catch(() => {});
}

export function abrirPedidoCorrecao(date = '', campo = '') {
  const dias = [0, 1, 2, 3].map(diaMenos);
  if (!dias.includes(date)) date = dias[0];
  if (!campo) campo = 'chegada';
  const lab = 'font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;';
  _abrirModal(`
    <div class="mo-h">
      <div style="font-weight:700;font-size:16px;">✏️ Pedir correção do ponto</div>
      <button data-pc="fechar" style="background:none;border:none;font-size:22px;cursor:pointer;line-height:1;">×</button>
    </div>
    <div style="padding:16px;display:flex;flex-direction:column;gap:10px;">
      <div><label style="${lab}">1. Qual dia? Toque nele</label>
        <input type="hidden" id="pc-date" value="${date}"/>
        <div id="pc-dias" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:6px;"></div></div>
      <div><label style="${lab}">2. Qual batida você quer corrigir? Toque nela</label>
        <input type="hidden" id="pc-campo" value="${campo}"/>
        <div id="pc-tiles" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px;"></div></div>
      <div id="pc-atual" style="font-size:13px;background:var(--cream);border-radius:var(--r);padding:8px 10px;"></div>
      <div><label style="${lab}">3. Horário certo</label>
        <input type="time" class="fi" id="pc-hora" style="width:100%;margin-top:4px;"/></div>
      <div><label style="${lab}">Motivo</label>
        <select class="fi" id="pc-motivo" style="width:100%;margin-top:4px;">
          <option value="">Escolha…</option>
          ${MOTIVOS.map(m => `<option>${m}</option>`).join('')}
        </select></div>
      <div><label style="${lab}">Explique o que aconteceu (obrigatório)</label>
        <textarea class="fi" id="pc-texto" rows="3" maxlength="500" style="width:100%;margin-top:4px;" placeholder="Ex.: cheguei 7h55 mas a internet caiu e só consegui bater 8h10"></textarea></div>
      <div style="font-size:11px;color:var(--muted);">O horário original continua guardado. A gerência vê o seu pedido e aprova ou recusa.</div>
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button class="btn" data-pc="fechar" style="padding:10px 18px;background:var(--cream);border:1px solid var(--border);">Cancelar</button>
        <button class="btn" data-pc="enviar" style="padding:10px 18px;background:var(--leaf);color:#fff;font-weight:700;">Enviar pedido</button>
      </div>
    </div>`);
  // Espera a janela existir (em PC lento ela demora) antes de pôr os cartões.
  let _t = 0;
  const _por = () => { if (document.getElementById('pc-atual')) { _mostrarAtual(); if (document.querySelector('#pc-dias button')) return; } if (_t++ < 60) setTimeout(_por, 80); };
  setTimeout(_por, 30);
}
function _mostrarAtual() {
  const el = document.getElementById('pc-atual');
  if (!el) return;
  const d = document.getElementById('pc-date')?.value, c = document.getElementById('pc-campo')?.value;
  // Cartões das batidas do dia, cada um com o horário que está no sistema —
  // ela reconhece pela hora qual é (Marcia 15/dez).
  // Cartões dos dias (Marcia 15/dez: elas erravam a data no menu).
  const dEl = document.getElementById('pc-dias');
  if (dEl) {
    const NOMES = ['Hoje', 'Ontem', 'Anteontem', 'Há 3 dias'];
    dEl.innerHTML = [0, 1, 2, 3].map(diaMenos).map((dd, i) => {
      const sel = dd === d;
      const dt = new Date(dd + 'T12:00');
      const sem = dt.toLocaleDateString('pt-BR', { weekday: 'long' }).replace('-feira', '');
      const num = dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
      const bat = CAMPOS_PONTO.filter(x => _horaRegistrada(dd, x.k)).length;
      return `<button type="button" data-pc="data" data-date="${dd}" style="text-align:center;padding:8px 4px;border-radius:var(--r);cursor:pointer;
        border:2px solid ${sel ? 'var(--leaf)' : 'var(--border)'};background:${sel ? '#ECFDF5' : '#fff'};">
        <div style="font-size:11px;color:var(--muted);">${NOMES[i]}</div>
        <div style="font-weight:800;font-size:15px;">${num}</div>
        <div style="font-size:12px;text-transform:capitalize;">${sem}</div>
        <div style="font-size:10.5px;color:${bat ? 'var(--muted)' : '#B45309'};margin-top:2px;">${bat ? bat + ' batida' + (bat > 1 ? 's' : '') : 'sem batidas'}</div>
      </button>`;
    }).join('');
  }
  const tiles = document.getElementById('pc-tiles');
  if (tiles) tiles.innerHTML = CAMPOS_PONTO.map(x => {
    const hx = _horaRegistrada(d, x.k), sel = x.k === c;
    return `<button type="button" data-pc="campo" data-campo="${x.k}" style="text-align:left;padding:8px 10px;border-radius:var(--r);cursor:pointer;
      border:2px solid ${sel ? 'var(--leaf)' : 'var(--border)'};background:${sel ? '#ECFDF5' : '#fff'};">
      <div style="font-weight:700;font-size:13px;">${x.i} ${x.l}</div>
      <div style="font-size:11px;color:var(--muted);">${x.d}</div>
      <div style="font-size:13px;margin-top:2px;">${hx ? `está <b>${esc(hx)}</b>` : '<span style="color:#B45309;">não bateu</span>'}</div>
    </button>`;
  }).join('');
  const h = _horaRegistrada(d, c);
  const lb = labelCampo(c);
  el.innerHTML = `Você vai corrigir: <b>${esc(lb)}</b> de <b>${dataBR(d)}</b><br>` +
    (h ? `No sistema está <b>${esc(h)}</b>. Coloque abaixo o horário certo.` : `<span style="color:#B45309;">Não tem batida de ${esc(lb.toLowerCase())} nesse dia.</span> Coloque abaixo o horário certo.`);
  const inp = document.getElementById('pc-hora');
  if (inp && !inp.value && h) inp.value = h;
}

function abrirRecusa(id) {
  const c = (S._pontoCorr || []).find(x => x._id === id);
  if (!c) return;
  _abrirModal(`
    <div class="mo-h">
      <div style="font-weight:700;font-size:16px;">Recusar correção</div>
      <button data-pc="fechar" style="background:none;border:none;font-size:22px;cursor:pointer;line-height:1;">×</button>
    </div>
    <div style="padding:16px;display:flex;flex-direction:column;gap:10px;">
      <div style="font-size:13px;"><b>${esc(c.userName)}</b> · ${dataBR(c.date)} · ${labelCampo(c.campo)} → ${esc(c.horaPedida)}</div>
      <label style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">Motivo da recusa (ela vai ver)</label>
      <textarea class="fi" id="pc-obs" rows="3" maxlength="300" style="width:100%;"></textarea>
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button class="btn" data-pc="fechar" style="padding:10px 18px;background:var(--cream);border:1px solid var(--border);">Voltar</button>
        <button class="btn" data-pc="confirmar-recusa" data-id="${id}" style="padding:10px 18px;background:#B91C1C;color:#fff;font-weight:700;">Recusar</button>
      </div>
    </div>`);
}

// ── CONFERÊNCIA AO BATER (Marcia 24/dez/2026) ────────────────────────
// Depois da saída: "esse horário está certo ou quer corrigir?". Na entrada,
// confere os últimos dias (ex.: foi embora sem bater a saída). A correção vira
// pedido normal, que a gerência aprova. O que ela confirmou não é perguntado de novo.
const _CONF_KEY = 'fv_ponto_conferido';
const _confLidos = () => { try { const l = JSON.parse(localStorage.getItem(_CONF_KEY) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
function _confMarcar(chave) {
  try { localStorage.setItem(_CONF_KEY, JSON.stringify([..._confLidos().filter(x => x !== chave), chave].slice(-120))); } catch (_) {}
}
let _conf = null; // { uid, date, rec, itens, opts }

export async function conferirMeuPonto(opts = {}) {
  const { meuId } = _papel();
  if (!meuId) return;
  await carregarCorrecoesPonto(true);
  if (_papel().meuId !== meuId) return; // trocou de login enquanto carregava
  const lidos = new Set(_confLidos());
  const dias = opts.hoje ? [diaMenos(0)] : Array.from({ length: PRAZO_DIAS }, (_, i) => diaMenos(i + 1));
  for (const date of dias) {
    const rec = _meusRegistros().find(r => r.date === date);
    if (!rec || (opts.hoje && !rec.saida)) continue;
    const pedidos = (S._pontoCorr || []).filter(c => c.userId === meuId && (c.date === date || c.datePedida === date));
    const itens = pontosParaConferir(rec, { diaEncerrado: !opts.hoje, entradaPrevista: opts.entradaPrevista?.(meuId, date) || null })
      .filter(i => !lidos.has(`${meuId}|${date}|${i.id}`))
      // Já pediu correção ou a gerência já mexeu nessa batida: não pergunta.
      .filter(i => !i.campos.some(k => pedidos.some(c => c.campo === k || c.campoPedido === k) || (rec.correcoes || []).some(c => c.campo === k)));
    if (!itens.length) continue;
    // Não passa por cima de outra janela aberta (ex.: aviso do caixa).
    for (let t = 0; S._modal && t < 60; t++) await new Promise(r => setTimeout(r, 500));
    if (S._modal || _papel().meuId !== meuId) return;
    _conf = { uid: meuId, date, rec, itens, opts };
    _abrirConferencia();
    return;
  }
}

function _abrirConferencia() {
  const { date, rec, itens } = _conf;
  const quando = date === diaMenos(0) ? 'de hoje' : 'de ' + dataBR(date);
  const btn = 'padding:10px 14px;font-weight:700;flex:1;';
  _abrirModal(`
    <div class="mo-h">
      <div style="font-weight:700;font-size:16px;">🕐 Confira seu ponto ${quando}</div>
    </div>
    <div style="padding:16px;display:flex;flex-direction:column;gap:12px;">
      ${itens.map(i => `
      <div data-conf-item="${i.id}" data-resp="${i.falta ? 'corrigir' : ''}" style="border:1px solid var(--border);border-radius:var(--r);padding:12px;">
        <div style="font-size:14px;font-weight:600;">${esc(i.texto)}</div>
        ${i.falta ? '' : `<div style="display:flex;gap:8px;margin-top:10px;">
          <button type="button" class="btn" data-pc="conf-sim" data-item="${i.id}" style="${btn}background:#fff;border:2px solid var(--border);">Sim, está certo</button>
          <button type="button" class="btn" data-pc="conf-nao" data-item="${i.id}" style="${btn}background:#fff;border:2px solid var(--border);">Quero corrigir</button>
        </div>`}
        <div data-conf-form style="display:${i.falta ? 'flex' : 'none'};flex-direction:column;gap:8px;margin-top:10px;">
          ${i.campos.map(k => `<label style="font-size:13px;display:flex;justify-content:space-between;align-items:center;gap:10px;">${labelCampo(k)}
            <input type="time" class="fi" data-conf-campo="${k}" value="${esc(rec[k] || '')}" style="width:130px;"/></label>`).join('')}
          <select class="fi" data-conf-motivo style="width:100%;">
            <option value="">O que aconteceu?</option>
            ${MOTIVOS.map(m => `<option>${m}</option>`).join('')}
          </select>
        </div>
      </div>`).join('')}
      <div style="font-size:12px;color:var(--muted);">Seu ponto já está registrado. Se corrigir algum horário, a gerência recebe o pedido para aprovar.</div>
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button class="btn" data-pc="fechar" style="padding:10px 18px;background:var(--cream);border:1px solid var(--border);">Responder depois</button>
        <button class="btn" data-pc="conf-enviar" style="padding:10px 18px;background:var(--leaf);color:#fff;font-weight:700;">Confirmar</button>
      </div>
    </div>`);
}
function _confResposta(id, resp) {
  const el = document.querySelector(`[data-conf-item="${id}"]`);
  if (!el) return;
  el.dataset.resp = resp;
  el.querySelector('[data-conf-form]').style.display = resp === 'corrigir' ? 'flex' : 'none';
  el.querySelectorAll('button[data-item]').forEach(b => {
    const on = (b.dataset.pc === 'conf-sim') === (resp === 'certo');
    b.style.borderColor = on ? 'var(--leaf)' : 'var(--border)';
    b.style.background = on ? '#ECFDF5' : '#fff';
  });
}
// true = tudo respondido e enviado.
async function _enviarConferencia() {
  const { uid, date, rec, itens, opts } = _conf || {};
  if (!uid || _papel().meuId !== uid) { _fecharModal(); return; }
  // 1º valida tudo; só depois envia.
  const envios = [];
  for (const i of itens) {
    const el = document.querySelector(`[data-conf-item="${i.id}"]`);
    if (!el || el.dataset.feito) continue;
    if (!el.dataset.resp) return toast('❌ Responda se o horário está certo ou se quer corrigir', true);
    if (el.dataset.resp === 'certo') { envios.push({ i, el, novos: {} }); continue; }
    const novos = {};
    for (const inp of el.querySelectorAll('[data-conf-campo]')) {
      const k = inp.dataset.confCampo;
      if (inp.value && inp.value !== (rec[k] || '')) novos[k] = inp.value;
    }
    if (!Object.keys(novos).length) return toast('❌ Coloque o horário certo', true);
    if (date === manausDateStr() && Object.values(novos).some(h => h > manausTimeHM())) return toast('❌ Esse horário ainda não chegou', true);
    const erro = erroNoHorario(rec, novos);
    if (erro) return toast('❌ ' + erro, true);
    const motivo = el.querySelector('[data-conf-motivo]')?.value;
    if (!motivo) return toast('❌ Escolha o que aconteceu', true);
    envios.push({ i, el, novos, motivo });
  }
  let pediu = false;
  for (const e of envios) {
    for (const [campo, horaPedida] of Object.entries(e.novos)) {
      try { await POST('/ponto/correcoes', { date, campo, horaPedida, motivoTipo: e.motivo, motivoTexto: 'Corrigido na conferência do ponto' }); }
      catch (err) { if (!/já existe um pedido/i.test(err?.message || '')) throw err; } // reenvio: já foi
      pediu = true;
    }
    _confMarcar(`${uid}|${date}|${e.i.id}`);
    e.el.dataset.feito = '1';
  }
  toast(pediu ? '✅ Pedido enviado — a gerência vai analisar' : '✅ Obrigada! Ponto conferido');
  _fecharModal();
  if (!opts.hoje) setTimeout(() => conferirMeuPonto(opts).catch(() => {}), 600); // outro dia pendente
}

// Atualiza o registro do dia na tela com o que o servidor devolveu.
function _aplicarRegistroLocal(reg) {
  if (!reg || !reg.userId || !reg.date) return;
  try {
    const recs = Array.isArray(S._pontoRecords) ? S._pontoRecords : [];
    const i = recs.findIndex(r => String(r.userId) === String(reg.userId) && r.date === reg.date);
    if (i >= 0) recs[i] = { ...recs[i], ...reg }; else recs.push(reg);
    S._pontoRecords = recs;
    localStorage.setItem('fv_ponto', JSON.stringify(recs));
  } catch (_) {}
}

// ── Cliques (delegação única no documento) ────────────────────
let _ocupado = false;
async function _acao(btn) {
  const a = btn.dataset.pc, id = btn.dataset.id;
  if (a === 'fechar') return _fecharModal();
  if (a === 'pedir') return abrirPedidoCorrecao(btn.dataset.date, btn.dataset.campo);
  if (a === 'recusar') return abrirRecusa(id);
  if (a === 'conf-sim') return _confResposta(btn.dataset.item, 'certo');
  if (a === 'conf-nao') return _confResposta(btn.dataset.item, 'corrigir');
  if (a === 'data') {
    const h = document.getElementById('pc-date'); if (h) h.value = btn.dataset.date;
    const inp = document.getElementById('pc-hora'); if (inp) inp.value = '';
    return _mostrarAtual();
  }
  if (a === 'campo') {
    const h = document.getElementById('pc-campo'); if (h) h.value = btn.dataset.campo;
    const inp = document.getElementById('pc-hora'); if (inp) inp.value = '';
    return _mostrarAtual();
  }
  if (_ocupado) return;
  _ocupado = true; btn.disabled = true;
  try {
    if (a === 'enviar') {
      const body = {
        date: document.getElementById('pc-date')?.value,
        campo: document.getElementById('pc-campo')?.value,
        horaPedida: document.getElementById('pc-hora')?.value,
        motivoTipo: document.getElementById('pc-motivo')?.value,
        motivoTexto: (document.getElementById('pc-texto')?.value || '').trim(),
      };
      if (!body.horaPedida) return toast('❌ Informe o horário certo', true);
      if (body.date === manausDateStr() && body.horaPedida > new Date(Date.now() - 4 * 3600e3).toISOString().slice(11, 16)) return toast('❌ Esse horário ainda não chegou', true);
      if (!body.motivoTipo) return toast('❌ Escolha o motivo', true);
      if (body.motivoTexto.length < 5) return toast('❌ Explique o que aconteceu', true);
      await POST('/ponto/correcoes', body);
      toast('✅ Pedido enviado — a gerência vai analisar');
      _fecharModal();
    } else if (a === 'conf-enviar') {
      await _enviarConferencia();
    } else if (a === 'cancelar') {
      if (!confirm('Cancelar este pedido de correção?')) return;
      await DELETE('/ponto/correcoes/' + id);
      toast('Pedido cancelado');
    } else if (a === 'aprovar') {
      const sel = document.querySelector(`[data-pc-campo-ger="${id}"]`);
      const ped = (S._pontoCorr || []).find(x => x._id === id);
      const campo = sel?.value || ped?.campo;
      const date = document.querySelector(`[data-pc-data-ger="${id}"]`)?.value || ped?.date;
      if (ped && (campo !== ped.campo || date !== ped.date) && !confirm(`Ela pediu "${labelCampo(ped.campo)}" de ${dataBR(ped.date)}, mas você vai corrigir "${labelCampo(campo)}" de ${dataBR(date)} para ${ped.horaPedida}. Confirma?`)) return;
      const r = await POST(`/ponto/correcoes/${id}/aprovar`, { campo, date });
      _aplicarRegistroLocal(r?.registro);
      toast(`✅ Aprovado: ${labelCampo(campo)} corrigida para ${ped?.horaPedida || ''}`);
    } else if (a === 'confirmar-recusa') {
      const obs = (document.getElementById('pc-obs')?.value || '').trim();
      if (obs.length < 3) return toast('❌ Escreva o motivo da recusa', true);
      await POST(`/ponto/correcoes/${id}/recusar`, { obs });
      toast('Correção recusada');
      _fecharModal();
    }
    await carregarCorrecoesPonto(true);
    _rerender();
  } catch (e) {
    toast('❌ ' + (e?.message || 'Não deu certo, tente de novo'), true);
  } finally {
    _ocupado = false; btn.disabled = false;
  }
}

if (typeof document !== 'undefined' && !window.__pontoCorrBind) {
  window.__pontoCorrBind = true;
  // Fase de CAPTURA: roda antes de qualquer stopPropagation da janela (Marcia 09/dez:
  // o botão Enviar pedido não fazia nada porque o clique era barrado na janela).
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-pc]');
    if (b) { e.preventDefault(); _acao(b); return; }
    if (e.target.id === 'mo' && document.getElementById('pc-date') || e.target.id === 'mo' && document.getElementById('pc-obs')) _fecharModal();
  }, true);
  document.addEventListener('change', (e) => {
    if (e.target.dataset?.pcDataGer) { (S._pcDataGer = S._pcDataGer || {})[e.target.dataset.pcDataGer] = e.target.value; return; }
    if (e.target.dataset?.pcCampoGer) { (S._pcCampoGer = S._pcCampoGer || {})[e.target.dataset.pcCampoGer] = e.target.value; return; }
    if (e.target.id === 'pc-date' || e.target.id === 'pc-campo') {
      const inp = document.getElementById('pc-hora'); if (inp) inp.value = '';
      _mostrarAtual();
    }
  });
  document.addEventListener('toggle', (e) => {
    if (e.target?.matches?.('[data-pc-hist]')) S._pontoCorrHist = e.target.open;
  }, true);
}
