// 🖨️ Comanda impressa — igual pra todos os logins (Marcia 29/dez/2026).
// O sistema não sabe se o papel saiu: só fica verde quando a expedição confirma.
//   'falta' vermelho · 'ok' verde · 'mudou' amarelo (editado depois de impresso)
import { S } from '../state.js';
import { POST } from './api.js';
import { can, _isEntregador } from './auth.js';
import { esc } from '../utils/formatters.js';
import { toast } from '../utils/helpers.js';

const ms = d => { const t = d ? new Date(d).getTime() : 0; return Number.isFinite(t) ? t : 0; };
const hora = d => new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const nome = n => String(n || '').trim().split(/\s+/).slice(0, 2).join(' ');

export function estadoComanda(o) {
  if (!o?.comandaImpressaEm) return 'falta';
  return ms(o.comandaMudouEm) > ms(o.comandaImpressaEm) ? 'mudou' : 'ok';
}
export const faltaImprimir = o => estadoComanda(o) !== 'ok';

export function podeConfirmarImpressao() {
  const u = S.user;
  if (!u || _isEntregador()) return false;
  const cargo = `${u.cargo || ''} ${u.role || ''}`.toLowerCase();
  return /admin|gerente/.test(cargo) || can('delivery');
}

export function textoComanda(o) {
  const e = estadoComanda(o);
  const quem = `${nome(o.comandaImpressaPor) || 'expedição'} em ${hora(o.comandaImpressaEm)}`;
  if (e === 'ok') return `Comanda impressa por ${quem}`;
  if (e === 'mudou') return `Pedido editado depois de impresso (${quem}). Imprima de novo`;
  return o?.comandaAbertaEm
    ? `Falta confirmar a impressão. ${nome(o.comandaAbertaPor) || 'Alguém'} mandou imprimir em ${hora(o.comandaAbertaEm)}`
    : 'Comanda ainda não impressa';
}

export const CORES_COMANDA = {
  falta: { bg: '#DC2626', cor: '#fff', sombra: 'rgba(220,38,38,.4)' },
  ok: { bg: '#15803D', cor: '#fff', sombra: 'rgba(21,128,61,.4)' },
  mudou: { bg: '#FACC15', cor: '#422006', sombra: 'rgba(202,138,4,.45)' },
};

// Versão do pedido que saiu no papel (comandaMudouEm na hora em que foi gerada).
const _versao = new Map();
export const guardarVersao = o => { if (o?._id) _versao.set(String(o._id), o.comandaMudouEm || null); };

export function aplicarComandas(pedidos) {
  const m = new Map((pedidos || []).map(p => [String(p._id), p]));
  if (!m.size) return false;
  let mudou = false;
  S.orders = (S.orders || []).map(o => { const p = m.get(String(o._id)); if (!p) return o; mudou = true; return { ...o, ...p }; });
  return mudou;
}
async function redesenhar() { try { (await import('../main.js')).render(); } catch (_) {} }

async function enviar(acao, ids, versoes) {
  const r = await POST('/orders/comandas-impressas', { acao, itens: ids.map(id => ({ id, versao: versoes?.get(id) || null })) });
  aplicarComandas(r?.pedidos);
  return r?.pedidos || [];
}

// ── Barra de confirmação: não bloqueia a tela e junta o que ainda não foi respondido ──
const _pend = new Map(); // id → versão impressa
let _salvando = false;

