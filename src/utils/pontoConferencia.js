// ── CONFERÊNCIA DO PONTO COM A COLABORADORA (Marcia 24/dez/2026) ─────────────
// Depois de bater a saída (e na entrada do dia seguinte, se ficou algo pra trás),
// o sistema pergunta sobre batidas estranhas. Aqui fica só a regra; a janela está
// em pages/pontoCorrecoes.js. NÃO citar banco de horas nem hora extra na pergunta.
const mm = (h) => { const p = /^(\d{1,2}):(\d{2})/.exec(String(h || '')); return p ? Number(p[1]) * 60 + Number(p[2]) : null; };
const dur = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`);

// Limites largos de propósito: almoço de até 1h20 cobre quem junta o lanche no almoço.
const ALMOCO_MIN = 50, ALMOCO_MAX = 80, INTERVALO_MIN = 10, INTERVALO_MAX = 25, ATRASO_MIN = 60;

// rec: registro do dia. diaEncerrado: dia anterior (falta de saída vira pergunta).
// entradaPrevista: 'HH:MM' da escala, ou null (folga / sem escala).
export function pontosParaConferir(rec, { diaEncerrado = false, entradaPrevista = null } = {}) {
  if (!rec || !rec.chegada) return [];
  const v = (k) => mm(rec[k]);
  const out = [];
  const c = v('chegada'), sa = v('saidaAlmoco'), va = v('voltaAlmoco'), si = v('saidaIntervalo'), vi = v('voltaIntervalo'), s = v('saida');
  const prev = mm(entradaPrevista);

  if (c != null && prev != null && c - prev >= ATRASO_MIN) out.push({ id: 'chegada', campos: ['chegada'], texto: `Sua chegada ficou às ${rec.chegada}. Está certo?` });
  else if (c != null && sa != null && sa < c) out.push({ id: 'chegada', campos: ['chegada', 'saidaAlmoco'], texto: `A chegada ficou às ${rec.chegada} e a ida ao almoço às ${rec.saidaAlmoco}. Está certo?` });

  if (sa != null && va != null) {
    const d = va - sa;
    if (d < 0) out.push({ id: 'almoco', campos: ['saidaAlmoco', 'voltaAlmoco'], texto: `Seu almoço ficou com a ida às ${rec.saidaAlmoco} e a volta às ${rec.voltaAlmoco}. Está certo?` });
    else if (d < ALMOCO_MIN || d > ALMOCO_MAX) out.push({ id: 'almoco', campos: ['saidaAlmoco', 'voltaAlmoco'], texto: `Seu almoço ficou das ${rec.saidaAlmoco} às ${rec.voltaAlmoco} (${dur(d)}). Está certo?` });
  } else if (sa != null) out.push({ id: 'almoco', campos: ['voltaAlmoco'], texto: `Você foi almoçar às ${rec.saidaAlmoco}, mas a volta não foi registrada. A que horas voltou?`, falta: true });

  if (si != null && vi != null) {
    const d = vi - si;
    if (d < INTERVALO_MIN || d > INTERVALO_MAX) out.push({ id: 'intervalo', campos: ['saidaIntervalo', 'voltaIntervalo'], texto: `Seu intervalo ficou das ${rec.saidaIntervalo} às ${rec.voltaIntervalo}${d >= 0 ? ` (${dur(d)})` : ''}. Está certo?` });
  } else if (si != null) out.push({ id: 'intervalo', campos: ['voltaIntervalo'], texto: `Você foi ao intervalo às ${rec.saidaIntervalo}, mas a volta não foi registrada. A que horas voltou?`, falta: true });

  if (s == null) { if (diaEncerrado) out.push({ id: 'saida', campos: ['saida'], texto: 'Sua saída não foi registrada. A que horas foi embora?', falta: true }); }
  else {
    const ult = [c, sa, va, si, vi].filter(x => x != null).reduce((a, b) => Math.max(a, b), 0);
    if (s < ult && !out.length) out.push({ id: 'saida', campos: ['saida'], texto: `Sua saída ficou às ${rec.saida}, antes de outra batida do dia. Está certo?` });
  }
  return out;
}

// O par (ida/volta) corrigido faz sentido? Devolve a mensagem de erro ou ''.
export function erroNoHorario(rec, novos) {
  const ordem = [['chegada', 'saidaAlmoco'], ['saidaAlmoco', 'voltaAlmoco'], ['saidaIntervalo', 'voltaIntervalo']];
  const h = (k) => mm(novos[k] ?? rec?.[k]);
  for (const [a, b] of ordem) {
    if (!(a in novos) && !(b in novos)) continue;
    if (h(a) != null && h(b) != null && h(b) <= h(a)) return 'Confira os horários: a volta precisa ser depois da ida';
  }
  if ('saida' in novos && h('chegada') != null && h('saida') <= h('chegada')) return 'A saída precisa ser depois da chegada';
  return '';
}
