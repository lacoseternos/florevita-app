// ── 💐 ORÇAMENTO DE BUQUÊ PERSONALIZADO (Marcia 21/dez/2026) ───────────────
// A atendente escolhe os itens da composição (flores, folhagens, embalagem,
// laço, cartão e envelope, etiqueta) e a mão de obra; o sistema mostra só o
// VALOR DE VENDA (custo × margem + mão de obra) e a mensagem pronta pro WhatsApp.
// Ela nunca vê custo nem preço de item. A gerência mantém a tabela (custo de
// cada item, margem única, valores da mão de obra) e vê todos os orçamentos.
// Tabela: settings 'orcamento-tabela'. Orçamentos: /orcamentos.
import { S } from '../state.js';
import { GET, PUT, POST } from '../services/api.js';
import { toast } from '../utils/helpers.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const _rr = () => import('../main.js').then((m) => m.render()).catch(() => {});
const ehGerencia = () => { const r = String(S.user?.role || '').toLowerCase(), c = String(S.user?.cargo || '').toLowerCase(); return ['administrador', 'gerente'].includes(r) || ['admin', 'gerente', 'administrador'].includes(c); };

// Fica DENTRO do PDV (botão no topo). Por enquanto só a gerência vê;
// quando a tabela de custos estiver pronta, é só trocar pra true.
export const ORCAMENTO_LIBERADO_ATENDENTES = false;
export const podeOrcamento = () => ORCAMENTO_LIBERADO_ATENDENTES || ehGerencia();

export const GRUPOS = [
  { k: 'flores', l: 'Flores', i: '🌹' },
  { k: 'folhagens', l: 'Folhagens', i: '🌿' },
  { k: 'embalagem', l: 'Embalagem', i: '🎁' },
  { k: 'laco', l: 'Laço', i: '🎀' },
  { k: 'cartao', l: 'Cartão e envelope', i: '💌' },
  { k: 'etiqueta', l: 'Etiqueta', i: '🏷️' },
];
// Tabela inicial de EXEMPLO — a gerência troca pelos custos reais.
const TABELA_EXEMPLO = {
  margem: 2,
  maoDeObra: [{ k: 'simples', l: 'Simples', v: 15 }, { k: 'media', l: 'Média', v: 25 }, { k: 'elaborada', l: 'Elaborada', v: 40 }],
  itens: [
    ['flores', 'Rosa vermelha', 6], ['flores', 'Rosa colombiana', 9], ['flores', 'Girassol', 7.5], ['flores', 'Gérbera', 4.5], ['flores', 'Lírio', 8],
    ['folhagens', 'Eucalipto', 2], ['folhagens', 'Tango', 1.5],
    ['embalagem', 'Papel coreano', 4], ['embalagem', 'Papel kraft', 2.5],
    ['laco', 'Laço de cetim', 3],
    ['cartao', 'Cartão com envelope', 2.5],
    ['etiqueta', 'Etiqueta da loja', 0.5],
  ].map(([g, nome, custo], i) => ({ id: 'it' + i, grupo: g, nome, custo })),
  exemplo: true,
};

let _tab = null, _carregando = false, _lista = null;
function carregar() {
  if (_carregando || _tab) return;
  _carregando = true;
  GET('/settings/orcamento-tabela').then((r) => { _tab = r?.value?.itens ? r.value : structuredClone(TABELA_EXEMPLO); })
    .catch(() => { _tab = structuredClone(TABELA_EXEMPLO); })
    .finally(() => { _carregando = false; _rr(); });
}
function carregarLista(forcar = false) {
  if (_lista && !forcar) return;
  GET('/orcamentos').then((l) => {
    const meu = String(S.user?._id || S.user?.colabId || '');
    _lista = (Array.isArray(l) ? l : []).filter((o) => ehGerencia() || String(o.criadoPorId || '') === meu);
  }).catch(() => { _lista = []; }).finally(_rr);
}

