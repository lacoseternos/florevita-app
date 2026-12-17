// ── PREVISÃO DE ENTREGA DO PEDIDO DO SITE (Marcia 10/dez/2026) ─────────────
// Mesma conta na comanda e no dashboard: entrega no MESMO dia = até 3h depois
// do pagamento, mostrada como "até 16:40" (Marcia 15/dez: sem janela de 1h),
// dentro do turno escolhido. Outros dias = a janela do turno.
// Turnos do site: Manhã 08:00–12:30 · Tarde 12:30–18:00 · Noite 18:00–20:00.
export const TURNOS_SITE = { manha: [480, 750, 'Manhã'], tarde: [750, 1080, 'Tarde'], noite: [1080, 1200, 'Noite'] };
// Vésperas (Marcia 17/dez): loja das 7h às 12h. Mesma tabela do site (lib/delivery.ts).
const VESPERAS = { '2026-12-24': { abre: 420, fecha: 720 }, '2026-12-31': { abre: 420, fecha: 720 } };
const _turnoDoDia = (dia, tw) => { const v = VESPERAS[dia]; return v && tw ? [Math.min(tw[0], v.abre), Math.min(tw[1], v.fecha), tw[2]] : tw; };
const _hm = (min) => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
const _turno = (o) => { const s = String(o.scheduledPeriod || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); return s.includes('manh') ? 'manha' : s.includes('tard') ? 'tarde' : s.includes('noit') ? 'noite' : ''; };
const _diaMz = (d) => { try { return new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Manaus' }); } catch (_) { return ''; } };
const _minMz = (d) => { try { const [h, m] = new Date(d).toLocaleTimeString('pt-BR', { timeZone: 'America/Manaus', hour: '2-digit', minute: '2-digit' }).split(':').map(Number); return h * 60 + m; } catch (_) { return null; } };
export const ehPedidoSite = (o) => /(e-?comm|site)/i.test(String(o?.source || ''));

// Retorna { ini, fim, texto, mesmoDia } ou null (sem como estimar / horário específico).
export function previsaoEntregaSite(o) {
  if (!o || !ehPedidoSite(o) || ehRetirada(o)) return null;
  if (o.scheduledTime && o.scheduledTime !== '00:00') return null;
  const dia = String(o.scheduledDate || '').slice(0, 10);
  const tk = _turno(o), tw = _turnoDoDia(dia, TURNOS_SITE[tk]);
  const base = o.paymentApprovedAt || o.createdAt;          // prazo conta do pagamento
  const mesmoDia = !!dia && _diaMz(base) === dia;
  const baseMin = _minMz(base);
  if (mesmoDia && baseMin != null) {
    // Marcia 15/dez: sem janela de 1h — só "até", 3h depois do pagamento.
    // Se o turno escolhido começa depois disso, vale o fim do turno.
    const by = Math.min(baseMin + 180, VESPERAS[dia]?.fecha ?? 1440);
    const fim = tw && by < tw[0] ? tw[1] : by;
    return { ini: null, fim, mesmoDia: true, texto: `até ${_hm(fim)}` };
  }
  if (tw) return { ini: tw[0], fim: tw[1], mesmoDia: false, texto: `até ${_hm(tw[1])} (turno ${tw[2]})` };
  return null;
}

// ── RETIRADA (Marcia 15/dez/2026) ──────────────────────────────────────────
// Retirada só na loja Novo Aleixo: Seg–Sex 9h às 18h20 · Sáb 9h às 16h · Dom fechado.
// Prazo: pronta 1 hora depois do pagamento (sem pagamento ainda: do pedido).
// Se a loja ainda não abriu / o turno escolhido começa depois, vale o mais tarde.
// Outro dia: a partir da abertura (ou do início do turno escolhido).
// Equipe: "Retirada pronta até HH:MM" · cliente: "Retirada disponível a partir das HH:MM".
export const LOJA_RETIRADA_HORARIO = 'Seg a Sex 9h às 18h20 · Sáb 9h às 16h · Dom fechado';
const _ABRE = 540;                                                 // 09:00
const _FECHA = (dow) => (dow === 6 ? 960 : dow === 0 ? 0 : 1100); // sáb 16:00 · seg–sex 18:20
export const ehRetirada = (o) => /retirada/i.test(String(o?.type || o?.tipo || '')) || !!o?.retiradaLoja;
export function previsaoRetirada(o) {
  if (!o || !ehRetirada(o)) return null;
  if (o.scheduledTime && o.scheduledTime !== '00:00') return null; // horário combinado vale
  if (/UBER/i.test(String(o.notes || ''))) return null;           // Retirada Uber tem prazo próprio
  const dia = String(o.scheduledDate || '').slice(0, 10);
  if (!dia) return null;
  const dow = new Date(dia + 'T12:00:00Z').getUTCDay();
  const tw = _turnoDoDia(dia, TURNOS_SITE[_turno(o)]);
  const inicio = Math.max(VESPERAS[dia]?.abre ?? _ABRE, tw ? tw[0] : 0);
  const base = o.paymentApprovedAt || o.createdAt;
  let min = inicio;
  if (base && _diaMz(base) === dia) { const b = _minMz(base); if (b != null) min = Math.max(inicio, b + 60); }
  return { min, hora: _hm(min), passouDoHorario: min > (VESPERAS[dia]?.fecha ?? _FECHA(dow)),
    equipe: `Retirada pronta até ${_hm(min)}`, cliente: `Retirada disponível a partir das ${_hm(min)}` };
}
