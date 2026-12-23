const _NUM_FOTOS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const _nFoto = (s) => { if (!s) return 0; const v = /^\d+$/.test(s) ? parseInt(s, 10) : (_NUM_FOTOS[s] || 0); return v >= 1 && v <= 12 ? v : 0; };
// Combo com Polaroid ou trilho de fotos que NÃO diz isso no nome (ex.: "Combo
// Apaixonado"): lê a descrição. "trilho de fotos com 3 registros" = 3; "três fotos
// no estilo polaroid" = 3; "Foto Polaroid" = 1; nada = 0. Marcia 21/dez.
// A MESMA regra está no site, no PDV e no servidor.
export function fotosDaDescricao(txt) {
  const t = String(txt || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const W = "(\\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)";
  if (/trilho de fotos?/.test(t)) { const m = t.match(new RegExp("trilho de fotos?[^.!\\n]{0,40}?\\b" + W + "\\b")); return _nFoto(m && m[1]) || 3; }
  const m = t.match(new RegExp("\\b" + W + "\\s+fotos?\\b[^.!\\n]{0,25}polar"));
  if (m) return _nFoto(m[1]) || 1;
  return /fotos? (estilo |no estilo )?polar/.test(t) ? 1 : 0;
}

// A lista de produtos do sistema vem SEM descrição (é leve), então o PDV não sabia
// que o Combo Apaixonado leva fotos e o pedido 13753 saiu sem. Busca só as
// descrições, 1x a cada 30 min, e guarda quantas fotos vão em cada produto. Marcia 23/dez.
const _mapa = new Map();
let _em = 0, _indo = null;
export function carregarFotosCombo() {
  if (_indo) return _indo;
  if (Date.now() - _em < 30 * 60000) return Promise.resolve(false);
  _indo = import('../services/api.js')
    .then(({ GET }) => GET('/products?limit=2000&fields=descricao,description'))
    .then((lista) => {
      if (!Array.isArray(lista)) return false;
      _mapa.clear();
      for (const p of lista) { const n = fotosDaDescricao(p.descricao || p.description); if (n) _mapa.set(String(p._id), n); }
      _em = Date.now();
      return true;
    })
    .catch(() => { _em = Date.now() - 29 * 60000; return false; }) // tenta de novo em 1 min
    .finally(() => { _indo = null; });
  return _indo;
}
export const fotosDoProduto = (id) => _mapa.get(String(id || '')) || 0;
