// ── COMPROVANTE DO "FALTA PAGAR" DA RETIRADA (Marcia 10/dez/2026) ─────────
// As meninas da loja tiram a foto, mandam no grupo e anexam aqui (arquivo,
// arrastar ou Ctrl+V). A foto é reduzida antes de subir e some do banco
// sozinha em 30 dias. A gerência confere pela lista "📎 Comprovantes".
import { S } from '../state.js';
import { GET, POST } from './api.js';

export const ehGerencia = (u = S.user) => u?.role === 'Administrador' || u?.role === 'Gerente'
  || ['admin', 'gerente'].includes(String(u?.cargo || '').toLowerCase());

// Reduz a foto (lado maior 1280 px, JPEG 0,7) → data URL (~150–300 KB).
export function reduzirImagem(file, max = 1280) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error('Escolha uma imagem (foto ou print).'));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('Não consegui ler a imagem.'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Imagem inválida.'));
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.7));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

// HTML do campo de anexo (usar com ligarCampoComprovante depois de inserir).
export const campoComprovanteHtml = (id = 'cp') => `
  <div id="${id}-box" style="border:2px dashed #CBD5E1;border-radius:10px;padding:10px;text-align:center;background:#F8FAFC;margin-bottom:10px;">
    <div style="font-size:12px;font-weight:800;color:#334155;">📎 Comprovante do pagamento</div>
    <div style="font-size:11px;color:#64748B;margin:2px 0 8px;">Salve a foto que mandaram no grupo e anexe aqui — ou cole com <b>Ctrl+V</b>.</div>
    <label style="display:inline-block;background:#0EA5E9;color:#fff;font-weight:800;font-size:12px;padding:7px 14px;border-radius:8px;cursor:pointer;">Escolher foto
      <input type="file" accept="image/*" id="${id}-file" style="display:none;"></label>
    <div id="${id}-prev" style="margin-top:8px;"></div>
  </div>`;

// Liga o campo; devolve () => dataURL|null.
export function ligarCampoComprovante(id = 'cp', onChange = () => {}) {
  let dataUrl = null;
  const prev = () => document.getElementById(id + '-prev');
  const usar = async (file) => {
    try {
      dataUrl = await reduzirImagem(file);
      const p = prev(); if (p) p.innerHTML = `<img src="${dataUrl}" style="max-height:120px;max-width:100%;border-radius:8px;border:1px solid #E2E8F0;"><div style="font-size:11px;color:#059669;font-weight:800;margin-top:3px;">✅ Comprovante anexado</div>`;
      const b = document.getElementById(id + '-box'); if (b) { b.style.borderColor = '#10B981'; b.style.background = '#F0FDF4'; }
    } catch (e) { dataUrl = null; window.toast?.(e.message, true); }
    onChange(dataUrl);
  };
  document.getElementById(id + '-file')?.addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) usar(f); });
  const box = document.getElementById(id + '-box');
  box?.addEventListener('dragover', (e) => e.preventDefault());
  box?.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) usar(f); });
  const onPaste = (e) => {
    if (!document.getElementById(id + '-box')) { document.removeEventListener('paste', onPaste); return; }
    const it = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (it) { e.preventDefault(); usar(it.getAsFile()); }
  };
  document.addEventListener('paste', onPaste);
  return () => dataUrl;
}

export async function enviarComprovante(order, { metodo, valor, imagem, tipo = 'falta', detalhe = '' }) {
  return POST('/comprovantes', {
    orderId: order._id, orderNumber: order.orderNumber || order.numero || '',
    clientName: order.clientName || order.recipient || '', metodo, valor, imagem, tipo, detalhe,
  });
}

