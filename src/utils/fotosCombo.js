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
