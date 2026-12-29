// ── COMANDA SEMPRE EM UMA FOLHA (Marcia 29/dez/2026) ─────────
// A folha tem tamanho fixo e margem de segurança. As duas vias dividem o A4 ao
// meio; se uma precisa de mais espaço, a linha de corte desce ou sobe; se nem
// assim couber, o conteúdo diminui aos poucos até caber. Nada passa pra 2ª folha.
export const MARGEM_COMANDA_MM = 8;

export function cssComanda({ fonte, tam, bg, margemMm = MARGEM_COMANDA_MM }) {
  return `
  *{margin:0;padding:0;box-sizing:border-box;}
  html,body{-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  body{background:#f0f0f0;font-family:${fonte},Arial,sans-serif;font-size:${tam}px;text-transform:uppercase;}
  .page{width:210mm;height:296mm;padding:${margemMm}mm;margin:0 auto 8mm;background:${bg};overflow:hidden;break-after:page;page-break-after:always;}
  .page:last-child{break-after:auto;page-break-after:auto;margin-bottom:0;}
  .comanda{width:100%;height:50%;position:relative;background:${bg};}
  .comanda.tipo-arquivo{border-bottom:2px dashed #888;padding-bottom:2mm;}
  .comanda.tipo-entregador{padding-top:3mm;}
  .cut-label{position:absolute;bottom:-9px;left:50%;transform:translateX(-50%);background:#fff;padding:0 14px;font-size:9px;color:#888;white-space:nowrap;font-family:Arial;letter-spacing:2px;z-index:5;}
  .compacta .itens{display:grid;grid-template-columns:1fr 1fr;column-gap:12px;}
  .compacta .itens>div{min-width:0;padding-top:3px!important;padding-bottom:3px!important;}
  .compacta .itens img,.compacta .itens>div>div:first-child{width:46px!important;height:46px!important;font-size:22px!important;}
  @page{size:A4 portrait;margin:0;}
  @media print{
    body{background:#fff;}
    .btn-print{display:none!important;}
    .page{margin:0;}
  }`;
}

const ESCALA_MIN = 0.3;
const ESCALA_BOA = 0.88; // abaixo disso, produtos em 2 colunas antes de diminuir a letra
// Ajusta todas as folhas do documento. escalaMax vem da configuração do
// computador na impressão automática (100% = tamanho normal).
export function ajustarComandas(doc, escalaMax = 1) {
  if (!doc) return;
  doc.querySelectorAll('.page').forEach(pg => {
    const vias = [...pg.querySelectorAll('.comanda')];
    if (vias.length !== 2 || !pg.clientHeight) return;
    const cs = doc.defaultView.getComputedStyle(pg);
    const util = pg.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const medir = (escala) => vias.map(v => {
      const dentro = v.firstElementChild;
      dentro.style.zoom = String(escala);
      dentro.style.height = 'auto';
      v.style.height = 'auto';
      return Math.ceil(v.getBoundingClientRect().height) + 1;
    });
    let escala, alturas;
    const encolher = (min) => {
      escala = escalaMax; alturas = medir(escala);
      while (alturas[0] + alturas[1] > util && escala > min) {
        escala = Math.round((escala - 0.02) * 100) / 100;
        alturas = medir(escala);
      }
      return alturas[0] + alturas[1] <= util;
    };
    pg.classList.remove('compacta');
    if (!encolher(Math.min(ESCALA_BOA, escalaMax))) {
      if (pg.querySelector('.itens')?.children.length > 1) pg.classList.add('compacta');
      encolher(ESCALA_MIN);
    }
    const meio = util / 2;
    const cima = alturas[0] > meio ? alturas[0] : alturas[1] > meio ? util - alturas[1] : meio;
    [cima, util - cima].forEach((h, i) => {
      vias[i].style.height = h + 'px';
      vias[i].firstElementChild.style.height = '100%';
    });
  });
}
