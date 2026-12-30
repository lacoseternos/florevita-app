// ── MÓDULO ARTE DE CANECA (Marcia 29/dez/2026) ───────────────
// Dois lados: frente = inicial + nome; verso = frase (Marcia 30/dez). 5 fundos. A arte é montada no próprio computador (canvas): o
// servidor só guarda os fundos trocados pela gerência (grupo "Arte de Caneca"
// das imagens prontas).
import { S } from '../state.js';
import { GET, POST, PATCH, DELETE } from '../services/api.js';
import { toast } from '../utils/helpers.js';
import { esc } from '../utils/formatters.js';
import { FUNDOS_PADRAO } from '../utils/canecaFundos.js';

export const GRUPO_CANECA = 'Arte de Caneca';
const DPI = 300;
const LS_MED = 'fv_caneca_medidas';
const FONTES = ['Great Vibes', 'Dancing Script', 'Parisienne', 'Allura', 'Alex Brush', 'Sacramento', 'Playfair Display', 'Cinzel', 'Cormorant Garamond', 'Poppins', 'Montserrat'];
const MED_PADRAO = { larg: 21, alt: 10, espelhar: false, copias: 1 };

// Lugar de cada texto: x/y = centro dele, de 0 a 1 dentro do PRÓPRIO lado da caneca; t = tamanho em %.
const lugaresPadrao = () => ({ ini: { x: .5, y: .35, t: 100 }, nome: { x: .5, y: .71, t: 100 }, frase: { x: .5, y: .46, t: 100 } });
const NOMES = { ini: 'Inicial', nome: 'Nome', frase: 'Frase' };
// fonte/cor = inicial e frase; fonteN/corN = nome (Marcia 30/dez: são letras diferentes).
const st = { fundo: 0, nome: '', frase: '', inicial: null, pedido: '', busca: '', lug: lugaresPadrao(), fonte: FUNDOS_PADRAO[0].fonte, fonteN: FUNDOS_PADRAO[0].fonteNome, cor: FUNDOS_PADRAO[0].cor, corN: FUNDOS_PADRAO[0].cor };
// inicial null = automática (1ª letra do nome); texto = a equipe digitou outra.
const inicialAuto = () => (st.nome.match(/\p{L}/u) || [''])[0].toUpperCase();
const inicial = () => (st.inicial === null ? inicialAuto() : st.inicial).trim();
let med = lerMedidas();
let _meus = {};          // posição (0–4) → imagem trocada pela gerência
let _carregou = false, _carregando = false;
const _imgs = new Map(); // id+versão → Image

function num(v, min, max, d) { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; }
function lerMedidas() {
  let m = {}; try { m = JSON.parse(localStorage.getItem(LS_MED) || '{}') || {}; } catch (_) {}
  return { larg: num(m.larg, 5, 28, MED_PADRAO.larg), alt: num(m.alt, 4, 19, MED_PADRAO.alt), espelhar: !!m.espelhar, trocar: !!m.trocar, copias: m.copias === 2 ? 2 : 1 };
}
function guardarMedidas() { try { localStorage.setItem(LS_MED, JSON.stringify(med)); } catch (_) {} }
const gerencia = () => /admin|gerente/.test(`${S.user?.cargo || ''} ${S.user?.role || ''}`.toLowerCase());
const nomeFundo = i => _meus[i]?.titulo || FUNDOS_PADRAO[i].nome;
const px = cm => Math.round(cm / 2.54 * DPI);
// Duas artes na mesma A4 deitada só quando cabem com margem de 5 mm e 4 mm entre elas.
const cabemDuas = () => med.alt * 2 <= 19.6;

async function render() { (await import('../main.js')).render(); }

// Cada fundo trocado pode guardar o seu ajuste (lugares, letras e cores) na legenda da imagem.
function lerAjuste(x) {
  let a; try { a = JSON.parse(x?.legenda || ''); } catch (_) { return null; }
  if (!a || typeof a !== 'object' || !a.lug) return null;
  const p = lugaresPadrao(), cor = v => /^#[0-9a-f]{6}$/i.test(v) ? v : '#333333', fon = v => FONTES.includes(v) ? v : FONTES[0];
  for (const k in p) { const q = a.lug[k] || {}; p[k] = { x: num(q.x, 0, 1, p[k].x), y: num(q.y, 0, 1, p[k].y), t: num(q.t, 40, 200, 100) }; }
  return { lug: p, fonte: fon(a.fonte), fonteN: fon(a.fonteN), cor: cor(a.cor), corN: cor(a.corN) };
}
function aplicarAjuste() {
  const i = st.fundo, f = FUNDOS_PADRAO[i], a = lerAjuste(_meus[i]);
  if (a) Object.assign(st, a);
  else { st.lug = lugaresPadrao(); if (!_meus[i]) Object.assign(st, { fonte: f.fonte, fonteN: f.fonteNome, cor: f.cor, corN: f.cor }); }
}
async function guardarAjuste() {
  const x = _meus[st.fundo]; if (!x) return;
  const b = document.getElementById('can-guardar'); b.disabled = true;
  try {
    const lug = {}; for (const k in st.lug) lug[k] = { x: +st.lug[k].x.toFixed(4), y: +st.lug[k].y.toFixed(4), t: st.lug[k].t };
    const legenda = JSON.stringify({ lug, fonte: st.fonte, fonteN: st.fonteN, cor: st.cor, corN: st.corN });
    await PATCH('/imagens-prontas/' + x._id, { legenda }); x.legenda = legenda;
    toast('✅ Ajuste guardado no fundo ' + nomeFundo(st.fundo));
  } catch (e) { toast('❌ ' + (e.message || 'Não consegui guardar'), true); } finally { b.disabled = false; }
}

