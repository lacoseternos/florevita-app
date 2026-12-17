// ── FORMA DE RECEBIMENTO NA APROVAÇÃO MANUAL (Marcia 10/dez/2026) ─────────
// Quem aprova um pagamento na mão (normalmente gerente/admin) informa por onde
// o dinheiro entrou: maquineta, Mercado Pago, Nubank ou PayPal (ou outro).
import { S } from '../state.js';
import { campoComprovanteHtml, ligarCampoComprovante, enviarComprovante } from './comprovantes.js';

export const FORMAS_RECEBIMENTO = [
  { v: 'Maquineta', icon: '💳' },
  { v: 'Mercado Pago', icon: '🤝' },
  { v: 'Nubank', icon: '💜' },
  { v: 'PayPal', icon: '🅿️' },
  { v: 'Outro', icon: '📝' },
];
export const ehAprovacaoManual = (antigo, novo) =>
  ['Aprovado', 'Pago', 'Recebido'].includes(novo) && novo !== antigo;

// Resolve { formaRecebimentoManual, formaRecebimentoObs, formaRecebimentoPor, formaRecebimentoEm } ou null (desistiu).
export function perguntarFormaRecebimento(order) {
  return new Promise((resolve) => {
    document.getElementById('fv-forma-receb')?.remove();
    const num = String(order?.orderNumber || order?.numero || '').replace(/^PED-?/i, '');
    const el = document.createElement('div');
    el.id = 'fv-forma-receb';
    el.style.cssText = 'position:fixed;inset:0;z-index:99998;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:14px;';
    el.innerHTML = `<div style="background:#fff;border-radius:14px;max-width:420px;width:100%;padding:18px 18px 14px;box-shadow:0 20px 50px rgba(0,0,0,.3);">
      <div style="font-weight:900;font-size:16px;color:#065F46;">✅ Por onde o pagamento entrou?</div>
      <div style="font-size:12px;color:#64748B;margin:2px 0 12px;">Pedido ${num ? '#' + num : ''} — informe a forma antes de aprovar.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        ${FORMAS_RECEBIMENTO.map(f => `<label style="display:flex;align-items:center;gap:8px;border:2px solid #E2E8F0;border-radius:10px;padding:10px;cursor:pointer;font-weight:700;font-size:13px;">
          <input type="radio" name="fv-fr" value="${f.v}" style="accent-color:#059669;"> ${f.icon} ${f.v}</label>`).join('')}
      </div>
      <input id="fv-fr-obs" placeholder="Detalhe (opcional — ex.: final do cartão, nome no Nubank)" maxlength="120" style="width:100%;margin-top:10px;padding:9px 10px;border:1px solid #CBD5E1;border-radius:8px;font-size:13px;">
      <div id="fv-fr-err" style="color:#B91C1C;font-size:12px;font-weight:700;margin-top:6px;min-height:14px;"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px;">
        <button type="button" id="fv-fr-cancel" class="btn btn-ghost">Voltar</button>
        <button type="button" id="fv-fr-ok" class="btn btn-primary" style="background:#059669;border-color:#059669;">✅ Aprovar pagamento</button>
      </div></div>`;
    document.body.appendChild(el);
    const fim = (v) => { el.remove(); resolve(v); };
    el.querySelector('#fv-fr-cancel').onclick = () => fim(null);
    el.querySelector('#fv-fr-ok').onclick = () => {
      const f = el.querySelector('input[name="fv-fr"]:checked')?.value;
      const obs = el.querySelector('#fv-fr-obs').value.trim();
      if (!f) { el.querySelector('#fv-fr-err').textContent = 'Escolha a forma de pagamento.'; return; }
      if (f === 'Outro' && obs.length < 3) { el.querySelector('#fv-fr-err').textContent = 'Em "Outro", escreva qual foi.'; return; }
      fim({ formaRecebimentoManual: f, formaRecebimentoObs: obs, formaRecebimentoPor: S.user?.name || S.user?.nome || '', formaRecebimentoEm: new Date().toISOString() });
    };
  });
}

