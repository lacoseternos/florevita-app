// ⭐ Lembrete do Programa Estrelas para a gerência (Marcia 02/dez/2026).
// O ciclo agora vai de SÁBADO a SEXTA e todo mundo recebe na sexta:
//   • sexta: "pagar as Estrelas desta semana e definir as missões da próxima";
//   • sábado/domingo: se a semana nova ainda está SEM missões, avisa (a equipe
//     não pode ficar sem missões aparecendo).
// Aparece no canto da tela, 1x por dia (pode fechar), só para admin/gerente.
import { S } from '../state.js';
import { GET } from './api.js';

const KEY = 'fv_lembrete_estrelas';
const ehGestao = () => {
  const r = String(S.user?.role || '').toLowerCase(), c = String(S.user?.cargo || '').toLowerCase();
  return ['administrador', 'gerente'].includes(r) || ['admin', 'administrador', 'gerente'].includes(c);
};
const hojeManaus = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const somar = (d, n) => new Date(new Date(d + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const br = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
const dow = (d) => new Date(d + 'T12:00:00Z').getUTCDay();

function _mostrar(titulo, texto, cor) {
  document.getElementById('fv-lembrete-estrelas')?.remove();
  const el = document.createElement('div');
  el.id = 'fv-lembrete-estrelas';
  el.setAttribute('style', `position:fixed;right:16px;bottom:16px;z-index:99981;max-width:360px;width:calc(100vw - 32px);background:#fff;border:2px solid ${cor};border-radius:14px;box-shadow:0 12px 30px rgba(0,0,0,.2);padding:12px 14px;font-family:DM Sans,system-ui,sans-serif;`);
  el.innerHTML = `<div style="display:flex;gap:10px;align-items:flex-start;">
      <div style="font-size:26px;line-height:1;">⭐</div>
      <div style="flex:1;min-width:0;">
        <div style="font-size:11px;font-weight:900;color:${cor};text-transform:uppercase;letter-spacing:1px;">${titulo}</div>
        <div style="font-size:13px;color:#1E293B;line-height:1.4;margin-top:3px;">${texto}</div>
        <button type="button" data-ir style="margin-top:8px;background:${cor};color:#fff;border:none;border-radius:8px;padding:7px 12px;font-weight:800;font-size:12px;cursor:pointer;">Abrir Programa Estrelas</button>
      </div>
      <button type="button" data-x aria-label="Fechar" style="background:none;border:none;font-size:16px;cursor:pointer;color:#94A3B8;">✕</button>
    </div>`;
  const fechar = () => { el.remove(); try { localStorage.setItem(KEY, hojeManaus()); } catch (_) {} };
  el.querySelector('[data-x]').onclick = fechar;
  el.querySelector('[data-ir]').onclick = () => { fechar(); try { window.setPage ? window.setPage('campanha') : (S.page = 'campanha', import('../main.js').then(m => m.render())); } catch (_) {} };
  document.body.appendChild(el);
}

async function _checar() {
  try {
    if (!S.user || !ehGestao()) return;
    const hoje = hojeManaus();
    try { if (localStorage.getItem(KEY) === hoje) return; } catch (_) {}
    const w = dow(hoje);
    if (w === 5) {
      const sab = somar(hoje, 1), sex = somar(hoje, 7);
      _mostrar('Hoje é sexta — dia das Estrelas',
        `💰 Pagar o <b>Programa Estrelas</b> da semana que fecha hoje.<br>🎯 Definir as <b>missões da próxima semana</b> (sáb ${br(sab)} a sex ${br(sex)}) — dá pra usar as sugestões ajustadas pela semana que passou.`, '#B45309');
      return;
    }
    if (w === 6 || w === 0) {
      const sab = w === 6 ? hoje : somar(hoje, -1);
      const weekKey = somar(sab, 2); // a semana usa as missões da segunda dela
      const r = await GET('/campanha/config').catch(() => null);
      if (r && r.config?.ativa && !r.config?.semanas?.[weekKey])
        _mostrar('Semana sem missões!', `⚠️ A semana de <b>sáb ${br(sab)} a sex ${br(somar(sab, 6))}</b> ainda está sem missões — a equipe fica sem nada aparecendo. Defina agora.`, '#B91C1C');
    }
  } catch (_) { /* silencioso */ }
}

let _t = null;
export function startLembreteEstrelas() {
  if (_t) return;
  setTimeout(_checar, 20000);
  _t = setInterval(_checar, 60 * 60 * 1000);
}