async function carregarFundos(forcar) {
  if (_carregando || (_carregou && !forcar)) return;
  _carregando = true;
  try {
    const l = await GET('/imagens-prontas');
    _meus = {};
    for (const x of (Array.isArray(l) ? l : [])) if (x.grupo === GRUPO_CANECA && x.ordem >= 1 && x.ordem <= 5) _meus[x.ordem - 1] = x;
  } catch (_) { toast('Não consegui carregar os fundos trocados. Usando os provisórios.', true); }
  finally { _carregou = true; _carregando = false; }
  aplicarAjuste();
  if (S.page === 'canecas') render();
}
async function imagemDoFundo(i) {
  const x = _meus[i]; if (!x) return null;
  const k = x._id + '|' + x.updatedAt;
  if (!_imgs.has(k)) _imgs.set(k, (async () => {
    const r = await GET('/imagens-prontas/' + x._id);
    const im = new Image(); im.src = r.foto; await im.decode(); return im;
  })().catch(e => { _imgs.delete(k); throw e; }));
  return _imgs.get(k);
}

let _linkFontes = null;
function garantirFontes() {
  if (!_linkFontes) _linkFontes = new Promise(ok => {
    const l = document.createElement('link'); l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?' + ['Great+Vibes', 'Dancing+Script:wght@700', 'Parisienne', 'Allura', 'Alex+Brush', 'Sacramento', 'Playfair+Display:wght@700', 'Cinzel:wght@600', 'Cormorant+Garamond:wght@600', 'Poppins:wght@600', 'Montserrat:wght@600'].map(f => 'family=' + f).join('&') + '&display=swap';
    l.onload = ok; l.onerror = ok; document.head.appendChild(l); setTimeout(ok, 5000);
  });
  return _linkFontes;
}
const peso = f => ['Poppins', 'Cinzel', 'Cormorant Garamond', 'Montserrat'].includes(f) ? 600 : (f === 'Playfair Display' || f === 'Dancing Script') ? 700 : 400;
const fonteCss = (f, t) => `${peso(f)} ${t}px "${f}", "Georgia", serif`;
async function carregarFonte(f, txt) {
  await garantirFontes();
  try { await Promise.race([document.fonts.load(fonteCss(f, 60), txt || 'Aá'), new Promise(r => setTimeout(r, 4000))]); } catch (_) {}
}

