// ── NOTAS FISCAIS (NFC-e / NF-e) ─────────────────────────────
import { S, soConsulta } from '../state.js';
import { $c, $d, fmtOrderNum, esc } from '../utils/formatters.js';
import { GET, POST, DELETE } from '../services/api.js';
import { toast } from '../utils/helpers.js';
import { can } from '../services/auth.js';
import { canalDoPedido } from '../utils/canalVenda.js';

// Canal da venda, nos nomes que a equipe usa (vem do servidor junto com a nota).
const CANAL_NOTA = { cdle: '📱 WhatsApp', site: '🌐 Site', loja2: '🏪 Balcão', ifood: '🍔 iFood', giuliana: '💜 Giuliana', '-': 'Pedido excluído' };
const _canalDe = (n) => CANAL_NOTA[n?.canal] ? n.canal : '-';
const SITUACAO = {
  autorizadas: { l: 'Autorizadas', st: ['Autorizada'], cor: '#15803D' },
  pendentes:   { l: 'Pendentes', st: ['Processando', 'Pendente'], cor: '#B45309' },
  rejeitadas:  { l: 'Rejeitadas', st: ['Rejeitada', 'Denegada'], cor: '#B91C1C' },
  canceladas:  { l: 'Canceladas', st: ['Cancelada'], cor: '#475569' },
};
const _semAcento = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const _url = (u) => /^https?:\/\//i.test(u || '') ? esc(u) : '';

async function render() { const { render: r } = await import('../main.js'); r(); }

// Carrega notas do backend e cacheia
let _fetchedOnce = false, _carregandoNotas = false, _tentouEm = 0;
export async function loadNotas(opts = {}) {
  if (_carregandoNotas) return;
  _carregandoNotas = true; _tentouEm = Date.now();
  try {
    const list = await GET('/notas-fiscais?limit=200');
    S._notasFiscais = Array.isArray(list) ? list : [];
    _fetchedOnce = true;
    render();
    if (opts.consultarPendentes !== false) {
      autoConsultarPendentes();
    }
  } catch (e) {
    console.warn('[notas] falha ao carregar:', e);
  } finally { _carregandoNotas = false; }
}

// Consulta SEFAZ em sequência para todas as notas Processando/Pendente
// No máximo a cada 2 min: antes, cada desenho da tela consultava e redesenhava,
// e uma nota parada em "Processando" repetia isso sem fim (30/dez/2026).
let _consultandoPendentes = false, _consultouEm = 0;
async function autoConsultarPendentes() {
  if (_consultandoPendentes || soConsulta() || Date.now() - _consultouEm < 120000) return;
  _consultandoPendentes = true; _consultouEm = Date.now();
  try {
    const pendentes = (S._notasFiscais || []).filter(n =>
      ['Processando','Pendente'].includes(n.status)
    );
    if (pendentes.length === 0) return;
    console.log('[notas] auto-consultando', pendentes.length, 'pendentes');
    for (const n of pendentes) {
      try {
        const resp = await POST('/notas-fiscais/' + n._id + '/consultar', {});
        if (Array.isArray(S._notasFiscais) && resp?.nota) {
          const novoSt = resp.nota.status;
          // Avisa apenas se autorizou ou rejeitou (mudou estado final)
          if (n.status !== novoSt && novoSt === 'Autorizada') {
            toast(`✅ Nota ${resp.nota.numero || ''} autorizada!`);
          } else if (n.status !== novoSt && (novoSt === 'Rejeitada' || novoSt === 'Denegada')) {
            toast(`❌ Nota rejeitada: ${resp.nota.statusMensagem || ''}`, true);
          }
          S._notasFiscais = S._notasFiscais.map(x => x._id === n._id ? { ...resp.nota, canal: x.canal } : x);
        }
      } catch (e) { /* silencioso */ }
    }
    render();
  } finally {
    _consultandoPendentes = false;
  }
}

// Polling inteligente pós-emissão: 3s, 7s, 15s (pra capturar autorização rápida)
function dispatchPosEmissaoPolling(notaId) {
  const delays = [3000, 7000, 15000];
  delays.forEach(ms => {
    setTimeout(() => {
      if (S.page !== 'notasFiscais') return;
      const nota = (S._notasFiscais || []).find(n => n._id === notaId);
      if (!nota || !['Processando','Pendente'].includes(nota.status)) return;
      consultarStatusNota(notaId).catch(()=>{});
    }, ms);
  });
}

// ── UTIL: cor/ícone do status ─────────────────────────────────
function statusBadge(status) {
  const map = {
    'Autorizada':  { bg: '#BBF7D0', fg: '#065F46', ic: '✅' },
    'Processando': { bg: '#FEF3C7', fg: '#78350F', ic: '⏳' },
    'Pendente':    { bg: '#FEF3C7', fg: '#78350F', ic: '⏳' },
    'Rejeitada':   { bg: '#FECACA', fg: '#7F1D1D', ic: '❌' },
    'Cancelada':   { bg: '#1F2937', fg: '#F9FAFB', ic: '🚫' },
    'Denegada':    { bg: '#991B1B', fg: '#FEE2E2', ic: '⛔' },
  };
  const s = map[status] || map['Pendente'];
  return `<span style="display:inline-block;background:${s.bg};color:${s.fg};border-radius:20px;padding:2px 10px;font-size:10px;font-weight:700;white-space:nowrap;">${s.ic} ${status}</span>`;
}

