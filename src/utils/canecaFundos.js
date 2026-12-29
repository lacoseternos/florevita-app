// Fundos provisórios da arte de caneca, desenhados na hora (não ocupam o banco).
// Cada um desenha em (ctx, L, A) e sugere cor e letra. Marcia 29/dez/2026.

// Sorteio fixo: o fundo sai sempre igual.
const sorteio = s => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

function petalas(c, n, comp, larg, cor1, cor2, giro = 0) {
  for (let i = 0; i < n; i++) {
    c.save(); c.rotate(giro + i * 2 * Math.PI / n);
    const g = c.createLinearGradient(0, 0, 0, -comp); g.addColorStop(0, cor2); g.addColorStop(1, cor1);
    c.fillStyle = g; c.beginPath(); c.moveTo(0, 0);
    c.bezierCurveTo(-larg, -comp * .35, -larg * .85, -comp, 0, -comp);
    c.bezierCurveTo(larg * .85, -comp, larg, -comp * .35, 0, 0); c.fill();
    c.restore();
  }
}
function rosa(c, x, y, r, tons) {
  c.save(); c.translate(x, y);
  petalas(c, 7, r, r * .52, tons[0], tons[1]);
  petalas(c, 6, r * .74, r * .42, tons[1], tons[2], .4);
  petalas(c, 5, r * .48, r * .3, tons[0], tons[2], .9);
  c.fillStyle = tons[2]; c.beginPath(); c.arc(0, 0, r * .11, 0, 7); c.fill();
  c.restore();
}
function girassol(c, x, y, r) {
  c.save(); c.translate(x, y);
  petalas(c, 18, r, r * .16, '#F6B21B', '#E08A00');
  petalas(c, 18, r * .84, r * .14, '#FFD04A', '#F0A010', .17);
  const g = c.createRadialGradient(0, 0, 2, 0, 0, r * .4); g.addColorStop(0, '#7A4A1E'); g.addColorStop(1, '#3E2410');
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, r * .4, 0, 7); c.fill();
  c.fillStyle = 'rgba(240,180,80,.55)';
  for (let i = 1; i < 90; i++) { const d = r * .038 * Math.sqrt(i), a = i * 2.39996; c.beginPath(); c.arc(d * Math.cos(a), d * Math.sin(a), r * .011, 0, 7); c.fill(); }
  c.restore();
}
function folha(c, x, y, t, ang, cor) {
  c.save(); c.translate(x, y); c.rotate(ang); c.fillStyle = cor;
  c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(-t * .34, -t * .5, 0, -t); c.quadraticCurveTo(t * .34, -t * .5, 0, 0); c.fill();
  c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = Math.max(1, t * .018);
  c.beginPath(); c.moveTo(0, -t * .06); c.lineTo(0, -t * .86); c.stroke(); c.restore();
}
function ramo(c, x, y, comp, ang, cores, t) {
  c.save(); c.translate(x, y); c.rotate(ang);
  c.strokeStyle = cores[0]; c.lineWidth = Math.max(2, t * .05); c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(comp * .07, -comp * .5, 0, -comp); c.stroke();
  for (let d = .12, i = 0; d < 1; d += .13, i++) {
    const px = comp * .14 * d * (1 - d), k = t * (1.05 - d * .45);
    folha(c, px, -comp * d, k, .95, cores[i % cores.length]); folha(c, px, -comp * d, k, -.95, cores[(i + 1) % cores.length]);
  }
  folha(c, 0, -comp * .97, t * .6, 0, cores[0]); c.restore();
}
function coracao(c, x, y, t, ang, cor) {
  c.save(); c.translate(x, y); c.rotate(ang); c.scale(t, t); c.fillStyle = cor; c.beginPath(); c.moveTo(0, .38);
  c.bezierCurveTo(-.62, -.02, -.46, -.5, -.2, -.5); c.bezierCurveTo(-.06, -.5, 0, -.36, 0, -.27);
  c.bezierCurveTo(0, -.36, .06, -.5, .2, -.5); c.bezierCurveTo(.46, -.5, .62, -.02, 0, .38); c.fill(); c.restore();
}
const base = (c, L, A, a, b) => { const g = c.createLinearGradient(0, 0, 0, A); g.addColorStop(0, a); g.addColorStop(1, b); c.fillStyle = g; c.fillRect(0, 0, L, A); };