function quebrar(c, txt, larg) {
  const out = [];
  for (const par of String(txt || '').split('\n')) {
    let l = '';
    for (const p of par.trim().split(/\s+/).filter(Boolean)) { const t = l ? l + ' ' + p : p; if (l && c.measureText(t).width > larg) { out.push(l); l = p; } else l = t; }
    if (l) out.push(l);
  }
  return out;
}
// O texto diminui sozinho até caber no lado dele (largura e altura).
const medir = (c, t, tam, fonte) => { c.font = fonteCss(fonte, tam); return c.measureText(t); };
function bloco(c, txt, tam, larg, altMax, fonte) {
  for (let v = 0; ; v++, tam *= .96) {
    medir(c, '', tam, fonte); const l = quebrar(c, txt, larg);
    const w = Math.max(0, ...l.map(x => medir(c, x, tam, fonte).width)), alt = l.length * tam * 1.2;
    if ((w <= larg && alt <= altMax) || tam < 8 || v > 90) return { l, tam, alt, w };
  }
}
function pintar(c, t, x, y, tam, fonte, cor) {
  c.font = fonteCss(fonte, tam); c.lineJoin = 'round'; c.fillStyle = cor;
  // Contorno claro bem suave, pra letra não sumir em cima de foto.
  c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = tam * .05; c.strokeText(t, x, y); c.fillText(t, x, y);
}
// Centro pedido, sem deixar o texto sair do lado dele.
const dentro = (v, tam, max) => { const m = max * .025 + tam / 2; return m * 2 >= max ? max / 2 : Math.min(max - m, Math.max(m, v)); };
let _caixas = {}; // onde cada texto ficou (0 a 1 da arte aberta), pra arrastar com o mouse
function escreverTudo(c, L, A) {
  const W = L / 2, xF = med.trocar ? W : 0, xV = med.trocar ? 0 : W, cx = {}; _caixas = cx;
  const marca = (k, x, y, w, h) => { cx[k] = { x: x / L, y: y / A, w: w / L, h: h / A }; };
  const ini = inicial(), nome = st.nome.trim(), frase = st.frase.trim();
  if (ini) {
    // Mede o desenho real da letra: as cursivas passam bastante da linha.
    const p = st.lug.ini, m = medir(c, ini, 200, st.fonte), h0 = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, wAd = m.width;
    c.textAlign = 'left'; c.textBaseline = 'alphabetic'; const m2 = medir(c, ini, 200, st.fonte), w0 = m2.actualBoundingBoxLeft + m2.actualBoundingBoxRight || wAd;
    const e = Math.min(A * .42 * p.t / 100 / h0, W * .9 / w0, A * .92 / h0, (W * .66 * Math.max(1, p.t / 100)) / w0), w = w0 * e, h = h0 * e;
    const x = xF + dentro(p.x * W, w, W) - w / 2, y = dentro(p.y * A, h, A) - h / 2;
    pintar(c, ini, x + m2.actualBoundingBoxLeft * e, y + m2.actualBoundingBoxAscent * e, 200 * e, st.fonte, st.cor); marca('ini', x, y, w, h);
  }
  const texto = (k, txt, tam, altMax, x0, fonte, cor) => {
    const p = st.lug[k], z = p.t / 100, larg = W * Math.min(.92, .66 * Math.max(1, z)); let t = tam * z;
    if (k === 'nome') { const w = medir(c, txt, t, fonte).width; if (w > larg && larg / w >= .6) t *= larg / w * .99; } // cabe numa linha só, um pouco menor
    const b = bloco(c, txt, t, larg, Math.min(A * .92, altMax * Math.max(1, z)), fonte);
    const x = x0 + dentro(p.x * W, b.w, W), y = dentro(p.y * A, b.alt, A) - b.alt / 2;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    b.l.forEach((l, i) => pintar(c, l, x, y + b.tam * 1.2 * (i + .5), b.tam, fonte, cor)); marca(k, x - b.w / 2, y, b.w, b.alt);
  };
  if (nome) texto('nome', nome, A * .15, A * .28, xF, st.fonteN, st.corN);
  if (frase) texto('frase', frase, A * .135, A * .66, xV, st.fonte, st.cor);
}
const umLado = im => im.naturalWidth / im.naturalHeight < 1.5;
async function montarArte(largPx) {
  const L = largPx, A = Math.round(largPx * med.alt / med.larg);
  const cv = document.createElement('canvas'); cv.width = L; cv.height = A; const c = cv.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, L, A);
  const [im] = await Promise.all([imagemDoFundo(st.fundo), carregarFonte(st.fonte, inicial() + st.frase), carregarFonte(st.fonteN, st.nome)]);
  if (im) {
    // Imagem deitada cobre a caneca toda; quadrada ou em pé se repete nos dois lados.
    const n = umLado(im) ? 2 : 1, W = L / n, k = Math.max(W / im.naturalWidth, A / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k;
    for (let i = 0; i < n; i++) { c.save(); c.beginPath(); c.rect(W * i, 0, W, A); c.clip(); c.drawImage(im, W * i + (W - w) / 2, (A - h) / 2, w, h); c.restore(); }
  }
  else FUNDOS_PADRAO[st.fundo].desenhar(c, L, A);
  escreverTudo(c, L, A);
  return cv;
}

// Caneca de mentira: enrola a arte num cilindro (diâmetro 8,2 cm).
function desenharCaneca(cv, arte, centro, alca) {
  const c = cv.getContext('2d'), W = cv.width, H = cv.height; c.clearRect(0, 0, W, H);
  const cw = W * .68, x0 = alca === 'dir' ? W * .04 : alca ? W * .28 : W * .16, y0 = H * .09, ch = H * .82, ry = cw * .055;
  if (alca) {
  c.strokeStyle = '#E7E9ED'; c.lineWidth = W * .07; c.beginPath();
  const ax = alca === 'dir' ? x0 + cw : x0; c.ellipse(ax, y0 + ch * .48, W * .16, ch * .3, 0, alca === 'dir' ? -Math.PI / 2 : Math.PI / 2, alca === 'dir' ? Math.PI / 2 : Math.PI * 1.5); c.stroke(); }
  c.save(); c.beginPath(); c.moveTo(x0, y0); c.ellipse(x0 + cw / 2, y0, cw / 2, ry, 0, Math.PI, 0, true); c.lineTo(x0 + cw, y0 + ch);
  c.ellipse(x0 + cw / 2, y0 + ch, cw / 2, ry, 0, 0, Math.PI); c.closePath(); c.fillStyle = '#fff'; c.fill(); c.clip();
  const cmPx = arte.width / med.larg, raio = 4.1, altArte = Math.min(ch * .97, ch * med.alt / 9.8), topo = y0 + (ch - altArte) / 2;
  for (let i = 0; i < cw; i++) { const s = (i + .5) / cw * 2 - 1, sx = (centro + Math.asin(s) * raio) * cmPx; if (sx < 0 || sx >= arte.width - 1) continue; c.drawImage(arte, sx, 0, 1.5, arte.height, x0 + i, topo + ry * Math.sqrt(1 - s * s), 1.4, altArte); }
  const g = c.createLinearGradient(x0, 0, x0 + cw, 0); g.addColorStop(0, 'rgba(40,30,40,.3)'); g.addColorStop(.18, 'rgba(255,255,255,.12)'); g.addColorStop(.5, 'rgba(255,255,255,0)'); g.addColorStop(.85, 'rgba(40,30,40,.05)'); g.addColorStop(1, 'rgba(40,30,40,.3)');
  c.fillStyle = g; c.fillRect(x0, 0, cw, H); c.restore();
  c.fillStyle = '#F1F2F4'; c.strokeStyle = '#D5D8DE'; c.lineWidth = 2; c.beginPath(); c.ellipse(x0 + cw / 2, y0, cw / 2, ry, 0, 0, 7); c.fill(); c.stroke();
}