// ── EMITIR nota (via modal simples) ───────────────────────────
export async function emitirNotaFiscal(orderId, tipo = 'NFCe') {
  if (!can('reports') && !can('orders') && !can('financial') && !isAdmin()) {
    toast('Sem permissão para emitir notas fiscais', true);
    return;
  }
  const order = S.orders.find(o => o._id === orderId);
  if (!order) { toast('Pedido não encontrado', true); return; }

  // Validacao da config fiscal foi REMOVIDA daqui — antes checava o cache
  // local (fv_config), que pode estar vazio apos 'Limpar cache' mesmo com
  // a config salva no backend. Resultado: usuaria via 'Configure os dados
  // fiscais' mesmo ja tendo configurado. Agora o backend valida ao receber
  // a request e devolve erro claro se faltar algo.
  // Tenta carregar config do backend em background pra cachear localmente
  // (nao bloqueia a emissao — usado so pra preview do destinatario).
  let cfg = {};
  try {
    cfg = JSON.parse(localStorage.getItem('fv_config') || '{}');
  } catch(_){ cfg = {}; }
  if (!cfg.regimeTributario || !cfg.ncmDefault) {
    // Tenta buscar fresca do backend, em paralelo (sem bloquear modal)
    import('./config.js').then(m => m.loadConfig?.()).catch(()=>{});
  }

  // Tenta achar CPF/CNPJ no pedido OU no cadastro do cliente vinculado
  const clientId = order.client?._id || order.client || order.clientId;
  const clientRec = clientId ? S.clients.find(c =>
    c._id === clientId || c.id === clientId
  ) : null;
  // Fallback: match por telefone se não tiver ID
  const cleanPhone = (order.clientPhone || '').replace(/\D/g,'');
  const clientByPhone = !clientRec && cleanPhone
    ? S.clients.find(c => (c.phone||c.telefone||'').replace(/\D/g,'') === cleanPhone)
    : null;
  const client = clientRec || clientByPhone;

  // Tipo vem do cadastro do cliente (ou do pedido, se foi copiado)
  const tipoPessoa = (order.clientTipoPessoa || client?.tipoPessoa || 'PF').toUpperCase();
  const isPJ = tipoPessoa === 'PJ';

  // Documento: se PJ, pega CNPJ; se PF, pega CPF
  const cpfCnpj = (
    order.cpfCnpj ||
    order.clientCpf ||
    order.client?.cpf ||
    (isPJ ? client?.cnpj : client?.cpf) ||
    ''
  ).replace(/\D/g, '');

  // UF do cliente (para detectar interestadual)
  const ufCliente = (client?.address?.state || client?.address?.uf || 'AM').toUpperCase();
  const isInterestadual = ufCliente !== 'AM';

  // NF-e aceita CPF (PF) e CNPJ (PJ). SEFAZ permite ambos.
  // Soh exige que o documento seja valido (11 ou 14 digitos).
  if (tipo === 'NFe' && cpfCnpj.length !== 11 && cpfCnpj.length !== 14) {
    toast('❌ Cliente sem CPF ou CNPJ válido cadastrado. Adicione o documento antes de emitir NF-e.', true);
    return;
  }
  // NFC-e é tradicionalmente para venda presencial no estado.
  // Se cliente for de outro estado, sugere NF-e.
  if (tipo === 'NFCe' && isInterestadual) {
    const prosseguir = confirm(
      `⚠️ Cliente é de ${ufCliente} (fora do AM).\n\n` +
      `NFC-e (cupom fiscal) é para venda presencial DENTRO do estado.\n` +
      `Para venda interestadual o correto é NF-e (DANFE).\n\n` +
      `Deseja continuar emitindo a NFC-e mesmo assim?`
    );
    if (!prosseguir) return;
  }

  // 📍 Endereço da nota: cadastro do cliente OU do pedido (Marcia 29/out/2026).
  // A atendente escolhe; se só um existir, já vem marcado.
  const _ca = { ...(client?.endereco || {}), ...(client?.address || {}) };
  const _junta = (...p) => p.map(x => String(x || '').trim()).filter(Boolean).join(', ');
  const endCliente = (_ca.street || _ca.rua)
    ? _junta(_ca.street || _ca.rua, _ca.number || _ca.numero, _ca.complement || _ca.complemento, _ca.neighborhood || _ca.bairro, _ca.city || _ca.cidade, _ca.state || _ca.uf || _ca.estado)
    : '';
  const _condo = order.isCondominium ? _junta(order.condName, order.block ? 'Bl. ' + order.block : '', order.apt ? 'Ap. ' + order.apt : '') : '';
  const endPedido = order.deliveryStreet
    ? _junta(order.deliveryStreet, order.deliveryNumber, order.deliveryComplement, _condo, order.deliveryNeighborhood, order.deliveryCity || 'Manaus', 'AM')
    : '';
  const endPadrao = endCliente && !endPedido ? 'cliente' : (!endCliente && endPedido ? 'pedido' : '');
  const _opcaoEnd = (v, l, e) => `
          <label style="display:flex;gap:8px;align-items:flex-start;padding:7px 8px;border-radius:8px;cursor:${e ? 'pointer' : 'not-allowed'};opacity:${e ? 1 : .5};">
            <input type="radio" name="nfe-endereco" value="${v}" ${e ? '' : 'disabled'} ${endPadrao === v ? 'checked' : ''} style="margin-top:2px;"/>
            <span><b>${l}</b><br><span style="color:var(--muted);">${e ? esc(e) : 'sem endereço'}</span></span>
          </label>`;
  const blocoEndereco = (endCliente || endPedido) ? `
      <div style="background:#FFF7ED;border:1.5px solid #FDBA74;border-radius:10px;padding:12px 14px;margin-bottom:14px;font-size:12px;">
        <div style="font-size:11px;font-weight:800;color:#9A3412;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">📍 Qual endereço vai na nota?</div>
        ${_opcaoEnd('cliente', '👤 Do cadastro do cliente', endCliente)}
        ${_opcaoEnd('pedido', '🛵 Do pedido (entrega)', endPedido)}
      </div>` : '';

  // Valores iniciais do pedido (editáveis no modal)
  // Retirada/balcão não tem frete — mesma regra do backend, pra o modal
  // não mostrar taxa que a nota não vai cobrar.
  const _tipoPedido = String(order.type || order.tipo || '').toLowerCase();
  const _isRetiradaPedido = _tipoPedido.includes('retir') || _tipoPedido.includes('balc');
  const iniFrete = _isRetiradaPedido ? 0 : Number(order.deliveryFee || 0);
  const iniDesconto = Number(order.discount ?? order.desconto ?? 0) || 0;
  // Acréscimo lançado no pedido — soma no total da nota.
  const iniAcrescimo = Number(order.surcharge ?? order.acrescimo ?? 0) || 0;
  // Total que o cliente realmente pagou — âncora da nota e conferência.
  const totalPedido = Number(order.total || 0) || 0;
  // Valor dos PRODUTOS derivado do total pago, pra a nota SEMPRE fechar com o
  // valor pago já contando desconto e acréscimo:
  //   produtos = total − frete + desconto − acréscimo
  // (antes usava order.subtotal e, quando faltava, caía no order.total —
  //  ignorando/duplicando o desconto e o acréscimo lançados no pedido).
  // Marcia (set/2026).
  const iniProdutos = totalPedido > 0
    ? Math.max(0, Math.round((totalPedido - iniFrete + iniDesconto - iniAcrescimo) * 100) / 100)
    : Number(order.subtotal || 0);

  // ── PREVIEW DE ITENS COMO VAO APARECER NA NF ──
  // Aplica a mesma logica de cascade do backend pra resolver o nome.
  // Permite editar inline antes de emitir.
  const _pegaNomeItem = (it) => {
    const candidatos = [it.name, it.nome, it.productName, it.produto, it.descricao, it.description];
    for (const c of candidatos) {
      const s = String(c || '').trim();
      if (s && s.toLowerCase() !== 'produto' && s !== '—') return s;
    }
    return '';
  };
  const previewItens = (order.items || []).map((it, idx) => {
    let nome = _pegaNomeItem(it);
    if (!nome && it.product) {
      // Tenta achar no cache local de produtos
      const pid = String(it.product).split(':')[0];
      const prod = (S.products || []).find(p => String(p._id) === pid);
      if (prod) nome = prod.name || prod.nome || '';
    }
    if (!nome && (it.code || it.sku)) {
      const codeLow = String(it.code || it.sku).toLowerCase();
      const prod = (S.products || []).find(p =>
        String(p.code||'').toLowerCase() === codeLow ||
        String(p.sku||'').toLowerCase() === codeLow
      );
      if (prod) nome = prod.name || prod.nome || '';
    }
    const semNome = !nome;
    if (!nome) nome = '';  // antes era 'Produto sem nome' — virava texto da nota
    const qty = Number(it.qty || it.quantidade) || 1;
    // Preço tolerante ao campo: backend grava `preco`/`subtotal`; PDV usa
    // price/unitPrice/totalPrice. Sem isso, itens da loja/combos saíam R$0 na nota.
    const price = Number(it.unitPrice || it.price || it.preco || it.salePrice) || 0;
    return {
      idx,
      nomeOriginal: nome,
      semNome, // sinaliza pra UI que precisa digitar nome
      qty,
      price,
      total: Number(it.totalPrice || it.subtotal) || (qty * price),
      colorName: it.colorName || '',
    };
  });

  // Detecta a forma de pagamento inicial a partir do pedido
  const payRaw = (order.payment || '').toLowerCase();
  const iniPagamento =
    payRaw.includes('pix') ? 'pix' :
    payRaw.includes('credito') || payRaw.includes('crédito') ? 'credito' :
    payRaw.includes('debito') || payRaw.includes('débito') ? 'debito' :
    payRaw.includes('dinheiro') ? 'dinheiro' :
    payRaw.includes('link') ? 'credito' :
    'outros';

  // Modal de confirmação com valores editáveis
  S._modal = `<div class="mo" id="mo" onclick="if(event.target===this){S._modal='';window.render&&window.render();}">
    <div class="mo-box" style="max-width:520px;max-height:90vh;overflow-y:auto;" onclick="event.stopPropagation()">
      <div style="font-family:'Playfair Display',serif;font-size:17px;margin-bottom:4px;">📄 Emitir ${tipo === 'NFCe' ? 'NFC-e (Cupom Fiscal)' : 'NF-e (DANFE)'}</div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:14px;">Pedido ${fmtOrderNum(order)}</div>

      <div style="background:var(--cream);border-radius:10px;padding:12px 14px;margin-bottom:14px;font-size:12px;">
        <div style="font-weight:700;margin-bottom:4px;">Destinatário ${isPJ ? '🏢' : '👤'}</div>
        <div>${order.clientName || '—'}</div>
        <div style="color:var(--muted);">${isPJ ? 'CNPJ' : 'CPF'}: ${cpfCnpj || '—'}</div>
        ${client?.address?.city ? `<div style="color:var(--muted);font-size:11px;margin-top:2px;">📍 ${client.address.city}/${ufCliente}${isInterestadual?` <span style="color:#D97706;font-weight:700;">— INTERESTADUAL · CFOP 6102</span>`:''}</div>` : ''}
        ${!cpfCnpj && tipo === 'NFCe' ? '<div style="color:var(--gold);font-size:11px;margin-top:4px;">⚠️ Sem CPF — será emitida como "Consumidor sem identificação"</div>' : ''}
      </div>

      ${blocoEndereco}

      <!-- ITENS — preview de como vao sair na NF + edicao inline -->
      <div style="background:#F0FDF4;border:1.5px solid #86EFAC;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
        <div style="font-size:11px;font-weight:700;color:#166534;text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px;">
          🧾 Itens que vão aparecer na nota
        </div>
        <div style="font-size:10px;color:#166534;opacity:.8;margin-bottom:10px;line-height:1.4;">
          Confira o nome de cada produto antes de emitir. Edite se algum estiver incorreto.
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${previewItens.map(p => `
            <div style="background:#fff;border:1px solid #D1FAE5;border-radius:8px;padding:8px 10px;">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:4px;">
                <div style="flex:1;min-width:0;">
                  <div style="font-size:10px;color:${p.semNome?'#B91C1C':'#6B7280'};font-weight:${p.semNome?'700':'400'};">
                    ${p.semNome ? '⚠️ NOME NAO ENCONTRADO — DIGITE:' : 'Nome do produto na nota:'}
                  </div>
                  <input type="text" data-nfe-item-name="${p.idx}" value="${esc(p.nomeOriginal)}"
                    maxlength="120"
                    placeholder="${p.semNome ? 'Ex: Buque Rosa Premium' : ''}"
                    style="width:100%;margin-top:2px;padding:5px 7px;border:${p.semNome?'2px solid #DC2626':'1px solid #D1D5DB'};border-radius:5px;font-size:12px;font-weight:600;color:#111827;background:${p.semNome?'#FEF2F2':'#FAFAFA'};"/>
                  ${p.colorName ? `<div style="font-size:9px;color:#9CA3AF;margin-top:2px;">cor: ${esc(p.colorName)}</div>` : ''}
                </div>
                <div style="text-align:right;white-space:nowrap;">
                  <div style="font-size:10px;color:#6B7280;">Qtd</div>
                  <div style="font-size:13px;font-weight:700;color:#065F46;">${p.qty}x</div>
                </div>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:11px;color:#6B7280;border-top:1px dashed #E5E7EB;padding-top:4px;margin-top:4px;">
                <span>Unitário: <strong style="color:#1F2937;">${$c(p.price)}</strong></span>
                <span>Subtotal: <strong style="color:#065F46;">${$c(p.total)}</strong></span>
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Valores editáveis (ajuste só na NOTA, não altera o pedido) -->
      <div style="background:#FFFBEB;border:1.5px solid #FCD34D;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
        <div style="font-size:11px;font-weight:700;color:#92400E;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">💰 Valores da Nota</div>
        <div style="font-size:10px;color:#78350F;margin-bottom:10px;line-height:1.4;">
          Editável antes de emitir — não altera o pedido, só o que vai pra SEFAZ.
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div>
            <label style="font-size:10px;color:#78350F;font-weight:600;">Valor produtos</label>
            <div style="display:flex;align-items:center;gap:4px;">
              <span style="font-size:11px;color:var(--muted);">R$</span>
              <input type="number" step="0.01" min="0" id="nfe-val-produtos" value="${iniProdutos.toFixed(2)}"
                style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;font-weight:700;"/>
            </div>
          </div>
          <div>
            <label style="font-size:10px;color:#78350F;font-weight:600;">Valor frete (embutido)</label>
            <div style="display:flex;align-items:center;gap:4px;">
              <span style="font-size:11px;color:var(--muted);">R$</span>
              <input type="number" step="0.01" min="0" id="nfe-val-frete" value="${iniFrete.toFixed(2)}"
                style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;"/>
            </div>
          </div>
          <div>
            <label style="font-size:10px;color:#065F46;font-weight:600;">🟢 Desconto (abate)</label>
            <div style="display:flex;align-items:center;gap:4px;">
              <span style="font-size:11px;color:var(--muted);">R$</span>
              <input type="number" step="0.01" min="0" id="nfe-val-desconto" value="${iniDesconto.toFixed(2)}"
                style="flex:1;padding:6px 8px;border:1px solid #86EFAC;border-radius:6px;font-size:13px;"/>
            </div>
          </div>
          <div>
            <label style="font-size:10px;color:#B45309;font-weight:600;">🔴 Acréscimo (soma)</label>
            <div style="display:flex;align-items:center;gap:4px;">
              <span style="font-size:11px;color:var(--muted);">R$</span>
              <input type="number" step="0.01" min="0" id="nfe-val-acrescimo" value="${iniAcrescimo.toFixed(2)}"
                style="flex:1;padding:6px 8px;border:1px solid #FCD34D;border-radius:6px;font-size:13px;"/>
            </div>
          </div>
        </div>
        <div style="margin-top:10px;">
          <label style="font-size:10px;color:#78350F;font-weight:600;">Forma de pagamento</label>
          <select id="nfe-pagamento" class="fi" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;background:#fff;">
            <option value="dinheiro" ${iniPagamento==='dinheiro'?'selected':''}>💵 Dinheiro</option>
            <option value="pix" ${iniPagamento==='pix'?'selected':''}>📱 PIX</option>
            <option value="credito" ${iniPagamento==='credito'?'selected':''}>💳 Cartão de Crédito</option>
            <option value="debito" ${iniPagamento==='debito'?'selected':''}>💳 Cartão de Débito</option>
            <option value="outros" ${iniPagamento==='outros'?'selected':''}>🧾 Outros</option>
          </select>
        </div>
        <div style="margin-top:10px;padding-top:10px;border-top:1px dashed #FCD34D;display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:12px;font-weight:700;color:#92400E;">Total da nota:</span>
          <span id="nfe-val-total" style="font-size:16px;font-weight:800;color:#065F46;">${$c(iniProdutos + iniFrete - iniDesconto + iniAcrescimo)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;">
          <span style="font-size:11px;color:#78350F;">Total do pedido (pago):</span>
          <span style="font-size:12px;font-weight:700;color:#78350F;">${$c(totalPedido)}</span>
        </div>
        <div id="nfe-alerta-divergencia" style="display:none;margin-top:8px;background:#FEE2E2;border:1.5px solid #DC2626;border-radius:8px;padding:8px 10px;font-size:11px;color:#7F1D1D;font-weight:700;line-height:1.4;"></div>
      </div>

      <div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;padding:10px 12px;font-size:11px;color:#1D4ED8;margin-bottom:14px;">
        🌐 Ambiente: <strong>${cfg.certAmbiente === 'producao' ? 'PRODUÇÃO' : 'HOMOLOGAÇÃO (teste)'}</strong> · Gateway: <strong>${cfg.nfeGateway || 'mock'}</strong>
      </div>

      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button type="button" class="btn btn-ghost" onclick="S._modal='';window.render&&window.render();">Cancelar</button>
        <button type="button" class="btn btn-primary" id="btn-emitir-confirm">✅ Emitir ${tipo}</button>
      </div>
    </div></div>`;
  await render();

  // Lê os 4 valores da nota (produtos, frete, desconto, acréscimo).
  // Mesma conta do backend: produtos + frete − desconto + acréscimo.
  const lerValoresNota = () => {
    const num = (id) => parseFloat(document.getElementById(id)?.value) || 0;
    const valorProdutos  = num('nfe-val-produtos');
    const valorFrete     = num('nfe-val-frete');
    const valorDesconto  = Math.max(0, num('nfe-val-desconto'));
    const valorAcrescimo = Math.max(0, num('nfe-val-acrescimo'));
    const total = valorProdutos + valorFrete - valorDesconto + valorAcrescimo;
    return { valorProdutos, valorFrete, valorDesconto, valorAcrescimo, total };
  };

  // Recalcula total ao editar qualquer um dos 4 valores + avisa se a nota
  // não estiver fechando com o total do pedido (o que o cliente pagou).
  const recalcTotal = () => {
    const { total } = lerValoresNota();
    const el = document.getElementById('nfe-val-total');
    if(el) el.textContent = `R$ ${total.toFixed(2).replace('.',',')}`;
    const alerta = document.getElementById('nfe-alerta-divergencia');
    if (alerta) {
      const dif = +(total - totalPedido).toFixed(2);
      if (totalPedido > 0 && Math.abs(dif) >= 0.01) {
        alerta.style.display = '';
        alerta.textContent = dif > 0
          ? `⚠️ A nota está R$ ${dif.toFixed(2).replace('.',',')} MAIOR que o total do pedido. Confira desconto e acréscimo antes de emitir.`
          : `⚠️ A nota está R$ ${Math.abs(dif).toFixed(2).replace('.',',')} MENOR que o total do pedido. Confira desconto e acréscimo antes de emitir.`;
      } else {
        alerta.style.display = 'none';
        alerta.textContent = '';
      }
    }
  };
  ['nfe-val-produtos','nfe-val-frete','nfe-val-desconto','nfe-val-acrescimo']
    .forEach(id => document.getElementById(id)?.addEventListener('input', recalcTotal));
  recalcTotal(); // avalia divergência já na abertura do modal

  document.getElementById('btn-emitir-confirm')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-emitir-confirm');
    // 📍 Endereço: precisa escolher quando há os dois.
    const enderecoOrigem = document.querySelector('input[name="nfe-endereco"]:checked')?.value || '';
    if ((endCliente || endPedido) && !enderecoOrigem) { toast('📍 Escolha qual endereço vai na nota: do cadastro do cliente ou do pedido.', true); return; }
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Emitindo...'; }
    try {
      const destinatario = {
        tipo: isPJ ? 'PJ' : 'PF',
        cpfCnpj: cpfCnpj,
        nome: order.clientName || client?.name || '',
        email: order.clientEmail || client?.email || '',
        telefone: order.clientPhone || client?.phone || '',
        inscEstadual: client?.inscEstadual || '',
      };
      // Overrides dos valores (editados pelo usuário no modal). Manda os 4
      // valores — o backend usa exatamente estes pra fechar o total da nota.
      const { valorProdutos, valorFrete, valorDesconto, valorAcrescimo } = lerValoresNota();
      const overrideValores = { valorProdutos, valorFrete, valorDesconto, valorAcrescimo };
      const overrideMeioPagamento = document.getElementById('nfe-pagamento')?.value || '';

      // Override de nomes dos itens: coleta nomes editados pela usuaria
      const overrideItemNames = {};
      const inputsItens = document.querySelectorAll('[data-nfe-item-name]');
      const itensVazios = [];
      inputsItens.forEach(inp => {
        const idx = inp.dataset.nfeItemName;
        const v = String(inp.value || '').trim();
        if (v) overrideItemNames[idx] = v.slice(0, 120);
        else itensVazios.push(Number(idx) + 1);
      });
      // BLOQUEIA emissao se algum item esta sem nome — evita "Produto sem nome"
      // ir pra SEFAZ (cliente ja reclamou disso).
      if (itensVazios.length > 0) {
        const btn = document.getElementById('btn-emit-conf');
        if (btn) { btn.disabled = false; btn.textContent = '🚀 Confirmar e Emitir'; }
        toast('❌ Preencha o nome dos itens em vermelho: ' + itensVazios.join(', '), true);
        // Destaca campos vazios
        inputsItens.forEach(inp => {
          if (!inp.value.trim()) {
            inp.style.animation = 'shake 0.3s';
            inp.focus();
            setTimeout(() => inp.style.animation = '', 300);
          }
        });
        return;
      }

      let resp;
      try {
        resp = await POST('/notas-fiscais/emitir', { orderId, tipo, destinatario, overrideValores, overrideMeioPagamento, overrideItemNames, enderecoOrigem });
      } catch (err) {
        // 409 = já existe nota Processando/Autorizada → se for Processando/Rejeitada,
        // pergunta se quer descartar e tentar de novo
        const msg = err.message || '';
        if (/já tem|processando/i.test(msg)) {
          // Busca a nota existente para permitir descartar
          const existentes = (S._notasFiscais || []).filter(n =>
            n.orderId === orderId && n.tipo === tipo &&
            ['Processando','Pendente','Rejeitada','Denegada'].includes(n.status)
          );
          if (existentes.length > 0) {
            if (btn) { btn.disabled = false; btn.textContent = '✅ Emitir ' + tipo; }
            const ok = confirm(
              `Já existe uma NFC-e anterior deste pedido com status "${existentes[0].status}".\n\n` +
              `Deseja DESCARTAR a anterior e tentar emitir novamente?`
            );
            if (!ok) { S._modal=''; render(); return; }
            if (btn) { btn.disabled = true; btn.textContent = '🗑️ Descartando anterior...'; }
            await descartarNotaFiscal(existentes[0]._id, true);
            if (btn) btn.textContent = '⏳ Re-emitindo...';
            // Reenvia o MESMO payload (incluindo os nomes de item editados —
            // antes eles se perdiam na re-emissão e voltava 'Produto').
            resp = await POST('/notas-fiscais/emitir', { orderId, tipo, destinatario, overrideValores, overrideMeioPagamento, overrideItemNames, enderecoOrigem });
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
      if (resp?.nota?.status === 'Autorizada') {
        toast(`✅ ${tipo} autorizada! Número ${resp.nota.numero}`);
      } else if (resp?.nota?.status === 'Processando') {
        toast(`⏳ ${tipo} em processamento — atualiza em segundos...`);
        // Polling automático pra capturar autorização assim que Focus responder
        if (resp?.nota?._id) dispatchPosEmissaoPolling(resp.nota._id);
      } else {
        toast(`⚠️ Status: ${resp?.nota?.status || 'indefinido'}`, true);
      }
      S._modal = '';
      // Atualiza lista em memória
      if (!Array.isArray(S._notasFiscais)) S._notasFiscais = [];
      if (resp?.nota) S._notasFiscais.unshift({ ...resp.nota, canal: canalDoPedido((S.orders || []).find(o => String(o._id) === String(resp.nota.orderId))) });
      render();
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = '✅ Emitir ' + tipo; }
      toast('❌ Erro: ' + (e.message || 'desconhecido'), true);
    }
  });
}

// ── VER detalhes da nota (modal) ──────────────────────────────
export function verDetalhesNota(notaId) {
  const n = (S._notasFiscais || []).find(x => x._id === notaId);
  if (!n) { toast('Nota não encontrada'); return; }

  const sMap = {
    'Autorizada':  { cor: '#065F46', bg: '#BBF7D0', ic: '✅' },
    'Processando': { cor: '#78350F', bg: '#FEF3C7', ic: '⏳' },
    'Rejeitada':   { cor: '#7F1D1D', bg: '#FECACA', ic: '❌' },
    'Cancelada':   { cor: '#F9FAFB', bg: '#1F2937', ic: '🚫' },
    'Denegada':    { cor: '#FEE2E2', bg: '#991B1B', ic: '⛔' },
    'Pendente':    { cor: '#78350F', bg: '#FEF3C7', ic: '⏳' },
  };
  const st = sMap[n.status] || sMap.Pendente;

  S._modal = `<div class="mo" id="mo" onclick="if(event.target===this){S._modal='';window.render&&window.render();}">
    <div class="mo-box" style="max-width:580px;max-height:85vh;overflow-y:auto;" onclick="event.stopPropagation()">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <div>
          <div style="font-family:'Playfair Display',serif;font-size:18px;">${n.tipo === 'NFCe' ? 'NFC-e' : 'NF-e'} — ${n.numero || '—'}</div>
          <div style="font-size:11px;color:var(--muted);">Série ${n.serie || '001'} · ${n.ambiente === 'producao' ? '🔵 PRODUÇÃO' : '🟡 HOMOLOGAÇÃO'}</div>
          <div style="font-size:12px;margin-top:3px;">${n.orderNumber ? 'Pedido #' + esc(String(n.orderNumber).replace(/^PED-?/i, '')) + ' · ' : ''}Venda: <b>${CANAL_NOTA[_canalDe(n)]}</b></div>
        </div>
        <span style="background:${st.bg};color:${st.cor};padding:4px 12px;border-radius:20px;font-size:12px;font-weight:700;">${st.ic} ${n.status}</span>
      </div>

      ${n.statusMensagem ? `
      <div style="background:${n.status === 'Rejeitada' || n.status === 'Denegada' ? '#FEF2F2' : 'var(--cream)'};border-left:3px solid ${n.status === 'Rejeitada' ? '#DC2626' : 'var(--rose)'};padding:10px 12px;margin-bottom:14px;font-size:12px;border-radius:6px;">
        <strong>Mensagem:</strong> ${n.statusMensagem}
        ${n.codigoRetorno ? `<br><small>Código SEFAZ: ${n.codigoRetorno}</small>` : ''}
      </div>` : ''}

      ${n.chave ? `
      <div style="margin-bottom:14px;">
        <div style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;">🔑 Chave de acesso</div>
        <div style="background:var(--cream);padding:8px 10px;border-radius:6px;font-family:monospace;font-size:11px;word-break:break-all;">${n.chave}</div>
      </div>` : ''}

      <div class="g2" style="margin-bottom:14px;">
        <div>
          <div style="font-size:10px;color:var(--muted);text-transform:uppercase;">Destinatário</div>
          <div style="font-weight:600;">${n.destinatario?.nome || '—'}</div>
          <div style="font-size:11px;color:var(--muted);">${n.destinatario?.cpfCnpj ? (n.destinatario.tipo === 'PJ' ? 'CNPJ: ' : 'CPF: ') + n.destinatario.cpfCnpj : 'Sem identificação'}</div>
        </div>
        <div>
          <div style="font-size:10px;color:var(--muted);text-transform:uppercase;">Valor total</div>
          <div style="font-weight:700;font-size:18px;color:var(--leaf);">${$c(n.valorTotal || 0)}</div>
        </div>
      </div>

      <div style="margin-bottom:14px;">
        <div style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px;">📦 Itens (${(n.itens || []).length})</div>
        <div class="tw"><table style="font-size:11px;">
          <thead><tr><th>Descrição</th><th>Qtd</th><th>Unit.</th><th>Total</th></tr></thead>
          <tbody>
            ${(n.itens || []).map(it => `<tr>
              <td>${it.descricao || '—'}</td>
              <td>${Number(it.quantidade || 0).toLocaleString('pt-BR')}</td>
              <td>${$c(it.valorUnitario || 0)}</td>
              <td style="font-weight:600;">${$c(it.valorTotal || 0)}</td>
            </tr>`).join('')}
          </tbody>
        </table></div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--border);">
        ${n.pdfUrl || n.danfeUrl ? `
          <button type="button" class="btn btn-primary btn-sm" onclick="window.open('${n.danfeUrl || n.pdfUrl}','_blank')">🖨️ Imprimir / PDF</button>` : ''}
        ${n.xmlUrl ? `
          <button type="button" class="btn btn-ghost btn-sm" onclick="window.open('${n.xmlUrl}','_blank')">📥 Baixar XML</button>` : ''}
        ${(n.pdfUrl || n.xmlUrl) && n.destinatario?.email ? `
          <button type="button" class="btn btn-ghost btn-sm" onclick="window.enviarNotaEmail('${n._id}')">📧 Enviar por e-mail</button>` : ''}
        ${n.chave ? `
          <button type="button" class="btn btn-ghost btn-sm" onclick="navigator.clipboard.writeText('${n.chave}').then(()=>window._fvToast&&window._fvToast('🔑 Chave copiada'))">📋 Copiar chave</button>` : ''}
        ${['Processando','Pendente'].includes(n.status) ? `
          <button type="button" class="btn btn-ghost btn-sm" onclick="window.consultarStatusNota('${n._id}')">🔄 Consultar SEFAZ</button>` : ''}
        ${n.status === 'Autorizada' && isAdmin() ? `
          <button type="button" class="btn btn-ghost btn-sm" onclick="window.cancelarNotaFiscal('${n._id}')" style="color:var(--red);border-color:var(--red);">🚫 Cancelar nota</button>` : ''}
        ${['Processando','Pendente','Rejeitada','Denegada'].includes(n.status) ? `
          <button type="button" class="btn btn-ghost btn-sm" onclick="window.descartarNotaFiscal('${n._id}').then(()=>{S._modal='';window.render&&window.render();})" style="color:var(--red);">🗑️ Descartar</button>` : ''}
        <button type="button" class="btn btn-ghost btn-sm" style="margin-left:auto;" onclick="S._modal='';window.render&&window.render();">Fechar</button>
      </div>
    </div></div>`;
  render();
}

// ── ENVIAR nota por e-mail ────────────────────────────────────
export async function enviarNotaEmail(notaId) {
  const n = (S._notasFiscais || []).find(x => x._id === notaId);
  if (!n) return;
  const email = n.destinatario?.email;
  if (!email) { toast('Destinatário sem e-mail cadastrado'); return; }
  // Focus tem endpoint para envio por email; por ora abre o mailto como fallback
  const subj = encodeURIComponent(`Sua NFC-e #${n.numero} — Laços Eternos`);
  const body = encodeURIComponent(
    `Olá ${n.destinatario?.nome || ''},\n\n` +
    `Segue sua nota fiscal referente à compra:\n\n` +
    `Número: ${n.numero}\n` +
    `Chave de acesso: ${n.chave || '—'}\n` +
    `Valor: ${$c(n.valorTotal || 0)}\n\n` +
    (n.danfeUrl ? `DANFE (PDF): ${n.danfeUrl}\n` : '') +
    (n.xmlUrl ? `XML: ${n.xmlUrl}\n\n` : '\n') +
    `Obrigada pela preferência! 🌸\nLaços Eternos Floricultura`
  );
  window.location.href = `mailto:${email}?subject=${subj}&body=${body}`;
}