// Estado da tela (fica em S pra sobreviver ao render).
const O = () => (S._orc = S._orc || { aba: 'novo', grupo: 'flores', qtd: {}, mo: 'media', cliente: '', fone: '', desc: '', livres: [] });
const venda = (it) => Math.round((Number(it.custo) || 0) * (Number(_tab?.margem) || 1) * 100) / 100;
function calcular() {
  const o = O(), t = _tab || TABELA_EXEMPLO;
  const escolhidos = t.itens.filter((it) => (o.qtd[it.id] || 0) > 0).map((it) => ({ ...it, qtd: o.qtd[it.id] }));
  const livres = (o.livres || []).filter((x) => x.nome && x.qtd > 0);
  const mo = (t.maoDeObra || []).find((m) => m.k === o.mo);
  const total = escolhidos.reduce((s, it) => s + venda(it) * it.qtd, 0) + livres.reduce((s, x) => s + (Number(x.valor) || 0) * x.qtd, 0) + (Number(mo?.v) || 0);
  return { escolhidos, livres, mo, total: Math.round(total * 100) / 100 };
}
function mensagem() {
  const o = O(), { escolhidos, livres, total } = calcular();
  const nome = String(o.cliente || '').trim().split(/\s+/)[0];
  // Etiqueta da loja: o custo entra no valor, mas não aparece pro cliente (Marcia 21/dez).
  const linhas = [...escolhidos.filter((it) => it.grupo !== 'etiqueta').map((it) => `• ${it.qtd}× ${it.nome}`), ...livres.map((x) => `• ${x.qtd}× ${x.nome}`)];
  return `Olá${nome ? ', ' + nome : ''}! 🌸\nSegue o orçamento do seu buquê personalizado:\n\n${o.desc ? '💐 *' + String(o.desc).trim() + '*\n' : ''}${linhas.join('\n')}\n\n💰 *Valor: ${brl(total)}*\n\nÉ só me confirmar que eu já reservo para você! 😊`;
}