let _arte = null, _sel = '', _sobre = '', _guia = false;
// Arte aberta + contorno do texto escolhido (o contorno não sai na impressão).
function desenharPlana() {
  const pl = document.getElementById('can-plana'); if (!pl || !_arte) return;
  if (pl.width !== _arte.width || pl.height !== _arte.height) { pl.width = _arte.width; pl.height = _arte.height; }
  const c = pl.getContext('2d'), L = pl.width, A = pl.height; c.drawImage(_arte, 0, 0);
  for (const k of new Set([_sobre, _sel])) {
    const b = _caixas[k]; if (!b) continue;
    c.setLineDash([9, 6]); c.lineWidth = k === _sel ? 3 : 2; c.strokeStyle = '#2563EB'; c.strokeRect(b.x * L - 8, b.y * A - 8, b.w * L + 16, b.h * A + 16);
    if (k === _sel && _guia) { const x = L * (b.x + b.w / 2 < .5 ? .25 : .75); c.strokeStyle = '#DB2777'; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, A); c.stroke(); }
  }
  c.setLineDash([]);
}
// Uma montagem por vez: enquanto arrasta, o pedido mais novo entra no fim da atual.
let _rodando = false, _denovo = false;
async function atualizar() {
  if (_rodando) { _denovo = true; return; }
  _rodando = true;
  try {
    do {
      _denovo = false; _arte = await montarArte(1100);
      const m1 = document.getElementById('can-m1'); if (!m1) return;
      desenharPlana();
      // O meio da arte fica no lado oposto à alça: por isso a metade esquerda
      // aparece com a alça à esquerda e a direita com a alça à direita.
      const fr = med.trocar;
      desenharCaneca(m1, _arte, med.larg * (fr ? .75 : .25), fr ? 'dir' : 'esq');
      desenharCaneca(document.getElementById('can-m2'), _arte, med.larg * (fr ? .25 : .75), fr ? 'esq' : 'dir');
    } while (_denovo);
  } catch (e) { console.warn('[caneca]', e); toast('❌ Não consegui abrir este fundo', true); }
  finally { _rodando = false; if (_denovo) atualizar(); }
}
let _espera = null;
const logo = () => { clearTimeout(_espera); _espera = setTimeout(atualizar, 120); };

// Arrastar os textos na arte aberta (mouse, dedo ou setas do teclado).
function ligarArrasto(pl) {
  const ponto = e => { const b = pl.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }; };
  const pega = p => ['nome', 'ini', 'frase'].find(k => { const b = _caixas[k]; return b && p.x > b.x - .015 && p.x < b.x + b.w + .015 && p.y > b.y - .03 && p.y < b.y + b.h + .03; }) || '';
  const lado = k => (k === 'frase') !== med.trocar ? .5 : 0;
  // Parte de onde o texto está de verdade (ele pode ter sido segurado na borda).
  const centro = k => { const b = _caixas[k]; return { x: (b.x + b.w / 2 - lado(k)) * 2, y: b.y + b.h / 2 }; };
  let ini = null;
  pl.onpointerdown = e => { const p = ponto(e), k = pega(p); _sel = k; if (k) { ini = { p, c: centro(k) }; pl.setPointerCapture(e.pointerId); pl.focus({ preventScroll: true }); e.preventDefault(); } desenharPlana(); };
  pl.onpointermove = e => {
    const p = ponto(e);
    if (!ini) { const k = pega(p); pl.style.cursor = k ? 'grab' : 'default'; if (k !== _sobre) { _sobre = k; desenharPlana(); } return; }
    pl.style.cursor = 'grabbing';
    let x = ini.c.x + (p.x - ini.p.x) * 2; const y = ini.c.y + (p.y - ini.p.y);
    _guia = Math.abs(x - .5) < .025; if (_guia) x = .5; // gruda no meio do lado
    Object.assign(st.lug[_sel], { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }); atualizar();
  };
  pl.onpointerup = pl.onpointercancel = () => { ini = null; _guia = false; pl.style.cursor = 'default'; desenharPlana(); };
  pl.onpointerleave = () => { if (!ini && _sobre) { _sobre = ''; desenharPlana(); } };
  pl.onblur = () => { _sel = ''; desenharPlana(); };
  pl.onkeydown = e => {
    const d = { ArrowLeft: [-.01, 0], ArrowRight: [.01, 0], ArrowUp: [0, -.01], ArrowDown: [0, .01] }[e.key]; if (!d || !_caixas[_sel]) return;
    e.preventDefault(); const c = centro(_sel); Object.assign(st.lug[_sel], { x: c.x + d[0], y: c.y + d[1] }); atualizar();
  };
}