// ── DESCARTAR TODAS notas nao-autorizadas (limpeza) ──────────
export async function descartarTodasNotas() {
  const pendentes = (S._notasFiscais || []).filter(n =>
    ['Processando','Pendente','Rejeitada','Denegada','Cancelada'].includes(n.status)
  ).length;
  if (pendentes === 0) { toast('Nenhuma nota para limpar'); return; }
  if (!confirm(`Descartar ${pendentes} nota(s) nao autorizadas?\n\nNotas Autorizadas NAO serao afetadas.`)) return;
  try {
    const resp = await DELETE('/notas-fiscais/limpar/nao-autorizadas');
    toast(`🧹 ${resp?.deletedCount || pendentes} nota(s) removida(s)`);
    _fetchedOnce = false;
    await loadNotas();
  } catch (e) {
    toast('❌ Erro: ' + (e.message || ''), true);
  }
}

// ── DESCARTAR nota (Processando/Rejeitada/Pendente) ──────────
export async function descartarNotaFiscal(notaId, silencioso = false) {
  if (!silencioso) {
    if (!confirm('Descartar esta nota?\n\n(Só funciona em notas Processando/Rejeitada/Pendente. Autorizadas precisam ser canceladas oficialmente.)')) return;
  }
  try {
    await DELETE('/notas-fiscais/' + notaId);
    if (Array.isArray(S._notasFiscais)) {
      S._notasFiscais = S._notasFiscais.filter(n => n._id !== notaId);
    }
    if (!silencioso) toast('🗑️ Nota descartada');
    render();
  } catch (e) {
    toast('❌ ' + (e.message || 'Erro ao descartar'), true);
    throw e;
  }
}