const CSS = `<style id="orc-css">
.orc-wrap{display:grid;grid-template-columns:minmax(0,1fr) 420px;gap:16px;align-items:start;}
@media (max-width:1024px){.orc-wrap{grid-template-columns:1fr;}}
.orc-top{display:flex;align-items:flex-end;justify-content:space-between;gap:10px;margin-bottom:14px;flex-wrap:wrap;}
.orc-kicker{font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);}
.orc-h1{font-family:'Playfair Display',serif;font-size:28px;color:var(--ink);}
.orc-seg{display:inline-flex;background:var(--cream);border:1px solid var(--border);border-radius:999px;padding:3px;gap:2px;}
.orc-seg button{border:none;background:none;border-radius:999px;padding:9px 16px;font-size:14px;font-weight:700;color:var(--muted);cursor:pointer;}
.orc-seg button.on{background:#fff;color:var(--rose);box-shadow:0 1px 3px rgba(0,0,0,.08);}
.orc-cats{display:flex;gap:6px;flex-wrap:wrap;padding-bottom:10px;}
.orc-cats button{flex-shrink:0;border:1.5px solid var(--border);background:#fff;border-radius:999px;padding:8px 15px;font-size:14.5px;font-weight:700;color:#475569;cursor:pointer;}
.orc-cats button.on{border-color:var(--rose);background:var(--petal);color:var(--rose);}
.orc-cats button .n{background:var(--rose);color:#fff;border-radius:999px;padding:1px 7px;font-size:12px;margin-left:4px;}
.orc-itens{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px;}
.orc-it{border:1.5px solid var(--border);background:#fff;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:10px;}
.orc-it.sel{border-color:var(--rose);background:var(--petal);}
.orc-it .nm{font-size:16px;font-weight:700;color:var(--ink);line-height:1.3;}
.orc-qtd{display:flex;align-items:center;justify-content:space-between;background:var(--cream);border-radius:999px;padding:3px;}
.orc-qtd button{width:38px;height:38px;border-radius:50%;border:none;background:#fff;font-size:20px;font-weight:800;color:var(--rose);cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.08);}
.orc-qtd b{font-size:18px;min-width:24px;text-align:center;}
.orc-rs{position:sticky;top:12px;border:1px solid var(--border);border-radius:16px;overflow:hidden;background:#fff;}
.orc-rs-h{padding:16px 18px 13px;background:linear-gradient(135deg,var(--petal),#fff);border-bottom:1px solid var(--border);}
.orc-rs-h b{font-family:'Playfair Display',serif;font-size:20px;color:var(--ink);}
.orc-rs-sec{padding:12px 18px;border-bottom:1px solid #F5ECEA;}
.orc-lb{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);font-weight:800;margin-bottom:6px;}
.orc-li{display:flex;justify-content:space-between;gap:8px;font-size:15px;padding:4px 0;}
.orc-li button{border:none;background:none;color:var(--muted);cursor:pointer;font-size:15px;}
.orc-mo{display:flex;gap:6px;flex-wrap:wrap;}
.orc-mo button{border:1.5px solid var(--border);background:#fff;border-radius:999px;padding:8px 15px;font-size:14.5px;font-weight:700;color:#475569;cursor:pointer;}
.orc-mo button.on{border-color:var(--rose);background:var(--petal);color:var(--rose);}
.orc-tot{padding:16px 18px;display:flex;justify-content:space-between;align-items:baseline;background:var(--cream);}
.orc-tot span{font-size:13.5px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--ink2);}
.orc-tot b{font-size:32px;color:var(--rose);font-weight:800;}
.orc-msg{margin:12px;border:1px dashed var(--border);border-radius:12px;padding:12px 14px;font-size:14.5px;line-height:1.6;white-space:pre-wrap;background:#FCFAF9;max-height:300px;overflow:auto;}
.orc-acoes{display:grid;gap:8px;padding:0 12px 14px;}
.orc-copiar{border:none;background:var(--rose);color:#fff;border-radius:12px;padding:14px;font-size:16px;font-weight:800;cursor:pointer;}
.orc-salvar{border:1.5px solid var(--rose);background:#fff;color:var(--rose);border-radius:12px;padding:12px;font-size:14.5px;font-weight:800;cursor:pointer;}
.orc-wrap .fi{font-size:15px;padding:11px 12px;}
</style>`;

export function renderOrcamento() {
  carregar();
  const o = O();
  const g = ehGerencia();
  const abas = [['novo', '💐 Novo orçamento'], ['gerados', g ? '📋 Orçamentos gerados' : '📋 Meus orçamentos'], ...(g ? [['tabela', '⚙️ Tabela e margem']] : [])];
  if (!podeOrcamento()) return '<div class="card" style="text-align:center;padding:30px;color:var(--muted);">O orçamento ainda não foi liberado.</div>';
  const topo = `<div class="orc-top"><div><button type="button" class="btn btn-ghost btn-sm" style="margin-bottom:6px;" onclick="setPage('pdv')">← Voltar ao PDV</button><div class="orc-kicker">Buquê personalizado</div><div class="orc-h1">Orçamento</div></div>
    <div class="orc-seg">${abas.map(([k, l]) => `<button type="button" class="${o.aba === k ? 'on' : ''}" onclick="orcAba('${k}')">${l}</button>`).join('')}</div></div>`;
  if (!_tab) return CSS + topo + '<div class="card" style="text-align:center;padding:30px;color:var(--muted);">Carregando…</div>';
  if (o.aba === 'gerados') return CSS + topo + _htmlGerados();
  if (o.aba === 'tabela' && g) return CSS + topo + _htmlTabela();
  return CSS + topo + _htmlNovo();
}