function numero(id) {
  const o = (S.orders || []).find(x => String(x._id) === id);
  return '#' + String(o?.orderNumber || o?.numero || '').replace(/^PED-?/i, '').replace(/^#/, '');
}
function desenharBarra() {
  document.getElementById('barra-comanda')?.remove();
  if (!_pend.size) return;
  const ids = [..._pend.keys()];
  const n = ids.length;
  const b = document.createElement('div');
  b.id = 'barra-comanda';
  b.setAttribute('role', 'dialog');
  b.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483000;width:min(560px,calc(100vw - 24px));box-sizing:border-box;background:#fff;border:2px solid #15803D;border-radius:14px;box-shadow:0 14px 44px rgba(0,0,0,.35);padding:14px 16px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;';
  b.innerHTML = `
    <div style="flex:1;min-width:220px;">
      <div style="font-size:15px;font-weight:800;color:#1E293B;">${n === 1 ? `Comanda ${esc(numero(ids[0]))} impressa?` : `${n} comandas impressas?`}</div>
      <div style="font-size:12px;color:#92400E;margin-top:3px;line-height:1.35;">Confirme só se já saiu no papel e você está na expedição.</div>
    </div>
    <div style="display:flex;gap:8px;">
      <button type="button" data-nao style="padding:11px 14px;border:1.5px solid #CBD5E1;background:#fff;color:#475569;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">Não</button>
      <button type="button" data-sim style="padding:11px 18px;border:none;background:#15803D;color:#fff;border-radius:10px;font-size:14px;font-weight:800;cursor:pointer;">Confirmar</button>
    </div>`;
  document.body.appendChild(b);
  b.querySelector('[data-nao]').onclick = () => { _pend.clear(); desenharBarra(); };
  b.querySelector('[data-sim]').onclick = async (e) => {
    if (_salvando) return;
    _salvando = true;
    const lote = new Map(_pend);
    e.target.textContent = 'Salvando…'; e.target.disabled = true;
    try {
      const ped = await enviar('confirmar', [...lote.keys()], lote);
      const feitos = new Set(ped.map(p => String(p._id)));
      lote.forEach((_, id) => _pend.delete(id));
      // Sai da seleção do Dashboard, pra não imprimir de novo sem querer.
      const { selectedOrders } = await import('../pages/dashboard.js');
      for (let i = selectedOrders.length - 1; i >= 0; i--) if (feitos.has(String(selectedOrders[i]))) selectedOrders.splice(i, 1);
      document.querySelectorAll('[data-overlay-comanda],[data-overlay-lote]').forEach(x => x.remove());
      const velhas = (S.orders || []).filter(o => feitos.has(String(o._id)) && estadoComanda(o) === 'mudou').length;
      if (velhas) toast(`⚠️ ${velhas === 1 ? 'Um pedido foi editado' : velhas + ' pedidos foram editados'} durante a impressão. Imprima de novo.`, true);
      else toast(feitos.size === 1 ? '✅ Comanda confirmada' : `✅ ${feitos.size} comandas confirmadas`);
      await redesenhar();
    } catch (err) {
      toast('❌ ' + (err?.message || 'Não consegui registrar a impressão'), true);
    } finally { _salvando = false; desenharBarra(); }
  };
}

// Pergunta se saiu no papel. usarAtual: "Já impressas", sem imprimir agora.
export function perguntarImpressao(ids, usarAtual = false) {
  if (!podeConfirmarImpressao()) return;
  for (const x of ids) {
    const id = String(x);
    const o = (S.orders || []).find(y => String(y._id) === id);
    _pend.set(id, !usarAtual && _versao.has(id) ? _versao.get(id) : (o?.comandaMudouEm || null));
  }
  desenharBarra();
}

// Alguém mandou imprimir (qualquer setor): registra quem foi, mas NÃO fica verde.
export function comandaEnviada(ids) {
  const lista = [...new Set((ids || []).map(String))];
  if (!lista.length) return;
  enviar('aberta', lista).then(redesenhar).catch(e => console.warn('[comanda] registro:', e?.message));
  perguntarImpressao(lista);
}

export async function desfazerImpressao(id) {
  try { await enviar('desfazer', [String(id)]); toast('Comanda voltou para "falta imprimir"'); await redesenhar(); }
  catch (e) { toast('❌ ' + (e?.message || 'Não consegui voltar'), true); }
}