// ── CONSULTAR status na Focus (re-busca na SEFAZ) ────────────
export async function consultarStatusNota(notaId, opts = {}) {
  const silencioso = opts.silencioso === true;
  try {
    if (!silencioso) toast('🔄 Consultando SEFAZ...');
    const resp = await POST('/notas-fiscais/' + notaId + '/consultar', {});
    const prev = (S._notasFiscais || []).find(n => n._id === notaId);
    if (Array.isArray(S._notasFiscais) && resp?.nota) {
      S._notasFiscais = S._notasFiscais.map(n => n._id === notaId ? { ...resp.nota, canal: n.canal } : n);
    }
    const st = resp?.nota?.status || '—';
    // Só avisa se NÃO for silencioso, OU se o status MUDOU de Processando para algo terminal
    const statusChanged = prev && prev.status !== st && ['Autorizada','Rejeitada','Denegada','Cancelada'].includes(st);
    if (!silencioso) {
      if (st === 'Autorizada') toast('✅ Autorizada!');
      else if (st === 'Rejeitada' || st === 'Denegada') toast(`❌ ${st}: ${resp.nota?.statusMensagem || ''}`, true);
      else toast(`⏳ Status: ${st}`);
    } else if (statusChanged) {
      // Auto-poll detectou mudança — avisa só quando autoriza
      if (st === 'Autorizada') toast(`✅ Nota ${resp.nota?.numero || ''} autorizada!`);
      else if (st === 'Rejeitada' || st === 'Denegada') toast(`❌ Nota rejeitada: ${resp.nota?.statusMensagem || ''}`, true);
    }
    render();
  } catch (e) {
    if (!silencioso) toast('❌ Erro: ' + (e.message || ''), true);
  }
}

