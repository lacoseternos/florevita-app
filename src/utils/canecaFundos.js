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

// A caneca tem dois lados: metade esquerda = frente, metade direita = verso. Cada
// lado leva um arranjo embaixo, na ponta, e um menor em cima, no canto oposto,
// com o meio livre pro texto. O verso é o espelho da frente.
function porLado(c, L, A, embaixo, emcima) {
  const W = L / 2, lado = () => {
    c.save(); c.beginPath(); c.rect(0, 0, W + 1, A); c.clip();
    c.save(); c.translate(0, A); embaixo(A * .84); c.restore();
    c.save(); c.translate(W, 0); emcima(A * .92); c.restore(); c.restore();
  };
  lado(); c.save(); c.translate(L, 0); c.scale(-1, 1); lado(); c.restore();
}

export const FUNDOS_PADRAO = [
  { nome: 'Rosas', cor: '#8B1E46', fonte: 'Great Vibes', fonteNome: 'Playfair Display', desenhar(c, L, A) {
    base(c, L, A, '#FFF7F8', '#FDE7EC'); const v = ['#7C9A72', '#9DB58F', '#5F7F5C'], r = ['#F4A7BC', '#E16A8E', '#B93A66'], p = ['#FFE1E8', '#F7B7C8', '#E58AA5'];
    porLado(c, L, A, u => { ramo(c, u * .05, -u * .1, u * .5, .12, v, u * .11); ramo(c, u * .12, -u * .05, u * .5, 1.42, v, u * .11);
      rosa(c, u * .1, -u * .1, u * .18, r); rosa(c, u * .31, -u * .04, u * .11, p); rosa(c, u * .05, -u * .31, u * .1, p); },
    u => { ramo(c, -u * .06, u * .04, u * .36, -1.72, v, u * .09); ramo(c, -u * .03, u * .06, u * .34, 3.3, v, u * .09); rosa(c, -u * .07, u * .07, u * .13, r); rosa(c, -u * .22, u * .03, u * .075, p); });
  } },
  { nome: 'Girassóis', cor: '#5B3412', fonte: 'Dancing Script', fonteNome: 'Poppins', desenhar(c, L, A) {
    base(c, L, A, '#FFFDF4', '#FFF2CC'); const v = ['#5E8B3A', '#7FA653', '#466F2C'];
    porLado(c, L, A, u => { ramo(c, u * .05, -u * .1, u * .52, .1, v, u * .12); ramo(c, u * .12, -u * .05, u * .5, 1.42, v, u * .12);
      girassol(c, u * .11, -u * .11, u * .2); girassol(c, u * .34, -u * .04, u * .11); },
    u => { ramo(c, -u * .05, u * .04, u * .36, -1.72, v, u * .1); ramo(c, -u * .03, u * .06, u * .34, 3.3, v, u * .1); girassol(c, -u * .07, u * .07, u * .14); });
  } },
  { nome: 'Folhagem', cor: '#2F4F3E', fonte: 'Playfair Display', fonteNome: 'Great Vibes', desenhar(c, L, A) {
    base(c, L, A, '#FFFFFF', '#F4F8F3'); const a = ['#6F9280', '#93B0A0', '#557766'], b = ['#A9BF9A', '#C5D4B8', '#8CA67D'];
    porLado(c, L, A, u => { ramo(c, u * .1, u * .03, u * .5, .75, b, u * .1); ramo(c, 0, u * .02, u * .66, .1, a, u * .13); ramo(c, u * .02, u * .01, u * .6, 1.47, a, u * .12); },
    u => { ramo(c, -u * .06, -u * .03, u * .34, 3.85, b, u * .08); ramo(c, 0, -u * .02, u * .46, 3.24, a, u * .1); ramo(c, 0, 0, u * .44, -1.68, a, u * .1); });
  } },
  { nome: 'Corações', cor: '#A3123A', fonte: 'Parisienne', fonteNome: 'Playfair Display', desenhar(c, L, A) {
    base(c, L, A, '#FFF5F6', '#FFDDE3'); const cs = ['#E5486D', '#F28BA3', '#C81E4A', '#F9B9C6'];
    // Espalha a partir do canto: grandes na ponta, pequenos chegando perto do texto.
    const nuvem = (u, n, alc, sx, sy, semente) => { const q = sorteio(semente); for (let k = 0; k < n; k++) { const d = Math.pow(q(), .8), an = q() * 1.57, t = u * (.13 - d * .1) * (.7 + q() * .5), g = (q() - .5) * .9; c.globalAlpha = 1 - d * .45; coracao(c, sx * Math.cos(an) * d * alc * u, sy * Math.sin(an) * d * alc * u, t, g, cs[Math.floor(q() * 4)]); } c.globalAlpha = 1; };
    porLado(c, L, A, u => nuvem(u, 34, .5, 1, -1, 91), u => nuvem(u, 20, .36, -1, 1, 415));
  } },
  { nome: 'Festa', cor: '#3B2A6B', fonte: 'Dancing Script', fonteNome: 'Poppins', desenhar(c, L, A) {
    base(c, L, A, '#FFFFFF', '#FFF8EE'); const q = sorteio(2026), cs = ['#F0527A', '#FFB52E', '#3DB7A4', '#6C63D9', '#FF7F50'], W = L / 2;
    for (let i = 0; i < 520; i++) { const x = q() * L, y = q() * A, g = q() * 6.3, k = q(), t = A * (.01 + q() * .014), cor = cs[Math.floor(q() * 5)];
      // Livre: uma moldura arredondada no meio de cada lado.
      const dx = Math.abs((x % W) / W - .5) * 2, dy = Math.abs(y / A - .5) * 2; if (Math.pow(dx, 4) + Math.pow(dy, 4) < .55) continue;
      c.save(); c.translate(x, y); c.rotate(g); c.fillStyle = cor; if (k < .4) c.fillRect(-t, -t * .4, t * 2, t * .8); else if (k < .75) { c.beginPath(); c.arc(0, 0, t * .75, 0, 7); c.fill(); } else { c.strokeStyle = cor; c.lineWidth = t * .5; c.beginPath(); c.moveTo(-t * 2, 0); c.bezierCurveTo(-t, -t * 2, t, t * 2, t * 2, 0); c.stroke(); } c.restore(); }
  } },
];
