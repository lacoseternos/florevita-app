import { formasDoPedido, somarPorForma } from '../utils/formasPagamento.js';
import { S } from '../state.js';
import { nomeUnico, saidaDeItens } from '../utils/itensCombo.js';
import { casaProduto } from '../utils/buscaProduto.js';
import { $c, $d, $dManaus, sc, rolec, ini, segc, esc, fmtOrderNum, dataEntregaRef, entregaFutura, ymdManaus } from '../utils/formatters.js';
import { GET, PUT } from '../services/api.js';
import { toast, searchOrders, renderOrderSearchBar } from '../utils/helpers.js';
import { can, findColab, getColabs } from '../services/auth.js';
import { ZONAS_MANAUS, resolveZona, getTurnoPedido, TURNOS } from '../utils/zonasManaus.js';
import { isMineForColab, PG_APROV as _PG_APROV_SHARED, makeIsAdicional } from '../utils/colabStats.js';
import { isVendaRealizada } from '../utils/sales.js';
import { CANAIS, CANAL_INFO, canalDoPedido } from '../utils/canalVenda.js';
import { comissoesDoPeriodo, daColab, statsDeItem, idBackend } from '../services/comissaoApi.js';

// Período do Relatório (S._relPeriod) em datas Manaus — pra pedir a comissão
// ao backend (função única) no MESMO intervalo da tela.
function _relRangeYmd(period, dt1Str, dt2Str) {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
  const menos = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
  if (period === 'hoje') return [hoje, hoje];
  if (period === 'ontem') return [menos(1), menos(1)];
  if (period === 'semana') return [menos(7), hoje];
  if (period === 'mes_ant') {
    const [y, m] = hoje.slice(0, 7).split('-').map(Number);
    return [new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10), new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10)];
  }
  if (period === 'custom') {
    const a = dt1Str || '2025-01-01', b = dt2Str && dt2Str < hoje ? dt2Str : hoje;
    return [a, b < a ? a : b];
  }
  return [hoje.slice(0, 7) + '-01', hoje]; // mes (padrão)
}
import { minutosTrabalhados } from '../utils/ponto.js';

// ── ATRIBUICAO DE VENDA POR CANAL (Marcia 06/jun/2026) ───────
// Regra nova: as vendas nao mais sao atribuidas pela 'o.unit' (que
// indica a unidade que VAI PRODUZIR/SAIR), mas sim pelo CANAL DE
// VENDA (o.source):
//   - Balcao    -> Loja Novo Aleixo
//   - WhatsApp  -> CDLE
//   - iFood     -> CDLE
//   - Giuliana  -> CDLE
//   - Site      -> E-commerce (independente)
// Pra pedidos antigos sem source claro, usa fallback inteligente:
//   - Se tem o.source = 'E-commerce' -> E-commerce
//   - Senao, usa o.unit como estava antes (historico)
function unidadeDeVenda(o) {
  const src = String(o.source || o.salesChannel || '').trim().toLowerCase();
  if (src === 'balcao' || src === 'balcão') return 'Loja Novo Aleixo';
  if (src === 'whatsapp' || src === 'whatsapp/online') return 'CDLE';
  if (src === 'ifood') return 'CDLE';
  if (src === 'giuliana' || src === 'giulianna') return 'CDLE';
  if (src === 'site' || src === 'e-commerce' || src.includes('ecomm')) return 'E-commerce';
  // Fallback: pedidos antigos sem canal definido
  if (String(o.source||'').toLowerCase().includes('ecomm') || o.source === 'E-commerce') return 'E-commerce';
  return o.saleUnit || o.unit || '—';
}

// ─────────────────────────────────────────────────────────────
// RECIBO/RELATORIO DE FECHAMENTO DE CAIXA (print-friendly)
// Chamado pelo botao "🖨️ Gerar Recibo" na aba Caixa do relatorio.
// Abre nova janela com layout otimizado para impressao em A4.
// ─────────────────────────────────────────────────────────────
export function gerarReciboCaixa({ id, date, unit } = {}) {
  const all = (S._relCaixaRegs || []);
  // Match por _id ou (date+unit) — registros antigos podem nao ter _id consistente
  const reg = all.find(r => String(r._id||r.id||'') === String(id||'')) ||
              all.find(r => r.date === date && r.unit === unit);
  if (!reg) { toast('❌ Registro de caixa não encontrado'); return; }

  // Cross-ref orders pra detalhamento de pagto — só vendas realizadas
  // (fonte única utils/sales.js; antes esquecia o status "Recebido").
  const orders = (S.orders||[]).filter(o => {
    if (!isVendaRealizada(o)) return false;
    // Dia de MANAUS (o caixa grava reg.date em Manaus) — antes usava slice UTC
    // e perdia/trocava pedidos lançados à noite. Marcia (out/2026).
    const _dt = new Date(o.createdAt);
    const d = isNaN(_dt.getTime()) ? String(o.createdAt||'').slice(0,10) : ymdManaus(_dt);
    const u = o.unit || o.saleUnit || '';
    return d === reg.date && u === reg.unit;
  });
  const porPagto = {};
  let totalVendas = 0;
  orders.forEach(o => {
    somarPorForma(porPagto, o); // múltiplo dividido nas formas (Marcia 02/dez)
    totalVendas += (o.total||0);
  });

  const sangrias = (reg.movimentos||[]).filter(m=>m.tipo==='Sangria');
  const suprimentos = (reg.movimentos||[]).filter(m=>m.tipo==='Suprimento');
  const totSang = sangrias.reduce((a,b)=>a+(b.valor||0),0);
  const totSupr = suprimentos.reduce((a,b)=>a+(b.valor||0),0);
  const saldoFundo = reg.abertura?.saldo || 0;
  const fechado = !!reg.fechamento;
  const dif = reg.fechamento?.diferenca || 0;
  const [yy,mm,dd] = String(reg.date||'').split('-');
  const dataBr = `${dd}/${mm}/${yy}`;

  const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"/>
<title>Recibo Caixa ${reg.unit||''} — ${dataBr}</title>
<style>
  *{box-sizing:border-box;font-family:'Segoe UI',Arial,sans-serif;}
  body{padding:24px;background:#fff;color:#111;max-width:760px;margin:0 auto;}
  h1{font-family:Georgia,serif;font-size:24px;margin:0 0 4px;color:#9D174D;}
  .sub{color:#555;font-size:13px;margin-bottom:18px;}
  .box{border:1px solid #ccc;border-radius:8px;padding:14px 16px;margin-bottom:14px;}
  .row{display:flex;justify-content:space-between;padding:4px 0;font-size:13px;border-bottom:1px dashed #ddd;}
  .row:last-child{border-bottom:none;}
  .row strong{color:#111;}
  table{width:100%;border-collapse:collapse;font-size:12px;}
  th,td{padding:6px 8px;text-align:left;border-bottom:1px solid #eee;}
  th{background:#FDF2F8;color:#9D174D;font-size:11px;text-transform:uppercase;letter-spacing:.5px;}
  .grand{background:#FAFAFA;font-weight:800;}
  .lbl{font-size:11px;color:#666;text-transform:uppercase;letter-spacing:.5px;}
  .val{font-size:18px;font-weight:800;color:#111;}
  .ok{color:#15803D;} .red{color:#991B1B;} .blue{color:#1E40AF;} .gold{color:#92400E;}
  .footer{margin-top:24px;padding-top:14px;border-top:2px solid #9D174D;font-size:11px;color:#555;text-align:center;}
  @media print{ body{padding:12px;} .no-print{display:none!important;} .box{break-inside:avoid;} }
  .btnp{background:#9D174D;color:#fff;padding:10px 22px;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-size:14px;}
</style></head>
<body>
  <div class="no-print" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;">
    <button class="btnp" onclick="window.print()">🖨️ Imprimir</button>
    <button class="btnp" style="background:#6B7280;" onclick="window.close()">✕ Fechar</button>
  </div>
  <h1>🌹 Floricultura Laços Eternos</h1>
  <div class="sub">Recibo / Relatório de Fechamento de Caixa</div>

  <div class="box">
    <div class="row"><span class="lbl">Loja</span><strong>${esc(reg.unit||'—')}</strong></div>
    <div class="row"><span class="lbl">Data</span><strong>${dataBr}</strong></div>
    <div class="row"><span class="lbl">Status</span><strong class="${fechado?'ok':'gold'}">${fechado?'🔒 Encerrado':'🟢 Em aberto'}</strong></div>
    <div class="row"><span class="lbl">Abertura</span><strong>${esc(reg.abertura?.usuario||'—')} às ${esc(reg.abertura?.hora||'—')}</strong></div>
    ${fechado?`<div class="row"><span class="lbl">Fechamento</span><strong>${esc(reg.fechamento.usuario||'—')} às ${esc(reg.fechamento.hora||'—')}</strong></div>`:''}
    <div class="row"><span class="lbl">Total de pedidos</span><strong>${orders.length}</strong></div>
  </div>

  <div class="box">
    <div class="lbl" style="margin-bottom:8px;">💳 Detalhamento por Forma de Pagamento</div>
    ${Object.keys(porPagto).length===0?`<div style="font-size:12px;color:#888;font-style:italic;">Nenhum pedido pago neste dia.</div>`:`
    <table>
      <thead><tr><th>Forma</th><th>Qtd</th><th>Total</th><th>% do dia</th></tr></thead>
      <tbody>
        ${Object.entries(porPagto).sort((a,b)=>b[1].total-a[1].total).map(([k,v])=>`
          <tr><td>${esc(k)}</td><td>${v.qty}</td><td class="ok"><strong>${$c(v.total)}</strong></td><td>${totalVendas>0?Math.round(v.total/totalVendas*100):0}%</td></tr>
        `).join('')}
        <tr class="grand"><td>TOTAL</td><td>${orders.length}</td><td class="ok">${$c(totalVendas)}</td><td>100%</td></tr>
      </tbody>
    </table>`}
  </div>

  ${(sangrias.length||suprimentos.length)?`
  <div class="box">
    <div class="lbl" style="margin-bottom:8px;">📤 Sangrias e 📥 Suprimentos</div>
    <table>
      <thead><tr><th>Tipo</th><th>Hora</th><th>Operadora</th><th>Motivo</th><th>Valor</th></tr></thead>
      <tbody>
        ${sangrias.map(m=>`<tr><td class="red">📤 Sangria</td><td>${esc(m.hora||'—')}</td><td>${esc(m.usuario||'—')}</td><td>${esc(m.motivo||'—')}</td><td class="red"><strong>− ${$c(m.valor||0)}</strong></td></tr>`).join('')}
        ${suprimentos.map(m=>`<tr><td class="blue">📥 Suprimento</td><td>${esc(m.hora||'—')}</td><td>${esc(m.usuario||'—')}</td><td>${esc(m.motivo||'—')}</td><td class="blue"><strong>+ ${$c(m.valor||0)}</strong></td></tr>`).join('')}
      </tbody>
    </table>
    <div style="display:flex;justify-content:space-between;margin-top:8px;font-size:13px;">
      <span>Total sangrias: <strong class="red">${$c(totSang)}</strong></span>
      <span>Total suprimentos: <strong class="blue">${$c(totSupr)}</strong></span>
    </div>
  </div>`:''}

  ${fechado?`
  <div class="box" style="background:#FDF2F8;">
    <div class="lbl" style="margin-bottom:10px;">💰 Valores Informados (por forma de pagamento)</div>
    ${(() => {
      const vi = reg.fechamento.valoresInformados;
      if (vi && typeof vi === 'object') {
        const ordem = ['Dinheiro','Pix','Débito','Crédito','Link','Outros'];
        const chaves = ordem.filter(k => k in vi).concat(Object.keys(vi).filter(k => !ordem.includes(k)));
        return chaves.map(k => `<div class="row"><span>${esc(k)}</span><strong>${$c(vi[k]||0)}</strong></div>`).join('')
          + `<div class="row" style="font-size:15px;padding-top:8px;border-top:2px solid #9D174D;"><span><strong>Total informado</strong></span><strong>${$c(reg.fechamento.saldoFinal||0)}</strong></div>`;
      }
      return `<div class="row" style="font-size:15px;"><span><strong>Total contado</strong></span><strong>${$c(reg.fechamento.saldoFinal||0)}</strong></div>`;
    })()}
  </div>
  ${(S.user?.role==='Administrador' || S.user?.role==='Gerente' || ['admin','gerente'].includes(String(S.user?.cargo||'').toLowerCase())) ? `
  <div class="box" style="background:#FDF2F8;">
    <div class="lbl" style="margin-bottom:10px;">📊 Conferência (só gerência)</div>
    <div class="row"><span>Fundo de abertura</span><strong>${$c(saldoFundo)}</strong></div>
    <div class="row"><span>Vendas totais</span><strong class="ok">+ ${$c(totalVendas)}</strong></div>
    <div class="row"><span>Sangrias</span><strong class="red">− ${$c(totSang)}</strong></div>
    <div class="row"><span>Suprimentos</span><strong class="blue">+ ${$c(totSupr)}</strong></div>
    <div class="row" style="font-size:15px;padding-top:8px;border-top:2px solid #9D174D;"><span><strong>Saldo esperado</strong></span><strong>${$c(reg.fechamento.saldoEsperado||0)}</strong></div>
    <div class="row" style="font-size:15px;"><span><strong>Total informado</strong></span><strong>${$c(reg.fechamento.saldoFinal||0)}</strong></div>
    <div class="row" style="font-size:16px;background:${Math.abs(dif)<0.01?'#DCFCE7':(dif<0?'#FEE2E2':'#FEF3C7')};padding:8px;border-radius:6px;margin-top:6px;border:none;">
      <span><strong>Diferença</strong></span>
      <strong style="color:${Math.abs(dif)<0.01?'#15803D':(dif<0?'#991B1B':'#92400E')};">${dif>=0?'+':''}${$c(dif)}</strong>
    </div>
  </div>` : ''}`:''}

  ${(reg.observacoes||reg.notes||reg.fechamento?.observacao)?`
  <div class="box" style="background:#FFFBEB;">
    <div class="lbl" style="margin-bottom:6px;">📝 Observações</div>
    <div style="font-size:13px;">${esc(reg.fechamento?.observacao||reg.observacoes||reg.notes||'')}</div>
  </div>`:''}

  <div class="box">
    <div class="lbl" style="margin-bottom:6px;">✍️ Assinaturas</div>
    <div style="display:flex;gap:30px;margin-top:30px;">
      <div style="flex:1;border-top:1px solid #333;padding-top:6px;text-align:center;font-size:12px;">
        Quem abriu o caixa<br/><strong>${esc(reg.abertura?.usuario||'')}</strong>
      </div>
      <div style="flex:1;border-top:1px solid #333;padding-top:6px;text-align:center;font-size:12px;">
        Quem fechou o caixa<br/><strong>${esc(reg.fechamento?.usuario||'(em aberto)')}</strong>
      </div>
      <div style="flex:1;border-top:1px solid #333;padding-top:6px;text-align:center;font-size:12px;">
        Conferido por (gerência)<br/>&nbsp;
      </div>
    </div>
  </div>

  <div class="footer">
    Gerado em ${new Date().toLocaleString('pt-BR',{timeZone:'America/Manaus'})} · Floricultura Laços Eternos · Documento auditável
  </div>
</body></html>`;

  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) { toast('❌ Permita pop-ups para gerar o recibo', true); return; }
  w.document.write(html);
  w.document.close();
}

// ─────────────────────────────────────────────────────────────
// RECIBO/RELATORIO DETALHADO POR PERIODO (semana/mes/custom)
// Layout proximo ao gerarReciboCaixa, mas consolidado pra um
// intervalo de datas. ADAPTATIVO POR ABA — chame com tab:
//   'geral'           → relatorio completo (vendas, produtos, canais, equipe)
//   'usuarios'        → so vendedores/montadores/expedidores
//   'produtos'        → so produtos vendidos
//   'caixa'           → so financeiro/pagamentos
//   'montagens'       → so montadores
//   'entregadores'    → so entregadores
//   'clientes'        → so top clientes
//   (qualquer outro)  → fallback geral
// ─────────────────────────────────────────────────────────────

// Helper: identifica canal de venda padronizado
// Out/2026: canal único (utils/canalVenda.js) — o mesmo das Metas, com
// Giuliana como canal próprio. Cada pedido cai em exatamente um canal.
function _canalDeVenda(o) {
  const key = canalDoPedido(o);
  return { key, label: CANAL_INFO[key].label };
}

// Seções disponíveis pro relatório detalhado (usadas no modal de filtro).
// A ordem aqui é a ordem em que aparecem no PDF.
export const SECOES_RELATORIO = [
  { key:'pagto',        label:'💳 Formas de pagamento' },
  { key:'canais',       label:'🌐 Canais de venda' },
  { key:'dias',         label:'📆 Vendas por dia' },
  { key:'unidade',      label:'🏪 Vendas por unidade' },
  { key:'pagtoUnidade', label:'🔀 Pagamento × Unidade' },
  { key:'tipo',         label:'🚚 Tipo (entrega/retirada/balcão)' },
  { key:'produtos',     label:'🌹 Produtos vendidos (por pedido)' },
  { key:'produtosEntregues', label:'📦 Produtos entregues (saíram do estoque)' },
  { key:'itensCombo',   label:'🍫 Itens avulsos + dentro dos combos (Ferrero, balão…)' },
  { key:'vendedores',   label:'🧑‍💼 Vendedores' },
  { key:'montadores',   label:'🎀 Montadores' },
  { key:'expedidores',  label:'📦 Expedidores' },
  { key:'entregadores', label:'🛵 Entregadores' },
  { key:'tempos',       label:'⏱️ Tempos de produção/expedição' },
  { key:'financeiro',   label:'💰 Resumo financeiro' },
  { key:'aprovacoesManuais', label:'✅ Pagamentos aprovados manualmente' },
  { key:'reentregas',   label:'🔄 Reentregas' },
  { key:'descontos',    label:'🏷️ Descontos concedidos' },
  { key:'clientes',     label:'👤 Top clientes' },
  { key:'vendasDet',    label:'📋 Lista de vendas (detalhada)' },
  { key:'cancelados',   label:'❌ Cancelados' },
];

const _emTxt = (x) => x.em.map(([n, q]) => `${n} (${q})`).join(', ');
const _tabelaItensPdf = (itens) => `<table>
  <thead><tr><th>Item</th><th style="text-align:center;">Avulsos</th><th style="text-align:center;">Em combos</th><th style="text-align:center;">Total</th><th>Em quais combos</th></tr></thead>
  <tbody>${itens.map(x => `<tr><td><strong>${esc(x.nome)}</strong></td><td style="text-align:center;">${x.avulso}</td><td style="text-align:center;">${x.combo}</td><td style="text-align:center;"><strong>${x.total}</strong></td><td class="small">${esc(_emTxt(x)) || '—'}</td></tr>`).join('')}</tbody>
</table>`;

// comissoes: lista de GET /comissoes/periodo (função única) — quando vem, os
// valores a pagar dos entregadores saem dela (não do cálculo local).
export function gerarReciboPeriodo({ from, to, unit, label, tab, secoes, comissoes } = {}) {
  if (!from || !to) { toast('❌ Datas inválidas pro relatório'); return; }
  const _PG_OK = new Set(['Aprovado','Pago','aprovado','pago','Pago na Entrega','Recebido']);
  // Date helpers. IMPORTANTE (Marcia out/2026): converte o timestamp pro
  // DIA DE MANAUS (UTC-4), igual ao painel "Movimentação de Vendas". Antes
  // usava slice(0,10) = data UTC → pedidos lançados à noite (após 20h Manaus)
  // caíam no dia seguinte e o relatório divergia do que foi vendido no dia.
  const _toDate = (s) => {
    const str = String(s || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str; // já é data pura (from/to, scheduledDate)
    const d = new Date(str);
    return isNaN(d.getTime()) ? str.slice(0, 10) : ymdManaus(d);
  };
  const _br = (s) => { const [y,m,d] = String(s).split('-'); return d&&m&&y ? `${d}/${m}/${y}` : s; };
  const dateIn = (d) => { const ds = _toDate(d); return ds >= from && ds <= to; };
  // Marcia (out/2026): a VENDA conta no dia em que o PAGAMENTO foi aprovado
  // (paymentApprovedAt), não no dia do lançamento. Pedidos não-pagos seguem
  // pela data de criação. Fallback p/ createdAt em aprovações antigas sem o
  // carimbo.
  const _dataVenda = (o) => (isVendaRealizada(o) ? (o.paymentApprovedAt || o.createdAt) : o.createdAt);

  const allBase = (S.orders||[]).filter(o => {
    if (!o || !o.createdAt) return false;
    if (!dateIn(_dataVenda(o))) return false;
    // Marcia 06/jun/2026: filtro por unidade segue o CANAL DE VENDA
    if (unit && unidadeDeVenda(o) !== unit) return false;
    return true;
  });
  const validos = allBase.filter(isVendaRealizada); // fonte única utils/sales.js
  const cancelados = allBase.filter(o => o.status === 'Cancelado');
  const entregues = allBase.filter(o => o.status === 'Entregue');

  const fat = validos.reduce((s,o)=>s+(o.total||0),0);
  const ticket = validos.length ? fat / validos.length : 0;
  const totalDesc = validos.reduce((s,o)=>s+(Number(o.discount)||0),0);
  const totalAcre = validos.reduce((s,o)=>s+(Number(o.surcharge)||0),0);
  const totalTaxa = validos.reduce((s,o)=>s+(Number(o.deliveryFee)||0),0);

  // Por forma de pagamento
  const porPagto = {};
  validos.forEach(o => somarPorForma(porPagto, o)); // múltiplo dividido nas formas

  // Por dia (timeline) — pela data da VENDA (aprovação do pagamento).
  const porDia = {};
  validos.forEach(o => {
    const d = _toDate(_dataVenda(o));
    if (!porDia[d]) porDia[d] = { qty:0, total:0 };
    porDia[d].qty++;
    porDia[d].total += (o.total||0);
  });
  const diasOrd = Object.keys(porDia).sort();

  // Por unidade (so se nao filtrado) — Marcia 06/jun/2026: por CANAL
  const porUnit = {};
  validos.forEach(o => {
    const u = unidadeDeVenda(o);
    if (!porUnit[u]) porUnit[u] = { qty:0, total:0 };
    porUnit[u].qty++;
    porUnit[u].total += (o.total||0);
  });

  // Marcia (02/jun/2026): cruzamento Pagamento × Unidade pro recibo
  // (06/jun/2026: agora tambem por canal)
  const pagPorUnit = {}; // { Pix: { CDLE: {qty,total}, ... } }
  validos.forEach(o => {
    const u  = unidadeDeVenda(o);
    for (const { forma: pg, valor } of formasDoPedido(o)) {
      if (!pagPorUnit[pg]) pagPorUnit[pg] = {};
      if (!pagPorUnit[pg][u]) pagPorUnit[pg][u] = { qty:0, total:0 };
      pagPorUnit[pg][u].qty++;
      pagPorUnit[pg][u].total += valor;
    }
  });

  // Produtos mais vendidos
  const byProd = {};
  validos.forEach(o => (o.items||[]).forEach(i => {
    const n = nomeUnico(i.name);
    if (!byProd[n]) byProd[n] = { qty:0, rev:0 };
    byProd[n].qty += (i.qty||1);
    byProd[n].rev += (Number(i.totalPrice)||(Number(i.unitPrice||i.price||0)*Number(i.qty||1)));
  }));
  const topProd = Object.entries(byProd).sort((a,b)=>b[1].rev-a[1].rev); // todos; o "Top 15" corta no bloco

  // Produtos ENTREGUES no período (o que SAIU DO ESTOQUE) — filtra pela
  // DATA DE ENTREGA (dataEntregaRef), não pela data do pedido. Assim um
  // pedido feito ontem e entregue hoje conta como saída de HOJE.
  const byProdEnt = {};
  let qtdPedEntregues = 0;
  const pedEntregues = [];
  (S.orders || []).forEach(o => {
    if (!o || o.status !== 'Entregue') return;
    if (unit && unidadeDeVenda(o) !== unit) return;
    const dEnt = _toDate(dataEntregaRef(o));
    if (!(dEnt >= from && dEnt <= to)) return;
    qtdPedEntregues++;
    pedEntregues.push(o);
    (o.items || []).forEach(i => {
      const n = nomeUnico(i.name);
      if (!byProdEnt[n]) byProdEnt[n] = { qty:0, rev:0 };
      byProdEnt[n].qty += (i.qty || 1);
      byProdEnt[n].rev += (Number(i.totalPrice) || (Number(i.unitPrice||i.price||0) * Number(i.qty||1)));
    });
  });
  const prodEntOrd = Object.entries(byProdEnt).sort((a,b)=>b[1].qty-a[1].qty);

  // Vendedores
  const byVend = {};
  validos.forEach(o => {
    const v = o.vendedorNome || o.createdByName || o.vendedor || '—';
    if (!byVend[v]) byVend[v] = { qty:0, total:0 };
    byVend[v].qty++;
    byVend[v].total += (o.total||0);
  });
  const topVend = Object.entries(byVend).sort((a,b)=>b[1].total-a[1].total);

  // Montadores
  const byMontador = {};
  validos.forEach(o => {
    if (!o.montadorNome && !o.montadoEm) return;
    const m = o.montadorNome || '—';
    if (!byMontador[m]) byMontador[m] = { qty:0 };
    byMontador[m].qty++;
  });
  const topMontador = Object.entries(byMontador).sort((a,b)=>b[1].qty-a[1].qty);

  // Expedidores
  const byExped = {};
  validos.forEach(o => {
    if (!o.expedidorNome && !o.expedidoEm) return;
    const e = o.expedidorNome || '—';
    if (!byExped[e]) byExped[e] = { qty:0 };
    byExped[e].qty++;
  });
  const topExped = Object.entries(byExped).sort((a,b)=>b[1].qty-a[1].qty);

  // Entregadores
  const byDriver = {};
  entregues.forEach(o => {
    const d = o.driverName || '—';
    if (!byDriver[d]) byDriver[d] = { qty:0, total:0 };
    byDriver[d].qty++;
    byDriver[d].total += (Number(o.assignedDeliveryFee)||Number(o.deliveryFee)||0);
  });
  let topDriver = Object.entries(byDriver).sort((a,b)=>b[1].qty-a[1].qty);
  if (Array.isArray(comissoes)) {
    topDriver = comissoes
      .map(c => [c.nome, { qty: c.porTipo.entrega.qtd + c.porTipo.reentrega.qtd, total: (c.porTipo.entrega.comissao + c.porTipo.reentrega.comissao) / 100 }])
      .filter(([, v]) => v.qty > 0)
      .sort((a, b) => b[1].qty - a[1].qty);
  }

  // Tipo
  const porTipo = { Delivery:{qty:0,total:0}, Retirada:{qty:0,total:0}, Balcao:{qty:0,total:0} };
  validos.forEach(o => {
    const t = String(o.type||o.tipo||'').toLowerCase();
    if (t.includes('retir')) { porTipo.Retirada.qty++; porTipo.Retirada.total += (o.total||0); }
    else if (t.includes('balc')) { porTipo.Balcao.qty++; porTipo.Balcao.total += (o.total||0); }
    else { porTipo.Delivery.qty++; porTipo.Delivery.total += (o.total||0); }
  });

  // Canal de venda (origem do pedido)
  const byCanal = {};
  validos.forEach(o => {
    const c = _canalDeVenda(o);
    if (!byCanal[c.label]) byCanal[c.label] = { qty:0, total:0, key:c.key };
    byCanal[c.label].qty++;
    byCanal[c.label].total += (o.total||0);
  });
  // Ordem fixa dos canais (todos aparecem, mesmo zerados) — soma = total.
  const canaisOrd = CANAIS.map(k => [CANAL_INFO[k].label, byCanal[CANAL_INFO[k].label] || { qty:0, total:0, key:k }]);

  // Melhor e pior dia
  const diasComMov = diasOrd.filter(d => porDia[d].qty > 0);
  const melhorDia = diasComMov.length ? diasComMov.reduce((best, d) => porDia[d].total > porDia[best].total ? d : best, diasComMov[0]) : null;
  const piorDia   = diasComMov.length ? diasComMov.reduce((worst, d) => porDia[d].total < porDia[worst].total ? d : worst, diasComMov[0]) : null;

  // Top clientes
  const byCli = {};
  validos.forEach(o => {
    const k = o.clientName || o.recipient || '—';
    if (!byCli[k]) byCli[k] = { qty:0, total:0 };
    byCli[k].qty++;
    byCli[k].total += (o.total||0);
  });
  const topCli = Object.entries(byCli).sort((a,b)=>b[1].total-a[1].total).slice(0,20);

  const dataLabel = (from === to) ? _br(from) : `${_br(from)} a ${_br(to)}`;
  const unitLabel = unit || 'Todas as unidades';
  const periodLabel = label || `${from} → ${to}`;
  const tabName = tab || 'geral';

  // ── BLOCOS HTML (snippets reutilizáveis) ─────────────────────
  const blocoPagto = () => `
    <h2>💳 Por Forma de Pagamento</h2>
    <div class="box">
      ${Object.keys(porPagto).length===0?`<div class="small">Nenhum pedido.</div>`:`
      <table>
        <thead><tr><th>Forma</th><th style="text-align:center;">Qtd</th><th style="text-align:right;">Total</th><th style="text-align:right;">%</th></tr></thead>
        <tbody>
          ${Object.entries(porPagto).sort((a,b)=>b[1].total-a[1].total).map(([k,v])=>`
            <tr><td>${esc(k)}</td><td style="text-align:center;">${v.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(v.total)}</strong></td><td style="text-align:right;">${fat>0?Math.round(v.total/fat*100):0}%</td></tr>
          `).join('')}
          <tr class="grand"><td>TOTAL</td><td style="text-align:center;">${validos.length}</td><td class="ok" style="text-align:right;">${$c(fat)}</td><td style="text-align:right;">100%</td></tr>
        </tbody>
      </table>`}
    </div>`;

  const blocoCanais = () => `
    <h2>📡 Canal de Venda</h2>
    <div class="box">
      ${validos.length===0?`<div class="small">Sem dados.</div>`:`
      <table>
        <thead><tr><th>Canal</th><th style="text-align:center;">Qtd</th><th style="text-align:right;">Total</th><th style="text-align:right;">%</th></tr></thead>
        <tbody>
          ${canaisOrd.map(([k,v])=>`
            <tr><td>${esc(k)}</td><td style="text-align:center;">${v.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(v.total)}</strong></td><td style="text-align:right;">${fat>0?Math.round(v.total/fat*100):0}%</td></tr>
          `).join('')}
          <tr class="grand"><td>TOTAL DA EMPRESA</td><td style="text-align:center;">${validos.length}</td><td class="ok" style="text-align:right;">${$c(fat)}</td><td style="text-align:right;">100%</td></tr>
        </tbody>
      </table>`}
    </div>`;

  const blocoDias = () => `
    <h2>📅 Vendas Dia a Dia</h2>
    <div class="box">
      ${diasOrd.length===0?`<div class="small">Nenhum pedido.</div>`:`
      <table>
        <thead><tr><th>Data</th><th style="text-align:center;">Pedidos</th><th style="text-align:right;">Faturamento</th><th style="text-align:right;">Ticket médio</th></tr></thead>
        <tbody>
          ${diasOrd.map(d => {
            const r = porDia[d];
            const t = r.qty ? r.total/r.qty : 0;
            const isMelhor = d === melhorDia;
            const isPior = d === piorDia && melhorDia !== piorDia;
            const tag = isMelhor ? ' 🏆' : (isPior ? ' 📉' : '');
            const bgrow = isMelhor ? 'background:#F0FDF4;' : (isPior ? 'background:#FEF2F2;' : '');
            return `<tr style="${bgrow}"><td><strong>${_br(d)}</strong>${tag}</td><td style="text-align:center;">${r.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(r.total)}</strong></td><td style="text-align:right;">${$c(t)}</td></tr>`;
          }).join('')}
          <tr class="grand"><td>TOTAL</td><td style="text-align:center;">${validos.length}</td><td class="ok" style="text-align:right;">${$c(fat)}</td><td style="text-align:right;">${$c(ticket)}</td></tr>
        </tbody>
      </table>
      ${melhorDia ? `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
        <div style="background:#F0FDF4;border:1px solid #86EFAC;border-radius:8px;padding:10px 12px;">
          <div class="lbl" style="margin-bottom:4px;">🏆 Melhor dia</div>
          <div style="font-size:13px;font-weight:700;color:#15803D;">${_br(melhorDia)} — ${$c(porDia[melhorDia].total)} (${porDia[melhorDia].qty} pedidos)</div>
        </div>
        ${piorDia && piorDia !== melhorDia ? `
        <div style="background:#FEF2F2;border:1px solid #FCA5A5;border-radius:8px;padding:10px 12px;">
          <div class="lbl" style="margin-bottom:4px;">📉 Pior dia</div>
          <div style="font-size:13px;font-weight:700;color:#991B1B;">${_br(piorDia)} — ${$c(porDia[piorDia].total)} (${porDia[piorDia].qty} pedidos)</div>
        </div>` : ''}
      </div>` : ''}
      `}
    </div>`;

  const blocoUnidade = () => (!unit && Object.keys(porUnit).length>1) ? `
    <h2>🏪 Vendas por Unidade</h2>
    <div class="box">
      <table>
        <thead><tr><th>Unidade</th><th style="text-align:center;">Pedidos</th><th style="text-align:right;">Faturamento</th><th style="text-align:right;">%</th></tr></thead>
        <tbody>
          ${Object.entries(porUnit).sort((a,b)=>b[1].total-a[1].total).map(([k,v])=>`
            <tr><td>${esc(k)}</td><td style="text-align:center;">${v.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(v.total)}</strong></td><td style="text-align:right;">${fat>0?Math.round(v.total/fat*100):0}%</td></tr>
          `).join('')}
        </tbody>
      </table>
    </div>` : '';

  // Marcia (02/jun/2026): cruzamento Pagamento × Unidade no recibo.
  // So aparece se ha mais de 1 unidade nos dados (senao nao agrega valor).
  const blocoPagtoXUnidade = () => {
    if (unit) return ''; // ja filtrado por 1 unidade — cruzamento nao faz sentido
    const unidsList = Object.entries(porUnit).sort((a,b)=>b[1].total-a[1].total).map(([k])=>k);
    if (unidsList.length <= 1) return '';
    const pgsList = Object.entries(pagPorUnit).map(([pg, perU]) => ({
      pg,
      total: Object.values(perU).reduce((s,d)=>s+d.total,0),
      qty:   Object.values(perU).reduce((s,d)=>s+d.qty,0),
    })).sort((a,b)=>b.total-a.total);
    if (!pgsList.length) return '';
    return `
    <h2>🔀 Cruzamento: Forma de Pagamento × Unidade</h2>
    <div class="box">
      <div class="small" style="margin-bottom:6px;">Quanto cada forma de pagamento gerou em cada unidade. Total geral por linha (forma) e por coluna (unidade).</div>
      <table>
        <thead>
          <tr>
            <th>Forma Pagto.</th>
            ${unidsList.map(u => `<th style="text-align:right;">${esc(u)}</th>`).join('')}
            <th style="text-align:right;background:#FAE8E6;">Total</th>
          </tr>
        </thead>
        <tbody>
          ${pgsList.map(({pg}) => {
            const cells = unidsList.map(u => {
              const v = pagPorUnit[pg]?.[u];
              return `<td style="text-align:right;">${v
                ? `<strong class="ok">${$c(v.total)}</strong><br><span class="small" style="font-size:9px;">${v.qty} pd.</span>`
                : `<span class="small">—</span>`}</td>`;
            }).join('');
            const totalPg = Object.values(pagPorUnit[pg]||{}).reduce((s,d)=>s+d.total,0);
            const qtyPg   = Object.values(pagPorUnit[pg]||{}).reduce((s,d)=>s+d.qty,0);
            return `<tr>
              <td><strong>${esc(pg)}</strong></td>
              ${cells}
              <td style="text-align:right;background:#FAE8E6;font-weight:800;color:#9F1239;">
                ${$c(totalPg)}<br><span class="small" style="font-size:9px;">${qtyPg} pd.</span>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
        <tfoot>
          <tr class="grand">
            <td>TOTAL por unidade</td>
            ${unidsList.map(u => {
              const v = porUnit[u];
              return `<td style="text-align:right;">${$c(v.total)}<br><span class="small" style="font-size:9px;color:#fff;opacity:.85;">${v.qty} pd.</span></td>`;
            }).join('')}
            <td style="text-align:right;">${$c(fat)}<br><span class="small" style="font-size:9px;color:#fff;opacity:.85;">${validos.length} pd.</span></td>
          </tr>
        </tfoot>
      </table>
    </div>`;
  };

  const blocoTipo = () => `
    <h2>📦 Tipo de Pedido</h2>
    <div class="box">
      <table>
        <thead><tr><th>Tipo</th><th style="text-align:center;">Qtd</th><th style="text-align:right;">Faturamento</th></tr></thead>
        <tbody>
          <tr><td>🚚 Delivery</td><td style="text-align:center;">${porTipo.Delivery.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(porTipo.Delivery.total)}</strong></td></tr>
          <tr><td>📦 Retirada</td><td style="text-align:center;">${porTipo.Retirada.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(porTipo.Retirada.total)}</strong></td></tr>
          <tr><td>🏪 Balcão</td><td style="text-align:center;">${porTipo.Balcao.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(porTipo.Balcao.total)}</strong></td></tr>
        </tbody>
      </table>
    </div>`;

  const blocoProdutos = (lim=15) => `
    <h2>🌹 Top ${lim} Produtos Vendidos <span class="badge">por data do pedido</span></h2>
    <div class="box">
      ${topProd.length===0?`<div class="small">Nenhum produto vendido.</div>`:`
      <table>
        <thead><tr><th>#</th><th>Produto</th><th style="text-align:center;">Qtd</th><th style="text-align:right;">Faturamento</th></tr></thead>
        <tbody>
          ${topProd.slice(0,lim).map(([n,v],i)=>`<tr><td><strong style="color:#9D174D;">${i+1}</strong></td><td>${esc(n)}</td><td style="text-align:center;">${v.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(v.rev)}</strong></td></tr>`).join('')}
        </tbody>
      </table>`}
    </div>`;

  const blocoProdutosCompleto = () => `
    <h2>🌹 Todos os Produtos Vendidos</h2>
    <div class="box">
      ${topProd.length===0?`<div class="small">Nenhum produto vendido.</div>`:`
      <table>
        <thead><tr><th>#</th><th>Produto</th><th style="text-align:center;">Qtd</th><th style="text-align:right;">Faturamento</th><th style="text-align:right;">% do período</th></tr></thead>
        <tbody>
          ${topProd.map(([n,v],i)=>`<tr><td><strong style="color:#9D174D;">${i+1}</strong></td><td>${esc(n)}</td><td style="text-align:center;">${v.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(v.rev)}</strong></td><td style="text-align:right;">${fat>0?(v.rev/fat*100).toFixed(1):0}%</td></tr>`).join('')}
          <tr class="grand"><td colspan="2">TOTAL</td><td style="text-align:center;">${topProd.reduce((s,[,v])=>s+v.qty,0)}</td><td class="ok" style="text-align:right;">${$c(topProd.reduce((s,[,v])=>s+v.rev,0))}</td><td style="text-align:right;">—</td></tr>
        </tbody>
      </table>`}
    </div>`;

  // Produtos que SAÍRAM DO ESTOQUE (entregues no período) — data de entrega
  const blocoProdutosEntregues = () => `
    <h2>📦 Produtos Entregues no Período <span class="badge">saiu do estoque</span></h2>
    <div class="box">
      <div class="small" style="margin-bottom:8px;">Pela <strong>data de entrega</strong> — ${qtdPedEntregues} pedido(s) entregue(s) no período.</div>
      ${prodEntOrd.length===0?`<div class="small">Nenhum produto entregue no período.</div>`:`
      <table>
        <thead><tr><th>#</th><th>Produto</th><th style="text-align:center;">Qtd saída</th><th style="text-align:right;">Valor</th></tr></thead>
        <tbody>
          ${prodEntOrd.map(([n,v],i)=>`<tr><td><strong style="color:#9D174D;">${i+1}</strong></td><td>${esc(n)}</td><td style="text-align:center;"><strong>${v.qty}</strong></td><td class="ok" style="text-align:right;">${$c(v.rev)}</td></tr>`).join('')}
          <tr class="grand"><td colspan="2">TOTAL SAÍDO</td><td style="text-align:center;">${prodEntOrd.reduce((s,[,v])=>s+v.qty,0)}</td><td class="ok" style="text-align:right;">${$c(prodEntOrd.reduce((s,[,v])=>s+v.rev,0))}</td></tr>
        </tbody>
      </table>`}
    </div>`;

  // Itens que saíram: avulsos + dentro dos combos (mesmos pedidos entregues)
  const blocoItensCombo = () => {
    const itens = saidaDeItens(pedEntregues, S.products, S.stockMoves);
    return `
    <h2>🍫 Itens que Saíram: Avulsos + Dentro dos Combos <span class="badge">entregues</span></h2>
    <div class="box">
      <div class="small" style="margin-bottom:8px;">Pela <strong>data de entrega</strong>. “Em combos” é o item que foi dentro de um buquê, cesta ou kit.</div>
      ${itens.length===0?`<div class="small">Nenhum item no período.</div>`:_tabelaItensPdf(itens)}
    </div>`;
  };

  // Pagamentos aprovados MANUALMENTE (por atendente, não pelo Mercado Pago auto)
  const blocoAprovacoesManuais = () => {
    const numDe = o => (o.orderNumber || o.numero || String(o._id||'').slice(-4)).toString().replace(/^PED-?/i,'');
    const fmtQuando = (s) => { if(!s) return '—'; try { return new Date(s).toLocaleString('pt-BR',{ day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit', timeZone:'America/Manaus' }); } catch(_){ return '—'; } };
    const manuais = validos
      .filter(o => o.paymentApprovedByName)
      .sort((a,b)=> String(a.paymentApprovedAt||'').localeCompare(String(b.paymentApprovedAt||'')));
    const totMan = manuais.reduce((s,o)=>s+(o.total||0),0);
    return `
    <h2>✅ Pagamentos Aprovados Manualmente <span class="badge">${manuais.length}</span></h2>
    <div class="box">
      <div class="small" style="margin-bottom:8px;">Pedidos cujo pagamento foi confirmado por um atendente (não pela aprovação automática do Mercado Pago).</div>
      ${manuais.length===0?`<div class="small">Nenhuma aprovação manual no período.</div>`:`
      <table>
        <thead><tr><th>Pedido</th><th>Cliente</th><th>Canal</th><th>Forma pagto</th><th style="text-align:right;">Valor</th><th>Aprovado por</th><th>Quando</th></tr></thead>
        <tbody>
          ${manuais.map(o=>`<tr>
            <td><strong>#${numDe(o)}</strong></td>
            <td>${esc(o.clientName || o.cliente?.nome || '—').slice(0,26)}</td>
            <td>${esc(_canalDeVenda(o).label || '—')}</td>
            <td>${esc(o.payment || o.paymentMethod || '—').slice(0,16)}</td>
            <td class="ok" style="text-align:right;"><strong>${$c(o.total||0)}</strong></td>
            <td>${esc(o.paymentApprovedByName)}</td>
            <td class="small">${fmtQuando(o.paymentApprovedAt)}</td>
          </tr>`).join('')}
          <tr class="grand"><td colspan="4">TOTAL (${manuais.length})</td><td class="ok" style="text-align:right;">${$c(totMan)}</td><td colspan="2"></td></tr>
        </tbody>
      </table>`}
    </div>`;
  };

  // Helper: últimos 4 dígitos do telefone do cliente ("final do cliente")
  const _fone4 = o => { const d = String(o.clientPhone||'').replace(/\D/g,''); return d ? d.slice(-4) : '—'; };

  // 🔄 REENTREGAS no período (por data da ocorrência da reentrega)
  const blocoReentregas = () => {
    const linhas = [];
    (S.orders||[]).forEach(o => {
      if (unit && unidadeDeVenda(o) !== unit) return;
      (o.reentregas||[]).forEach(r => {
        const d = _toDate(r.date);
        if (!(d >= from && d <= to)) return;
        linhas.push({
          num: r.orderNumber || o.orderNumber || String(o._id||'').slice(-4),
          fone: _fone4(o),
          driver: r.driverName || o.assignedDriverName || '—',
          motivo: r.motivoCompleto || r.motivo || '—',
          pagou: !!r.taxaPaga,
          taxa: Number(r.taxa)||0,
          date: d,
        });
      });
    });
    linhas.sort((a,b)=> a.date.localeCompare(b.date));
    const totTaxa  = linhas.reduce((s,l)=>s+l.taxa,0);
    const totPagas = linhas.filter(l=>l.pagou).reduce((s,l)=>s+l.taxa,0);
    return `
    <h2>🔄 Reentregas <span class="badge">${linhas.length}</span></h2>
    <div class="box">
      ${linhas.length===0?`<div class="small">Nenhuma reentrega no período.</div>`:`
      <table>
        <thead><tr><th>Pedido</th><th>Cliente (final)</th><th>Entregador 1ª tentativa</th><th>Motivo</th><th style="text-align:center;">Cliente pagou?</th><th style="text-align:right;">Taxa</th></tr></thead>
        <tbody>
          ${linhas.map(l=>`<tr>
            <td><strong>#${esc(String(l.num))}</strong></td>
            <td>••••${esc(String(l.fone))}</td>
            <td>${esc(l.driver)}</td>
            <td>${esc(l.motivo).slice(0,40)}</td>
            <td style="text-align:center;">${l.pagou?'<span class="ok">✅ Sim</span>':'<span class="red">❌ Não</span>'}</td>
            <td style="text-align:right;">${$c(l.taxa)}</td>
          </tr>`).join('')}
          <tr class="grand"><td colspan="5">TOTAL (${linhas.length}) · taxas pagas pelo cliente: ${$c(totPagas)}</td><td style="text-align:right;">${$c(totTaxa)}</td></tr>
        </tbody>
      </table>`}
    </div>`;
  };

  // 🏷️ DESCONTOS concedidos no período (por data do pedido)
  const blocoDescontos = () => {
    const numDe = o => (o.orderNumber || o.numero || String(o._id||'').slice(-4)).toString().replace(/^PED-?/i,'');
    const comDesc = validos.filter(o => (Number(o.discount)||0) > 0).sort((a,b)=>(Number(b.discount)||0)-(Number(a.discount)||0));
    const totDesc = comDesc.reduce((s,o)=>s+(Number(o.discount)||0),0);
    return `
    <h2>🏷️ Descontos Concedidos <span class="badge">${comDesc.length}</span></h2>
    <div class="box">
      ${comDesc.length===0?`<div class="small">Nenhum desconto concedido no período.</div>`:`
      <table>
        <thead><tr><th>Pedido</th><th>Cliente (final)</th><th style="text-align:right;">Valor original</th><th style="text-align:right;">Desconto</th><th style="text-align:right;">Com desconto</th><th>Canal</th><th>Forma pagto</th></tr></thead>
        <tbody>
          ${comDesc.map(o=>{
            const desc = Number(o.discount)||0;
            const original = (Number(o.total)||0) + desc;
            const pct = original>0 ? (desc/original*100).toFixed(1) : '0';
            return `<tr>
              <td><strong>#${numDe(o)}</strong></td>
              <td>••••${esc(_fone4(o))}</td>
              <td style="text-align:right;">${$c(original)}</td>
              <td class="red" style="text-align:right;">-${$c(desc)} <span class="small">(${pct}%)</span></td>
              <td class="ok" style="text-align:right;"><strong>${$c(o.total||0)}</strong></td>
              <td>${esc(_canalDeVenda(o).label||'—')}</td>
              <td>${esc(o.payment||o.paymentMethod||'—').slice(0,16)}</td>
            </tr>`;
          }).join('')}
          <tr class="grand"><td colspan="3">TOTAL descontos (${comDesc.length})</td><td class="red" style="text-align:right;">-${$c(totDesc)}</td><td colspan="3"></td></tr>
        </tbody>
      </table>`}
    </div>`;
  };

  const blocoVendedores = () => `
    <h2>👩‍💼 Vendedores</h2>
    <div class="box">
      ${topVend.length===0?`<div class="small">Sem dados de vendedores.</div>`:`
      <table>
        <thead><tr><th>Vendedor(a)</th><th style="text-align:center;">Pedidos</th><th style="text-align:right;">Faturamento</th><th style="text-align:right;">Ticket médio</th></tr></thead>
        <tbody>
          ${topVend.map(([n,v])=>`<tr><td>${esc(n)}</td><td style="text-align:center;">${v.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(v.total)}</strong></td><td style="text-align:right;">${$c(v.qty?v.total/v.qty:0)}</td></tr>`).join('')}
        </tbody>
      </table>`}
    </div>`;

  const blocoMontadores = () => `
    <h2>🌿 Montadores</h2>
    <div class="box">
      ${topMontador.length===0?`<div class="small">Sem dados de montagem nos pedidos do período.</div>`:`
      <table>
        <thead><tr><th>Montador(a)</th><th style="text-align:center;">Pedidos montados</th><th style="text-align:right;">% das montagens</th></tr></thead>
        <tbody>
          ${(() => {
            const totMont = topMontador.reduce((s,[,v])=>s+v.qty,0);
            return topMontador.map(([n,v])=>`<tr><td>${esc(n)}</td><td style="text-align:center;">${v.qty}</td><td style="text-align:right;">${totMont>0?Math.round(v.qty/totMont*100):0}%</td></tr>`).join('');
          })()}
          <tr class="grand"><td>TOTAL</td><td style="text-align:center;">${topMontador.reduce((s,[,v])=>s+v.qty,0)}</td><td style="text-align:right;">100%</td></tr>
        </tbody>
      </table>`}
    </div>`;

  const blocoExpedidores = () => `
    <h2>📤 Expedidores</h2>
    <div class="box">
      ${topExped.length===0?`<div class="small">Sem dados de expedição nos pedidos do período.</div>`:`
      <table>
        <thead><tr><th>Expedidor(a)</th><th style="text-align:center;">Pedidos expedidos</th><th style="text-align:right;">% das expedições</th></tr></thead>
        <tbody>
          ${(() => {
            const totE = topExped.reduce((s,[,v])=>s+v.qty,0);
            return topExped.map(([n,v])=>`<tr><td>${esc(n)}</td><td style="text-align:center;">${v.qty}</td><td style="text-align:right;">${totE>0?Math.round(v.qty/totE*100):0}%</td></tr>`).join('');
          })()}
          <tr class="grand"><td>TOTAL</td><td style="text-align:center;">${topExped.reduce((s,[,v])=>s+v.qty,0)}</td><td style="text-align:right;">100%</td></tr>
        </tbody>
      </table>`}
    </div>`;

  const blocoEntregadores = () => topDriver.length>0 ? `
    <h2>🚚 Entregadores</h2>
    <div class="box">
      <table>
        <thead><tr><th>Entregador</th><th style="text-align:center;">Entregas</th><th style="text-align:right;">A pagar (taxa)</th></tr></thead>
        <tbody>
          ${topDriver.map(([n,v])=>`<tr><td>${esc(n)}</td><td style="text-align:center;">${v.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(v.total)}</strong></td></tr>`).join('')}
          <tr class="grand"><td>TOTAL</td><td style="text-align:center;">${topDriver.reduce((s,[,v])=>s+v.qty,0)}</td><td class="ok" style="text-align:right;">${$c(topDriver.reduce((s,[,v])=>s+v.total,0))}</td></tr>
        </tbody>
      </table>
    </div>` : '<div class="box small">Sem entregas no período.</div>';

  const blocoClientes = () => `
    <h2>👥 Top 20 Clientes</h2>
    <div class="box">
      ${topCli.length===0?`<div class="small">Sem clientes.</div>`:`
      <table>
        <thead><tr><th>#</th><th>Cliente</th><th style="text-align:center;">Pedidos</th><th style="text-align:right;">Total gasto</th><th style="text-align:right;">Ticket médio</th></tr></thead>
        <tbody>
          ${topCli.map(([n,v],i)=>`<tr><td><strong style="color:#9D174D;">${i+1}</strong></td><td>${esc(n)}</td><td style="text-align:center;">${v.qty}</td><td class="ok" style="text-align:right;"><strong>${$c(v.total)}</strong></td><td style="text-align:right;">${$c(v.qty?v.total/v.qty:0)}</td></tr>`).join('')}
        </tbody>
      </table>`}
    </div>`;

  const blocoFinanceiro = () => `
    <h2>💰 Resumo Financeiro</h2>
    <div class="box" style="background:#FDF2F8;">
      <div class="row"><span>Faturamento bruto (sem taxas/descontos)</span><strong>${$c(fat - totalTaxa + totalDesc - totalAcre)}</strong></div>
      <div class="row"><span>🟢 Descontos concedidos</span><strong class="ok">− ${$c(totalDesc)}</strong></div>
      <div class="row"><span>🔴 Acréscimos cobrados</span><strong class="gold">+ ${$c(totalAcre)}</strong></div>
      <div class="row"><span>🚚 Taxas de entrega arrecadadas</span><strong class="blue">+ ${$c(totalTaxa)}</strong></div>
      <div class="row" style="font-size:15px;padding-top:8px;border-top:2px solid #9D174D;border-bottom:none;"><span><strong>TOTAL FATURADO</strong></span><strong class="ok" style="font-size:18px;">${$c(fat)}</strong></div>
    </div>`;

  const blocoCancelados = () => cancelados.length>0 ? `
    <h2>⚠️ Pedidos Cancelados</h2>
    <div class="box" style="background:#FEF2F2;">
      <div class="row"><span>Total de cancelamentos no período</span><strong class="red">${cancelados.length}</strong></div>
      <div class="row"><span>Valor estornado</span><strong class="red">${$c(cancelados.reduce((s,o)=>s+(o.total||0),0))}</strong></div>
    </div>` : '';

  // ── KPIs por tab ─────────────────────────────────────────────
  const kpiBlock = (() => {
    if (tabName === 'usuarios') {
      return `<div class="kpi-grid">
        <div class="kpi"><div class="lbl">Pedidos válidos</div><div class="v">${validos.length}</div></div>
        <div class="kpi"><div class="lbl">Vendedores ativos</div><div class="v">${topVend.length}</div></div>
        <div class="kpi"><div class="lbl">Montadores ativos</div><div class="v">${topMontador.length}</div></div>
        <div class="kpi"><div class="lbl">Expedidores ativos</div><div class="v">${topExped.length}</div></div>
      </div>`;
    }
    if (tabName === 'produtos') {
      const totUnits = topProd.reduce((s,[,v])=>s+v.qty,0);
      const totRev   = topProd.reduce((s,[,v])=>s+v.rev,0);
      return `<div class="kpi-grid">
        <div class="kpi"><div class="lbl">Produtos vendidos</div><div class="v">${topProd.length}</div></div>
        <div class="kpi"><div class="lbl">Unidades</div><div class="v">${totUnits}</div></div>
        <div class="kpi"><div class="lbl">Faturamento</div><div class="v">${$c(totRev)}</div></div>
        <div class="kpi"><div class="lbl">Preço médio/un</div><div class="v">${$c(totUnits>0?totRev/totUnits:0)}</div></div>
      </div>`;
    }
    if (tabName === 'caixa') {
      return `<div class="kpi-grid">
        <div class="kpi"><div class="lbl">Pedidos pagos</div><div class="v">${validos.length}</div></div>
        <div class="kpi"><div class="lbl">Faturamento</div><div class="v">${$c(fat)}</div></div>
        <div class="kpi"><div class="lbl">Descontos</div><div class="v">${$c(totalDesc)}</div></div>
        <div class="kpi"><div class="lbl">Acréscimos</div><div class="v">${$c(totalAcre)}</div></div>
      </div>`;
    }
    if (tabName === 'entregadores') {
      return `<div class="kpi-grid">
        <div class="kpi"><div class="lbl">Entregas</div><div class="v">${entregues.length}</div></div>
        <div class="kpi"><div class="lbl">Entregadores ativos</div><div class="v">${topDriver.length}</div></div>
        <div class="kpi"><div class="lbl">A pagar (total)</div><div class="v">${$c(topDriver.reduce((s,[,v])=>s+v.total,0))}</div></div>
        <div class="kpi"><div class="lbl">Custo/entrega</div><div class="v">${$c(entregues.length>0?topDriver.reduce((s,[,v])=>s+v.total,0)/entregues.length:0)}</div></div>
      </div>`;
    }
    if (tabName === 'clientes') {
      return `<div class="kpi-grid">
        <div class="kpi"><div class="lbl">Clientes únicos</div><div class="v">${Object.keys(byCli).length}</div></div>
        <div class="kpi"><div class="lbl">Pedidos</div><div class="v">${validos.length}</div></div>
        <div class="kpi"><div class="lbl">Faturamento</div><div class="v">${$c(fat)}</div></div>
        <div class="kpi"><div class="lbl">Ticket médio</div><div class="v">${$c(ticket)}</div></div>
      </div>`;
    }
    if (tabName === 'montagens') {
      return `<div class="kpi-grid">
        <div class="kpi"><div class="lbl">Pedidos montados</div><div class="v">${topMontador.reduce((s,[,v])=>s+v.qty,0)}</div></div>
        <div class="kpi"><div class="lbl">Montadores ativos</div><div class="v">${topMontador.length}</div></div>
        <div class="kpi"><div class="lbl">Faturamento (pedidos)</div><div class="v">${$c(fat)}</div></div>
        <div class="kpi"><div class="lbl">Total pedidos</div><div class="v">${validos.length}</div></div>
      </div>`;
    }
    // Geral (default)
    return `<div class="kpi-grid">
      <div class="kpi"><div class="lbl">Pedidos válidos</div><div class="v">${validos.length}</div></div>
      <div class="kpi"><div class="lbl">Faturamento</div><div class="v">${$c(fat)}</div></div>
      <div class="kpi"><div class="lbl">Ticket médio</div><div class="v">${$c(ticket)}</div></div>
      <div class="kpi"><div class="lbl">Entregues</div><div class="v">${entregues.length}</div></div>
    </div>`;
  })();

  // ── BLOCO VENDAS DETALHADAS (Marcia 07/jun/2026 — pre Namorados) ──
  // Lista pedido por pedido. Marcia reclamou que o recibo so tinha
  // agregacoes e ela queria ver cada venda individual (numero, cliente,
  // produto, canal, pagto, total) — antes precisava ir no relatorio
  // gigante na tela e imprimir tela (que so pegava parte visivel).
  const blocoVendasDetalhadas = () => {
    if (validos.length === 0) return '';
    // Ordena por createdAt asc (cronologico — mais facil de auditar)
    const lista = [...validos].sort((a,b) => {
      const ta = new Date(a.createdAt).getTime();
      const tb = new Date(b.createdAt).getTime();
      return ta - tb;
    });
    const _hhmm = (ts) => { try { return new Date(ts).toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit', timeZone:'America/Manaus' }); } catch(_){ return ''; } };
    const _produtosResumo = (o) => {
      const its = Array.isArray(o.items) ? o.items : [];
      if (!its.length) return '—';
      const primeiro = its[0]?.name || its[0]?.nome || '?';
      const totalItens = its.reduce((s,i)=>s+(Number(i.qty)||1), 0);
      const mais = its.length > 1 ? ` <span class="small">+${its.length-1}</span>` : '';
      return `${esc(primeiro)}${mais} <span class="small">(${totalItens} un.)</span>`;
    };
    return `
    <h2>📋 Lista Detalhada de Vendas (${lista.length})</h2>
    <div class="box" style="overflow-x:auto;">
      <table style="font-size:10px;">
        <thead><tr>
          <th>Data</th>
          <th>Hora</th>
          <th>Pedido</th>
          <th>Cliente</th>
          <th>Produto principal</th>
          <th>Canal</th>
          <th>Pgto</th>
          <th>Tipo</th>
          <th style="text-align:right;">Total</th>
        </tr></thead>
        <tbody>
          ${lista.map(o => {
            const num = (o.orderNumber || o.numero || String(o._id||'').slice(-4)).toString().replace(/^PED-?/i,'');
            const data = _toDate(o.createdAt);
            const cliente = esc(o.clientName || o.cliente?.nome || '—').slice(0, 30);
            const canal = esc(_canalDeVenda(o).label || '—');
            const pgto = esc(o.payment || o.paymentMethod || '—').slice(0, 14);
            const tipo = esc(o.type || o.tipo || '—').slice(0, 10);
            return `<tr>
              <td>${_br(data)}</td>
              <td>${_hhmm(o.createdAt)}</td>
              <td><strong>#${num}</strong></td>
              <td>${cliente}</td>
              <td>${_produtosResumo(o)}</td>
              <td>${canal}</td>
              <td>${pgto}</td>
              <td>${tipo}</td>
              <td class="ok" style="text-align:right;"><strong>${$c(o.total||0)}</strong></td>
            </tr>`;
          }).join('')}
          <tr class="grand">
            <td colspan="8">TOTAL (${lista.length} vendas)</td>
            <td class="ok" style="text-align:right;">${$c(fat)}</td>
          </tr>
        </tbody>
      </table>
    </div>`;
  };

  // ── Subtítulo + corpo adaptados por tab ─────────────────────
  // Marcia (07/jun/2026): adiciona blocoVendasDetalhadas em vendas,
  // geral, caixa e vendasUnidade — assim sempre que ela imprimir o
  // recibo do periodo, vem a lista completa de pedidos junto.
  // ── TEMPOS DE PRODUÇÃO/EXPEDIÇÃO (Marcia out/2026) ───────────
  // Média do tempo entre as etapas (lançamento → início montagem → pronto →
  // expedido → entregue), em pedidos de ENTREGA; recorte "mesmo dia"; e
  // comparação da entrega com o horário estimado.
  const blocoTempos = () => {
    const _ehEntrega = (o) => {
      const t = String(o.tipo || o.type || 'delivery').toLowerCase();
      return (t.includes('deliver') || t.includes('entrega')) && !t.includes('retir') && !t.includes('balc');
    };
    const base = allBase.filter(_ehEntrega);
    const _ms = (v) => { if (!v) return null; const d = new Date(v); return isNaN(d.getTime()) ? null : d.getTime(); };
    const CAP = 72 * 60; // ignora diferenças > 72h (dados inconsistentes)
    const _dur = (a, b) => { const x = _ms(a), y = _ms(b); if (x == null || y == null) return null; const m = (y - x) / 60000; return (m >= 0 && m <= CAP) ? m : null; };
    const _avg = (arr) => arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : null;
    const _med = (arr) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); const i = Math.floor(s.length / 2); return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
    const _fmt = (m) => { if (m == null) return '—'; m = Math.round(m); return m < 60 ? m + 'min' : Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0'); };
    // Base de SITE (e-commerce) — promessa de 3h.
    const _ehSite = (o) => /(e-?comm|site)/i.test(String(o.source || ''));
    const site = base.filter(_ehSite);
    // Horário estimado de entrega (Manaus) = scheduledDate + scheduledTime.
    const _estMs = (o) => {
      const d = o.scheduledDate ? _toDate(o.scheduledDate) : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
      const hm = (o.scheduledTime && /^\d{1,2}:\d{2}/.test(String(o.scheduledTime))) ? String(o.scheduledTime).slice(0, 5) : null;
      if (!hm) return null;
      const dt = new Date(`${d}T${hm.length === 4 ? '0' + hm : hm}:00-04:00`);
      return isNaN(dt.getTime()) ? null : dt.getTime();
    };
    const linhasEtapas = (set) => {
      const defs = [
        ['Lançamento → Início da montagem', set.map(o => _dur(o.createdAt, o.producaoIniciadaEm)).filter(v => v != null)],
        ['Início → Pronto (montagem)',       set.map(o => _dur(o.producaoIniciadaEm, o.montadoEm)).filter(v => v != null)],
        ['Pronto → Expedido',                set.map(o => _dur(o.montadoEm, o.expedidoEm)).filter(v => v != null)],
        ['Expedido → Entregue',              set.map(o => _dur(o.expedidoEm, o.deliveredAt)).filter(v => v != null)],
        ['TOTAL: Lançamento → Pronto',       set.map(o => _dur(o.createdAt, o.montadoEm)).filter(v => v != null)],
        ['TOTAL: Lançamento → Entregue',     set.map(o => _dur(o.createdAt, o.deliveredAt)).filter(v => v != null)],
      ];
      return defs.map(([lbl, arr], i) => `<tr${i >= 4 ? ' class="grand"' : ''}><td>${lbl}</td><td style="text-align:center;">${_fmt(_med(arr))}</td><td style="text-align:center;">${_fmt(_avg(arr))}</td><td style="text-align:center;">${arr.length}</td></tr>`).join('');
    };
    const tabelaEtapas = (set) => `<table>
        <thead><tr><th>Etapa</th><th style="text-align:center;">Mediana</th><th style="text-align:center;">Média</th><th style="text-align:center;">Nº</th></tr></thead>
        <tbody>${linhasEtapas(set)}</tbody></table>`;
    // Completude: quantos pedidos de entrega têm cada carimbo.
    const _pc = (n) => base.length ? Math.round(n / base.length * 100) : 0;
    const cMont = base.filter(o => o.montadoEm).length;
    const cExp = base.filter(o => o.expedidoEm).length;
    const cEnt = base.filter(o => o.deliveredAt).length;
    // SITE — promessa 3h: do pagamento aprovado (fallback lançamento) → entregue.
    const sitePrazo = site.map(o => _dur(o.paymentApprovedAt || o.createdAt, o.deliveredAt)).filter(v => v != null);
    const site3h = sitePrazo.filter(v => v <= 180).length;
    const mesmoDia = base.filter(o => o.scheduledDate && _toDate(o.createdAt) === _toDate(o.scheduledDate));
    const vsEst = base.map(o => { const e = _estMs(o), d = _ms(o.deliveredAt); return (e != null && d != null) ? ((d - e) / 60000) : null; }).filter(v => v != null && Math.abs(v) <= CAP);
    const noPrazo = vsEst.filter(v => v <= 0).length;
    const _fmtSigned = (m) => { if (m == null) return '—'; const a = Math.abs(Math.round(m)); const t = a < 60 ? a + 'min' : Math.floor(a / 60) + 'h' + String(a % 60).padStart(2, '0'); return m <= 0 ? ('adiantado ' + t) : ('atrasado ' + t); };
    return `
    <h2>⏱️ Tempos de produção e expedição</h2>
    <div class="box">
      <div class="small" style="margin-bottom:8px;color:#555;">Pedidos de ENTREGA do período (${base.length}). Use a <strong>mediana</strong> (valor típico, não distorce com atrasos). Ignora casos acima de 72h.</div>
      ${tabelaEtapas(base)}
      <div class="small" style="margin-top:8px;color:#555;">📋 Completude (quantos têm o carimbo): Pronto <strong>${cMont} (${_pc(cMont)}%)</strong> · Expedido <strong>${cExp} (${_pc(cExp)}%)</strong> · Entregue <strong>${cEnt} (${_pc(cEnt)}%)</strong>. Quanto menor a completude, menos confiável o número.</div>
    </div>
    <div class="box">
      <h2 style="border:none;margin:0 0 6px;">🌐 Site — promessa de 3 horas</h2>
      ${sitePrazo.length ? `
        <div class="row"><span>Pedidos do site entregues (com hora)</span><strong>${sitePrazo.length}</strong></div>
        <div class="row"><span>Entregues em até 3h (do pagamento)</span><strong class="ok">${site3h} (${Math.round(site3h / sitePrazo.length * 100)}%)</strong></div>
        <div class="row"><span>Tempo típico (mediana) pagamento → entregue</span><strong>${_fmt(_med(sitePrazo))}</strong></div>
        <div class="row"><span>Tempo médio pagamento → entregue</span><strong>${_fmt(_avg(sitePrazo))}</strong></div>
      ` : `<div class="small">Sem pedidos do site entregues (com hora de entrega) no período.</div>`}
    </div>
    <div class="box">
      <h2 style="border:none;margin:0 0 6px;">📅 Lançados e entregues no MESMO DIA (${mesmoDia.length})</h2>
      ${mesmoDia.length ? tabelaEtapas(mesmoDia) : `<div class="small">Sem pedidos lançados para o mesmo dia no período.</div>`}
    </div>
    <div class="box">
      <h2 style="border:none;margin:0 0 6px;">🎯 Entrega × horário estimado</h2>
      ${vsEst.length ? `
        <div class="row"><span>Pedidos com horário estimado + entregues</span><strong>${vsEst.length}</strong></div>
        <div class="row"><span>Média (− adiantado / + atrasado)</span><strong>${_fmtSigned(_avg(vsEst))}</strong></div>
        <div class="row"><span>Entregues no prazo (até o horário)</span><strong class="ok">${noPrazo} (${Math.round(noPrazo / vsEst.length * 100)}%)</strong></div>
      ` : `<div class="small">Sem pedidos com horário estimado de entrega no período.</div>`}
    </div>`;
  };

  const TAB_INFO = {
    geral:        { sub:'Relatório Geral Detalhado',        body: blocoPagto() + blocoCanais() + blocoDias() + blocoUnidade() + blocoPagtoXUnidade() + blocoTipo() + blocoProdutos(15) + blocoProdutosEntregues() + blocoItensCombo() + blocoVendedores() + blocoMontadores() + blocoExpedidores() + blocoEntregadores() + blocoTempos() + blocoFinanceiro() + blocoAprovacoesManuais() + blocoReentregas() + blocoDescontos() + blocoVendasDetalhadas() + blocoCancelados() },
    usuarios:     { sub:'Relatório por Usuário',            body: blocoVendedores() + blocoMontadores() + blocoExpedidores() },
    produtos:     { sub:'Relatório de Produtos',            body: blocoProdutosCompleto() + blocoProdutosEntregues() + blocoItensCombo() + blocoVendasDetalhadas() },
    caixa:        { sub:'Relatório de Caixa (Pagamentos)',  body: blocoPagto() + blocoCanais() + blocoDias() + blocoFinanceiro() + blocoAprovacoesManuais() + blocoVendasDetalhadas() + blocoCancelados() },
    montagens:    { sub:'Relatório de Montagens',           body: blocoMontadores() },
    entregadores: { sub:'Relatório de Entregadores',        body: blocoEntregadores() },
    clientes:     { sub:'Relatório de Clientes',            body: blocoClientes() },
    vendas:       { sub:'Relatório de Vendas Detalhado',    body: blocoPagto() + blocoCanais() + blocoDias() + blocoTipo() + blocoVendedores() + blocoVendasDetalhadas() },
    vendasUnidade:{ sub:'Vendas por Unidade',               body: blocoUnidade() + blocoPagtoXUnidade() + blocoCanais() + blocoTipo() + blocoVendasDetalhadas() },
  };
  const tabInfo = TAB_INFO[tabName] || TAB_INFO.geral;

  // Mapa seção → bloco. Quando `secoes` é passado (filtro do modal),
  // o corpo é montado só com as seções marcadas, na ordem de SECOES_RELATORIO.
  const BLOCOS = {
    pagto: blocoPagto, canais: blocoCanais, dias: blocoDias, unidade: blocoUnidade,
    pagtoUnidade: blocoPagtoXUnidade, tipo: blocoTipo, produtos: () => blocoProdutos(15),
    produtosEntregues: blocoProdutosEntregues, itensCombo: blocoItensCombo,
    vendedores: blocoVendedores, montadores: blocoMontadores, expedidores: blocoExpedidores,
    entregadores: blocoEntregadores, tempos: blocoTempos, financeiro: blocoFinanceiro, clientes: blocoClientes,
    aprovacoesManuais: blocoAprovacoesManuais,
    reentregas: blocoReentregas, descontos: blocoDescontos,
    vendasDet: blocoVendasDetalhadas, cancelados: blocoCancelados,
  };
  const bodyHtml = (Array.isArray(secoes) && secoes.length)
    ? SECOES_RELATORIO.filter(s => secoes.includes(s.key)).map(s => BLOCOS[s.key] ? BLOCOS[s.key]() : '').join('')
    : tabInfo.body;
  const subTitulo = (Array.isArray(secoes) && secoes.length) ? 'Relatório Personalizado' : tabInfo.sub;

  const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"/>
<title>Recibo ${subTitulo} — ${dataLabel}</title>
<style>
  *{box-sizing:border-box;font-family:'Segoe UI',Arial,sans-serif;}
  body{padding:24px;background:#fff;color:#111;max-width:820px;margin:0 auto;}
  h1{font-family:Georgia,serif;font-size:24px;margin:0 0 4px;color:#9D174D;}
  h2{font-size:14px;margin:18px 0 8px;color:#9D174D;border-bottom:2px solid #FDF2F8;padding-bottom:4px;}
  .sub{color:#555;font-size:13px;margin-bottom:18px;}
  .box{border:1px solid #ccc;border-radius:8px;padding:14px 16px;margin-bottom:14px;}
  .row{display:flex;justify-content:space-between;padding:4px 0;font-size:13px;border-bottom:1px dashed #ddd;}
  .row:last-child{border-bottom:none;}
  table{width:100%;border-collapse:collapse;font-size:12px;}
  th,td{padding:6px 8px;text-align:left;border-bottom:1px solid #eee;}
  th{background:#FDF2F8;color:#9D174D;font-size:11px;text-transform:uppercase;letter-spacing:.5px;}
  .grand{background:#FAFAFA;font-weight:800;}
  .lbl{font-size:11px;color:#666;text-transform:uppercase;letter-spacing:.5px;}
  .val{font-size:18px;font-weight:800;color:#111;}
  .kpi{background:#FDF2F8;border-radius:8px;padding:10px;text-align:center;}
  .kpi .lbl{margin-bottom:4px;}
  .kpi .v{font-size:18px;font-weight:800;color:#9D174D;}
  .kpi-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px;}
  .ok{color:#15803D;} .red{color:#991B1B;} .blue{color:#1E40AF;} .gold{color:#92400E;}
  .footer{margin-top:24px;padding-top:14px;border-top:2px solid #9D174D;font-size:11px;color:#555;text-align:center;}
  @media print{ body{padding:12px;font-size:12px;} .no-print{display:none!important;} .box{break-inside:avoid;} h2{break-after:avoid;} table{break-inside:auto;} tr{break-inside:avoid;} }
  .btnp{background:#9D174D;color:#fff;padding:10px 22px;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-size:14px;}
  .small{font-size:11px;color:#888;}
  .badge{display:inline-block;background:#FDF2F8;color:#9D174D;font-size:10px;font-weight:700;padding:3px 8px;border-radius:6px;text-transform:uppercase;letter-spacing:.5px;margin-left:8px;}
</style></head>
<body>
  <div class="no-print" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;">
    <button class="btnp" onclick="window.print()">🖨️ Imprimir</button>
    <button class="btnp" style="background:#6B7280;" onclick="window.close()">✕ Fechar</button>
  </div>
  <h1>🌹 Floricultura Laços Eternos <span class="badge">${tabName.toUpperCase()}</span></h1>
  <div class="sub">${subTitulo}</div>

  <div class="box">
    <div class="row"><span class="lbl">Período</span><strong>${dataLabel} <span class="small">(${periodLabel})</span></strong></div>
    <div class="row"><span class="lbl">Unidade</span><strong>${esc(unitLabel)}</strong></div>
    <div class="row"><span class="lbl">Dias úteis no período</span><strong>${diasOrd.length}</strong></div>
    <div class="row"><span class="lbl">Gerado em</span><strong>${new Date().toLocaleString('pt-BR',{timeZone:'America/Manaus'})}</strong></div>
    <div class="row"><span class="lbl">Gerado por</span><strong>${esc(S.user?.name || S.user?.nome || '—')}</strong></div>
  </div>

  ${kpiBlock}

  ${bodyHtml}

  <div class="box">
    <div class="lbl" style="margin-bottom:6px;">✍️ Assinaturas</div>
    <div style="display:flex;gap:30px;margin-top:30px;">
      <div style="flex:1;border-top:1px solid #333;padding-top:6px;text-align:center;font-size:12px;">
        Gerado por<br/><strong>${esc(S.user?.name || S.user?.nome || '')}</strong>
      </div>
      <div style="flex:1;border-top:1px solid #333;padding-top:6px;text-align:center;font-size:12px;">
        Conferido por (gerência)<br/>&nbsp;
      </div>
      <div style="flex:1;border-top:1px solid #333;padding-top:6px;text-align:center;font-size:12px;">
        Aprovado (administração)<br/>&nbsp;
      </div>
    </div>
  </div>

  <div class="footer">
    Gerado em ${new Date().toLocaleString('pt-BR',{timeZone:'America/Manaus'})} · Floricultura Laços Eternos · Documento auditável<br/>
    Inclui apenas pedidos com pagamento confirmado (Aprovado/Pago/Recebido). Cancelados listados separadamente quando aplicável.
  </div>
</body></html>`;

  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) { toast('❌ Permita pop-ups para gerar o recibo', true); return; }
  w.document.write(html);
  w.document.close();
}

// ── Helpers locais (substituem os antigos do modulo metas removido) ──
// Filtra colaboradores ativos por setor segundo o cargo cadastrado.
// Atendimento aparece em todos os 3 setores operacionais (faz rodizio
// semanal entre vendas, montagem e expedicao).
function getEquipePorSetor(setor){
  const colabs = getColabs().filter(c => c.active !== false);
  const norm = (s) => String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
  const car = c => norm(c.cargo);
  const isAtend  = c => car(c).includes('atend');
  const isProd   = c => car(c).includes('producao') || car(c).includes('montad');
  const isExp    = c => car(c).includes('expedicao');
  const isEntreg = c => car(c).includes('entregador');
  if (setor === 'vendas')    return colabs.filter(c => isAtend(c) && !isEntreg(c));
  if (setor === 'montagem')  return colabs.filter(c => (isAtend(c) || isProd(c)) && !isEntreg(c));
  if (setor === 'expedicao') return colabs.filter(c => (isAtend(c) || isExp(c))  && !isEntreg(c));
  return colabs;
}
function getEntregadores(){
  return getColabs().filter(c => c.active !== false && String(c.cargo||'').toLowerCase().includes('entregador'));
}

// ── Helpers locais (atividades / metas) ──────────────────────
function getActivities(){ return JSON.parse(localStorage.getItem('fv_activities')||'[]'); }

function getMetasPeriod(per){
  const now = new Date();
  const start = new Date();
  if(per==='dia'){
    start.setHours(0,0,0,0);
  } else if(per==='semana'){
    const day = now.getDay();
    start.setDate(now.getDate() - day);
    start.setHours(0,0,0,0);
  } else {
    start.setDate(1); start.setHours(0,0,0,0);
  }
  return start;
}

// ── HELPERS UNIFICADOS (v3 - Marcia 02/jun/2026) ─────────────
// AGORA TUDO VEM DE src/utils/colabStats.js (fonte unica de verdade).
// Mantemos os nomes antigos como aliases pra nao quebrar codigo existente.
const _PG_APROV = _PG_APROV_SHARED;
const _isMine = isMineForColab;
function metaBar(atual, meta, label, unit=''){
  if(!meta) return '';
  const pct = Math.min(100, Math.round((atual/meta)*100));
  const cor = pct>=100?'var(--leaf)':pct>=60?'#F59E0B':'var(--red)';
  return`<div style="margin-bottom:6px;">
    <div style="display:flex;justify-content:space-between;font-size:10px;margin-bottom:2px;">
      <span>${label}</span>
      <span style="font-weight:700;color:${cor}">${atual}/${meta}${unit} <span style="color:var(--muted)">(${pct}%)</span></span>
    </div>
    <div style="height:5px;background:#E5E7EB;border-radius:3px;overflow:hidden;">
      <div style="height:100%;width:${pct}%;background:${cor};border-radius:3px;transition:width .4s;"></div>
    </div>
  </div>`;
}

// ── render() via dynamic import ──────────────────────────────
async function render(){
  const { render:r } = await import('../main.js');
  r();
}

export async function saveRelatorios(list) {
  try { await PUT('/settings/relatorios', { value: list }); }
  catch { localStorage.setItem('fv_relatorios', JSON.stringify(list)); }
}

// Versoes sync para compatibilidade com render
function getRelatoriosSync(){ return JSON.parse(localStorage.getItem('fv_relatorios')||'[]'); }
function saveRelatoriosSync(list){ localStorage.setItem('fv_relatorios', JSON.stringify(list)); }

// ── Constantes de relatórios customizados ─────────────────────
const REP_MODULES={
  pedidos:{label:'📋 Pedidos',fields:['orderNumber','createdAt','total','status','payment','type','unit','source','clientName','scheduledDate']},
  clientes:{label:'👥 Clientes',fields:['name','phone','email','segment','createdAt']},
  produtos:{label:'🌹 Produtos',fields:['name','category','salePrice','costPrice','stock','activeOnSite']},
  financeiro:{label:'💰 Financeiro',fields:['date','amount','description','category']},
};
const REP_FIELD_LABELS={
  orderNumber:'Nº Pedido',createdAt:'Data',total:'Total',status:'Status',payment:'Pagamento',
  type:'Tipo',unit:'Unidade',source:'Canal',clientName:'Cliente',scheduledDate:'Data Entrega',
  name:'Nome',phone:'Telefone',email:'E-mail',segment:'Segmento',
  category:'Categoria',salePrice:'Preço Venda',costPrice:'Custo',stock:'Estoque',activeOnSite:'Ativo Site',
  date:'Data',amount:'Valor',description:'Descrição',
};

// ── getReportData ─────────────────────────────────────────────
export function getReportData(rep){
  const period=rep.period||'mes'; const now=new Date();
  const inP=d=>{const dt=new Date(d); if(period==='hoje')return dt.toDateString()===now.toDateString(); if(period==='semana'){const w=new Date(now);w.setDate(now.getDate()-7);return dt>=w;} if(period==='mes')return dt.getMonth()===now.getMonth()&&dt.getFullYear()===now.getFullYear(); return true;};
  const rows=[];
  if((rep.modules||[]).includes('pedidos')) S.orders.filter(o=>inP(o.createdAt)).forEach(o=>{const r={};(rep.fields||[]).filter(f=>REP_MODULES.pedidos.fields.includes(f)).forEach(f=>r[f]=o[f]||'');if(Object.keys(r).length)rows.push({_mod:'pedidos',...r});});
  if((rep.modules||[]).includes('clientes')) S.clients.forEach(c=>{const r={};(rep.fields||[]).filter(f=>REP_MODULES.clientes.fields.includes(f)).forEach(f=>r[f]=c[f]||'');if(Object.keys(r).length)rows.push({_mod:'clientes',...r});});
  if((rep.modules||[]).includes('produtos')) S.products.forEach(p=>{const r={};(rep.fields||[]).filter(f=>REP_MODULES.produtos.fields.includes(f)).forEach(f=>r[f]=p[f]||'');if(Object.keys(r).length)rows.push({_mod:'produtos',...r});});
  return rows.filter(row=>(rep.filters||[]).every(f=>{const v=String(row[f.field]||'').toLowerCase();if(f.op==='eq')return v===String(f.value||'').toLowerCase();if(f.op==='contains')return v.includes(String(f.value||'').toLowerCase());if(f.op==='gt')return parseFloat(row[f.field]||0)>parseFloat(f.value||0);if(f.op==='lt')return parseFloat(row[f.field]||0)<parseFloat(f.value||0);return true;}));
}

// ── renderCustomReports ───────────────────────────────────────
export function renderCustomReports(){
  const reps=getRelatoriosSync(); const view=S._repView||'list';
  if(view==='list') return renderRepList(reps);
  if(view==='builder') return renderRepBuilder();
  if(view==='view') return renderRepView();
  return '';
}

// ── renderRepList ─────────────────────────────────────────────
export function renderRepList(reps){return`
<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;flex-wrap:wrap;gap:10px;">
  <div><div style="font-family:'Playfair Display',serif;font-size:20px;color:var(--primary);">📋 Meus Relatórios</div>
  <div style="font-size:12px;color:var(--muted);">Crie, personalize e exporte relatórios profissionais</div></div>
  ${S.user?.role==='Administrador'?`<button class="btn btn-primary" onclick="repNew()">+ Novo Relatório</button>`:''}
</div>
${reps.length===0?`<div class="card" style="text-align:center;padding:60px 20px;">
  <div style="font-size:60px;margin-bottom:16px;">📊</div>
  <h3 style="color:var(--primary);margin-bottom:8px;">Nenhum relatório criado</h3>
  <p style="color:var(--muted);font-size:13px;margin-bottom:20px;">Crie relatórios personalizados com campos, filtros e gráficos.</p>
  ${S.user?.role==='Administrador'?`<button class="btn btn-primary" onclick="repNew()">+ Criar Primeiro Relatório</button>`:''}</div>`:`
<div style="display:flex;flex-direction:column;gap:12px;">
${reps.map((r,i)=>`<div class="card" style="padding:16px;">
  <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
    <div style="display:flex;align-items:center;gap:12px;">
      <div style="width:44px;height:44px;border-radius:10px;background:${r.color||'var(--primary)'};display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;">📊</div>
      <div>
        <div style="font-weight:700;font-size:15px;">${r.name}</div>
        <div style="font-size:11px;color:var(--muted);">${(r.modules||[]).map(m=>REP_MODULES[m]?.label||m).join(' · ')} · ${r.fields?.length||0} campos · ${r.layout||'tabela'}</div>
        <div style="font-size:10px;color:var(--muted);">${new Date(r.updatedAt||r.createdAt||Date.now()).toLocaleDateString('pt-BR')}</div>
      </div>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;">
      <button class="btn btn-primary btn-sm" onclick="repView(${i})">👁️ Ver</button>
      <button class="btn btn-ghost btn-sm" onclick="repPresent(${i})">🎯 Apresentar</button>
      ${S.user?.role==='Administrador'?`
      <button class="btn btn-ghost btn-sm" onclick="repEdit(${i})">✏️</button>
      <button class="btn btn-ghost btn-sm" onclick="repDuplicate(${i})">📄</button>
      <button class="btn btn-ghost btn-sm" onclick="repDelete(${i})" style="color:var(--red);">🗑️</button>`:''}
    </div>
  </div>
</div>`).join('')}
</div>`}`;}

// ── renderRepBuilder ──────────────────────────────────────────
export function renderRepBuilder(){
  const draft=S._repDraft||{name:'',modules:[],fields:[],filters:[],groupBy:'',layout:'tabela',chartType:'bar',color:'#8B2252',period:'mes',extraFields:[]};
  return`
<div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;flex-wrap:wrap;">
  <button class="btn btn-ghost btn-sm" onclick="S._repView='list';render()">← Voltar</button>
  <h3 style="font-family:'Playfair Display',serif;color:var(--primary);">${S._repEditIdx!==null?'✏️ Editar':'+ Novo'} Relatório</h3>
</div>
<div class="g2" style="gap:16px;align-items:start;">
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">📝 Identificação</div>
      <div class="fr2" style="gap:10px;">
        <div class="fg" style="grid-column:span 2"><label class="fl">Nome *</label><input class="fi" id="rep-name" value="${draft.name||''}" placeholder="Ex: Vendas por Canal — Mensal"/></div>
        <div class="fg"><label class="fl">Período</label><select class="fi" id="rep-period">${['hoje','semana','mes','todos'].map(p=>`<option value="${p}" ${draft.period===p?'selected':''}>${{hoje:'Hoje',semana:'7 dias',mes:'Este mês',todos:'Todos'}[p]}</option>`).join('')}</select></div>
        <div class="fg"><label class="fl">Cor de destaque</label><input type="color" class="fi" id="rep-color" value="${draft.color||'#8B2252'}" style="height:38px;padding:2px 6px;"/></div>
      </div>
    </div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">🗂️ 1. Módulos</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        ${Object.entries(REP_MODULES).map(([k,m])=>`<label style="display:flex;align-items:center;gap:8px;padding:10px;border:1.5px solid ${(draft.modules||[]).includes(k)?'var(--primary)':'var(--border)'};border-radius:8px;cursor:pointer;background:${(draft.modules||[]).includes(k)?'var(--primary-pale)':'#fff'};">
          <input type="checkbox" class="rep-mod-cb" data-mod="${k}" ${(draft.modules||[]).includes(k)?'checked':''} style="accent-color:var(--primary)"/>
          <span style="font-size:13px;font-weight:500;">${m.label}</span></label>`).join('')}
      </div>
    </div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">📌 2. Campos</div>
      ${Object.entries(REP_MODULES).filter(([k])=>(draft.modules||[]).includes(k)).map(([k,m])=>`
      <div style="margin-bottom:12px;"><div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:var(--primary);margin-bottom:6px;">${m.label}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${m.fields.map(f=>`<button onclick="repToggleField('${f}')" style="padding:4px 10px;border-radius:20px;border:1.5px solid ${(draft.fields||[]).includes(f)?'var(--primary)':'var(--border)'};background:${(draft.fields||[]).includes(f)?'var(--primary)':'#fff'};color:${(draft.fields||[]).includes(f)?'#fff':'var(--muted)'};font-size:12px;cursor:pointer;">${REP_FIELD_LABELS[f]||f}</button>`).join('')}
        </div>
      </div>`).join('')}
      ${!(draft.modules||[]).length?`<div style="color:var(--muted);font-size:13px;text-align:center;padding:16px;">Selecione módulos acima primeiro</div>`:''}
    </div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">🔍 3. Filtros <button class="btn btn-ghost btn-sm" onclick="repAddFilter()">+ Filtro</button></div>
      ${(draft.filters||[]).map((f,i)=>`<div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap;">
        <select class="fi" style="flex:1;" onchange="repUpdateFilter(${i},'field',this.value)">${Object.entries(REP_FIELD_LABELS).map(([k,l])=>`<option value="${k}" ${f.field===k?'selected':''}>${l}</option>`).join('')}</select>
        <select class="fi" style="width:100px;" onchange="repUpdateFilter(${i},'op',this.value)"><option value="eq" ${f.op==='eq'?'selected':''}>= igual</option><option value="contains" ${f.op==='contains'?'selected':''}>contém</option><option value="gt" ${f.op==='gt'?'selected':''}>maior</option><option value="lt" ${f.op==='lt'?'selected':''}>menor</option></select>
        <input class="fi" style="flex:1;" value="${f.value||''}" placeholder="Valor..." onchange="repUpdateFilter(${i},'value',this.value)"/>
        <button class="btn btn-ghost btn-xs" onclick="repRemoveFilter(${i})" style="color:var(--red);">✕</button>
      </div>`).join('')}
      ${!(draft.filters||[]).length?`<div style="color:var(--muted);font-size:12px;">Nenhum filtro</div>`:''}
    </div>
    <div class="card">
      <div class="card-title">🎨 4. Layout</div>
      <div class="fr2" style="gap:10px;">
        <div class="fg"><label class="fl">Layout</label><select class="fi" id="rep-layout"><option value="tabela" ${(draft.layout||'tabela')==='tabela'?'selected':''}>📋 Tabela</option><option value="cards" ${draft.layout==='cards'?'selected':''}>🃏 Cards</option><option value="grafico" ${draft.layout==='grafico'?'selected':''}>📊 Gráfico</option></select></div>
        <div class="fg"><label class="fl">Gráfico</label><select class="fi" id="rep-chart-type"><option value="bar" ${(draft.chartType||'bar')==='bar'?'selected':''}>📊 Barra</option><option value="pie" ${draft.chartType==='pie'?'selected':''}>🍕 Pizza</option><option value="line" ${draft.chartType==='line'?'selected':''}>📈 Linha</option></select></div>
        <div class="fg"><label class="fl">Agrupar por</label><select class="fi" id="rep-groupby"><option value="">Sem agrupamento</option><option value="day" ${draft.groupBy==='day'?'selected':''}>Dia</option><option value="month" ${draft.groupBy==='month'?'selected':''}>Mês</option><option value="status" ${draft.groupBy==='status'?'selected':''}>Status</option><option value="category" ${draft.groupBy==='category'?'selected':''}>Categoria</option><option value="unit" ${draft.groupBy==='unit'?'selected':''}>Unidade</option><option value="payment" ${draft.groupBy==='payment'?'selected':''}>Pagamento</option></select></div>
        <div class="fg"><label class="fl">Campos extras (vírgula)</label><input class="fi" id="rep-extra" value="${(draft.extraFields||[]).join(', ')}" placeholder="Ex: Comanda, Cartão"/></div>
      </div>
    </div>
  </div>
  <div style="position:sticky;top:80px;">
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">💾 Salvar</div>
      <button class="btn btn-primary" onclick="repSave()" style="width:100%;padding:13px;font-size:15px;margin-bottom:8px;">💾 Salvar Relatório</button>
      <button class="btn btn-ghost" onclick="S._repView='list';render()" style="width:100%;">Cancelar</button>
    </div>
    <div class="card"><div class="card-title">Resumo</div>
      <div style="font-size:12px;color:var(--muted);">Módulos: <strong>${(draft.modules||[]).length}</strong> · Campos: <strong>${(draft.fields||[]).length}</strong> · Filtros: <strong>${(draft.filters||[]).length}</strong></div>
      <div style="margin-top:10px;background:${draft.color||'var(--primary)'};border-radius:6px;height:6px;"></div>
    </div>
  </div>
</div>`;}

// ── renderRepView ─────────────────────────────────────────────
export function renderRepView(){
  const rep=getRelatoriosSync()[S._repViewIdx||0]; if(!rep) return`<div class="card"><p>Relatório não encontrado</p></div>`;
  const rows=getReportData(rep); const fields=rep.fields||[]; const color=rep.color||'#8B2252';
  const total=rows.reduce((s,r)=>s+parseFloat(r.total||r.amount||0),0);
  const grpMap={}; if(rep.groupBy) rows.forEach(r=>{let k=''; if(rep.groupBy==='day')k=new Date(r.createdAt||Date.now()).toLocaleDateString('pt-BR'); else if(rep.groupBy==='month')k=new Date(r.createdAt||Date.now()).toLocaleDateString('pt-BR',{month:'long',year:'numeric'}); else k=r[rep.groupBy]||'—'; if(!grpMap[k])grpMap[k]={key:k,count:0,total:0}; grpMap[k].count++; grpMap[k].total+=parseFloat(r.total||0);});
  const grps=Object.values(grpMap).sort((a,b)=>b.total-a.total); const maxGrp=Math.max(...grps.map(g=>g.total),1);
  return`
<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;flex-wrap:wrap;gap:10px;">
  <div style="display:flex;align-items:center;gap:10px;"><button class="btn btn-ghost btn-sm" onclick="S._repView='list';render()">← Voltar</button><h3 style="font-family:'Playfair Display',serif;color:var(--primary);">${rep.name}</h3></div>
  <div style="display:flex;gap:8px;flex-wrap:wrap;">
    <button class="btn btn-ghost btn-sm" onclick="repPresent(${S._repViewIdx||0})">🎯 Apresentar</button>
    <button class="btn btn-ghost btn-sm" onclick="repExportCSV(${S._repViewIdx||0})">📊 CSV</button>
    <button class="btn btn-ghost btn-sm" onclick="repExportPDF(${S._repViewIdx||0})">🖨️ PDF</button>
  </div>
</div>
<div class="g4" style="margin-bottom:16px;">
  <div class="mc rose"><div class="mc-label">Registros</div><div class="mc-val">${rows.length}</div></div>
  ${total>0?`<div class="mc leaf"><div class="mc-label">Total</div><div class="mc-val">${$c(total)}</div></div>`:''}
  ${grps.length?`<div class="mc gold"><div class="mc-label">Grupos</div><div class="mc-val">${grps.length}</div></div>`:''}
  <div class="mc blue"><div class="mc-label">Período</div><div class="mc-val" style="font-size:13px;">${{hoje:'Hoje',semana:'7 dias',mes:'Este mês',todos:'Tudo'}[rep.period]||rep.period}</div></div>
</div>
${grps.length?`<div class="card" style="margin-bottom:14px;">
  <div class="card-title">📊 Gráfico — ${rep.groupBy}</div>
  <div style="overflow-x:auto;"><div style="display:flex;gap:4px;align-items:flex-end;min-height:120px;padding:8px 0;">
    ${grps.slice(0,20).map(g=>`<div style="display:flex;flex-direction:column;align-items:center;gap:4px;flex:1;min-width:36px;">
      <div style="font-size:10px;color:var(--muted);font-weight:600;">${g.count}</div>
      <div style="width:100%;background:${color};border-radius:4px 4px 0 0;height:${Math.round((g.total/maxGrp)*100)}px;min-height:4px;"></div>
      <div style="font-size:9px;color:var(--muted);text-align:center;">${g.key.slice(0,10)}</div>
    </div>`).join('')}
  </div></div>
</div>`:''}
<div class="card">
  <div class="card-title">${rep.name} <span style="font-size:12px;font-weight:400;color:var(--muted);">${rows.length} registro(s)</span></div>
  ${rows.length===0?`<div class="empty"><div class="empty-icon">📊</div><p>Nenhum dado</p></div>`:`
  <div style="overflow-x:auto;"><table><thead><tr>
    ${fields.map(f=>`<th>${REP_FIELD_LABELS[f]||f}</th>`).join('')}
    ${(rep.extraFields||[]).map(ef=>`<th>${ef}</th>`).join('')}
  </tr></thead><tbody>
    ${rows.slice(0,200).map(row=>`<tr>${fields.map(f=>{let v=row[f]||'—'; if(['total','amount','salePrice','costPrice'].includes(f))v=$c(parseFloat(v)||0); if(['createdAt','scheduledDate','date'].includes(f))v=v&&v!=='—'?new Date(v).toLocaleDateString('pt-BR'):'—'; if(f==='status'){const c2={Entregue:'t-green',Cancelado:'t-red','Em produção':'t-yellow',Pendente:'t-gray'}; v=`<span class="tag ${c2[v]||'t-gray'}">${v}</span>`;} return`<td>${v}</td>`;}).join('')}${(rep.extraFields||[]).map(()=>`<td></td>`).join('')}</tr>`).join('')}
  </tbody></table></div>`}
</div>`;}

// ── repNew / repEdit / repView ────────────────────────────────
export function repNew(){S._repView='builder';S._repDraft={name:'',modules:[],fields:[],filters:[],groupBy:'',layout:'tabela',chartType:'bar',color:'#8B2252',period:'mes',extraFields:[]};S._repEditIdx=null;render();}
export function repEdit(i){const rep=getRelatoriosSync()[i];if(!rep)return;S._repView='builder';S._repDraft={...rep};S._repEditIdx=i;render();}
export function repView(i){S._repView='view';S._repViewIdx=i;render();}
export function repToggleField(f){const d=S._repDraft||{};const fields=d.fields||[];d.fields=fields.includes(f)?fields.filter(x=>x!==f):[...fields,f];S._repDraft=d;render();}
export function repAddFilter(){const d=S._repDraft||{};d.filters=[...(d.filters||[]),{field:'status',op:'eq',value:''}];S._repDraft=d;render();}
export function repRemoveFilter(i){const d=S._repDraft||{};d.filters=(d.filters||[]).filter((_,j)=>j!==i);S._repDraft=d;render();}
export function repUpdateFilter(i,key,val){if(S._repDraft?.filters?.[i])S._repDraft.filters[i][key]=val;}

export function repDuplicate(i){const list=getRelatoriosSync();const copy={...list[i],name:list[i].name+' (cópia)',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};list.splice(i+1,0,copy);saveRelatoriosSync(list);saveRelatorios(list);render();toast('📄 Duplicado!');}
export function repDelete(i){if(!confirm('Excluir este relatório?'))return;const list=getRelatoriosSync();list.splice(i,1);saveRelatoriosSync(list);saveRelatorios(list);render();toast('🗑️ Excluído');}

export function repSave(){
  const g=id=>document.getElementById(id);
  const name=g('rep-name')?.value?.trim(); if(!name)return toast('❌ Nome obrigatório',true);
  const modules=[...document.querySelectorAll('.rep-mod-cb:checked')].map(c=>c.dataset.mod);
  if(!modules.length)return toast('⚠️ Selecione ao menos um módulo',true);
  const extra=g('rep-extra')?.value?.split(',').map(s=>s.trim()).filter(Boolean)||[];
  const d=S._repDraft||{};
  const rep={...d,name,modules,layout:g('rep-layout')?.value||'tabela',chartType:g('rep-chart-type')?.value||'bar',groupBy:g('rep-groupby')?.value||'',period:g('rep-period')?.value||'mes',color:g('rep-color')?.value||'#8B2252',extraFields:extra,updatedAt:new Date().toISOString()};
  if(!rep.createdAt)rep.createdAt=new Date().toISOString();
  const list=getRelatoriosSync(); if(S._repEditIdx!==null)list[S._repEditIdx]=rep; else list.unshift(rep);
  saveRelatoriosSync(list);saveRelatorios(list);S._repView='list';S._repDraft=null;S._repEditIdx=null;render();toast('✅ Relatório salvo!');
}

// ── repExportCSV ──────────────────────────────────────────────
export function repExportCSV(i){
  const rep=getRelatoriosSync()[i];if(!rep)return;const rows=getReportData(rep);const fields=rep.fields||[];
  const header=fields.map(f=>REP_FIELD_LABELS[f]||f).join(',');
  const lines=rows.map(r=>fields.map(f=>`"${String(r[f]||'').replace(/"/g,'""')}"`).join(','));
  const csv='\uFEFF'+[header,...lines].join('\n');
  const a=document.createElement('a');a.href='data:text/csv;charset=utf-8,'+encodeURIComponent(csv);a.download=rep.name.replace(/[^a-zA-Z0-9]/g,'_')+'.csv';a.click();toast('✅ CSV exportado!');
}

// ── repExportPDF ──────────────────────────────────────────────
export function repExportPDF(i){
  const rep=getRelatoriosSync()[i]; if(!rep) return;
  const rows=getReportData(rep); const fields=rep.fields||[]; const color=rep.color||'#8B2252';
  const total=rows.reduce((s,r)=>s+parseFloat(r.total||r.amount||0),0);
  const th=fields.map(f=>'<th>'+(REP_FIELD_LABELS[f]||f)+'</th>').join('');
  const tb=rows.slice(0,500).map(r=>'<tr>'+fields.map(f=>'<td>'+(r[f]||'-')+'</td>').join('')+'</tr>').join('');
  const css='body{font-family:Arial,sans-serif;margin:24px}h1{color:'+color+';font-size:22px}table{width:100%;border-collapse:collapse;font-size:11px;margin-top:16px}th{background:'+color+';color:#fff;padding:7px 8px}td{padding:6px 8px;border-bottom:1px solid #ddd}@media print{@page{margin:1cm}}';
  const kv=total>0?'R$ '+total.toFixed(2).replace('.',','):'';
  const w=window.open('','_blank'); if(!w) return toast('Permita popups para gerar PDF',true);
  w.document.open();
  w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>'+rep.name+'</title><style>'+css+'</style></head><body>');
  w.document.write('<h1>'+rep.name+'</h1>');
  w.document.write('<p style="color:#999;font-size:12px">'+new Date().toLocaleString('pt-BR')+' · '+rows.length+' registros</p>');
  if(kv) w.document.write('<p><b style="color:'+color+'">Total: '+kv+'</b></p>');
  w.document.write('<table><thead><tr>'+th+'</tr></thead><tbody>'+tb+'</tbody></table>');
  w.document.write('</body></html>');
  w.document.close();
  w.onload=()=>w.print();
}

// ── repPresent ────────────────────────────────────────────────
export function repPresent(i){
  const rep=getRelatoriosSync()[i];if(!rep)return;
  const rows=getReportData(rep);const color=rep.color||'#8B2252';const total=rows.reduce((s,r)=>s+parseFloat(r.total||r.amount||0),0);
  const grpMap={};rows.forEach(r=>{const k=r.unit||r.category||r.status||'Geral';if(!grpMap[k])grpMap[k]={key:k,count:0,total:0};grpMap[k].count++;grpMap[k].total+=parseFloat(r.total||0);});
  const grps=Object.values(grpMap).sort((a,b)=>b.total-a.total).slice(0,8);const maxGrp=Math.max(...grps.map(g=>g.total),1);
  const slides=[
    `<div style="background:linear-gradient(135deg,${color},${color}99);min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;text-align:center;padding:40px;box-sizing:border-box;"><div style="font-size:64px;margin-bottom:20px;">📊</div><h1 style="font-size:clamp(28px,5vw,52px);font-weight:700;margin-bottom:12px;font-family:'Playfair Display',serif;">${rep.name}</h1><p style="font-size:18px;opacity:.85;margin-bottom:8px;">Laços Eternos Floricultura</p><p style="font-size:14px;opacity:.7;">${new Date().toLocaleDateString('pt-BR',{day:'2-digit',month:'long',year:'numeric'})}</p></div>`,
    `<div style="background:#fff;min-height:100vh;padding:60px;box-sizing:border-box;"><h2 style="color:${color};font-family:'Playfair Display',serif;font-size:36px;margin-bottom:32px;">📋 Resumo</h2><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:20px;"><div style="background:${color}15;border-radius:16px;padding:24px;border-left:6px solid ${color};"><div style="font-size:36px;font-weight:700;color:${color};">${rows.length}</div><div style="font-size:14px;color:#666;">Registros</div></div>${total>0?`<div style="background:${color}15;border-radius:16px;padding:24px;border-left:6px solid ${color};"><div style="font-size:36px;font-weight:700;color:${color};">R$ ${total.toFixed(2).replace('.',',')}</div><div style="font-size:14px;color:#666;">Total</div></div>`:''}<div style="background:${color}15;border-radius:16px;padding:24px;border-left:6px solid ${color};"><div style="font-size:36px;font-weight:700;color:${color};">${grps.length}</div><div style="font-size:14px;color:#666;">Grupos</div></div></div></div>`,
    `<div style="background:#F8F4F2;min-height:100vh;padding:60px;box-sizing:border-box;"><h2 style="color:${color};font-family:'Playfair Display',serif;font-size:36px;margin-bottom:32px;">📊 Análise</h2><div style="background:#fff;border-radius:16px;padding:32px;">${grps.length?`<div style="display:flex;gap:12px;align-items:flex-end;height:280px;padding-bottom:24px;">${grps.map(g=>`<div style="display:flex;flex-direction:column;align-items:center;gap:6px;flex:1;"><div style="font-size:11px;font-weight:700;color:${color};">R$ ${(g.total/1000).toFixed(1)}k</div><div style="width:100%;background:${color};border-radius:6px 6px 0 0;height:${Math.round((g.total/maxGrp)*240)}px;"></div><div style="font-size:10px;color:#666;text-align:center;">${g.key.slice(0,10)}</div></div>`).join('')}</div>`:'<p style="color:#999;text-align:center;padding:40px;">Sem dados</p>'}</div></div>`,
    `<div style="background:#fff;min-height:100vh;padding:60px;box-sizing:border-box;"><h2 style="color:${color};font-family:'Playfair Display',serif;font-size:36px;margin-bottom:32px;">🏆 Destaques</h2><div style="display:flex;flex-direction:column;gap:12px;">${grps.slice(0,6).map((g,i)=>`<div style="display:flex;align-items:center;gap:16px;padding:16px 20px;background:${i===0?color+'15':'#F8F4F2'};border-radius:12px;border-left:4px solid ${color};"><div style="font-size:24px;font-weight:700;color:${color};min-width:28px;">${i+1}</div><div style="flex:1;"><div style="font-weight:700;font-size:16px;">${g.key}</div><div style="font-size:13px;color:#666;">${g.count} registros</div></div><div style="font-weight:700;font-size:18px;color:${color};">R$ ${g.total.toFixed(2).replace('.',',')}</div></div>`).join('')}</div></div>`,
    `<div style="background:linear-gradient(135deg,#1A0A10,${color});min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;text-align:center;padding:40px;box-sizing:border-box;"><div style="font-size:64px;margin-bottom:20px;">🌸</div><h1 style="font-size:clamp(24px,4vw,44px);font-weight:700;margin-bottom:12px;font-family:'Playfair Display',serif;">Laços Eternos Floricultura</h1><p style="font-size:14px;opacity:.7;margin-top:16px;">${rep.name} · ${rows.length} registros</p></div>`,
  ];
  window._repSlides=slides;window._repCurrentSlide=0;
  const overlay=document.createElement('div');
  overlay.id='rep-present-overlay';
  overlay.style.cssText='position:fixed;inset:0;z-index:9999;background:#000;display:flex;flex-direction:column;';
  overlay.innerHTML=`<div id="rep-slide-content" style="flex:1;overflow:auto;">${slides[0]}</div>
  <div style="background:#1A0A10;padding:12px 20px;display:flex;align-items:center;justify-content:space-between;color:#fff;font-size:13px;">
    <button onclick="this.closest('#rep-present-overlay').remove()" style="background:rgba(255,255,255,.1);border:none;color:#fff;padding:8px 16px;border-radius:6px;cursor:pointer;">✕ Fechar (Esc)</button>
    <div style="display:flex;align-items:center;gap:12px;">
      <button onclick="repSlideNav(-1)" style="background:rgba(255,255,255,.15);border:none;color:#fff;width:36px;height:36px;border-radius:50%;cursor:pointer;font-size:18px;">‹</button>
      <span id="rep-slide-num">1 / ${slides.length}</span>
      <button onclick="repSlideNav(1)" style="background:rgba(255,255,255,.15);border:none;color:#fff;width:36px;height:36px;border-radius:50%;cursor:pointer;font-size:18px;">›</button>
    </div>
    <button onclick="window.print()" style="background:rgba(255,255,255,.1);border:none;color:#fff;padding:8px 16px;border-radius:6px;cursor:pointer;">🖨️ Imprimir</button>
  </div>`;
  document.body.appendChild(overlay);
  document.addEventListener('keydown',function repKey(e){if(!document.getElementById('rep-present-overlay')){document.removeEventListener('keydown',repKey);return;}if(e.key==='ArrowRight'||e.key==='ArrowDown')repSlideNav(1);if(e.key==='ArrowLeft'||e.key==='ArrowUp')repSlideNav(-1);if(e.key==='Escape')document.getElementById('rep-present-overlay')?.remove();});
}

// ── repSlideNav ───────────────────────────────────────────────
export function repSlideNav(dir){
  const slides=window._repSlides||[];const n=slides.length;
  window._repCurrentSlide=Math.max(0,Math.min(n-1,(window._repCurrentSlide||0)+dir));
  const c=document.getElementById('rep-slide-content');const num=document.getElementById('rep-slide-num');
  if(c)c.innerHTML=slides[window._repCurrentSlide];if(num)num.textContent=`${window._repCurrentSlide+1} / ${n}`;
}

// ── Sync exports ────────────────────────────────────────────
export { getRelatoriosSync, saveRelatoriosSync };

// ── Window registrations for inline onclick handlers ─────────
window.repNew = repNew;
window.repEdit = repEdit;
window.repView = repView;
window.repToggleField = repToggleField;
window.repAddFilter = repAddFilter;
window.repRemoveFilter = repRemoveFilter;
window.repUpdateFilter = repUpdateFilter;
window.repDuplicate = repDuplicate;
window.repDelete = repDelete;
window.repSave = repSave;
window.repExportCSV = repExportCSV;
window.repExportPDF = repExportPDF;
window.repPresent = repPresent;
window.repSlideNav = repSlideNav;

// ── RENDERRELATORIOS (principal) ─────────────────────────────
window.abrirPrioDescarte = () => import('./relatorioMetas.js').then(m => m.abrirRelatorioExtra('prioridades', () => { S._modal = ''; import('../main.js').then(x => x.render()); }));
export function renderRelatorios(){
  const period = S._relPeriod||'mes';
  const unit   = S._relUnit||'';
  if (['montagens','clientes','porColaborador'].includes(S._relTab)) S._relTab = 'geral';
  if (S._relTab === 'reentregas') { S._relTab = 'entregadores'; S._relEntregSub = 'reentregas'; }
  const tab    = S._relTab||'geral';
  const now    = new Date();

  // ── CARGA SOB DEMANDA DE PEDIDOS DO PERIODO ─────────────────
  // FIX (19/05/2026): cache global so carregava 150 pedidos, entao
  // relatorios de periodos longos (Dia das Maes, mes) ficavam truncados.
  // Marcia consultou 01-18/05: relatorio mostrava R$ 25.680 (150 pedidos)
  // quando o real era R$ 100.364 (604 pedidos validos).
  // Solucao: relatorio dispara fetch de TODOS os pedidos do range
  // direto do servidor (GET /orders?from=...&to=...&limit=5000) e
  // mescla no S.orders local.
  (function _fetchRelOrders() {
    // Calcula range em YYYY-MM-DD conforme period selecionado
    const _hojeMan = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
    let from = '', to = '';
    if (period === 'hoje') { from = _hojeMan; to = _hojeMan; }
    else if (period === 'ontem') { const _ontemMan = new Date(Date.now()-86400000).toLocaleDateString('en-CA',{timeZone:'America/Manaus'}); from = _ontemMan; to = _ontemMan; }
    else if (period === 'semana') {
      const d = new Date(); d.setDate(d.getDate() - 7);
      from = d.toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
      to = _hojeMan;
    } else if (period === 'mes') {
      const d = new Date();
      from = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-01`;
      to = _hojeMan;
    } else if (period === 'mes_ant') {
      const d = new Date();
      const mAnt = d.getMonth() === 0 ? 11 : d.getMonth() - 1;
      const yAnt = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
      from = `${yAnt}-${String(mAnt+1).padStart(2,'0')}-01`;
      const last = new Date(yAnt, mAnt+1, 0).getDate();
      to = `${yAnt}-${String(mAnt+1).padStart(2,'0')}-${String(last).padStart(2,'0')}`;
    } else if (period === 'custom') {
      from = (S._relDate1||'').slice(0,10);
      to   = (S._relDate2||'').slice(0,10);
    }
    if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return;
    const key = `${from}|${to}|${unit||'all'}`;
    // Marcia (27/mai/2026): flicker corrigido — separa "fetched" de "fetching"
    if (S._relOrdersFetchedKey === key) return;     // ja carregado pra este range
    if (S._relOrdersFetchingKey === key) return;    // ja esta carregando
    S._relOrdersFetchingKey = key;
    // Dispara fetch e mescla
    GET(`/orders?from=${from}&to=${to}&limit=5000`).then(arr => {
      if (Array.isArray(arr) && arr.length) {
        const byId = new Map();
        for (const o of (S.orders || [])) { if (o && o._id) byId.set(String(o._id), o); }
        for (const o of arr) {
          if (!o || !o._id) continue;
          const id = String(o._id);
          if (!byId.has(id)) { byId.set(id, o); }
          else byId.set(id, { ...byId.get(id), ...o });
        }
        S.orders = [...byId.values()];
      }
      S._relOrdersFetchedKey = key;
      S._relOrdersFetchingKey = null;
      import('../main.js').then(m => m.render()).catch(()=>{});
    }).catch(() => {
      S._relOrdersFetchingKey = null;
    });
  })();
  // Estado de loading desta chamada — usado nos KPIs pra evitar o flicker
  // de valor parcial. Os cards mostram skeleton enquanto carrega.
  const _relFetchKey = `${(() => {
    const h = new Date().toLocaleDateString('en-CA',{timeZone:'America/Manaus'});
    if (period === 'hoje') return h+'|'+h;
    if (period === 'ontem') { const y = new Date(Date.now()-86400000).toLocaleDateString('en-CA',{timeZone:'America/Manaus'}); return y+'|'+y; }
    if (period === 'semana') { const d = new Date(); d.setDate(d.getDate()-7); return d.toLocaleDateString('en-CA',{timeZone:'America/Manaus'})+'|'+h; }
    if (period === 'mes') { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-01|${h}`; }
    if (period === 'mes_ant') { const d = new Date(); const mA = d.getMonth()===0?11:d.getMonth()-1; const yA = d.getMonth()===0?d.getFullYear()-1:d.getFullYear(); const ult = new Date(yA, mA+1, 0).getDate(); return `${yA}-${String(mA+1).padStart(2,'0')}-01|${yA}-${String(mA+1).padStart(2,'0')}-${String(ult).padStart(2,'0')}`; }
    if (period === 'custom') return `${(S._relDate1||'').slice(0,10)}|${(S._relDate2||'').slice(0,10)}`;
    return '';
  })()}|${unit||'all'}`;
  // Esta carregando se: ja existe a chave fetching E ainda nao carregou a chave
  const _relLoading = (S._relOrdersFetchingKey === _relFetchKey && S._relOrdersFetchedKey !== _relFetchKey)
                   || (_relFetchKey && S._relOrdersFetchedKey !== _relFetchKey && period !== 'todos');


  // Filtro por datas especificas (data inicial + data final)
  // Quando period==='custom', usa S._relDate1 e S._relDate2 (formato YYYY-MM-DD).
  // Qualquer data ausente e tratada como "sem limite" daquele lado.
  const dt1Str = S._relDate1 || '';
  const dt2Str = S._relDate2 || '';

  // Helper: data em Manaus YYYY-MM-DD (TZ-safe, alinhado com modulo Pedidos)
  // FIX: date-only strings (YYYY-MM-DD) ja vem corretos — nao converte TZ
  // (evita bug de mostrar dia anterior).
  const _dManaus = (ts) => {
    if (!ts) return '';
    const s = String(ts).trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return s.slice(0,10);
    return ymdManaus(ts);
  };
  // Calculados UMA vez por render (antes era a cada pedido).
  const _hojeYmd = ymdManaus(now);
  const _ontemYmd = ymdManaus(Date.now() - 86400000);
  const inPeriod = d=>{
    const dt=new Date(d);
    if(isNaN(dt.getTime())) return false;
    // 'hoje' = mesma data Manaus (UTC-4). Antes usava toDateString() do
    // browser, que falhava se browser nao estivesse na TZ de Manaus —
    // pedidos feitos a noite em Manaus podiam cair em dias diferentes
    // entre Pedidos e Relatorio.
    if(period==='hoje') return _dManaus(dt) === _hojeYmd;
    if(period==='ontem') return _dManaus(dt) === _ontemYmd;
    if(period==='semana'){const w=new Date(now);w.setDate(now.getDate()-7);return dt>=w;}
    // Marcia (06/jun/2026 pre Namorados): periodo 'mes' / 'mes_ant'
    // agora usa Manaus TZ via _dManaus. Antes usava dt.getMonth()/
    // getFullYear() (browser TZ) — pedidos da virada do mes em
    // Manaus podiam cair no bucket errado se o browser estava em
    // outra TZ. Agora compara prefixo YYYY-MM.
    if(period==='mes') {
      const ymNow = _dManaus(now).slice(0,7);
      return _dManaus(dt).slice(0,7) === ymNow;
    }
    if(period==='mes_ant'){
      const ymNow = _dManaus(now);
      const [yN, mN] = ymNow.split('-').map(Number);
      const mAnt = mN === 1 ? 12 : mN - 1;
      const yAnt = mN === 1 ? yN - 1 : yN;
      const ymAnt = `${yAnt}-${String(mAnt).padStart(2,'0')}`;
      return _dManaus(dt).slice(0,7) === ymAnt;
    }
    if(period==='custom'){
      // Datas sao YYYY-MM-DD — monta inicio do dia (00:00) e fim do dia (23:59:59)
      if (dt1Str) {
        const ini = new Date(dt1Str + 'T00:00:00');
        if (dt < ini) return false;
      }
      if (dt2Str) {
        const fim = new Date(dt2Str + 'T23:59:59.999');
        if (dt > fim) return false;
      }
      return true;
    }
    return true;
  };

  // Marcia (06/jun/2026): filtro de unidade agora segue o CANAL DE
  // VENDA (helper unidadeDeVenda), nao mais a unidade operacional.
  const base = unit
    ? S.orders.filter(o => unidadeDeVenda(o) === unit)
    : S.orders;
  // Marcia (out/2026): a VENDA entra no período pelo dia em que o PAGAMENTO
  // foi APROVADO (paymentApprovedAt). Pedidos não-pagos seguem pela data de
  // lançamento (createdAt). Fallback p/ createdAt em aprovações antigas.
  const _dataVenda = (o) => (isVendaRealizada(o) ? (o.paymentApprovedAt || o.createdAt) : o.createdAt);
  const filtered = base.filter(o => inPeriod(_dataVenda(o)));
  // RELATORIOS DE VENDAS = pedidos validos (nao-cancelados) com pagamento
  // CONFIRMADO. Pedidos com paymentStatus 'Aguardando Pagamento' /
  // 'Aguardando Comprovante' NAO entram no faturamento ate confirmar.
  // Status considerados confirmados:
  //   'Aprovado', 'Pago', 'Pago na Entrega', 'Recebido'
  // Marcia (30/jul/2026): regra ESTRITA — só conta venda com pagamento
  // explicitamente válido (Aprovado/Pago/Pago na Entrega/Recebido).
  // Pagamento em branco ou "Ag. Pagamento na Entrega" NÃO contam, mesmo
  // entregue. Fonte única: utils/sales.js.
  const _ehVendaValida = (o) => isVendaRealizada(o);
  const validos = filtered.filter(_ehVendaValida);
  const entregues=filtered.filter(o=>o.status==='Entregue');
  const fat     = validos.reduce((s,o)=>s+(o.total||0),0);
  const ticket  = validos.length ? fat/validos.length : 0;
  const acts    = getActivities().filter(a=>inPeriod(a.date));

  // Produtos
  const byProd={};
  validos.forEach(o=>(o.items||[]).forEach(i=>{
    const n=nomeUnico(i.name);
    if(!byProd[n])byProd[n]={qty:0,rev:0};
    byProd[n].qty+=i.qty||1;
    byProd[n].rev+=(i.totalPrice||i.unitPrice*(i.qty||1)||0);
  }));
  const prodList=Object.entries(byProd).sort((a,b)=>b[1].rev-a[1].rev);
  const maxRev=prodList[0]?.[1]?.rev||1;

  // Por usuario (colaboradores nao-Entregadores) — comissões calculadas sobre o período
  const colabsAll = getColabs().filter(c=>c.active!==false);
  const selColab  = S._relColab||'';
  const [_relFrom, _relTo] = _relRangeYmd(period, dt1Str, dt2Str);
  // Só busca comissão nas abas que mostram (Usuários / Entregadores).
  const _comRel = (tab === 'usuarios' || tab === 'entregadores') ? comissoesDoPeriodo(_relFrom, _relTo) : { lista: null };
  const colabsUsr = colabsAll
    .filter(c=>c.cargo!=='Entregador')
    .filter(c=>!selColab || String(c.id||'')===selColab || String(c.backendId||'')===selColab || (c.email||'')===selColab);
  const byUser = colabsUsr.map(c=>{
    // Out/2026: comissão e contagens pela FUNÇÃO ÚNICA (backend), igual ao RH.
    const st = statsDeItem(daColab(_comRel.lista, c));
    return {
      colab:c,
      name:c.name, role:c.cargo||'—', email:c.email||'',
      ...st
    };
  });
  // Fallback: incluir atividades de usuários não cadastrados como colaboradores
  const knownKeys = new Set();
  colabsAll.forEach(c=>{
    if(c.id) knownKeys.add(String(c.id));
    if(c.backendId) knownKeys.add(String(c.backendId));
    if(c.email) knownKeys.add((c.email||'').toLowerCase());
    if(c.name)  knownKeys.add((c.name ||'').toLowerCase());
  });
  const orphanMap={};
  // Pedidos cancelados nao contam (mesmo no fallback orphan)
  const cancelledIdsRel = new Set(
    (S.orders||[]).filter(o => o.status === 'Cancelado').map(o => String(o._id))
  );
  acts.forEach(a=>{
    if (a.orderId && cancelledIdsRel.has(String(a.orderId))) return;
    const k1 = a.userId   ? String(a.userId)            : '';
    const k2 = a.userEmail? (a.userEmail||'').toLowerCase() : '';
    const k3 = a.userName ? (a.userName ||'').toLowerCase() : '';
    if((k1 && knownKeys.has(k1))||(k2 && knownKeys.has(k2))||(k3 && knownKeys.has(k3))) return;
    const key = k1||k2||k3||'—';
    if(!orphanMap[key]) orphanMap[key]={name:a.userName||'Sem cadastro',role:a.userRole||'—',email:a.userEmail||'',vendas:0,fatVendas:0,comissaoVenda:0,montagens:0,comissaoMontagem:0,expedicoes:0,comissaoExpedicao:0,comissaoTotal:0,colab:null};
    if(a.type==='venda'){ orphanMap[key].vendas++; orphanMap[key].fatVendas+=(a.total||0); }
    if(a.type==='montagem') orphanMap[key].montagens++;
    if(a.type==='expedicao') orphanMap[key].expedicoes++;
  });
  if(!selColab) Object.values(orphanMap).forEach(o=>byUser.push(o));

  // Por entregador — usa a TAXA REAL APLICADA em cada pedido (auditoria)
  // v2: identifica o entregador por driverColabId/expedidorId/driverName
  // (qualquer um) — pedidos antigos so tem driverName, novos tem ID.
  // FIX: pra contar ENTREGAS POR DIA, usamos data de QUANDO foi entregue.
  // Cascata: deliveredAt (definida na confirmacao) → updatedAt (ultima
  // modificacao, geralmente quando virou Entregue) → createdAt (legado).
  // Antes caia no createdAt como fallback: pedidos antigos entregues
  // hoje nao apareciam. Agora updatedAt cobre 99% dos casos legados.
  const entreguesPorData = base.filter(o => {
    if (o.status !== 'Entregue') return false;
    if (entregaFutura(o)) return false; // dia no futuro não conta
    const dataRef = dataEntregaRef(o);  // deliveredAt → agendada(Manaus) → createdAt
    return inPeriod(dataRef);
  });
  const byDriver={};
  const entregadoresAtivos = getColabs().filter(c => c.cargo === 'Entregador' && c.active !== false);
  entregadoresAtivos.forEach(c => {
    const key = (c.name||'').trim();
    if (key) byDriver[key] = { entregas:0, total:0, ganho:0,
      valorPorEntrega: c.metas?.valorEntrega || 0,
      colabId: c._id || c.id,
      _idsAceitos: new Set([c._id, c.id, c.backendId, (c.email||'').toLowerCase(), (c.name||'').toLowerCase()].filter(Boolean).map(String)),
      _kind: 'delivery',
    };
  });
  entreguesPorData.forEach(o=>{
    const appliedFee = (typeof o.assignedDeliveryFee === 'number') ? o.assignedDeliveryFee
                     : (typeof o.deliveryFee === 'number' ? o.deliveryFee : 0);

    // Detecta tipo: Retirada/Balcão NÃO têm entregador por natureza —
    // foram retirados pelo cliente na loja. Antes caiam em 'Sem entregador'
    // (errado). Agora vão pra categoria propria de retiradas.
    const tipo = String(o.type || o.tipo || '').toLowerCase();
    const ehRetiradaOuBalcao = tipo === 'retirada' || tipo === 'balcao' || tipo === 'balcão' || tipo.includes('retir') || tipo.includes('balc');
    if (ehRetiradaOuBalcao) {
      // Identifica unidade pra agrupar Balcão/Retirada por LOJA.
      // pickupUnit pode vir como 'cdle', 'novo_aleixo', 'allegro', etc.
      const pu = String(o.pickupUnit || o.saleUnit || o.unit || o.unidade || '').toLowerCase();
      let loja = 'Loja não identificada';
      if (pu.includes('cdle') || pu.includes('distribui')) loja = 'CDLE';
      else if (pu.includes('aleixo')) loja = 'Novo Aleixo';
      else if (pu.includes('allegro')) loja = 'Allegro Mall';
      else if (pu.includes('ecomm')) loja = 'E-commerce';
      else if (pu) loja = pu.toUpperCase();

      const ehBalcao = tipo.includes('balc');
      const emoji = ehBalcao ? '🏪' : '📦';
      const kind  = ehBalcao ? 'Balcão' : 'Retirada na loja';
      const label = `${emoji} ${kind} — ${loja}`;
      if (!byDriver[label]) byDriver[label] = {
        entregas:0, total:0, ganho:0, valorPorEntrega:0,
        colabId:null, _idsAceitos:new Set(),
        _kind: 'pickup', // marca pra separar na aba
        _loja: loja, _tipo: ehBalcao ? 'balcao' : 'retirada',
      };
      byDriver[label].entregas++;
      byDriver[label].total += (o.total||0);
      return;
    }

    // Pedido é DELIVERY — identifica o entregador REAL. assignedDriverName
    // (só ATRIBUÍDO) entra apenas quando não há entregador real gravado —
    // senão um pedido atribuído a X mas entregue por Y creditava X.
    const _temDriverReal = !!(o.driverId || o.driverColabId || o.driverBackendId || o.driverEmail || o.driverName);
    const candidates = [
      o.driverId,
      o.driverColabId,
      o.driverBackendId,
      o.driverEmail && o.driverEmail.toLowerCase(),
      o.expedidorId,
      o.expedidorEmail && o.expedidorEmail.toLowerCase(),
      (o.driverName||'').toLowerCase(),
      ...(_temDriverReal ? [] : [(o.assignedDriverName||'').toLowerCase()]),
    ].filter(Boolean).map(String);
    let key = null;
    for (const k of Object.keys(byDriver)) {
      const aceitos = byDriver[k]._idsAceitos;
      if (candidates.some(c => aceitos.has(c))) { key = k; break; }
    }
    // Fallback: usa driverName mesmo se o entregador nao esta ativo no cadastro
    if (!key) {
      const d = (o.driverName||'').trim() || (o.assignedDriverName||'').trim();
      if (!d) {
        if (!byDriver['🚚 Sem entregador (delivery)']) byDriver['🚚 Sem entregador (delivery)'] = { entregas:0, total:0, ganho:0, valorPorEntrega:0, colabId:null, _idsAceitos:new Set(), _kind:'delivery' };
        key = '🚚 Sem entregador (delivery)';
      } else {
        if (!byDriver[d]) byDriver[d] = { entregas:0, total:0, ganho:0, valorPorEntrega:0, colabId:null, _idsAceitos:new Set([d.toLowerCase()]), _kind:'delivery' };
        key = d;
      }
    }
    byDriver[key].entregas++;
    byDriver[key].total += (o.total||0);
    byDriver[key].ganho += appliedFee;
  });
  // Out/2026: o GANHO do entregador vem da função única (taxa de cada pedido
  // + reentregas), nunca da soma local. Sem cadastro → sem comissão.
  for (const v of Object.values(byDriver)) {
    if (v._kind !== 'delivery') continue;
    const col = v.colabId ? entregadoresAtivos.find(c => (c._id || c.id) === v.colabId) : null;
    const it = col ? daColab(_comRel.lista, col) : null;
    v.ganho = it ? (it.porTipo.entrega.comissao + it.porTipo.reentrega.comissao) / 100 : 0;
  }

  // Por pgto
  const byPay={};
  validos.forEach(o=>somarPorForma(byPay,o)); // múltiplo dividido nas formas (Marcia 02/dez)

  // Por canal de venda (origem do pedido — WhatsApp/Balcao/iFood/E-commerce)
  const byCanalView = {};
  validos.forEach(o => {
    const c = _canalDeVenda(o);
    if (!byCanalView[c.label]) byCanalView[c.label] = { qty:0, total:0 };
    byCanalView[c.label].qty++;
    byCanalView[c.label].total += (o.total||0);
  });

  // Por unidade
  const byUnit={};
  validos.forEach(o=>{
    const u=(o.source==='E-commerce'||(o.source||'').toLowerCase().includes('ecomm'))?'E-commerce':(o.unit||'—');
    if(!byUnit[u])byUnit[u]={qty:0,total:0};
    byUnit[u].qty++;byUnit[u].total+=(o.total||0);
  });

  const periodLabel = period === 'custom'
    ? (dt1Str && dt2Str ? `${dt1Str.split('-').reverse().join('/')} – ${dt2Str.split('-').reverse().join('/')}`
       : dt1Str          ? `A partir de ${dt1Str.split('-').reverse().join('/')}`
       : dt2Str          ? `Até ${dt2Str.split('-').reverse().join('/')}`
       : 'Período personalizado')
    : ({hoje:'Hoje',ontem:'Ontem',semana:'Semana',mes:'Este Mês',mes_ant:'Mês Anterior',todos:'Todo o Período'}[period]||'');

  // ── PERIODO ANTERIOR pra comparativo ─────────────────────────
  // Calcula o range equivalente "uma janela antes": para hoje, ontem;
  // para semana, semana anterior; para mês, mês anterior; etc.
  const _calcPrevRange = () => {
    const today = new Date(now);
    today.setHours(0,0,0,0);
    if (period === 'hoje') {
      const y = new Date(today); y.setDate(today.getDate()-1);
      const ini = new Date(y); ini.setHours(0,0,0,0);
      const fim = new Date(y); fim.setHours(23,59,59,999);
      return { ini, fim, label: 'Ontem' };
    }
    if (period === 'semana') {
      const ini = new Date(today); ini.setDate(today.getDate()-14);
      const fim = new Date(today); fim.setDate(today.getDate()-7); fim.setHours(23,59,59,999);
      return { ini, fim, label: 'Semana anterior' };
    }
    if (period === 'mes') {
      const m = now.getMonth()===0 ? 11 : now.getMonth()-1;
      const y = now.getMonth()===0 ? now.getFullYear()-1 : now.getFullYear();
      const ini = new Date(y, m, 1, 0,0,0,0);
      const fim = new Date(y, m+1, 0, 23,59,59,999);
      return { ini, fim, label: 'Mês anterior' };
    }
    if (period === 'mes_ant') {
      const m = now.getMonth()<=1 ? (now.getMonth()===0?10:11) : now.getMonth()-2;
      const y = now.getMonth()<=1 ? now.getFullYear()-1 : now.getFullYear();
      const ini = new Date(y, m, 1, 0,0,0,0);
      const fim = new Date(y, m+1, 0, 23,59,59,999);
      return { ini, fim, label: 'Dois meses atrás' };
    }
    if (period === 'custom' && dt1Str && dt2Str) {
      const d1 = new Date(dt1Str + 'T00:00:00');
      const d2 = new Date(dt2Str + 'T23:59:59.999');
      const diasDur = Math.max(1, Math.round((d2-d1)/86400000));
      const ini = new Date(d1); ini.setDate(d1.getDate()-diasDur);
      const fim = new Date(d1); fim.setMilliseconds(-1);
      return { ini, fim, label: `${diasDur} dias antes` };
    }
    return null; // 'todos' não tem comparativo
  };
  const prevRange = _calcPrevRange();
  const prevValidos = prevRange
    ? base.filter(o => {
        const d = new Date(o.createdAt);
        return !isNaN(d.getTime()) && d >= prevRange.ini && d <= prevRange.fim && _ehVendaValida(o);
      })
    : []; // usado na aba Vendas por Unidade (a aba Geral tem comparativo próprio)

  // 💡 Leitura (Produtos / Vendas por Unidade): período anterior com a MESMA
  // regra da aba Geral — mesmos dias do período anterior, venda pela data de
  // aprovação do pagamento, pedidos do período anterior carregados sob demanda.
  const _leitPrev = (tab === 'produtos' || tab === 'vendasUnidade') ? (() => {
    const ymdV = (o) => _dManaus(_dataVenda(o));
    const F = _gFaixasPeriodo(period, dt1Str, dt2Str, validos, ymdV);
    const carregando = _relLoading ? true : _gGarantePrev(F.prev, unit);
    const prevV = F.prev
      ? base.filter(o => { if (!isVendaRealizada(o)) return false; const d = ymdV(o); return d && d >= F.prev[0] && d <= F.prev[1]; })
      : [];
    return { prev: F.prev, prevTxt: F.prev ? F.prevLabel : '', carregando, temPrev: !!F.prev && !carregando, prevValidos: prevV };
  })() : null;

  const tabBtn=(k,l)=>`<button class="tab ${tab===k?'active':''}" data-rel-tab="${k}">${l}</button>`;

  return`
${['administrador','gerente'].includes(String(S.user?.role||'').toLowerCase()) || ['admin','administrador','gerente'].includes(String(S.user?.cargo||'').toLowerCase()) ? `<div style="display:flex;justify-content:flex-end;margin-bottom:10px;"><button type="button" class="btn btn-ghost btn-sm" onclick="window.abrirPrioDescarte()">🌸 Prioridades × descarte</button></div>` : ''}
<!-- Filtros -->
<div class="card" style="margin-bottom:14px;">
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
    <div style="display:flex;gap:3px;">
      ${[{k:'hoje',l:'Hoje'},{k:'ontem',l:'Ontem'},{k:'semana',l:'Semana'},{k:'mes',l:'Este Mês'},{k:'mes_ant',l:'Mês Ant.'},{k:'todos',l:'Todos'}].map(p=>`
      <button class="btn btn-sm ${period===p.k?'btn-primary':'btn-ghost'}" data-rel-period="${p.k}">${p.l}</button>`).join('')}
      <button class="btn btn-sm ${period==='custom'?'btn-primary':'btn-ghost'}" data-rel-period="custom">📅 Por Datas</button>
    </div>
    ${(( S.user?.role==='Administrador'||S.user?.cargo==='admin')||S.user.role==='Gerente')?`
    <select class="fi" id="rel-unit-filter" style="width:auto;">
      <option value="">Todas as unidades</option>
      <option value="Loja Novo Aleixo" ${unit==='Loja Novo Aleixo'?'selected':''}>N. Aleixo</option>
      <option value="Loja Allegro Mall" ${unit==='Loja Allegro Mall'?'selected':''}>Allegro</option>
      <option value="CDLE" ${unit==='CDLE'?'selected':''}>CDLE</option>
      <option value="E-commerce" ${unit==='E-commerce'?'selected':''}>Site</option>
    </select>`:''}
    <button class="btn btn-primary btn-sm" id="btn-rel-recibo" title="Recibo detalhado pronto pra imprimir (com lista de vendas individuais)" style="font-weight:800;">📄 Imprimir Recibo Detalhado</button>
  </div>

  ${period==='custom' ? `
  <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:10px;padding:10px 12px;background:linear-gradient(135deg,#FDF2F8,#FCE7F3);border:1px solid #F9A8D4;border-radius:8px;">
    <span style="font-size:12px;font-weight:700;color:#9D174D;">📅 Consulta por datas específicas:</span>
    <div class="fg" style="margin:0;">
      <label class="fl" style="font-size:10px;margin-bottom:2px;">Data inicial</label>
      <input type="date" class="fi" id="rel-date-1" value="${dt1Str}" style="width:auto;min-width:150px;"/>
    </div>
    <div class="fg" style="margin:0;">
      <label class="fl" style="font-size:10px;margin-bottom:2px;">Data final</label>
      <input type="date" class="fi" id="rel-date-2" value="${dt2Str}" style="width:auto;min-width:150px;"/>
    </div>
    ${(dt1Str||dt2Str) ? `<button class="btn btn-ghost btn-sm" id="rel-date-clear" style="color:var(--red);">🗑️ Limpar</button>` : ''}
    <span style="font-size:11px;color:var(--muted);font-style:italic;">Aplica a todas as abas de relatório (vendas, produtos, entregadores, etc.)</span>
  </div>` : ''}
</div>

<!-- KPIs -->
${_relLoading ? `
<div style="background:#FEF3C7;border:1px solid #FCD34D;color:#92400E;padding:8px 14px;border-radius:8px;margin-bottom:8px;font-size:12px;font-weight:600;display:flex;align-items:center;gap:8px;">
  <span class="spin" style="display:inline-block;width:14px;height:14px;border:2px solid #FCD34D;border-top-color:#92400E;border-radius:50%;animation:spin .8s linear infinite;"></span>
  Carregando todos os pedidos do periodo... aguarde alguns segundos.
</div>
<style>@keyframes spin{to{transform:rotate(360deg)}}</style>
` : ''}
<div class="g4" style="margin-bottom:14px;${_relLoading ? 'opacity:.5;pointer-events:none;filter:blur(.5px);' : ''}">
  <div class="mc rose"><div class="mc-label">Pedidos</div><div class="mc-val">${_relLoading ? '...' : filtered.length}</div><div class="mc-sub">${_relLoading ? '' : validos.length+' válidos'}</div></div>
  <div class="mc leaf"><div class="mc-label">Faturamento</div><div class="mc-val">${_relLoading ? '...' : $c(fat)}</div><div class="mc-sub">${periodLabel}</div></div>
  <div class="mc gold"><div class="mc-label">Ticket Médio</div><div class="mc-val">${_relLoading ? '...' : $c(ticket)}</div></div>
  <div class="mc purple"><div class="mc-label">Entregues</div><div class="mc-val">${_relLoading ? '...' : entregues.length}</div></div>
</div>

<!-- Tabs de relatorio -->
<div class="tabs" style="margin-bottom:14px;">
  ${tabBtn('geral','📊 Geral')}
  ${(S.user?.cargo==='admin'||S.user?.role==='Administrador'||S.user?.role==='Gerente'||S.user?.cargo==='gerente') ? tabBtn('evolucao','📈 Evolução e Projeção') : ''}
  ${tabBtn('usuarios','👩‍💼 Por Usuário')}
  ${tabBtn('entregadores','🚚 Entregadores')}
  ${tabBtn('produtos','🌹 Produtos')}
  ${tabBtn('vendas','💰 Vendas Detail')}
  ${tabBtn('vendasUnidade','🏪 Vendas por Unidade')}
  ${tabBtn('caixa','💵 Caixa Completo')}
  ${(S.user?.cargo==='admin'||S.user?.role==='Administrador'||(S.user?.modulos&&S.user.modulos.reportsOperacao===true))?tabBtn('operacao','⏰ Operação'):''}
  ${(S.user?.cargo==='admin'||S.user?.role==='Administrador'||S.user?.role==='Gerente'||S.user?.cargo==='gerente') ? tabBtn('picos','📈 Picos de horário') : ''}
  ${tabBtn('altademanda','💐 Alta Demanda')}
  ${tabBtn('chaoDatas','🌹 Chão de Datas Comemorativas')}
  ${(S.user?.cargo==='admin'||S.user?.role==='Administrador'||S.user?.role==='Gerente'||S.user?.cargo==='gerente') ? tabBtn('acessosOffHours','🌙 Acessos Fora do Horário') : ''}
  ${tabBtn('custom','📋 Meus Relatórios')}
</div>


<!-- TAB: GERAL — resumo visual do período (Marcia 02/dez) -->
${tab==='geral' ? _renderGeralResumo({ base, filtered, validos, byPay, period, dt1Str, dt2Str, unit, periodLabel, dataVenda: _dataVenda, dManaus: _dManaus, loading: _relLoading }) : ''}

<!-- TAB: POR USUARIO / COLABORADORES -->
${tab==='usuarios'?(()=>{
  const subTab = S._relUsuariosSub || 'resumo'; // resumo | detalhe
  const subBtn = (k, label) => `<button type="button" class="tab ${subTab===k?'active':''}" data-rel-usuarios-sub="${k}" style="font-size:12px;">${label}</button>`;

  // ── 💡 Leitura da equipe (Marcia 02/dez) — mesma fonte das comissões ──
  const _leituraUsu = (() => {
    if (subTab !== 'resumo' || _relLoading || !_comRel.lista) return '';
    const vend = byUser.filter(u => (Number(u.vendas) || 0) > 0);
    if (!vend.length) return '';
    const totFat = vend.reduce((s, u) => s + (Number(u.fatVendas) || 0), 0);
    const totN = vend.reduce((s, u) => s + (Number(u.vendas) || 0), 0);
    const tk = (u) => u.vendas ? (Number(u.fatVendas) || 0) / u.vendas : 0;
    const F = _gFaixasPeriodo(period, dt1Str, dt2Str, validos, o => _dManaus(_dataVenda(o)));
    const comPrev = F.prev ? comissoesDoPeriodo(F.prev[0], F.prev[1]) : null;
    const listaPrev = comPrev && Array.isArray(comPrev.lista) ? comPrev.lista : null;
    const temPrev = !!listaPrev;
    const prevTxt = F.prev ? F.prevLabel : '';
    const antDe = (u) => {
      if (!temPrev) return 0;
      const it = u.colab ? daColab(listaPrev, u.colab)
        : listaPrev.find(l => String(l.nome || '').toLowerCase() === String(u.name || '').toLowerCase());
      return Number(statsDeItem(it).fatVendas) || 0;
    };
    const fr = [];
    const ord = [...vend].sort((a, b) => (b.fatVendas || 0) - (a.fatVendas || 0));
    const top = ord[0];
    const share = totFat > 0 ? (top.fatVendas || 0) / totFat * 100 : 0;
    fr.push(`🏆 <b>${esc(top.name)}</b> lidera em vendas: <b>${$c(top.fatVendas || 0)}</b> em ${top.vendas} venda(s)${vend.length >= 2 ? ` — ${_gPct(share, 0)} do total vendido pela equipe (${$c(totFat)})` : ''}.${vend.length >= 3 && share >= 50 ? ' Concentração alta em uma pessoa só.' : ''}`);
    if (temPrev) {
      const linhas = byUser.map(u => ({ u, a: Number(u.fatVendas) || 0, b: antDe(u) })).filter(x => x.a > 0 || x.b > 0);
      const totAnt = linhas.reduce((s, x) => s + x.b, 0);
      if (totAnt > 0 && !selColab) {
        const d = (totFat - totAnt) / totAnt * 100;
        fr.push(`${d >= 0 ? '📈' : '📉'} A equipe vendeu <b>${$c(totFat)}</b> (${totN} vendas) contra ${$c(totAnt)} em ${esc(prevTxt)} — ${d >= 0 ? 'alta' : 'queda'} de ${_gPct(Math.abs(d), 0)}.`);
      }
      const lim = Math.max(totFat, totAnt) * 0.05;
      const ds = linhas.filter(x => Math.max(x.a, x.b) >= lim).map(x => ({ ...x, d: x.a - x.b, p: x.b > 0 ? (x.a - x.b) / x.b * 100 : null }));
      const sobe = ds.filter(x => x.d > 0 && (x.p == null || x.p >= 5)).sort((a, b) => b.d - a.d)[0];
      const desce = ds.filter(x => x.d < 0 && x.p != null && x.p <= -5).sort((a, b) => a.d - b.d)[0];
      if (sobe) fr.push(`🚀 Quem mais cresceu: <b>${esc(sobe.u.name)}</b> — ${$c(sobe.a)} contra ${$c(sobe.b)} em ${esc(prevTxt)} (+${$c(sobe.d)}${sobe.p != null ? `, +${_gPct(sobe.p, 0)}` : ''}).`);
      if (desce) fr.push(`⚠️ Quem mais caiu: <b>${esc(desce.u.name)}</b> — ${$c(desce.a)} contra ${$c(desce.b)} em ${esc(prevTxt)} (−${$c(-desce.d)}, −${_gPct(Math.abs(desce.p), 0)}). Vale entender o motivo.`);
    }
    const elig = vend.filter(u => u.vendas >= 5);
    const tkEq = totN ? totFat / totN : 0;
    if (elig.length >= 2) {
      const hi = [...elig].sort((a, b) => tk(b) - tk(a))[0];
      fr.push(`🧾 Maior ticket médio: <b>${esc(hi.name)}</b> com ${$c(tk(hi))} por venda (média da equipe ${$c(tkEq)}).`);
    }
    // Adicionais por vendedora — pedidos válidos do período em que ela é a vendedora
    // (mesma regra de atribuição do colabStats: vendedor*, senão quem criou).
    const isAd = makeIsAdicional(S.products);
    const ehDela = (c, o) => _isMine(c, o.vendedorId, o.vendedorEmail, o.vendedorNome)
      || (!o.vendedorId && _isMine(c, o.createdById, o.createdByEmail, o.createdByName, o.criadoPorId, o.criadoPorEmail, o.criadoPorNome, o.createdBy, o.criadoPor));
    const temAd = (o) => (Array.isArray(o.items) ? o.items : []).some(i => isAd(i));
    const comItens = validos.filter(o => Array.isArray(o.items) && o.items.length);
    const pctEq = comItens.length ? comItens.filter(temAd).length / comItens.length * 100 : 0;
    let fraseAd = '';
    if (pctEq > 0) {
      const porV = elig.filter(u => u.colab).map(u => {
        const ped = comItens.filter(o => ehDela(u.colab, o));
        return { u, n: ped.length, pct: ped.length ? ped.filter(temAd).length / ped.length * 100 : 0 };
      }).filter(x => x.n >= 5);
      if (porV.length >= 2) {
        const lo = [...porV].sort((a, b) => a.pct - b.pct)[0];
        if (lo.pct < pctEq * 0.7) fraseAd = `🛍️ <b>${esc(lo.u.name)}</b> incluiu adicional em só ${_gPct(lo.pct, 0)} das vendas (equipe: ${_gPct(pctEq, 0)}) — oportunidade de oferecer chocolate, balão ou cartão no fechamento.`;
      }
    }
    if (fraseAd) fr.push(fraseAd);
    else if (elig.length >= 2 && tkEq > 0) {
      const lo = [...elig].sort((a, b) => tk(a) - tk(b))[0];
      if (tk(lo) < tkEq * 0.8) fr.push(`🛍️ <b>${esc(lo.name)}</b> tem o menor ticket médio (${$c(tk(lo))} contra ${$c(tkEq)} da equipe) — oportunidade de sugerir adicionais.`);
    }
    return _leituraCard('💡 Leitura da equipe', fr, `Vendas e faturamento por pessoa vêm da mesma função das comissões${temPrev ? `; comparação com os mesmos dias de ${esc(prevTxt)}` : (comPrev && comPrev.carregando ? ' (carregando o período anterior…)' : '')}.`);
  })();

  return `
<div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;align-items:center;">
  <select class="fi" id="rel-colab-filter" style="width:auto;min-width:220px;">
    <option value="">Todos os colaboradores</option>
    ${colabsAll.filter(c=>c.cargo!=='Entregador').map(c=>`<option value="${c.id||c.backendId||c.email}" ${selColab===String(c.id||c.backendId||c.email)?'selected':''}>${c.name} — ${c.cargo||'—'}</option>`).join('')}
  </select>
  <div style="font-size:12px;color:var(--muted)">${periodLabel} · ${byUser.length} colaborador(es)</div>
</div>

<div class="tabs" style="margin-bottom:14px;gap:5px;">
  ${subBtn('resumo',  '📊 Resumo (todos)')}
  ${subBtn('detalhe', '📋 Detalhe Individual (dia a dia)')}
</div>

${_leituraUsu}

${subTab === 'resumo' ? `
<div class="card">
  <div class="card-title">👩‍💼 Comissões & Desempenho — ${periodLabel}</div>
  ${byUser.length===0?`<div class="empty"><div class="empty-icon">👩‍💼</div><p>Sem colaboradores ou atividades no período</p></div>`:`
  <div class="tw"><table>
    <thead><tr>
      <th>Colaborador</th><th>Cargo</th>
      <th>Vendas</th><th>Fat. Vendas</th><th>Comissão Vendas</th>
      <th>Montagens</th><th>Comissão Mont.</th>
      <th>Expedições</th><th>Comissão Exp.</th>
      <th>Total Comissão</th>
    </tr></thead>
    <tbody>
    ${[...byUser].sort((a,b)=>(b.comissaoTotal||0)-(a.comissaoTotal||0)).map(u=>{
      const mt=u.colab?.metas||{};
      const pctV=Number(mt.comissaoVenda??mt.vendaPct??0)||0;
      const vM=Number(mt.comissaoMontagem??0)||0;
      const vE=Number(mt.comissaoExpedicao??0)||0;
      return`<tr>
        <td style="font-weight:600">${u.name}${u.email?`<div style="font-size:10px;color:var(--muted)">${u.email}</div>`:''}</td>
        <td><span class="tag ${rolec(u.role)}">${u.role}</span></td>
        <td style="font-weight:600;color:var(--rose)">${u.vendas}</td>
        <td style="color:var(--leaf)">${$c(u.fatVendas)}</td>
        <td style="font-weight:700;color:var(--leaf)">${$c(u.comissaoVenda)}<div style="font-size:10px;color:var(--muted)">${pctV?pctV+'%':'—'}</div></td>
        <td style="color:var(--gold)">${u.montagens}</td>
        <td style="font-weight:700;color:var(--gold)">${$c(u.comissaoMontagem)}<div style="font-size:10px;color:var(--muted)">${vM?'R$ '+vM.toFixed(2)+'/un':'—'}</div></td>
        <td style="color:var(--purple)">${u.expedicoes}</td>
        <td style="font-weight:700;color:var(--purple)">${$c(u.comissaoExpedicao)}<div style="font-size:10px;color:var(--muted)">${vE?'R$ '+vE.toFixed(2)+'/un':'—'}</div></td>
        <td style="font-weight:800;color:var(--primary);font-size:14px">${$c(u.comissaoTotal)}</td>
      </tr>`;}).join('')}
    </tbody>
    <tfoot>
      <tr style="background:var(--cream);font-weight:700;">
        <td colspan="2">TOTAL</td>
        <td>${byUser.reduce((s,u)=>s+u.vendas,0)}</td>
        <td>${$c(byUser.reduce((s,u)=>s+u.fatVendas,0))}</td>
        <td>${$c(byUser.reduce((s,u)=>s+u.comissaoVenda,0))}</td>
        <td>${byUser.reduce((s,u)=>s+u.montagens,0)}</td>
        <td>${$c(byUser.reduce((s,u)=>s+u.comissaoMontagem,0))}</td>
        <td>${byUser.reduce((s,u)=>s+u.expedicoes,0)}</td>
        <td>${$c(byUser.reduce((s,u)=>s+u.comissaoExpedicao,0))}</td>
        <td style="color:var(--primary)">${$c(byUser.reduce((s,u)=>s+u.comissaoTotal,0))}</td>
      </tr>
    </tfoot>
  </table></div>`}
</div>
` : renderUsuarioDetalhe(byUser, selColab, colabsAll, inPeriod, periodLabel)}
`;
})():''}

<!-- TAB: ENTREGADORES -->
${tab==='entregadores'?(()=>{
  // ── Filtro EXCLUSIVO da aba Entregadores (independente do filtro global) ──
  // Marcia pediu (23/mai/2026): hoje / semana / mes / data customizada
  const entregPer = S._relEntregPeriodo || 'global'; // 'global' usa filtro do topo
  const eD1 = S._relEntregD1 || '';
  const eD2 = S._relEntregD2 || '';
  const _nowM = new Date();
  const _hoje0 = new Date(_nowM); _hoje0.setHours(0,0,0,0);
  const _hojeF = new Date(_nowM); _hojeF.setHours(23,59,59,999);
  let entregIni = null, entregFim = null;
  if (entregPer === 'hoje')      { entregIni = _hoje0; entregFim = _hojeF; }
  else if (entregPer === 'ontem') { entregIni = new Date(_hoje0); entregIni.setDate(_hoje0.getDate()-1); entregFim = new Date(entregIni); entregFim.setHours(23,59,59,999); }
  else if (entregPer === 'semana'){ entregIni = new Date(_hoje0); entregIni.setDate(_hoje0.getDate()-7); entregFim = _hojeF; }
  else if (entregPer === 'mes')   { entregIni = new Date(_nowM.getFullYear(), _nowM.getMonth(), 1); entregFim = new Date(_nowM.getFullYear(), _nowM.getMonth()+1, 0, 23,59,59,999); }
  else if (entregPer === 'custom'){
    if (eD1) entregIni = new Date(eD1+'T00:00:00');
    if (eD2) entregFim = new Date(eD2+'T23:59:59');
  }
  // Se entregPer === 'global', usa byDriver original (sem refiltro)
  // Senao, recalcula tudo a partir de `base` (pedidos da loja) com novo periodo
  const usaFiltroProprio = entregPer !== 'global';
  let byDriverFiltrado = byDriver;
  if (usaFiltroProprio) {
    const _entreguesLocal = base.filter(o => {
      if (o.status !== 'Entregue') return false;
      if (entregaFutura(o)) return false;
      const ts = dataEntregaRef(o);
      if (!ts) return false;
      const dt = new Date(ts);
      if (isNaN(dt.getTime())) return false;
      if (entregIni && dt < entregIni) return false;
      if (entregFim && dt > entregFim) return false;
      return true;
    });
    byDriverFiltrado = {};
    // Recria estrutura com mesmo formato do byDriver original
    entregadoresAtivos.forEach(c => {
      const key = (c.name||'').trim();
      if (key) byDriverFiltrado[key] = {
        entregas:0, total:0, ganho:0,
        valorPorEntrega: c.metas?.valorEntrega || 0,
        colabId: c._id || c.id,
        _idsAceitos: new Set([c._id, c.id, c.backendId, (c.email||'').toLowerCase(), (c.name||'').toLowerCase()].filter(Boolean).map(String)),
        _kind: 'delivery',
      };
    });
    _entreguesLocal.forEach(o => {
      const appliedFee = (typeof o.assignedDeliveryFee === 'number') ? o.assignedDeliveryFee
                       : (typeof o.deliveryFee === 'number' ? o.deliveryFee : 0);
      const tipo = String(o.type || o.tipo || '').toLowerCase();
      const ehRetiradaOuBalcao = tipo === 'retirada' || tipo === 'balcao' || tipo === 'balcão' || tipo.includes('retir') || tipo.includes('balc');
      if (ehRetiradaOuBalcao) {
        const pu = String(o.pickupUnit || o.saleUnit || o.unit || o.unidade || '').toLowerCase();
        let loja = 'Loja não identificada';
        if (pu.includes('cdle') || pu.includes('distribui')) loja = 'CDLE';
        else if (pu.includes('aleixo')) loja = 'Novo Aleixo';
        else if (pu.includes('allegro')) loja = 'Allegro Mall';
        else if (pu.includes('ecomm')) loja = 'E-commerce';
        else if (pu) loja = pu.toUpperCase();
        const ehBalcao = tipo.includes('balc');
        const emoji = ehBalcao ? '🏪' : '📦';
        const kind  = ehBalcao ? 'Balcão' : 'Retirada na loja';
        const label = `${emoji} ${kind} — ${loja}`;
        if (!byDriverFiltrado[label]) byDriverFiltrado[label] = {
          entregas:0, total:0, ganho:0, valorPorEntrega:0,
          colabId:null, _idsAceitos:new Set(),
          _kind: 'pickup',
        };
        byDriverFiltrado[label].entregas++;
        byDriverFiltrado[label].total += (o.total||0);
        return;
      }
      // Delivery normal — acha o entregador
      const candidatos = [
        o.driverId, o.driverColabId, o.driverBackendId,
        o.driverEmail && String(o.driverEmail).toLowerCase(),
        o.expedidorId, o.expedidorEmail && String(o.expedidorEmail).toLowerCase(),
        (o.driverName||'').toLowerCase(),
      ].filter(Boolean).map(String);
      for (const nome of Object.keys(byDriverFiltrado)) {
        const entry = byDriverFiltrado[nome];
        if (entry._kind !== 'delivery') continue;
        if (candidatos.some(c => entry._idsAceitos.has(c))) {
          entry.entregas++;
          entry.total += (o.total||0);
          entry.ganho += appliedFee;
          return;
        }
      }
      // Nao encontrado — driverName livre
      const nomeFallback = o.driverName || 'Sem entregador';
      if (!byDriverFiltrado[nomeFallback]) byDriverFiltrado[nomeFallback] = {
        entregas:0, total:0, ganho:0, valorPorEntrega:0,
        colabId:null, _idsAceitos:new Set([nomeFallback.toLowerCase()]),
        _kind: 'delivery',
      };
      byDriverFiltrado[nomeFallback].entregas++;
      byDriverFiltrado[nomeFallback].total += (o.total||0);
      byDriverFiltrado[nomeFallback].ganho += appliedFee;
    });
  }
  if (usaFiltroProprio) {
    const _ymdL = (d) => d ? `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` : '';
    const _hj = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
    const _ef = _ymdL(entregIni) || '2025-01-01';
    let _et = _ymdL(entregFim) || _hj; if (_et > _hj) _et = _hj; if (_et < _ef) _et = _ef;
    const _comEnt = comissoesDoPeriodo(_ef, _et);
    for (const v of Object.values(byDriverFiltrado)) {
      if (v._kind !== 'delivery') continue;
      const col = v.colabId ? entregadoresAtivos.find(c => (c._id || c.id) === v.colabId) : null;
      const it = col ? daColab(_comEnt.lista, col) : null;
      v.ganho = it ? (it.porTipo.entrega.comissao + it.porTipo.reentrega.comissao) / 100 : 0;
    }
  }
  const labelPeriodoLocal = entregPer === 'hoje' ? 'Hoje'
                          : entregPer === 'ontem' ? 'Ontem'
                          : entregPer === 'semana' ? 'Últimos 7 dias'
                          : entregPer === 'mes' ? 'Este mês'
                          : entregPer === 'custom' ? (eD1 && eD2 ? `${eD1} a ${eD2}` : (eD1 ? `Desde ${eD1}` : `Até ${eD2}`))
                          : periodLabel;
  const perBtn = (k, l) => `<button type="button" class="btn btn-xs ${entregPer===k?'btn-primary':'btn-ghost'}" data-entreg-per="${k}">${l}</button>`;

  // ── Sub-abas: separa Delivery (entregadores reais) de Retirada/Balcao
  // (pedidos pegos na loja, sem entregador).
  const subEntreg = S._relEntregSub || 'delivery';
  const isDelivery = (entry) => (entry[1]?._kind || 'delivery') === 'delivery';
  const isPickup   = (entry) => entry[1]?._kind === 'pickup';
  const entradasDel = Object.entries(byDriverFiltrado).filter(isDelivery);
  const entradasPic = Object.entries(byDriverFiltrado).filter(isPickup);
  const totEntregasDel = entradasDel.reduce((s,[,v])=>s+(v.entregas||0),0);
  const totEntregasPic = entradasPic.reduce((s,[,v])=>s+(v.entregas||0),0);
  const subBtn = (k, label, count) => `<button type="button" class="tab ${subEntreg===k?'active':''}" data-rel-entreg-sub="${k}" style="font-size:12px;">${label} <span style="background:rgba(0,0,0,.08);border-radius:10px;padding:1px 8px;margin-left:4px;font-size:10px;">${count}</span></button>`;
  // Filtra qual conjunto exibir
  const entradasView = subEntreg === 'pickup' ? entradasPic : subEntreg === 'rotas' ? [] : entradasDel;

  // ══════════ ROTAS DE ENTREGA (agrupa por entregador + dia) ══════════
  // Marcia (jul/2026): saida (expedidoEm), horario de cada entrega (deliveredAt),
  // duracao, bairros e resumo diario. Respeita o filtro de periodo desta aba.
  const _rotasHtml = subEntreg !== 'rotas' ? '' : (() => {
    // Base = entregas confirmadas no periodo (proprio filtro ou global).
    const _rotaBase = (usaFiltroProprio
      ? base.filter(o => {
          if (o.status !== 'Entregue') return false;
          if (entregaFutura(o)) return false;
          const ts = dataEntregaRef(o);
          const dt = ts ? new Date(ts) : null;
          if (!dt || isNaN(dt.getTime())) return false;
          if (entregIni && dt < entregIni) return false;
          if (entregFim && dt > entregFim) return false;
          return true;
        })
      : entreguesPorData
    ).filter(o => {
      const t = String(o.type||o.tipo||'').toLowerCase();
      return !(t==='retirada'||t==='balcao'||t==='balcão'||t.includes('retir')||t.includes('balc'));
    });

    if (!_rotaBase.length) return `<div class="empty card"><div class="empty-icon">🗺️</div><p>Nenhuma entrega no período para montar rotas.</p></div>`;

    const _MS = 4*3600*1000; // Manaus UTC-4
    const _mz = ts => new Date(new Date(ts).getTime() - _MS);
    const _hm = ts => { if(!ts) return '—'; const m=_mz(ts); return String(m.getUTCHours()).padStart(2,'0')+':'+String(m.getUTCMinutes()).padStart(2,'0'); };
    const _diaKey = ts => { const m=_mz(ts); return `${m.getUTCFullYear()}-${String(m.getUTCMonth()+1).padStart(2,'0')}-${String(m.getUTCDate()).padStart(2,'0')}`; };
    const _diaBR = k => k.split('-').reverse().join('/');

    // Horário AGENDADO (lançado no sistema) da entrega.
    const _agendado = o => {
      const t = o.scheduledTime ? (o.scheduledTime + (o.scheduledTimeEnd ? '–'+o.scheduledTimeEnd : '')) : '';
      const p = o.scheduledPeriod || '';
      return [t, p].filter(Boolean).join(' · ') || '—';
    };

    // Agrupa: Entregador -> Dia -> [entregas]
    const byDrv = {};
    _rotaBase.forEach(o => {
      const drv = (o.driverName || o.assignedDriverName || 'Sem entregador').trim() || 'Sem entregador';
      const dia = _diaKey(dataEntregaRef(o));
      byDrv[drv] = byDrv[drv] || {};
      (byDrv[drv][dia] = byDrv[drv][dia] || []).push(o);
    });

    // Divide as entregas de um dia em ROTAS (viagens): nova rota quando há
    // gap > 40min entre uma entrega/saída e a próxima (entregador voltou e
    // saiu de novo). Ordena por expedidoEm|deliveredAt.
    const GAP = 40 * 60000;
    const splitRotas = (ords) => {
      const sorted = [...ords].sort((a,b)=> new Date(a.expedidoEm||a.deliveredAt||a.updatedAt) - new Date(b.expedidoEm||b.deliveredAt||b.updatedAt));
      const routes = []; let cur = null, lastT = null;
      sorted.forEach(o => {
        const t = new Date(o.expedidoEm||o.deliveredAt||o.updatedAt).getTime();
        if (!cur || (lastT != null && t - lastT > GAP)) { cur = []; routes.push(cur); }
        cur.push(o);
        lastT = Math.max(t, new Date(o.deliveredAt||o.updatedAt||t).getTime());
      });
      return routes;
    };

    // ── Resumo diário (agregado, contando múltiplas rotas por dia) ──
    const porDia = {};
    Object.keys(byDrv).forEach(drv => Object.keys(byDrv[drv]).forEach(dia => {
      const ords = byDrv[drv][dia];
      if (!porDia[dia]) porDia[dia] = { rotas:0, entregas:0, total:0, bairros:new Set(), drivers:new Set() };
      porDia[dia].rotas += splitRotas(ords).length;
      porDia[dia].entregas += ords.length;
      porDia[dia].drivers.add(drv);
      ords.forEach(o => { porDia[dia].total += (o.total||0); const b=(o.deliveryNeighborhood||o.deliveryZone||'').trim(); if(b) porDia[dia].bairros.add(b); });
    }));
    const resumoHtml = `
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">📊 Resumo Diário — ${labelPeriodoLocal}</div>
      <div class="tw"><table>
        <thead><tr><th>Dia</th><th>Rotas</th><th>Entregas</th><th>Entregadores</th><th>Bairros</th><th>Valor</th></tr></thead>
        <tbody>
        ${Object.entries(porDia).sort((a,b)=>b[0].localeCompare(a[0])).map(([d,v])=>`<tr>
          <td style="font-weight:700">${_diaBR(d)}</td>
          <td>${v.rotas}</td>
          <td style="font-weight:700;color:var(--leaf)">${v.entregas}</td>
          <td>${v.drivers.size}</td>
          <td>${v.bairros.size}</td>
          <td style="font-weight:700">${$c(v.total)}</td>
        </tr>`).join('')}
        </tbody>
      </table></div>
    </div>`;

    // ── Detalhe: Entregador → Dia → Rota(s) ──
    const detalheHtml = Object.keys(byDrv).sort((a,b)=>a.localeCompare(b)).map(drv => {
      const dias = Object.keys(byDrv[drv]).sort((a,b)=>b.localeCompare(a));
      const totalEnt = dias.reduce((s,d)=>s+byDrv[drv][d].length,0);
      return `
      <div class="card" style="margin-bottom:14px;border-left:4px solid var(--rose);">
        <div style="font-size:16px;font-weight:800;margin-bottom:10px;">🚚 ${drv} <span style="font-size:12px;font-weight:400;color:var(--muted)">· ${totalEnt} entrega(s) no período</span></div>
        ${dias.map(dia => {
          const rotasDia = splitRotas(byDrv[drv][dia]);
          return `
          <div style="margin-bottom:10px;">
            <div style="font-size:13px;font-weight:700;color:var(--ink);background:var(--cream);padding:6px 10px;border-radius:6px;margin-bottom:8px;">📅 ${_diaBR(dia)} — ${rotasDia.length} rota(s) · ${byDrv[drv][dia].length} entrega(s)</div>
            ${rotasDia.map((r0, ri) => {
              const ent = [...r0].sort((a,b)=> new Date(a.deliveredAt||a.updatedAt||a.createdAt) - new Date(b.deliveredAt||b.updatedAt||b.createdAt));
              const saidas = ent.map(o=>o.expedidoEm).filter(Boolean).map(x=>new Date(x).getTime());
              const primEnt = new Date(ent[0].deliveredAt||ent[0].updatedAt||ent[0].createdAt).getTime();
              const saida = saidas.length ? Math.min(...saidas) : primEnt;
              const ultima = new Date(ent[ent.length-1].deliveredAt||ent[ent.length-1].updatedAt||ent[ent.length-1].createdAt).getTime();
              const durMin = Math.max(0, Math.round((ultima - saida)/60000));
              const durStr = durMin>=60 ? `${Math.floor(durMin/60)}h${String(durMin%60).padStart(2,'0')}min` : `${durMin}min`;
              const bairros = [...new Set(ent.map(o=>(o.deliveryNeighborhood||o.deliveryZone||'').trim()).filter(Boolean))];
              return `
              <div style="border:1px solid var(--border);border-radius:8px;padding:10px;margin-bottom:8px;">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px;font-size:12px;">
                  <span style="font-weight:800;color:var(--rose)">🗺️ Rota ${ri+1}</span>
                  <div style="display:flex;gap:10px;flex-wrap:wrap;">
                    <span>🕐 Saída: <strong>${_hm(saida)}</strong></span>
                    <span>🏁 Última: <strong>${_hm(ultima)}</strong></span>
                    <span>⏱️ <strong>${durStr}</strong></span>
                    <span>📦 <strong>${ent.length}</strong></span>
                  </div>
                </div>
                ${bairros.length?`<div style="font-size:11px;color:var(--muted);margin-bottom:6px;">📍 ${bairros.join(' · ')}</div>`:''}
                <div class="tw"><table>
                  <thead><tr><th>#</th><th>Agendado</th><th>Entregue</th><th>Pedido</th><th>Destinatário</th><th>Bairro</th><th>Valor</th></tr></thead>
                  <tbody>
                  ${ent.map((o,i)=>`<tr>
                    <td>${i+1}</td>
                    <td style="color:var(--gold);font-weight:600">${_agendado(o)}</td>
                    <td style="color:var(--leaf);font-weight:700">${_hm(o.deliveredAt||o.updatedAt)}</td>
                    <td style="color:var(--rose);font-weight:700">${fmtOrderNum(o)}</td>
                    <td>${o.recipient||o.clientName||o.client?.name||'—'}</td>
                    <td>${o.deliveryNeighborhood||o.deliveryZone||'—'}</td>
                    <td>${$c(o.total||0)}</td>
                  </tr>`).join('')}
                  </tbody>
                </table></div>
              </div>`;
            }).join('')}
          </div>`;
        }).join('')}
      </div>`;
    }).join('');

    // ── 📈 ANÁLISE GERAL (Marcia 29/out): horário de saída das rotas, ritmo da
    // manhã, por dia da semana e por entregador. Mesma divisão em rotas acima.
    const _todas = [];
    Object.keys(byDrv).forEach(drv => Object.keys(byDrv[drv]).forEach(dia => splitRotas(byDrv[drv][dia]).forEach(r0 => {
      const sai = r0.map(o=>o.expedidoEm).filter(Boolean).map(x=>new Date(x).getTime());
      const ent = r0.map(o=>new Date(o.deliveredAt||o.updatedAt||o.createdAt).getTime()).filter(Number.isFinite);
      const saida = sai.length ? Math.min(...sai) : Math.min(...ent);
      const ult = ent.length ? Math.max(...ent) : saida;
      const m = _mz(saida);
      _todas.push({ drv, dia, saida, h: m.getUTCHours() + m.getUTCMinutes()/60, n: r0.length, dur: Math.max(0, (ult - saida)/60000) });
    })));
    const _med = a => { const s=[...a].filter(Number.isFinite).sort((x,y)=>x-y); return s.length ? s[s.length>>1] : null; };
    const _hh = h => h==null ? '—' : String(Math.floor(h)).padStart(2,'0')+':'+String(Math.round((h%1)*60)).padStart(2,'0');
    const _min = m => m==null ? '—' : (m>=60 ? Math.floor(m/60)+'h'+String(Math.round(m%60)).padStart(2,'0') : Math.round(m)+'min');
    const _DN = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
    const _dow = k => new Date(k+'T12:00:00Z').getUTCDay();
    const _diasA = {};
    _todas.forEach(r => { (_diasA[r.dia] = _diasA[r.dia] || []).push(r); });
    const _linhaDia = Object.entries(_diasA).map(([dia, rs]) => {
      rs.sort((a,b)=>a.saida-b.saida);
      return { dia, w:_dow(dia), r1:rs[0]?.h, r2:rs[1]?.h, r3:rs[2]?.h, antes10: rs.filter(r=>r.h<10).length, rotas: rs.length,
        ent: rs.reduce((s,r)=>s+r.n,0), drv: new Set(rs.map(r=>r.drv)).size, dur: _med(rs.map(r=>r.dur)) };
    }).sort((a,b)=>b.dia.localeCompare(a.dia));
    const _nD = _linhaDia.length || 1;
    const _totEnt = _todas.reduce((s,r)=>s+r.n,0);
    const _cor = (h, lim) => h!=null && h>=lim ? 'color:#B91C1C;font-weight:800' : '';
    const _kpi = (v, l, red) => `<div style="flex:1;min-width:120px;border:1px solid var(--border);border-radius:10px;padding:8px 10px;background:#fff;"><div style="font-size:20px;font-weight:900;color:${red?'#B91C1C':'var(--ink)'};">${v}</div><div style="font-size:11px;color:var(--muted);">${l}</div></div>`;
    const _r1med = _med(_linhaDia.map(d=>d.r1));
    const _a10 = _todas.filter(r=>r.h<10).length/_nD;
    const _porHora = {}; _todas.forEach(r => { const h=Math.floor(r.h); _porHora[h]=(_porHora[h]||0)+1; });
    const _hMax = Math.max(1, ...Object.values(_porHora));
    const _semana = [1,2,3,4,5,6,0].map(w => { const ds=_linhaDia.filter(d=>d.w===w); return ds.length ? { w, n:ds.length, r1:_med(ds.map(d=>d.r1)), r2:_med(ds.map(d=>d.r2)), r3:_med(ds.map(d=>d.r3)),
      antes10: ds.reduce((s,d)=>s+d.antes10,0)/ds.length, epr: ds.reduce((s,d)=>s+d.ent,0)/Math.max(1,ds.reduce((s,d)=>s+d.rotas,0)) } : null; }).filter(Boolean);
    const _drvs = Object.keys(byDrv).map(drv => { const rs=_todas.filter(r=>r.drv===drv); const dias=[...new Set(rs.map(r=>r.dia))];
      return { drv, rotas: rs.length, ent: rs.reduce((s,r)=>s+r.n,0), dias: dias.length, dur: _med(rs.map(r=>r.dur)),
        prim: _med(dias.map(d=>Math.min(...rs.filter(r=>r.dia===d).map(r=>r.h)))), antes10: rs.filter(r=>r.h<10).length }; }).sort((a,b)=>b.ent-a.ent);
    const _f1 = v => v.toFixed(1).replace('.',',');
    const analiseHtml = `
    <div class="card" style="margin-bottom:14px;border-left:4px solid #1D4ED8;">
      <div class="card-title">📈 Análise geral — ${labelPeriodoLocal}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
        ${_kpi(_todas.length, 'rotas no período')}
        ${_kpi(_totEnt, 'entregas')}
        ${_kpi(_f1(_totEnt/Math.max(1,_todas.length)), 'entregas por rota')}
        ${_kpi(_min(_med(_todas.map(r=>r.dur))), 'da saída até a última entrega (típico)')}
        ${_kpi(_hh(_r1med), '1ª rota do dia (típico)', _r1med!=null && _r1med>=8.5)}
        ${_kpi(_f1(_a10), 'rotas antes das 10h, por dia', _a10 < 3)}
      </div>
      <div style="font-weight:800;font-size:13px;margin:4px 0 6px;">🕐 Rotas saindo por hora <span style="font-weight:400;font-size:11px;color:var(--muted);">(laranja = antes das 10h)</span></div>
      <div style="display:flex;gap:4px;align-items:flex-end;height:90px;margin-bottom:4px;">
        ${Array.from({length:13},(_,i)=>i+7).map(h=>{ const v=_porHora[h]||0; return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;"><div style="font-size:10px;color:var(--muted);">${v||''}</div><div style="width:100%;background:${h<10?'#F59E0B':'#3B82F6'};border-radius:4px 4px 0 0;height:${Math.round(v/_hMax*70)}px;"></div></div>`; }).join('')}
      </div>
      <div style="display:flex;gap:4px;font-size:10px;color:var(--muted);margin-bottom:12px;">${Array.from({length:13},(_,i)=>`<div style="flex:1;text-align:center;">${i+7}h</div>`).join('')}</div>
      ${_semana.length > 1 ? `<div style="font-weight:800;font-size:13px;margin:4px 0 6px;">📅 Por dia da semana (horário típico)</div>
      <div class="tw"><table>
        <thead><tr><th>Dia</th><th>1ª rota</th><th>2ª rota</th><th>3ª rota</th><th>Rotas antes das 10h</th><th>Entregas por rota</th></tr></thead>
        <tbody>${_semana.map(s=>`<tr><td style="font-weight:700">${_DN[s.w]} <span style="font-size:10px;color:var(--muted)">(${s.n})</span></td>
          <td style="${_cor(s.r1,8.5)}">${_hh(s.r1)}</td><td style="${_cor(s.r2,9.5)}">${_hh(s.r2)}</td><td style="${_cor(s.r3,10)}">${_hh(s.r3)}</td>
          <td>${_f1(s.antes10)}</td><td>${_f1(s.epr)}</td></tr>`).join('')}</tbody>
      </table></div>` : ''}
      <div style="font-weight:800;font-size:13px;margin:12px 0 6px;">🗓️ Saída das rotas, dia a dia</div>
      <div class="tw"><table>
        <thead><tr><th>Dia</th><th>1ª rota</th><th>2ª rota</th><th>3ª rota</th><th>Antes das 10h</th><th>Rotas</th><th>Entregas</th><th>Entregadores</th><th>Por rota</th><th>Duração típica</th></tr></thead>
        <tbody>${_linhaDia.map(d=>`<tr><td style="font-weight:700">${_DN[d.w]} ${_diaBR(d.dia).slice(0,5)}</td>
          <td style="${_cor(d.r1,8.5)}">${_hh(d.r1)}</td><td style="${_cor(d.r2,9.5)}">${_hh(d.r2)}</td><td style="${_cor(d.r3,10)}">${_hh(d.r3)}</td>
          <td style="${d.antes10<3?'color:#B91C1C;font-weight:800':''}">${d.antes10}</td><td>${d.rotas}</td><td>${d.ent}</td><td>${d.drv}</td>
          <td>${_f1(d.ent/Math.max(1,d.rotas))}</td><td>${_min(d.dur)}</td></tr>`).join('')}</tbody>
      </table></div>
      <div style="font-weight:800;font-size:13px;margin:12px 0 6px;">🛵 Por entregador</div>
      <div class="tw"><table>
        <thead><tr><th>Entregador</th><th>Dias</th><th>Rotas</th><th>Entregas</th><th>Por rota</th><th>1ª saída do dia (típico)</th><th>Rotas antes das 10h</th><th>Duração típica</th></tr></thead>
        <tbody>${_drvs.map(x=>`<tr><td style="font-weight:700">${x.drv}</td><td>${x.dias}</td><td>${x.rotas}</td><td>${x.ent}</td>
          <td>${_f1(x.ent/Math.max(1,x.rotas))}</td><td style="${_cor(x.prim,9.5)}">${_hh(x.prim)}</td><td>${x.antes10}</td><td>${_min(x.dur)}</td></tr>`).join('')}</tbody>
      </table></div>
      <div style="font-size:11px;color:var(--muted);margin-top:6px;">Em vermelho: 1ª rota depois das 8h30, 2ª depois das 9h30, 3ª depois das 10h, ou menos de 3 rotas antes das 10h. “Típico” = o valor do meio (metade dos dias foi antes, metade depois).</div>
    </div>`;

    return analiseHtml + resumoHtml + detalheHtml;
  })();

  // ── 💡 Leitura das entregas (Marcia 02/dez) ──
  const _leituraEnt = (() => {
    if (_relLoading || (!totEntregasDel && !totEntregasPic)) return '';
    const noPer = (ts) => {
      if (!ts) return false;
      if (!usaFiltroProprio) return inPeriod(ts);
      const dt = new Date(ts);
      if (isNaN(dt.getTime())) return false;
      if (entregIni && dt < entregIni) return false;
      if (entregFim && dt > entregFim) return false;
      return true;
    };
    const ehPick = (o) => { const t = String(o.type || o.tipo || '').toLowerCase(); return t === 'retirada' || t === 'balcao' || t === 'balcão' || t.includes('retir') || t.includes('balc'); };
    const delOrders = base.filter(o => o.status === 'Entregue' && !entregaFutura(o) && !ehPick(o) && noPer(dataEntregaRef(o)));
    const ehSem = (n) => n === '🚚 Sem entregador (delivery)' || n === 'Sem entregador';
    const reais = entradasDel.filter(([n, v]) => (v.entregas || 0) > 0 && !ehSem(n)).sort((a, b) => b[1].entregas - a[1].entregas);
    const semEnt = entradasDel.filter(([n]) => ehSem(n)).reduce((s, [, v]) => s + (v.entregas || 0), 0);
    const fr = [];
    if (reais[0] && totEntregasDel > 0) {
      const [n, v] = reais[0];
      const share = v.entregas / totEntregasDel * 100;
      fr.push(`🏆 <b>${esc(n)}</b> foi quem mais entregou: <b>${v.entregas}</b> entrega(s)${reais.length >= 2 ? ` — ${_gPct(share, 0)} das ${totEntregasDel} entregas delivery` : ''}.`);
      if (reais.length >= 2 && share >= 50) fr.push(`⚠️ Concentração: mais da metade das entregas ficou com <b>${esc(n)}</b> — vale distribuir melhor as rotas ou ter um entregador reserva.`);
    }
    const dias = new Set(delOrders.map(o => _dManaus(dataEntregaRef(o))).filter(Boolean));
    if (dias.size >= 2 && delOrders.length) fr.push(`📅 Média de <b>${_gNum(delOrders.length / dias.size, 1)} entregas por dia</b> (${delOrders.length} entregas em ${dias.size} dias com entrega)${reais.length ? `, ${reais.length} entregador(es) com entrega no período` : ''}.`);
    const reOc = [];
    (S.orders || []).forEach(o => (Array.isArray(o.reentregas) ? o.reentregas : []).forEach(re => {
      if (!re) return;
      if (noPer(re.date || o.updatedAt || o.createdAt)) reOc.push(String(re.driverName || '').trim());
    }));
    if (reOc.length) {
      const por = {};
      reOc.forEach(n => { if (n) por[n] = (por[n] || 0) + 1; });
      const topR = Object.entries(por).sort((a, b) => b[1] - a[1])[0];
      fr.push(`🔄 ${reOc.length} reentrega(s) no período${delOrders.length ? ` (${_gPct(reOc.length / delOrders.length * 100, 0)} das entregas)` : ''}${topR ? ` — entregador com mais reentregas: <b>${esc(topR[0])}</b> (${topR[1]})` : ''}. Causas na sub-aba Reentregas.`);
    }
    if (semEnt > 0) fr.push(`❓ ${semEnt} entrega(s) delivery sem entregador registrado no pedido — não aparecem na comissão de ninguém; vale corrigir.`);
    if (totEntregasPic > 0 && totEntregasDel > 0) fr.push(`🏪 ${totEntregasPic} pedido(s) saíram por retirada/balcão (${_gPct(totEntregasPic / (totEntregasPic + totEntregasDel) * 100, 0)} do total entregue), sem uso de entregador.`);
    return _leituraCard('💡 Leitura das entregas', fr, `Período: ${esc(labelPeriodoLocal)} · entrega conta pela data em que foi entregue.`);
  })();

   if (subEntreg === 'reentregas') return `${_leituraEnt}<div class="tabs" style="margin-bottom:14px;gap:5px;">${subBtn('delivery', '🚚 Delivery (com entregador)', totEntregasDel)}${subBtn('pickup', '🏪 Retirada e Balcão (sem entregador)', totEntregasPic)}${subBtn('rotas', '🗺️ Rotas', totEntregasDel)}${subBtn('reentregas', '🔄 Reentregas', '↺')}</div>`;
  return `
<!-- Filtro EXCLUSIVO da aba Entregadores -->
<div class="card" style="margin-bottom:12px;padding:10px 12px;background:linear-gradient(135deg,#EFF6FF,#fff);border:1px solid #BFDBFE;">
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
    <span style="font-size:12px;font-weight:700;color:#1E3A8A;">📅 Filtrar entregas:</span>
    ${perBtn('global', 'Período global')}
    ${perBtn('hoje',   '📅 Hoje')}
    ${perBtn('ontem',  '📅 Ontem')}
    ${perBtn('semana', '📆 Últimos 7 dias')}
    ${perBtn('mes',    '🗓️ Este mês')}
    ${perBtn('custom', '🎯 Data específica')}
    ${entregPer === 'custom' ? `
      <div style="display:flex;gap:6px;align-items:center;margin-left:6px;">
        <label style="font-size:11px;color:#1E3A8A;">De:</label>
        <input type="date" class="fi" id="rel-entreg-d1" value="${eD1}" style="width:auto;font-size:12px;padding:4px 8px;"/>
        <label style="font-size:11px;color:#1E3A8A;">Até:</label>
        <input type="date" class="fi" id="rel-entreg-d2" value="${eD2}" style="width:auto;font-size:12px;padding:4px 8px;"/>
      </div>
    ` : ''}
    <div style="margin-left:auto;font-size:11px;color:#1E40AF;font-weight:600;background:#DBEAFE;padding:4px 10px;border-radius:12px;">
      ${labelPeriodoLocal} · <strong>${totEntregasDel + totEntregasPic}</strong> ${(totEntregasDel + totEntregasPic) === 1 ? 'entrega' : 'entregas'}
    </div>
  </div>
</div>

${_leituraEnt}

<!-- Sub-abas Delivery / Retirada-Balcao / Rotas -->
<div class="tabs" style="margin-bottom:14px;gap:5px;">
  ${subBtn('delivery', '🚚 Delivery (com entregador)', totEntregasDel)}
  ${subBtn('pickup',   '🏪 Retirada e Balcão (sem entregador)', totEntregasPic)}
  ${subBtn('rotas',    '🗺️ Rotas', totEntregasDel)}
  ${subBtn('reentregas', '🔄 Reentregas', '↺')}
</div>

${_rotasHtml}

${subEntreg === 'rotas' ? '' : subEntreg === 'pickup' ? `
<div style="background:#FEF3C7;border:1px solid #F59E0B;border-radius:10px;padding:10px 14px;margin-bottom:14px;font-size:12px;color:#78350F;line-height:1.5;">
  💡 <strong>Sobre esta aba:</strong> aqui ficam os pedidos pegos diretamente na loja pelo cliente —
  <strong>Retiradas</strong> (cliente buscou o pedido pronto) e <strong>Balcão</strong> (venda direta no caixa).
  Esses pedidos NÃO têm entregador associado e estão separados por loja.
</div>
` : `
<div style="background:#DBEAFE;border:1px solid #3B82F6;border-radius:10px;padding:10px 14px;margin-bottom:14px;font-size:12px;color:#1E3A8A;line-height:1.5;">
  💡 <strong>Sobre esta aba:</strong> aqui ficam apenas as entregas <strong>Delivery</strong> — pedidos que saíram com endereço, bairro, taxa de entrega e entregador associado.
</div>
`}

<!-- Filtro por entregador (so na aba delivery faz sentido) -->
${subEntreg === 'rotas' ? '' : subEntreg === 'delivery' ? `
<div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;align-items:center;">
  <select class="fi" id="rel-driver-filter" style="width:auto;min-width:180px;">
    <option value="">Todos os entregadores</option>
    ${entradasDel.map(([n])=>`<option value="${n}" ${S._relDriver===n?'selected':''}>${n}</option>`).join('')}
  </select>
  <div style="font-size:12px;color:var(--muted)">
    ${periodLabel} · ${totEntregasDel} entrega(s) confirmada(s)
  </div>
</div>
` : `
<div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;align-items:center;">
  <div style="font-size:12px;color:var(--muted)">
    ${periodLabel} · ${totEntregasPic} pedido(s) retirado(s) na loja
  </div>
</div>
`}

<!-- Cards do conjunto escolhido -->
<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;margin-bottom:14px;">
  ${entradasView
    .filter(([nome])=>subEntreg === 'pickup' ? true : (!S._relDriver || nome===S._relDriver))
    .sort((a,b)=>b[1].entregas-a[1].entregas).map(([nome,{entregas,total,valorPorEntrega,ganho:ganhoReal}])=>{
    // Usa ganho REAL acumulado das taxas aplicadas em cada pedido (auditoria)
    // Fallback: entregas × taxa atual configurada
    const ganho = (typeof ganhoReal === 'number' && ganhoReal > 0) ? ganhoReal : ((valorPorEntrega||0)*entregas);
    return`
  <div style="background:#fff;border-radius:var(--rl);border:1px solid var(--border);padding:16px;box-shadow:var(--shadow);${entregas===0?'opacity:.7':''}">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
      <div class="av" style="width:38px;height:38px;font-size:14px;background:var(--rose);flex-shrink:0;">${ini(nome)}</div>
      <div>
        <div style="font-weight:700;font-size:13px">${nome}</div>
        <div style="font-size:10px;color:var(--muted)">Entregador${valorPorEntrega?` · R$ ${valorPorEntrega.toFixed(2)}/entrega`:''}</div>
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:11px;">
      <div style="background:var(--leaf-l);border-radius:8px;padding:8px;text-align:center;">
        <div style="font-size:20px;font-weight:800;color:var(--leaf)">${entregas}</div>
        <div style="color:var(--leaf);font-weight:600">Entregas</div>
      </div>
      <div style="background:var(--rose-l);border-radius:8px;padding:8px;text-align:center;">
        <div style="font-size:14px;font-weight:800;color:var(--rose)">${ganho?$c(ganho):$c(total)}</div>
        <div style="color:var(--rose);font-weight:600">${ganho?'Ganho':'Valor total'}</div>
      </div>
    </div>
    ${entregas>0?`<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);font-size:11px;display:flex;justify-content:space-between;">
      <span style="color:var(--muted)">Média por entrega</span>
      <span style="font-weight:700">${$c(total/entregas)}</span>
    </div>`:'<div style="margin-top:8px;font-size:10px;color:var(--muted);text-align:center;">Sem entregas no período</div>'}
    <!-- Mini breakdown diario — usa mesma fonte do byDriver (entreguesPorData) -->
    ${(()=>{
      // Pega entry no byDriver pra usar o mesmo set de IDs aceitos.
      // ANTES: filtrava so por driverName exato — pedidos com so driverId
      // somiam, fazendo o mini-breakdown mostrar menos que o resumo.
      const entry = byDriver[nome];
      const aceitos = entry?._idsAceitos || new Set();
      const ords = entreguesPorData.filter(o => {
        const tipo = String(o.type || o.tipo || '').toLowerCase();
        if (tipo === 'retirada' || tipo === 'balcao' || tipo === 'balcão' || tipo.includes('retir') || tipo.includes('balc')) return false;
        // Mesmo critério do total (byDriver): assignedDriverName só quando não há entregador real.
        const _temReal = !!(o.driverId || o.driverColabId || o.driverBackendId || o.driverEmail || o.driverName);
        const candidates = [
          o.driverId, o.driverColabId, o.driverBackendId,
          o.driverEmail && o.driverEmail.toLowerCase(),
          o.expedidorId, o.expedidorEmail && o.expedidorEmail.toLowerCase(),
          (o.driverName||'').toLowerCase(),
          ...(_temReal ? [] : [(o.assignedDriverName||'').toLowerCase()]),
        ].filter(Boolean).map(String);
        return candidates.some(c => aceitos.has(c));
      });
      const byDay={};
      ords.forEach(o => {
        // Mesma cascata do byDriver: deliveredAt → updatedAt → createdAt.
        // $dManaus (fuso Manaus) — entrega às 20h NÃO pode cair no dia seguinte.
        const d=$dManaus(dataEntregaRef(o));
        if(!byDay[d])byDay[d]=0; byDay[d]++;
      });
      const days=Object.entries(byDay).sort((a,b)=>b[0].localeCompare(a[0])).slice(0,5);
      if(!days.length) return '';
      return `<div style="margin-top:8px;font-size:10px;">
        <div style="color:var(--muted);margin-bottom:4px;font-weight:600">Últimas entregas por dia:</div>
        ${days.map(([d,n])=>`<div style="display:flex;justify-content:space-between;padding:2px 0;">
          <span style="color:var(--muted)">${d}</span>
          <span style="font-weight:700;color:var(--leaf)">${n} entrega${n>1?'s':''}</span>
        </div>`).join('')}
      </div>`;
    })()}
  </div>`}).join('')}
</div>

${(entradasView.length===0 && subEntreg!=='rotas')?`<div class="empty card"><div class="empty-icon">${subEntreg==='pickup'?'🏪':'🚚'}</div><p>${subEntreg==='pickup'?'Nenhum pedido de Retirada/Balcão no período.':'Nenhum entregador cadastrado. Adicione colaboradores com cargo Entregador no módulo Colaboradores.'}</p></div>`:''}

<!-- Detalhe completo: só faz sentido na aba Delivery (pickup nao tem entregador/endereco util) -->
${subEntreg === 'delivery' ? `
<div class="card">
  <div class="card-title" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
    <span>📋 Histórico Detalhado de Deliveries — ${periodLabel} <span style="font-size:11px;color:var(--muted)">${totEntregasDel} entrega(s)</span></span>
    ${renderOrderSearchBar('Buscar por nº pedido, cliente ou telefone...')}
  </div>
  ${(()=>{
    // FIX (20/05): usa entreguesPorData (mesma fonte do byDriver) em vez
    // de entregues — esse ultimo filtrava por createdAt e perdia entregas
    // confirmadas hoje de pedidos lançados em dias anteriores. Filtro por
    // driver agora usa _idsAceitos (igual byDriver) — match por id+name+email.
    const driverFiltro = S._relDriver;
    const aceitosFiltro = driverFiltro ? (byDriver[driverFiltro]?._idsAceitos || new Set()) : null;
    const listaEntregas = searchOrders(
      [...entreguesPorData]
        .filter(o => {
          const t = String(o.type||o.tipo||'').toLowerCase();
          if (t === 'retirada' || t === 'balcao' || t === 'balcão' || t.includes('retir') || t.includes('balc')) return false;
          return true;
        })
        .filter(o => {
          if (!driverFiltro) return true;
          const candidates = [
            o.driverId, o.driverColabId, o.driverBackendId,
            o.driverEmail && o.driverEmail.toLowerCase(),
            o.expedidorId, o.expedidorEmail && o.expedidorEmail.toLowerCase(),
            (o.driverName||'').toLowerCase(), (o.assignedDriverName||'').toLowerCase(),
          ].filter(Boolean).map(String);
          return candidates.some(c => aceitosFiltro.has(c));
        })
        .sort((a,b)=>new Date(b.deliveredAt||b.updatedAt||b.createdAt)-new Date(a.deliveredAt||a.updatedAt||a.createdAt)),
      S._orderSearch
    );
    if(!listaEntregas.length) return `<div class="empty"><p>${S._orderSearch?'Nenhum resultado para "'+S._orderSearch+'"':'Sem entregas Delivery confirmadas no período'}</p></div>`;
    return`<div class="tw"><table>
    <thead><tr>
      <th>#</th><th>Entregador</th><th>Cliente / Destinatário</th>
      <th>Endereço</th><th>Bairro</th><th>Taxa</th><th>Valor</th><th>Data Entrega</th>
    </tr></thead>
    <tbody>
    ${listaEntregas.map(o=>`<tr>
      <td style="color:var(--rose);font-weight:700">${fmtOrderNum(o)}</td>
      <td>
        <div style="display:flex;align-items:center;gap:6px;">
          <span style="font-size:14px">🚚</span>
          <span style="font-weight:600">${o.driverName||'—'}</span>
        </div>
      </td>
      <td>
        <div style="font-weight:500">${o.recipient||o.client?.name||o.clientName||'—'}</div>
        <div style="font-size:10px;color:var(--muted)">${o.client?.name||o.clientName||''}</div>
      </td>
      <td style="font-size:11px;color:var(--muted);max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${o.deliveryAddress||o.deliveryStreet||'—'}</td>
      <td style="font-size:11px;color:var(--muted)">${o.deliveryNeighborhood||o.bairro||'—'}</td>
      <td style="font-size:11px;color:var(--leaf);font-weight:700">${$c((typeof o.assignedDeliveryFee==='number'?o.assignedDeliveryFee:(o.deliveryFee||0)))}</td>
      <td style="font-weight:700;color:var(--rose)">${$c(o.total)}</td>
      <td style="font-size:11px">${$dManaus(dataEntregaRef(o))}</td>
    </tr>`).join('')}
    </tbody>
  </table></div>`;
  })()}
</div>
` : `
<!-- Aba Pickup: detalhe de retiradas/balcao -->
<div class="card">
  <div class="card-title" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
    <span>📋 Histórico Detalhado — Retiradas e Balcão — ${periodLabel} <span style="font-size:11px;color:var(--muted)">${totEntregasPic} pedido(s)</span></span>
    ${renderOrderSearchBar('Buscar por nº pedido, cliente ou telefone...')}
  </div>
  ${(()=>{
    const listaPickup = searchOrders(
      [...entregues]
        .filter(o => {
          const t = String(o.type||o.tipo||'').toLowerCase();
          return t === 'retirada' || t === 'balcao' || t === 'balcão' || t.includes('retir') || t.includes('balc');
        })
        .sort((a,b)=>new Date(b.updatedAt||b.createdAt)-new Date(a.updatedAt||a.createdAt)),
      S._orderSearch
    );
    if(!listaPickup.length) return `<div class="empty"><p>${S._orderSearch?'Nenhum resultado para "'+S._orderSearch+'"':'Sem retiradas/balcão confirmados no período'}</p></div>`;
    return`<div class="tw"><table>
    <thead><tr>
      <th>#</th><th>Tipo</th><th>Loja</th><th>Cliente</th><th>Itens</th><th>Valor</th><th>Data</th>
    </tr></thead>
    <tbody>
    ${listaPickup.map(o=>{
      const t = String(o.type||o.tipo||'').toLowerCase();
      const ehBalcao = t.includes('balc');
      const tipoLbl = ehBalcao ? '🏪 Balcão' : '📦 Retirada';
      const pu = String(o.pickupUnit || o.saleUnit || o.unit || o.unidade || '').toLowerCase();
      let loja = '—';
      if (pu.includes('cdle') || pu.includes('distribui')) loja = 'CDLE';
      else if (pu.includes('aleixo')) loja = 'Novo Aleixo';
      else if (pu.includes('allegro')) loja = 'Allegro Mall';
      else if (pu.includes('ecomm')) loja = 'E-commerce';
      else if (pu) loja = pu;
      return `<tr>
      <td style="color:var(--rose);font-weight:700">${fmtOrderNum(o)}</td>
      <td><span class="tag ${ehBalcao?'t-yellow':'t-blue'}" style="font-size:10px;">${tipoLbl}</span></td>
      <td style="font-weight:600">${loja}</td>
      <td>
        <div style="font-weight:500">${o.recipient||o.client?.name||o.clientName||'—'}</div>
      </td>
      <td style="font-size:11px;color:var(--muted)">${(o.items||[]).map(i=>`${i.qty||1}x ${i.name||''}`).join(', ').substring(0,40)||'—'}</td>
      <td style="font-weight:700;color:var(--rose)">${$c(o.total)}</td>
      <td style="font-size:11px">${$d(o.updatedAt||o.createdAt)}</td>
    </tr>`;
    }).join('')}
    </tbody>
  </table></div>`;
  })()}
</div>
`}
`;
})():''}

<!-- TAB: REENTREGAS -->
${(tab==='reentregas' || (tab==='entregadores' && S._relEntregSub==='reentregas'))?(()=>{
  // Marcia (jul/2026): relatorio de reentregas — causa, pedido, entregador,
  // taxa e se o CLIENTE pagou. Cada tentativa vira uma linha, filtrada pela
  // DATA DA OCORRENCIA (nao a data do pedido — uma reentrega de julho num
  // pedido de junho pertence a julho).
  const ocorrencias = [];
  (S.orders||[]).forEach(o => {
    if (!Array.isArray(o.reentregas) || !o.reentregas.length) return;
    o.reentregas.forEach((re, i) => {
      if (!re) return;
      const quando = re.date || o.updatedAt || o.createdAt;
      if (!inPeriod(quando)) return;
      ocorrencias.push({
        pedido:     re.orderNumber || o.orderNumber || o.numero || String(o._id||'').slice(-5),
        quando,
        tentativa:  i + 1,
        motivo:     re.motivo || re.motivoCompleto || '—',
        detalhes:   re.detalhes || '',
        entregador: re.driverName || '— (sem entregador)',
        taxa:       Number(re.taxa) || 0,
        taxaPaga:   re.taxaPaga === true,
        mudouEnd:   !!re.enderecoNovo,
        cliente:    o.clientName || o.client?.name || '—',
      });
    });
  });
  ocorrencias.sort((a,b) => new Date(b.quando) - new Date(a.quando));

  const totQtd  = ocorrencias.length;
  const totTaxa = ocorrencias.reduce((s,r)=>s+r.taxa,0);
  const totPago = ocorrencias.filter(r=>r.taxaPaga).reduce((s,r)=>s+r.taxa,0);
  const totLoja = totTaxa - totPago;

  const porMotivo = {};
  ocorrencias.forEach(r => { porMotivo[r.motivo] = (porMotivo[r.motivo]||0)+1; });
  const motivosOrd = Object.entries(porMotivo).sort((a,b)=>b[1]-a[1]);

  const porEntreg = {};
  ocorrencias.forEach(r => {
    if(!porEntreg[r.entregador]) porEntreg[r.entregador] = { qtd:0, taxa:0 };
    porEntreg[r.entregador].qtd  += 1;
    porEntreg[r.entregador].taxa += r.taxa;
  });
  const entregOrd = Object.entries(porEntreg).sort((a,b)=>b[1].qtd-a[1].qtd);

  return `
  <div class="g4" style="margin-bottom:14px;">
    <div class="mc rose"><div class="mc-label">Reentregas no período</div><div class="mc-val">${totQtd}</div></div>
    <div class="mc gold"><div class="mc-label">Total em taxas</div><div class="mc-val">${$c(totTaxa)}</div></div>
    <div class="mc leaf"><div class="mc-label">Pago pelo cliente</div><div class="mc-val">${$c(totPago)}</div></div>
    <div class="mc blue"><div class="mc-label">Absorvido pela loja</div><div class="mc-val">${$c(totLoja)}</div></div>
  </div>

  ${totQtd===0 ? `<div class="empty card"><div class="empty-icon">🔄</div><p>Nenhuma reentrega no período selecionado.</p></div>` : `
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px;">
    <div class="card">
      <div class="card-title">📋 Causas mais frequentes</div>
      <div class="tw"><table><thead><tr><th>Motivo</th><th style="text-align:center">Qtd</th><th style="text-align:right">%</th></tr></thead><tbody>
        ${motivosOrd.map(([m,q])=>`<tr><td>${esc(m)}</td><td style="text-align:center;font-weight:700">${q}</td><td style="text-align:right">${((q/totQtd)*100).toFixed(0)}%</td></tr>`).join('')}
      </tbody></table></div>
    </div>
    <div class="card">
      <div class="card-title">🚚 Por entregador</div>
      <div class="tw"><table><thead><tr><th>Entregador</th><th style="text-align:center">Qtd</th><th style="text-align:right">Taxas</th></tr></thead><tbody>
        ${entregOrd.map(([n,v])=>`<tr><td>${esc(n)}</td><td style="text-align:center;font-weight:700">${v.qtd}</td><td style="text-align:right">${$c(v.taxa)}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
  </div>

  <div class="card">
    <div class="card-title">🔄 Ocorrências detalhadas</div>
    <div class="tw"><table>
      <thead><tr>
        <th>Data</th><th>Pedido</th><th>Cliente</th><th>Motivo</th>
        <th>Entregador</th><th style="text-align:center">Tent.</th>
        <th style="text-align:right">Taxa</th><th style="text-align:center">Cliente pagou?</th>
      </tr></thead>
      <tbody>
        ${ocorrencias.map(r=>`<tr>
          <td style="white-space:nowrap">${new Date(r.quando).toLocaleDateString('pt-BR')} <span style="color:var(--muted);font-size:11px">${new Date(r.quando).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</span></td>
          <td style="font-weight:700">${esc(String(r.pedido))}</td>
          <td>${esc(r.cliente)}</td>
          <td>${esc(r.motivo)}${r.detalhes?`<div style="font-size:10px;color:var(--muted)">${esc(r.detalhes)}</div>`:''}${r.mudouEnd?`<div style="font-size:10px;color:#7C3AED;font-weight:700">📍 endereço alterado</div>`:''}</td>
          <td>${esc(r.entregador)}</td>
          <td style="text-align:center">${r.tentativa}ª</td>
          <td style="text-align:right;font-weight:700">${$c(r.taxa)}</td>
          <td style="text-align:center">${r.taxaPaga?'<span class="tag t-green">Sim</span>':'<span class="tag t-red">Não</span>'}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>
  </div>`}
  `;
})():''}

<!-- TAB: PRODUTOS -->
${tab==='produtos'?(()=>{
  const _visao = S._relProdView === 'itens' ? 'itens' : 'produtos';
  const _abasProd = `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">${[['produtos','🌹 Produtos vendidos'],['itens','🍫 Itens e combos']].map(([k,l]) => `<button type="button" class="btn ${_visao===k?'btn-primary':'btn-ghost'}" data-rel-prod-view="${k}">${l}</button>`).join('')}</div>`;
  if (_visao === 'itens') return _abasProd + _renderItensCombo({ base, validos, period, periodLabel, dt1Str, dt2Str, loading: _relLoading });
  // ── Filtros da aba Produtos (Marcia jun/2026) ──
  const sortMode = S._relProdSort || 'qtyDesc';
  const q = String(S._relProdSearch||'').trim().toLowerCase();
  const catSel = S._relProdCat || '';
  const incluirZero = !!S._relProdZero;
  // Categoria de um produto pelo nome (lookup no catalogo)
  const _catDe = (nome) => {
    const p = (S.products||[]).find(x => String(x.name||x.nome||'').toLowerCase() === String(nome).toLowerCase());
    if (!p) return '';
    return (Array.isArray(p.categories)&&p.categories.length) ? p.categories[0] : (p.category||p.categoria||'');
  };
  // Lista base = produtos vendidos no periodo
  let lista = Object.entries(byProd).map(([n,v]) => ({ nome:n, qty:v.qty, rev:v.rev, cat:_catDe(n) }));
  // Inclui produtos SEM vendas no periodo (qty 0), se marcado
  if (incluirZero) {
    const vendidos = new Set(lista.map(x => x.nome.toLowerCase()));
    (S.products||[]).forEach(p => {
      const nome = p.name||p.nome||''; if (!nome || vendidos.has(nome.toLowerCase())) return;
      lista.push({ nome, qty:0, rev:0, cat:(Array.isArray(p.categories)&&p.categories.length?p.categories[0]:(p.category||p.categoria||'')) });
    });
  }
  // Busca (nome ou categoria) + filtro de categoria
  if (q)      lista = lista.filter(x => x.nome.toLowerCase().includes(q) || String(x.cat).toLowerCase().includes(q));
  if (catSel) lista = lista.filter(x => String(x.cat) === catSel);
  // Ordenacao
  const sorters = {
    qtyDesc: (a,b)=> b.qty-a.qty || b.rev-a.rev,
    qtyAsc:  (a,b)=> a.qty-b.qty || a.rev-b.rev,
    revDesc: (a,b)=> b.rev-a.rev,
    revAsc:  (a,b)=> a.rev-b.rev,
    nome:    (a,b)=> a.nome.localeCompare(b.nome,'pt-BR'),
  };
  lista.sort(sorters[sortMode]||sorters.qtyDesc);
  const totQty = lista.reduce((s,x)=>s+x.qty,0);
  const totRev = lista.reduce((s,x)=>s+x.rev,0);
  const medalha = sortMode==='qtyDesc' || sortMode==='revDesc';
  // Categorias pro dropdown
  const cats = [...new Set((S.products||[]).flatMap(p => Array.isArray(p.categories)?p.categories:[p.category||p.categoria]).filter(Boolean))].sort((a,b)=>String(a).localeCompare(String(b),'pt-BR'));
  const optSort = (v,l)=>`<option value="${v}" ${sortMode===v?'selected':''}>${l}</option>`;

  // ── 💡 Leitura dos produtos (Marcia 02/dez) — período todo, sem os filtros da tabela ──
  const _leituraProd = (() => {
    if (_relLoading || !validos.length) return '';
    const P = _leitPrev;
    const agg = (arr) => {
      const m = {}; let tot = 0;
      arr.forEach(o => (Array.isArray(o.items) ? o.items : []).forEach(i => {
        const nm = _gNome(i), v = _gLinha(i);
        if (!m[nm]) m[nm] = { q: 0, v: 0 };
        m[nm].q += _gQtd(i); m[nm].v += v; tot += v;
      }));
      return { m, tot };
    };
    const A = agg(validos);
    const B = P && P.temPrev ? agg(P.prevValidos) : null;
    const arr = Object.entries(A.m).map(([nome, x]) => ({ nome, ...x }));
    if (!arr.length) return '';
    const fr = [];
    const topV = [...arr].sort((a, b) => b.v - a.v)[0];
    const topQ = [...arr].sort((a, b) => b.q - a.q || b.v - a.v)[0];
    if (A.tot > 0) fr.push(`🌹 Campeão em faturamento: <b>${esc(topV.nome)}</b> — ${$c(topV.v)} (${_gPct(topV.v / A.tot * 100, 0)} do valor em produtos, ${topV.q} un).`);
    if (topQ.nome !== topV.nome || A.tot <= 0) fr.push(`📦 Campeão em quantidade: <b>${esc(topQ.nome)}</b> — ${topQ.q} un (${$c(topQ.v)}).`);
    if (B && B.tot > 0 && A.tot > 0) {
      const nomes = new Set([...Object.keys(A.m), ...Object.keys(B.m)]);
      const lim = Math.max(A.tot, B.tot) * 0.02;
      const ds = [...nomes].map(n => ({ n, a: A.m[n]?.v || 0, b: B.m[n]?.v || 0 }))
        .filter(x => x.n !== '—' && Math.max(x.a, x.b) >= lim).map(x => ({ ...x, d: x.a - x.b }));
      const sobe = ds.filter(x => x.d > 0).sort((a, b) => b.d - a.d)[0];
      const desce = ds.filter(x => x.d < 0).sort((a, b) => a.d - b.d)[0];
      if (sobe) fr.push(`🚀 Mais cresceu: <b>${esc(sobe.n)}</b> — ${$c(sobe.a)} contra ${$c(sobe.b)} em ${esc(P.prevTxt)} (+${$c(sobe.d)}).`);
      if (desce) fr.push(`📉 Mais caiu: <b>${esc(desce.n)}</b> — ${$c(desce.a)} contra ${$c(desce.b)} em ${esc(P.prevTxt)} (−${$c(-desce.d)}).`);
    }
    // Adicionais (categoria "Adicionais" do catálogo — mesma detecção das comissões)
    if ((S.products || []).length && A.tot > 0) {
      const isAd = makeIsAdicional(S.products);
      const adic = (lista) => {
        let v = 0, ped = 0, comAd = 0;
        lista.forEach(o => {
          const its = Array.isArray(o.items) ? o.items : [];
          if (!its.length) return;
          ped++; let tem = false;
          its.forEach(i => { if (isAd(i)) { v += _gLinha(i); tem = true; } });
          if (tem) comAd++;
        });
        return { v, pctPed: ped ? comAd / ped * 100 : 0, ped };
      };
      const ad = adic(validos);
      if (ad.v > 0) {
        const adB = P && P.temPrev ? adic(P.prevValidos) : null;
        fr.push(`🍫 Adicionais somaram <b>${$c(ad.v)}</b> (${_gPct(ad.v / A.tot * 100, 0)} do valor em produtos) e apareceram em ${_gPct(ad.pctPed, 0)} dos pedidos${adB && adB.ped ? ` (antes ${_gPct(adB.pctPed, 0)})` : ''}.`);
      }
    }
    // Produtos ativos sem nenhuma venda (activeOnSite = site · ativo = PDV)
    if (!['hoje', 'ontem'].includes(period) && (S.products || []).length) {
      const vendidos = new Set(arr.map(x => x.nome.toLowerCase()));
      const ativo = (p) => {
        if (p.activeOnSite === true || p.ativo === true || p.active === true) return true;
        return p.activeOnSite == null && p.ativo == null && p.active !== false;
      };
      const parados = (S.products || []).filter(p => {
        const nm = String(p.name || p.nome || '').trim();
        return nm && ativo(p) && !vendidos.has(nm.toLowerCase());
      });
      if (parados.length) fr.push(`💤 ${parados.length} produto(s) ativo(s) sem nenhuma venda em ${esc(periodLabel)} (ex.: ${parados.slice(0, 3).map(p => esc(String(p.name || p.nome).trim())).join(', ')}) — vale revisar foto, preço ou se ainda devem ficar ativos. Marque “Incluir sem vendas” para ver a lista.`);
    }
    return _leituraCard('💡 Leitura dos produtos', fr, `Considera todas as vendas confirmadas do período (sem os filtros da tabela)${P && P.temPrev ? `; comparação com os mesmos dias de ${esc(P.prevTxt)}` : (P && P.prev && P.carregando ? ' (carregando o período anterior…)' : '')}.`);
  })();

  return `
${_abasProd}
${_leituraProd}
<div class="card">
  <div class="card-title">🌹 Relatório de Produtos — ${periodLabel}</div>
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">
    <select class="fi" id="rel-prod-sort" style="max-width:210px;">
      ${optSort('qtyDesc','🔝 Mais vendidos (qtd)')}
      ${optSort('qtyAsc','🔻 Menos vendidos (qtd)')}
      ${optSort('revDesc','💰 Maior receita')}
      ${optSort('revAsc','💸 Menor receita')}
      ${optSort('nome','🔤 Nome (A→Z)')}
    </select>
    <select class="fi" id="rel-prod-cat" style="max-width:190px;">
      <option value="">Todas as categorias</option>
      ${cats.map(c=>`<option value="${esc(c)}" ${catSel===c?'selected':''}>${esc(c)}</option>`).join('')}
    </select>
    <input class="fi" id="rel-prod-search" placeholder="🔍 Buscar produto..." value="${esc(S._relProdSearch||'')}" style="max-width:200px;"/>
    <label style="display:flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;white-space:nowrap;">
      <input type="checkbox" id="rel-prod-zero" ${incluirZero?'checked':''}/> Incluir sem vendas
    </label>
  </div>
  ${lista.length===0?`<div class="empty"><div class="empty-icon">🌹</div><p>Nenhum produto encontrado no período</p></div>`:`
  <div style="font-size:12px;color:var(--muted);margin-bottom:6px;"><strong>${lista.length}</strong> produto(s) · <strong>${totQty}</strong> un · <strong>${$c(totRev)}</strong></div>
  <div class="tw"><table>
    <thead><tr><th>#</th><th>Produto</th><th>Categoria</th><th>Qtd Vendida</th><th>Receita</th><th>% Receita</th></tr></thead>
    <tbody>
    ${lista.map((x,i)=>`<tr style="${medalha&&i<3?'background:var(--petal)':''}">
      <td style="font-weight:700;color:${medalha&&i===0?'var(--gold)':medalha&&i===1?'var(--muted)':medalha&&i===2?'#CD7F32':'var(--ink)'}">${medalha&&i<3?['🥇','🥈','🥉'][i]:'#'+(i+1)}</td>
      <td style="font-weight:600">${esc(x.nome)}</td>
      <td style="font-size:11px;color:var(--muted)">${esc(x.cat||'—')}</td>
      <td><span class="tag ${x.qty===0?'t-gray':'t-blue'}">${x.qty} un</span></td>
      <td style="font-weight:700;color:var(--leaf)">${$c(x.rev)}</td>
      <td style="font-size:11px;color:var(--muted)">${totRev>0?Math.round((x.rev/totRev)*100):'0'}%</td>
    </tr>`).join('')}
    <tr style="background:var(--cream);font-weight:700;">
      <td colspan="3">TOTAL</td>
      <td>${totQty} un</td>
      <td>${$c(totRev)}</td>
      <td>100%</td>
    </tr>
    </tbody>
  </table></div>`}
</div>`;
})():''}

<!-- TAB: VENDAS DETALHADO -->
${tab==='vendas'?`
<div class="card">
  <div class="card-title">💰 Vendas Detalhadas — ${periodLabel}
    <span style="font-size:11px;color:var(--muted);">${validos.length} pedidos · ${$c(fat)}</span>
  </div>
  ${validos.length===0?`<div class="empty"><div class="empty-icon">💰</div><p>Sem vendas no período</p></div>`:`
  <div class="tw"><table>
    <thead><tr><th>#</th><th>Cliente</th><th>Unidade</th><th>Itens</th><th>Pgto</th><th>Total</th><th>Status</th><th>Data</th></tr></thead>
    <tbody>
    ${validos.map(o=>`<tr>
      <td style="color:var(--rose);font-weight:600">${fmtOrderNum(o)}</td>
      <td style="font-weight:500">${o.client?.name||o.clientName||'—'}</td>
      <td style="font-size:10px"><span class="tag t-gray">${o.unit||'—'}</span></td>
      <td style="font-size:11px;color:var(--muted)">${(o.items||[]).map(i=>`${i.qty}x ${i.name}`).join(', ').substring(0,30)||'—'}</td>
      <td><span class="tag t-gray" style="font-size:9px">${o.payment||'—'}</span></td>
      <td style="font-weight:600">${$c(o.total)}</td>
      <td><span class="tag ${sc(o.status)}">${o.status}</span></td>
      <td style="font-size:11px">${$d(o.createdAt)}</td>
    </tr>`).join('')}
    </tbody>
  </table></div>`}
</div>`:''}

<!-- TAB: VENDAS POR UNIDADE -->
${tab==='vendasUnidade'?(()=>{
  // Agrega vendas por unidade no periodo (ja filtrado em `validos`).
  // 'validos' EXCLUI 'Cancelado' — pedidos cancelados nao entram aqui.
  const fProdRel = (S._relProdFilter||'').toLowerCase().trim();
  const fValMin  = parseFloat(S._relValMin)||0;
  const fValMax  = parseFloat(S._relValMax)||0;
  const fPagRel  = (S._relPagFilter||'').trim();
  const fDateRel1 = S._relTabDate1||'';
  const fDateRel2 = S._relTabDate2||'';

  const matchesProd = (o) => {
    if (!fProdRel) return true;
    return (o.items||[]).some(i => String(i.name||i.nome||'').toLowerCase().includes(fProdRel));
  };
  const matchesValor = (o) => {
    const t = o.total||0;
    if (fValMin && t < fValMin) return false;
    if (fValMax && t > fValMax) return false;
    return true;
  };
  const matchesPag = (o) => {
    if (!fPagRel) return true;
    const pg = (o.payment || o.paymentMethod || '').toLowerCase();
    return pg.includes(fPagRel.toLowerCase());
  };
  // REMOVIDO o filtro de data interno da aba. ANTES tinha 2 filtros de data
  // (o global "Hoje/Semana/Mes/Custom" + os 2 inputs Data Inicial/Final
  // desta aba) e davam resultados diferentes. AGORA usa SO o filtro global
  // do relatorio (S._relPeriod + dt1Str/dt2Str via inPeriod). Conflitos resolvidos.

  // Lista APENAS pedidos validos (sem Cancelados) que passem nos filtros.
  // REGRA: relatorio "Vendas por Unidade" mostra SO o que foi VENDIDO/LANCADO
  // no periodo (createdAt). Pedidos de outros dias com entrega agendada
  // pra hoje aparecem na aba "Operacao" do modulo Pedidos, NAO aqui.
  const lista = validos.filter(o =>
    matchesProd(o) && matchesValor(o) && matchesPag(o)
  );

  // ── PEDIDOS CANCELADOS no periodo (NAO entram no total) ────
  const cancelados = filtered.filter(o =>
    o.status === 'Cancelado' && matchesProd(o) && matchesValor(o) && matchesPag(o)
  );
  // ── PEDIDOS AGUARDANDO PAGAMENTO no periodo ────────────────
  // REGRA ROBUSTA: aguardando = pedido nao-cancelado E que NAO entrou
  // em "validos" (i.e. pagamento nao confirmado, qualquer que seja o
  // paymentStatus). Antes enumeravamos status especificos e perdiamos
  // casos limites (ex: "Ag. Pagamento na Entrega" sem status Entregue).
  const _validosSet = new Set(validos.map(o => String(o._id)));
  const aguardando = filtered.filter(o => {
    if (o.status === 'Cancelado') return false;
    if (_validosSet.has(String(o._id))) return false; // ja entrou no total
    return matchesProd(o) && matchesValor(o) && matchesPag(o);
  });

  const porUnidade = {};
  lista.forEach(o => {
    const uni = unidadeDeVenda(o); // 06/jun/2026: por canal
    if (!porUnidade[uni]) porUnidade[uni] = { qty:0, total:0, itens:0 };
    porUnidade[uni].qty++;
    porUnidade[uni].total += (o.total||0);
    porUnidade[uni].itens += (o.items||[]).reduce((s,i)=>s+(i.qty||1),0);
  });
  const linhas = Object.entries(porUnidade).sort((a,b)=>b[1].total-a[1].total);
  const totalGeral = linhas.reduce((s,[,d])=>s+d.total, 0);

  // ── COMPARATIVO ENTRE UNIDADES: atual vs período anterior ───
  const porUnidadeAnt = {};
  prevValidos.forEach(o => {
    const uni = unidadeDeVenda(o); // 06/jun/2026: por canal
    if (!porUnidadeAnt[uni]) porUnidadeAnt[uni] = { qty:0, total:0 };
    porUnidadeAnt[uni].qty++;
    porUnidadeAnt[uni].total += (o.total||0);
  });
  // Renderiza gráfico SVG de barras agrupadas por unidade (atual vs anterior)
  const _renderUnidadeCompareChart = () => {
    if (!prevRange) return '';
    const unidadesSet = new Set([...Object.keys(porUnidade), ...Object.keys(porUnidadeAnt)]);
    if (unidadesSet.size === 0) return '';
    const dataUni = [...unidadesSet].map(u => ({
      uni: u,
      atual: porUnidade[u]?.total || 0,
      ant:   porUnidadeAnt[u]?.total || 0,
    })).sort((a,b) => (b.atual + b.ant) - (a.atual + a.ant));
    const maxVal = Math.max(...dataUni.map(d => Math.max(d.atual, d.ant)), 1);
    const w = 740, h = 240, padL = 60, padR = 20, padT = 20, padB = 56;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const groupW = innerW / dataUni.length;
    const barW = Math.min(groupW * 0.32, 30);
    const fmtBrl = (v) => v >= 1000 ? `R$${(v/1000).toFixed(1)}k` : `R$${Math.round(v)}`;
    const bars = dataUni.map((d, i) => {
      const cx = padL + i * groupW + groupW/2;
      const hAtual = (d.atual / maxVal) * innerH;
      const hAnt   = (d.ant   / maxVal) * innerH;
      const yAtual = padT + innerH - hAtual;
      const yAnt   = padT + innerH - hAnt;
      const xAnt   = cx - barW - 2;
      const xAtual = cx + 2;
      const variUni = d.ant > 0 ? ((d.atual - d.ant) / d.ant) * 100 : (d.atual > 0 ? 100 : 0);
      const corVar = variUni >= 0 ? '#15803D' : '#991B1B';
      const uniShort = d.uni.replace('Loja ', '').slice(0, 14);
      return `
        <rect x="${xAnt}" y="${yAnt}" width="${barW}" height="${hAnt}" fill="#CBD5E1" rx="3">
          <title>${d.uni}: ${fmtBrl(d.ant)} (anterior)</title>
        </rect>
        <rect x="${xAtual}" y="${yAtual}" width="${barW}" height="${hAtual}" fill="#9F1239" rx="3">
          <title>${d.uni}: ${fmtBrl(d.atual)} (atual)</title>
        </rect>
        <text x="${cx}" y="${yAtual - 4}" text-anchor="middle" font-size="10" fill="#9F1239" font-weight="700">${fmtBrl(d.atual)}</text>
        <text x="${cx}" y="${h - padB + 14}" text-anchor="middle" font-size="11" fill="#1E293B" font-weight="600">${uniShort}</text>
        <text x="${cx}" y="${h - padB + 28}" text-anchor="middle" font-size="9" fill="${corVar}" font-weight="700">${variUni >= 0 ? '▲' : '▼'} ${Math.abs(variUni).toFixed(0)}%</text>
      `;
    }).join('');
    const grid = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const y = padT + innerH - innerH * f;
      const v = maxVal * f;
      return `
        <line x1="${padL}" y1="${y}" x2="${w-padR}" y2="${y}" stroke="#E2E8F0" stroke-dasharray="2 3"/>
        <text x="${padL-5}" y="${y+3}" text-anchor="end" font-size="9" fill="#94A3B8">${fmtBrl(v)}</text>
      `;
    }).join('');

    return `
      <div class="card" style="margin-bottom:14px;">
        <div class="card-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <span>🏪 Comparativo entre Unidades — ${periodLabel} vs ${prevRange.label}</span>
          <span style="display:flex;gap:14px;font-size:11px;font-weight:500;">
            <span style="display:flex;align-items:center;gap:5px;"><span style="width:12px;height:12px;background:#9F1239;border-radius:2px;display:inline-block;"></span>Atual</span>
            <span style="display:flex;align-items:center;gap:5px;"><span style="width:12px;height:12px;background:#CBD5E1;border-radius:2px;display:inline-block;"></span>${prevRange.label}</span>
          </span>
        </div>
        <svg viewBox="0 0 ${w} ${h}" width="100%" preserveAspectRatio="xMidYMid meet" style="display:block;">
          ${grid}
          ${bars}
        </svg>
      </div>
    `;
  };
  const unidadeCompareChartHtml = _renderUnidadeCompareChart();

  // Agregacao por forma de pagamento (cruzado com unidade)
  const porPag = {};
  const pagPorUnidade = {}; // { 'Pix': { 'CDLE': { qty, total }, 'Allegro': {...} } }
  lista.forEach(o => {
    const uni = unidadeDeVenda(o); // 06/jun/2026: por canal
    for (const { forma: pg, valor: _vlr } of formasDoPedido(o)) { // múltiplo dividido (Marcia 02/dez)
    if (!porPag[pg]) porPag[pg] = { qty:0, total:0 };
    porPag[pg].qty++;
    porPag[pg].total += _vlr;
    if (!pagPorUnidade[pg]) pagPorUnidade[pg] = {};
    if (!pagPorUnidade[pg][uni]) pagPorUnidade[pg][uni] = { qty:0, total:0 };
    pagPorUnidade[pg][uni].qty++;
    pagPorUnidade[pg][uni].total += _vlr;
    }
  });

  const allPagamentos = ['Pix','Cartão','Cartão Crédito','Cartão Débito','Dinheiro','Pagar na Entrega','Boleto'];

  // ── 💡 Leitura por unidade (Marcia 02/dez) — respeita os filtros desta aba ──
  const _leituraUni = (() => {
    if (_relLoading || !linhas.length) return '';
    const P = _leitPrev;
    const fr = [];
    const nomeU = (u) => esc(String(u));
    const [u0, d0] = linhas[0];
    fr.push(`🏪 <b>${nomeU(u0)}</b> é a unidade que mais vende: ${$c(d0.total)} em ${d0.qty} pedido(s)${linhas.length >= 2 && totalGeral > 0 ? ` — ${_gPct(d0.total / totalGeral * 100, 0)} do total` : ''}.`);
    if (P && P.temPrev) {
      const ant = {}; let totAnt = 0;
      P.prevValidos.filter(o => matchesProd(o) && matchesValor(o) && matchesPag(o)).forEach(o => {
        const u = unidadeDeVenda(o), v = Number(o.total) || 0;
        ant[u] = (ant[u] || 0) + v; totAnt += v;
      });
      if (totAnt > 0) {
        const d = (totalGeral - totAnt) / totAnt * 100;
        fr.push(`${d >= 0 ? '📈' : '📉'} No total, ${$c(totalGeral)} contra ${$c(totAnt)} em ${esc(P.prevTxt)} (${d >= 0 ? '+' : '−'}${_gPct(Math.abs(d), 0)}).`);
        const us = new Set([...Object.keys(porUnidade), ...Object.keys(ant)]);
        const lim = Math.max(totalGeral, totAnt) * 0.03;
        const ds = [...us].map(u => ({ u, a: porUnidade[u]?.total || 0, b: ant[u] || 0 }))
          .filter(x => Math.max(x.a, x.b) >= lim)
          .map(x => ({ ...x, d: x.a - x.b, p: x.b > 0 ? (x.a - x.b) / x.b * 100 : null }));
        if (ds.length >= 2) {
          const sobe = ds.filter(x => x.d > 0 && (x.p == null || x.p >= 5)).sort((a, b) => b.d - a.d)[0];
          const desce = ds.filter(x => x.d < 0 && x.p != null && x.p <= -5).sort((a, b) => a.d - b.d)[0];
          if (sobe) fr.push(`🚀 <b>${nomeU(sobe.u)}</b> foi a que mais cresceu: +${$c(sobe.d)}${sobe.p != null ? ` (+${_gPct(sobe.p, 0)})` : ''}.`);
          if (desce) fr.push(`⚠️ <b>${nomeU(desce.u)}</b> foi a que mais caiu: −${$c(-desce.d)} (−${_gPct(Math.abs(desce.p), 0)}).`);
        }
      }
    }
    const elig = linhas.filter(([, d]) => d.qty >= 5);
    if (elig.length >= 2) {
      const tkU = ([, d]) => d.total / d.qty;
      const ordT = [...elig].sort((a, b) => tkU(b) - tkU(a));
      const hi = ordT[0], lo = ordT[ordT.length - 1];
      fr.push(`🧾 Ticket médio: maior em <b>${nomeU(hi[0])}</b> (${$c(tkU(hi))}) e menor em <b>${nomeU(lo[0])}</b> (${$c(tkU(lo))}).`);
    }
    const pags = linhas.slice(0, 3).map(([u]) => {
      const formas = Object.entries(pagPorUnidade).map(([pg, m]) => ({ pg, v: m[u]?.total || 0 })).filter(x => x.v > 0);
      const tot = formas.reduce((s, x) => s + x.v, 0);
      const top = formas.sort((a, b) => b.v - a.v)[0];
      return top && tot > 0 ? `${nomeU(u)} → <b>${esc(top.pg)}</b> (${_gPct(top.v / tot * 100, 0)})` : '';
    }).filter(Boolean);
    if (pags.length) fr.push(`💳 Pagamento predominante: ${pags.join(' · ')}.`);
    if (aguardando.length) {
      const vAg = aguardando.reduce((s, o) => s + (Number(o.total) || 0), 0);
      fr.push(`⏳ ${aguardando.length} pedido(s) (${$c(vAg)}) ainda aguardando confirmação de pagamento — não entram nos totais até confirmar.`);
    }
    const nota = P && P.temPrev
      ? `Comparação com os mesmos dias de ${esc(P.prevTxt)} (mesma regra da aba Geral)${period === 'mes' ? ' — o gráfico abaixo compara com o mês anterior inteiro' : ''}.`
      : (P && P.prev && P.carregando ? 'Carregando o período anterior…' : '');
    return _leituraCard('💡 Leitura por unidade', fr, nota);
  })();

  return `
${_leituraUni}
${unidadeCompareChartHtml}
<div class="card" style="margin-bottom:14px;">
  <div class="card-title">🏪 Vendas por Unidade — ${periodLabel}
    <span class="tag" style="background:#D1FAE5;color:#047857;font-size:10px;margin-left:6px;" title="Apenas pedidos com pagamento Aprovado/Pago aparecem nos totais">✅ Pagamento confirmado</span>
    <span class="tag" style="background:#FEE2E2;color:#991B1B;font-size:10px;margin-left:4px;">⛔ Cancelados não contam</span>
    <span class="tag" style="background:#DBEAFE;color:#1E40AF;font-size:10px;margin-left:4px;" title="Conta apenas o que foi VENDIDO/LANÇADO no período. Pedidos com entrega agendada (vendidos em outros dias) NÃO entram aqui — veja aba Operação no módulo Pedidos">📅 Vendidos no período</span>
  </div>
  <div style="font-size:11px;color:var(--muted);padding:6px 10px;background:#FEF3C7;border:1px dashed #F59E0B;border-radius:6px;margin-bottom:8px;line-height:1.5;">
    💡 <strong>Datas:</strong> use o filtro de período no topo (Hoje / Semana / Mês / Personalizado). O critério é a <strong>data de lançamento do pedido</strong> (mesmo do módulo Pedidos > Vendas de Hoje).
  </div>
  <div class="fr3" style="align-items:end;">
    <div class="fg"><label class="fl">💳 Forma de pagamento</label>
      <select class="fi" id="rep-pag-filter">
        <option value="">Todas</option>
        ${allPagamentos.map(p => `<option value="${p}" ${fPagRel===p?'selected':''}>${p}</option>`).join('')}
      </select>
    </div>
    <div class="fg"><label class="fl">🌹 Filtrar por produto</label>
      <input type="text" class="fi" id="rep-prod-filter" placeholder="Ex: Rosa, Buque..." value="${S._relProdFilter||''}"/>
    </div>
    <div class="fg" style="display:flex;gap:6px;">
      <div style="flex:1;"><label class="fl">Valor min (R$)</label>
        <input type="number" class="fi" id="rep-val-min" placeholder="0" value="${S._relValMin||''}"/>
      </div>
      <div style="flex:1;"><label class="fl">Valor max (R$)</label>
        <input type="number" class="fi" id="rep-val-max" placeholder="9999" value="${S._relValMax||''}"/>
      </div>
    </div>
  </div>
  <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;padding:10px 14px;background:linear-gradient(135deg,#FDF4F7,#fff);border-radius:8px;">
    <div>
      <div style="font-size:11px;color:var(--muted);">Total no período</div>
      <div style="font-size:20px;font-weight:900;color:var(--leaf);">${$c(totalGeral)}</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:11px;color:var(--muted);">Pedidos válidos (sem Cancelados)</div>
      <div style="font-size:20px;font-weight:900;color:var(--ink);">${lista.length}</div>
    </div>
    ${(fProdRel||fValMin||fValMax||fPagRel) ? `<button class="btn btn-ghost btn-sm" id="btn-rep-vu-clear" style="color:var(--red);">🗑️ Limpar filtros</button>` : ''}
  </div>
</div>

<div class="g2">
  <div class="card">
    <div class="card-title">📊 Resumo por Unidade</div>
    ${linhas.length===0 ? `<div class="empty"><p>Nenhuma venda no período.</p></div>` : `
    <div style="overflow-x:auto;"><table>
      <thead><tr><th>Unidade</th><th>Pedidos</th><th>Itens</th><th>Faturamento</th><th>%</th></tr></thead>
      <tbody>
        ${linhas.map(([uni, d]) => `<tr>
          <td><strong>${uni}</strong></td>
          <td>${d.qty}</td>
          <td>${d.itens}</td>
          <td style="color:var(--leaf);font-weight:700;">${$c(d.total)}</td>
          <td>${totalGeral ? Math.round((d.total/totalGeral)*100) : 0}%</td>
        </tr>`).join('')}
      </tbody>
      <tfoot>
        <tr style="background:var(--leaf-l);font-weight:800;">
          <td>🏆 TOTAL GERAL</td>
          <td>${linhas.reduce((s,[,d])=>s+d.qty,0)}</td>
          <td>${linhas.reduce((s,[,d])=>s+d.itens,0)}</td>
          <td style="color:var(--leaf);">${$c(totalGeral)}</td>
          <td>100%</td>
        </tr>
      </tfoot>
    </table></div>`}
  </div>
  <div class="card">
    <div class="card-title">💳 Por Forma de Pagamento</div>
    ${Object.keys(porPag).length===0 ? `<div class="empty"><p>Sem dados.</p></div>` : `
    <div style="overflow-x:auto;"><table>
      <thead><tr><th>Forma</th><th>Pedidos</th><th>Total</th><th>%</th></tr></thead>
      <tbody>
        ${Object.entries(porPag).sort((a,b)=>b[1].total-a[1].total).map(([pg, d]) => `<tr>
          <td><strong>${pg}</strong></td>
          <td>${d.qty}</td>
          <td style="color:var(--leaf);font-weight:700;">${$c(d.total)}</td>
          <td>${totalGeral ? Math.round((d.total/totalGeral)*100) : 0}%</td>
        </tr>`).join('')}
      </tbody>
      <tfoot>
        <tr style="background:#FCE7F0;font-weight:800;">
          <td>💰 TOTAL</td>
          <td>${Object.values(porPag).reduce((s,d)=>s+d.qty,0)}</td>
          <td style="color:var(--leaf);">${$c(totalGeral)}</td>
          <td>100%</td>
        </tr>
      </tfoot>
    </table></div>`}
  </div>
</div>

<div class="card" style="margin-top:14px;background:linear-gradient(135deg,#FAF5FF,#fff);border:2px solid #DDD6FE;">
  <div class="card-title" style="color:#5B21B6;">
    🔀 Cruzamento Forma de Pagamento × Unidade — ${periodLabel}
    <span class="tag" style="background:#EDE9FE;color:#5B21B6;font-size:10px;margin-left:6px;">heatmap por valor</span>
  </div>
  <div style="font-size:11px;color:#6D28D9;padding:6px 10px;background:#F5F3FF;border-radius:6px;margin-bottom:10px;line-height:1.5;">
    💡 Veja quanto cada <strong>forma de pagamento</strong> gerou em cada <strong>unidade</strong>. Células com cor mais forte = maior faturamento. Hover mostra qtd. de pedidos.
  </div>
  ${Object.keys(pagPorUnidade).length===0 ? `<div class="empty"><p>Sem dados.</p></div>` : (() => {
    // Calcula o maior valor de uma celula pra escala do heatmap
    let maxCell = 0;
    for (const pg of Object.keys(pagPorUnidade)) {
      for (const uni of Object.keys(pagPorUnidade[pg])) {
        const v = pagPorUnidade[pg][uni].total;
        if (v > maxCell) maxCell = v;
      }
    }
    const colorFor = (v) => {
      if (!v || !maxCell) return '';
      const intensity = Math.min(1, v / maxCell);
      const alpha = (0.08 + intensity * 0.45).toFixed(2);
      return `background:rgba(124,58,237,${alpha});`;
    };
    return `
    <div style="overflow-x:auto;"><table style="font-size:12.5px;">
      <thead><tr>
        <th style="text-align:left;">Forma Pagto.</th>
        ${linhas.map(([uni]) => `<th style="text-align:right;">${uni}</th>`).join('')}
        <th style="text-align:right;background:#EDE9FE;color:#5B21B6;">Total da forma</th>
        <th style="text-align:right;background:#EDE9FE;color:#5B21B6;">% do geral</th>
      </tr></thead>
      <tbody>
        ${Object.entries(pagPorUnidade).sort((a,b)=>{
          const ta = Object.values(a[1]).reduce((s,d)=>s+d.total,0);
          const tb = Object.values(b[1]).reduce((s,d)=>s+d.total,0);
          return tb - ta;
        }).map(([pg, perUni]) => {
          const linha = linhas.map(([uni]) => {
            const v = perUni[uni];
            if (!v) return `<td style="text-align:right;color:#CBD5E1;">—</td>`;
            return `<td style="text-align:right;${colorFor(v.total)}" title="${v.qty} pedido${v.qty===1?'':'s'} · média R$ ${(v.total/Math.max(1,v.qty)).toFixed(2).replace('.',',')}">
              <div style="font-weight:700;color:#1E293B;">${$c(v.total)}</div>
              <div style="font-size:10px;color:#7C3AED;font-weight:600;">${v.qty} pd.</div>
            </td>`;
          }).join('');
          const totalPg = Object.values(perUni).reduce((s,d)=>s+d.total,0);
          const qtyPg   = Object.values(perUni).reduce((s,d)=>s+d.qty,0);
          const pct = totalGeral ? Math.round((totalPg/totalGeral)*100) : 0;
          return `<tr>
            <td><strong>${pg}</strong></td>
            ${linha}
            <td style="text-align:right;background:#EDE9FE;font-weight:800;color:#5B21B6;">
              <div>${$c(totalPg)}</div>
              <div style="font-size:10px;font-weight:600;opacity:.85;">${qtyPg} pd.</div>
            </td>
            <td style="text-align:right;background:#EDE9FE;color:#5B21B6;font-weight:700;">${pct}%</td>
          </tr>`;
        }).join('')}
      </tbody>
      <tfoot>
        <tr style="background:linear-gradient(135deg,#5B21B6,#7C3AED);color:#fff;font-weight:800;">
          <td>💰 TOTAL por unidade</td>
          ${linhas.map(([,d]) => `<td style="text-align:right;color:#fff;">${$c(d.total)}<br><span style="font-size:10px;opacity:.85;font-weight:600;">${d.qty} pd.</span></td>`).join('')}
          <td style="text-align:right;color:#fff;">${$c(totalGeral)}</td>
          <td style="text-align:right;color:#fff;">100%</td>
        </tr>
      </tfoot>
    </table></div>
    <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:8px;font-size:10.5px;color:var(--muted);">
      <span>Intensidade:</span>
      <span style="display:inline-flex;align-items:center;gap:3px;">
        ${[0.1,0.25,0.4,0.55].map(a => `<span style="display:inline-block;width:18px;height:14px;background:rgba(124,58,237,${a});border-radius:2px;"></span>`).join('')}
      </span>
      <span>menor → maior</span>
    </div>`;
  })()}
</div>

<div class="card" style="margin-top:14px;">
  <div class="card-title">📋 Pedidos do período (${lista.length})</div>
  ${lista.length===0 ? `<div class="empty"><p>Nenhum pedido.</p></div>` : `
  <div style="max-height:400px;overflow-y:auto;"><table>
    <thead><tr><th>Pedido</th><th>Unidade</th><th>Cliente</th><th>Pagamento</th><th>Total</th></tr></thead>
    <tbody>
      ${lista.slice(0,200).map(o => `<tr>
        <td><strong>${fmtOrderNum(o)}</strong></td>
        <td><span class="tag t-rose" style="font-size:10px;">${o.saleUnit||o.unit||'—'}</span></td>
        <td style="font-size:11px;">${o.client?.name||o.clientName||'—'}</td>
        <td style="font-size:11px;">${o.payment||'—'}</td>
        <td style="font-weight:600;">${$c(o.total)}</td>
      </tr>`).join('')}
    </tbody>
  </table></div>`}
</div>

<!-- ── PEDIDOS CANCELADOS (NÃO entram no total) ── -->
<div class="card" style="margin-top:14px;background:#FEF2F2;border:1px solid #FECACA;">
  <div class="card-title" style="color:#991B1B;">
    🚫 Pedidos Cancelados no período (${cancelados.length})
    ${cancelados.length > 0 ? `<span style="font-size:11px;font-weight:600;color:#991B1B;opacity:.8;">— soma: ${$c(cancelados.reduce((s,o)=>s+(Number(o.total)||0),0))} (NÃO conta no faturamento)</span>` : ''}
  </div>
  ${cancelados.length===0 ? `<div class="empty" style="padding:14px;"><p style="font-size:12px;color:#991B1B;">Nenhum pedido cancelado no período. 🎉</p></div>` : `
  <div style="overflow-x:auto;max-height:420px;overflow-y:auto;"><table style="font-size:12px;">
    <thead><tr style="background:#FEE2E2;color:#991B1B;">
      <th>Nº Pedido</th>
      <th>Data da Venda</th>
      <th>Cliente</th>
      <th>Produto(s)</th>
      <th>Valor</th>
      <th>Motivo do Cancelamento</th>
    </tr></thead>
    <tbody>
      ${cancelados.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0,500).map(o => {
        const produtos = (o.items||[]).map(i => `${i.qty||1}× ${i.name||i.nome||''}`).join(', ') || '—';
        const motivo = o.motivoCancelamento || o.cancelMotivo || o.cancellationReason || o.cancelReason || '';
        const cancEm = o.canceladoEm ? new Date(o.canceladoEm).toLocaleDateString('pt-BR') : '';
        return `<tr>
          <td><strong style="color:#991B1B;">${fmtOrderNum(o)}</strong></td>
          <td style="font-size:11px;white-space:nowrap;">${$d(o.createdAt)}</td>
          <td style="font-size:11px;">${esc(o.client?.name||o.clientName||'—')}</td>
          <td style="font-size:11px;max-width:260px;">${esc(produtos.substring(0, 80))}${produtos.length > 80 ? '…' : ''}</td>
          <td style="font-weight:700;color:#991B1B;white-space:nowrap;">${$c(o.total)}</td>
          <td style="font-size:11px;color:#7F1D1D;font-style:${motivo?'normal':'italic'};">
            ${motivo ? esc(motivo) : '<span style="color:#9CA3AF;">— sem motivo registrado</span>'}
            ${cancEm ? `<div style="font-size:9px;color:#9CA3AF;margin-top:2px;">Cancelado em ${cancEm}</div>` : ''}
          </td>
        </tr>`;
      }).join('')}
    </tbody>
    <tfoot><tr style="background:#FECACA;font-weight:800;">
      <td colspan="4">TOTAL CANCELADO (informativo, NÃO entra no faturamento)</td>
      <td style="color:#991B1B;">${$c(cancelados.reduce((s,o)=>s+(Number(o.total)||0),0))}</td>
      <td></td>
    </tr></tfoot>
  </table></div>`}
</div>

<!-- ── PEDIDOS AGUARDANDO PAGAMENTO (NÃO entram no total) ── -->
<div class="card" style="margin-top:14px;background:#FFFBEB;border:1px solid #FDE68A;">
  <div class="card-title" style="color:#92400E;">
    ⏳ Pedidos Aguardando Pagamento no período (${aguardando.length})
    ${aguardando.length > 0 ? `<span style="font-size:11px;font-weight:600;color:#92400E;opacity:.8;">— soma: ${$c(aguardando.reduce((s,o)=>s+(Number(o.total)||0),0))} (a receber, NÃO conta no faturamento ainda)</span>` : ''}
  </div>
  ${aguardando.length===0 ? `<div class="empty" style="padding:14px;"><p style="font-size:12px;color:#92400E;">Nenhum pedido aguardando pagamento. 👌</p></div>` : `
  <div style="max-height:340px;overflow-y:auto;"><table style="font-size:12px;">
    <thead><tr style="background:#FEF3C7;color:#92400E;">
      <th>Pedido</th><th>Unidade</th><th>Cliente</th><th>Pagamento</th><th>Status pgto</th><th>Valor</th><th>Data</th>
    </tr></thead>
    <tbody>
      ${aguardando.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0,500).map(o => `<tr>
        <td><strong style="color:#92400E;">${fmtOrderNum(o)}</strong></td>
        <td>${esc(o.saleUnit||o.unit||'—')}</td>
        <td>${esc(o.client?.name||o.clientName||'—')}</td>
        <td>${esc(o.payment||'—')}</td>
        <td><span class="tag" style="background:#FEF3C7;color:#92400E;font-size:10px;">${esc(o.paymentStatus||'—')}</span></td>
        <td style="font-weight:700;color:#92400E;">${$c(o.total)}</td>
        <td style="font-size:10px;">${$d(o.createdAt)}</td>
      </tr>`).join('')}
    </tbody>
    ${aguardando.length > 0 ? `<tfoot><tr style="background:#FDE68A;font-weight:800;">
      <td colspan="5">TOTAL AGUARDANDO (informativo, a receber — NÃO conta no faturamento ainda)</td>
      <td style="color:#92400E;">${$c(aguardando.reduce((s,o)=>s+(Number(o.total)||0),0))}</td>
      <td></td>
    </tr></tfoot>` : ''}
  </table></div>`}
</div>`;
})():''}

<!-- TAB: CAIXA COMPLETO -->
${tab==='caixa'?(()=>{
  // ═══════════════════════════════════════════════════════════
  // RELATORIO ADMINISTRATIVO DE FECHAMENTOS DE CAIXA
  // Centraliza acompanhamento financeiro diario por loja:
  //   - Listagem dos fechamentos por dia/unidade
  //   - Abriu/fechou, horarios, sangrias/suprimentos, observacoes
  //   - Detalhamento de pagamentos cruzado com /orders
  //   - Botao "Gerar Recibo" pra cada caixa
  //   - Filtros: unidade, operadora, periodo (usa dt1/dt2 globais)
  // ═══════════════════════════════════════════════════════════

  // Carrega registros (cache em S._relCaixaRegs)
  if (!Array.isArray(S._relCaixaRegs)) {
    S._relCaixaRegs = []; // evita loop
    GET('/caixa').then(r => {
      S._relCaixaRegs = Array.isArray(r) ? r : [];
      import('../main.js').then(m => m.render()).catch(()=>{});
    }).catch(()=>{ S._relCaixaRegs = []; });
  }

  const fUni = (S._relCaixaUnit || '').trim();
  const fOp  = (S._relCaixaOp  || '').trim().toLowerCase();
  const allRegs = (S._relCaixaRegs || []).filter(r => r && r.date);

  // Filtra pela faixa de datas usando inPeriod (helper global) — funciona com
  // o filtro de periodo (hoje/semana/mes/custom) que ja existe no relatorio.
  const inDateRange = (dateStr) => {
    if (!dateStr) return false;
    const [y,m,d] = String(dateStr).split('-').map(Number);
    if (!y) return false;
    const dt = new Date(Date.UTC(y, m-1, d, 12, 0, 0)); // meio-dia UTC pra evitar TZ
    return inPeriod(dt);
  };

  const regs = allRegs.filter(r =>
    inDateRange(r.date) &&
    (!fUni || (r.unit||'') === fUni) &&
    (!fOp || (
      String(r.abertura?.usuario||'').toLowerCase().includes(fOp) ||
      String(r.fechamento?.usuario||'').toLowerCase().includes(fOp)
    ))
  ).sort((a,b) => (b.date||'').localeCompare(a.date||'') || (a.unit||'').localeCompare(b.unit||''));

  // Unidades disponiveis (das opcoes + das presentes nos registros)
  const unidadesPad = ['Loja Novo Aleixo', 'Loja Allegro Mall', 'CDLE'];
  const unidadesPresentes = [...new Set(allRegs.map(r => r.unit).filter(Boolean))];
  const allUnits = [...new Set([...unidadesPad, ...unidadesPresentes])];

  // Operadoras unicas (abriu OU fechou)
  const operadoras = [...new Set(allRegs.flatMap(r => [
    r.abertura?.usuario, r.fechamento?.usuario,
    ...(r.movimentos||[]).map(m => m.usuario),
  ]).filter(Boolean))].sort();

  // KPIs agregados
  const totalCaixas = regs.length;
  const fechados = regs.filter(r => r.fechamento).length;
  const abertos  = totalCaixas - fechados;
  const totalSangrias    = regs.reduce((s,r) => s + (r.movimentos||[]).filter(m=>m.tipo==='Sangria').reduce((a,b)=>a+(b.valor||0),0), 0);
  const totalSuprimentos = regs.reduce((s,r) => s + (r.movimentos||[]).filter(m=>m.tipo==='Suprimento').reduce((a,b)=>a+(b.valor||0),0), 0);
  const totalDiferencas  = regs.reduce((s,r) => s + (r.fechamento?.diferenca || 0), 0);
  const totalSaldoFinal  = regs.reduce((s,r) => s + (r.fechamento?.saldoFinal || 0), 0);

  // Helper: cruza orders do dia+unidade pra extrair detalhamento de pagamento
  const PAGOS = ['Pago','Aprovado','Pago na Entrega'];
  const ordersDoCaixa = (reg) => {
    return (S.orders||[]).filter(o => {
      if (o.status === 'Cancelado') return false;
      if (!PAGOS.includes(o.paymentStatus)) return false;
      const d = String(o.createdAt||'').slice(0,10);
      const u = o.unit || o.saleUnit || '';
      return d === reg.date && u === reg.unit;
    });
  };

  // Helper: detalhamento por forma de pagamento dum registro
  const breakdownPagto = (reg) => {
    const out = {};
    let total = 0, qty = 0;
    ordersDoCaixa(reg).forEach(o => {
      somarPorForma(out, o); // múltiplo dividido nas formas
      total += (o.total||0); qty++;
    });
    return { porPagto: out, totalVendas: total, qtyPedidos: qty };
  };

  // Helper: data formatada
  const fmtDateBr = (dateStr) => {
    if (!dateStr) return '—';
    const [y,m,d] = String(dateStr).split('-');
    return `${d}/${m}/${y}`;
  };

  // Helper: cor da diferenca
  const corDif = (v) => Math.abs(v||0) < 0.01 ? 'var(--leaf)' : (v < 0 ? 'var(--red)' : 'var(--gold)');

  return `
<div class="card" style="margin-bottom:14px;">
  <div class="card-title">💵 Relatório Administrativo de Caixa — ${periodLabel}</div>
  <div class="fr3" style="align-items:end;gap:10px;">
    <div class="fg"><label class="fl">Loja / Unidade</label>
      <select class="fi" id="rep-caixa-unit">
        <option value="">Todas as lojas</option>
        ${allUnits.map(u => `<option value="${u}" ${fUni===u?'selected':''}>${u}</option>`).join('')}
      </select>
    </div>
    <div class="fg"><label class="fl">Funcionária (abriu ou fechou)</label>
      <select class="fi" id="rep-caixa-op">
        <option value="">Todas</option>
        ${operadoras.map(n => `<option value="${n}" ${fOp===n.toLowerCase()?'selected':''}>${n}</option>`).join('')}
      </select>
    </div>
    <div class="fg" style="display:flex;align-items:flex-end;gap:6px;">
      <button class="btn btn-ghost btn-sm" id="btn-caixa-reload" style="height:38px;">🔄 Recarregar</button>
    </div>
  </div>
  <div style="margin-top:6px;font-size:11px;color:var(--muted);font-style:italic;">
    💡 O filtro de datas global (acima dos cards) aplica automaticamente. Use "Período personalizado" para faixas específicas.
  </div>
</div>

<!-- KPIs -->
<div class="g4" style="margin-bottom:14px;">
  <div class="mc rose"><div class="mc-label">Caixas no período</div><div class="mc-val">${totalCaixas}</div><div class="mc-sub">${fechados} fechado(s) · ${abertos} aberto(s)</div></div>
  <div class="mc leaf"><div class="mc-label">Saldo Final Total</div><div class="mc-val">${$c(totalSaldoFinal)}</div><div class="mc-sub">soma de fechamentos</div></div>
  <div class="mc gold"><div class="mc-label">Sangrias / Suprimentos</div><div class="mc-val" style="font-size:16px;">${$c(totalSangrias)} / ${$c(totalSuprimentos)}</div></div>
  <div class="mc purple"><div class="mc-label">Diferenças acumuladas</div><div class="mc-val" style="color:${corDif(totalDiferencas)};">${totalDiferencas>=0?'+':''}${$c(totalDiferencas)}</div></div>
</div>

${regs.length === 0 ? `
  <div class="empty card">
    <div class="empty-icon">💵</div>
    <p>Nenhum fechamento de caixa encontrado no período selecionado.</p>
    <p style="font-size:11px;color:var(--muted);margin-top:6px;">
      ${S._relCaixaRegs===undefined ? 'Carregando registros...' : 'Ajuste o filtro de datas ou de loja.'}
    </p>
  </div>
` : `
<div style="display:grid;gap:14px;">
  ${regs.map(reg => {
    const bd = breakdownPagto(reg);
    const sangrias = (reg.movimentos||[]).filter(m => m.tipo === 'Sangria');
    const suprimentos = (reg.movimentos||[]).filter(m => m.tipo === 'Suprimento');
    const totSang = sangrias.reduce((a,b)=>a+(b.valor||0),0);
    const totSupr = suprimentos.reduce((a,b)=>a+(b.valor||0),0);
    const saldoFundo = reg.abertura?.saldo || 0;
    const fechado = !!reg.fechamento;
    const dif = reg.fechamento?.diferenca || 0;

    return `<div class="card" style="border-left:5px solid ${fechado?'var(--leaf)':'var(--gold)'};">
      <!-- Header -->
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border);">
        <div>
          <div style="font-size:18px;font-weight:800;color:var(--ink);">🏪 ${esc(reg.unit||'—')} · 📅 ${fmtDateBr(reg.date)}</div>
          <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;font-size:12px;">
            <span style="background:${fechado?'#DCFCE7':'#FEF3C7'};color:${fechado?'#15803D':'#92400E'};padding:2px 10px;border-radius:10px;font-weight:700;">
              ${fechado ? '🔒 Encerrado' : '🟢 Aberto'}
            </span>
            <span style="color:var(--muted);">${bd.qtyPedidos} pedido(s) · ${$c(bd.totalVendas)} em vendas</span>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-ghost btn-sm" data-caixa-recibo="${esc(reg._id||reg.id||'')}" data-caixa-date="${esc(reg.date)}" data-caixa-unit="${esc(reg.unit||'')}">🖨️ Gerar Recibo</button>
        </div>
      </div>

      <!-- Operadoras -->
      <div class="g2" style="margin-bottom:12px;">
        <div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:8px;padding:10px 14px;">
          <div style="font-size:10px;color:#15803D;font-weight:700;text-transform:uppercase;letter-spacing:.5px;">🟢 Abertura</div>
          <div style="font-weight:700;font-size:14px;margin-top:4px;">${esc(reg.abertura?.usuario||'—')}</div>
          <div style="font-size:12px;color:var(--muted);">às ${esc(reg.abertura?.hora||'—')} · Fundo: ${$c(saldoFundo)}</div>
        </div>
        <div style="background:${fechado?'#FEE2E2':'#F3F4F6'};border:1px solid ${fechado?'#FCA5A5':'#D1D5DB'};border-radius:8px;padding:10px 14px;">
          <div style="font-size:10px;color:${fechado?'#991B1B':'#6B7280'};font-weight:700;text-transform:uppercase;letter-spacing:.5px;">🔒 Fechamento</div>
          <div style="font-weight:700;font-size:14px;margin-top:4px;">${fechado ? esc(reg.fechamento.usuario||'—') : 'Caixa ainda aberto'}</div>
          <div style="font-size:12px;color:var(--muted);">${fechado ? `às ${esc(reg.fechamento.hora||'—')} · Saldo final: ${$c(reg.fechamento.saldoFinal||0)}` : '—'}</div>
        </div>
      </div>

      <!-- Detalhamento por forma de pagamento -->
      <div style="margin-bottom:12px;">
        <div style="font-size:12px;font-weight:700;color:var(--ink);margin-bottom:6px;">💳 Detalhamento por Forma de Pagamento</div>
        ${Object.keys(bd.porPagto).length === 0 ? `
          <div style="font-size:12px;color:var(--muted);font-style:italic;padding:8px;background:#FAFAFA;border-radius:6px;">Nenhum pedido pago neste dia/unidade.</div>
        ` : `
          <div class="tw" style="max-width:100%;"><table style="font-size:12px;">
            <thead><tr><th>Forma</th><th>Qtd</th><th>Total</th><th>% do dia</th></tr></thead>
            <tbody>
              ${Object.entries(bd.porPagto).sort((a,b)=>b[1].total-a[1].total).map(([k,v]) => `
                <tr>
                  <td><strong>${esc(k)}</strong></td>
                  <td>${v.qty}</td>
                  <td style="color:var(--leaf);font-weight:700;">${$c(v.total)}</td>
                  <td style="color:var(--muted);">${bd.totalVendas>0?Math.round(v.total/bd.totalVendas*100):0}%</td>
                </tr>
              `).join('')}
              <tr style="background:var(--cream);font-weight:800;">
                <td>TOTAL</td><td>${bd.qtyPedidos}</td><td style="color:var(--leaf);">${$c(bd.totalVendas)}</td><td>100%</td>
              </tr>
            </tbody>
          </table></div>
        `}
      </div>

      <!-- Sangrias e Suprimentos -->
      ${(sangrias.length || suprimentos.length) ? `
        <div class="g2" style="margin-bottom:12px;gap:10px;">
          <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:10px 12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <span style="font-size:11px;font-weight:700;color:#991B1B;text-transform:uppercase;">📤 Sangrias</span>
              <strong style="color:#991B1B;">${$c(totSang)}</strong>
            </div>
            ${sangrias.length === 0 ? `<div style="font-size:11px;color:var(--muted);font-style:italic;">Nenhuma</div>` : sangrias.map(m => `
              <div style="font-size:11px;display:flex;justify-content:space-between;padding:3px 0;border-top:1px dashed #FCA5A5;">
                <span>${esc(m.hora||'—')} · ${esc(m.usuario||'—')} ${m.motivo?`<span style="color:var(--muted);">(${esc(m.motivo)})</span>`:''}</span>
                <strong>${$c(m.valor||0)}</strong>
              </div>
            `).join('')}
          </div>
          <div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:8px;padding:10px 12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <span style="font-size:11px;font-weight:700;color:#1E40AF;text-transform:uppercase;">📥 Suprimentos</span>
              <strong style="color:#1E40AF;">${$c(totSupr)}</strong>
            </div>
            ${suprimentos.length === 0 ? `<div style="font-size:11px;color:var(--muted);font-style:italic;">Nenhum</div>` : suprimentos.map(m => `
              <div style="font-size:11px;display:flex;justify-content:space-between;padding:3px 0;border-top:1px dashed #BFDBFE;">
                <span>${esc(m.hora||'—')} · ${esc(m.usuario||'—')} ${m.motivo?`<span style="color:var(--muted);">(${esc(m.motivo)})</span>`:''}</span>
                <strong>${$c(m.valor||0)}</strong>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <!-- Resumo financeiro -->
      ${fechado ? `
        <div style="background:linear-gradient(135deg,#FDF2F8,#fff);border-radius:8px;padding:12px 14px;margin-bottom:8px;">
          <div style="font-size:12px;font-weight:700;color:var(--ink);margin-bottom:6px;">📊 Resumo Financeiro do Caixa</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:12px;">
            <div style="display:flex;justify-content:space-between;"><span style="color:var(--muted);">Fundo abertura</span><strong>${$c(saldoFundo)}</strong></div>
            <div style="display:flex;justify-content:space-between;"><span style="color:var(--muted);">Vendas (total)</span><strong style="color:var(--leaf);">${$c(bd.totalVendas)}</strong></div>
            <div style="display:flex;justify-content:space-between;"><span style="color:var(--muted);">Sangrias</span><strong style="color:#991B1B;">− ${$c(totSang)}</strong></div>
            <div style="display:flex;justify-content:space-between;"><span style="color:var(--muted);">Suprimentos</span><strong style="color:#1E40AF;">+ ${$c(totSupr)}</strong></div>
            <div style="display:flex;justify-content:space-between;"><span style="color:var(--muted);">Saldo esperado</span><strong>${$c(reg.fechamento.saldoEsperado||0)}</strong></div>
            <div style="display:flex;justify-content:space-between;"><span style="color:var(--muted);">Saldo contado</span><strong>${$c(reg.fechamento.saldoFinal||0)}</strong></div>
            <div style="grid-column:span 2;display:flex;justify-content:space-between;padding-top:6px;border-top:2px solid var(--border);">
              <span style="font-weight:700;">Diferença</span>
              <strong style="color:${corDif(dif)};font-size:14px;">${dif>=0?'+':''}${$c(dif)}</strong>
            </div>
          </div>
        </div>
      ` : ''}

      ${reg.observacoes || reg.notes ? `
        <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:8px 12px;font-size:12px;">
          <strong>📝 Observações:</strong> ${esc(reg.observacoes || reg.notes || '')}
        </div>
      ` : ''}
    </div>`;
  }).join('')}
</div>
`}
`;
})():''}

<!-- TAB: CLIENTES -->
${tab==='clientes'?`
<div class="g2">
  <div class="card">
    <div class="card-title">👥 Top Clientes por Faturamento — ${periodLabel}</div>
    ${(()=>{
      const byClient={};
      validos.forEach(o=>{
        const id=o.client?._id||o.clientId||o.clientName||'—';
        const name=o.client?.name||o.clientName||'—';
        if(!byClient[id])byClient[id]={name,pedidos:0,total:0};
        byClient[id].pedidos++; byClient[id].total+=(o.total||0);
      });
      const sorted=Object.values(byClient).sort((a,b)=>b.total-a.total).slice(0,10);
      const max=sorted[0]?.total||1;
      return sorted.length===0?'<div class="empty"><p>Sem dados no período</p></div>':
      sorted.map((c,i)=>`
      <div style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;">
          <span><strong style="color:var(--rose)">#${i+1}</strong> ${c.name}</span>
          <span>${c.pedidos} pedido(s) · <strong>${$c(c.total)}</strong></span>
        </div>
        <div class="pb"><div class="pf" style="width:${Math.round(c.total/max*100)}%;background:var(--rose)"></div></div>
      </div>`).join('');
    })()}
  </div>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">📊 Resumo de Clientes</div>
      ${(()=>{
        const total=S.clients.length;
        const novos=S.clients.filter(c=>c.segment==='Novo'||!c.segment).length;
        const recorrentes=S.clients.filter(c=>c.segment==='Recorrente').length;
        const vips=S.clients.filter(c=>c.segment==='VIP').length;
        return `
        ${[['Total de Clientes',total,'var(--rose)'],['Novos',novos,'var(--blue)'],
           ['Recorrentes',recorrentes,'var(--leaf)'],['VIP',vips,'var(--gold)']].map(([l,v,c])=>`
        <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);">
          <span style="font-size:13px">${l}</span>
          <span style="font-size:14px;font-weight:700;color:${c}">${v}</span>
        </div>`).join('')}`;
      })()}
    </div>
    <div class="card">
      <div class="card-title">🔄 Clientes que Mais Compraram</div>
      ${(()=>{
        const clientes = S.clients.map(c=>({
          ...c,
          pedidos: validos.filter(o=>o.client?._id===c._id||o.clientName===c.name).length
        })).filter(c=>c.pedidos>0).sort((a,b)=>b.pedidos-a.pedidos).slice(0,5);
        return clientes.length===0?'<div class="empty"><p>Sem dados</p></div>':
        clientes.map(c=>`
        <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);font-size:12px;">
          <div>
            <div style="font-weight:600">${c.name}</div>
            <div style="color:var(--muted)">${c.phone||'—'}</div>
          </div>
          <span class="tag ${segc(c.segment||'Novo')}">${c.pedidos} pedidos</span>
        </div>`).join('');
      })()}
    </div>
  </div>
</div>`:''}

<!-- TAB: MONTAGENS -->
${tab==='montagens'?(()=>{
  // Lista pedidos cujo status esteja >= 'Pronto' (inclui Saiu p/ entrega e Entregue)
  // Identifica o montador via montadorId/montadorEmail; fallback para o atendente.
  const montados = filtered.filter(o => {
    const st = String(o.status||'').toLowerCase();
    return ['pronto','saiu p/ entrega','entregue'].some(x => st.includes(x));
  });
  // Agrupa por montador (apenas quem efetivamente monta: Atendimento + Producao)
  const colabs = getEquipePorSetor('montagem');
  const byMont = {};
  colabs.forEach(c => {
    const k = (c.name||'').trim();
    if (k) byMont[k] = { qtd:0, produtos:0, comissao:0,
      por: Number(c.metas?.comissaoMontagem)||0,
      _idsAceitos: new Set([c._id, c.id, c.backendId, (c.email||'').toLowerCase(), k.toLowerCase()].filter(Boolean).map(String))
    };
  });
  let semMontador = 0, totalProds = 0;
  // Montagem conta SÓ itens não-adicionais (mesma fonte do resumo/Meu Painel).
  const _isAdicMont = makeIsAdicional(S.products);
  montados.forEach(o => {
    const itQty = (o.items||[]).reduce((s,i)=> _isAdicMont(i) ? s : s + (Number(i.qty)||1), 0);
    if (itQty <= 0) return; // pedido só de adicional NÃO é montagem
    totalProds += itQty;
    const candidates = [o.montadorId, o.montadorEmail, (o.montadorNome||'').toLowerCase()].filter(Boolean).map(String);
    let key = null;
    for (const k of Object.keys(byMont)) {
      if (candidates.some(c => byMont[k]._idsAceitos.has(c))) { key = k; break; }
    }
    if (!key) { semMontador++; return; }
    byMont[key].qtd++;
    byMont[key].produtos += itQty;
  });
  // Out/2026: produtos montados e comissão pela função única (data da montagem).
  {
    const [_mf, _mt] = _relRangeYmd(S._relPeriod || 'mes', S._relDate1 || '', S._relDate2 || '');
    const _comM = comissoesDoPeriodo(_mf, _mt);
    for (const c of colabs) {
      const k = (c.name || '').trim(); if (!k || !byMont[k]) continue;
      const it = daColab(_comM.lista, c);
      byMont[k].produtos = it ? it.porTipo.montagem.qtd : 0;
      byMont[k].comissao = it ? it.porTipo.montagem.comissao / 100 : 0;
      if (byMont[k].produtos > 0 && !byMont[k].qtd) byMont[k].qtd = (it.linhas || []).length || 1;
    }
  }
  const linhas = Object.entries(byMont).filter(([,v]) => v.qtd>0).sort((a,b)=>b[1].produtos-a[1].produtos);

  return `
<div class="card" style="margin-bottom:14px;">
  <div class="card-title">🌿 Montagens — ${periodLabel}</div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:14px;">
    <div class="mc rose"><div class="mc-label">Pedidos montados</div><div class="mc-val">${montados.length}</div></div>
    <div class="mc leaf"><div class="mc-label">Produtos montados</div><div class="mc-val">${totalProds}</div></div>
    <div class="mc gold"><div class="mc-label">Sem montador</div><div class="mc-val">${semMontador}</div></div>
    <div class="mc purple"><div class="mc-label">Total comissões</div><div class="mc-val">${$c(linhas.reduce((s,[,v])=>s+v.comissao,0))}</div></div>
  </div>
  ${linhas.length===0 ? `<div class="empty"><p>Nenhuma montagem com colaborador identificado.</p></div>` : `
  <div class="tw"><table>
    <thead><tr>
      <th>Montador</th>
      <th style="text-align:right;">Pedidos</th>
      <th style="text-align:right;">Produtos</th>
      <th style="text-align:right;">R$/produto</th>
      <th style="text-align:right;">Comissão Total</th>
    </tr></thead>
    <tbody>
      ${linhas.map(([nome, v]) => `<tr>
        <td style="font-weight:600;">${nome}</td>
        <td style="text-align:right;">${v.qtd}</td>
        <td style="text-align:right;color:var(--leaf);font-weight:700;">${v.produtos}</td>
        <td style="text-align:right;color:var(--muted);">${v.por?$c(v.por):'—'}</td>
        <td style="text-align:right;font-weight:800;color:var(--leaf);">${$c(v.comissao)}</td>
      </tr>`).join('')}
    </tbody>
    <tfoot><tr style="background:var(--cream);font-weight:700;">
      <td>TOTAL</td>
      <td style="text-align:right;">${linhas.reduce((s,[,v])=>s+v.qtd,0)}</td>
      <td style="text-align:right;">${linhas.reduce((s,[,v])=>s+v.produtos,0)}</td>
      <td></td>
      <td style="text-align:right;color:var(--leaf);">${$c(linhas.reduce((s,[,v])=>s+v.comissao,0))}</td>
    </tr></tfoot>
  </table></div>
  `}
  <div style="font-size:11px;color:var(--muted);margin-top:10px;font-style:italic;">
    ℹ️ Pedidos: status ≥ Pronto no período. Produtos e comissão: função única do sistema (R$/produto × itens montados, pela data da montagem) — o mesmo número do RH.
  </div>
</div>
`;
})():''}


${tab==='operacao'?renderTabOperacao(period, periodLabel):''}

${tab==='picos'?renderTabPicos(period, periodLabel, unit):''}

${tab==='evolucao'?renderTabEvolucao():''}

${tab==='altademanda'?renderTabAltaDemanda():''}

${tab==='porColaborador'?renderPorColaborador(base, period, periodLabel):''}

${tab==='chaoDatas'?renderChaoDatas(base):''}

${tab==='acessosOffHours'?renderAcessosOffHours():''}

${tab==='custom'?renderCustomReports():''}

`;
}

// ── RELATORIO: ACESSOS FORA DO HORARIO ──────────────────────
// Lista acessos registrados pelo offHoursCheck.js (colab nao-admin/
// gerente/entregador que acessou entre 20:30 e 06:30 Manaus).
// Fonte: AuditLog com module='off_hours'. Carrega sob demanda.
function renderAcessosOffHours() {
  // Carga sob demanda — cache em S._offHoursLogs
  if (!Array.isArray(S._offHoursLogs)) {
    S._offHoursLogs = [];
    GET('/audit-logs?module=off_hours&limit=500').then(r => {
      const logs = Array.isArray(r) ? r : (r?.logs || r?.data || []);
      S._offHoursLogs = Array.isArray(logs) ? logs : [];
      import('../main.js').then(m => m.render()).catch(()=>{});
    }).catch(()=>{ S._offHoursLogs = []; });
  }
  const logs = S._offHoursLogs || [];
  // Filtros: data, colab, dispositivo
  const fColab  = (S._offHoursColab||'').trim().toLowerCase();
  const fDevice = (S._offHoursDevice||'').trim();
  const fDate1  = S._offHoursDate1||'';
  const fDate2  = S._offHoursDate2||'';
  const inRange = (iso) => {
    if (!fDate1 && !fDate2) return true;
    const d = String(iso||'').slice(0,10);
    if (!d) return false;
    if (fDate1 && d < fDate1) return false;
    if (fDate2 && d > fDate2) return false;
    return true;
  };
  const filtered = logs.filter(l => {
    if (fColab) {
      const hay = (String(l.userName||'') + ' ' + String(l.userEmail||'')).toLowerCase();
      if (!hay.includes(fColab)) return false;
    }
    if (fDevice && l.device !== fDevice) return false;
    if (!inRange(l.createdAt)) return false;
    return true;
  });
  const ordenado = [...filtered].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));

  // KPIs
  const totalAcessos = filtered.length;
  const colabsUnicos = new Set(filtered.map(l => l.userId || l.userEmail || l.userName)).size;
  const ultimaSemana = filtered.filter(l => {
    const d = new Date(l.createdAt);
    const semana = Date.now() - 7*24*60*60*1000;
    return d.getTime() >= semana;
  }).length;

  return `
<div class="card" style="margin-bottom:14px;background:linear-gradient(135deg,#1F2937,#374151);color:#fff;">
  <div style="display:flex;align-items:center;gap:12px;margin-bottom:8px;">
    <span style="font-size:30px;">🌙</span>
    <div>
      <div style="font-family:'Playfair Display',serif;font-size:20px;font-weight:800;">Acessos Fora do Horário</div>
      <div style="font-size:12px;opacity:.8;">Colaboradoras (exceto Admin/Gerente/Entregador) que acessaram entre 20:30 e 06:30 Manaus</div>
    </div>
  </div>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:14px;">
    <div style="background:rgba(255,255,255,.12);border-radius:10px;padding:12px;text-align:center;">
      <div style="font-size:10px;opacity:.7;text-transform:uppercase;letter-spacing:.5px;">Total de acessos</div>
      <div style="font-size:26px;font-weight:900;color:#FCD34D;">${totalAcessos}</div>
    </div>
    <div style="background:rgba(255,255,255,.12);border-radius:10px;padding:12px;text-align:center;">
      <div style="font-size:10px;opacity:.7;text-transform:uppercase;letter-spacing:.5px;">Colaboradoras únicas</div>
      <div style="font-size:26px;font-weight:900;color:#A7F3D0;">${colabsUnicos}</div>
    </div>
    <div style="background:rgba(255,255,255,.12);border-radius:10px;padding:12px;text-align:center;">
      <div style="font-size:10px;opacity:.7;text-transform:uppercase;letter-spacing:.5px;">Últimos 7 dias</div>
      <div style="font-size:26px;font-weight:900;color:#FCA5A5;">${ultimaSemana}</div>
    </div>
  </div>
</div>

<div class="card" style="margin-bottom:14px;">
  <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;">
    <div class="fg" style="margin:0;flex:1;min-width:160px;">
      <label class="fl">🔍 Buscar colaboradora</label>
      <input type="text" class="fi" id="oh-colab" placeholder="Nome ou email..." value="${esc(S._offHoursColab||'')}"/>
    </div>
    <div class="fg" style="margin:0;min-width:140px;">
      <label class="fl">📱 Dispositivo</label>
      <select class="fi" id="oh-device">
        <option value="">Todos</option>
        ${['PC','Celular','Tablet','TV','Outro'].map(d => `<option value="${d}" ${fDevice===d?'selected':''}>${d}</option>`).join('')}
      </select>
    </div>
    <div class="fg" style="margin:0;">
      <label class="fl">📅 Data inicial</label>
      <input type="date" class="fi" id="oh-date1" value="${fDate1}"/>
    </div>
    <div class="fg" style="margin:0;">
      <label class="fl">📅 Data final</label>
      <input type="date" class="fi" id="oh-date2" value="${fDate2}"/>
    </div>
    <button class="btn btn-ghost btn-sm" id="oh-reload" style="height:38px;">🔄 Recarregar</button>
    ${(fColab||fDevice||fDate1||fDate2) ? `<button class="btn btn-ghost btn-sm" id="oh-clear" style="height:38px;color:var(--red);">✕ Limpar</button>` : ''}
  </div>
</div>

${ordenado.length === 0 ? `
  <div class="empty card">
    <div class="empty-icon">🌙</div>
    <p><strong>Nenhum acesso fora do horário no período.</strong></p>
    <p style="font-size:11px;color:var(--muted);margin-top:6px;">
      ${S._offHoursLogs === undefined ? 'Carregando…' : 'A regra dispara entre 20:30 e 06:30 Manaus pra colabs não-admin/gerente/entregador.'}
    </p>
  </div>
` : `
<div class="card">
  <div class="card-title" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
    <span>📋 Histórico de Acessos (${ordenado.length})</span>
    <span style="font-size:11px;color:var(--muted);font-weight:600;">Mais recente primeiro</span>
  </div>
  <div style="overflow-x:auto;max-height:520px;overflow-y:auto;"><table style="font-size:12px;">
    <thead><tr style="background:#1F2937;color:#fff;">
      <th>Data</th>
      <th>Hora Manaus</th>
      <th>Colaboradora</th>
      <th>Cargo</th>
      <th>Unidade</th>
      <th>Dispositivo</th>
      <th>IP</th>
      <th>Justificativa</th>
    </tr></thead>
    <tbody>
      ${ordenado.map(l => {
        const dt = new Date(l.createdAt);
        const dataBr = isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('pt-BR', { timeZone:'America/Manaus' });
        const horaMan = l.meta?.horaManaus || (isNaN(dt.getTime()) ? '—' : dt.toLocaleTimeString('pt-BR', { timeZone:'America/Manaus', hour:'2-digit', minute:'2-digit' }));
        const just = l.meta?.justificativa || '—';
        const dev = l.device || '—';
        const devIcon = dev === 'Celular' ? '📱' : dev === 'Tablet' ? '📱' : dev === 'PC' ? '💻' : dev === 'TV' ? '📺' : '❓';
        return `<tr>
          <td style="white-space:nowrap;">${dataBr}</td>
          <td style="font-weight:700;color:#92400E;">${horaMan}</td>
          <td style="font-weight:600;">${esc(l.userName||'—')}<div style="font-size:10px;color:var(--muted);">${esc(l.userEmail||'')}</div></td>
          <td>${esc(l.userCargo||l.userRole||'—')}</td>
          <td>${esc(l.meta?.unidade||'—')}</td>
          <td>${devIcon} ${esc(dev)}</td>
          <td style="font-family:monospace;font-size:10px;">${esc(l.ip||'—')}</td>
          <td style="max-width:280px;font-size:11px;color:#374151;">${esc(just)}</td>
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>
</div>
`}
`;
}

// ── RELATORIO POR COLABORADOR ────────────────────────────────
// Helper: chave estavel para identificar 1 colab (usa o primeiro ID
// disponivel em ordem fixa). Garante que value do <option> bate com
// o lookup posterior.
function _colabKey(c) {
  return String(c?._id || c?.id || c?.backendId || c?.email || c?.name || '');
}

// ── DETALHE DIA A DIA do Por Usuario ────────────────────────
// Para a colab selecionada (ou para CADA colab quando 'todos'),
// agrupa atividades por DIA mostrando:
//   - Vendas: data + nº pedido + cliente + valor + comissão
//   - Montagens: data + nº pedido + qtd produtos + comissão
//   - Expedições: data + nº pedido + comissão
// + Totais por dia + total geral.
function renderUsuarioDetalhe(byUser, selColab, colabsAll, inPeriod, periodLabel) {
  // Quando "todos": pede para selecionar uma colab (detalhe vira pesado e
  // confuso com 8+ pessoas). Quando selecionado: mostra so essa.
  if (!selColab) {
    return `<div class="card" style="text-align:center;padding:40px;background:linear-gradient(135deg,#FAE8E6,#FFF7F5);border:1px solid #FECDD3;">
      <div style="font-size:40px;margin-bottom:10px;">👤</div>
      <p style="color:#9F1239;font-weight:700;margin-bottom:4px;">Selecione uma colaboradora</p>
      <p style="color:var(--muted);font-size:12px;">Escolha um nome no filtro acima para ver o detalhe dia a dia (vendas, montagens e expedições com totais).</p>
    </div>`;
  }

  // Encontra a colab e seu byUser correspondente
  const colab = colabsAll.find(c => String(c.id||c.backendId||c.email) === selColab);
  if (!colab) return `<div class="card" style="text-align:center;padding:30px;color:var(--muted);">Colaborador não encontrado.</div>`;
  const u = byUser.find(x => x.colab && String(x.colab.id||x.colab.backendId||x.colab.email) === selColab);

  // Out/2026: o detalhe vem PRONTO da função única (linhas pedido a pedido),
  // então a soma bate centavo por centavo com o RH e o Meu Painel.
  const mt = colab.metas || {};
  const valM = Number(mt.comissaoMontagem ?? 0) || 0;
  const valE = Number(mt.comissaoExpedicao ?? 0) || 0;
  const [_df, _dt] = _relRangeYmd(S._relPeriod || 'mes', S._relDate1 || '', S._relDate2 || '');
  const _det = comissoesDoPeriodo(_df, _dt, { colabId: idBackend(colab), detalhe: true });
  if (!_det.lista) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">${_det.erro ? '⚠️ ' + esc(_det.erro) : '⏳ Calculando o detalhe...'}</div>`;
  }
  const _it = _det.lista[0];
  const dias = {}; // 'YYYY-MM-DD' -> { vendas:[], montagens:[], expedicoes:[] }
  const ensure = d => { if (!dias[d]) dias[d] = { vendas:[], montagens:[], expedicoes:[] }; return dias[d]; };
  for (const l of (_it?.linhas || [])) {
    const num = String(l.orderNumber || '').replace(/^PED-?/i, '');
    const cli = l.cliente || '—';
    if (l.tipo === 'venda') ensure(l.dia).vendas.push({ num, cli, total: l.valorPedido / 100, comissao: l.comissao / 100 });
    else if (l.tipo === 'montagem') ensure(l.dia).montagens.push({ num, cli, qtd: l.qtd, comissao: l.comissao / 100 });
    else if (l.tipo === 'expedicao') ensure(l.dia).expedicoes.push({ num, cli, comissao: l.comissao / 100 });
  }

  const diasOrd = Object.keys(dias).sort((a,b) => b.localeCompare(a)); // mais recentes primeiro
  if (!diasOrd.length) {
    return `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
      <div style="font-size:40px;margin-bottom:10px;">📭</div>
      <p style="font-weight:700;">${esc(colab.name||'')}</p>
      <p style="font-size:12px;">Nenhuma atividade no período <strong>${esc(periodLabel)}</strong>.</p>
    </div>`;
  }

  // Totais gerais
  const totVendas    = diasOrd.reduce((s,d) => s + dias[d].vendas.length, 0);
  const totFatVendas = diasOrd.reduce((s,d) => s + dias[d].vendas.reduce((x,v) => x+v.total, 0), 0);
  const totComV      = diasOrd.reduce((s,d) => s + dias[d].vendas.reduce((x,v) => x+v.comissao, 0), 0);
  const totMontQtd   = diasOrd.reduce((s,d) => s + dias[d].montagens.reduce((x,m) => x+m.qtd, 0), 0);
  const totComM      = diasOrd.reduce((s,d) => s + dias[d].montagens.reduce((x,m) => x+m.comissao, 0), 0);
  const totExpQtd    = diasOrd.reduce((s,d) => s + dias[d].expedicoes.length, 0);
  const totComE      = diasOrd.reduce((s,d) => s + dias[d].expedicoes.reduce((x,e) => x+e.comissao, 0), 0);
  const totComissao  = totComV + totComM + totComE;

  const fmtData = (yyyymmdd) => { const [y,m,d] = yyyymmdd.split('-'); return `${d}/${m}/${y}`; };

  return `
<!-- Header com totais -->
<div class="card" style="margin-bottom:14px;background:linear-gradient(135deg,#FAE8E6,#FFF7F5);border:1px solid #FECDD3;">
  <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
    <div style="width:54px;height:54px;border-radius:50%;background:var(--primary);color:#fff;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:700;">${(colab.name||'?').charAt(0).toUpperCase()}</div>
    <div style="flex:1;min-width:150px;">
      <div style="font-family:'Playfair Display',serif;font-size:20px;color:#9F1239;">${esc(colab.name||'')}</div>
      <div style="font-size:11px;color:var(--muted);">${esc(colab.cargo||'—')} · ${esc(periodLabel)} · ${diasOrd.length} dia(s) com atividade</div>
    </div>
  </div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-top:14px;">
    <div style="background:#fff;border-radius:8px;padding:10px;">
      <div style="font-size:10px;color:var(--muted);text-transform:uppercase;font-weight:700;">💰 Vendas</div>
      <div style="font-size:18px;font-weight:900;color:var(--rose);">${totVendas}</div>
      <div style="font-size:10px;color:#15803D;font-weight:700;">${$c(totFatVendas)} faturado</div>
      <div style="font-size:10px;color:var(--muted);">→ Comissão: <strong style="color:#15803D;">${$c(totComV)}</strong></div>
    </div>
    <div style="background:#fff;border-radius:8px;padding:10px;">
      <div style="font-size:10px;color:var(--muted);text-transform:uppercase;font-weight:700;">🌹 Montagens</div>
      <div style="font-size:18px;font-weight:900;color:#92400E;">${totMontQtd} <span style="font-size:11px;font-weight:500;">produtos</span></div>
      <div style="font-size:10px;color:var(--muted);">${valM?'R$ '+valM.toFixed(2)+'/produto':'sem valor cadastrado'}</div>
      <div style="font-size:10px;color:var(--muted);">→ Comissão: <strong style="color:#92400E;">${$c(totComM)}</strong></div>
    </div>
    <div style="background:#fff;border-radius:8px;padding:10px;">
      <div style="font-size:10px;color:var(--muted);text-transform:uppercase;font-weight:700;">🚚 Expedições</div>
      <div style="font-size:18px;font-weight:900;color:#1E40AF;">${totExpQtd} <span style="font-size:11px;font-weight:500;">entregas</span></div>
      <div style="font-size:10px;color:var(--muted);">${valE?'R$ '+valE.toFixed(2)+'/entrega':'sem valor cadastrado'}</div>
      <div style="font-size:10px;color:var(--muted);">→ Comissão: <strong style="color:#1E40AF;">${$c(totComE)}</strong></div>
    </div>
    <div style="background:linear-gradient(135deg,#15803D,#22C55E);border-radius:8px;padding:10px;color:#fff;">
      <div style="font-size:10px;text-transform:uppercase;font-weight:700;opacity:.9;">💚 TOTAL Comissão</div>
      <div style="font-size:24px;font-weight:900;">${$c(totComissao)}</div>
      <div style="font-size:10px;opacity:.85;">no período</div>
    </div>
  </div>
</div>

<!-- Detalhe por DIA -->
<div style="display:grid;gap:10px;">
${diasOrd.map(d => {
  const day = dias[d];
  const dayVendasTot = day.vendas.reduce((s,v)=>s+v.total,0);
  const dayComV = day.vendas.reduce((s,v)=>s+v.comissao,0);
  const dayMontQtd = day.montagens.reduce((s,m)=>s+m.qtd,0);
  const dayComM = day.montagens.reduce((s,m)=>s+m.comissao,0);
  const dayComE = day.expedicoes.reduce((s,e)=>s+e.comissao,0);
  const dayTotal = dayComV + dayComM + dayComE;
  return `<div class="card" style="padding:0;overflow:hidden;">
    <div style="background:linear-gradient(90deg,#FAE8E6,transparent);padding:10px 14px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
      <div>
        <div style="font-weight:800;font-size:14px;color:#9F1239;">📅 ${fmtData(d)}</div>
        <div style="font-size:11px;color:var(--muted);">${day.vendas.length} venda(s) · ${day.montagens.length} montagem(ns) · ${day.expedicoes.length} expedição(ões)</div>
      </div>
      <div style="text-align:right;">
        <div style="font-size:10px;color:var(--muted);text-transform:uppercase;font-weight:700;">Comissão do dia</div>
        <div style="font-size:18px;font-weight:900;color:#15803D;">${$c(dayTotal)}</div>
      </div>
    </div>
    <div style="padding:10px 14px;display:grid;gap:10px;">
      ${day.vendas.length ? `
      <div>
        <div style="font-size:11px;font-weight:700;color:var(--rose);margin-bottom:4px;">💰 Vendas (${day.vendas.length}) — Faturado: ${$c(dayVendasTot)} · Comissão: ${$c(dayComV)}</div>
        <table style="width:100%;font-size:11px;border-collapse:collapse;">
          ${day.vendas.map(v => `<tr style="border-bottom:1px solid #F1F5F9;">
            <td style="padding:4px 8px;color:#7C3AED;font-weight:700;font-family:Monaco,monospace;width:70px;">#${v.num}</td>
            <td style="padding:4px 8px;">${esc(v.cli)}</td>
            <td style="padding:4px 8px;text-align:right;color:#1E293B;font-weight:600;">${$c(v.total)}</td>
            <td style="padding:4px 8px;text-align:right;color:#15803D;font-weight:700;width:90px;">${$c(v.comissao)}</td>
          </tr>`).join('')}
        </table>
      </div>` : ''}
      ${day.montagens.length ? `
      <div>
        <div style="font-size:11px;font-weight:700;color:#92400E;margin-bottom:4px;">🌹 Montagens (${day.montagens.length}) — ${dayMontQtd} produtos · Comissão: ${$c(dayComM)}</div>
        <table style="width:100%;font-size:11px;border-collapse:collapse;">
          ${day.montagens.map(m => `<tr style="border-bottom:1px solid #F1F5F9;">
            <td style="padding:4px 8px;color:#7C3AED;font-weight:700;font-family:Monaco,monospace;width:70px;">#${m.num}</td>
            <td style="padding:4px 8px;">${esc(m.cli)}</td>
            <td style="padding:4px 8px;text-align:right;color:#92400E;font-weight:600;">${m.qtd} produto(s)</td>
            <td style="padding:4px 8px;text-align:right;color:#92400E;font-weight:700;width:90px;">${$c(m.comissao)}</td>
          </tr>`).join('')}
        </table>
      </div>` : ''}
      ${day.expedicoes.length ? `
      <div>
        <div style="font-size:11px;font-weight:700;color:#1E40AF;margin-bottom:4px;">🚚 Expedições (${day.expedicoes.length}) — Comissão: ${$c(dayComE)}</div>
        <table style="width:100%;font-size:11px;border-collapse:collapse;">
          ${day.expedicoes.map(e => `<tr style="border-bottom:1px solid #F1F5F9;">
            <td style="padding:4px 8px;color:#7C3AED;font-weight:700;font-family:Monaco,monospace;width:70px;">#${e.num}</td>
            <td style="padding:4px 8px;">${esc(e.cli)}</td>
            <td style="padding:4px 8px;text-align:right;color:#1E40AF;font-weight:700;" colspan="2">${$c(e.comissao)}</td>
          </tr>`).join('')}
        </table>
      </div>` : ''}
    </div>
  </div>`;
}).join('')}
</div>
`;
}

function renderPorColaborador(orders, period, periodLabel) {
  const colabId  = S._relColabId  || '';
  const setor    = S._relSetor    || 'todos';
  const ordenar  = S._relOrdenar  || 'data';

  // v4: lista TODOS os colabs operacionais (Atendimento, Producao,
  // Expedicao, Entregador). Atendentes fazem rodizio semanal entre
  // os 3 setores — entao TODOS aparecem no select (o admin filtra
  // setor depois). Gerente/Financeiro/Admin ficam de fora.
  const colabsRaw = getColabs().filter(c => c.active !== false);
  const norm = (s) => String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
  const operacionais = colabsRaw.filter(c => {
    const car = norm(c.cargo);
    return car.includes('atend')   ||
           car.includes('producao')||
           car.includes('montad')  ||
           car.includes('expedicao')||
           car.includes('entregador');
  });
  // Dedup por chave estavel
  const colabMap = new Map();
  operacionais.forEach(c => { const k = _colabKey(c); if (k && !colabMap.has(k)) colabMap.set(k, c); });
  const colabs = [...colabMap.values()];
  const colab  = colabId ? colabMap.get(String(colabId)) : null;

  // Filtra pedidos atribuidos ao colab por setor — aceita _id, id, backendId,
  // email e nome (tolerante a pedidos antigos com formatos diferentes).
  let pedidos = [];
  if (colabId && colab) {
    const matchVendedor   = (o) => _isMine(colab, o.vendedorId, o.vendedorEmail, o.createdByColabId, o.createdByEmail, o.criadoPor, o.createdBy, o.createdByName);
    const matchMontador   = (o) => _isMine(colab, o.montadorId, o.montadorEmail, o.montadorNome);
    const matchExpedidor  = (o) => _isMine(colab, o.expedidorId, o.expedidorEmail);
    pedidos = orders.filter(o => {
      if (setor === 'vendas')    return matchVendedor(o);
      if (setor === 'montagem')  return matchMontador(o);
      if (setor === 'expedicao') return matchExpedidor(o);
      return matchVendedor(o) || matchMontador(o) || matchExpedidor(o);
    });
  }

  // Ordenacao
  const sortFn = {
    data:  (a,b) => new Date(b.createdAt) - new Date(a.createdAt),
    valor: (a,b) => (Number(b.total)||0) - (Number(a.total)||0),
    qtd:   (a,b) => (b.items||[]).reduce((s,i)=>s+i.qty,0) - (a.items||[]).reduce((s,i)=>s+i.qty,0),
  }[ordenar] || ((a,b) => 0);
  pedidos = [...pedidos].sort(sortFn);

  // Totais
  const totalVendas    = pedidos.reduce((s,o) => s + (Number(o.total)||0), 0);
  const totalProdutos  = pedidos.reduce((s,o) => s + (o.items||[]).reduce((x,i)=>x+(Number(i.qty)||0), 0), 0);

  return `
<div class="card" style="margin-bottom:14px;">
  <div class="card-title">👤 Relatório por Colaborador <span style="font-size:11px;color:var(--muted);font-weight:400;">· ${periodLabel}</span></div>
  <div class="g3" style="gap:10px;align-items:end;">
    <div class="fg"><label class="fl">Colaborador</label>
      <select class="fi" id="rel-colab-id">
        <option value="">— Selecione —</option>
        ${colabs.sort((a,b) => (a.name||'').localeCompare(b.name||'')).map(c => { const cid = _colabKey(c); return `<option value="${cid}" ${String(colabId)===cid?'selected':''}>${c.name} (${c.cargo||'—'})</option>`; }).join('')}
      </select>
    </div>
    <div class="fg"><label class="fl">Setor</label>
      <select class="fi" id="rel-setor">
        <option value="todos" ${setor==='todos'?'selected':''}>Todos</option>
        <option value="vendas" ${setor==='vendas'?'selected':''}>💰 Vendas</option>
        <option value="montagem" ${setor==='montagem'?'selected':''}>🌸 Montagem</option>
        <option value="expedicao" ${setor==='expedicao'?'selected':''}>📦 Expedição</option>
      </select>
    </div>
    <div class="fg"><label class="fl">Ordenar por</label>
      <select class="fi" id="rel-ordenar">
        <option value="data" ${ordenar==='data'?'selected':''}>Data (mais recente)</option>
        <option value="valor" ${ordenar==='valor'?'selected':''}>Valor (maior)</option>
        <option value="qtd" ${ordenar==='qtd'?'selected':''}>Quantidade (maior)</option>
      </select>
    </div>
    <button class="btn btn-primary" id="btn-export-por-colab" ${!colabId?'disabled':''}>📤 Exportar CSV</button>
  </div>
</div>

${!colabId ? `
<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
  <div style="font-size:48px;margin-bottom:12px;">👤</div>
  <h3>Selecione um colaborador</h3>
  <p style="font-size:13px;margin-top:6px;">Escolha quem você quer analisar acima.</p>
</div>
` : pedidos.length === 0 ? `
<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
  <div style="font-size:48px;margin-bottom:12px;">📭</div>
  <p>${colab?.name || 'Colaborador'} não tem registros em ${setor==='todos'?'nenhum setor':setor} no período.</p>
</div>
` : `
<div class="card" style="margin-bottom:10px;background:linear-gradient(135deg,#FAE8E6,#FAF7F5);">
  <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;">
    <div>
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Colaborador</div>
      <div style="font-size:18px;font-weight:700;color:#9F1239;">${colab?.name || '—'}</div>
      <div style="font-size:11px;color:var(--muted);">${colab?.cargo || ''}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Pedidos</div>
      <div style="font-size:24px;font-weight:900;">${pedidos.length}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Total Vendas</div>
      <div style="font-size:20px;font-weight:900;color:#15803D;">${$c(totalVendas)}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Produtos</div>
      <div style="font-size:24px;font-weight:900;">${totalProdutos}</div>
    </div>
  </div>
</div>

<div class="card" style="overflow-x:auto;">
  <table style="width:100%;border-collapse:collapse;font-size:12px;">
    <thead><tr style="background:#FAFAFA;border-bottom:1px solid var(--border);">
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Pedido</th>
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Cliente</th>
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Produtos</th>
      <th style="padding:10px;text-align:right;font-size:10px;color:#94A3B8;text-transform:uppercase;">Valor</th>
      <th style="padding:10px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Data Venda</th>
      <th style="padding:10px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Data Expedição</th>
      <th style="padding:10px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;">Setor</th>
    </tr></thead>
    <tbody>
      ${pedidos.map(o => {
        const setores = [];
        if (_isMine(colab, o.vendedorId, o.vendedorEmail, o.createdByColabId, o.createdByEmail, o.criadoPor, o.createdBy, o.createdByName)) setores.push('💰');
        if (_isMine(colab, o.montadorId, o.montadorEmail, o.montadorNome)) setores.push('🌸');
        if (_isMine(colab, o.expedidorId, o.expedidorEmail)) setores.push('📦');
        const dataVenda = o.createdAt ? new Date(o.createdAt).toLocaleDateString('pt-BR') : '—';
        const dataExp   = o.expedidoEm ? new Date(o.expedidoEm).toLocaleDateString('pt-BR') : '—';
        return `<tr style="border-bottom:1px solid #F1F5F9;">
          <td style="padding:8px 10px;font-weight:700;color:#7C3AED;">${fmtOrderNum(o)}</td>
          <td style="padding:8px 10px;">${o.clientName||o.client?.name||'—'}</td>
          <td style="padding:8px 10px;font-size:11px;">${(o.items||[]).map(i => `<div>${i.qty}× ${i.name||'?'} <span style="color:var(--muted);">(${i.code||i.product||'—'})</span> · ${$c(i.unitPrice)} = ${$c(i.totalPrice||i.unitPrice*i.qty)}</div>`).join('')}</td>
          <td style="padding:8px 10px;text-align:right;font-weight:700;">${$c(o.total)}</td>
          <td style="padding:8px 10px;text-align:center;font-size:11px;">${dataVenda}</td>
          <td style="padding:8px 10px;text-align:center;font-size:11px;">${dataExp}</td>
          <td style="padding:8px 10px;text-align:center;font-size:14px;">${setores.join(' ')}</td>
        </tr>`;
      }).join('')}
    </tbody>
  </table>
</div>
`}
`;
}

// ── RELATORIO CHAO DE DATAS COMEMORATIVAS ────────────────────
// 3 sub-abas independentes:
//  A. 🌸 Produtos a Montar  — date range + lista alfabética c/ qtd
//  B. 📍 Bairro/Zona        — date range + agrupa por TURNO → ZONA → BAIRRO
//  C. 🖨️ Comandas p/ Imprimir — date range + organização (zona/bairro/turno) + batch print
function renderChaoDatas(orders) {
  const sub = S._chaoSub || 'produtos'; // produtos | zonas | comandas
  const d1  = S._chaoD1 || '';
  const d2  = S._chaoD2 || '';

  // Filtro comum: range de data de entrega (aceita d1==d2 para 1 dia)
  // Marcia (06/jun/2026 — pre Namorados): EXCLUIR CANCELADOS antes
  // de tudo. Sem esse filtro, comandas/cartoes/produtos a montar
  // incluiam pedidos cancelados — risco de imprimir 300 comandas
  // com cancelados misturados no D-day.
  let pedidos = (orders || []).filter(o => o && o.status !== 'Cancelado');
  if (d1 || d2) {
    pedidos = pedidos.filter(o => {
      const d = String(o.scheduledDate||'').slice(0,10);
      if (!d) return false;
      if (d1 && d < d1) return false;
      if (d2 && d > d2) return false;
      return true;
    });
  }
  // Expoe a base filtrada pros handlers de print/CSV em main.js — antes
  // eles re-faziam o filtro lendo S.orders cru e divergiam da tela
  // (incluiam outras unidades / outros canais / cancelados).
  try { S._chaoBaseList = pedidos; } catch(_){}

  const subBtn = (k, label) => `<button type="button" class="tab ${sub===k?'active':''}" data-chao-sub="${k}" style="font-size:12px;">${label}</button>`;

  // Header comum (filtros de data + abas)
  const header = `
<div class="card" style="margin-bottom:14px;">
  <div class="card-title">🌹 Chão de Datas Comemorativas <span style="font-size:11px;color:var(--muted);font-weight:400;">· Produção e logística</span></div>
  <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin-bottom:10px;">
    <div class="fg"><label class="fl">Data de entrega — inicial</label>
      <input type="date" class="fi" id="chao-d1" value="${d1}"/></div>
    <div class="fg"><label class="fl">Data de entrega — final</label>
      <input type="date" class="fi" id="chao-d2" value="${d2}"/></div>
    <button class="btn btn-ghost btn-sm" id="chao-clear-dates">✕ Limpar datas</button>
    <div style="margin-left:auto;font-size:11px;color:var(--muted);">${pedidos.length} pedido(s) no período</div>
  </div>
  <div class="tabs" style="gap:4px;border-top:1px solid var(--border);padding-top:10px;">
    ${subBtn('produtos', '🌸 Produtos a Montar')}
    ${subBtn('entregas', '🚚 Entregas Detalhadas')}
    ${subBtn('zonas',    '📍 Bairro / Zona de Entrega')}
    ${subBtn('comandas', '🖨️ Comandas para Imprimir')}
    ${subBtn('cartoes',  '💌 Cartões para Imprimir')}
  </div>
</div>`;

  if (sub === 'produtos') return header + renderChaoProdutos(pedidos);
  if (sub === 'entregas') return header + renderChaoEntregas(pedidos);
  if (sub === 'zonas')    return header + renderChaoZonas(pedidos);
  if (sub === 'comandas') return header + renderChaoComandas(pedidos);
  if (sub === 'cartoes')  return header + renderChaoCartoes(pedidos);
  return header;
}

// ─── B') ENTREGAS DETALHADAS ────────────────────────────────
// Marcia (04/jun/2026): relatorio item-por-item com filtros
// (cliente, turno, bairro, produto) + resumo de quantidade por
// produto no rodape. Cada linha = 1 produto de 1 pedido.
function renderChaoEntregas(pedidos) {
  const ordem    = S._chaoEntOrdem    || 'cliente'; // cliente | turno | bairro | produto
  const fTurno   = S._chaoEntFTurno   || '';        // '' = todos
  const fBairro  = (S._chaoEntFBairro || '').trim().toLowerCase();
  const fProduto = (S._chaoEntFProd   || '').trim().toLowerCase();
  const fCliente = (S._chaoEntFCli    || '').trim().toLowerCase();

  // Explode: 1 linha por (pedido × item)
  const rows = [];
  for (const o of pedidos) {
    const num     = (o.orderNumber || o.numero || '').toString().replace(/^PED-?/i,'');
    const cliente = o.clientName || o.recipientName || '—';
    const bairro  = (o.deliveryNeighborhood || o.deliveryZone || 'Sem bairro').trim() || 'Sem bairro';
    const tKey    = getTurnoPedido(o);
    const tLabel  = TURNOS[tKey]?.label || '—';
    for (const it of (o.items || [])) {
      const prodNome = nomeUnico(it.name || it.product);
      const prodCod  = it.code || it.product || '—';
      const qty      = Number(it.qty) || 0;
      rows.push({ num, cliente, bairro, tKey, tLabel, prodNome, prodCod, qty, _orderId: o._id });
    }
  }

  // Aplica filtros
  let filt = rows.filter(r => {
    if (fTurno   && r.tKey !== fTurno) return false;
    if (fBairro  && !r.bairro.toLowerCase().includes(fBairro)) return false;
    if (fProduto && !(r.prodNome.toLowerCase().includes(fProduto) || r.prodCod.toLowerCase().includes(fProduto))) return false;
    if (fCliente && !r.cliente.toLowerCase().includes(fCliente)) return false;
    return true;
  });

  // Ordena
  const turnoWeight = { manha:0, tarde:1, noite:2, sem:3 };
  filt.sort((a,b) => {
    if (ordem === 'turno') {
      const t = (turnoWeight[a.tKey]||9) - (turnoWeight[b.tKey]||9);
      if (t) return t;
      return a.cliente.localeCompare(b.cliente, 'pt-BR');
    }
    if (ordem === 'bairro') {
      const t = a.bairro.localeCompare(b.bairro, 'pt-BR');
      if (t) return t;
      return a.cliente.localeCompare(b.cliente, 'pt-BR');
    }
    if (ordem === 'produto') {
      const t = a.prodNome.localeCompare(b.prodNome, 'pt-BR');
      if (t) return t;
      return a.cliente.localeCompare(b.cliente, 'pt-BR');
    }
    // cliente (alfabetica)
    return a.cliente.localeCompare(b.cliente, 'pt-BR');
  });

  // Resumo por produto
  const resumo = {};
  for (const r of filt) {
    const k = r.prodCod + '|' + r.prodNome;
    if (!resumo[k]) resumo[k] = { code: r.prodCod, name: r.prodNome, qty: 0 };
    resumo[k].qty += r.qty;
  }
  const resumoList = Object.values(resumo).sort((a,b) => a.name.localeCompare(b.name, 'pt-BR'));
  const totalUnidades = resumoList.reduce((s,p) => s + p.qty, 0);

  // Listas únicas para filtros de turno
  const turnosDisponiveis = Object.keys(TURNOS || {}).filter(k => k !== 'sem' && k !== 'express');
  // Pedidos únicos no filtro
  // Marcia (06/jun/2026 pre Namorados): usa _orderId como chave, nao
  // num (orderNumber). Pedidos novos sem numero gerado ainda tinham
  // num='' — todos viravam o mesmo bucket e contagem ficava inflada.
  const pedidosUnicos = new Set(filt.map(r => r._orderId || r.num)).size;

  const corTurno = (k) => ({ manha:'#F59E0B', tarde:'#EA580C', noite:'#6366F1', sem:'#94A3B8' }[k] || '#94A3B8');

  return `
<div class="card" style="margin-bottom:10px;background:linear-gradient(135deg,#FAE8E6,#FAF7F5);">
  <div style="display:flex;justify-content:space-around;flex-wrap:wrap;gap:14px;align-items:center;">
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Pedidos</div>
      <div style="font-size:24px;font-weight:900;color:#9F1239;">${pedidosUnicos}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Itens (linhas)</div>
      <div style="font-size:24px;font-weight:900;color:#7C3AED;">${filt.length}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Total unidades</div>
      <div style="font-size:24px;font-weight:900;color:#15803D;">${totalUnidades}</div>
    </div>
  </div>
</div>

<div class="card" style="margin-bottom:10px;">
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;align-items:end;">
    <div class="fg"><label class="fl">Ordenar por</label>
      <select class="fi" id="chao-ent-ordem">
        <option value="cliente" ${ordem==='cliente'?'selected':''}>Cliente (A → Z)</option>
        <option value="turno"   ${ordem==='turno'  ?'selected':''}>Turno</option>
        <option value="bairro"  ${ordem==='bairro' ?'selected':''}>Bairro (A → Z)</option>
        <option value="produto" ${ordem==='produto'?'selected':''}>Produto (A → Z)</option>
      </select>
    </div>
    <div class="fg"><label class="fl">Turno</label>
      <select class="fi" id="chao-ent-fturno">
        <option value="">Todos</option>
        ${turnosDisponiveis.map(k => `<option value="${k}" ${fTurno===k?'selected':''}>${TURNOS[k]?.label||k}</option>`).join('')}
      </select>
    </div>
    <div class="fg"><label class="fl">Cliente</label>
      <input class="fi" id="chao-ent-fcli" placeholder="ex: Maria" value="${(S._chaoEntFCli||'').replace(/"/g,'&quot;')}"/>
    </div>
    <div class="fg"><label class="fl">Bairro</label>
      <input class="fi" id="chao-ent-fbairro" placeholder="ex: Adrianópolis" value="${(S._chaoEntFBairro||'').replace(/"/g,'&quot;')}"/>
    </div>
    <div class="fg"><label class="fl">Produto</label>
      <input class="fi" id="chao-ent-fprod" placeholder="código ou nome" value="${(S._chaoEntFProd||'').replace(/"/g,'&quot;')}"/>
    </div>
    <div style="display:flex;gap:6px;">
      <button class="btn btn-ghost btn-sm" id="chao-ent-limpar">✕ Limpar</button>
      <button class="btn btn-primary btn-sm" id="btn-export-chao-ent">📤 CSV</button>
      <button class="btn btn-ghost btn-sm" id="btn-print-chao-ent">🖨️ Imprimir</button>
    </div>
  </div>
</div>

${filt.length === 0 ? `
<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
  <div style="font-size:48px;margin-bottom:12px;">📭</div>
  <p>Nenhuma entrega encontrada com os filtros selecionados.</p>
</div>
` : `
<div class="card" style="overflow-x:auto;margin-bottom:10px;">
  <table id="tbl-chao-entregas" style="width:100%;border-collapse:collapse;font-size:13px;">
    <thead><tr style="background:#FAFAFA;border-bottom:1px solid var(--border);">
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;width:50px;">#</th>
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;width:100px;">Pedido</th>
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Cliente</th>
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Produto</th>
      <th style="padding:10px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;width:60px;">Qtd</th>
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;width:110px;">Turno</th>
      <th style="padding:10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Bairro</th>
    </tr></thead>
    <tbody>
      ${filt.map((r, i) => `
        <tr style="border-bottom:1px solid #F1F5F9;">
          <td style="padding:8px 10px;color:var(--muted);font-size:11px;">${i+1}</td>
          <td style="padding:8px 10px;font-family:Monaco,monospace;color:#9F1239;font-weight:700;">#${r.num||'—'}</td>
          <td style="padding:8px 10px;font-weight:600;">${r.cliente}</td>
          <td style="padding:8px 10px;">
            <div style="font-weight:600;">${r.prodNome}</div>
            <div style="font-size:10px;color:#7C3AED;font-family:Monaco,monospace;">${r.prodCod}</div>
          </td>
          <td style="padding:8px 10px;text-align:center;">
            <span style="display:inline-block;background:#15803D;color:#fff;padding:4px 12px;border-radius:999px;font-weight:900;font-size:13px;min-width:36px;">${r.qty}</span>
          </td>
          <td style="padding:8px 10px;">
            <span style="display:inline-block;background:${corTurno(r.tKey)};color:#fff;padding:3px 9px;border-radius:6px;font-size:11px;font-weight:700;">${r.tLabel}</span>
          </td>
          <td style="padding:8px 10px;">${r.bairro}</td>
        </tr>
      `).join('')}
    </tbody>
  </table>
</div>

<div class="card" style="background:#F0FDF4;border:1px solid #BBF7D0;">
  <div class="card-title" style="color:#15803D;">📦 Resumo de produtos (quantidade total)</div>
  <table id="tbl-chao-ent-resumo" style="width:100%;border-collapse:collapse;font-size:13px;">
    <thead><tr style="background:#FAFAFA;border-bottom:1px solid var(--border);">
      <th style="padding:8px 10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;width:50px;">#</th>
      <th style="padding:8px 10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;width:110px;">Código</th>
      <th style="padding:8px 10px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Produto</th>
      <th style="padding:8px 10px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;width:120px;">Qtd Total</th>
    </tr></thead>
    <tbody>
      ${resumoList.map((p, i) => `
        <tr style="border-bottom:1px solid #F1F5F9;">
          <td style="padding:8px 10px;color:var(--muted);font-size:11px;">${i+1}</td>
          <td style="padding:8px 10px;font-family:Monaco,monospace;color:#7C3AED;font-weight:700;">${p.code}</td>
          <td style="padding:8px 10px;font-weight:600;">${p.name}</td>
          <td style="padding:8px 10px;text-align:center;">
            <span style="display:inline-block;background:#15803D;color:#fff;padding:5px 16px;border-radius:999px;font-weight:900;font-size:14px;min-width:50px;">${p.qty}</span>
          </td>
        </tr>
      `).join('')}
      <tr style="background:#FAE8E6;font-weight:900;">
        <td colspan="3" style="padding:10px;text-align:right;color:#9F1239;">TOTAL GERAL DE UNIDADES:</td>
        <td style="padding:10px;text-align:center;">
          <span style="display:inline-block;background:#9F1239;color:#fff;padding:6px 18px;border-radius:999px;font-weight:900;font-size:15px;">${totalUnidades}</span>
        </td>
      </tr>
    </tbody>
  </table>
</div>
`}`;
}

// ─── A) PRODUTOS A MONTAR ───────────────────────────────────
function renderChaoProdutos(pedidos) {
  const ordem = S._chaoProdOrdem || 'alfa'; // alfa | qtd
  // Agrega produtos + lista de pedidos onde aparecem
  const map = {};
  for (const o of pedidos) {
    const num = (o.orderNumber||o.numero||'').toString().replace(/^PED-?/i,'');
    for (const it of (o.items || [])) {
      const key = String(it.code || it.product || it.name || '?');
      if (!map[key]) map[key] = { code: it.code || it.product || '—', name: nomeUnico(it.name), qty: 0, pedidos: [] };
      const q = Number(it.qty) || 0;
      map[key].qty += q;
      if (num) map[key].pedidos.push({ num, qty: q });
    }
  }
  let produtos = Object.values(map);
  if (ordem === 'qtd') produtos.sort((a,b) => b.qty - a.qty || a.name.localeCompare(b.name));
  else                 produtos.sort((a,b) => a.name.localeCompare(b.name, 'pt-BR'));

  const totalQtd  = produtos.reduce((s,p) => s+p.qty, 0);
  const totalProd = produtos.length;

  return `
<div class="card" style="margin-bottom:10px;background:linear-gradient(135deg,#FAE8E6,#FAF7F5);">
  <div style="display:flex;justify-content:space-around;flex-wrap:wrap;gap:10px;align-items:center;">
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Produtos diferentes</div>
      <div style="font-size:24px;font-weight:900;color:#9F1239;">${totalProd}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Total de unidades a montar</div>
      <div style="font-size:24px;font-weight:900;color:#15803D;">${totalQtd}</div>
    </div>
    <div style="display:flex;gap:6px;align-items:center;">
      <span style="font-size:11px;color:var(--muted);">Ordenar:</span>
      <select class="fi" id="chao-prod-ordem" style="width:auto;font-size:12px;">
        <option value="alfa" ${ordem==='alfa'?'selected':''}>A → Z (alfabética)</option>
        <option value="qtd"  ${ordem==='qtd' ?'selected':''}>Quantidade (maior)</option>
      </select>
      <button class="btn btn-primary btn-sm" id="btn-export-chao-prod">📤 CSV</button>
      <button class="btn btn-ghost btn-sm" id="btn-print-chao-prod">🖨️ Imprimir lista</button>
    </div>
  </div>
</div>

${produtos.length === 0 ? `
<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
  <div style="font-size:48px;margin-bottom:12px;">📭</div>
  <p>Nenhum produto no período selecionado.</p>
</div>
` : `
<div class="card" style="overflow-x:auto;">
  <table id="tbl-chao-produtos" style="width:100%;border-collapse:collapse;font-size:13px;">
    <thead><tr style="background:#FAFAFA;border-bottom:1px solid var(--border);">
      <th style="padding:12px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;width:50px;">#</th>
      <th style="padding:12px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;width:110px;">Cód. Produto</th>
      <th style="padding:12px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Produto</th>
      <th style="padding:12px;text-align:center;font-size:10px;color:#94A3B8;text-transform:uppercase;width:130px;">Qtd a Montar</th>
      <th style="padding:12px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Cód. Pedido(s)</th>
    </tr></thead>
    <tbody>
      ${produtos.map((p, i) => {
        // Agrupa pedidos repetidos somando quantidades
        const pedAgg = {};
        (p.pedidos||[]).forEach(pp => {
          if (!pedAgg[pp.num]) pedAgg[pp.num] = 0;
          pedAgg[pp.num] += pp.qty;
        });
        const pedHTML = Object.entries(pedAgg)
          .sort((a,b) => a[0].localeCompare(b[0]))
          .map(([num, q]) => `<span style="display:inline-block;background:#FAE8E6;color:#9F1239;border:1px solid #FECDD3;border-radius:6px;padding:2px 7px;font-size:10px;font-weight:700;font-family:Monaco,monospace;margin:1px 2px;">#${num}${q>1?`<span style="color:#15803D;margin-left:4px;">×${q}</span>`:''}</span>`)
          .join('');
        return `
        <tr style="border-bottom:1px solid #F1F5F9;">
          <td style="padding:10px 12px;color:var(--muted);font-size:11px;vertical-align:top;">${i+1}</td>
          <td style="padding:10px 12px;font-family:Monaco,monospace;color:#7C3AED;font-weight:700;vertical-align:top;">${p.code}</td>
          <td style="padding:10px 12px;font-weight:600;vertical-align:top;">${p.name}</td>
          <td style="padding:10px 12px;text-align:center;vertical-align:top;"><span style="display:inline-block;background:#15803D;color:#fff;padding:6px 18px;border-radius:999px;font-weight:900;font-size:15px;min-width:60px;">${p.qty}</span></td>
          <td style="padding:10px 12px;vertical-align:top;">${pedHTML || '<span style="color:var(--muted);">—</span>'}</td>
        </tr>
      `;
      }).join('')}
    </tbody>
  </table>
</div>
<div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;padding:12px;margin-top:10px;font-size:12px;color:#1E40AF;">
  💡 Lista pronta para a equipe de montagem: cada linha indica quantos produtos preparar no período.
</div>
`}`;
}

// ─── B) BAIRRO / ZONA DE ENTREGA ────────────────────────────
function renderChaoZonas(pedidos) {
  // Agrupa: TURNO → ZONA → BAIRRO → pedidos
  const turnosOrdem = ['manha','tarde','noite','sem'];
  const buckets = {};
  for (const t of turnosOrdem) buckets[t] = {};

  for (const o of pedidos) {
    const t = getTurnoPedido(o);
    const z = resolveZona(o);
    const b = (o.deliveryNeighborhood || o.deliveryZone || 'Sem bairro').trim() || 'Sem bairro';
    if (!buckets[t][z]) buckets[t][z] = {};
    if (!buckets[t][z][b]) buckets[t][z][b] = [];
    buckets[t][z][b].push(o);
  }

  const totalP = pedidos.length;

  let html = `
<div class="card" style="margin-bottom:10px;background:linear-gradient(135deg,#FAE8E6,#FAF7F5);">
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
    <div>
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Total de entregas</div>
      <div style="font-size:24px;font-weight:900;color:#9F1239;">${totalP}</div>
    </div>
    <div style="font-size:12px;color:var(--muted);max-width:380px;text-align:right;">
      Pedidos organizados por <strong>turno → zona → bairro</strong> para facilitar o roteiro do entregador.
    </div>
    <button class="btn btn-primary btn-sm" id="btn-export-chao-zonas">📤 CSV</button>
  </div>
</div>`;

  if (totalP === 0) {
    html += `<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
      <div style="font-size:48px;margin-bottom:12px;">📭</div>
      <p>Nenhuma entrega no período selecionado.</p>
    </div>`;
    return html;
  }

  for (const t of turnosOrdem) {
    const zonas = buckets[t];
    const zonasKeys = Object.keys(zonas);
    if (!zonasKeys.length) continue;
    const meta = TURNOS[t];
    const totalTurno = zonasKeys.reduce((s,z) => s + Object.values(zonas[z]).reduce((x,arr)=>x+arr.length,0), 0);

    html += `<div class="card" style="margin-bottom:12px;border-left:6px solid ${meta.color};">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;padding-bottom:8px;border-bottom:2px solid ${meta.color}33;">
        <span style="font-size:18px;font-weight:900;color:${meta.color};">${meta.label}</span>
        <span style="background:${meta.color};color:#fff;border-radius:20px;padding:3px 12px;font-size:12px;font-weight:800;">${totalTurno} entrega${totalTurno>1?'s':''}</span>
      </div>`;

    // Ordena zonas: pelos keys de ZONAS_MANAUS, "Outros" no fim
    const zonasOrd = zonasKeys.sort((a,b) => {
      if (a === 'Outros') return 1;
      if (b === 'Outros') return -1;
      return a.localeCompare(b, 'pt-BR');
    });

    for (const zk of zonasOrd) {
      const zMeta = ZONAS_MANAUS[zk] || { label: zk, color:'#64748B' };
      const bairros = zonas[zk];
      const bairrosOrd = Object.keys(bairros).sort((a,b)=>a.localeCompare(b,'pt-BR'));
      const totalZona = Object.values(bairros).reduce((s,arr)=>s+arr.length,0);

      html += `<div style="margin-bottom:10px;background:${zMeta.color}08;border-radius:8px;padding:10px;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
          <span style="background:${zMeta.color};color:#fff;border-radius:6px;padding:2px 10px;font-size:11px;font-weight:800;">${zMeta.label}</span>
          <span style="font-size:11px;color:var(--muted);font-weight:700;">${totalZona} entrega(s)</span>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:12px;">
          <thead><tr style="background:#fff;border-bottom:1px solid ${zMeta.color}33;">
            <th style="padding:6px 8px;text-align:left;font-size:10px;color:#64748B;text-transform:uppercase;">Bairro</th>
            <th style="padding:6px 8px;text-align:left;font-size:10px;color:#64748B;text-transform:uppercase;">Pedido</th>
            <th style="padding:6px 8px;text-align:left;font-size:10px;color:#64748B;text-transform:uppercase;">Produto(s)</th>
            <th style="padding:6px 8px;text-align:center;font-size:10px;color:#64748B;text-transform:uppercase;">Hora</th>
          </tr></thead>
          <tbody>`;

      for (const bn of bairrosOrd) {
        const lista = bairros[bn].sort((a,b) => String(a.scheduledTime||'99').localeCompare(String(b.scheduledTime||'99')));
        const totalBairro = lista.length;
        lista.forEach((o, idx) => {
          const num = (o.orderNumber||o.numero||'').toString().replace(/^PED-?/i,'');
          const prods = (o.items||[]).map(i => `${i.qty}× ${i.name||'?'}`).join(' · ');
          const hora = (o.scheduledTime && o.scheduledTime!=='00:00') ? o.scheduledTime : (o.scheduledPeriod || '—');
          // Badge de contagem aparece SOMENTE na primeira linha do bairro
          const bairroCell = idx === 0
            ? `<span style="font-weight:700;color:#1E293B;">${bn}</span> <span style="display:inline-block;background:${zMeta.color};color:#fff;border-radius:10px;padding:1px 7px;font-size:10px;font-weight:800;margin-left:4px;">${totalBairro}</span>`
            : '';
          html += `<tr style="border-bottom:1px solid #F1F5F9;background:${idx%2?'rgba(255,255,255,.5)':'transparent'};">
            <td style="padding:6px 8px;">${bairroCell}</td>
            <td style="padding:6px 8px;color:#7C3AED;font-weight:700;font-family:Monaco,monospace;">#${num||'—'}</td>
            <td style="padding:6px 8px;color:#475569;">${prods||'—'}</td>
            <td style="padding:6px 8px;text-align:center;font-weight:700;color:${meta.color};">${hora}</td>
          </tr>`;
        });
      }
      html += `</tbody></table></div>`;
    }
    html += `</div>`;
  }
  return html;
}

// ─── C) COMANDAS PARA IMPRIMIR ──────────────────────────────
// ─── Histórico de impressão por INTERVALO DE CÓDIGO ────────────
// Marcia (09/jun/2026 — pre Namorados): controle pra nao duplicar
// comanda na producao. Backup PDF diario imprime TUDO (botao normal
// "Imprimir TODAS"), nao mexe neste historico. O fluxo de CHAO usa
// "Imprimir intervalo de #X a #Y" — depois registra aqui pra saber
// onde parou.
//
// 09/jun/2026 (V2 — pos-incidente): storage MIGRADO de localStorage
// pro BACKEND (modelo PrintHistory). Marcia limpou cache e perdeu o
// historico — risco real de duplicar 100+ comandas. Agora persiste
// em qualquer maquina/sessao.
//
// Cache local em S._printHistByDate[dataIso] pra renderizar sincrono.
// Carregamento assincrono ao mudar a data filtro.

function _getPrintHist(dataIso, categoria = 'comandas') {
  if (!dataIso) return [];
  const key = categoria + ':' + dataIso;
  const cache = (S._printHistByDate || {})[key];
  return Array.isArray(cache) ? cache : [];
}

// Carrega do backend e armazena no S. Trigger render se mudou.
async function loadPrintHistFromBackend(dataIso, categoria = 'comandas') {
  if (!dataIso) return;
  try {
    const { GET } = await import('../services/api.js');
    const r = await GET('/print-history?date=' + encodeURIComponent(dataIso) + '&categoria=' + encodeURIComponent(categoria));
    const arr = Array.isArray(r?.entries) ? r.entries.map(e => ({
      id: e._id,
      from: e.from,
      to: e.to,
      count: e.count,
      user: e.user || '',
      ts: e.createdAt ? new Date(e.createdAt).getTime() : Date.now(),
      tsLabel: e.createdAt
        ? new Date(e.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Manaus', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })
        : '',
    })) : [];
    if (!S._printHistByDate) S._printHistByDate = {};
    const cacheKey = categoria + ':' + dataIso;
    const prev = JSON.stringify(S._printHistByDate[cacheKey] || []);
    const novo = JSON.stringify(arr);
    if (prev !== novo) {
      S._printHistByDate[cacheKey] = arr;
      // Re-render apenas se ainda esta na pagina relatorios+chao+comandas
      try {
        if (S.page === 'relatorios' && S._relTab === 'chaoDatas') {
          const { render } = await import('../main.js');
          render();
        }
      } catch(_){}
    }
  } catch(e) {
    console.warn('[printHist] erro ao carregar do backend:', e?.message || e);
  }
}
// Expoe globalmente pra main.js / handlers chamarem
if (typeof window !== 'undefined') {
  window.loadPrintHistFromBackend = loadPrintHistFromBackend;
}
// Extrai numero inteiro do orderNumber (aceita '01911', '#01911', 1911, 'PED-1911')
function _orderNum(o) {
  const raw = o?.orderNumber || o?.numero || '';
  const m = String(raw).match(/\d+/);
  return m ? parseInt(m[0], 10) : 0;
}
function _fmtNum5(n) {
  return '#' + String(n).padStart(5, '0');
}

function renderChaoComandas(pedidos) {
  const org = S._chaoComandaOrg || 'turno'; // turno | zona | bairro | prioridade
  // Dispara carregamento do historico do backend pra data atual (assincrono).
  // Quando chegar, atualiza S._printHistByDate e re-renderiza.
  try {
    const _d1 = S._chaoD1;
    if (_d1 && _d1 === S._chaoD2) {
      // Evita re-fetch desnecessario (ja carregou recentemente)
      const fk = 'comandas:' + _d1;
      const lastFetch = (S._printHistFetchedAt || {})[fk] || 0;
      if (Date.now() - lastFetch > 8000) { // 8s anti-thrash
        if (!S._printHistFetchedAt) S._printHistFetchedAt = {};
        S._printHistFetchedAt[fk] = Date.now();
        if (typeof window !== 'undefined' && window.loadPrintHistFromBackend) {
          window.loadPrintHistFromBackend(_d1, 'comandas');
        }
      }
    }
  } catch(_){}

  // Filtros pre-selecao
  const filTurnos    = new Set(S._chaoFilTurnos    || []); // ['manha','tarde','noite','sem']
  const filZonas     = new Set(S._chaoFilZonas     || []); // ['Centro-Sul','Leste',...]
  const filBairros   = new Set(S._chaoFilBairros   || []); // ['Centro','Aleixo',...]
  const filPrioridades = new Set(S._chaoFilPrioridades || []); // ['alta','media','baixa']
  const selecionados = new Set(S._chaoSelecionados || []); // _ids dos pedidos marcados

  // Helper: prioridade por antecedencia (criado vs entrega)
  const _prioridadeOrdem = { alta:0, media:1, baixa:2, normal:3 };
  const _prioridadePedido = (o) => {
    if (!o.createdAt || !o.scheduledDate) return { key:'normal', label:'Normal', cor:'#64748B' };
    const dd = Math.floor((new Date(o.scheduledDate) - new Date(o.createdAt))/86400000);
    if (dd >= 14) return { key:'alta',  label:'🎯 Alta',  cor:'#DC2626' };
    if (dd >= 7)  return { key:'media', label:'📅 Média', cor:'#F59E0B' };
    if (dd >= 3)  return { key:'baixa', label:'⏰ Baixa', cor:'#15803D' };
    return { key:'normal', label:'Normal', cor:'#64748B' };
  };

  // Aplica filtros
  let filtrados = pedidos.filter(o => {
    if (filTurnos.size && !filTurnos.has(getTurnoPedido(o))) return false;
    if (filZonas.size && !filZonas.has(resolveZona(o))) return false;
    if (filBairros.size) {
      const b = (o.deliveryNeighborhood || o.deliveryZone || '').trim();
      if (!filBairros.has(b)) return false;
    }
    if (filPrioridades.size && !filPrioridades.has(_prioridadePedido(o).key)) return false;
    return true;
  });

  // Ordena
  let ordenados = [...filtrados];
  if (org === 'turno') {
    const w = { manha:0, tarde:1, noite:2, sem:3 };
    ordenados.sort((a,b) => {
      const ta = w[getTurnoPedido(a)], tb = w[getTurnoPedido(b)];
      if (ta !== tb) return ta - tb;
      return String(a.scheduledTime||'99').localeCompare(String(b.scheduledTime||'99'));
    });
  } else if (org === 'zona') {
    ordenados.sort((a,b) => {
      const za = resolveZona(a), zb = resolveZona(b);
      if (za !== zb) return za.localeCompare(zb,'pt-BR');
      return (a.deliveryNeighborhood||'').localeCompare(b.deliveryNeighborhood||'','pt-BR');
    });
  } else if (org === 'prioridade') {
    ordenados.sort((a,b) => {
      const pa = _prioridadeOrdem[_prioridadePedido(a).key];
      const pb = _prioridadeOrdem[_prioridadePedido(b).key];
      if (pa !== pb) return pa - pb;
      return String(a.scheduledTime||'99').localeCompare(String(b.scheduledTime||'99'));
    });
  } else { // bairro
    ordenados.sort((a,b) => (a.deliveryNeighborhood||'zzz').localeCompare(b.deliveryNeighborhood||'zzz','pt-BR'));
  }

  // Agrupa para exibição
  const groupKey = (o) => {
    if (org === 'turno') return TURNOS[getTurnoPedido(o)]?.label || '—';
    if (org === 'zona')  return ZONAS_MANAUS[resolveZona(o)]?.label || '—';
    if (org === 'prioridade') return _prioridadePedido(o).label;
    return o.deliveryNeighborhood || o.deliveryZone || 'Sem bairro';
  };
  const grupos = {};
  for (const o of ordenados) {
    const k = groupKey(o);
    if (!grupos[k]) grupos[k] = [];
    grupos[k].push(o);
  }

  // Listas de opcoes para os filtros chips
  const turnosDisponiveis = [
    { k:'manha', l:'🌅 Manhã' },
    { k:'tarde', l:'☀️ Tarde' },
    { k:'noite', l:'🌙 Noite' },
    { k:'sem',   l:'❓ Sem turno' },
  ];
  const zonasDisponiveis = Object.entries(ZONAS_MANAUS).map(([k,v]) => ({ k, l:v.label }));
  const bairrosDisponiveis = [...new Set(pedidos.map(o => (o.deliveryNeighborhood||o.deliveryZone||'').trim()).filter(Boolean))].sort();
  const prioridadesDisponiveis = [
    { k:'alta',   l:'🎯 Alta',   cor:'#DC2626' },
    { k:'media',  l:'📅 Média',  cor:'#F59E0B' },
    { k:'baixa',  l:'⏰ Baixa',  cor:'#15803D' },
    { k:'normal', l:'Normal',    cor:'#64748B' },
  ];

  const chipFiltro = (kind, key, label, cor) => {
    const ativo = (
      (kind==='turno'      && filTurnos.has(key))    ||
      (kind==='zona'       && filZonas.has(key))     ||
      (kind==='bairro'     && filBairros.has(key))   ||
      (kind==='prioridade' && filPrioridades.has(key))
    );
    const c = cor || '#9F1239';
    return `<button type="button" data-chao-fil="${kind}" data-chao-fil-val="${esc(key)}"
      style="background:${ativo?c:'#fff'};color:${ativo?'#fff':c};border:1px solid ${c};
      border-radius:14px;padding:3px 10px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap;">
      ${ativo?'✓ ':''}${label}
    </button>`;
  };

  // Quantos selecionados (apos filtro)
  const idsAposFiltro = new Set(ordenados.map(o => String(o._id)));
  const qtdSelecAposFiltro = [...selecionados].filter(id => idsAposFiltro.has(id)).length;
  // Quantos vao imprimir: se ha selecionados use, senao todos do filtro
  const idsParaImprimir = qtdSelecAposFiltro > 0
    ? ordenados.filter(o => selecionados.has(String(o._id)))
    : ordenados;

  return `
<div class="card" style="margin-bottom:10px;background:linear-gradient(135deg,#FAE8E6,#FAF7F5);">
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
    <div>
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Comandas (após filtros)</div>
      <div style="font-size:24px;font-weight:900;color:#9F1239;">${ordenados.length} <span style="font-size:13px;color:var(--muted);font-weight:500;">de ${pedidos.length} no período</span></div>
      ${qtdSelecAposFiltro > 0 ? `<div style="font-size:11px;color:#15803D;font-weight:700;margin-top:2px;">✓ ${qtdSelecAposFiltro} selecionado(s) para imprimir</div>` : ''}
    </div>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
      <span style="font-size:11px;color:var(--muted);font-weight:700;">Organizar por:</span>
      <select class="fi" id="chao-comanda-org" style="width:auto;font-size:12px;">
        <option value="turno"      ${org==='turno'     ?'selected':''}>⏰ Turno</option>
        <option value="zona"       ${org==='zona'      ?'selected':''}>🗺️ Zona</option>
        <option value="bairro"     ${org==='bairro'    ?'selected':''}>📍 Bairro</option>
        <option value="prioridade" ${org==='prioridade'?'selected':''}>🎯 Prioridade</option>
      </select>
      <button class="btn btn-primary btn-sm" id="btn-print-chao-comandas" ${idsParaImprimir.length===0?'disabled':''}>
        🖨️ Imprimir ${qtdSelecAposFiltro>0 ? qtdSelecAposFiltro+' selecionada(s)' : 'TODAS '+ordenados.length}
      </button>
      <button class="btn btn-sm" id="btn-print-chao-cartoes" ${idsParaImprimir.length===0?'disabled':''}
        style="background:linear-gradient(135deg,#9F1239,#C8736A);color:#fff;border:none;font-weight:700;"
        title="Imprime cartões (mensagem do cartão) de TODOS os pedidos filtrados em folhas A4 (16 cartões por folha)">
        💌 Imprimir Cartões de TODOS Pedidos
      </button>
    </div>
  </div>

  <!-- Filtros Multi-select por chip -->
  <div style="display:grid;gap:8px;">
    <div>
      <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">⏰ Turno (clique p/ filtrar)</div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;">
        ${turnosDisponiveis.map(t => chipFiltro('turno', t.k, t.l, '#3B82F6')).join('')}
      </div>
    </div>
    <div>
      <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">🗺️ Zona</div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;">
        ${zonasDisponiveis.map(z => chipFiltro('zona', z.k, z.l, '#7C3AED')).join('')}
      </div>
    </div>
    <div>
      <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">🎯 Prioridade</div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;">
        ${prioridadesDisponiveis.map(p => chipFiltro('prioridade', p.k, p.l, p.cor)).join('')}
      </div>
    </div>
    ${bairrosDisponiveis.length ? `
    <div>
      <div style="font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">📍 Bairro (${bairrosDisponiveis.length} disponíveis)</div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;max-height:80px;overflow-y:auto;padding:4px;background:#fff;border-radius:6px;">
        ${bairrosDisponiveis.map(b => chipFiltro('bairro', b, b, '#059669')).join('')}
      </div>
    </div>
    ` : ''}
    <div style="display:flex;justify-content:space-between;align-items:center;padding-top:6px;border-top:1px dashed #FECDD3;">
      <button class="btn btn-ghost btn-xs" id="btn-chao-fil-clear" style="font-size:11px;color:#DC2626;">✕ Limpar filtros</button>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-ghost btn-xs" id="btn-chao-sel-all" style="font-size:11px;">☑️ Selecionar todas mostradas</button>
        <button class="btn btn-ghost btn-xs" id="btn-chao-sel-none" style="font-size:11px;">☐ Limpar seleção</button>
      </div>
    </div>
  </div>
</div>

${(() => {
  // ─── PAINEL DE IMPRESSAO POR INTERVALO ─────────────────────
  // Marcia (09/jun/2026): controle pra producao do Dia dos Namorados.
  // Imprime de #X a #Y, registra o intervalo, sugere o proximo
  // a partir do ultimo numero ja impresso. Backup PDF diario nao
  // mexe neste historico.
  const d1 = S._chaoD1 || '';
  const d2 = S._chaoD2 || '';
  // So mostra se a data de entrega esta cravada (d1==d2, 1 dia so)
  if (!d1 || d1 !== d2) {
    return `
<div class="card" style="margin-bottom:10px;background:#FEF9C3;border-left:4px solid #CA8A04;">
  <div style="font-weight:800;color:#854D0E;font-size:13px;margin-bottom:4px;">
    📍 IMPRESSÃO POR INTERVALO DE CÓDIGO
  </div>
  <div style="font-size:12px;color:#713F12;">
    Selecione UMA data de entrega (mesma data em inicial e final) para usar este controle.
    Ex: <strong>12/06/2026 → 12/06/2026</strong>.
  </div>
</div>`;
  }
  const hist = _getPrintHist(d1, 'comandas');
  // Pendentes deste mesmo (data, categoria) — entries que falharam pra registrar no backend
  let pendentes = [];
  try {
    const raw = localStorage.getItem('fv_print_hist_pending');
    const arr = raw ? (JSON.parse(raw) || []) : [];
    pendentes = arr.filter(p => p.deliveryDate === d1 && p.categoria === 'comandas');
  } catch(_){}
  const dataLabel = (() => {
    const [y,m,dd] = d1.split('-');
    return `${dd}/${m}/${y}`;
  })();
  // Calcula ultimo numero ja impresso
  let ultimoNum = 0;
  for (const h of hist) {
    if (h.to > ultimoNum) ultimoNum = h.to;
  }
  // Numeros disponiveis (de pedidos da data, ja filtrados por d1==d2)
  const numerosDisp = pedidos.map(_orderNum).filter(n => n > 0);
  const minDisp = numerosDisp.length ? Math.min(...numerosDisp) : 0;
  const maxDisp = numerosDisp.length ? Math.max(...numerosDisp) : 0;
  // Sugestao: proxFrom = max(ultimoNum+1, minDisp); proxTo = maxDisp
  const proxFrom = ultimoNum > 0 ? ultimoNum + 1 : minDisp;
  const proxTo = maxDisp;
  // Faltam X pedidos pra imprimir
  const faltam = numerosDisp.filter(n => n > ultimoNum).length;

  return `
${pendentes.length ? `
<div class="card" style="margin-bottom:10px;background:#FEF3C7;border-left:4px solid #CA8A04;">
  <div style="font-weight:800;color:#854D0E;font-size:13px;margin-bottom:6px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
    <span>⚠️ ${pendentes.length} registro(s) pendente(s) — backend recusou na primeira tentativa</span>
    <div style="display:flex;gap:6px;">
      <button data-print-pending-retry-all="comandas" data-print-pending-date="${d1}" style="background:#15803D;color:#fff;border:none;padding:6px 12px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">🔄 Tentar registrar tudo</button>
      <button data-print-pending-clear="comandas" data-print-pending-date="${d1}" style="background:#fff;color:#DC2626;border:1px solid #FCA5A5;padding:6px 12px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">🗑️ Descartar</button>
    </div>
  </div>
  <div style="display:flex;flex-direction:column;gap:3px;">
    ${pendentes.map(p => `
      <div style="background:#fff;border:1px solid #FCD34D;border-radius:6px;padding:5px 9px;font-size:11px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span><strong>${_fmtNum5(p.from)} → ${_fmtNum5(p.to)}</strong> · ${p.count} comanda(s)</span>
        <span style="color:#854D0E;font-size:10px;">${esc(p.erroMsg||'')}</span>
      </div>
    `).join('')}
  </div>
</div>` : ''}

<div class="card" style="margin-bottom:10px;background:#FFF7F8;border-left:4px solid #9F1239;">
  <div style="font-weight:800;color:#9F1239;font-size:13px;margin-bottom:8px;display:flex;align-items:center;gap:8px;">
    📍 IMPRESSÃO POR INTERVALO DE CÓDIGO
    <span style="background:#9F1239;color:#fff;border-radius:20px;padding:2px 10px;font-size:11px;">${dataLabel}</span>
  </div>

  ${hist.length ? `
    <div style="font-size:11px;color:#475569;margin-bottom:8px;">
      <div style="font-weight:700;margin-bottom:4px;">Histórico de impressões para o chão:</div>
      <div style="display:flex;flex-direction:column;gap:3px;max-height:140px;overflow-y:auto;">
        ${hist.slice().reverse().map(h => `
          <div style="background:#fff;border:1px solid #FECDD3;border-radius:6px;padding:5px 9px;font-size:11px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span><strong>${_fmtNum5(h.from)} → ${_fmtNum5(h.to)}</strong>
              <span style="color:#9F1239;font-weight:700;margin-left:6px;">${h.count} comanda(s)</span>
            </span>
            <span style="color:#64748B;font-size:10px;">${esc(h.user || '—')} · ${esc(h.tsLabel || '')}</span>
            <button data-print-hist-del="${h.id}" data-print-hist-date="${d1}" title="Remover este registro do histórico" style="background:none;border:none;color:#DC2626;cursor:pointer;font-size:14px;padding:0 3px;font-weight:700;">×</button>
          </div>
        `).join('')}
      </div>
      <div style="margin-top:8px;padding:6px 10px;background:#DCFCE7;border-radius:6px;font-weight:700;color:#14532D;font-size:12px;">
        ✅ Último código impresso: <strong>${_fmtNum5(ultimoNum)}</strong>
        ${faltam > 0
          ? `· <span style="color:#9F1239;">${faltam} pedido(s) NOVO(S) ainda não impressos</span>`
          : `· <span style="color:#15803D;">tudo impresso até agora</span>`}
      </div>
    </div>
  ` : `
    <div style="font-size:11px;color:#64748B;margin-bottom:8px;font-style:italic;">
      Nenhuma impressão de produção registrada ainda para <strong>${dataLabel}</strong>.
      ${numerosDisp.length ? `Pedidos disponíveis: <strong>${_fmtNum5(minDisp)} → ${_fmtNum5(maxDisp)}</strong> (${numerosDisp.length} no total)` : ''}
    </div>
  `}

  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:end;margin-bottom:6px;">
    <div class="fg" style="margin:0;">
      <label class="fl" style="font-size:10px;">De código #</label>
      <input class="fi" id="chao-print-from" type="number" min="1" placeholder="${proxFrom||''}" value="${proxFrom||''}" data-chao-numeros="${numerosDisp.join(',')}" data-chao-data="${dataLabel}" style="font-size:13px;font-weight:700;"/>
    </div>
    <div class="fg" style="margin:0;">
      <label class="fl" style="font-size:10px;">Até código #</label>
      <input class="fi" id="chao-print-to" type="number" min="1" placeholder="${proxTo||''}" value="${proxTo||''}" style="font-size:13px;font-weight:700;"/>
    </div>
  </div>

  <div id="chao-print-range-preview" style="margin-bottom:8px;padding:7px 10px;background:#EFF6FF;border:1px solid #93C5FD;border-radius:6px;font-size:12px;font-weight:700;color:#1E40AF;">
    ${(() => {
      const f = proxFrom || 0;
      const t = proxTo || 0;
      if (!f || !t || f > t) return `🔍 Digite o intervalo acima pra ver quantos pedidos pra <strong>${dataLabel}</strong> caem nele.`;
      const dentro = numerosDisp.filter(n => n >= f && n <= t).length;
      return `🔍 Encontrados <strong>${dentro}</strong> pedido(s) para <strong>${dataLabel}</strong> entre <strong>${_fmtNum5(f)}</strong> e <strong>${_fmtNum5(t)}</strong>${dentro===0 ? ` <span style="color:#DC2626;">⚠️ nenhum vai ser impresso</span>` : ''}`;
    })()}
  </div>

  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
    <button class="btn btn-sm" id="btn-chao-print-range-backup" title="Imprime SEM mexer no histórico — use pra salvar em PDF de backup diário" style="background:#475569;color:#fff;border:none;font-weight:700;padding:8px 14px;flex:1;min-width:180px;">
      💾 Backup PDF (não marca histórico)
    </button>
    <button class="btn btn-sm" id="btn-chao-print-range" title="Imprime PRA PRODUÇÃO — pergunta se registra no histórico depois" style="background:#9F1239;color:#fff;border:none;font-weight:700;padding:8px 14px;flex:1;min-width:180px;">
      🌹 IMPRIMIR PRA CHÃO (marca histórico)
    </button>
    ${hist.length ? `<button class="btn btn-ghost btn-sm" id="btn-chao-print-hist-clear" title="Apagar TODO histórico desta data (cuidado!)" style="font-size:11px;color:#DC2626;">🗑️ Limpar histórico</button>` : ''}
  </div>

  <div style="font-size:10px;color:#64748B;margin-top:8px;font-style:italic;line-height:1.5;background:#fff;padding:6px 9px;border-radius:6px;border-left:3px solid #FECDD3;">
    💡 <strong>Diferença dos botões:</strong><br/>
    • <strong style="color:#475569;">💾 Backup PDF</strong> — só imprime/salva, NÃO mexe no histórico. Use no backup diário pra PDF.<br/>
    • <strong style="color:#9F1239;">🌹 Imprimir pra chão</strong> — imprime e pergunta se registra. Use quando a impressão é PRA VALER (entregar pras meninas montarem).
  </div>
</div>`;
})()}

${ordenados.length === 0 ? `
<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
  <div style="font-size:48px;margin-bottom:12px;">📭</div>
  <p>Nenhum pedido com esses filtros.</p>
</div>
` : `
<div class="card">
  ${Object.entries(grupos).map(([gk, lista]) => {
    const idsGrupo = lista.map(o => String(o._id));
    const selecGrupo = idsGrupo.filter(id => selecionados.has(id)).length;
    const todasSelecGrupo = selecGrupo === idsGrupo.length;
    return `
    <div style="margin-bottom:14px;">
      <div style="display:flex;align-items:center;gap:10px;padding:8px 10px;background:#FAFAFA;border-radius:8px;margin-bottom:6px;border-left:4px solid var(--rose);">
        <input type="checkbox" data-chao-sel-grupo="${esc(idsGrupo.join(','))}" ${todasSelecGrupo?'checked':''}
          style="width:16px;height:16px;cursor:pointer;accent-color:var(--rose);" title="Selecionar/desmarcar grupo"/>
        <span style="font-weight:800;color:var(--ink);font-size:13px;">${gk}</span>
        <span style="background:var(--rose);color:#fff;border-radius:20px;padding:2px 10px;font-size:11px;font-weight:700;">${lista.length} entrega(s)</span>
        ${selecGrupo>0 ? `<span style="background:#15803D;color:#fff;border-radius:20px;padding:2px 10px;font-size:11px;font-weight:700;">✓ ${selecGrupo} selec.</span>` : ''}
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr style="background:#fff;border-bottom:1px solid var(--border);">
          <th style="padding:6px 8px;text-align:center;width:36px;"></th>
          <th style="padding:6px 8px;text-align:left;font-size:10px;color:#64748B;text-transform:uppercase;width:90px;">Pedido</th>
          <th style="padding:6px 8px;text-align:left;font-size:10px;color:#64748B;text-transform:uppercase;">Cliente / Destinatário</th>
          <th style="padding:6px 8px;text-align:left;font-size:10px;color:#64748B;text-transform:uppercase;">Bairro</th>
          <th style="padding:6px 8px;text-align:center;font-size:10px;color:#64748B;text-transform:uppercase;width:90px;">Prior.</th>
          <th style="padding:6px 8px;text-align:center;font-size:10px;color:#64748B;text-transform:uppercase;width:90px;">Hora</th>
          <th style="padding:6px 8px;text-align:center;font-size:10px;color:#64748B;text-transform:uppercase;width:60px;">Imp.</th>
        </tr></thead>
        <tbody>
          ${lista.map(o => {
            const num = (o.orderNumber||o.numero||'').toString().replace(/^PED-?/i,'');
            const cli = o.clientName || o.client?.name || '—';
            const dst = o.recipient && o.recipient !== cli ? ` → ${o.recipient}` : '';
            const bairro = o.deliveryNeighborhood || o.deliveryZone || '—';
            const hora = (o.scheduledTime && o.scheduledTime!=='00:00') ? o.scheduledTime : (o.scheduledPeriod || '—');
            const prio = _prioridadePedido(o);
            const selecionado = selecionados.has(String(o._id));
            return `<tr style="border-bottom:1px solid #F1F5F9;${selecionado?'background:#DCFCE7;':''}">
              <td style="padding:6px 8px;text-align:center;">
                <input type="checkbox" data-chao-sel="${o._id}" ${selecionado?'checked':''}
                  style="width:16px;height:16px;cursor:pointer;accent-color:#15803D;"/>
              </td>
              <td style="padding:6px 8px;color:#7C3AED;font-weight:700;font-family:Monaco,monospace;">#${num||'—'}</td>
              <td style="padding:6px 8px;font-weight:600;">${cli}<span style="color:#059669;font-weight:500;font-size:11px;">${dst}</span></td>
              <td style="padding:6px 8px;color:#475569;">${bairro}</td>
              <td style="padding:6px 8px;text-align:center;">
                <span style="background:${prio.cor}22;color:${prio.cor};border:1px solid ${prio.cor}44;border-radius:10px;padding:1px 6px;font-size:9px;font-weight:700;">${prio.label}</span>
              </td>
              <td style="padding:6px 8px;text-align:center;font-weight:700;color:#1E40AF;">${hora}</td>
              <td style="padding:6px 8px;text-align:center;">
                <button class="btn btn-ghost btn-xs" data-chao-print="${o._id}" title="Imprimir esta">🖨️</button>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  }).join('')}
</div>

<div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;padding:12px;margin-top:10px;font-size:12px;color:#1E40AF;">
  💡 Use os <strong>chips</strong> acima para filtrar por turno/zona/prioridade/bairro e os <strong>checkboxes</strong> para selecionar comandas específicas.
  Sem seleção = imprime todas filtradas. Com seleção = imprime só as marcadas. <strong>1 grupo = 1 click</strong> seleciona/desmarca tudo.
</div>
`}`;
}

// ── SUB-TAB CARTOES PARA IMPRIMIR (Chao Datas Comem.) ────────
// Marcia (09/jun/2026): aba dedicada para impressao de CARTOES
// (mensagem do cartao) pra producao do Dia dos Namorados. Mesmo
// fluxo da aba Comandas — filtro por data, intervalo de codigos,
// 2 botoes (backup PDF vs producao com historico).
// Historico separado: categoria 'cartoes' (nao se mistura com
// 'comandas' mesmo na mesma data de entrega).
function renderChaoCartoes(pedidos) {
  // Dispara carregamento do historico (categoria=cartoes) pra data atual
  try {
    const _d1 = S._chaoD1;
    if (_d1 && _d1 === S._chaoD2) {
      const fk = 'cartoes:' + _d1;
      const lastFetch = (S._printHistFetchedAt || {})[fk] || 0;
      if (Date.now() - lastFetch > 8000) {
        if (!S._printHistFetchedAt) S._printHistFetchedAt = {};
        S._printHistFetchedAt[fk] = Date.now();
        if (typeof window !== 'undefined' && window.loadPrintHistFromBackend) {
          window.loadPrintHistFromBackend(_d1, 'cartoes');
        }
      }
    }
  } catch(_){}

  // So pedidos COM mensagem de cartao preenchida — sem mensagem nao da pra imprimir
  const pedidosComCartao = pedidos.filter(o => o && o.cardMessage && String(o.cardMessage).trim());

  const d1 = S._chaoD1 || '';
  const d2 = S._chaoD2 || '';

  if (!d1 || d1 !== d2) {
    return `
<div class="card" style="margin-bottom:10px;background:#FEF9C3;border-left:4px solid #CA8A04;">
  <div style="font-weight:800;color:#854D0E;font-size:13px;margin-bottom:4px;">
    💌 IMPRESSÃO DE CARTÕES POR INTERVALO DE CÓDIGO
  </div>
  <div style="font-size:12px;color:#713F12;">
    Selecione UMA data de entrega (mesma data em inicial e final) para usar este controle.
    Ex: <strong>12/06/2026 → 12/06/2026</strong>.
  </div>
</div>
<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
  <div style="font-size:48px;margin-bottom:12px;">💌</div>
  <p>${pedidosComCartao.length} pedido(s) com mensagem de cartão preenchida no período.</p>
  <p style="font-size:11px;">Defina UMA data de entrega para usar o painel de impressão por intervalo.</p>
</div>`;
  }

  const hist = _getPrintHist(d1, 'cartoes');
  let pendentes = [];
  try {
    const raw = localStorage.getItem('fv_print_hist_pending');
    const arr = raw ? (JSON.parse(raw) || []) : [];
    pendentes = arr.filter(p => p.deliveryDate === d1 && p.categoria === 'cartoes');
  } catch(_){}
  const dataLabel = (() => {
    const [y,m,dd] = d1.split('-');
    return `${dd}/${m}/${y}`;
  })();
  let ultimoNum = 0;
  for (const h of hist) {
    if (h.to > ultimoNum) ultimoNum = h.to;
  }
  const numerosDisp = pedidosComCartao.map(_orderNum).filter(n => n > 0);
  const minDisp = numerosDisp.length ? Math.min(...numerosDisp) : 0;
  const maxDisp = numerosDisp.length ? Math.max(...numerosDisp) : 0;
  const proxFrom = ultimoNum > 0 ? ultimoNum + 1 : minDisp;
  const proxTo = maxDisp;
  const faltam = numerosDisp.filter(n => n > ultimoNum).length;

  // Template do cartao — link rapido pra configurar em Configuracoes > Cartoes
  // 09/jun/2026: link agora abre o editor JA pre-selecionando o formato
  // "chaoDatas" (template independente — nao mexe nos outros cartoes).
  const templateLink = `<a href="#" data-go-config-cartao style="color:#9F1239;font-weight:700;text-decoration:underline;">⚙️ Configurar template SÓ do Chão de Datas</a>`;

  return `
<div class="card" style="margin-bottom:10px;background:linear-gradient(135deg,#FAE8E6,#FAF7F5);">
  <div style="display:flex;justify-content:space-around;flex-wrap:wrap;gap:14px;align-items:center;">
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Pedidos com mensagem</div>
      <div style="font-size:24px;font-weight:900;color:#9F1239;">${pedidosComCartao.length}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Sem mensagem (ignorados)</div>
      <div style="font-size:24px;font-weight:900;color:#94A3B8;">${pedidos.length - pedidosComCartao.length}</div>
    </div>
    <div style="text-align:center;">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Total no período</div>
      <div style="font-size:24px;font-weight:900;color:#7C3AED;">${pedidos.length}</div>
    </div>
  </div>
  <div style="text-align:center;margin-top:10px;font-size:11px;">
    ${templateLink} · 16 cartões por folha A4
  </div>
</div>

${pendentes.length ? `
<div class="card" style="margin-bottom:10px;background:#FEF3C7;border-left:4px solid #CA8A04;">
  <div style="font-weight:800;color:#854D0E;font-size:13px;margin-bottom:6px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
    <span>⚠️ ${pendentes.length} registro(s) pendente(s) — backend recusou na primeira tentativa</span>
    <div style="display:flex;gap:6px;">
      <button data-print-pending-retry-all="cartoes" data-print-pending-date="${d1}" style="background:#15803D;color:#fff;border:none;padding:6px 12px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">🔄 Tentar registrar tudo</button>
      <button data-print-pending-clear="cartoes" data-print-pending-date="${d1}" style="background:#fff;color:#DC2626;border:1px solid #FCA5A5;padding:6px 12px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">🗑️ Descartar</button>
    </div>
  </div>
  <div style="display:flex;flex-direction:column;gap:3px;">
    ${pendentes.map(p => `
      <div style="background:#fff;border:1px solid #FCD34D;border-radius:6px;padding:5px 9px;font-size:11px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span><strong>${_fmtNum5(p.from)} → ${_fmtNum5(p.to)}</strong> · ${p.count} cartão(ões)</span>
        <span style="color:#854D0E;font-size:10px;">${esc(p.erroMsg||'')}</span>
      </div>
    `).join('')}
  </div>
</div>` : ''}

<div class="card" style="margin-bottom:10px;background:#FFF7F8;border-left:4px solid #9F1239;">
  <div style="font-weight:800;color:#9F1239;font-size:13px;margin-bottom:8px;display:flex;align-items:center;gap:8px;">
    💌 IMPRESSÃO DE CARTÕES POR INTERVALO DE CÓDIGO
    <span style="background:#9F1239;color:#fff;border-radius:20px;padding:2px 10px;font-size:11px;">${dataLabel}</span>
  </div>

  ${hist.length ? `
    <div style="font-size:11px;color:#475569;margin-bottom:8px;">
      <div style="font-weight:700;margin-bottom:4px;">Histórico de impressões de cartões:</div>
      <div style="display:flex;flex-direction:column;gap:3px;max-height:140px;overflow-y:auto;">
        ${hist.slice().reverse().map(h => `
          <div style="background:#fff;border:1px solid #FECDD3;border-radius:6px;padding:5px 9px;font-size:11px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span><strong>${_fmtNum5(h.from)} → ${_fmtNum5(h.to)}</strong>
              <span style="color:#9F1239;font-weight:700;margin-left:6px;">${h.count} cartão(ões)</span>
            </span>
            <span style="color:#64748B;font-size:10px;">${esc(h.user || '—')} · ${esc(h.tsLabel || '')}</span>
            <button data-print-hist-del-cartoes="${h.id}" data-print-hist-date="${d1}" title="Remover este registro do histórico" style="background:none;border:none;color:#DC2626;cursor:pointer;font-size:14px;padding:0 3px;font-weight:700;">×</button>
          </div>
        `).join('')}
      </div>
      <div style="margin-top:8px;padding:6px 10px;background:#DCFCE7;border-radius:6px;font-weight:700;color:#14532D;font-size:12px;">
        ✅ Último código impresso: <strong>${_fmtNum5(ultimoNum)}</strong>
        ${faltam > 0
          ? `· <span style="color:#9F1239;">${faltam} cartão(ões) NOVO(S) ainda não impressos</span>`
          : `· <span style="color:#15803D;">tudo impresso até agora</span>`}
      </div>
    </div>
  ` : `
    <div style="font-size:11px;color:#64748B;margin-bottom:8px;font-style:italic;">
      Nenhuma impressão de cartões registrada ainda para <strong>${dataLabel}</strong>.
      ${numerosDisp.length ? `Pedidos com cartão disponíveis: <strong>${_fmtNum5(minDisp)} → ${_fmtNum5(maxDisp)}</strong> (${numerosDisp.length} no total)` : ''}
    </div>
  `}

  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:end;margin-bottom:6px;">
    <div class="fg" style="margin:0;">
      <label class="fl" style="font-size:10px;">De código #</label>
      <input class="fi" id="chao-cart-from" type="number" min="1" placeholder="${proxFrom||''}" value="${proxFrom||''}" data-chao-cart-numeros="${numerosDisp.join(',')}" data-chao-cart-data="${dataLabel}" style="font-size:13px;font-weight:700;"/>
    </div>
    <div class="fg" style="margin:0;">
      <label class="fl" style="font-size:10px;">Até código #</label>
      <input class="fi" id="chao-cart-to" type="number" min="1" placeholder="${proxTo||''}" value="${proxTo||''}" style="font-size:13px;font-weight:700;"/>
    </div>
  </div>

  <div id="chao-cart-range-preview" style="margin-bottom:8px;padding:7px 10px;background:#EFF6FF;border:1px solid #93C5FD;border-radius:6px;font-size:12px;font-weight:700;color:#1E40AF;">
    ${(() => {
      const f = proxFrom || 0;
      const t = proxTo || 0;
      if (!f || !t || f > t) return `🔍 Digite o intervalo acima pra ver quantos cartões pra <strong>${dataLabel}</strong> caem nele.`;
      const dentro = numerosDisp.filter(n => n >= f && n <= t).length;
      return `🔍 Encontrados <strong>${dentro}</strong> cartão(ões) para <strong>${dataLabel}</strong> entre <strong>${_fmtNum5(f)}</strong> e <strong>${_fmtNum5(t)}</strong>${dentro===0 ? ` <span style="color:#DC2626;">⚠️ nenhum vai ser impresso</span>` : ''}`;
    })()}
  </div>

  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
    <button class="btn btn-sm" id="btn-chao-cart-range-backup" title="Imprime SEM mexer no histórico — use pra salvar PDF de backup diário" style="background:#475569;color:#fff;border:none;font-weight:700;padding:8px 14px;flex:1;min-width:180px;">
      💾 Backup PDF (não marca histórico)
    </button>
    <button class="btn btn-sm" id="btn-chao-cart-range" title="Imprime PRA PRODUÇÃO — pergunta se registra no histórico depois" style="background:#9F1239;color:#fff;border:none;font-weight:700;padding:8px 14px;flex:1;min-width:180px;">
      💌 IMPRIMIR CARTÕES PRA CHÃO (marca histórico)
    </button>
    ${hist.length ? `<button class="btn btn-ghost btn-sm" id="btn-chao-cart-hist-clear" title="Apagar TODO histórico de cartões desta data" style="font-size:11px;color:#DC2626;">🗑️ Limpar histórico</button>` : ''}
  </div>

  <div style="font-size:10px;color:#64748B;margin-top:8px;font-style:italic;line-height:1.5;background:#fff;padding:6px 9px;border-radius:6px;border-left:3px solid #FECDD3;">
    💡 <strong>Pedidos sem mensagem de cartão</strong> são automaticamente ignorados.<br/>
    📋 <strong>Histórico separado</strong> — comandas e cartões da mesma data têm históricos independentes.<br/>
    🎨 <strong>Template independente</strong> — clique em "⚙️ Configurar template" no topo pra personalizar SÓ os cartões do Chão de Datas (não afeta cartões de outras impressões).
  </div>
</div>

${pedidosComCartao.length === 0 ? `
<div class="card" style="text-align:center;padding:40px;color:var(--muted);">
  <div style="font-size:48px;margin-bottom:12px;">💌</div>
  <p>Nenhum pedido com mensagem de cartão preenchida para esta data.</p>
</div>
` : `
<div class="card">
  <div style="font-weight:800;color:#1E293B;font-size:13px;margin-bottom:10px;">
    📋 Lista de cartões disponíveis (${pedidosComCartao.length})
  </div>
  <table style="width:100%;border-collapse:collapse;font-size:12px;">
    <thead><tr style="background:#FAFAFA;border-bottom:1px solid var(--border);">
      <th style="padding:8px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;width:90px;">Código</th>
      <th style="padding:8px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Destinatário</th>
      <th style="padding:8px;text-align:left;font-size:10px;color:#94A3B8;text-transform:uppercase;">Mensagem (preview)</th>
    </tr></thead>
    <tbody>
      ${pedidosComCartao
        .slice()
        .sort((a,b) => _orderNum(a) - _orderNum(b))
        .map(o => {
          const num = _orderNum(o);
          const ja = num <= ultimoNum;
          const dest = o.recipientName || o.clientName || '—';
          const msgPrev = String(o.cardMessage||'').slice(0, 60).replace(/\n/g,' ');
          return `<tr style="border-bottom:1px solid #F3F4F6;${ja?'background:#F0FDF4;':''}">
            <td style="padding:6px 8px;font-weight:700;color:${ja?'#15803D':'#9F1239'};">${_fmtNum5(num)} ${ja?'<span title="ja impresso no chao">✓</span>':''}</td>
            <td style="padding:6px 8px;">${esc(dest)}</td>
            <td style="padding:6px 8px;color:#64748B;font-style:italic;">${esc(msgPrev)}${o.cardMessage.length>60?'…':''}</td>
          </tr>`;
        }).join('')}
    </tbody>
  </table>
</div>
`}`;
}

// ── TAB ALTA DEMANDA: Relatorio para datas especiais ──────────
// Dia das Maes, Namorados, Natal, Dia da Mulher — ou data custom.
// Agrega todos os dados do PDV com filtros por produto, bairro,
// horario e data de entrega.
function renderTabAltaDemanda(){
  // Datas especiais (ano corrente) — ajuste automaticamente para o proximo ano
  // quando a data atual ja passou. Usa fuso Manaus (UTC-4) para determinar "hoje".
  const now = new Date();
  const manausNow = new Date(now.getTime() - (4*60 + now.getTimezoneOffset())*60000);
  const thisYear = manausNow.getFullYear();

  // Dia das Maes BR = 2o domingo de maio
  const maesDate = (y) => {
    const d = new Date(y, 4, 1); // 1 de maio
    // avanca ate primeiro domingo
    while (d.getDay() !== 0) d.setDate(d.getDate()+1);
    d.setDate(d.getDate()+7); // segundo domingo
    return d.toISOString().slice(0,10);
  };
  const presets = [
    { key: 'maes',      label: '💐 Dia das Mães',     emoji: '💐', date: maesDate(thisYear) },
    { key: 'namorados', label: '💕 Dia dos Namorados', emoji: '💕', date: `${thisYear}-06-12` },
    { key: 'mulher',    label: '🌹 Dia da Mulher',    emoji: '🌹', date: `${thisYear}-03-08` },
    { key: 'pais',      label: '🎩 Dia dos Pais',     emoji: '🎩', date: (y=>{
        const d=new Date(y,7,1); while(d.getDay()!==0) d.setDate(d.getDate()+1); d.setDate(d.getDate()+7); return d.toISOString().slice(0,10);
      })(thisYear) },
    { key: 'natal',     label: '🎄 Natal',            emoji: '🎄', date: `${thisYear}-12-24` },
    { key: 'valentines',label: '❤️ Valentines Day',   emoji: '❤️', date: `${thisYear}-02-14` },
    { key: 'finados',   label: '🕯️ Finados',          emoji: '🕯️', date: `${thisYear}-11-02` },
  ];

  const selPreset = S._relAltaPreset ?? 'maes';
  const customDate = S._relAltaDate || '';
  const rangeDays  = parseInt(S._relAltaRange, 10) || 3; // dias antes da data
  const fProd   = (S._relAltaProd  || '').toLowerCase().trim();
  const fBairro = (S._relAltaBairro|| '').toLowerCase().trim();
  const fHora1  = S._relAltaHora1 || '';
  const fHora2  = S._relAltaHora2 || '';
  const fTurno  = S._relAltaTurno  || '';     // manha | tarde | noite
  const fPrio   = S._relAltaPrio   || '';     // antecipado | urgente | ultima
  const fStatus = S._relAltaStatus || '';
  const fSecao  = S._relAltaSecao  || 'resumo'; // resumo | producao | entregas | priorizacao | rota | alertas

  // ── HELPERS de turno/priorizacao/rota ──
  // Turnos oficiais: Manha 07-12, Tarde 12:01-18, Noite 18:01-20
  const getTurno = (hm) => {
    if(!hm || hm==='00:00') return '—';
    const [hh, mm] = hm.split(':').map(Number);
    const mins = hh * 60 + (mm || 0);
    if(mins >= 7*60  && mins <= 12*60) return 'manha';
    if(mins >  12*60 && mins <= 18*60) return 'tarde';
    if(mins >  18*60 && mins <= 20*60) return 'noite';
    return '—';
  };
  const turnoLabel = { manha: '🌅 Manhã', tarde: '🌤️ Tarde', noite: '🌙 Noite', '—': 'Sem horário' };

  // Prioridade a partir do diff criado vs entregar
  const getPrioLevel = (o) => {
    if(!o.createdAt || !o.scheduledDate) return { key:'normal', label:'Normal', days:0 };
    const dd = Math.floor((new Date(o.scheduledDate) - new Date(o.createdAt))/86400000);
    if(dd >= 14) return { key:'antecipado', label:'🎯 Antecipado', days:dd };
    if(dd >= 3)  return { key:'antecipado', label:'📅 Antecipado', days:dd };
    if(dd === 0) return { key:'ultima', label:'⚡ Última hora', days:0 };
    return { key:'urgente', label:'🔥 Urgente', days:dd };
  };

  // Zona geografica (regioes de Manaus) — agrupa bairros para roteirizacao
  const getZona = (bairro) => {
    const b = (bairro||'').toLowerCase().trim();
    if(!b) return 'Sem bairro';
    // Centro-Sul
    if(/centro|cachoeirinha|nossa senhora|praca|praça|14 de janeiro|mauazinho|educand|rio negro|adrianopolis|adrianópolis|petropolis|petrópolis|sao geraldo|são geraldo|chapada|parque 10|aleixo/.test(b))
      return 'Centro-Sul';
    // Zona Leste
    if(/jorge teixeira|armando|aleixo|sao jose|são josé|tancredo|colonia|colônia|zumbi|mauazinho|flores|gilberto mestrinho|distrito/.test(b))
      return 'Leste';
    // Zona Norte
    if(/novo aleixo|santa etelvina|cidade nova|monte das|aeroporto|lirio|lírio|nova cidade/.test(b))
      return 'Norte';
    // Zona Oeste
    if(/compensa|santo antonio|santo antônio|sao jorge|são jorge|da paz|glória|gloria|alvorada|redencao|redenção|coroado|planalto|dom pedro/.test(b))
      return 'Oeste';
    return 'Outros';
  };

  // Determina data alvo
  let targetDate = customDate;
  if (!customDate && selPreset) {
    const p = presets.find(x => x.key === selPreset);
    if (p) targetDate = p.date;
  }

  // Janela: (targetDate - rangeDays) ate targetDate
  const targetD = targetDate ? new Date(targetDate + 'T12:00:00') : null;
  const startD  = targetD ? new Date(targetD.getTime() - rangeDays*86400000) : null;

  const inRange = (iso) => {
    if (!iso || !startD || !targetD) return false;
    const d = new Date(iso);
    const dDay = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
    const sDay = new Date(startD.getFullYear(), startD.getMonth(), startD.getDate(), 0);
    const tDay = new Date(targetD.getFullYear(), targetD.getMonth(), targetD.getDate(), 23, 59);
    return dDay >= sDay && dDay <= tDay;
  };

  // Base: pedidos com scheduledDate dentro da janela
  let altos = S.orders.filter(o => o.scheduledDate && inRange(o.scheduledDate));

  // Filtros
  if (fProd) {
    altos = altos.filter(o =>
      (o.items||[]).some(i => (i.name||'').toLowerCase().includes(fProd))
    );
  }
  if (fBairro) {
    altos = altos.filter(o =>
      ((o.deliveryNeighborhood||o.deliveryZone||'').toLowerCase()).includes(fBairro)
    );
  }
  if (fHora1 || fHora2) {
    altos = altos.filter(o => {
      const h = o.scheduledTime;
      if (!h || h === '00:00') return false;
      if (fHora1 && h < fHora1) return false;
      if (fHora2 && h > fHora2) return false;
      return true;
    });
  }
  if (fTurno) {
    altos = altos.filter(o => getTurno(o.scheduledTime) === fTurno);
  }
  if (fPrio) {
    altos = altos.filter(o => getPrioLevel(o).key === fPrio);
  }
  if (fStatus) {
    altos = altos.filter(o => o.status === fStatus);
  }

  // KPIs
  const totalPedidos  = altos.length;
  const totalFat      = altos.filter(o => o.status !== 'Cancelado').reduce((s,o)=>s+(Number(o.total)||0),0);
  const ticket        = totalPedidos ? totalFat/totalPedidos : 0;
  const entregues     = altos.filter(o => o.status === 'Entregue').length;
  const cancelados    = altos.filter(o => o.status === 'Cancelado').length;
  const pendentes     = altos.filter(o => !['Entregue','Cancelado'].includes(o.status)).length;

  // Agregacoes
  const byProd = {};
  altos.forEach(o => (o.items||[]).forEach(i => {
    const n = nomeUnico(i.name);
    if (!byProd[n]) byProd[n] = { qty:0, rev:0 };
    byProd[n].qty += Number(i.qty)||1;
    byProd[n].rev += Number(i.totalPrice) || (Number(i.unitPrice)||0)*(Number(i.qty)||1);
  }));
  const prodList = Object.entries(byProd).sort((a,b)=>b[1].qty-a[1].qty);

  const byBairro = {};
  altos.forEach(o => {
    const b = o.deliveryNeighborhood || o.deliveryZone || '—';
    byBairro[b] = (byBairro[b]||0) + 1;
  });
  const bairroList = Object.entries(byBairro).sort((a,b)=>b[1]-a[1]);

  const byHora = {};
  altos.forEach(o => {
    const h = (o.scheduledTime || '').slice(0,2);
    if (!h || h === '00') return;
    byHora[h+'h'] = (byHora[h+'h']||0) + 1;
  });
  const horaList = Object.entries(byHora).sort((a,b)=>a[0].localeCompare(b[0]));

  const byDia = {};
  altos.forEach(o => {
    const d = (o.scheduledDate||'').slice(0,10);
    byDia[d] = (byDia[d]||0) + 1;
  });
  const diaList = Object.entries(byDia).sort((a,b)=>a[0].localeCompare(b[0]));

  // Lista de bairros disponiveis (para autocomplete)
  const bairros = [...new Set(S.orders.map(o=>(o.deliveryNeighborhood||'').trim()).filter(Boolean))].sort();

  const formatDia = iso => {
    if (!iso) return '—';
    const d = new Date(iso + 'T12:00:00');
    return d.toLocaleDateString('pt-BR',{weekday:'short', day:'2-digit', month:'short'});
  };

  return `
<div class="card" style="margin-bottom:14px;">
  <div class="card-title">💐 Relatório de Alta Demanda</div>
  <p style="font-size:12px;color:var(--muted);margin-bottom:12px;">
    Datas especiais concentram volume enorme em poucos dias. Este relatório organiza todos os pedidos do PDV para planejamento e análise.
  </p>

  <!-- Presets -->
  <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
    ${presets.map(p => `
      <button class="btn btn-sm ${selPreset===p.key && !customDate ? 'btn-primary' : 'btn-ghost'}"
        data-rel-alta-preset="${p.key}" style="font-weight:600;">${p.label}</button>
    `).join('')}
  </div>

  <!-- Filtros -->
  <div class="g3" style="gap:10px;margin-bottom:8px;">
    <div class="fg">
      <label class="fl">🗓️ Data alvo (custom)</label>
      <input type="date" class="fi" id="rel-alta-date" value="${customDate || targetDate || ''}"/>
    </div>
    <div class="fg">
      <label class="fl">📅 Dias antes p/ análise</label>
      <select class="fi" id="rel-alta-range">
        ${[1,2,3,5,7,10,14].map(n=>`<option value="${n}" ${rangeDays===n?'selected':''}>${n} dia${n>1?'s':''} antes</option>`).join('')}
      </select>
    </div>
    <div class="fg">
      <label class="fl">🌹 Produto</label>
      <input type="text" class="fi" id="rel-alta-prod" placeholder="Buscar produto..." value="${fProd}"/>
    </div>
  </div>
  <div class="g3" style="gap:10px;margin-bottom:8px;">
    <div class="fg">
      <label class="fl">📍 Bairro</label>
      <input type="text" class="fi" id="rel-alta-bairro" placeholder="Buscar bairro..." value="${fBairro}" list="rel-alta-bairros"/>
      <datalist id="rel-alta-bairros">${bairros.map(b=>`<option value="${b}">`).join('')}</datalist>
    </div>
    <div class="fg">
      <label class="fl">🕐 Horário de</label>
      <input type="time" class="fi" id="rel-alta-hora1" value="${fHora1}"/>
    </div>
    <div class="fg">
      <label class="fl">🕐 Até</label>
      <input type="time" class="fi" id="rel-alta-hora2" value="${fHora2}"/>
    </div>
  </div>
  <div class="g3" style="gap:10px;margin-bottom:12px;">
    <div class="fg">
      <label class="fl">⏰ Turno</label>
      <select class="fi" id="rel-alta-turno">
        <option value="">Todos</option>
        <option value="manha" ${fTurno==='manha'?'selected':''}>🌅 Manhã (07h–12h)</option>
        <option value="tarde" ${fTurno==='tarde'?'selected':''}>🌤️ Tarde (12h–18h)</option>
        <option value="noite" ${fTurno==='noite'?'selected':''}>🌙 Noite (18h–20h)</option>
      </select>
    </div>
    <div class="fg">
      <label class="fl">🎯 Prioridade</label>
      <select class="fi" id="rel-alta-prio">
        <option value="">Todas</option>
        <option value="antecipado" ${fPrio==='antecipado'?'selected':''}>📅 Antecipado (3+ dias antes)</option>
        <option value="urgente"    ${fPrio==='urgente'?'selected':''}>🔥 Urgente (1–2 dias)</option>
        <option value="ultima"     ${fPrio==='ultima'?'selected':''}>⚡ Última hora (mesmo dia)</option>
      </select>
    </div>
    <div class="fg">
      <label class="fl">📊 Status</label>
      <select class="fi" id="rel-alta-status">
        <option value="">Todos</option>
        ${['Aguardando','Em preparo','Pronto','Saiu p/ entrega','Entregue','Cancelado'].map(s=>`<option value="${s}" ${fStatus===s?'selected':''}>${s}</option>`).join('')}
      </select>
    </div>
  </div>

  <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;flex-wrap:wrap;">
    <div style="font-size:12px;color:var(--muted);">
      ${targetDate ? `📌 Janela: <strong>${formatDia(startD?.toISOString().slice(0,10))}</strong> até <strong>${formatDia(targetDate)}</strong>` : 'Escolha uma data'}
    </div>
    <div style="display:flex;gap:6px;">
      <button class="btn btn-ghost btn-sm" id="btn-rel-alta-clear">✕ Limpar filtros</button>
      <button class="btn btn-green btn-sm" id="btn-rel-alta-export">📤 Exportar CSV</button>
      <button class="btn btn-ghost btn-sm" onclick="window.print()">🖨️ Imprimir</button>
    </div>
  </div>
</div>

${!targetDate ? `
<div class="empty card"><div class="empty-icon">💐</div><p>Selecione uma data especial ou escolha uma data custom.</p></div>
` : `

<!-- Stash para export -->
${(()=>{ S._lastAltaDemandaOrders = altos; return ''; })()}

<!-- KPIs -->
<div class="g4" style="margin-bottom:14px;">
  <div class="mc rose"><div class="mc-label">Pedidos no período</div><div class="mc-val">${totalPedidos}</div></div>
  <div class="mc leaf"><div class="mc-label">Faturamento</div><div class="mc-val">${$c(totalFat)}</div></div>
  <div class="mc gold"><div class="mc-label">Ticket Médio</div><div class="mc-val">${$c(ticket)}</div></div>
  <div class="mc purple"><div class="mc-label">Entregues</div><div class="mc-val">${entregues}</div><div class="mc-sub">${pendentes} pendentes · ${cancelados} cancelados</div></div>
</div>

<!-- Abas de secao operacional -->
<div class="tabs" style="margin-bottom:14px;">
  ${['resumo','producao','entregas','priorizacao','rota','alertas'].map(k => {
    const labels = {resumo:'📊 Resumo', producao:'🏭 Produção', entregas:'🚚 Entregas', priorizacao:'🎯 Priorização', rota:'🗺️ Roteirização', alertas:'🚨 Alertas'};
    return `<button class="tab ${fSecao===k?'active':''}" data-rel-alta-secao="${k}">${labels[k]}</button>`;
  }).join('')}
</div>

${fSecao==='resumo' ? `
<!-- ── SECAO: RESUMO ── -->
<div class="g4" style="margin-bottom:14px;">
  <div class="mc leaf"><div class="mc-label">🌅 Manhã</div><div class="mc-val">${altos.filter(o=>getTurno(o.scheduledTime)==='manha').length}</div></div>
  <div class="mc gold"><div class="mc-label">🌤️ Tarde</div><div class="mc-val">${altos.filter(o=>getTurno(o.scheduledTime)==='tarde').length}</div></div>
  <div class="mc purple"><div class="mc-label">🌙 Noite</div><div class="mc-val">${altos.filter(o=>getTurno(o.scheduledTime)==='noite').length}</div></div>
  <div class="mc rose"><div class="mc-label">🌹 Itens a produzir</div><div class="mc-val">${(()=>{let t=0;altos.forEach(o=>(o.items||[]).forEach(i=>t+=Number(i.qty)||1));return t;})()}</div></div>
</div>

<div class="g2">
  <!-- Produtos -->
  <div class="card">
    <div class="card-title">🌹 Produtos Mais Vendidos <span class="notif">${prodList.length}</span></div>
    ${prodList.length===0 ? `<div class="empty"><p>Sem produtos no filtro.</p></div>` : `
    <div style="max-height:360px;overflow-y:auto;">
      <table style="width:100%;font-size:12px;">
        <thead><tr style="text-align:left;border-bottom:1px solid var(--border);">
          <th style="padding:6px 4px;">#</th><th>Produto</th><th style="text-align:right;">Qtde</th><th style="text-align:right;">Receita</th>
        </tr></thead>
        <tbody>
        ${prodList.map(([n, {qty, rev}], i) => `
          <tr style="border-bottom:1px solid var(--border);">
            <td style="padding:6px 4px;color:var(--rose);font-weight:700;">#${i+1}</td>
            <td>${n}</td>
            <td style="text-align:right;font-weight:600;">${qty}</td>
            <td style="text-align:right;color:var(--leaf);font-weight:700;">${$c(rev)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`}
  </div>

  <!-- Por horario -->
  <div class="card">
    <div class="card-title">🕐 Distribuição por Horário</div>
    ${horaList.length===0 ? `<div class="empty"><p>Sem horários específicos.</p></div>` : `
    <div style="padding:4px 0;">
      ${(()=>{
        const maxH = Math.max(...horaList.map(([,v])=>v), 1);
        return horaList.map(([h, v]) => `
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:12px;">
            <div style="width:44px;font-weight:700;">${h}</div>
            <div class="pb" style="flex:1;"><div class="pf" style="width:${(v/maxH)*100}%;background:var(--rose);"></div></div>
            <div style="width:38px;text-align:right;font-weight:600;">${v}</div>
          </div>`).join('');
      })()}
    </div>`}
  </div>
</div>

<div class="g2" style="margin-top:14px;">
  <!-- Por bairro -->
  <div class="card">
    <div class="card-title">📍 Pedidos por Bairro <span class="notif">${bairroList.length}</span></div>
    ${bairroList.length===0 ? `<div class="empty"><p>Sem bairros.</p></div>` : `
    <div style="max-height:300px;overflow-y:auto;padding:4px 0;">
      ${(()=>{
        const maxB = bairroList[0]?.[1] || 1;
        return bairroList.slice(0,20).map(([b, v]) => `
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:5px;font-size:12px;">
            <div style="flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${b}</div>
            <div class="pb" style="width:100px;"><div class="pf" style="width:${(v/maxB)*100}%;background:var(--leaf);"></div></div>
            <div style="width:34px;text-align:right;font-weight:700;">${v}</div>
          </div>`).join('');
      })()}
    </div>`}
  </div>

  <!-- Por dia -->
  <div class="card">
    <div class="card-title">📅 Pedidos por Data de Entrega</div>
    ${diaList.length===0 ? `<div class="empty"><p>Sem dados.</p></div>` : `
    <div style="padding:4px 0;">
      ${(()=>{
        const maxD = Math.max(...diaList.map(([,v])=>v), 1);
        return diaList.map(([d, v]) => {
          const isTarget = d === targetDate;
          return `
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:12px;${isTarget?'font-weight:800;color:var(--rose);':''}">
            <div style="width:110px;">${formatDia(d)}${isTarget?' 🎯':''}</div>
            <div class="pb" style="flex:1;"><div class="pf" style="width:${(v/maxD)*100}%;background:${isTarget?'var(--rose)':'var(--gold)'};"></div></div>
            <div style="width:38px;text-align:right;font-weight:700;">${v}</div>
          </div>`;
        }).join('');
      })()}
    </div>`}
  </div>
</div>

<!-- TODOS OS PEDIDOS (lista completa) -->
<div class="card" style="margin-top:14px;">
  <div class="card-title">📋 Pedidos no período <span class="notif">${altos.length}</span></div>
  ${altos.length===0 ? `<div class="empty"><div class="empty-icon">📋</div><p>Nenhum pedido nos filtros aplicados.</p></div>` : `
  <div style="overflow-x:auto;">
    <table>
      <thead><tr>
        <th>#</th><th>Cliente</th><th>Destinatário</th><th>Produto</th>
        <th>Bairro</th><th>Entrega</th><th>Horário</th><th>Total</th>
        <th>Canal</th><th>Status</th>
      </tr></thead>
      <tbody>
        ${altos.sort((a,b)=>(a.scheduledDate||'').localeCompare(b.scheduledDate||'') || (a.scheduledTime||'').localeCompare(b.scheduledTime||'')).map(o => {
          const prod = (o.items||[]).map(i=>i.name).filter(Boolean).slice(0,2).join(', ') || '—';
          const canal = o.source || 'PDV';
          return `<tr>
            <td style="color:var(--rose);font-weight:700;white-space:nowrap;">${fmtOrderNum(o)}</td>
            <td>${o.client?.name || o.clientName || '—'}</td>
            <td style="font-size:11px;">${o.recipient || '—'}</td>
            <td style="font-size:11px;max-width:200px;">${prod}</td>
            <td style="font-size:11px;">${o.deliveryNeighborhood||o.deliveryZone||'—'}</td>
            <td style="font-size:11px;">${formatDia(o.scheduledDate)}</td>
            <td style="font-size:11px;font-weight:700;">${o.scheduledTime||'—'}${o.scheduledTimeEnd?'–'+o.scheduledTimeEnd:''}</td>
            <td style="font-weight:700;color:var(--leaf);">${$c(o.total||0)}</td>
            <td style="font-size:10px;">${canal}</td>
            <td><span class="tag ${sc(o.status)}" style="font-size:10px;">${o.status}</span></td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  </div>`}
</div>
` : ''}

${fSecao==='producao' ? `
<!-- ── SECAO: PRODUCAO ── -->
${(()=>{
  // Agrupa por produto (ordem alfabetica) com qtd total e pedidos vinculados
  const prodMap = {};
  altos.filter(o => !['Cancelado'].includes(o.status)).forEach(o => {
    (o.items||[]).forEach(i => {
      const n = nomeUnico(i.name);
      if(!prodMap[n]) prodMap[n] = { qty:0, pedidos:new Set(), itens:[] };
      prodMap[n].qty += Number(i.qty)||1;
      prodMap[n].pedidos.add(o.orderNumber||o._id);
      prodMap[n].itens.push({ orderNumber:o.orderNumber, qty:Number(i.qty)||1, obs:i.observacao||i.obs||'' });
    });
  });
  const prodEntries = Object.entries(prodMap).sort((a,b) => a[0].localeCompare(b[0],'pt-BR'));
  const totalItens = prodEntries.reduce((s,[,v])=>s+v.qty, 0);
  const repetidos  = prodEntries.filter(([,v]) => v.qty >= 3).length;

  // Lotes sugeridos: agrupar pedidos por data+turno
  const lotes = {};
  altos.filter(o => !['Cancelado','Entregue'].includes(o.status)).forEach(o => {
    const d = (o.scheduledDate||'').slice(0,10);
    const t = getTurno(o.scheduledTime);
    const key = `${d}__${t}`;
    if(!lotes[key]) lotes[key] = { date:d, turno:t, pedidos:[], itens:0 };
    lotes[key].pedidos.push(o);
    lotes[key].itens += (o.items||[]).reduce((s,i)=>s+(Number(i.qty)||1),0);
  });
  const lotesList = Object.values(lotes).sort((a,b)=>
    (a.date||'').localeCompare(b.date||'') ||
    ['manha','tarde','noite','—'].indexOf(a.turno) - ['manha','tarde','noite','—'].indexOf(b.turno)
  );

  return `
  <div class="g4" style="margin-bottom:14px;">
    <div class="mc rose"><div class="mc-label">Produtos distintos</div><div class="mc-val">${prodEntries.length}</div></div>
    <div class="mc leaf"><div class="mc-label">Total de itens</div><div class="mc-val">${totalItens}</div></div>
    <div class="mc gold"><div class="mc-label">Itens repetidos (3+)</div><div class="mc-val">${repetidos}</div></div>
    <div class="mc purple"><div class="mc-label">Lotes sugeridos</div><div class="mc-val">${lotesList.length}</div></div>
  </div>

  <div class="card" style="margin-bottom:14px;">
    <div class="card-title">🌹 Produtos a Produzir <span class="notif">${prodEntries.length}</span>
      <span style="font-size:11px;font-weight:400;color:var(--muted);margin-left:6px;">Ordem alfabética · Destaque para repetidos</span>
    </div>
    ${prodEntries.length===0 ? `<div class="empty"><p>Sem itens para produção.</p></div>` : `
    <table style="width:100%;font-size:12px;">
      <thead><tr style="text-align:left;border-bottom:2px solid var(--border);">
        <th style="padding:8px 6px;">Produto</th>
        <th style="text-align:center;">Qtde total</th>
        <th style="text-align:center;">Pedidos</th>
        <th>Quebra por pedido</th>
      </tr></thead>
      <tbody>
        ${prodEntries.map(([n, v]) => {
          const isRepeat = v.qty >= 3;
          const bg = isRepeat ? 'background:#FFFBEB;' : '';
          return `<tr style="border-bottom:1px solid var(--border);${bg}">
            <td style="padding:8px 6px;font-weight:600;">
              ${isRepeat ? '⚠️ ' : ''}${n}
              ${isRepeat ? '<span style="font-size:9px;font-weight:800;color:#92400E;margin-left:6px;background:#FCD34D;padding:2px 6px;border-radius:999px;">REPETIDO</span>' : ''}
            </td>
            <td style="text-align:center;font-size:16px;font-weight:800;color:var(--rose);">${v.qty}</td>
            <td style="text-align:center;color:var(--muted);">${v.pedidos.size}</td>
            <td style="font-size:11px;color:var(--muted);">
              ${v.itens.slice(0,6).map(it=>`#${it.orderNumber||'—'}×${it.qty}${it.obs?' <em title="'+it.obs.replace(/"/g,'&quot;')+'">📝</em>':''}`).join(' · ')}
              ${v.itens.length>6 ? ` <span>+${v.itens.length-6}</span>` : ''}
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>`}
  </div>

  <div class="card">
    <div class="card-title">📦 Lotes Sugeridos de Produção <span class="notif">${lotesList.length}</span>
      <span style="font-size:11px;font-weight:400;color:var(--muted);margin-left:6px;">Pedidos agrupados por data + turno · Sugestão de ordem de execução</span>
    </div>
    ${lotesList.length===0 ? `<div class="empty"><p>Sem lotes.</p></div>` : `
    <div style="display:flex;flex-direction:column;gap:10px;">
      ${lotesList.map((l, idx) => {
        const tColor = l.turno==='manha' ? 'var(--gold)' : l.turno==='tarde' ? 'var(--rose)' : l.turno==='noite' ? 'var(--purple,#7C3AED)' : 'var(--muted)';
        return `
        <div style="border:1px solid var(--border);border-left:4px solid ${tColor};border-radius:10px;padding:12px 14px;background:var(--cream);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <div>
              <span style="font-size:13px;font-weight:800;">LOTE ${idx+1}</span>
              <span style="font-size:12px;margin-left:8px;">${formatDia(l.date)} · ${turnoLabel[l.turno]||'—'}</span>
            </div>
            <div style="font-size:11px;color:var(--muted);">
              <strong style="color:var(--ink);font-size:13px;">${l.pedidos.length}</strong> pedidos ·
              <strong style="color:var(--rose);font-size:13px;">${l.itens}</strong> itens
            </div>
          </div>
          <div style="font-size:11px;color:var(--muted);">
            ${l.pedidos.slice(0,12).map(o=>`<span style="background:#fff;padding:2px 6px;border-radius:6px;margin-right:3px;display:inline-block;margin-bottom:2px;">${fmtOrderNum(o)} ${o.scheduledTime||''}</span>`).join('')}
            ${l.pedidos.length>12 ? `<span>+${l.pedidos.length-12}</span>` : ''}
          </div>
        </div>`;
      }).join('')}
    </div>`}
  </div>
  `;
})()}
` : ''}

${fSecao==='entregas' ? `
<!-- ── SECAO: ENTREGAS ── -->
${(()=>{
  // Ordena por data → turno → horario
  const entregas = [...altos].filter(o => !['Cancelado'].includes(o.status)).sort((a,b)=>{
    const d = (a.scheduledDate||'').localeCompare(b.scheduledDate||'');
    if(d!==0) return d;
    const tA = ['manha','tarde','noite','—'].indexOf(getTurno(a.scheduledTime));
    const tB = ['manha','tarde','noite','—'].indexOf(getTurno(b.scheduledTime));
    if(tA!==tB) return tA-tB;
    return (a.scheduledTime||'99:99').localeCompare(b.scheduledTime||'99:99');
  });

  // Agrupa por data + turno
  const groups = {};
  entregas.forEach(o => {
    const key = (o.scheduledDate||'—')+'__'+getTurno(o.scheduledTime);
    if(!groups[key]) groups[key] = { date:o.scheduledDate, turno:getTurno(o.scheduledTime), pedidos:[] };
    groups[key].pedidos.push(o);
  });

  return Object.values(groups).map(g => `
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">
        📅 ${formatDia(g.date)} · ${turnoLabel[g.turno]||'—'}
        <span class="notif">${g.pedidos.length}</span>
      </div>
      <div style="overflow-x:auto;">
        <table style="width:100%;font-size:12px;">
          <thead><tr style="text-align:left;border-bottom:2px solid var(--border);">
            <th style="padding:6px;">Horário</th>
            <th>#</th>
            <th>Cliente / Destinatário</th>
            <th>Endereço</th>
            <th>Bairro</th>
            <th>Produto</th>
            <th>Obs</th>
            <th>Status</th>
          </tr></thead>
          <tbody>
            ${g.pedidos.map(o => {
              const prod = (o.items||[]).map(i=>`${i.name} ×${i.qty||1}`).join(' · ') || '—';
              const obs  = o.obsPedido || o.obs || o.observacao || '';
              const endereco = [o.deliveryStreet, o.deliveryNumber].filter(Boolean).join(', ')
                || o.deliveryAddress || o.address || '—';
              return `<tr style="border-bottom:1px solid var(--border);">
                <td style="padding:6px;font-weight:800;color:var(--rose);white-space:nowrap;">${o.scheduledTime||'—'}${o.scheduledTimeEnd?'–'+o.scheduledTimeEnd:''}</td>
                <td style="font-weight:700;">${fmtOrderNum(o)}</td>
                <td>
                  <div style="font-weight:600;">${o.client?.name || o.clientName || '—'}</div>
                  ${o.recipient ? `<div style="font-size:10px;color:var(--muted);">→ ${o.recipient}</div>`:''}
                </td>
                <td style="font-size:11px;max-width:200px;">${endereco}</td>
                <td style="font-size:11px;">${o.deliveryNeighborhood||'—'}</td>
                <td style="font-size:11px;max-width:240px;">${prod}</td>
                <td style="font-size:11px;max-width:180px;color:#92400E;${obs?'background:#FFFBEB;padding:4px 6px;border-radius:6px;':''}">${obs||'—'}</td>
                <td><span class="tag ${sc(o.status)}" style="font-size:9px;">${o.status}</span></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `).join('') || `<div class="empty card"><div class="empty-icon">🚚</div><p>Sem entregas no período.</p></div>`;
})()}
` : ''}

${fSecao==='priorizacao' ? `
<!-- ── SECAO: PRIORIZACAO ── -->
${(()=>{
  // Classifica por prioridade
  const manausNow = new Date(Date.now() - 4*3600000);
  const hojeStr = manausNow.toISOString().slice(0,10);

  const proximoHorario = (o) => {
    if((o.scheduledDate||'').slice(0,10) !== hojeStr) return Infinity;
    if(!o.scheduledTime || o.scheduledTime==='00:00') return Infinity;
    const [h,m]=o.scheduledTime.split(':').map(Number);
    const curMins = manausNow.getUTCHours()*60 + manausNow.getUTCMinutes();
    return (h*60+m) - curMins;
  };

  const classificados = altos.filter(o=>!['Cancelado','Entregue'].includes(o.status)).map(o => ({
    order: o,
    prio:  getPrioLevel(o),
    proxMin: proximoHorario(o),
  }));

  // Ordem sugerida: primeiro os que vao "estourar" (proxMin <= 180), depois por prioridade
  classificados.sort((a,b) => {
    const ca = a.proxMin <= 180 ? 0 : 1;
    const cb = b.proxMin <= 180 ? 0 : 1;
    if(ca !== cb) return ca - cb;
    // Antecipado > Urgente > Ultima > Normal
    const order = { antecipado:0, urgente:1, ultima:2, normal:3 };
    const d = (order[a.prio.key]??99) - (order[b.prio.key]??99);
    if(d!==0) return d;
    return a.proxMin - b.proxMin;
  });

  const antecipados = classificados.filter(c=>c.prio.key==='antecipado');
  const urgentes    = classificados.filter(c=>c.prio.key==='urgente');
  const ultimas     = classificados.filter(c=>c.prio.key==='ultima');
  const risco       = classificados.filter(c=>c.proxMin>=0 && c.proxMin<=180);

  const renderRow = (c) => {
    const o = c.order;
    const prod = (o.items||[]).map(i=>`${i.name} ×${i.qty||1}`).join(' · ') || '—';
    const isRisk = c.proxMin>=0 && c.proxMin<=180;
    const bg = isRisk ? 'background:#FEF2F2;border-left:4px solid #DC2626;' :
               c.prio.key==='antecipado' ? 'background:#FFFBEB;border-left:4px solid #F59E0B;' :
               c.prio.key==='ultima' ? 'background:#FEE2E2;border-left:3px solid #EF4444;' : '';
    return `<tr style="border-bottom:1px solid var(--border);${bg}">
      <td style="padding:8px 6px;font-weight:800;color:var(--rose);">${fmtOrderNum(o)}</td>
      <td>
        <span style="font-weight:700;">${c.prio.label}</span>
        ${c.prio.days ? `<span style="font-size:10px;color:var(--muted);margin-left:4px;">(${c.prio.days}d antes)</span>`:''}
      </td>
      <td style="font-size:11px;">${o.client?.name || o.clientName || '—'}</td>
      <td style="font-size:11px;">${o.deliveryNeighborhood||'—'}</td>
      <td style="font-size:11px;font-weight:700;">${formatDia(o.scheduledDate)} ${o.scheduledTime||''}</td>
      <td style="${isRisk?'color:#DC2626;font-weight:800;':'color:var(--muted);'}font-size:11px;">
        ${isRisk ? (c.proxMin<0 ? '🚨 ATRASADO' : `⚠️ ${c.proxMin}min`) : (c.proxMin===Infinity?'—':`${c.proxMin}min`)}
      </td>
      <td style="font-size:11px;max-width:220px;">${prod}</td>
    </tr>`;
  };

  return `
  <div class="g4" style="margin-bottom:14px;">
    <div class="mc gold"><div class="mc-label">📅 Antecipados</div><div class="mc-val">${antecipados.length}</div></div>
    <div class="mc rose"><div class="mc-label">🔥 Urgentes</div><div class="mc-val">${urgentes.length}</div></div>
    <div class="mc purple"><div class="mc-label">⚡ Última hora</div><div class="mc-val">${ultimas.length}</div></div>
    <div class="mc" style="background:linear-gradient(135deg,#DC2626,#F59E0B);color:#fff;"><div class="mc-label" style="color:rgba(255,255,255,.85);">🚨 Risco de atraso</div><div class="mc-val" style="color:#fff;">${risco.length}</div></div>
  </div>

  <div class="card">
    <div class="card-title">🎯 Ordem Sugerida de Produção/Entrega <span class="notif">${classificados.length}</span>
      <span style="font-size:11px;font-weight:400;color:var(--muted);margin-left:6px;">Pedidos em risco no topo · siga de cima para baixo</span>
    </div>
    ${classificados.length===0 ? `<div class="empty"><p>Sem pedidos pendentes.</p></div>` : `
    <div style="overflow-x:auto;">
      <table style="width:100%;font-size:12px;">
        <thead><tr style="text-align:left;border-bottom:2px solid var(--border);">
          <th style="padding:6px;">#</th><th>Prioridade</th><th>Cliente</th>
          <th>Bairro</th><th>Entrega</th><th>Tempo</th><th>Produto</th>
        </tr></thead>
        <tbody>${classificados.map(renderRow).join('')}</tbody>
      </table>
    </div>`}
  </div>
  `;
})()}
` : ''}

${fSecao==='rota' ? `
<!-- ── SECAO: ROTEIRIZACAO ── -->
${(()=>{
  const emRota = altos.filter(o => !['Cancelado','Entregue'].includes(o.status));
  const porZona = {};
  emRota.forEach(o => {
    const z = getZona(o.deliveryNeighborhood);
    if(!porZona[z]) porZona[z] = {};
    const b = o.deliveryNeighborhood || '—';
    if(!porZona[z][b]) porZona[z][b] = [];
    porZona[z][b].push(o);
  });

  const zonaOrder = ['Centro-Sul','Leste','Norte','Oeste','Outros','Sem bairro'];
  const zonaColors = {'Centro-Sul':'#EC4899','Leste':'#F59E0B','Norte':'#10B981','Oeste':'#3B82F6','Outros':'#8B5CF6','Sem bairro':'#94A3B8'};

  const zonas = zonaOrder.filter(z=>porZona[z]);

  return `
  <div class="card" style="margin-bottom:14px;">
    <div class="card-title">🗺️ Roteirização Sugerida <span class="notif">${emRota.length} entregas</span>
      <span style="font-size:11px;font-weight:400;color:var(--muted);margin-left:6px;">Agrupadas por zona · Sequência sugerida: Centro → Leste → Norte → Oeste</span>
    </div>
    <p style="font-size:11px;color:var(--muted);margin:6px 0 0;">
      💡 <strong>Dica:</strong> Organize um entregador por zona. Dentro de cada zona, ordene por horário mais cedo primeiro.
    </p>
  </div>

  ${zonas.map((z, idx) => {
    const bairrosZona = Object.entries(porZona[z]).sort((a,b)=>b[1].length - a[1].length);
    const totalPedZona = Object.values(porZona[z]).reduce((s,arr)=>s+arr.length,0);
    return `
    <div class="card" style="margin-bottom:14px;border-left:5px solid ${zonaColors[z]};">
      <div class="card-title" style="color:${zonaColors[z]};">
        Zona ${idx+1}: ${z}
        <span class="notif" style="background:${zonaColors[z]};color:#fff;">${totalPedZona} pedidos</span>
      </div>
      ${bairrosZona.map(([bairro, pedidos]) => {
        // Ordena pedidos do bairro por horario
        pedidos.sort((a,b) => (a.scheduledTime||'99').localeCompare(b.scheduledTime||'99'));
        return `
        <div style="margin-bottom:10px;background:var(--cream);padding:10px 12px;border-radius:10px;">
          <div style="font-weight:700;margin-bottom:6px;font-size:12px;">📍 ${bairro} <span style="color:var(--muted);font-weight:400;">(${pedidos.length})</span></div>
          <div style="display:flex;flex-direction:column;gap:4px;font-size:11px;">
            ${pedidos.map((o,i) => `
              <div style="display:flex;gap:8px;align-items:center;padding:4px 8px;background:#fff;border-radius:6px;">
                <span style="background:${zonaColors[z]};color:#fff;width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;font-weight:800;font-size:10px;">${i+1}</span>
                <span style="font-weight:700;">${o.scheduledTime||'—'}</span>
                <span style="color:var(--rose);font-weight:700;">${fmtOrderNum(o)}</span>
                <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  ${o.recipient || o.client?.name || o.clientName || '—'}
                  ${o.deliveryStreet ? `· <span style="color:var(--muted);">${o.deliveryStreet}${o.deliveryNumber?', '+o.deliveryNumber:''}</span>` : ''}
                </span>
              </div>`).join('')}
          </div>
        </div>`;
      }).join('')}
    </div>`;
  }).join('') || `<div class="empty card"><div class="empty-icon">🗺️</div><p>Sem entregas para rotear.</p></div>`}
  `;
})()}
` : ''}

${fSecao==='alertas' ? `
<!-- ── SECAO: ALERTAS ── -->
${(()=>{
  const manausNow = new Date(Date.now() - 4*3600000);
  const hojeStr = manausNow.toISOString().slice(0,10);
  const pendentesList = altos.filter(o=>!['Cancelado','Entregue'].includes(o.status));

  // 1) Pedidos antigos (7+ dias) ainda pendentes
  const antigos = pendentesList.filter(o => {
    const age = (Date.now() - new Date(o.createdAt).getTime()) / 86400000;
    return age >= 7 && (o.scheduledDate||'').slice(0,10) >= hojeStr;
  }).sort((a,b)=>new Date(a.createdAt) - new Date(b.createdAt));

  // 2) Picos de horario (mais de N pedidos no mesmo horario)
  const porHora = {};
  pendentesList.forEach(o => {
    if((o.scheduledDate||'').slice(0,10) !== hojeStr) return;
    const h = (o.scheduledTime||'').slice(0,2);
    if(!h || h==='00') return;
    porHora[h] = (porHora[h]||0) + 1;
  });
  const picos = Object.entries(porHora).filter(([,v]) => v >= 5).sort((a,b)=>b[1]-a[1]);

  // 3) Gargalos: status estagnados
  const emPreparo   = pendentesList.filter(o => o.status === 'Em preparo');
  const muitoPronto = pendentesList.filter(o => {
    if(o.status !== 'Pronto') return false;
    const age = (Date.now() - new Date(o.updatedAt||o.createdAt).getTime()) / 60000;
    return age > 90;
  });
  const semEntregador = pendentesList.filter(o =>
    o.status === 'Pronto' && !o.driverName && !o.driver
  );

  // 4) Pedidos do dia sem horario
  const semHora = pendentesList.filter(o =>
    (o.scheduledDate||'').slice(0,10) === hojeStr && (!o.scheduledTime || o.scheduledTime === '00:00')
  );

  // 5) Gargalos de bairro: bairro com muitos pedidos pro mesmo turno
  const porBairroTurno = {};
  pendentesList.forEach(o => {
    if((o.scheduledDate||'').slice(0,10) !== hojeStr) return;
    const k = (o.deliveryNeighborhood||'—')+'/'+getTurno(o.scheduledTime);
    porBairroTurno[k] = (porBairroTurno[k]||0) + 1;
  });
  const gargalosBairro = Object.entries(porBairroTurno).filter(([,v])=>v>=4).sort((a,b)=>b[1]-a[1]);

  return `
  <div class="g3" style="margin-bottom:14px;">
    <div class="mc" style="background:#FEF2F2;border-left:5px solid #DC2626;">
      <div class="mc-label" style="color:#7F1D1D;">📅 Pedidos antigos</div>
      <div class="mc-val" style="color:#7F1D1D;">${antigos.length}</div>
      <div class="mc-sub" style="color:#991B1B;">Feitos há 7+ dias</div>
    </div>
    <div class="mc" style="background:#FFFBEB;border-left:5px solid #F59E0B;">
      <div class="mc-label" style="color:#78350F;">⚡ Picos de horário</div>
      <div class="mc-val" style="color:#78350F;">${picos.length}</div>
      <div class="mc-sub" style="color:#92400E;">5+ pedidos na mesma hora</div>
    </div>
    <div class="mc" style="background:#FDF2F8;border-left:5px solid #EC4899;">
      <div class="mc-label" style="color:#831843;">🧱 Gargalos</div>
      <div class="mc-val" style="color:#831843;">${muitoPronto.length + semEntregador.length + gargalosBairro.length}</div>
      <div class="mc-sub" style="color:#9D174D;">Operacionais identificados</div>
    </div>
  </div>

  <!-- Pedidos antigos -->
  <div class="card" style="margin-bottom:14px;${antigos.length===0?'opacity:.6;':''}">
    <div class="card-title">📅 Pedidos Antigos (risco de esquecer)
      <span class="notif">${antigos.length}</span>
    </div>
    ${antigos.length===0 ? `<div class="empty"><p>✅ Nenhum pedido antigo pendente.</p></div>` : `
    <table style="width:100%;font-size:12px;">
      <thead><tr style="text-align:left;border-bottom:1px solid var(--border);">
        <th style="padding:6px;">#</th><th>Criado há</th><th>Cliente</th>
        <th>Entrega</th><th>Status</th>
      </tr></thead>
      <tbody>
        ${antigos.map(o => {
          const days = Math.floor((Date.now()-new Date(o.createdAt).getTime())/86400000);
          return `<tr style="border-bottom:1px solid var(--border);background:#FEF2F2;">
            <td style="padding:8px 6px;font-weight:800;color:var(--rose);">${fmtOrderNum(o)}</td>
            <td style="font-weight:700;color:#DC2626;">${days} dias</td>
            <td>${o.client?.name||o.clientName||'—'}</td>
            <td>${formatDia(o.scheduledDate)} ${o.scheduledTime||''}</td>
            <td><span class="tag ${sc(o.status)}" style="font-size:10px;">${o.status}</span></td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>`}
  </div>

  <div class="g2">
    <!-- Picos -->
    <div class="card">
      <div class="card-title">⚡ Picos de Horário (hoje)
        <span class="notif">${picos.length}</span>
      </div>
      ${picos.length===0 ? `<div class="empty"><p>Distribuição tranquila.</p></div>` : `
      <div>
        ${picos.map(([h, v]) => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#FFFBEB;border-radius:8px;margin-bottom:6px;border:1px solid #FCD34D;">
            <div style="font-weight:800;font-size:16px;color:#78350F;">${h}:00 – ${h}:59</div>
            <div style="font-size:13px;color:#92400E;"><strong style="font-size:20px;">${v}</strong> pedidos</div>
          </div>`).join('')}
        <div style="margin-top:8px;padding:10px;background:var(--cream);border-radius:8px;font-size:11px;color:var(--muted);">
          💡 <strong>Dica:</strong> Escalone produção iniciando 1h30 antes desses horários. Considere pedir ao cliente para flexibilizar o horário em pedidos ainda não produzidos.
        </div>
      </div>`}
    </div>

    <!-- Gargalos -->
    <div class="card">
      <div class="card-title">🧱 Gargalos Operacionais</div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${muitoPronto.length > 0 ? `
          <div style="background:#FEF2F2;border-left:4px solid #DC2626;padding:10px 12px;border-radius:8px;">
            <div style="font-weight:700;font-size:12px;color:#7F1D1D;">🚨 ${muitoPronto.length} pedidos "Prontos" há mais de 90 min sem sair</div>
            <div style="font-size:11px;color:#991B1B;margin-top:2px;">
              ${muitoPronto.slice(0,6).map(o=>`${fmtOrderNum(o)}`).join(' · ')}${muitoPronto.length>6?` +${muitoPronto.length-6}`:''}
            </div>
          </div>` : ''}
        ${semEntregador.length > 0 ? `
          <div style="background:#FFFBEB;border-left:4px solid #F59E0B;padding:10px 12px;border-radius:8px;">
            <div style="font-weight:700;font-size:12px;color:#78350F;">🚚 ${semEntregador.length} prontos sem entregador atribuído</div>
            <div style="font-size:11px;color:#92400E;margin-top:2px;">
              ${semEntregador.slice(0,6).map(o=>`${fmtOrderNum(o)}`).join(' · ')}${semEntregador.length>6?` +${semEntregador.length-6}`:''}
            </div>
          </div>` : ''}
        ${semHora.length > 0 ? `
          <div style="background:#F3F4F6;border-left:4px solid #6B7280;padding:10px 12px;border-radius:8px;">
            <div style="font-weight:700;font-size:12px;color:#1F2937;">⏱️ ${semHora.length} pedidos de hoje sem horário definido</div>
            <div style="font-size:11px;color:#374151;margin-top:2px;">
              ${semHora.slice(0,6).map(o=>`${fmtOrderNum(o)}`).join(' · ')}${semHora.length>6?` +${semHora.length-6}`:''}
            </div>
          </div>` : ''}
        ${gargalosBairro.length > 0 ? `
          <div style="background:#FDF2F8;border-left:4px solid #EC4899;padding:10px 12px;border-radius:8px;">
            <div style="font-weight:700;font-size:12px;color:#831843;">📍 Concentração de bairro/turno</div>
            <div style="font-size:11px;color:#9D174D;margin-top:4px;">
              ${gargalosBairro.slice(0,5).map(([k,v])=>{
                const [b,t] = k.split('/');
                return `<div>${b} <span style="color:var(--muted);">·</span> ${turnoLabel[t]||'—'} → <strong>${v} pedidos</strong></div>`;
              }).join('')}
            </div>
          </div>` : ''}
        ${muitoPronto.length + semEntregador.length + semHora.length + gargalosBairro.length === 0 ?
          `<div style="background:var(--leaf-l);border:1px solid var(--leaf);padding:14px;border-radius:8px;text-align:center;color:var(--leaf);font-weight:700;">
            ✅ Operação sem gargalos detectados
          </div>` : ''}
      </div>
    </div>
  </div>
  `;
})()}
` : ''}

`}
`;
}

// ── Exporta Alta Demanda para CSV ─────────────────────────────
export function exportAltaDemandaCSV(){
  const targetDate = S._relAltaDate || '';
  const data = S._lastAltaDemandaOrders || S.orders.filter(o => o.scheduledDate === targetDate);
  if (!data.length) { toast('Sem dados para exportar'); return; }
  const header = ['Numero','Cliente','Destinatario','Produto','Qtd','Bairro','Data Entrega','Horario','Total','Pagamento','Canal','Status','Criado em'];
  const rows = data.map(o => {
    const prod = (o.items||[]).map(i=>`${i.name} (${i.qty||1}x)`).join(' | ');
    const qty  = (o.items||[]).reduce((s,i)=>s+(Number(i.qty)||1),0);
    return [
      o.orderNumber||'',
      o.client?.name || o.clientName || '',
      o.recipient || '',
      prod,
      qty,
      o.deliveryNeighborhood || o.deliveryZone || '',
      (o.scheduledDate||'').slice(0,10),
      o.scheduledTime || '',
      Number(o.total||0).toFixed(2),
      o.payment || '',
      o.source || 'PDV',
      o.status || '',
      (o.createdAt||'').slice(0,19).replace('T',' '),
    ];
  });
  const csv = [header, ...rows].map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `alta-demanda-${targetDate||'custom'}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  toast('📤 CSV exportado');
}

// ── TAB OPERAÇÃO: Análise de Ponto/Horas/Pontualidade ─────────
// ── 📈 PICOS DE HORÁRIO (Marcia 28/out) ──────────────────────────────────
// QUANTIDADE por hora (não faturamento): vendas lançadas, vendas aprovadas e
// expedições — e o mapa dia da semana × hora. Calculado no servidor
// (GET /relatorios/picos) pela hora real de cada evento, em Manaus.
function _relRange(period) {
  const h = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
  const menos = (n) => new Date(new Date(h + 'T12:00:00Z').getTime() - n * 864e5).toISOString().slice(0, 10);
  if (period === 'hoje') return [h, h];
  if (period === 'ontem') return [menos(1), menos(1)];
  if (period === 'semana') return [menos(7), h];
  if (period === 'mes') return [h.slice(0, 8) + '01', h];
  if (period === 'mes_ant') { const [y, m] = h.split('-').map(Number); const ini = new Date(Date.UTC(y, m - 2, 1)); const fim = new Date(Date.UTC(y, m - 1, 0)); return [ini.toISOString().slice(0, 10), fim.toISOString().slice(0, 10)]; }
  if (period === 'custom') { const a = (S._relDate1 || '').slice(0, 10), b = (S._relDate2 || '').slice(0, 10); return [a || b || h, b || a || h]; }
  return [menos(29), h]; // "todos": últimos 30 dias (pico não precisa da história inteira)
}
const _PICOS_MET = {
  lancadas: { t: '🧾 Vendas lançadas', cor: '#9F1239', sub: 'pedidos criados (fora cancelados), pela hora do lançamento' },
  aprovadas: { t: '✅ Vendas aprovadas', cor: '#15803D', sub: 'pagamento válido, pela hora da aprovação' },
  expedicoes: { t: '📤 Expedições', cor: '#1D4ED8', sub: 'pedidos que saíram, pela hora real da saída' },
};
function renderTabPicos(period, periodLabel, unit) {
  const [de, ate] = _relRange(period);
  const chave = de + '|' + ate + '|' + (unit || '');
  if (S._picosChave !== chave && S._picosCarregando !== chave) {
    S._picosCarregando = chave; S._picosErro = '';
    GET('/relatorios/picos?' + new URLSearchParams({ de, ate, ...(unit ? { unidade: unit } : {}) }).toString())
      .then(r => { S._picos = r; S._picosChave = chave; })
      .catch(e => { S._picosErro = e.message || 'Erro ao calcular'; S._picosChave = chave; })
      .finally(() => { S._picosCarregando = ''; import('../main.js').then(m => m.render()).catch(() => {}); });
  }
  if (S._picosChave !== chave) return '<div class="card" style="text-align:center;padding:30px;color:var(--muted);">⏳ Calculando os picos de horário…</div>';
  if (S._picosErro) return `<div class="card" style="color:var(--red);">⚠️ ${esc(S._picosErro)}</div>`;
  const P = S._picos || {};
  const met = S._picosMet || 'todas';
  const chaves = met === 'todas' ? ['lancadas', 'aprovadas', 'expedicoes'] : [met];
  const H0 = 6, H1 = 22; // faixa exibida (fora dela entra no total)
  const horas = Array.from({ length: H1 - H0 + 1 }, (_, i) => H0 + i);
  const dias = Math.max(1, P.dias || 1);
  const fmtMed = (n) => (n / dias >= 10 ? Math.round(n / dias) : (Math.round(n / dias * 10) / 10)).toString().replace('.', ',');
  const top = (s) => s.porHora.map((n, h) => [h, n]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);

  const resumo = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;margin-bottom:12px;">${Object.entries(_PICOS_MET).map(([k, m]) => {
    const s = P.series?.[k] || { total: 0, porHora: Array(24).fill(0) };
    const t3 = top(s);
    return `<div class="card" style="margin:0;border-top:4px solid ${m.cor};">
      <div style="font-weight:800;font-size:13px;">${m.t}</div>
      <div style="font-size:22px;font-weight:900;color:${m.cor};">${s.total}</div>
      <div style="font-size:11px;color:var(--muted);">${fmtMed(s.total)} por dia · ${m.sub}</div>
      <div style="font-size:12px;margin-top:6px;">🔥 Pico: ${t3.length ? t3.map(([h, n], i) => `<b>${h}h</b> (${n})${i < t3.length - 1 ? ' · ' : ''}`).join('') : '—'}</div>
    </div>`;
  }).join('')}</div>`;

  // Barras por hora (linhas = horas; cabe no celular).
  const maxH = Math.max(1, ...chaves.flatMap(k => horas.map(h => P.series?.[k]?.porHora?.[h] || 0)));
  const barras = `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <div style="font-weight:800;font-size:14px;">⏰ Por hora do dia — ${esc(periodLabel || '')} (${de.split('-').reverse().join('/')} a ${ate.split('-').reverse().join('/')})</div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;">${[['todas', 'Todas'], ...Object.entries(_PICOS_MET).map(([k, m]) => [k, m.t])].map(([k, l]) => `<button class="btn btn-sm ${met === k ? 'btn-primary' : 'btn-ghost'}" onclick="relPicosMet('${k}')">${l}</button>`).join('')}</div></div>
    <div style="font-size:11px;color:var(--muted);margin-bottom:6px;">Quantidade no período (média por dia entre parênteses). Das ${H0}h às ${H1}h.</div>
    ${horas.map(h => `<div style="display:flex;align-items:center;gap:8px;padding:2px 0;">
      <div style="width:34px;font-size:11.5px;font-weight:700;text-align:right;">${h}h</div>
      <div style="flex:1;display:flex;flex-direction:column;gap:2px;">${chaves.map(k => {
        const n = P.series?.[k]?.porHora?.[h] || 0;
        return `<div style="display:flex;align-items:center;gap:6px;"><div style="height:${chaves.length > 1 ? 7 : 14}px;width:${(n / maxH * 100).toFixed(1)}%;min-width:${n ? 2 : 0}px;background:${_PICOS_MET[k].cor};border-radius:3px;"></div>
          <span style="font-size:10.5px;color:#475569;white-space:nowrap;">${n ? n + ' (' + fmtMed(n) + ')' : ''}</span></div>`;
      }).join('')}</div></div>`).join('')}
    ${chaves.length > 1 ? `<div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;font-size:11px;">${chaves.map(k => `<span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${_PICOS_MET[k].cor};"></span> ${_PICOS_MET[k].t}</span>`).join('')}</div>` : ''}
  </div>`;

  // Mapa dia da semana × hora (média por dia daquele dia da semana).
  const mk = met === 'todas' ? (S._picosMapa || 'lancadas') : met;
  const sM = P.series?.[mk];
  const DOWS = [[1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb'], [0, 'Dom']];
  const med = (d, h) => (sM?.porDiaHora?.[d]?.[h] || 0) / Math.max(1, P.diasSemana?.[d] || 1);
  const maxM = Math.max(0.0001, ...DOWS.flatMap(([d]) => horas.map(h => med(d, h))));
  const cor = _PICOS_MET[mk].cor;
  const mapa = sM ? `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
      <div style="font-weight:800;font-size:14px;">🗓️ Dia da semana × hora — ${_PICOS_MET[mk].t}</div>
      ${met === 'todas' ? `<div style="display:flex;gap:4px;flex-wrap:wrap;">${Object.entries(_PICOS_MET).map(([k, m]) => `<button class="btn btn-sm ${mk === k ? 'btn-primary' : 'btn-ghost'}" onclick="relPicosMapa('${k}')">${m.t}</button>`).join('')}</div>` : ''}</div>
    <div style="font-size:11px;color:var(--muted);margin-bottom:6px;">Média por dia (ex.: média das segundas do período). Quanto mais escuro, maior o movimento.</div>
    <div style="overflow-x:auto;"><table style="border-collapse:separate;border-spacing:2px;font-size:10.5px;">
      <tr><th></th>${horas.map(h => `<th style="font-weight:700;color:var(--muted);padding:0 2px;">${h}</th>`).join('')}</tr>
      ${DOWS.map(([d, l]) => `<tr><td style="font-weight:800;padding-right:4px;">${l}</td>${horas.map(h => {
        const v = med(d, h); const a = v / maxM;
        return `<td title="${l} ${h}h: ${(Math.round(v * 10) / 10).toString().replace('.', ',')} em média" style="width:26px;height:24px;text-align:center;border-radius:4px;background:${v ? cor : '#F1F5F9'};opacity:${v ? (0.15 + a * 0.85).toFixed(2) : 1};color:${a > 0.55 ? '#fff' : '#1E293B'};font-weight:700;">${v >= 1 ? Math.round(v) : ''}</td>`;
      }).join('')}</tr>`).join('')}
    </table></div>
  </div>` : '';
  return _picosVendasHtml(P) + resumo + barras + mapa;
}
// 💰 Vendas por horário (Marcia 02/dez): quantidade, faturamento e ticket de cada
// hora (pela hora em que a venda foi LANÇADA), média por dia e leitura pronta.
function _picosVendasHtml(P) {
  const V = P.vendas; if (!V || !V.total) return '';
  const dias = Math.max(1, P.dias || 1);
  const hs = V.porHora.map((x, h) => ({ h, n: x.n, v: x.v, t: x.n ? x.v / x.n : 0 })).filter(x => x.n > 0 && x.h >= 6 && x.h <= 22);
  const topN = [...hs].sort((a, b) => b.n - a.n).slice(0, 3).map(x => x.h);
  const topV = [...hs].sort((a, b) => b.v - a.v).slice(0, 3).map(x => x.h);
  const relevantes = hs.filter(x => x.n >= Math.max(5, V.total * 0.02));
  const topT = [...relevantes].sort((a, b) => b.t - a.t).slice(0, 2).map(x => x.h);
  const maxN = Math.max(1, ...hs.map(x => x.n)), maxV = Math.max(1, ...hs.map(x => x.v));
  const pct = (n) => (n * 100).toFixed(1).replace('.', ',') + '%';
  const med = (n) => (Math.round(n / dias * 10) / 10).toString().replace('.', ',');
  const ticketGeral = V.valor / V.total;
  // manhã (até 12h) x tarde (12–18h) x noite
  const faixa = (a, b) => hs.filter(x => x.h >= a && x.h < b).reduce((t, x) => ({ n: t.n + x.n, v: t.v + x.v }), { n: 0, v: 0 });
  const F = [['🌅 Manhã (6h–12h)', faixa(6, 12)], ['☀️ Tarde (12h–18h)', faixa(12, 18)], ['🌙 Noite (18h–23h)', faixa(18, 23)]];
  const fracos = hs.filter(x => x.h >= 8 && x.h <= 18).sort((a, b) => a.n - b.n).slice(0, 2).map(x => x.h);
  const leitura = [
    `🔥 Mais pedidos: <b>${topN.map(h => h + 'h').join(', ')}</b> — é onde a equipe de atendimento precisa estar completa.`,
    `💰 Mais faturamento: <b>${topV.map(h => h + 'h').join(', ')}</b>.`,
    topT.length ? `💎 Ticket mais alto: <b>${topT.map(h => h + 'h (' + $c(hs.find(x => x.h === h).t) + ')').join(', ')}</b> — bom horário pra oferecer produtos premium e adicionais.` : '',
    fracos.length ? `🐢 Horários mais fracos no expediente: <b>${fracos.map(h => h + 'h').join(', ')}</b> — dá pra usar pra montar antecipado, repor estoque ou disparar campanhas/status no WhatsApp.` : '',
  ].filter(Boolean);
  return `<div class="card" style="border-top:4px solid #B45309;">
    <div style="font-weight:900;font-size:15px;margin-bottom:2px;">💰 Vendas por horário — quantidade, faturamento e ticket</div>
    <div style="font-size:11px;color:var(--muted);margin-bottom:10px;">Vendas pagas pela hora em que foram lançadas · ${V.total} vendas · ${$c(V.valor)} · ticket médio ${$c(ticketGeral)} · média por dia = total ÷ ${dias} dia(s).</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-bottom:10px;">${F.map(([l, x]) => `<div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:8px 10px;"><div style="font-size:12px;font-weight:800;">${l}</div><div style="font-size:12px;">${x.n} vendas (${pct(x.n / V.total)}) · ${$c(x.v)}</div><div style="font-size:11px;color:var(--muted);">ticket ${x.n ? $c(x.v / x.n) : '—'}</div></div>`).join('')}</div>
    <div style="overflow-x:auto;"><table style="width:100%;font-size:12px;border-collapse:collapse;min-width:560px;">
      <thead><tr style="background:#FAFAFA;"><th style="padding:6px;text-align:left;">Hora</th><th style="padding:6px;text-align:left;">Vendas</th><th style="padding:6px;text-align:right;">Média/dia</th><th style="padding:6px;text-align:left;">Faturamento</th><th style="padding:6px;text-align:right;">Ticket</th><th style="padding:6px;text-align:right;">% vendas</th></tr></thead>
      <tbody>${hs.map(x => `<tr style="border-top:1px solid #F1F5F9;">
        <td style="padding:5px 6px;font-weight:800;white-space:nowrap;">${x.h}h ${topN.includes(x.h) ? '🔥' : ''}${topV.includes(x.h) ? '💰' : ''}${topT.includes(x.h) ? '💎' : ''}</td>
        <td style="padding:5px 6px;min-width:110px;"><div style="display:flex;align-items:center;gap:6px;"><div style="height:9px;width:${(x.n / maxN * 100).toFixed(1)}%;max-width:90px;min-width:2px;background:#9F1239;border-radius:3px;"></div><b>${x.n}</b></div></td>
        <td style="padding:5px 6px;text-align:right;">${med(x.n)}</td>
        <td style="padding:5px 6px;min-width:140px;"><div style="display:flex;align-items:center;gap:6px;"><div style="height:9px;width:${(x.v / maxV * 100).toFixed(1)}%;max-width:90px;min-width:2px;background:#15803D;border-radius:3px;"></div>${$c(x.v)}</div></td>
        <td style="padding:5px 6px;text-align:right;font-weight:700;color:${x.t >= ticketGeral ? '#15803D' : '#B45309'};">${$c(x.t)}</td>
        <td style="padding:5px 6px;text-align:right;">${pct(x.n / V.total)}</td></tr>`).join('')}</tbody>
    </table></div>
    <div style="font-size:11px;color:var(--muted);margin-top:6px;">🔥 mais vendas · 💰 mais faturamento · 💎 ticket mais alto (horários com volume relevante). Ticket em verde = acima da média do período.</div>
    <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:10px 12px;margin-top:10px;font-size:12.5px;line-height:1.7;"><b>📌 Leitura para a operação</b><br>${leitura.join('<br>')}</div>
  </div>`;
}

// ── 📊 ABA GERAL — resumo visual do período (Marcia 02/dez) ─────────────────
// Tudo calculado a partir das vendas válidas do período (mesma regra dos KPIs)
// e comparado com o PERÍODO ANTERIOR EQUIVALENTE (ex.: Este Mês 1–2/dez vs
// 1–2/nov; Semana vs os 8 dias antes). Data da venda = aprovação do pagamento.
const _G_DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const _G_DIAS_C = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const _G_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const _gAdd = (ymd, n) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const _gDiff = (a, b) => { const p = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((p(b) - p(a)) / 86400000); };
const _gDow = (ymd) => new Date(ymd + 'T12:00:00Z').getUTCDay();
const _gHora = (ts) => { const t = new Date(ts).getTime(); return isNaN(t) ? -1 : new Date(t - 4 * 3600000).getUTCHours(); }; // Manaus UTC-4
const _gBr = (ymd) => ymd.slice(8, 10) + '/' + ymd.slice(5, 7);
const _gPct = (n, casas = 1) => (Number.isFinite(n) ? n : 0).toFixed(casas).replace('.', ',') + '%';
const _gNum = (n, casas = 1) => (Number.isFinite(n) ? n : 0).toFixed(casas).replace('.', ',');
const _gK = (v) => v >= 1000 ? 'R$ ' + (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace('.', ',') + 'k' : 'R$ ' + Math.round(v);
// Item tolerante (backend usa preco/subtotal; admin legado price/totalPrice)
const _gQtd = (i) => Number(i?.qty ?? i?.quantidade ?? i?.quantity) || 1;
const _gLinha = (i) => {
  const tot = Number(i?.totalPrice ?? i?.subtotal ?? i?.total);
  if (tot > 0) return tot;
  const un = Number(i?.unitPrice ?? i?.price ?? i?.preco ?? i?.valor) || 0;
  return un * _gQtd(i);
};
const _gNome = (i) => nomeUnico(i?.name || i?.nome || i?.productName || i?.produto);

// Card "💡 Leitura" das abas (Usuários, Entregadores, Produtos, Unidades,
// Operação) — frases automáticas, só o que os dados sustentam (Marcia 02/dez).
function _leituraCard(titulo, frases, nota) {
  const fs = (frases || []).filter(Boolean).slice(0, 6);
  if (!fs.length) return '';
  return `<div class="card" style="margin-bottom:14px;background:#F8FAFC;border:1.5px solid #CBD5E1;">
    <div style="font-weight:900;font-size:15px;margin-bottom:6px;">${titulo}</div>
    <div style="font-size:12.5px;line-height:1.7;">${fs.map(x => '<div style="margin-bottom:6px;">' + x + '</div>').join('')}</div>
    ${nota ? `<div style="font-size:11px;color:var(--muted);margin-top:4px;">${nota}</div>` : ''}
  </div>`;
}

function _gFaixasPeriodo(period, dt1Str, dt2Str, validos, dataVendaYmd) {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
  if (period === 'todos') {
    let min = hoje;
    for (const o of validos) { const d = dataVendaYmd(o); if (d && d < min) min = d; }
    return { cur: [min, hoje], prev: null, prevLabel: '' };
  }
  let [a, b] = _relRangeYmd(period, dt1Str, dt2Str);
  if (b > hoje) b = hoje;
  if (b < a) b = a;
  let prev, prevLabel;
  if (period === 'hoje' || period === 'ontem') {
    prev = [_gAdd(a, -1), _gAdd(a, -1)];
    prevLabel = period === 'hoje' ? 'ontem' : 'anteontem';
  } else if (period === 'mes') {
    // Mesmos dias do mês anterior (1 até o dia de hoje) — comparação justa com mês em andamento
    const [y, m] = a.split('-').map(Number);
    const ini = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
    const ultimo = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
    const dia = Math.min(Number(b.slice(8, 10)), ultimo);
    const fim = ini.slice(0, 8) + String(dia).padStart(2, '0');
    prev = [ini, fim];
    prevLabel = `${_gBr(ini)}–${_gBr(fim)}`;
  } else if (period === 'mes_ant') {
    const [y, m] = a.split('-').map(Number);
    const ini = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
    const fim = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
    prev = [ini, fim];
    prevLabel = _G_MES[Number(ini.slice(5, 7)) - 1] + '/' + ini.slice(2, 4);
  } else {
    const n = _gDiff(a, b) + 1;
    prev = [_gAdd(a, -n), _gAdd(a, -1)];
    prevLabel = `${_gBr(prev[0])}–${_gBr(prev[1])}`;
  }
  return { cur: [a, b], prev, prevLabel };
}

// Garante que os pedidos do período anterior estejam carregados (o fetch
// principal só traz o período atual). Retorna true enquanto carrega.
function _gGarantePrev(prev, unit) {
  if (!prev) return false;
  const key = `${prev[0]}|${prev[1]}|${unit || 'all'}`;
  if (S._relPrevFetchedKey === key) return false;
  if (S._relPrevFetchingKey === key) return true;
  S._relPrevFetchingKey = key;
  GET(`/orders?from=${prev[0]}&to=${prev[1]}&limit=5000`).then(arr => {
    if (Array.isArray(arr) && arr.length) {
      const byId = new Map();
      for (const o of (S.orders || [])) { if (o && o._id) byId.set(String(o._id), o); }
      for (const o of arr) {
        if (!o || !o._id) continue;
        const id = String(o._id);
        byId.set(id, byId.has(id) ? { ...byId.get(id), ...o } : o);
      }
      S.orders = [...byId.values()];
    }
  }).catch(() => {}).finally(() => {
    S._relPrevFetchedKey = key; S._relPrevFetchingKey = null;
    import('../main.js').then(m => m.render()).catch(() => {});
  });
  return true;
}

// Pedidos com ENTREGA no período (o carregamento principal traz por venda, e
// deixava de fora o que foi comprado antes e entregue agora).
function _garanteEntregas(de, ate) {
  const key = `${de}|${ate}`;
  if (S._relEntKey === key) return false;
  if (S._relEntBuscando === key) return true;
  S._relEntBuscando = key;
  GET(`/orders?scheduledFrom=${de}&scheduledTo=${ate}&limit=5000`).then(arr => {
    const byId = new Map((S.orders || []).filter(o => o?._id).map(o => [String(o._id), o]));
    (Array.isArray(arr) ? arr : []).forEach(o => { if (o?._id) byId.set(String(o._id), { ...(byId.get(String(o._id)) || {}), ...o }); });
    S.orders = [...byId.values()];
  }).catch(() => toast('⚠️ Não consegui carregar todas as entregas do período', true)).finally(() => {
    S._relEntKey = key; S._relEntBuscando = null;
    import('../main.js').then(m => m.render()).catch(() => {});
  });
  return true;
}

// ── PRODUTOS › ITENS E COMBOS (Marcia 29/dez/2026) ──
// "Quantos Ferrero saíram?" = avulsos + dentro dos buquês/kits.
function _renderItensCombo({ base, validos, period, periodLabel, dt1Str, dt2Str, loading }) {
  const vend = S._relItBase === 'vendidos';
  const [de, ate] = _relRangeYmd(period, dt1Str, dt2Str);
  if (!vend && _garanteEntregas(de, ate)) loading = true;
  const pedidos = vend ? validos : base.filter(o => {
    if (o.status !== 'Entregue') return false;
    const d = ymdManaus(dataEntregaRef(o));
    return d >= de && d <= ate;
  });
  const busca = String(S._relProdSearch || '').trim();
  const itens = saidaDeItens(pedidos, S.products, S.stockMoves).filter(x => casaProduto({ name: x.nome }, busca));
  S._relItens = { itens, de, ate, vend };
  const soma = (k) => itens.reduce((s, x) => s + x[k], 0);
  return `<div class="card">
  <div class="card-title">🍫 Itens que saíram, avulsos e em combos — ${periodLabel}</div>
  <div style="font-size:12.5px;color:var(--muted);margin-bottom:10px;">Junta o item vendido sozinho com o que foi dentro de buquês, cestas e kits. A composição usada é a cadastrada hoje em cada combo.</div>
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">
    <input class="fi" id="rel-prod-search" type="search" aria-label="Buscar item" placeholder="🔍 Buscar item: ferrero, balão, bis…" value="${esc(S._relProdSearch || '')}" style="max-width:260px;"/>
    <select class="fi" id="rel-it-base" aria-label="Quais pedidos contar" style="max-width:250px;">
      <option value="entregues" ${vend ? '' : 'selected'}>📦 Entregues no período</option>
      <option value="vendidos" ${vend ? 'selected' : ''}>💰 Vendidos no período</option>
    </select>
    <button type="button" class="btn btn-ghost" id="rel-it-csv" ${itens.length ? '' : 'disabled'}>📤 Baixar planilha</button>
  </div>
  ${loading ? '<div class="empty"><div class="empty-icon">⏳</div><p>Carregando pedidos do período…</p></div>' : !itens.length ? '<div class="empty"><div class="empty-icon">🍫</div><p>Nenhum item encontrado no período</p></div>' : `
  <div style="font-size:12px;color:var(--muted);margin-bottom:6px;"><strong>${pedidos.length}</strong> pedidos · <strong>${itens.length}</strong> itens${busca ? ` · <strong>${soma('total')}</strong> un` : ''}</div>
  <div class="tw"><table>
    <thead><tr><th>Item</th><th>Avulsos</th><th>Em combos</th><th>Total</th><th>Em quais combos</th></tr></thead>
    <tbody>${itens.map(x => `<tr>
      <td style="font-weight:600">${esc(x.nome)}</td>
      <td>${x.avulso}</td><td>${x.combo}</td>
      <td><span class="tag t-blue" style="font-weight:800">${x.total} un</span></td>
      <td style="font-size:12px;color:var(--muted);min-width:220px;white-space:normal;">${x.em.length > 3
        ? `<details><summary style="cursor:pointer;">${esc(x.em.slice(0, 2).map(([n, q]) => `${n} (${q})`).join(', '))} e mais ${x.em.length - 2}</summary>${esc(x.em.slice(2).map(([n, q]) => `${n} (${q})`).join(', '))}</details>`
        : esc(_emTxt(x)) || '—'}</td>
    </tr>`).join('')}</tbody>
  </table></div>`}
</div>`;
}
// Linhas da planilha (botão "Baixar planilha" da tela acima).
export function linhasItensCombo() {
  const r = S._relItens;
  if (!r) return null;
  return { nome: `itens-e-combos-${r.de}-a-${r.ate}.csv`, linhas: [['Item', 'Avulsos', 'Em combos', 'Total', 'Em quais combos'], ...r.itens.map(x => [x.nome, x.avulso, x.combo, x.total, _emTxt(x)])] };
}

function _renderGeralResumo(ctx) {
  const { base, filtered, validos, byPay, period, dt1Str, dt2Str, unit, periodLabel, dataVenda, dManaus, loading } = ctx;
  const ymdVenda = (o) => dManaus(dataVenda(o));
  const F = _gFaixasPeriodo(period, dt1Str, dt2Str, validos, ymdVenda);
  const carregandoPrev = loading ? false : _gGarantePrev(F.prev, unit);
  const prevValidos = F.prev
    ? base.filter(o => { if (!isVendaRealizada(o)) return false; const d = ymdVenda(o); return d && d >= F.prev[0] && d <= F.prev[1]; })
    : [];
  const temPrev = !!F.prev && !carregandoPrev;
  const prevTxt = F.prev ? F.prevLabel : '';

  if (!validos.length) {
    return `<div class="card" style="text-align:center;padding:30px;color:var(--muted);">${loading ? '⏳ Carregando as vendas do período…' : `Nenhuma venda confirmada em <b>${esc(periodLabel)}</b>.`}</div>`;
  }

  // ── Números do período ─────────────────────────────────────
  const resumo = (arr) => {
    const fat = arr.reduce((s, o) => s + (Number(o.total) || 0), 0);
    let itens = 0, comItens = 0;
    for (const o of arr) { const its = Array.isArray(o.items) ? o.items : []; if (its.length) { comItens++; itens += its.reduce((t, i) => t + _gQtd(i), 0); } }
    const entregues = arr.filter(o => o.status === 'Entregue').length;
    return { fat, n: arr.length, ticket: arr.length ? fat / arr.length : 0, ipp: comItens ? itens / comItens : 0, temItens: comItens > 0, pctEnt: arr.length ? entregues / arr.length * 100 : 0, entregues };
  };
  const A = resumo(validos), B = resumo(prevValidos);
  const varP = (a, b) => b > 0 ? (a - b) / b * 100 : null;
  const badge = (delta, { pp = false } = {}) => {
    if (!temPrev) return carregandoPrev ? '<span style="font-size:11px;color:var(--muted);">comparando…</span>' : '';
    if (delta == null) return '<span style="font-size:11px;color:var(--muted);">sem base anterior</span>';
    const up = delta >= 0, cor = Math.abs(delta) < 0.05 ? '#64748B' : up ? '#15803D' : '#B91C1C', bg = Math.abs(delta) < 0.05 ? '#F1F5F9' : up ? '#DCFCE7' : '#FEE2E2';
    return `<span style="display:inline-block;font-size:11.5px;font-weight:800;color:${cor};background:${bg};border-radius:999px;padding:2px 8px;">${up ? '▲' : '▼'} ${pp ? _gNum(Math.abs(delta)) + ' p.p.' : _gPct(Math.abs(delta))}</span>`;
  };
  const kpis = [
    { l: 'Faturamento', v: $c(A.fat), ant: $c(B.fat), d: varP(A.fat, B.fat), cor: '#9F1239' },
    { l: 'Vendas', v: String(A.n), ant: String(B.n), d: varP(A.n, B.n), cor: '#1D4ED8' },
    { l: 'Ticket médio', v: $c(A.ticket), ant: $c(B.ticket), d: varP(A.ticket, B.ticket), cor: '#B45309' },
    A.temItens ? { l: 'Itens por pedido', v: _gNum(A.ipp, 2), ant: B.temItens ? _gNum(B.ipp, 2) : '—', d: B.temItens ? varP(A.ipp, B.ipp) : null, cor: '#7C3AED' } : null,
    { l: 'Vendas entregues', v: _gPct(A.pctEnt, 0), ant: B.n ? _gPct(B.pctEnt, 0) : '—', d: B.n ? A.pctEnt - B.pctEnt : null, pp: true, cor: '#15803D', sub: `${A.entregues} de ${A.n}` },
  ].filter(Boolean);
  const faixaKpis = `<div class="card" style="margin-bottom:14px;border-top:4px solid #9F1239;">
    <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
      <div style="font-weight:900;font-size:15px;">📊 Resumo de ${esc(periodLabel)}</div>
      <div style="font-size:11px;color:var(--muted);">${F.prev ? `Comparado com o período anterior equivalente: <b>${esc(prevTxt)}</b>${carregandoPrev ? ' · carregando…' : ''}` : 'Sem comparativo para “Todos”.'}</div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;">
      ${kpis.map(k => `<div style="background:#FFF;border:1px solid #E2E8F0;border-left:4px solid ${k.cor};border-radius:10px;padding:10px 12px;">
        <div style="font-size:10.5px;color:#475569;text-transform:uppercase;letter-spacing:.4px;font-weight:800;">${k.l}</div>
        <div style="font-size:21px;font-weight:900;color:#0F172A;margin:2px 0 4px;white-space:nowrap;">${k.v}</div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">${badge(k.d, { pp: k.pp })}${temPrev ? `<span style="font-size:10.5px;color:var(--muted);">antes ${k.ant}</span>` : ''}</div>
        ${k.sub ? `<div style="font-size:10.5px;color:var(--muted);margin-top:2px;">${k.sub}</div>` : ''}
      </div>`).join('')}
    </div>
  </div>`;

  // ── Faturamento ao longo do período (barras SVG) ───────────
  const nDias = _gDiff(F.cur[0], F.cur[1]) + 1;
  let pontos = [], modo = 'dia';
  if (nDias === 1) {
    modo = 'hora';
    const hA = new Array(24).fill(0), hB = new Array(24).fill(0);
    validos.forEach(o => { const h = _gHora(o.createdAt); if (h >= 0) hA[h] += Number(o.total) || 0; });
    prevValidos.forEach(o => { const h = _gHora(o.createdAt); if (h >= 0) hB[h] += Number(o.total) || 0; });
    let h0 = 23, h1 = 0;
    for (let h = 0; h < 24; h++) if (hA[h] || hB[h]) { h0 = Math.min(h0, h); h1 = Math.max(h1, h); }
    if (h0 > h1) { h0 = 8; h1 = 20; }
    h0 = Math.min(h0, 8); h1 = Math.max(h1, 18);
    for (let h = h0; h <= h1; h++) pontos.push({ rot: h + 'h', tip: h + 'h', a: hA[h], b: hB[h] });
  } else if (nDias > 62) {
    modo = 'mes';
    const porMes = {};
    validos.forEach(o => { const d = ymdVenda(o); if (d) porMes[d.slice(0, 7)] = (porMes[d.slice(0, 7)] || 0) + (Number(o.total) || 0); });
    const meses = Object.keys(porMes).sort();
    pontos = meses.map(ym => ({ rot: _G_MES[Number(ym.slice(5, 7)) - 1] + '/' + ym.slice(2, 4), tip: ym, a: porMes[ym], b: 0 }));
  } else {
    const dA = {}, dB = {};
    validos.forEach(o => { const d = ymdVenda(o); if (d) dA[d] = (dA[d] || 0) + (Number(o.total) || 0); });
    prevValidos.forEach(o => { const d = ymdVenda(o); if (d) dB[d] = (dB[d] || 0) + (Number(o.total) || 0); });
    for (let i = 0; i < nDias; i++) {
      const d = _gAdd(F.cur[0], i);
      const p = F.prev ? _gAdd(F.prev[0], i) : null;
      pontos.push({ rot: nDias <= 14 ? `${_G_DIAS_C[_gDow(d)]} ${d.slice(8, 10)}` : d.slice(8, 10), tip: `${_G_DIAS_C[_gDow(d)]} ${_gBr(d)}`, tipB: p && p <= F.prev[1] ? _gBr(p) : '', a: dA[d] || 0, b: p && p <= F.prev[1] ? (dB[p] || 0) : 0 });
    }
  }
  const comB = temPrev && modo !== 'mes' && pontos.some(p => p.b > 0);
  const W = 740, H = 230, pL = 52, pR = 10, pT = 18, pB = 34;
  const iW = W - pL - pR, iH = H - pT - pB, n = Math.max(1, pontos.length), gW = iW / n;
  const bW = Math.max(2, Math.min(comB ? gW * 0.38 : gW * 0.62, 26));
  const maxV = Math.max(1, ...pontos.map(p => Math.max(p.a, comB ? p.b : 0)));
  const melhorIdx = pontos.reduce((bi, p, i) => p.a > pontos[bi].a ? i : bi, 0);
  const passo = Math.ceil(n / 16);
  const yv = (v) => pT + iH - (v / maxV) * iH;
  const barras = pontos.map((p, i) => {
    const cx = pL + gW * i + gW / 2;
    const xA = comB ? cx + 1 : cx - bW / 2;
    const corA = i === melhorIdx && p.a > 0 ? '#15803D' : '#9F1239';
    return `${comB ? `<rect x="${(cx - bW - 1).toFixed(1)}" y="${yv(p.b).toFixed(1)}" width="${bW.toFixed(1)}" height="${(pT + iH - yv(p.b)).toFixed(1)}" fill="#CBD5E1" rx="2"><title>${prevTxt}${p.tipB ? ' · ' + p.tipB : ''}: ${$c(p.b)}</title></rect>` : ''}
      <rect x="${xA.toFixed(1)}" y="${yv(p.a).toFixed(1)}" width="${bW.toFixed(1)}" height="${(pT + iH - yv(p.a)).toFixed(1)}" fill="${corA}" rx="2"><title>${p.tip}: ${$c(p.a)}</title></rect>
      ${n <= 12 && p.a > 0 ? `<text x="${(xA + bW / 2).toFixed(1)}" y="${(yv(p.a) - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1E293B">${_gK(p.a)}</text>` : ''}
      ${i % passo === 0 || i === n - 1 ? `<text x="${cx.toFixed(1)}" y="${H - pB + 14}" text-anchor="middle" font-size="10" fill="#475569">${p.rot}</text>` : ''}`;
  }).join('');
  const grade = [0, 0.5, 1].map(f => `<line x1="${pL}" y1="${(pT + iH - iH * f).toFixed(1)}" x2="${W - pR}" y2="${(pT + iH - iH * f).toFixed(1)}" stroke="#E2E8F0" stroke-dasharray="2 3"/><text x="${pL - 5}" y="${(pT + iH - iH * f + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#94A3B8">${_gK(maxV * f)}</text>`).join('');
  const diasComVenda = pontos.filter(p => p.a > 0).length;
  const tituloGraf = modo === 'hora' ? '⏱️ Faturamento por hora do dia' : modo === 'mes' ? '📆 Faturamento por mês' : '📆 Faturamento dia a dia';
  const grafico = `<div class="card" style="margin-bottom:14px;">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px;">
      <div style="font-weight:900;font-size:15px;">${tituloGraf}</div>
      <div style="display:flex;gap:12px;font-size:11px;flex-wrap:wrap;">
        <span style="display:flex;align-items:center;gap:4px;"><span style="width:11px;height:11px;background:#9F1239;border-radius:2px;display:inline-block;"></span>${esc(periodLabel)}</span>
        ${comB ? `<span style="display:flex;align-items:center;gap:4px;"><span style="width:11px;height:11px;background:#CBD5E1;border-radius:2px;display:inline-block;"></span>${esc(prevTxt)}</span>` : ''}
        <span style="display:flex;align-items:center;gap:4px;"><span style="width:11px;height:11px;background:#15803D;border-radius:2px;display:inline-block;"></span>melhor ${modo === 'hora' ? 'hora' : modo === 'mes' ? 'mês' : 'dia'}</span>
      </div>
    </div>
    <svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" style="display:block;max-height:300px;">${grade}${barras}</svg>
    <div style="font-size:11px;color:var(--muted);margin-top:4px;">${modo === 'dia' ? `Média por dia com venda: <b>${$c(diasComVenda ? A.fat / diasComVenda : 0)}</b> · melhor dia: <b>${pontos[melhorIdx].tip} (${$c(pontos[melhorIdx].a)})</b>` : modo === 'hora' ? 'Pela hora em que o pedido foi lançado.' : 'Período longo: agrupado por mês.'}${comB && modo === 'dia' ? ' · barras cinza = mesmo dia (1º, 2º…) do período anterior' : ''}</div>
  </div>`;

  // ── Barras horizontais reutilizáveis ───────────────────────
  const barrasH = (linhas, cor) => {
    const tot = linhas.reduce((s, x) => s + x.v, 0) || 1;
    const max = Math.max(1, ...linhas.map(x => x.v));
    return linhas.map(x => `<div style="margin-bottom:9px;">
      <div style="display:flex;justify-content:space-between;gap:8px;font-size:12.5px;margin-bottom:3px;flex-wrap:wrap;">
        <span style="font-weight:700;">${x.nome}${x.qtd != null ? ` <span style="font-weight:500;color:var(--muted);">· ${x.qtd}</span>` : ''}</span>
        <span style="white-space:nowrap;"><b>${$c(x.v)}</b> <span style="color:var(--muted);">${_gPct(x.v / tot * 100)}</span>${x.extra || ''}</span>
      </div>
      <div style="height:10px;background:#F1F5F9;border-radius:6px;overflow:hidden;"><div style="height:100%;width:${(x.v / max * 100).toFixed(1)}%;background:${cor};border-radius:6px;"></div></div>
    </div>`).join('');
  };

  // ── Canais ─────────────────────────────────────────────────
  const canA = {}, canB = {};
  validos.forEach(o => { const k = canalDoPedido(o); if (!canA[k]) canA[k] = { qty: 0, total: 0 }; canA[k].qty++; canA[k].total += Number(o.total) || 0; });
  prevValidos.forEach(o => { const k = canalDoPedido(o); canB[k] = (canB[k] || 0) + (Number(o.total) || 0); });
  const canais = CANAIS.filter(k => (canA[k]?.total || 0) > 0 || (temPrev && canB[k] > 0))
    .map(k => ({ k, nome: CANAL_INFO[k].label, v: canA[k]?.total || 0, qtd: (canA[k]?.qty || 0) + ' vendas', ant: canB[k] || 0 }))
    .sort((x, y) => y.v - x.v);
  canais.forEach(c => {
    if (!temPrev) return;
    const d = varP(c.v, c.ant);
    c.extra = ' ' + (d == null ? (c.v > 0 ? '<span style="font-size:10.5px;font-weight:800;color:#1D4ED8;">novo</span>' : '') : `<span style="font-size:10.5px;font-weight:800;color:${d >= 0 ? '#15803D' : '#B91C1C'};">${d >= 0 ? '▲' : '▼'}${_gPct(Math.abs(d), 0)}</span>`);
  });
  const cardCanais = `<div class="card" style="margin-bottom:14px;">
    <div style="font-weight:900;font-size:15px;margin-bottom:8px;">📡 De onde vem o faturamento (canais)</div>
    ${barrasH(canais, '#9F1239')}
    ${temPrev ? `<div style="font-size:10.5px;color:var(--muted);">▲▼ = variação do faturamento do canal vs ${esc(prevTxt)}.</div>` : ''}
  </div>`;

  // ── Formas de pagamento (múltiplo já dividido) ─────────────
  const pags = Object.entries(byPay || {}).map(([f, x]) => ({ nome: esc(f), v: Number(x.total) || 0, qtd: x.qty + 'x' })).filter(x => x.v > 0).sort((x, y) => y.v - x.v);
  const cardPag = `<div class="card" style="margin-bottom:14px;">
    <div style="font-weight:900;font-size:15px;margin-bottom:8px;">💳 Como os clientes pagam</div>
    ${pags.length ? barrasH(pags, '#1D4ED8') : '<div style="color:var(--muted);font-size:12px;">Sem dados.</div>'}
    <div style="font-size:10.5px;color:var(--muted);">Pagamento múltiplo dividido entre as formas usadas.</div>
  </div>`;

  // ── Produtos ───────────────────────────────────────────────
  const prod = {};
  validos.forEach(o => (Array.isArray(o.items) ? o.items : []).forEach(i => {
    const nm = _gNome(i);
    if (!prod[nm]) prod[nm] = { q: 0, v: 0 };
    prod[nm].q += _gQtd(i); prod[nm].v += _gLinha(i);
  }));
  const prodArr = Object.entries(prod).map(([nome, x]) => ({ nome, ...x }));
  const totProd = prodArr.reduce((s, x) => s + x.v, 0);
  const topV = [...prodArr].sort((a, b) => b.v - a.v).slice(0, 8);
  const topQ = [...prodArr].sort((a, b) => b.q - a.q || b.v - a.v).slice(0, 8);
  const listaProd = (arr, campo, cor) => {
    const max = Math.max(1, ...arr.map(x => x[campo]));
    return arr.map((x, i) => `<div style="margin-bottom:7px;">
      <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;margin-bottom:2px;">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><b style="color:${cor};">${i + 1}.</b> ${esc(x.nome)}</span>
        <span style="white-space:nowrap;">${campo === 'v' ? `<b>${$c(x.v)}</b> <span style="color:var(--muted);">${x.q} un</span>` : `<b>${x.q} un</b> <span style="color:var(--muted);">${$c(x.v)}</span>`}</span>
      </div>
      <div style="height:7px;background:#F1F5F9;border-radius:5px;overflow:hidden;"><div style="height:100%;width:${(x[campo] / max * 100).toFixed(1)}%;background:${cor};"></div></div>
    </div>`).join('');
  };
  const cardProd = prodArr.length ? `<div class="card" style="margin-bottom:14px;">
    <div style="font-weight:900;font-size:15px;margin-bottom:8px;">🌹 Produtos campeões do período</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;">
      <div><div style="font-size:11px;font-weight:800;color:#9F1239;text-transform:uppercase;margin-bottom:6px;">💰 Por faturamento</div>${listaProd(topV, 'v', '#9F1239')}</div>
      <div><div style="font-size:11px;font-weight:800;color:#B45309;text-transform:uppercase;margin-bottom:6px;">📦 Por quantidade</div>${listaProd(topQ, 'q', '#B45309')}</div>
    </div>
    <div style="font-size:10.5px;color:var(--muted);margin-top:4px;">${prodArr.length} produtos diferentes vendidos · os 8 primeiros somam ${_gPct(totProd ? topV.reduce((s, x) => s + x.v, 0) / totProd * 100 : 0, 0)} do valor em produtos.</div>
  </div>` : '';

  // ── Quando vende mais (dia da semana + horário) ────────────
  const dow0 = _gDow(F.cur[0]);
  const ocorr = [0, 1, 2, 3, 4, 5, 6].map(w => Math.floor(nDias / 7) + (((w - dow0 + 7) % 7) < nDias % 7 ? 1 : 0));
  const dowV = [0, 0, 0, 0, 0, 0, 0], dowN = [0, 0, 0, 0, 0, 0, 0];
  validos.forEach(o => { const d = ymdVenda(o); if (!d) return; const w = _gDow(d); dowV[w] += Number(o.total) || 0; dowN[w]++; });
  const dowMed = dowV.map((v, i) => ocorr[i] ? v / ocorr[i] : 0);
  const usaDow = nDias >= 7;
  const ordDow = [0, 1, 2, 3, 4, 5, 6].filter(i => ocorr[i]).sort((a, b) => dowMed[b] - dowMed[a]);
  const melhorDow = ordDow[0], piorDow = ordDow[ordDow.length - 1];
  const mediaDia = nDias ? A.fat / nDias : 0;
  const hN = new Array(24).fill(0), hV = new Array(24).fill(0);
  validos.forEach(o => { const h = _gHora(o.createdAt); if (h >= 0) { hN[h]++; hV[h] += Number(o.total) || 0; } });
  const picoH = hN.indexOf(Math.max(...hN));
  let jan = 0, janV = -1;
  for (let h = 0; h <= 21; h++) { const s = hN[h] + hN[h + 1] + hN[h + 2]; if (s > janV) { janV = s; jan = h; } }
  const maxDow = Math.max(1, ...dowMed);
  const cardQuando = `<div class="card" style="margin-bottom:14px;">
    <div style="font-weight:900;font-size:15px;margin-bottom:8px;">🗓️ Quando a loja vende mais</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-bottom:10px;">
      ${usaDow && melhorDow != null ? `<div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:10px;padding:8px 10px;"><div style="font-size:10.5px;font-weight:800;color:#15803D;text-transform:uppercase;">🏆 Melhor dia</div><div style="font-size:15px;font-weight:900;">${_G_DIAS[melhorDow]}</div><div style="font-size:11px;color:var(--muted);">média ${$c(dowMed[melhorDow])} por ${_G_DIAS[melhorDow]}</div></div>` : ''}
      ${usaDow && piorDow != null && piorDow !== melhorDow ? `<div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:8px 10px;"><div style="font-size:10.5px;font-weight:800;color:#B91C1C;text-transform:uppercase;">🐢 Dia mais fraco</div><div style="font-size:15px;font-weight:900;">${_G_DIAS[piorDow]}</div><div style="font-size:11px;color:var(--muted);">média ${$c(dowMed[piorDow])} por ${_G_DIAS[piorDow]}</div></div>` : ''}
      ${hN[picoH] > 0 ? `<div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:8px 10px;"><div style="font-size:10.5px;font-weight:800;color:#B45309;text-transform:uppercase;">🔥 Horário de pico</div><div style="font-size:15px;font-weight:900;">${picoH}h</div><div style="font-size:11px;color:var(--muted);">${hN[picoH]} vendas (${_gPct(hN[picoH] / A.n * 100, 0)}) · janela forte ${jan}h–${jan + 3}h</div></div>` : ''}
    </div>
    ${usaDow ? `<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;align-items:end;height:90px;">
      ${[1, 2, 3, 4, 5, 6, 0].map(i => `<div style="display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;" title="${_G_DIAS[i]}: ${$c(dowV[i])} em ${ocorr[i]} dia(s) · ${dowN[i]} vendas">
        <div style="font-size:9.5px;font-weight:700;color:#475569;">${ocorr[i] ? _gK(dowMed[i]) : '—'}</div>
        <div style="width:70%;max-width:34px;height:${Math.max(2, dowMed[i] / maxDow * 56).toFixed(0)}px;background:${i === melhorDow ? '#15803D' : i === piorDow ? '#FCA5A5' : '#9F1239'};border-radius:4px 4px 0 0;"></div>
        <div style="font-size:11px;font-weight:800;margin-top:2px;">${_G_DIAS_C[i]}</div>
      </div>`).join('')}
    </div>
    <div style="font-size:10.5px;color:var(--muted);margin-top:4px;">Média de faturamento por dia da semana no período (total do dia ÷ quantas vezes ele apareceu).</div>`
    : '<div style="font-size:11px;color:var(--muted);">Para comparar dias da semana, escolha um período de 7 dias ou mais (Semana, Este Mês…).</div>'}
  </div>`;

  // ── 💡 Leitura do período (frases automáticas) ─────────────
  const frases = [];
  const dFat = varP(A.fat, B.fat), dN = varP(A.n, B.n), dT = varP(A.ticket, B.ticket);
  if (temPrev && dFat != null && Math.abs(dFat) >= 1) {
    const motivo = (dN != null && dT != null)
      ? (Math.abs(dN) >= Math.abs(dT)
        ? `${dN >= 0 ? 'mais' : 'menos'} vendas (${dN >= 0 ? '+' : '−'}${_gPct(Math.abs(dN), 0)})`
        : `ticket ${dT >= 0 ? 'maior' : 'menor'} (${dT >= 0 ? '+' : '−'}${_gPct(Math.abs(dT), 0)})`)
      : '';
    frases.push(`${dFat >= 0 ? '📈' : '📉'} Faturamento <b>${dFat >= 0 ? 'subiu' : 'caiu'} ${_gPct(Math.abs(dFat))}</b> vs ${esc(prevTxt)} (${$c(A.fat)} contra ${$c(B.fat)})${motivo ? `, puxado principalmente por ${motivo}` : ''}.`);
  }
  if (temPrev) {
    const relevante = (c) => Math.max(c.v, c.ant) >= A.fat * 0.03;
    const deltas = canais.filter(relevante).map(c => ({ ...c, dR: c.v - c.ant, dP: varP(c.v, c.ant) }));
    const sobe = deltas.filter(c => c.dR > 0).sort((a, b) => b.dR - a.dR)[0];
    const desce = deltas.filter(c => c.dR < 0).sort((a, b) => a.dR - b.dR)[0];
    if (sobe && (sobe.dP == null || sobe.dP >= 5)) frases.push(`🚀 <b>${sobe.nome}</b> foi o canal que mais cresceu: +${$c(sobe.dR)}${sobe.dP != null ? ` (+${_gPct(sobe.dP, 0)})` : ''}.`);
    if (desce && desce.dP != null && desce.dP <= -5) frases.push(`⚠️ <b>${desce.nome}</b> foi o canal que mais caiu: −${$c(-desce.dR)} (−${_gPct(Math.abs(desce.dP), 0)}). Vale olhar anúncios, atendimento e vitrine desse canal.`);
  }
  if (canais[0] && A.fat > 0) {
    const share = canais[0].v / A.fat * 100;
    if (share >= 60) frases.push(`🎯 <b>${canais[0].nome}</b> responde por <b>${_gPct(share, 0)}</b> do faturamento — dependência alta de um canal só${canais[1] ? `; fortalecer <b>${canais[1].nome}</b> reduz o risco` : ''}.`);
  }
  if (temPrev && dT != null && Math.abs(dT) >= 5) {
    frases.push(dT > 0
      ? `🧾 Ticket médio subiu ${_gPct(dT, 0)} (${$c(A.ticket)}) — os clientes estão comprando mais por pedido.`
      : `🧾 Ticket médio caiu ${_gPct(Math.abs(dT), 0)} (${$c(A.ticket)}). Oferecer adicionais (chocolate, balão, cartão) no fechamento ajuda a recuperar.`);
  }
  if (A.temItens && A.ipp > 0 && A.ipp < 1.5 && frases.length < 6) frases.push(`🛍️ Média de <b>${_gNum(A.ipp, 2)} item por pedido</b> — há espaço para vender adicionais em cada atendimento.`);
  if (usaDow && nDias >= 14 && piorDow != null && piorDow !== melhorDow && mediaDia > 0 && dowMed[piorDow] < mediaDia * 0.75) {
    frases.push(`📅 <b>${_G_DIAS[piorDow][0].toUpperCase() + _G_DIAS[piorDow].slice(1)}</b> é o dia mais fraco (média ${$c(dowMed[piorDow])}, ${_gPct((1 - dowMed[piorDow] / mediaDia) * 100, 0)} abaixo da média diária) — bom dia para promoção ou campanha no WhatsApp.`);
  }
  if (pags[0]) {
    const totPag = pags.reduce((s, x) => s + x.v, 0) || 1;
    frases.push(`💳 <b>${pags[0].nome}</b> é a forma de pagamento predominante: ${_gPct(pags[0].v / totPag * 100, 0)} do valor recebido.`);
  }
  if (topV[0] && totProd > 0 && topV[0].v / totProd >= 0.1) frases.push(`🌹 <b>${esc(topV[0].nome)}</b> é o produto que mais fatura (${_gPct(topV[0].v / totProd * 100, 0)} do valor em produtos) — mantenha estoque e destaque nos anúncios.`);
  const cancel = filtered.filter(o => o.status === 'Cancelado');
  if (filtered.length >= 10 && cancel.length / filtered.length >= 0.05) frases.push(`🚫 ${cancel.length} pedidos cancelados no período (${_gPct(cancel.length / filtered.length * 100, 0)} dos lançados) — vale entender os motivos.`);
  if (period === 'mes' && nDias >= 3) {
    const [y, m] = F.cur[0].split('-').map(Number);
    const diasMes = new Date(Date.UTC(y, m, 0)).getUTCDate();
    // usa só dias fechados (até ontem) pra não puxar a média pra baixo com o dia em andamento
    const fechados = nDias - 1;
    const fatFech = validos.filter(o => ymdVenda(o) < F.cur[1]).reduce((s, o) => s + (Number(o.total) || 0), 0);
    if (fechados >= 3 && fatFech > 0) frases.push(`🔮 No ritmo dos dias já fechados (${$c(fatFech / fechados)}/dia), o mês fecharia perto de <b>${$c(fatFech / fechados * diasMes)}</b> (projeção simples, sem considerar datas especiais).`);
  }
  const cardLeitura = frases.length ? `<div class="card" style="margin-bottom:14px;border-left:4px solid #B45309;background:linear-gradient(135deg,#FFFBEB,#FFF);">
    <div style="font-weight:900;font-size:15px;margin-bottom:6px;">💡 Leitura do período</div>
    <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.75;">${frases.slice(0, 6).map(f => `<li>${f}</li>`).join('')}</ul>
  </div>` : '';

  return `<div style="${loading ? 'opacity:.5;pointer-events:none;' : ''}">
    ${faixaKpis}
    ${cardLeitura}
    ${grafico}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:0 14px;">
      <div>${cardCanais}</div>
      <div>${cardPag}</div>
    </div>
    ${cardProd}
    ${cardQuando}
  </div>`;
}

// ── 📈 EVOLUÇÃO E PROJEÇÃO (Marcia 02/dez) ─────────────────────────────────
const _CANAL_NOME = { cdle: '💬 WhatsApp / CD', site: '🌐 Site', loja2: '🏪 Balcão (Novo Aleixo)', ifood: '🛵 iFood', giuliana: '💼 Giuliana', outros: 'Outros' };
const _MES_NOME = (ym) => { const [y, m] = ym.split('-').map(Number); return ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'][m - 1] + '/' + String(y).slice(2); };
function renderTabEvolucao() {
  if (!S._evo && !S._evoCarregando) {
    S._evoCarregando = true; S._evoErro = '';
    GET('/relatorios/evolucao?meses=12').then(r => { S._evo = r; }).catch(e => { S._evoErro = e.message || 'Erro ao carregar'; })
      .finally(() => { S._evoCarregando = false; import('../main.js').then(m => m.render()).catch(() => {}); });
  }
  if (S._evoErro) return `<div class="card" style="color:var(--red);">⚠️ ${esc(S._evoErro)}</div>`;
  if (!S._evo) return '<div class="card" style="text-align:center;padding:30px;color:var(--muted);">⏳ Calculando a evolução dos últimos meses…</div>';
  const E = S._evo, L = E.meses.filter(m => m.pedidos > 0), P = E.projecao;
  if (!L.length) return '<div class="card">Sem vendas no período.</div>';
  const atual = L[L.length - 1], completos = L.filter(m => m.mes !== P.mes);
  const ult = completos[completos.length - 1], ant = completos[completos.length - 2];
  const media3 = (fn, ate = completos.length - 1) => { const a = completos.slice(Math.max(0, ate - 3), ate); return a.length ? a.reduce((t, m) => t + fn(m), 0) / a.length : 0; };
  const varPct = (a, b) => b ? ((a - b) / b * 100) : 0;
  const seta = (v) => `<span style="font-weight:800;color:${v >= 0 ? '#15803D' : '#B91C1C'};">${v >= 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1).replace('.', ',')}%</span>`;

  // Projeção
  const pctMeta = P.metaRealista ? P.projetado / P.metaRealista * 100 : 0;
  const faltaR = Math.max(0, P.metaRealista - P.realizado), faltaA = Math.max(0, P.metaAgressiva - P.realizado);
  const porDiaR = P.diasAbertosRestantes ? faltaR / P.diasAbertosRestantes : 0, porDiaA = P.diasAbertosRestantes ? faltaA / P.diasAbertosRestantes : 0;
  const ritmoAtualDia = P.diasAbertosRestantes ? Math.max(0, P.projetado - P.realizado) / P.diasAbertosRestantes : 0;
  const corP = pctMeta >= 100 ? '#15803D' : pctMeta >= 90 ? '#B45309' : '#B91C1C';
  const proj = `<div class="card" style="border-top:4px solid ${corP};">
    <div style="font-weight:900;font-size:15px;">🔮 Projeção de ${_MES_NOME(P.mes)}</div>
    <div style="font-size:11px;color:var(--muted);margin-bottom:10px;">Pelo ritmo das últimas 8 semanas de cada canal em cada dia da semana; dia ou canal fechado na meta não soma.</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;">
      <div><div style="font-size:11px;color:var(--muted);">Vendido até agora</div><div style="font-size:20px;font-weight:900;">${$c(P.realizado)}</div><div style="font-size:11px;color:var(--muted);">meta até hoje ${$c(P.metaAteHoje)}</div></div>
      <div><div style="font-size:11px;color:var(--muted);">Projeção do mês</div><div style="font-size:20px;font-weight:900;color:${corP};">${$c(P.projetado)}</div><div style="font-size:11px;color:var(--muted);">${pctMeta.toFixed(0)}% da meta realista</div></div>
      <div><div style="font-size:11px;color:var(--muted);">Meta realista / agressiva</div><div style="font-size:16px;font-weight:800;">${$c(P.metaRealista)} · ${$c(P.metaAgressiva)}</div></div>
      <div><div style="font-size:11px;color:var(--muted);">Precisa por dia aberto (${P.diasAbertosRestantes})</div><div style="font-size:16px;font-weight:800;">${$c(porDiaR)} <span style="font-size:11px;color:var(--muted);">realista</span></div><div style="font-size:12px;">${$c(porDiaA)} agressiva · ritmo atual ${$c(ritmoAtualDia)}</div></div>
    </div></div>`;

  // Gráfico mensal (barras = faturamento; número em cima; ticket embaixo)
  const W = 640, H = 210, pad = 30, n = L.length, bw = (W - pad * 2) / n * 0.62, maxF = Math.max(...L.map(m => m.faturamento), P.projetado || 0);
  const x = (i) => pad + (W - pad * 2) / n * (i + 0.5);
  const yv = (v) => H - 40 - (v / maxF) * (H - 70);
  const graf = `<div class="card"><div style="font-weight:900;font-size:15px;margin-bottom:6px;">📊 Faturamento mês a mês</div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;max-height:280px;">
      ${L.map((m, i) => { const proj = m.mes === P.mes; return `
        ${proj && P.projetado > m.faturamento ? `<rect x="${x(i) - bw / 2}" y="${yv(P.projetado)}" width="${bw}" height="${yv(m.faturamento) - yv(P.projetado)}" fill="none" stroke="#9F1239" stroke-dasharray="4 3" rx="3"/>` : ''}
        <rect x="${x(i) - bw / 2}" y="${yv(m.faturamento)}" width="${bw}" height="${H - 40 - yv(m.faturamento)}" fill="${proj ? '#F9A8C9' : '#9F1239'}" rx="3"/>
        <text x="${x(i)}" y="${yv(Math.max(m.faturamento, proj ? P.projetado : 0)) - 5}" text-anchor="middle" font-size="10" font-weight="700" fill="#1E293B">${Math.round((proj ? P.projetado : m.faturamento) / 1000)}k${proj ? '*' : ''}</text>
        <text x="${x(i)}" y="${H - 24}" text-anchor="middle" font-size="10.5" fill="#475569">${_MES_NOME(m.mes)}</text>
        <text x="${x(i)}" y="${H - 10}" text-anchor="middle" font-size="9.5" fill="#B45309">${Math.round(m.ticket)}</text>`; }).join('')}
    </svg>
    <div style="font-size:11px;color:var(--muted);">Número em cima = faturamento (mil R$). Em laranja embaixo = ticket médio. * mês atual: barra clara = vendido até agora; contorno tracejado = projeção.</div></div>`;

  // Tabela mês a mês
  const tab = `<div class="card"><div style="font-weight:900;font-size:15px;margin-bottom:6px;">🗓️ Comparativo mês a mês</div>
    <div style="overflow-x:auto;"><table style="width:100%;font-size:12px;border-collapse:collapse;min-width:560px;">
      <thead><tr style="background:#FAFAFA;"><th style="padding:6px;text-align:left;">Mês</th><th style="padding:6px;text-align:right;">Pedidos</th><th style="padding:6px;text-align:right;">Faturamento</th><th style="padding:6px;text-align:right;">vs mês anterior</th><th style="padding:6px;text-align:right;">Ticket</th><th style="padding:6px;text-align:right;">Itens/pedido</th><th style="padding:6px;text-align:right;">Média/dia</th></tr></thead>
      <tbody>${L.map((m, i) => { const p = L[i - 1]; return `<tr style="border-top:1px solid #F1F5F9;${m.mes === P.mes ? 'background:#FDF2F8;' : ''}">
        <td style="padding:5px 6px;font-weight:800;">${_MES_NOME(m.mes)}${m.mes === P.mes ? ' (parcial)' : ''}</td>
        <td style="padding:5px 6px;text-align:right;">${m.pedidos}</td>
        <td style="padding:5px 6px;text-align:right;font-weight:700;">${$c(m.faturamento)}</td>
        <td style="padding:5px 6px;text-align:right;">${p && m.mes !== P.mes ? seta(varPct(m.faturamento, p.faturamento)) : '—'}</td>
        <td style="padding:5px 6px;text-align:right;">${$c(m.ticket)}</td>
        <td style="padding:5px 6px;text-align:right;">${String(m.itensPorPedido).replace('.', ',')}</td>
        <td style="padding:5px 6px;text-align:right;">${m.diasComVenda ? $c(m.faturamento / m.diasComVenda) : '—'}</td></tr>`; }).join('')}</tbody></table></div></div>`;

  // Canais: último mês completo vs anterior e vs média de 3 meses
  const canais = Object.keys(_CANAL_NOME).filter(c => completos.some(m => m.canais[c]));
  const fc = (m, c) => m?.canais?.[c]?.faturamento || 0;
  const canaisHtml = ult ? `<div class="card"><div style="font-weight:900;font-size:15px;margin-bottom:6px;">🛍️ Canais — o que subiu e o que caiu</div>
    <div style="overflow-x:auto;"><table style="width:100%;font-size:12px;border-collapse:collapse;min-width:520px;">
      <thead><tr style="background:#FAFAFA;"><th style="padding:6px;text-align:left;">Canal</th>${completos.slice(-4).map(m => `<th style="padding:6px;text-align:right;">${_MES_NOME(m.mes)}</th>`).join('')}<th style="padding:6px;text-align:right;">vs mês ant.</th><th style="padding:6px;text-align:right;">vs média 3m</th><th style="padding:6px;text-align:right;">% do total</th></tr></thead>
      <tbody>${canais.map(c => `<tr style="border-top:1px solid #F1F5F9;"><td style="padding:5px 6px;font-weight:700;">${_CANAL_NOME[c]}</td>${completos.slice(-4).map(m => `<td style="padding:5px 6px;text-align:right;">${$c(fc(m, c))}</td>`).join('')}
        <td style="padding:5px 6px;text-align:right;">${seta(varPct(fc(ult, c), fc(ant, c)))}</td>
        <td style="padding:5px 6px;text-align:right;">${seta(varPct(fc(ult, c), media3(m => fc(m, c), completos.length - 1)))}</td>
        <td style="padding:5px 6px;text-align:right;">${ult.faturamento ? (fc(ult, c) / ult.faturamento * 100).toFixed(1).replace('.', ',') + '%' : '—'}</td></tr>`).join('')}</tbody></table></div></div>` : '';

  // Sugestões automáticas
  const sug = [];
  if (P.metaRealista) {
    if (P.projetado < P.metaRealista) sug.push(`🎯 No ritmo atual o mês fecha em <b>${$c(P.projetado)}</b>, <b>${$c(P.metaRealista - P.projetado)}</b> abaixo da meta realista. Para chegar lá, cada dia aberto precisa render <b>${$c(porDiaR)}</b> (hoje o ritmo é ${$c(ritmoAtualDia)}): reforce campanhas nos canais que mais crescem e o pós-venda de clientes antigos.`);
    else sug.push(`🎯 O ritmo atual leva a <b>${$c(P.projetado)}</b>, acima da meta realista — mantenha o que está funcionando e mire a agressiva (${$c(P.metaAgressiva)}).`);
  }
  if (ult) {
    for (const c of canais) {
      const v = varPct(fc(ult, c), media3(m => fc(m, c), completos.length - 1));
      if (fc(ult, c) < 1000) continue;
      if (v >= 15) sug.push(`📈 <b>${_CANAL_NOME[c]}</b> cresceu ${v.toFixed(0)}% sobre a média dos 3 meses anteriores — está funcionando: vale manter/aumentar o investimento nesse canal.`);
      if (v <= -10) sug.push(`📉 <b>${_CANAL_NOME[c]}</b> caiu ${Math.abs(v).toFixed(0)}% sobre a média dos 3 meses anteriores — revisar anúncios, tempo de resposta e vitrine desse canal.`);
    }
    const tv = varPct(ult.ticket, media3(m => m.ticket, completos.length - 1));
    if (tv <= -5) sug.push(`🧾 O ticket médio caiu ${Math.abs(tv).toFixed(0)}% (${$c(ult.ticket)}). Ofereça adicionais (chocolate, balão, polaroid) no fechamento de toda venda e destaque produtos de maior valor.`);
    else if (tv >= 5) sug.push(`🧾 O ticket médio subiu ${tv.toFixed(0)}% (${$c(ult.ticket)}) — bom sinal de upsell; mantenha as sugestões de adicionais.`);
    if (ult.itensPorPedido && ult.itensPorPedido < 1.6) sug.push(`➕ Em média só <b>${String(ult.itensPorPedido).replace('.', ',')}</b> item por pedido. Subir para 1,6 com um adicional a cada 4 vendas aumentaria o faturamento sem precisar de mais clientes.`);
    // dia da semana mais fraco do último mês completo (média por ocorrência)
    const cont = Array(7).fill(0); const [yy, mm] = ult.mes.split('-').map(Number); const nd = new Date(yy, mm, 0).getDate();
    for (let d = 1; d <= nd; d++) cont[new Date(yy, mm - 1, d).getDay()]++;
    const medDow = ult.porDiaSemana.map((v, w) => ({ w, v: cont[w] ? v / cont[w] : 0 })).filter(x => x.v > 0 && x.w !== 0);
    if (medDow.length > 2) {
      const fraco = medDow.sort((a, b) => a.v - b.v)[0], forte = medDow[medDow.length - 1];
      const nomes = ['domingo','segunda','terça','quarta','quinta','sexta','sábado'];
      sug.push(`📅 Em ${_MES_NOME(ult.mes)}, <b>${nomes[fraco.w]}</b> foi o dia mais fraco (média ${$c(fraco.v)}) e <b>${nomes[forte.w]}</b> o mais forte (${$c(forte.v)}). Programe promoções relâmpago e disparos para ${nomes[fraco.w]}; e escala completa em ${nomes[forte.w]}.`);
    }
  }
  const sugHtml = `<div class="card" style="background:#F8FAFC;border:1.5px solid #CBD5E1;"><div style="font-weight:900;font-size:15px;margin-bottom:6px;">💡 Sugestões</div>
    <div style="font-size:12.5px;line-height:1.7;">${sug.length ? sug.map(x => '<div style="margin-bottom:6px;">' + x + '</div>').join('') : 'Sem alertas no momento.'}</div>
    <div style="font-size:11px;color:var(--muted);margin-top:6px;">Faturamento = vendas com pagamento confirmado, no dia da aprovação (mesma regra das metas e comissões). Atualiza a cada 10 min.</div></div>`;

  return proj + sugHtml + graf + tab + canaisHtml;
}

window.relPicosMet = (k) => { S._picosMet = k; import('../main.js').then(m => m.render()); };
window.relPicosMapa = (k) => { S._picosMapa = k; import('../main.js').then(m => m.render()); };

function renderTabOperacao(period, periodLabel){
  // Permissão: só admin ou reportsOperacao
  const canSee = S.user?.cargo==='admin' || S.user?.role==='Administrador' ||
                 (S.user?.modulos && S.user.modulos.reportsOperacao===true);
  if(!canSee) return `<div class="card"><div class="empty">Sem permissão</div></div>`;

  const records = JSON.parse(localStorage.getItem('fv_ponto') || '[]');
  if(!records.length) return `<div class="card"><div class="empty"><p>Nenhum registro de ponto disponível</p></div></div>`;

  // FIX Marcia (30/mai/2026): colaboradoras com 2 perfis (mesmo nome,
  // ids diferentes) apareciam duplicadas no ranking. Mesmo fix do
  // ponto.js — consolida por nome normalizado. _canonForRecord pega
  // qualquer userId/nome e devolve o id canonico.
  const _normNome = s => String(s||'').toLowerCase().normalize('NFD')
    .replace(/[̀-ͯ]/g,'').replace(/\s+/g,' ').trim();
  const _rawColabs = (typeof getColabs === 'function') ? getColabs() : [];
  const _canonByNome = {};
  const _idToCanon = {};
  for (const c of _rawColabs) {
    const nm = _normNome(c.name || c.nome || '');
    if (!nm) continue;
    const cid = String(c._id || c.id || c.backendId || c.email || nm);
    if (!_canonByNome[nm]) _canonByNome[nm] = cid;
    _idToCanon[cid] = _canonByNome[nm];
    if (c._id)       _idToCanon[String(c._id)]       = _canonByNome[nm];
    if (c.id)        _idToCanon[String(c.id)]        = _canonByNome[nm];
    if (c.backendId) _idToCanon[String(c.backendId)] = _canonByNome[nm];
    if (c.email)     _idToCanon[String(c.email)]     = _canonByNome[nm];
  }
  const _canonForRecord = r => {
    const idRaw = String(r.userId || '');
    if (_idToCanon[idRaw]) return _idToCanon[idRaw];
    const nm = _normNome(r.userName);
    return _canonByNome[nm] || idRaw || nm;
  };

  const now = new Date();
  const dt1Str = S._relDate1 || '';
  const dt2Str = S._relDate2 || '';
  const inPeriod = d => {
    if(!d) return false;
    const dt = new Date(d + (d.length===10 ? 'T12:00' : ''));
    if(period==='hoje') return dt.toDateString()===now.toDateString();
    if(period==='semana'){ const w=new Date(now); w.setDate(now.getDate()-7); return dt>=w; }
    if(period==='mes') return dt.getMonth()===now.getMonth() && dt.getFullYear()===now.getFullYear();
    if(period==='mes_ant'){
      const m = now.getMonth()===0?11:now.getMonth()-1;
      const y = now.getMonth()===0?now.getFullYear()-1:now.getFullYear();
      return dt.getMonth()===m && dt.getFullYear()===y;
    }
    if(period==='custom'){
      if (dt1Str && dt < new Date(dt1Str + 'T00:00:00')) return false;
      if (dt2Str && dt > new Date(dt2Str + 'T23:59:59.999')) return false;
      return true;
    }
    return true;
  };

  const filtered = records.filter(r => r.date && inPeriod(r.date));

  // Mescla registros duplicados do mesmo colab no mesmo dia
  // Usa id canonico — junta perfis duplicados (mesma pessoa, ids diferentes).
  const byUserDay = {};
  filtered.forEach(r => {
    const k = _canonForRecord(r) + '|' + r.date;
    if(!byUserDay[k]) byUserDay[k] = [];
    byUserDay[k].push(r);
  });
  const mergedRecords = Object.values(byUserDay).map(group => {
    if(group.length === 1) return group[0];
    const sorted = [...group].sort((a,b) => new Date(a.updatedAt||a.createdAt||0) - new Date(b.updatedAt||b.createdAt||0));
    const merged = { ...sorted[0] };
    for(const r of sorted.slice(1)){
      ['chegada','saidaAlmoco','voltaAlmoco','saidaIntervalo','voltaIntervalo','saida'].forEach(k => { if(r[k]) merged[k] = r[k]; });
    }
    return merged;
  });

  // Importa helpers do ponto (carregado dinâmico via window.FV ou direto)
  const toMin = t => { if(!t) return 0; const [h,m] = t.split(':').map(Number); return h*60+m; };
  const fmtHrs = (mins) => mins<=0 ? '0h00min' : `${Math.floor(mins/60)}h${String(mins%60).padStart(2,'0')}min`;
  const calcMin = r => minutosTrabalhados(r); // fonte única: desconta almoço + intervalo

  const schedules = JSON.parse(localStorage.getItem('fv_ponto_schedules')||'{}');

  // Agrega por colaborador (id canonico — junta duplicados)
  const byUser = {};
  mergedRecords.forEach(r => {
    const k = _canonForRecord(r);
    if(!byUser[k]) byUser[k] = {
      userId: k, name: r.userName||'—', role: r.userRole||'—',
      dias:0, diasCompletos:0, diasIncompletos:0, totalMin:0,
      atrasos:0, minAtrasoTotal:0, horasExtras:0,
      sched: schedules[r.userId] || schedules[k] || null,
      registros: []
    };
    byUser[k].registros.push(r);
  });

  Object.values(byUser).forEach(u => {
    u.registros.forEach(r => {
      const m = calcMin(r);
      if(m>0){ u.totalMin += m; u.diasCompletos++; }
      else if(r.chegada){ u.diasIncompletos++; }
      u.dias++;
      // Atraso
      if(u.sched?.entrada && r.chegada){
        const esp = toMin(u.sched.entrada);
        const real = toMin(r.chegada);
        if(real > esp + 5){ u.atrasos++; u.minAtrasoTotal += (real-esp); }
      }
      // Horas extras (considera jornada de 8h = 480min)
      if(m > 480) u.horasExtras += (m - 480);
    });
  });

  const ranking = Object.values(byUser).sort((a,b) => b.totalMin - a.totalMin);
  const maxMin = ranking.length ? Math.max(...ranking.map(u => u.totalMin)) : 1;

  const totalColabs = ranking.length;
  const totalMinGeral = ranking.reduce((s,u) => s+u.totalMin, 0);
  const totalAtrasos  = ranking.reduce((s,u) => s+u.atrasos, 0);
  const totalDiasComp = ranking.reduce((s,u) => s+u.diasCompletos, 0);
  const totalExtras   = ranking.reduce((s,u) => s+u.horasExtras, 0);

  // Seleção de colab para drill-down
  const selColabId = S._relOpColab || '';
  const selColab = ranking.find(u => u.userId === selColabId);

  // ── 💡 Leitura da operação (Marcia 02/dez) — só dados de ponto ──
  const _leituraOp = (() => {
    if (!ranking.length) return '';
    const fr = [];
    if (totalDiasComp > 0) fr.push(`⏱️ A equipe registrou <b>${fmtHrs(totalMinGeral)}</b> em ${totalDiasComp} dia(s) completo(s) de ponto — média de <b>${fmtHrs(Math.round(totalMinGeral / totalDiasComp))}</b> por dia trabalhado.`);
    const top = ranking[0];
    if (top && top.totalMin > 0) fr.push(`🏆 Mais horas no período: <b>${esc(top.name)}</b> com ${fmtHrs(top.totalMin)} em ${top.diasCompletos} dia(s).`);
    const comEscala = ranking.filter(u => u.sched?.entrada);
    if (!comEscala.length) fr.push(`🕘 Ninguém tem horário de entrada cadastrado — por isso a pontualidade (atrasos) não é medida.`);
    else if (totalAtrasos > 0) {
      const at = [...comEscala].sort((a, b) => b.atrasos - a.atrasos || b.minAtrasoTotal - a.minAtrasoTotal)[0];
      const diasEsc = comEscala.reduce((s, u) => s + u.dias, 0);
      fr.push(`⏰ ${totalAtrasos} atraso(s) (mais de 5 min) em ${diasEsc} dia(s) com escala — pontualidade geral de ${_gPct(diasEsc ? (diasEsc - totalAtrasos) / diasEsc * 100 : 100, 0)}. Mais ocorrências: <b>${esc(at.name)}</b> (${at.atrasos}, somando ${fmtHrs(at.minAtrasoTotal)}).`);
    } else fr.push(`✅ Nenhum atraso de mais de 5 min entre quem tem horário de entrada cadastrado (${comEscala.length} pessoa(s)).`);
    const ext = [...ranking].sort((a, b) => b.horasExtras - a.horasExtras)[0];
    if (ext && ext.horasExtras >= 60) fr.push(`⚡ ${fmtHrs(totalExtras)} acima de 8h/dia no período; quem mais fez: <b>${esc(ext.name)}</b> (${fmtHrs(ext.horasExtras)}).`);
    const totInc = ranking.reduce((s, u) => s + u.diasIncompletos, 0);
    if (totInc > 0) {
      const inc = [...ranking].sort((a, b) => b.diasIncompletos - a.diasIncompletos)[0];
      fr.push(`⚠️ ${totInc} dia(s) com entrada mas sem horas fechadas (ponto incompleto) — esses dias não somam horas. Mais casos: <b>${esc(inc.name)}</b> (${inc.diasIncompletos}).`);
    }
    return _leituraCard('💡 Leitura da operação', fr, 'Baseado nos registros de ponto do período; horas extras = o que passou de 8h no dia.');
  })();

  return `
${_leituraOp}
<div class="g2" style="margin-bottom:14px;">
  <div class="mc rose"><div class="mc-label">Colaboradores</div><div class="mc-val">${totalColabs}</div></div>
  <div class="mc leaf"><div class="mc-label">Horas Totais</div><div class="mc-val">${fmtHrs(totalMinGeral)}</div></div>
  <div class="mc gold"><div class="mc-label">Atrasos</div><div class="mc-val">${totalAtrasos}</div></div>
  <div class="mc purple"><div class="mc-label">Horas Extras</div><div class="mc-val">${fmtHrs(totalExtras)}</div></div>
</div>

<div class="card" style="margin-bottom:14px;">
  <div class="card-title">🏆 Ranking de Horas Trabalhadas — ${periodLabel}</div>
  ${ranking.length===0 ? '<div class="empty"><p>Sem dados no período</p></div>' :
    ranking.map(u => {
      const pct = Math.round((u.totalMin/maxMin)*100);
      const pontualidade = u.dias>0 ? Math.round(((u.dias-u.atrasos)/u.dias)*100) : 100;
      const pontColor = pontualidade>=90 ? 'var(--leaf)' : pontualidade>=75 ? '#D97706' : 'var(--red)';
      return `
      <div style="margin-bottom:12px;padding:10px;background:var(--cream);border-radius:8px;cursor:pointer;border:1.5px solid ${selColabId===u.userId?'var(--rose)':'transparent'};transition:all .15s;"
        onclick="S._relOpColab='${u.userId===selColabId?'':u.userId}';window.render&&window.render();">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;flex-wrap:wrap;gap:8px;">
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="font-weight:700;font-size:13px;">${u.name}</span>
            <span style="font-size:10px;color:var(--muted);">${u.role}</span>
          </div>
          <div style="display:flex;gap:10px;font-size:11px;flex-wrap:wrap;">
            <span style="color:var(--muted)">📅 ${u.diasCompletos}d</span>
            <span style="color:${pontColor};font-weight:700">🎯 ${pontualidade}%</span>
            ${u.atrasos>0?`<span style="color:#D97706">⏰ ${u.atrasos}</span>`:''}
            ${u.horasExtras>0?`<span style="color:var(--leaf)">⚡ +${fmtHrs(u.horasExtras)}</span>`:''}
            <span style="font-weight:800;color:var(--ink)">${fmtHrs(u.totalMin)}</span>
          </div>
        </div>
        <div style="height:6px;background:#fff;border-radius:3px;overflow:hidden;">
          <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--rose),var(--rose-d));"></div>
        </div>
      </div>`;
    }).join('')
  }
  <div style="font-size:11px;color:var(--muted);text-align:center;margin-top:8px;">Clique em um colaborador para ver detalhes</div>
</div>

${selColab ? `
<div class="card" style="margin-bottom:14px;border:2px solid var(--rose);">
  <div class="card-title">👤 Detalhes — ${selColab.name}
    <button style="margin-left:auto;background:transparent;border:1px solid var(--border);padding:4px 10px;border-radius:6px;font-size:11px;cursor:pointer;" onclick="S._relOpColab='';window.render&&window.render();">✕ Fechar</button>
  </div>
  <div class="g2" style="margin-bottom:14px;">
    <div class="mc leaf"><div class="mc-label">Horas Trabalhadas</div><div class="mc-val">${fmtHrs(selColab.totalMin)}</div></div>
    <div class="mc gold"><div class="mc-label">Horas Extras</div><div class="mc-val">${fmtHrs(selColab.horasExtras)}</div></div>
    <div class="mc rose"><div class="mc-label">Dias Completos</div><div class="mc-val">${selColab.diasCompletos}</div></div>
    <div class="mc purple"><div class="mc-label">Atrasos</div><div class="mc-val">${selColab.atrasos}</div></div>
  </div>
  ${selColab.minAtrasoTotal>0?`<div style="background:#FFF8E1;border:1px solid #FCD34D;border-radius:8px;padding:10px 14px;font-size:12px;color:#92400E;margin-bottom:10px;">
    ⏰ Total acumulado de atraso: <strong>${fmtHrs(selColab.minAtrasoTotal)}</strong>
  </div>`:''}
  <div class="tw"><table>
    <thead><tr><th>Data</th><th>Entrada</th><th>S. Almoço</th><th>V. Almoço</th><th>S. Interv.</th><th>V. Interv.</th><th>Saída</th><th>Total</th></tr></thead>
    <tbody>
      ${selColab.registros.sort((a,b)=>b.date.localeCompare(a.date)).map(r => {
        const m = calcMin(r);
        return `<tr>
          <td>${new Date(r.date+'T12:00').toLocaleDateString('pt-BR')}</td>
          <td>${r.chegada||'—'}</td>
          <td>${r.saidaAlmoco||'—'}</td>
          <td>${r.voltaAlmoco||'—'}</td>
          <td>${r.saidaIntervalo||'—'}</td>
          <td>${r.voltaIntervalo||'—'}</td>
          <td>${r.saida||'—'}</td>
          <td style="font-weight:700">${m>0?fmtHrs(m):'—'}</td>
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>
</div>`:''}

${totalAtrasos>0?`
<div style="background:#FFF8E1;border:1px solid #FCD34D;border-radius:10px;padding:12px 16px;font-size:13px;color:#92400E;">
  ⚠️ <strong>Alerta de pontualidade:</strong> ${totalAtrasos} atraso(s) detectado(s) no período. Considere conversar com quem teve mais ocorrências.
</div>`:''}
`;
}