function _htmlNovo() {
  const o = O(), t = _tab;
  const noGrupo = (k) => t.itens.filter((it) => it.grupo === k);
  const qtdGrupo = (k) => noGrupo(k).reduce((s, it) => s + (o.qtd[it.id] || 0), 0);
  const { escolhidos, livres, total } = calcular();
  const itens = noGrupo(o.grupo);
  return `<div class="orc-wrap"><div>
    <div class="card" style="margin-bottom:12px;">
      <div class="orc-lb">Cliente</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <input class="fi" id="orc-cli" placeholder="Nome do cliente" value="${esc(o.cliente)}" oninput="orcCampo('cliente',this.value)"/>
        <input class="fi" id="orc-fone" placeholder="WhatsApp (opcional)" value="${esc(o.fone)}" oninput="orcCampo('fone',this.value)"/>
      </div>
      <input class="fi" id="orc-desc" style="margin-top:8px;" placeholder="Descrição do buquê (ex.: tons de vermelho, papel kraft e laço dourado)" value="${esc(o.desc)}" oninput="orcCampo('desc',this.value)"/>
    </div>
    <div class="card">
      <div class="orc-lb">Composição</div>
      <div class="orc-cats">${GRUPOS.map((gr) => `<button type="button" class="${o.grupo === gr.k ? 'on' : ''}" onclick="orcGrupo('${gr.k}')">${gr.i} ${gr.l}${qtdGrupo(gr.k) ? `<span class="n">${qtdGrupo(gr.k)}</span>` : ''}</button>`).join('')}
        <button type="button" class="${o.grupo === 'livre' ? 'on' : ''}" onclick="orcGrupo('livre')">✏️ Outro item</button></div>
      ${o.grupo === 'livre' ? _htmlLivre() : `<div class="orc-itens">${itens.map((it) => { const q = o.qtd[it.id] || 0; return `<div class="orc-it${q ? ' sel' : ''}">
        <span class="nm">${esc(it.nome)}</span>
        <div class="orc-qtd"><button type="button" aria-label="Tirar um" onclick="orcQtd('${it.id}',-1)">−</button><b>${q}</b><button type="button" aria-label="Pôr mais um" onclick="orcQtd('${it.id}',1)">+</button></div></div>`; }).join('') || '<div style="color:var(--muted);font-size:13px;">Nenhum item nesse grupo. A gerência cadastra em Tabela e margem.</div>'}</div>`}
    </div></div>
    <div class="orc-rs">
      <div class="orc-rs-h"><b>Resumo do orçamento</b></div>
      <div class="orc-rs-sec"><div class="orc-lb">Itens</div>
        ${[...escolhidos.map((it) => `<div class="orc-li"><span>${it.qtd}× ${esc(it.nome)}</span><button type="button" title="Tirar" onclick="orcQtd('${it.id}',-999)">✕</button></div>`), ...livres.map((x, i) => `<div class="orc-li"><span>${x.qtd}× ${esc(x.nome)}</span><button type="button" title="Tirar" onclick="orcLivreDel(${i})">✕</button></div>`)].join('') || '<div style="font-size:12.5px;color:#C4ACA4;font-style:italic;">Escolha os itens ao lado</div>'}</div>
      <div class="orc-rs-sec"><div class="orc-lb">Mão de obra</div>
        <div class="orc-mo">${(t.maoDeObra || []).map((m) => `<button type="button" class="${o.mo === m.k ? 'on' : ''}" onclick="orcMo('${m.k}')">${esc(m.l)}</button>`).join('')}</div></div>
      <div class="orc-tot"><span>Valor do buquê</span><b>${brl(total)}</b></div>
      <div class="orc-msg">${esc(mensagem())}</div>
      <div class="orc-acoes">
        <button type="button" class="orc-copiar" onclick="orcCopiar(this)">📋 Copiar mensagem</button>
        <button type="button" class="orc-salvar" onclick="orcLimpar()">🔄 Novo orçamento</button>
      </div>
    </div></div>`;
}
function _htmlLivre() {
  return `<div style="display:grid;grid-template-columns:2fr 80px 1fr auto;gap:8px;align-items:end;">
    <div><div class="orc-lb">Item</div><input class="fi" id="orc-lv-n" placeholder="Ex.: pelúcia pequena"/></div>
    <div><div class="orc-lb">Qtd</div><input class="fi" id="orc-lv-q" type="number" min="1" value="1"/></div>
    <div><div class="orc-lb">Valor de venda (R$)</div><input class="fi" id="orc-lv-v" type="number" min="0" step="0.01" placeholder="Ex.: 35"/></div>
    <button type="button" class="btn btn-primary" onclick="orcLivreAdd()">+ Pôr</button></div>
    <div style="font-size:12px;color:var(--muted);margin-top:8px;">Para algo que não está na tabela. Esse valor entra no total como está, sem margem.</div>`;
}