// ── Pedidos com caneca ainda não entregues ───────────────────
function pedidosComCaneca() {
  const q = st.busca.trim().toLowerCase(), l = [];
  for (const o of (S.orders || [])) {
    if (/entregue|cancelad/i.test(o.status || '')) continue;
    (o.items || []).forEach((it, i) => {
      const z = it.customizacao || {};
      if (!z.canecaNome && !/caneca/i.test(it.name || '')) return;
      const n = String(o.orderNumber || o.numero || '').replace(/^PED-?/i, '');
      if (q && !`${n} ${o.clientName || ''} ${o.recipient || ''} ${z.canecaNome || ''}`.toLowerCase().includes(q)) return;
      l.push({ k: o._id + ':' + i, n, cliente: o.clientName || o.recipient || '', dia: String(o.scheduledDate || '').slice(0, 10), produto: it.name || 'Caneca', qtd: Number(it.qty) || 1, nome: z.canecaNome || '', frase: z.canecaFrase || '', obs: String(o.notes || '').trim() });
    });
  }
  return l.sort((a, b) => a.dia.localeCompare(b.dia) || a.n.localeCompare(b.n)).slice(0, 60);
}
function listaPedidos() {
  const l = pedidosComCaneca();
  if (!l.length) return `<div style="padding:18px 6px;text-align:center;color:#94A3B8;font-size:13px;">${st.busca ? 'Nenhuma caneca com essa busca' : 'Nenhum pedido com caneca em aberto'}</div>`;
  return l.map(p => `<button type="button" data-can-pedido="${esc(p.k)}" style="display:block;width:100%;text-align:left;background:${st.pedido === p.k ? '#FDF2F4' : '#fff'};border:1.5px solid ${st.pedido === p.k ? '#9F1239' : '#E2E8F0'};border-radius:10px;padding:9px 11px;margin-bottom:7px;cursor:pointer;">
      <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;"><b style="color:#9F1239;">#${esc(p.n)}</b><span style="color:#64748B;">${esc(p.dia.split('-').reverse().slice(0, 2).join('/'))}</span></div>
      <div style="font-size:12.5px;color:#1E293B;font-weight:600;margin-top:2px;">${esc(p.cliente)}</div>
      <div style="font-size:11.5px;color:#64748B;">${p.qtd > 1 ? p.qtd + '× ' : ''}${esc(p.produto)}</div>
      ${p.nome || p.frase ? `<div style="font-size:12px;color:#15803D;margin-top:3px;">${esc(p.nome)}${p.frase ? ` “${esc(p.frase)}”` : ''}</div>` : `<div style="font-size:11.5px;color:#B45309;margin-top:3px;">Sem nome preenchido${p.obs ? '. Observação: ' + esc(p.obs.slice(0, 140)) : ''}</div>`}
    </button>`).join('');
}