// ── CANCELAR nota ─────────────────────────────────────────────
// Helper: somente admin pode cancelar notas fiscais
function isAdmin() {
  return S.user?.role === 'Administrador' || S.user?.cargo === 'admin';
}

export async function cancelarNotaFiscal(notaId) {
  if (!isAdmin()) {
    toast('❌ Apenas administradores podem cancelar notas fiscais', true);
    return;
  }
  const motivo = prompt('Motivo do cancelamento (mín 15 caracteres):');
  if (!motivo || motivo.length < 15) {
    toast('❌ Motivo muito curto (mín 15 caracteres)', true);
    return;
  }
  try {
    const resp = await POST('/notas-fiscais/' + notaId + '/cancelar', { motivo });
    toast('🚫 Nota cancelada');
    if (Array.isArray(S._notasFiscais) && resp?.nota) {
      S._notasFiscais = S._notasFiscais.map(n => n._id === notaId ? { ...resp.nota, canal: n.canal } : n);
    }
    render();
  } catch (e) {
    toast('❌ Erro: ' + (e.message || ''), true);
  }
}

// ── RENDER PÁGINA ─────────────────────────────────────────────
export function renderNotasFiscais() {
  // Acesso a TELA completa: admin ou quem tem modulo 'notasFiscais' explicito.
  // Gerente NAO acessa a tela (pode emitir pelos botoes em Pedidos).
  // Para emitir via PDV/Pedidos, ver check em emitirNotaFiscal() abaixo.
  if (!isAdmin() && !can('notasFiscais')) {
    return '<div class="empty card"><div class="empty-icon">🚫</div><p>Sem permissão para a tela de Notas Fiscais.<br><small>Use os botões <strong>📄 NFC-e</strong> / <strong>📑 NF-e</strong> no módulo Pedidos para emitir.</small></p></div>';
  }

  if (!_fetchedOnce) {
    if (Date.now() - _tentouEm > 15000) loadNotas();
  } else {
    // Se já carregou, re-consulta pendentes em background (reentrada na tela)
    autoConsultarPendentes();
  }
  const notas = S._notasFiscais || [];

  // ── FILTRO DE PERIODO (Dia / Semana / Mes / Datas custom) ──
  const periodo = S._nfePeriodo || 'mes';
  const d1 = S._nfeDate1 || '';
  const d2 = S._nfeDate2 || '';
  const _agora = new Date();
  let _ini = null, _fim = null;
  if (periodo === 'dia') {
    _ini = new Date(_agora); _ini.setHours(0,0,0,0);
    _fim = new Date(_agora); _fim.setHours(23,59,59,999);
  } else if (periodo === 'semana') {
    _ini = new Date(_agora); _ini.setDate(_agora.getDate() - _agora.getDay()); _ini.setHours(0,0,0,0);
    _fim = new Date(_ini); _fim.setDate(_ini.getDate() + 6); _fim.setHours(23,59,59,999);
  } else if (periodo === 'mes') {
    _ini = new Date(_agora.getFullYear(), _agora.getMonth(), 1);
    _fim = new Date(_agora.getFullYear(), _agora.getMonth()+1, 0, 23,59,59,999);
  } else if (periodo === 'mes_ant') {
    _ini = new Date(_agora.getFullYear(), _agora.getMonth()-1, 1);
    _fim = new Date(_agora.getFullYear(), _agora.getMonth(), 0, 23,59,59,999);
  } else if (periodo === 'custom') {
    if (d1) _ini = new Date(d1+'T00:00:00');
    if (d2) _fim = new Date(d2+'T23:59:59');
  }
  const noPeriodo = (n) => {
    if (!_ini && !_fim) return true;
    const dRaw = n.emitidaEm || n.createdAt; if (!dRaw) return false;
    const d = new Date(dRaw);
    if (_ini && d < _ini) return false;
    if (_fim && d > _fim) return false;
    return true;
  };

  // Busca, situação, tipo e canal somam entre si (Marcia 30/dez/2026).
  const filter = S._nfeFilter || 'all', fTipo = S._nfeTipo || '', fCanal = S._nfeCanal || '';
  const q = _semAcento(S._nfeBusca || ''), qNum = q.replace(/\D/g, '');
  const bate = (n) => !q || _semAcento([n.numero, n.orderNumber, n.destinatario?.nome, n.chave].join(' ')).includes(q)
    || (qNum.length >= 4 && String(n.destinatario?.cpfCnpj || '').replace(/\D/g, '').includes(qNum));
  const noPer = notas.filter(noPeriodo);
  const base = noPer.filter(n => (!fTipo || n.tipo === fTipo) && (!fCanal || _canalDe(n) === fCanal) && bate(n));
  const filtered = base.filter(n => filter === 'all' || SITUACAO[filter]?.st.includes(n.status));
  const soma = (l) => l.reduce((s, n) => s + (Number(n.valorTotal) || 0), 0);
  const aut = base.filter(n => n.status === 'Autorizada');

  const chip = (on, attr, l) => `<button type="button" class="btn ${on ? 'btn-primary' : 'btn-ghost'} btn-sm" ${attr}>${l}</button>`;
  const cartao = (k, l, itens, cor) => `<button type="button" class="nfe-sit" data-nfe-filter="${k}" aria-pressed="${filter === k}" style="border-color:${filter === k ? cor : '#E2E8F0'};${filter === k ? 'box-shadow:0 0 0 1px ' + cor + ';' : ''}">
      <span style="font-size:11.5px;font-weight:700;color:${cor};">${l}</span><b style="font-size:21px;color:#1E293B;line-height:1.2;">${itens.length}</b><span style="font-size:11.5px;color:#64748B;">${$c(soma(itens))}</span></button>`;
  const canais = Object.keys(CANAL_NOTA).map(k => ({ k, l: aut.filter(n => _canalDe(n) === k) })).filter(x => x.l.length || fCanal === x.k);
  const temFiltro = filter !== 'all' || fTipo || fCanal || q;

  return `<style>
    .nfe-sits{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:9px;margin-bottom:12px;}
    .nfe-sit{display:flex;flex-direction:column;align-items:flex-start;gap:1px;background:#fff;border:1.5px solid #E2E8F0;border-radius:12px;padding:10px 13px;cursor:pointer;text-align:left;font-family:inherit;}
    .nfe-linha{display:flex;flex-wrap:wrap;gap:7px;align-items:center;}
    @media(max-width:760px){.nfe-sits{grid-template-columns:repeat(2,minmax(0,1fr));}}
  </style>
<div class="card" style="margin-bottom:12px;padding:12px 14px;">
  <div class="nfe-linha" style="margin-bottom:10px;">
    ${[['mes', 'Este mês'], ['mes_ant', 'Mês anterior'], ['semana', 'Semana'], ['dia', 'Hoje'], ['todos', 'Todas'], ['custom', '📅 Datas']].map(([k, l]) => chip(periodo === k, `data-nfe-periodo="${k}"`, l)).join('')}
    ${periodo === 'custom' ? `<input type="date" class="fi" id="nfe-date1" aria-label="Data inicial" value="${esc(d1)}" style="width:auto;"/><span style="font-size:12px;color:#64748B;">até</span><input type="date" class="fi" id="nfe-date2" aria-label="Data final" value="${esc(d2)}" style="width:auto;"/>` : ''}
    <span style="flex:1;"></span>
    <button type="button" class="btn btn-ghost btn-sm" id="btn-reload-nfe">🔄 Atualizar</button>
    ${isAdmin() ? '<button type="button" class="btn btn-ghost btn-sm" id="btn-limpar-nfe" title="Remove da lista as notas que não foram autorizadas" style="color:var(--red);">🧹 Limpar não autorizadas</button>' : ''}
  </div>
  <div class="nfe-linha">
    <input class="fi" id="nfe-busca" placeholder="Buscar nota, pedido, cliente, CPF/CNPJ ou chave..." value="${esc(S._nfeBusca || '')}" style="flex:1;min-width:220px;"/>
    <select class="fi" id="nfe-canal" aria-label="Canal da venda" style="width:auto;"><option value="">Todos os canais</option>${Object.entries(CANAL_NOTA).map(([k, l]) => `<option value="${k}" ${fCanal === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select class="fi" id="nfe-tipo" aria-label="Tipo da nota" style="width:auto;"><option value="">NFC-e e NF-e</option><option value="NFCe" ${fTipo === 'NFCe' ? 'selected' : ''}>NFC-e (cupom)</option><option value="NFe" ${fTipo === 'NFe' ? 'selected' : ''}>NF-e (DANFE)</option></select>
    ${temFiltro ? '<button type="button" class="btn btn-ghost btn-sm" id="nfe-limpar-filtros">✕ Limpar filtros</button>' : ''}
  </div>
</div>

<div class="nfe-sits">
  ${cartao('all', 'Todas', base, '#9F1239')}
  ${Object.entries(SITUACAO).map(([k, s]) => cartao(k, s.l, base.filter(n => s.st.includes(n.status)), s.cor)).join('')}
</div>

${canais.length ? `<div class="nfe-linha" style="margin-bottom:12px;font-size:12px;"><span style="color:#64748B;font-weight:700;">Autorizadas por canal:</span>${canais.map(({ k, l }) => `<button type="button" data-nfe-canal="${k}" aria-pressed="${fCanal === k}" style="background:${fCanal === k ? '#FDF2F4' : '#fff'};border:1px solid ${fCanal === k ? '#9F1239' : '#E2E8F0'};border-radius:999px;padding:4px 11px;font-size:12px;cursor:pointer;color:#334155;font-family:inherit;">${CANAL_NOTA[k]} <b>${l.length}</b> · ${$c(soma(l))}</button>`).join('')}</div>` : ''}

${filtered.length === 0 ? `
<div class="empty card">
  <div class="empty-icon">🧾</div>
  <p>${!_fetchedOnce ? 'Carregando as notas…' : !notas.length ? 'Nenhuma nota fiscal emitida ainda.' : 'Nenhuma nota encontrada neste período ou filtro.'}</p>
</div>` : `
<div class="card" style="padding:6px 10px;">
  <div class="tw"><table>
    <thead><tr><th>Nota</th><th>Pedido</th><th>Canal</th><th>Destinatário</th><th style="text-align:right;">Valor</th><th>Situação</th><th></th></tr></thead>
    <tbody>
    ${filtered.map(n => { const aberta = ['Processando', 'Pendente', 'Rejeitada', 'Denegada'].includes(n.status), pdf = _url(n.danfeUrl || n.pdfUrl), xml = _url(n.xmlUrl); return `<tr>
      <td style="white-space:nowrap;"><b>${esc(n.numero || '—')}</b> <span style="font-size:11px;color:#64748B;">${n.tipo === 'NFCe' ? 'NFC-e' : 'NF-e'}</span><div style="font-size:11.5px;color:#64748B;">${$d(n.emitidaEm || n.createdAt)}</div>${n.ambiente === 'homologacao' ? '<div style="font-size:10.5px;color:#92400E;font-weight:700;">Teste</div>' : ''}</td>
      <td style="color:var(--rose);font-weight:700;white-space:nowrap;">${n.orderNumber ? '#' + esc(String(n.orderNumber).replace(/^PED-?/i, '')) : '—'}</td>
      <td style="font-size:12px;white-space:nowrap;">${CANAL_NOTA[_canalDe(n)]}</td>
      <td><div style="font-size:12.5px;font-weight:600;">${esc(n.destinatario?.nome || 'Sem identificação')}</div>${n.destinatario?.cpfCnpj ? `<div style="font-size:11px;color:#64748B;">${esc(n.destinatario.cpfCnpj)}</div>` : ''}</td>
      <td style="font-weight:700;text-align:right;white-space:nowrap;">${$c(n.valorTotal || 0)}</td>
      <td>${statusBadge(n.status)}${['Rejeitada', 'Denegada'].includes(n.status) && n.statusMensagem ? `<div style="font-size:11px;color:#B91C1C;max-width:230px;margin-top:3px;">${esc(String(n.statusMensagem).slice(0, 110))}</div>` : ''}</td>
      <td><div style="display:flex;flex-wrap:wrap;gap:4px;justify-content:flex-end;width:148px;">
        ${pdf ? `<a href="${pdf}" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">PDF</a>` : ''}
        ${xml ? `<a href="${xml}" target="_blank" rel="noopener" class="btn btn-ghost btn-xs">XML</a>` : ''}
        ${aberta ? `<button type="button" class="btn btn-ghost btn-xs" data-nfe-consultar="${n._id}" title="Consultar na SEFAZ (recupera a nota se foi autorizada)">🔄 Consultar</button><button type="button" class="btn btn-ghost btn-xs" data-nfe-descartar="${n._id}" style="color:var(--red);" title="Descartar (permite emitir de novo)">🗑️</button>` : ''}
        <button type="button" class="btn btn-ghost btn-xs" data-nfe-ver="${n._id}">Detalhes</button>
        ${n.status === 'Autorizada' && isAdmin() ? `<button type="button" class="btn btn-ghost btn-xs" data-nfe-cancel="${n._id}" style="color:var(--red);" title="Cancelar oficialmente na SEFAZ">🚫</button>` : ''}</div>
      </td>
    </tr>`; }).join('')}
    </tbody>
  </table></div>
</div>`}
${soConsulta() ? '' : '<div style="margin-top:12px;font-size:11.5px;color:#64748B;text-align:center;">Para emitir uma nota, abra <strong>Pedidos</strong> e clique em 📄 no pedido.</div>'}`;
}

// ── BIND events da página ─────────────────────────────────────
export function bindNotasFiscaisEvents() {
  // Filtros de PERIODO
  document.querySelectorAll('[data-nfe-periodo]').forEach(b => {
    b.addEventListener('click', () => {
      S._nfePeriodo = b.dataset.nfePeriodo;
      import('../main.js').then(m => m.render()).catch(()=>{});
    });
  });
  document.getElementById('nfe-date1')?.addEventListener('change', e => {
    S._nfeDate1 = e.target.value;
    import('../main.js').then(m => m.render()).catch(()=>{});
  });
  document.getElementById('nfe-date2')?.addEventListener('change', e => {
    S._nfeDate2 = e.target.value;
    import('../main.js').then(m => m.render()).catch(()=>{});
  });

  document.querySelectorAll('[data-nfe-filter]').forEach(b => {
    b.addEventListener('click', () => {
      S._nfeFilter = b.dataset.nfeFilter;
      render();
    });
  });
  // Busca sem perder o cursor.
  let _tb = null;
  document.getElementById('nfe-busca')?.addEventListener('input', e => {
    S._nfeBusca = e.target.value; clearTimeout(_tb);
    _tb = setTimeout(async () => { await render(); const i = document.getElementById('nfe-busca'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250);
  });
  document.getElementById('nfe-canal')?.addEventListener('change', e => { S._nfeCanal = e.target.value; render(); });
  document.getElementById('nfe-tipo')?.addEventListener('change', e => { S._nfeTipo = e.target.value; render(); });
  document.querySelectorAll('[data-nfe-canal]').forEach(b => b.addEventListener('click', () => { S._nfeCanal = S._nfeCanal === b.dataset.nfeCanal ? '' : b.dataset.nfeCanal; render(); }));
  document.getElementById('nfe-limpar-filtros')?.addEventListener('click', () => { S._nfeBusca = S._nfeCanal = S._nfeTipo = ''; S._nfeFilter = 'all'; render(); });
  document.getElementById('btn-reload-nfe')?.addEventListener('click', async () => {
    toast('🔄 Atualizando... (consultando SEFAZ)');
    _fetchedOnce = false;
    await loadNotas();
    toast('✅ Lista atualizada');
  });
  document.getElementById('btn-limpar-nfe')?.addEventListener('click', descartarTodasNotas);
  document.querySelectorAll('[data-nfe-cancel]').forEach(b => {
    b.addEventListener('click', () => cancelarNotaFiscal(b.dataset.nfeCancel));
  });
  document.querySelectorAll('[data-nfe-consultar]').forEach(b => {
    b.addEventListener('click', () => consultarStatusNota(b.dataset.nfeConsultar));
  });
  document.querySelectorAll('[data-nfe-descartar]').forEach(b => {
    b.addEventListener('click', () => descartarNotaFiscal(b.dataset.nfeDescartar));
  });
  document.querySelectorAll('[data-nfe-ver]').forEach(b => {
    b.addEventListener('click', () => verDetalhesNota(b.dataset.nfeVer));
  });

  // Auto-consulta notas em Processando a cada 5s (ate virarem Autorizada/Rejeitada)
  clearInterval(window._nfeAutoPoll);
  const pendentes = (S._notasFiscais || []).filter(n => ['Processando','Pendente'].includes(n.status));
  if (pendentes.length > 0 && S.page === 'notasFiscais') {
    window._nfeAutoPoll = setInterval(() => {
      if (S.page !== 'notasFiscais') { clearInterval(window._nfeAutoPoll); return; }
      const ainda = (S._notasFiscais || []).filter(n => ['Processando','Pendente'].includes(n.status));
      if (ainda.length === 0) { clearInterval(window._nfeAutoPoll); return; }
      // Consulta TODAS pendentes silenciosamente (só avisa se mudar de status)
      ainda.forEach(n => consultarStatusNota(n._id, { silencioso: true }).catch(()=>{}));
    }, 5000);
  }
}

// Expõe globalmente
if (typeof window !== 'undefined') {
  window.emitirNotaFiscal = emitirNotaFiscal;
  window.cancelarNotaFiscal = cancelarNotaFiscal;
  window.consultarStatusNota = consultarStatusNota;
  window.descartarNotaFiscal = descartarNotaFiscal;
  window.verDetalhesNota = verDetalhesNota;
  window.enviarNotaEmail = enviarNotaEmail;
  window._fvToast = toast;
}