// ── APROVAÇÃO COM COMPROVANTE (Marcia 17/dez/2026) ────────────────────────
// Atendente não usa senha: escolhe por onde entrou (igual à gerência) e anexa o
// comprovante. Aprova na hora; a gerência confere depois em "📎 a conferir".
// Resolve os campos para gravar no pedido, ou null (desistiu).
export function aprovarComComprovante(order, { titulo = '✅ Aprovar pagamento', valor, tipo = 'aprovacao' } = {}) {
  return new Promise((resolve) => {
    document.getElementById('fv-apr-comp')?.remove();
    const num = String(order?.orderNumber || order?.numero || '').replace(/^PED-?/i, '');
    const v = Number(valor ?? order?.total) || 0;
    const el = document.createElement('div');
    el.id = 'fv-apr-comp';
    el.style.cssText = 'position:fixed;inset:0;z-index:100050;background:rgba(15,23,42,.6);display:flex;align-items:flex-start;justify-content:center;padding:20px 12px;overflow:auto;';
    el.innerHTML = `<div style="background:#fff;border-radius:14px;max-width:440px;width:100%;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,.3);margin:auto;">
      <div style="font-weight:900;font-size:17px;color:#065F46;">${titulo}</div>
      <div style="font-size:12.5px;color:#64748B;margin:2px 0 12px;">${num ? 'Pedido #' + num + ' · ' : ''}<b>R$ ${v.toFixed(2).replace('.', ',')}</b></div>
      <div style="font-size:12px;font-weight:800;color:#334155;margin-bottom:6px;">1. Por onde o pagamento entrou?</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        ${FORMAS_RECEBIMENTO.map(f => `<button type="button" data-apr-f="${f.v}" style="border:2px solid #E2E8F0;background:#fff;border-radius:10px;padding:11px 10px;cursor:pointer;font-weight:700;font-size:13px;text-align:left;">${f.icon} ${f.v}</button>`).join('')}
      </div>
      <input id="fv-apr-obs" placeholder="Detalhe (opcional — ex.: nome de quem pagou)" maxlength="120" style="width:100%;box-sizing:border-box;margin:10px 0 12px;padding:9px 10px;border:1px solid #CBD5E1;border-radius:8px;font-size:13px;">
      <div style="font-size:12px;font-weight:800;color:#334155;margin-bottom:6px;">2. Anexe o comprovante</div>
      ${campoComprovanteHtml('apc')}
      <div style="font-size:11.5px;color:#64748B;">O pagamento é aprovado na hora e a gerência confere o comprovante depois.</div>
      <div id="fv-apr-err" style="color:#B91C1C;font-size:12.5px;font-weight:700;margin-top:6px;min-height:16px;"></div>
      <div style="display:flex;gap:8px;margin-top:4px;">
        <button type="button" id="fv-apr-cancel" class="btn btn-ghost" style="flex:1;justify-content:center;">Voltar</button>
        <button type="button" id="fv-apr-ok" class="btn btn-primary" style="flex:2;justify-content:center;background:#059669;border-color:#059669;">✅ Aprovar pagamento</button>
      </div></div>`;
    document.body.appendChild(el);
    const foto = ligarCampoComprovante('apc', () => err(''));
    const err = (t) => { el.querySelector('#fv-apr-err').textContent = t; };
    let forma = '', enviando = false;
    el.querySelectorAll('[data-apr-f]').forEach(b => { b.onclick = () => {
      if (enviando) return;
      forma = b.dataset.aprF; err('');
      el.querySelectorAll('[data-apr-f]').forEach(x => { const on = x === b; x.style.borderColor = on ? '#059669' : '#E2E8F0'; x.style.background = on ? '#ECFDF5' : '#fff'; });
    }; });
    const fim = (r) => { el.remove(); resolve(r); };
    el.querySelector('#fv-apr-cancel').onclick = () => { if (!enviando) fim(null); };
    const ok = el.querySelector('#fv-apr-ok');
    ok.onclick = async () => {
      if (enviando) return;
      const obs = el.querySelector('#fv-apr-obs').value.trim(), imagem = foto();
      if (!forma) return err('Escolha por onde o pagamento entrou.');
      if (forma === 'Outro' && obs.length < 3) return err('Em "Outro", escreva qual foi.');
      if (!imagem) return err('Anexe a foto ou o print do comprovante.');
      enviando = true; ok.disabled = true; ok.textContent = '⏳ Enviando comprovante…'; err('');
      try {
        const r = await enviarComprovante(order, { metodo: forma, valor: v, imagem, tipo, detalhe: obs });
        if (!r?._id) throw new Error('resposta inválida');
        fim({ formaRecebimentoManual: forma, formaRecebimentoObs: obs, formaRecebimentoPor: S.user?.name || S.user?.nome || '', formaRecebimentoEm: new Date().toISOString(), comprovanteAprovacaoId: r._id });
      } catch (e) {
        enviando = false; ok.disabled = false; ok.textContent = '✅ Aprovar pagamento';
        err('Não consegui enviar o comprovante: ' + (e.message || 'tente de novo') + '.');
      }
    };
  });
}