// ── TELA ─────────────────────────────────────────────────────
export function renderCanecas() {
  if (!_carregou) carregarFundos();
  const rot = 'font-size:12px;font-weight:700;color:#475569;display:block;margin:0 0 5px;';
  return `<style>
    .can-grade{display:grid;grid-template-columns:270px minmax(0,1fr) 300px;gap:16px;align-items:start;}
    .can-fundos{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:9px;}
    @media(max-width:1180px){.can-grade{grid-template-columns:minmax(0,1fr) 290px;}.can-ped{grid-column:1/-1;order:3;}}
    @media(max-width:760px){.can-grade{grid-template-columns:minmax(0,1fr);}}
  </style>
  <div class="can-grade">
    <div class="card can-ped" style="padding:14px;">
      <div class="card-title" style="margin-bottom:8px;">Pedidos com caneca</div>
      <input class="fi" id="can-busca" placeholder="Buscar pedido ou cliente..." value="${esc(st.busca)}" style="margin-bottom:9px;font-size:12px;"/>
      <div id="can-lista" style="max-height:520px;overflow-y:auto;">${listaPedidos()}</div>
    </div>
    <div style="min-width:0;">
      <div class="card" style="padding:14px;margin-bottom:14px;">
        <div class="card-title" style="margin-bottom:9px;">1. Escolha o fundo</div>
        <div class="can-fundos">${FUNDOS_PADRAO.map((f, i) => `<div>
          <button type="button" data-can-fundo="${i}" aria-pressed="${st.fundo === i}" style="display:block;width:100%;padding:0;border:3px solid ${st.fundo === i ? '#9F1239' : '#E2E8F0'};border-radius:10px;overflow:hidden;cursor:pointer;background:#fff;">
            ${_meus[i] ? `<img src="${esc(_meus[i].miniatura)}" alt="" style="display:block;width:100%;aspect-ratio:${med.larg}/${med.alt};object-fit:cover;"/>` : `<canvas data-can-mini="${i}" width="260" height="${Math.round(260 * med.alt / med.larg)}" style="display:block;width:100%;"></canvas>`}
            <span style="display:block;font-size:11.5px;font-weight:700;color:#334155;padding:5px 4px;">${esc(nomeFundo(i))}</span></button>
          ${gerencia() ? `<div style="display:flex;gap:8px;justify-content:center;margin-top:3px;font-size:11px;"><label style="color:#9F1239;font-weight:700;cursor:pointer;text-decoration:underline;">Trocar<input type="file" accept="image/*" data-can-trocar="${i}" style="display:none;"/></label>${_meus[i] ? `<button type="button" data-can-voltar="${i}" style="background:none;border:none;padding:0;font-size:11px;color:#64748B;text-decoration:underline;cursor:pointer;">Original</button>` : ''}</div>` : ''}
        </div>`).join('')}</div>
      </div>
      <div class="card" style="padding:14px;">
        <div class="card-title" style="margin-bottom:9px;">Como vai ficar</div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,230px));justify-content:center;gap:18px;">${[1, 2].map(n => `<div style="text-align:center;"><canvas id="can-m${n}" width="420" height="400" style="width:100%;"></canvas><div style="font-size:11px;color:#64748B;">${['Frente', 'Verso'][n - 1]}</div></div>`).join('')}</div>
        <div style="font-size:11.5px;color:#64748B;margin:12px 0 5px;">Arte aberta (${String(med.larg).replace('.', ',')} × ${String(med.alt).replace('.', ',')} cm). <b style="color:#9F1239;">Arraste a inicial, o nome ou a frase para o lugar que quiser.</b></div>
        <canvas id="can-plana" tabindex="0" aria-label="Arte aberta: arraste os textos" style="width:100%;display:block;outline:none;touch-action:none;border:1px solid #E2E8F0;border-radius:8px;"></canvas>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px;">
          <button type="button" class="btn btn-ghost btn-sm" id="can-centro">Voltar ao lugar padrão</button>
          ${gerencia() ? (_meus[st.fundo] ? '<button type="button" class="btn btn-primary btn-sm" id="can-guardar">💾 Guardar ajuste neste fundo</button><span style="font-size:11.5px;color:#64748B;">Lugares, letras e cores ficam prontos para toda a equipe.</span>' : '<span style="font-size:11.5px;color:#64748B;">Ao trocar este fundo pelo seu, você poderá guardar o ajuste dele.</span>') : ''}
        </div>
      </div>
    </div>
    <div class="card" style="padding:14px;">
      <div class="card-title" style="margin-bottom:9px;">2. Escreva</div>
      <div style="display:grid;grid-template-columns:78px 1fr;gap:9px;margin-bottom:11px;">
        <div><label style="${rot}" for="can-inicial">Inicial</label><input class="fi" id="can-inicial" maxlength="5" value="${esc(inicial())}" style="text-align:center;font-weight:700;"/></div>
        <div><label style="${rot}" for="can-nome">Nome (frente)</label><input class="fi" id="can-nome" maxlength="60" value="${esc(st.nome)}" placeholder="Ex.: Ana Clara"/></div>
      </div>
      <label style="${rot}" for="can-frase">Frase (verso)</label><textarea class="fi" id="can-frase" maxlength="160" rows="3" placeholder="Ex.: Você é especial" style="margin-bottom:11px;resize:vertical;">${esc(st.frase)}</textarea>
      ${[['can-fonte', 'can-cor', 'Letra da inicial e da frase', st.fonte, st.cor], ['can-fonten', 'can-corn', 'Letra do nome', st.fonteN, st.corN]].map(([a, b, t, fo, co]) => `<div style="display:grid;grid-template-columns:1fr 58px;gap:9px;margin-bottom:11px;">
        <div><label style="${rot}" for="${a}">${t}</label><select class="fi" id="${a}" style="font-family:'${fo}';font-size:16px;">${FONTES.map(f => `<option style="font-family:'${f}';font-size:17px;" ${fo === f ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
        <div><label style="${rot}" for="${b}">Cor</label><input type="color" id="${b}" value="${esc(co)}" style="width:100%;height:38px;border:1px solid #E2E8F0;border-radius:8px;padding:3px;background:#fff;cursor:pointer;"/></div>
      </div>`).join('')}
      ${Object.keys(NOMES).map(k => `<label style="${rot}" for="can-t-${k}">Tamanho: ${NOMES[k].toLowerCase()}</label><input type="range" id="can-t-${k}" data-can-tam="${k}" min="40" max="200" value="${st.lug[k].t}" style="width:100%;margin-bottom:9px;"/>`).join('')}
      <div class="card-title" style="margin:4px 0 9px;border-top:1px solid #E2E8F0;padding-top:13px;">3. Imprima</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:9px;">
        <div><label style="${rot}" for="can-larg">Largura (cm)</label><input class="fi" id="can-larg" inputmode="decimal" value="${String(med.larg).replace('.', ',')}"/></div>
        <div><label style="${rot}" for="can-alt">Altura (cm)</label><input class="fi" id="can-alt" inputmode="decimal" value="${String(med.alt).replace('.', ',')}"/></div>
      </div>
      <label style="display:flex;gap:8px;align-items:center;font-size:12.5px;color:#334155;margin-bottom:7px;cursor:pointer;"><input type="checkbox" id="can-espelho" ${med.espelhar ? 'checked' : ''}/> Espelhar (para sublimação)</label>
      <label style="display:flex;gap:8px;align-items:center;font-size:12.5px;color:#334155;margin-bottom:7px;cursor:pointer;"><input type="checkbox" id="can-trocar" ${med.trocar ? 'checked' : ''}/> Inverter frente e verso</label>
      <label style="display:flex;gap:8px;align-items:center;font-size:12.5px;color:#334155;margin-bottom:12px;cursor:pointer;"><input type="checkbox" id="can-duas" ${med.copias === 2 && cabemDuas() ? 'checked' : ''} ${cabemDuas() ? '' : 'disabled'}/> Duas iguais na mesma folha${cabemDuas() ? '' : ' (só até 9,8 cm de altura)'}</label>
      <button type="button" class="btn btn-primary" id="can-imprimir" style="width:100%;margin-bottom:8px;">🖨️ Imprimir em A4</button>
      <button type="button" class="btn btn-ghost" id="can-baixar" style="width:100%;margin-bottom:8px;">⬇️ Baixar imagem</button>
      <button type="button" id="can-limpar" style="width:100%;background:none;border:none;color:#64748B;font-size:12px;text-decoration:underline;cursor:pointer;">Limpar e começar outra</button>
    </div>
  </div>`;
}

// ── SAÍDA ────────────────────────────────────────────────────
// Grava 300 dpi no PNG, senão outros programas abrem no tamanho errado.
async function pngComDpi(cv) {
  const b = new Uint8Array(await (await new Promise(r => cv.toBlob(r, 'image/png'))).arrayBuffer());
  const ch = new Uint8Array(21), d = new DataView(ch.buffer), ppm = Math.round(DPI / .0254);
  d.setUint32(0, 9); ch.set([112, 72, 89, 115], 4); d.setUint32(8, ppm); d.setUint32(12, ppm); ch[16] = 1;
  let crc = -1; for (let i = 4; i < 17; i++) { crc ^= ch[i]; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1)); }
  d.setUint32(17, (crc ^ -1) >>> 0);
  return new Blob([b.subarray(0, 33), ch, b.subarray(33)], { type: 'image/png' });
}
async function arteFinal() {
  const a = await montarArte(px(med.larg)); if (!med.espelhar) return a;
  const e = document.createElement('canvas'); e.width = a.width; e.height = a.height; const c = e.getContext('2d'); c.translate(a.width, 0); c.scale(-1, 1); c.drawImage(a, 0, 0); return e;
}
const vazia = () => !inicial() && !st.nome.trim() && !st.frase.trim();
async function comBotao(id, fn) {
  const falta = vazia() ? 'sem nome e sem frase' : !st.frase.trim() ? 'sem a frase do verso' : !st.nome.trim() ? 'sem o nome da frente' : '';
  if (falta && !confirm(`A arte está ${falta}. Continuar assim?`)) return;
  const b = document.getElementById(id), t = b.textContent; b.disabled = true; b.textContent = 'Preparando…';
  try {
    await Promise.all([carregarFonte(st.fonte, inicial() + st.frase), carregarFonte(st.fonteN, st.nome)]);
    const ok = [inicial() + st.frase.trim() && st.fonte, st.nome.trim() && st.fonteN].filter(Boolean).every(x => [...document.fonts].some(f => f.family.replace(/["']/g, '') === x && f.status === 'loaded'));
    if (!vazia() && !ok && !confirm('A letra escolhida não carregou (internet?). A arte sairia com outra letra. Continuar mesmo assim?')) return;
    await fn();
  } catch (e) { toast('❌ ' + (e.message || 'Não consegui gerar a arte'), true); } finally { b.disabled = false; b.textContent = t; }
}
async function baixar() {
  const url = URL.createObjectURL(await pngComDpi(await arteFinal())), a = document.createElement('a');
  a.href = url; a.download = 'caneca-' + ((st.nome || st.frase || 'arte').normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/\s+/g, '-').slice(0, 40).toLowerCase() || 'arte') + (med.espelhar ? '-espelhada' : '') + '.png';
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000); toast('⬇️ Arte baixada');
}
async function imprimir() {
  const url = URL.createObjectURL(await pngComDpi(await arteFinal())), n = med.copias === 2 && cabemDuas() ? 2 : 1;
  document.getElementById('can-print')?.remove();
  const f = document.createElement('iframe'); f.id = 'can-print'; f.style.cssText = 'position:fixed;width:0;height:0;border:0;left:-9999px;'; document.body.appendChild(f);
  const img = `<img src="${url}" style="display:block;width:${med.larg}cm;height:${med.alt}cm;"/>`, d = f.contentDocument;
  d.open(); d.write(`<!DOCTYPE html><html><head><title>Arte de caneca</title><style>@page{size:A4 landscape;margin:0}*{margin:0;box-sizing:border-box}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.f{width:297mm;height:209mm;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4mm;overflow:hidden}</style></head><body><div class="f">${img.repeat(n)}</div></body></html>`); d.close();
  await Promise.all([...d.images].map(i => i.decode())); f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => URL.revokeObjectURL(url), 120000);
}

async function trocarFundo(i, file) {
  toast('⏳ Salvando o fundo…');
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    // Corta na proporção da arte e guarda no máximo 2.400 px (21 cm em ~300 dpi).
    const gera = (w, q) => { const L = w, A = Math.round(w * med.alt / (umLado(im) ? med.larg / 2 : med.larg)), c = document.createElement('canvas'); c.width = L; c.height = A; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, L, A); const k = Math.max(L / im.naturalWidth, A / im.naturalHeight), iw = im.naturalWidth * k, ih = im.naturalHeight * k; x.drawImage(im, (L - iw) / 2, (A - ih) / 2, iw, ih); return c.toDataURL('image/jpeg', q); };
    const body = { grupo: GRUPO_CANECA, titulo: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 24) || 'Fundo ' + (i + 1), ordem: i + 1, foto: gera(umLado(im) ? 1240 : 2400, .92), miniatura: gera(300, .8) };
    if (_meus[i]) await PATCH('/imagens-prontas/' + _meus[i]._id, body); else await POST('/imagens-prontas', body);
    st.fundo = i; await carregarFundos(true);
    const pequena = im.naturalWidth < (umLado(im) ? 800 : 1600);
    toast(pequena ? '⚠️ Fundo salvo, mas a imagem é pequena e pode sair borrada.' : umLado(im) ? '✅ Fundo trocado. A imagem se repete na frente e no verso.' : '✅ Fundo trocado para toda a equipe', pequena);
  } catch (e) { toast('❌ ' + (e.message || 'Use uma imagem JPG ou PNG'), true); } finally { URL.revokeObjectURL(url); }
}

export function bindCanecas() {
  const $ = id => document.getElementById(id); if (!$('can-nome')) return;
  document.querySelectorAll('[data-can-mini]').forEach(cv => FUNDOS_PADRAO[+cv.dataset.canMini].desenhar(cv.getContext('2d'), cv.width, cv.height));
  document.querySelectorAll('[data-can-fundo]').forEach(b => b.onclick = () => { const i = +b.dataset.canFundo; if (i === st.fundo) return; st.fundo = i; aplicarAjuste(); render(); });
  document.querySelectorAll('[data-can-trocar]').forEach(x => x.onchange = () => x.files[0] && trocarFundo(+x.dataset.canTrocar, x.files[0]));
  document.querySelectorAll('[data-can-voltar]').forEach(b => b.onclick = async () => { const x = _meus[+b.dataset.canVoltar]; if (!x || !confirm('Voltar ao fundo original? A imagem que está agora será apagada.')) return; try { await DELETE('/imagens-prontas/' + x._id); await carregarFundos(true); toast('Fundo original de volta'); } catch (e) { toast('❌ ' + (e.message || 'Não consegui voltar'), true); } });
  const pedidos = () => document.querySelectorAll('[data-can-pedido]').forEach(b => b.onclick = () => { const p = pedidosComCaneca().find(x => x.k === b.dataset.canPedido); if (!p) return; st.pedido = p.k; st.nome = p.nome; st.frase = p.frase; st.inicial = null; render(); });
  pedidos();
  $('can-busca').oninput = e => { st.busca = e.target.value; $('can-lista').innerHTML = listaPedidos(); pedidos(); };
  for (const [id, k] of [['can-nome', 'nome'], ['can-frase', 'frase'], ['can-cor', 'cor'], ['can-corn', 'corN'], ['can-inicial', 'inicial']]) $(id).oninput = e => { st[k] = e.target.value; if (k === 'nome' && st.inicial === null) $('can-inicial').value = inicial(); logo(); };
  document.querySelectorAll('[data-can-tam]').forEach(x => x.oninput = () => { st.lug[x.dataset.canTam].t = +x.value; atualizar(); });
  for (const [id, k] of [['can-fonte', 'fonte'], ['can-fonten', 'fonteN']]) $(id).onchange = e => { st[k] = e.target.value; e.target.style.fontFamily = `'${st[k]}'`; atualizar(); };
  ligarArrasto($('can-plana'));
  $('can-centro').onclick = () => { st.lug = lugaresPadrao(); render(); };
  if ($('can-guardar')) $('can-guardar').onclick = guardarAjuste;
  garantirFontes();
  const medida = () => { med.larg = num($('can-larg').value, 5, 28, MED_PADRAO.larg); med.alt = num($('can-alt').value, 4, 19, MED_PADRAO.alt); guardarMedidas(); render(); };
  $('can-larg').onchange = medida; $('can-alt').onchange = medida;
  $('can-espelho').onchange = e => { med.espelhar = e.target.checked; guardarMedidas(); };
  $('can-trocar').onchange = e => { med.trocar = e.target.checked; guardarMedidas(); atualizar(); };
  $('can-duas').onchange = e => { med.copias = e.target.checked ? 2 : 1; guardarMedidas(); };
  $('can-imprimir').onclick = () => comBotao('can-imprimir', imprimir);
  $('can-baixar').onclick = () => comBotao('can-baixar', baixar);
  $('can-limpar').onclick = () => { Object.assign(st, { nome: '', frase: '', inicial: null, pedido: '' }); aplicarAjuste(); render(); };
  atualizar();
}
