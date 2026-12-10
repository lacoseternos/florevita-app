// ── PREVISÃO DE ENTREGA DO PEDIDO DO SITE (Marcia 10/dez/2026) ─────────────
// Mesma conta na comanda e no dashboard: entrega no MESMO dia = até 3h depois
// do pagamento, mostrada como uma janela de 1 hora ("entre 16:00 e 17:00"),
// dentro do turno escolhido. Outros dias = a janela do turno.
// Turnos do site: Manhã 08:00–12:30 · Tarde 12:30–18:00 · Noite 18:00–20:00.
export const TURNOS_SITE = { manha: [480, 750, 'Manhã'], tarde: [750, 1080, 'Tarde'], noite: [1080, 1200, 'Noite'] };
const _hm = (min) => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
const _turno = (o) => { const s = String(o.scheduledPeriod || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); return s.includes('manh') ? 'manha' : s.includes('tard') ? 'tarde' : s.includes('noit') ? 'noite' : ''; };
const _diaMz = (d) => { try { return new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Manaus' }); } catch (_) { return ''; } };
const _minMz = (d) => { try { const [h, m] = new Date(d).toLocaleTimeString('pt-BR', { timeZone: 'America/Manaus', hour: '2-digit', minute: '2-digit' }).split(':').map(Number); return h * 60 + m; } catch (_) { return null; } };
export const ehPedidoSite = (o) => /(e-?comm|site)/i.test(String(o?.source || ''));

// Retorna { ini, fim, texto, mesmoDia } ou null (sem como estimar / horário específico).
export function previsaoEntregaSite(o) {
  if (!o || !ehPedidoSite(o)) return null;
  if (o.scheduledTime && o.scheduledTime !== '00:00') return null;
  const dia = String(o.scheduledDate || '').slice(0, 10);
  const tk = _turno(o), tw = TURNOS_SITE[tk];
  const base = o.paymentApprovedAt || o.createdAt;          // prazo conta do pagamento
  const mesmoDia = !!dia && _diaMz(base) === dia;
  const baseMin = _minMz(base);
  if (mesmoDia && baseMin != null) {
    const by = baseMin + 180;
    let fim, ini;
    if (tw) { fim = by <= tw[0] ? tw[0] + 60 : Math.min(by, tw[1]); ini = Math.max(tw[0], fim - 60); }
    else { fim = by; ini = by - 60; }
    if (fim <= ini) ini = fim - 60;
    return { ini, fim, mesmoDia: true, texto: `entre ${_hm(ini)} e ${_hm(fim)}` };
  }
  if (tw) return { ini: tw[0], fim: tw[1], mesmoDia: false, texto: `entre ${_hm(tw[0])} e ${_hm(tw[1])} (turno ${tw[2]})` };
  return null;
}