function _htmlGerados() {
  carregarLista();
  if (!_lista) return '<div class="card" style="text-align:center;padding:30px;color:var(--muted);">Carregando…</div>';
  if (!_lista.length) return '<div class="card" style="text-align:center;padding:30px;color:var(--muted);">Nenhum orçamento gerado ainda.</div>';
  const dt = (d) => { try { return new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
  return `<div class="card">${_lista.map((x) => `<details style="border-bottom:1px solid var(--border);padding:10px 4px;">
    <summary style="cursor:pointer;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;list-style:none;">
      <span><b>${esc(x.clientName || 'Sem nome')}</b> <span style="color:var(--muted);font-size:12px;">${dt(x.createdAt)} · ${esc(x.criadoPor || '')}</span></span>
      <b style="color:var(--rose);">${brl(x.total)}</b></summary>
    <div class="orc-msg" style="margin:8px 0 0;">${esc(x.mensagem || '')}</div></details>`).join('')}</div>`;
}

function _htmlTabela() {
  const t = _tab;
  return `<div class="card" style="margin-bottom:12px;">
    ${t.exemplo ? '<div style="background:#FEF3C7;border:1px solid #FCD34D;color:#92400E;border-radius:10px;padding:8px 12px;font-size:12.5px;margin-bottom:10px;">⚠️ Tabela de exemplo. Troque pelos custos reais e salve.</div>' : ''}
    <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-end;">
      <div><div class="orc-lb">Margem (venda = custo ×)</div><input class="fi" id="orc-margem" type="number" min="1" step="0.05" style="width:120px;" value="${t.margem}"/></div>
      ${(t.maoDeObra || []).map((m, i) => `<div><div class="orc-lb">Mão de obra ${esc(m.l)} (R$)</div><input class="fi" data-orc-mo="${i}" type="number" min="0" step="0.5" style="width:140px;" value="${m.v}"/></div>`).join('')}
    </div></div>
    <div class="card">${GRUPOS.map((gr) => `<div class="orc-lb" style="margin-top:10px;">${gr.i} ${gr.l}</div>
      ${t.itens.filter((it) => it.grupo === gr.k).map((it) => `<div style="display:grid;grid-template-columns:2fr 120px 120px auto;gap:8px;align-items:center;margin-bottom:6px;">
        <input class="fi" data-orc-nome="${it.id}" value="${esc(it.nome)}"/>
        <input class="fi" data-orc-custo="${it.id}" type="number" min="0" step="0.01" value="${it.custo}" title="Custo"/>
        <span style="font-size:12.5px;color:var(--muted);">venda ${brl(venda(it))}</span>
        <button type="button" class="btn btn-ghost btn-xs" onclick="orcItemDel('${it.id}')">🗑️</button></div>`).join('')}
      <button type="button" class="btn btn-ghost btn-sm" onclick="orcItemAdd('${gr.k}')">+ Item em ${gr.l}</button>`).join('')}
      <div style="margin-top:14px;"><button type="button" class="btn btn-primary" onclick="orcSalvarTabela()">💾 Salvar tabela</button></div></div>`;
}
function _lerTabela() {
  const t = _tab;
  const m = Number(String(document.getElementById('orc-margem')?.value || '').replace(',', '.'));
  if (m > 0) t.margem = m;
  document.querySelectorAll('[data-orc-mo]').forEach((el) => { t.maoDeObra[+el.dataset.orcMo].v = Number(el.value) || 0; });
  t.itens.forEach((it) => {
    const n = document.querySelector(`[data-orc-nome="${it.id}"]`), c = document.querySelector(`[data-orc-custo="${it.id}"]`);
    if (n) it.nome = n.value.trim() || it.nome; if (c) it.custo = Number(String(c.value).replace(',', '.')) || 0;
  });
}

window.orcAba = (k) => { O().aba = k; if (k === 'gerados') carregarLista(true); _rr(); };
window.orcGrupo = (k) => { O().grupo = k; _rr(); };
window.orcCampo = (k, v) => { O()[k] = v; const m = document.querySelector('.orc-msg'); if (m) m.textContent = mensagem(); };
window.orcQtd = (id, d) => { const o = O(); o.qtd[id] = Math.max(0, (o.qtd[id] || 0) + d); _rr(); };
window.orcMo = (k) => { O().mo = k; _rr(); };
window.orcLivreAdd = () => {
  const n = document.getElementById('orc-lv-n')?.value.trim(), q = Math.max(1, Math.round(Number(document.getElementById('orc-lv-q')?.value) || 1)), v = Number(String(document.getElementById('orc-lv-v')?.value || '').replace(',', '.'));
  if (!n) return toast('Escreva o item', true); if (!(v >= 0)) return toast('Informe o valor', true);
  O().livres.push({ nome: n, qtd: q, valor: v }); _rr();
};
window.orcLivreDel = (i) => { O().livres.splice(i, 1); _rr(); };
window.orcLimpar = () => { const a = O().aba; S._orc = null; O().aba = a; _rr(); };
// Copiar = registra o orçamento (a gerência vê depois) e copia a mensagem.
window.orcCopiar = async (btn) => {
  const o = O(), c = calcular();
  if (!c.escolhidos.length && !c.livres.length) return toast('Escolha os itens do buquê', true);
  const txt = mensagem();
  try { await navigator.clipboard.writeText(txt); } catch { const a = document.createElement('textarea'); a.value = txt; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); }
  btn.textContent = '✅ Mensagem copiada';
  setTimeout(() => { btn.textContent = '📋 Copiar mensagem'; }, 1800);
  const assin = JSON.stringify([o.cliente, c.total, txt]);
  if (o._salvo === assin) return; // copiou de novo o mesmo: não duplica
  try {
    await POST('/orcamentos', {
      clientName: o.cliente.trim(), clientPhone: o.fone.trim(), notes: o.desc.trim(), total: c.total, status: 'Enviado',
      items: [...c.escolhidos.map((it) => ({ nome: it.nome, grupo: it.grupo, qtd: it.qtd, custo: it.custo })), ...c.livres.map((x) => ({ nome: x.nome, grupo: 'livre', qtd: x.qtd, valor: x.valor }))],
      maoDeObra: c.mo ? { nivel: c.mo.l, valor: c.mo.v } : null, margem: _tab.margem, mensagem: txt,
      criadoPor: S.user?.name || S.user?.nome || '', criadoPorId: String(S.user?._id || S.user?.colabId || ''), date: new Date().toISOString().slice(0, 10),
    });
    o._salvo = assin; _lista = null;
  } catch (e) { toast('Mensagem copiada, mas não consegui registrar o orçamento: ' + (e.message || ''), true); }
};
window.orcItemAdd = (g) => { _lerTabela(); _tab.itens.push({ id: 'it' + Date.now().toString(36), grupo: g, nome: 'Novo item', custo: 0 }); _rr(); };
window.orcItemDel = (id) => { _lerTabela(); _tab.itens = _tab.itens.filter((it) => it.id !== id); _rr(); };
window.orcSalvarTabela = async () => {
  _lerTabela(); delete _tab.exemplo;
  try { await PUT('/settings/orcamento-tabela', { value: _tab }); toast('💾 Tabela salva'); _rr(); }
  catch (e) { toast('Não salvou: ' + (e.message || ''), true); }
};
