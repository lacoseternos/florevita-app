// Imprime UMA imagem em folha A4 inteira, direto do navegador (sem abrir outra aba).
// Marcia (29/dez/2026): folhas de adesivos do grupo "Impressões". 5 mm de folga
// em volta porque a impressora não imprime até a borda; nunca corta nem distorce.
export function htmlImpressao(src, titulo, deitada) {
  const e = (v) => String(v || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const [l, a] = deitada ? [297, 210] : [210, 297];
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${e(titulo)}</title><style>
@page{size:A4 ${deitada ? 'landscape' : 'portrait'};margin:0}
*{margin:0;padding:0}html,body{width:${l}mm;height:${a - 1}mm;overflow:hidden;background:#fff}
img{display:block;box-sizing:border-box;width:${l}mm;height:${a - 1}mm;padding:5mm;object-fit:contain;-webkit-print-color-adjust:exact;print-color-adjust:exact}
</style></head><body><img src="${e(src)}" alt=""></body></html>`;
}

export function imprimirImagem(src, titulo = 'Impressão') {
  // iPhone/iPad não imprimem um quadro escondido: lá abre a folha em outra aba.
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const aba = ios ? window.open('', '_blank') : null;
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => { aba?.close(); reject(new Error('Não consegui carregar a imagem')); };
    img.onload = async () => {
      try {
        let alvo = aba, quadro = null;
        if (!alvo) {
          if (ios) throw new Error('O navegador bloqueou a nova aba');
          document.getElementById('quadro-impressao')?.remove();
          quadro = document.createElement('iframe');
          quadro.id = 'quadro-impressao';
          quadro.setAttribute('aria-hidden', 'true');
          quadro.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
          document.body.appendChild(quadro);
          alvo = quadro.contentWindow;
        }
        alvo.document.open();
        alvo.document.write(htmlImpressao(src, titulo, img.naturalWidth > img.naturalHeight));
        alvo.document.close();
        await alvo.document.images[0].decode().catch(() => {});
        alvo.addEventListener('afterprint', () => setTimeout(() => quadro?.remove(), 500));
        alvo.focus();
        alvo.print();
        resolve();
      } catch (e) { reject(e); }
    };
    img.src = src;
  });
}