// ── Aviso no topo da gerência: "📎 3 a conferir" ──
let _pend = 0, _pendAt = 0, _pendBusca = false;
function _buscarPendentes(forcar = false) {
  if (_pendBusca || (!forcar && Date.now() - _pendAt < 120000)) return;
  _pendBusca = true;
  GET('/comprovantes/pendentes').then((r) => {
    const n = Number(r?.n) || 0, mudou = n !== _pend; _pend = n;
    if (mudou) import('../main.js').then(m => m.render()).catch(() => {});
  }).catch(() => {}).finally(() => { _pendBusca = false; _pendAt = Date.now(); });
}
export function renderComprovantesTopo() {
  if (!S.user || !ehGerencia()) return '';
  _buscarPendentes();
  return _pend ? `<button type="button" onclick="abrirComprovantes()" title="Comprovantes de pagamento para você conferir" style="display:inline-flex;align-items:center;gap:5px;background:#FEF3C7;border:1px solid #F59E0B;color:#92400E;padding:4px 11px;border-radius:20px;font-size:11px;font-weight:800;white-space:nowrap;cursor:pointer;">📎 ${_pend} a conferir</button>` : '';
}

// ── Lista pra gerência ─────────────────────────────────────────────
const _esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const _dt = (d) => { try { return new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
const _dtA = (d) => { try { return new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' às'); } catch (_) { return ''; } };
const _brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export async function abrirComprovantes() {
  document.querySelectorAll('details.rel-quick[open]').forEach(d => d.removeAttribute('open'));
  document.getElementById('fv-comprov')?.remove();
  const el = document.createElement('div');
  el.id = 'fv-comprov';
  el.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,23,42,.6);display:flex;align-items:flex-start;justify-content:center;padding:30px 12px;overflow:auto;';
  el.innerHTML = `<div style="background:#fff;border-radius:14px;max-width:760px;width:100%;padding:16px 18px;">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
      <div><div style="font-weight:900;font-size:17px;">📎 Comprovantes de pagamento</div>
      <div id="fv-cp-sub" style="font-size:12px;color:#64748B;">Carregando…</div></div>
      <button type="button" class="btn btn-ghost" id="fv-cp-x">Fechar</button></div>
    <div id="fv-cp-list" style="margin-top:12px;"></div></div>`;
  document.body.appendChild(el);
  const fechar = () => el.remove();
  el.addEventListener('click', (e) => { if (e.target === el) fechar(); });
  el.querySelector('#fv-cp-x').onclick = fechar;
  let dados;
  try { dados = await GET('/comprovantes'); } catch (e) { el.querySelector('#fv-cp-sub').textContent = 'Erro: ' + (e.message || ''); return; }
  const lista = dados?.comprovantes || [];
  const pend = lista.filter(c => !c.conferidoEm).length;
  _buscarPendentes(true);
  const _TIPO = { aprovacao: 'Aprovação do pedido', sinal: 'Sinal', falta: 'Falta pagar' };
  el.querySelector('#fv-cp-sub').textContent = `${lista.length} comprovante(s) · ${pend} a conferir · as fotos somem sozinhas após ${dados?.diasGuarda || 30} dias`;
  const box = el.querySelector('#fv-cp-list');
  if (!lista.length) { box.innerHTML = '<div style="padding:20px;text-align:center;color:#94A3B8;">Nenhum comprovante ainda.</div>'; return; }
  // Cartão para conferir com a foto (Marcia 17/dez): cliente, valor esperado,
  // quando o pedido foi feito e quando o comprovante chegou.
  const campo = (t, v, cor = '#1E293B', g = 14) => `<div style="min-width:0;"><div style="font-size:10px;font-weight:800;color:#64748B;text-transform:uppercase;letter-spacing:.4px;">${t}</div><div style="font-size:${g}px;font-weight:800;color:${cor};overflow-wrap:anywhere;">${v}</div></div>`;
  box.innerHTML = lista.map(c => {
    const p = c.pedido || {}, ok = !!c.conferidoEm;
    const total = Number(p.total) || 0, esperado = Number(c.valor) || total;
    // Aprovação do pedido inteiro com o total diferente do que foi aprovado.
    const mudou = c.tipo === 'aprovacao' && total > 0 && Math.abs(total - esperado) > 0.009;
    const parcial = c.tipo !== 'aprovacao' && total > 0 && Math.abs(total - esperado) > 0.009;
    return `<div style="border:1px solid ${ok ? '#BBF7D0' : '#FDE68A'};background:${ok ? '#F0FDF4' : '#FFFBEB'};border-radius:12px;padding:12px;margin-bottom:10px;">
    <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
      <div style="font-size:15px;font-weight:900;">Pedido #${_esc(String(p.numero || c.orderNumber || '').replace(/^PED-?/i, ''))} <span style="font-size:10px;font-weight:800;background:#E0F2FE;color:#075985;border-radius:999px;padding:2px 8px;vertical-align:middle;">${_TIPO[c.tipo] || _TIPO.falta}</span>${p.canal ? ` <span style="font-size:11px;font-weight:600;color:#64748B;">${_esc(p.canal)}${p.tipo ? ' · ' + _esc(p.tipo) : ''}</span>` : ''}</div>
      <div style="display:flex;gap:6px;">
        <button type="button" class="btn btn-ghost btn-sm" data-cp-ver="${c._id}">🖼️ Ver foto</button>
        <button type="button" class="btn btn-sm" style="background:${ok ? '#E2E8F0' : '#059669'};color:${ok ? '#334155' : '#fff'};" data-cp-conf="${c._id}" data-ok="${ok ? '0' : '1'}">${ok ? 'Desfazer' : '✅ Conferido'}</button>
      </div></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;">
      ${campo('💰 Valor esperado', _brl(esperado), '#B45309', 18)}
      ${campo('👤 Cliente', _esc(p.cliente || c.clientName || '—'))}
      ${campo('🏦 Entrou por', _esc(c.metodo || '—') + (c.detalhe ? ` <span style="font-weight:500;">(${_esc(c.detalhe)})</span>` : ''))}
      ${campo('🛒 Pedido feito em', p.criadoEm ? _dtA(p.criadoEm) : '—', '#1E293B', 13)}
      ${campo('📎 Foto enviada em', _dtA(c.criadoEm), '#1E293B', 13)}
      ${campo('🙋 Aprovado por', _esc(c.colabNome || '—'), '#1E293B', 13)}
    </div>
    ${parcial ? `<div style="font-size:12px;color:#475569;margin-top:8px;">Total do pedido: <b>${_brl(total)}</b>. Esse comprovante é só de uma parte.</div>` : ''}
    ${mudou ? `<div style="font-size:12px;background:#FEE2E2;border:1px solid #FCA5A5;color:#991B1B;border-radius:8px;padding:6px 9px;margin-top:8px;">⚠️ O total do pedido agora é <b>${_brl(total)}</b>, diferente do valor aprovado. Confira.</div>` : ''}
    ${ok ? `<div style="font-size:11.5px;color:#047857;margin-top:8px;">✅ Conferido por ${_esc(c.conferidoPor)} em ${_dt(c.conferidoEm)}</div>` : ''}
    <div id="fv-cp-img-${c._id}"></div></div>`;
  }).join('');
  box.querySelectorAll('[data-cp-ver]').forEach(b => b.onclick = async () => {
    const alvo = el.querySelector('#fv-cp-img-' + b.dataset.cpVer);
    if (alvo.innerHTML) { alvo.innerHTML = ''; return; }
    alvo.innerHTML = '<div style="font-size:12px;color:#64748B;margin-top:6px;">Carregando foto…</div>';
    try { const r = await GET('/comprovantes/' + b.dataset.cpVer + '/imagem'); alvo.innerHTML = `<a href="${r.imagem}" target="_blank" rel="noopener"><img src="${r.imagem}" style="max-width:100%;max-height:460px;border-radius:8px;margin-top:8px;border:1px solid #E2E8F0;"></a>`; }
    catch (e) { alvo.innerHTML = `<div style="color:#B91C1C;font-size:12px;margin-top:6px;">${_esc(e.message || 'Erro')}</div>`; }
  });
  box.querySelectorAll('[data-cp-conf]').forEach(b => b.onclick = async () => {
    try { await POST('/comprovantes/' + b.dataset.cpConf + '/conferir', { ok: b.dataset.ok === '1' }); abrirComprovantes(); }
    catch (e) { window.toast?.('Erro: ' + (e.message || ''), true); }
  });
}