// Espelha o desenho pros dois lados, deixando o meio livre pro nome.
function nosCantos(c, L, desenho) { desenho(); c.save(); c.translate(L, 0); c.scale(-1, 1); desenho(); c.restore(); }

export const FUNDOS_PADRAO = [
  { nome: 'Rosas', cor: '#8B1E46', fonte: 'Great Vibes', desenhar(c, L, A) {
    base(c, L, A, '#FFF7F8', '#FDE7EC'); const v = ['#7C9A72', '#9DB58F', '#5F7F5C'], r = ['#F4A7BC', '#E16A8E', '#B93A66'], p = ['#FFE1E8', '#F7B7C8', '#E58AA5'];
    nosCantos(c, L, () => { ramo(c, A * .1, A * 1.02, A * .72, .42, v, A * .17); ramo(c, A * .02, A * .3, A * .5, 1.75, v, A * .14);
      rosa(c, A * .13, A * .83, A * .25, r); rosa(c, A * .45, A * .97, A * .16, p); rosa(c, A * .06, A * .42, A * .15, p); rosa(c, A * .1, A * .06, A * .19, r); rosa(c, A * .36, A * .02, A * .1, p); });
  } },
  { nome: 'Girassóis', cor: '#5B3412', fonte: 'Dancing Script', desenhar(c, L, A) {
    base(c, L, A, '#FFFDF4', '#FFF2CC'); const v = ['#5E8B3A', '#7FA653', '#466F2C'];
    nosCantos(c, L, () => { ramo(c, A * .12, A * .95, A * .66, .55, v, A * .19); ramo(c, 0, A * .28, A * .46, 1.8, v, A * .15);
      girassol(c, A * .14, A * .78, A * .3); girassol(c, A * .54, A * .96, A * .17); girassol(c, A * .08, A * .16, A * .2); });
  } },
  { nome: 'Folhagem', cor: '#2F4F3E', fonte: 'Playfair Display', desenhar(c, L, A) {
    base(c, L, A, '#FFFFFF', '#F4F8F3'); const a = ['#6F9280', '#93B0A0', '#557766'], b = ['#A9BF9A', '#C5D4B8', '#8CA67D'];
    nosCantos(c, L, () => { ramo(c, 0, A * 1.02, A * .95, .28, a, A * .2); ramo(c, A * .1, A * 1.05, A * .75, .95, b, A * .17); ramo(c, -A * .02, -A * .02, A * .72, 2.1, a, A * .17); ramo(c, A * .02, A * .02, A * .5, 1.55, b, A * .13); });
  } },
  { nome: 'Corações', cor: '#A3123A', fonte: 'Parisienne', desenhar(c, L, A) {
    base(c, L, A, '#FFF5F6', '#FFDDE3'); const q = sorteio(77), cs = ['#E5486D', '#F28BA3', '#C81E4A', '#F9B9C6'];
    for (let i = 0; i < 92; i++) { const x = q() * L, y = q() * A, d = Math.abs(x / L - .5) * 2; const t = A * (.035 + q() * .1) * (.35 + d * .95), g = (q() - .5) * .9, cor = cs[Math.floor(q() * 4)]; if (d < .52) continue; c.globalAlpha = .55 + d * .45; coracao(c, x, y, t, g, cor); }
    c.globalAlpha = 1;
  } },
  { nome: 'Festa', cor: '#3B2A6B', fonte: 'Dancing Script', desenhar(c, L, A) {
    base(c, L, A, '#FFFFFF', '#FFF8EE'); const q = sorteio(2026), cs = ['#F0527A', '#FFB52E', '#3DB7A4', '#6C63D9', '#FF7F50'];
    for (let i = 0; i < 330; i++) { const x = q() * L, y = q() * A, d = Math.abs(x / L - .5) * 2, g = q() * 6.3, k = q(), t = A * (.012 + q() * .018), cor = cs[Math.floor(q() * 5)]; if (d < .5 && y > A * .13 && y < A * .87) continue;
      c.save(); c.translate(x, y); c.rotate(g); c.fillStyle = cor; if (k < .4) c.fillRect(-t, -t * .4, t * 2, t * .8); else if (k < .75) { c.beginPath(); c.arc(0, 0, t * .75, 0, 7); c.fill(); } else { c.strokeStyle = cor; c.lineWidth = t * .5; c.beginPath(); c.moveTo(-t * 2, 0); c.bezierCurveTo(-t, -t * 2, t, t * 2, t * 2, 0); c.stroke(); } c.restore(); }
  } },
];
