// ── AGENTE DE TI — DIAGNOSTICO E SUGESTAO DE CORRECAO ─────
import { S, soConsulta } from '../state.js';
import { toast } from '../utils/helpers.js';

async function render(){ const { render:r } = await import('../main.js'); r(); }

// ── BASE DE CONHECIMENTO ─────────────────────────────────────
// Cada entrada tem: padroes (regex), titulo, passos de correcao,
// severidade e icone. Ao submeter descricao, avaliamos todas as
// entradas e mostramos a de maior score.
const KNOWLEDGE_BASE = [
  {
    id: 'produtos-nao-carregam',
    titulo: 'Produtos não aparecem / não carregam',
    patterns: [
      /produto.*n[aã]o.*carreg/i,
      /produto.*n[aã]o.*aparec/i,
      /cat[aá]logo.*vazio/i,
      /sem produto/i,
      /produto.*sum/i,
    ],
    icone: '🌹',
    severidade: 'media',
    passos: [
      '**1. Recarregue a página forçando limpar o cache:**\n   → Pressione **Ctrl+F5** (Windows) ou **Cmd+Shift+R** (Mac)',
      '**2. Verifique a conexão com a internet:**\n   → Olhe o ícone no canto superior direito (bolinha verde = OK)',
      '**3. Teste a conexão com o servidor:**\n   → Configurações → botão "Testar Conexão" deve mostrar ✅',
      '**4. Se persistir:** peça ao administrador para verificar o Cadastro de Produtos e os filtros de unidade',
    ],
  },
  {
    id: 'botao-nao-funciona',
    titulo: 'Botão não funciona / não responde ao clique',
    patterns: [
      /bot[aã]o.*n[aã]o.*funcion/i,
      /bot[aã]o.*n[aã]o.*clic/i,
      /n[aã]o.*abre.*bot/i,
      /clico.*n[aã]o.*aconte/i,
      /cadastrar.*n[aã]o/i,
      /salvar.*n[aã]o/i,
    ],
    icone: '🖱️',
    severidade: 'media',
    passos: [
      '**1. Atualize a página:** Pressione **Ctrl+F5** para pegar a última versão do sistema',
      '**2. Verifique se há algum campo obrigatório vazio** (marcado com asterisco \\*)',
      '**3. Abra o Console do navegador** (F12 → aba Console) para ver se aparece algum erro em vermelho',
      '**4. Tente em outro navegador:** Chrome, Edge ou Firefox',
      '**5. Se persistir:** me mande um print da tela + o que aparece no Console',
    ],
  },
  {
    id: 'pedido-nao-atualiza',
    titulo: 'Pedidos não atualizam / ficam desatualizados',
    patterns: [
      /pedido.*n[aã]o.*atualiz/i,
      /pedido.*desatualizad/i,
      /n[aã]o.*aparec.*pedido/i,
      /pedido.*sum/i,
      /n[aã]o.*vem.*pedido.*novo/i,
    ],
    icone: '📋',
    severidade: 'media',
    passos: [
      '**1. Clique no botão 🔄 Atualizar** no topo da tela de Pedidos',
      '**2. Força reload:** Ctrl+F5',
      '**3. Verifique a conexão:** bolinha verde = sincronizando automaticamente a cada 5s',
      '**4. Se você está em uma unidade específica** (ex: Allegro), só vê pedidos da sua unidade + deliveries. Outras unidades ficam ocultas.',
      '**5. Se persistir:** saia e entre novamente no sistema',
    ],
  },
  {
    id: 'login-senha',
    titulo: 'Não consigo entrar / senha não funciona',
    patterns: [
      /n[aã]o.*entr/i,
      /n[aã]o.*log/i,
      /senha.*erra/i,
      /acesso.*bloq/i,
      /n[aã]o.*aceita.*senha/i,
      /login.*n[aã]o/i,
    ],
    icone: '🔑',
    severidade: 'alta',
    passos: [
      '**1. Confira o e-mail** (com atenção aos espaços antes/depois)',
      '**2. Confira a senha:** caixa alta/baixa, símbolos',
      '**3. Após 5 tentativas erradas** o acesso é bloqueado por segurança',
      '**4. Se está bloqueada:** o administrador pode desbloquear em **Configurações → 🔒 Auditoria & Segurança**',
      '**5. Esqueceu a senha:** só o administrador pode resetar em **Colaboradores → editar seu cadastro → nova senha**',
    ],
  },
  {
    id: 'lentidao',
    titulo: 'Sistema lento / travando',
    patterns: [
      /lent/i,
      /demora/i,
      /travand/i,
      /travou/i,
      /n[aã]o.*carreg.*r[aá]pido/i,
      /est[aá].*pesado/i,
    ],
    icone: '🐢',
    severidade: 'baixa',
    passos: [
      '**1. Feche abas que não está usando** no navegador (libera memória)',
      '**2. Limpe o cache:** Ctrl+Shift+Del → marque "Imagens e arquivos em cache" → Limpar',
      '**3. Atualize a página:** Ctrl+F5',
      '**4. O servidor pode estar "acordando"** (plano grátis do Render). Aguarde 30s na primeira requisição do dia.',
      '**5. Verifique sua conexão de internet** — sistema precisa de conexão estável',
    ],
  },
  {
    id: 'impressao',
    titulo: 'Impressão de cartão/comanda não funciona',
    patterns: [
      /imprim.*n[aã]o/i,
      /impress[aã]o.*n[aã]o/i,
      /cart[aã]o.*n[aã]o.*sai/i,
      /comanda.*n[aã]o/i,
    ],
    icone: '🖨️',
    severidade: 'media',
    passos: [
      '**1. Permita popups** para este site (bloqueio de popup impede janela de impressão)',
      '**2. Verifique se impressora está ligada e conectada**',
      '**3. Ctrl+F5** para atualizar o sistema',
      '**4. Teste imprimir pelo atalho Ctrl+P** na página que abriu',
      '**5. Se persistir:** avise o admin para verificar as configurações de impressão no módulo Impressão',
    ],
  },
  {
    id: 'whatsapp',
    titulo: 'WhatsApp / notificação não abre',
    patterns: [
      /whatsapp.*n[aã]o/i,
      /wpp.*n[aã]o/i,
      /notifica.*n[aã]o/i,
      /mensagem.*n[aã]o.*envia/i,
    ],
    icone: '💬',
    severidade: 'baixa',
    passos: [
      '**1. Permita popups** para este site',
      '**2. Verifique se o WhatsApp Web está logado** em outra aba (navegador lembra da sessão)',
      '**3. O número do cliente está cadastrado?** Sem telefone, não abre WhatsApp',
      '**4. Tente no celular:** pode ser que o computador não tenha WhatsApp Desktop',
    ],
  },
  {
    id: 'nota-fiscal',
    titulo: 'Nota fiscal não emite / dá erro',
    patterns: [
      /nota.*n[aã]o.*emit/i,
      /nfc.*erro/i,
      /nf.*e.*erro/i,
      /sefaz/i,
      /fiscal.*n[aã]o/i,
    ],
    icone: '🧾',
    severidade: 'alta',
    passos: [
      '**1. Verifique se o pedido tem CPF ou CNPJ válido** (para NF-e é obrigatório CNPJ)',
      '**2. Confira o Ambiente** em Configurações → deve estar "Produção" para notas reais',
      '**3. O CSC está configurado?** (obrigatório para NFC-e)',
      '**4. Mensagem da SEFAZ:** se tem código específico, me avise (ex: Rejeição 724, 539...)',
      '**5. Aguarde alguns segundos:** às vezes a SEFAZ demora a responder',
    ],
  },
  {
    id: 'delivery',
    titulo: 'Delivery / entregador não vê entregas',
    patterns: [
      /entregador.*n[aã]o/i,
      /delivery.*n[aã]o.*aparec/i,
      /rota.*n[aã]o/i,
      /entrega.*n[aã]o.*aparec/i,
    ],
    icone: '🚚',
    severidade: 'media',
    passos: [
      '**1. Verifique se o pedido está com status "Saiu p/ entrega"** (só aparece no app do entregador nesse status)',
      '**2. Verifique se o pedido foi atribuído ao entregador correto** em Expedição',
      '**3. Entregador deve fazer login com o mesmo e-mail cadastrado em Colaboradores**',
      '**4. Clique em 🔄 no app do entregador** para forçar sincronização',
      '**5. Ctrl+F5 no navegador do entregador**',
    ],
  },
  {
    id: 'ponto',
    titulo: 'Ponto eletrônico não registra',
    patterns: [
      /ponto.*n[aã]o/i,
      /bater.*ponto/i,
      /sa[ií]da.*almo[cç]o.*n[aã]o/i,
      /entrada.*n[aã]o.*registr/i,
    ],
    icone: '🕐',
    severidade: 'media',
    passos: [
      '**1. Aguarde 1 segundo após clicar** — o sistema confirma a hora com o servidor',
      '**2. Se a hora registrada estiver errada**, o servidor corrige automaticamente (fuso de Manaus)',
      '**3. Verifique a sequência:** Entrada → Saída Almoço → Volta Almoço → Saída',
      '**4. Ctrl+F5** se a tela não atualizou',
      '**5. Se persistir:** me mostre o print do card do ponto',
    ],
  },

  // ════════════════════════════════════════════════════════════
  // HOW-TO — passo a passo de operacoes comuns do sistema
  // ════════════════════════════════════════════════════════════
  {
    id: 'howto-cadastrar-cliente',
    titulo: 'Como cadastrar um cliente',
    patterns: [
      /como\s+cadastrar.*cliente/i,
      /como\s+criar.*cliente/i,
      /novo\s+cliente/i,
      /cadastr.*cliente/i,
      /adicion.*cliente/i,
    ],
    icone: '👤',
    severidade: 'info',
    passos: [
      '**1.** Vá no menu lateral em **Clientes**',
      '**2.** Clique no botão **➕ Novo Cliente** (canto superior direito)',
      '**3.** Preencha os dados obrigatórios:\n   • Nome completo\n   • Telefone (com DDD — ex: 92 9999-8877)\n   • Endereço (para entrega)',
      '**4.** (Opcional) E-mail, CPF/CNPJ, observações',
      '**5.** Clique em **💾 Salvar**',
      '💡 **Dica:** durante o PDV, você pode cadastrar o cliente direto digitando o telefone — se não existir, o sistema oferece criar um novo.',
    ],
  },
  {
    id: 'howto-cadastrar-produto',
    titulo: 'Como cadastrar um produto',
    patterns: [
      /como\s+cadastrar.*produto/i,
      /como\s+criar.*produto/i,
      /novo\s+produto/i,
      /cadastr.*produto/i,
      /adicion.*produto/i,
      /como.*adicionar.*foto.*produto/i,
    ],
    icone: '🌹',
    severidade: 'info',
    passos: [
      '**1.** Vá em **Produtos** no menu lateral',
      '**2.** Clique em **➕ Novo Produto**',
      '**3.** Preencha:\n   • Nome do produto (ex: "Buquê 12 Rosas Vermelhas")\n   • Categoria (Buquês, Cestas, Coroas, etc)\n   • Preço de venda\n   • Estoque inicial\n   • Código (SKU) — opcional, gerado automaticamente se vazio',
      '**4.** **Adicionar foto:** clique na área de imagem → escolha o arquivo (até ~3.5MB). A foto vai aparecer no catálogo do site.',
      '**5.** **Variações de cor (opcional):** aba "Variações" → adicione cor, foto e preço cheio individual da variante',
      '**6.** Marque **Ativo no Site** se quiser que apareça no e-commerce',
      '**7.** Clique em **💾 Salvar**',
    ],
  },
  {
    id: 'howto-pdv',
    titulo: 'Como lançar um pedido pelo PDV',
    patterns: [
      /como\s+lan[cç]ar.*pedido/i,
      /como\s+fazer.*pedido/i,
      /como\s+vender/i,
      /como\s+usar.*pdv/i,
      /pdv.*como/i,
      /pedido.*balc[aã]o/i,
    ],
    icone: '🛒',
    severidade: 'info',
    passos: [
      '**1.** Vá em **PDV (Vendas)** no menu lateral',
      '**2.** Selecione o **tipo de venda:** Balcão / Retirada / Delivery',
      '**3.** Selecione o **cliente** (digite o telefone — se não existir, cadastre na hora)',
      '**4.** Clique nos produtos para adicionar ao carrinho (ajuste a quantidade se precisar)',
      '**5.** Para **Delivery:** preencha o endereço de entrega + destinatário + cartão da mensagem',
      '**6.** Selecione **forma de pagamento** (Pix, Dinheiro, Cartão, etc)',
      '**7.** Clique em **💾 Finalizar Pedido**',
      '💡 **Dica:** o número do pedido é gerado automaticamente. Você pode imprimir a comanda logo após.',
    ],
  },
  {
    id: 'howto-cancelar-pedido',
    titulo: 'Como cancelar um pedido',
    patterns: [
      /como\s+cancel.*pedido/i,
      /cancel.*pedido.*como/i,
      /apagar.*pedido/i,
      /excluir.*pedido/i,
    ],
    icone: '🚫',
    severidade: 'info',
    passos: [
      '**1.** Vá em **Pedidos** no menu lateral',
      '**2.** Procure o pedido pelo número/cliente/produto no campo de busca',
      '**3.** Clique no pedido para abrir os detalhes',
      '**4.** Clique no botão **🚫 Cancelar Pedido** (apenas admin/gerente)',
      '**5.** Informe o **motivo do cancelamento** (obrigatório para auditoria)',
      '**6.** Confirme — o pedido fica com status "Cancelado" e não soma mais no financeiro',
      '⚠️ **Importante:** se já foi emitida nota fiscal, é necessário cancelar a NF separadamente em "Notas Fiscais".',
    ],
  },
  {
    id: 'howto-caixa',
    titulo: 'Como abrir e fechar o caixa',
    patterns: [
      /como\s+abrir.*caixa/i,
      /como\s+fechar.*caixa/i,
      /caixa.*abertura/i,
      /caixa.*fechament/i,
      /caixa.*como/i,
    ],
    icone: '💵',
    severidade: 'info',
    passos: [
      '**ABRIR CAIXA:**',
      '**1.** Vá em **Caixa — Abertura e Fechamento**',
      '**2.** Clique em **🔓 Abrir Caixa**',
      '**3.** Informe o **valor inicial** (troco em dinheiro disponível)',
      '**4.** Confirme — o caixa fica aberto e os pedidos do dia entram automaticamente',
      '',
      '**FECHAR CAIXA:**',
      '**1.** No mesmo módulo, clique em **🔒 Fechar Caixa**',
      '**2.** Confira os totais por forma de pagamento (Pix, Dinheiro, Cartão...)',
      '**3.** Informe o **valor real conferido** (contagem física)',
      '**4.** O sistema mostra a diferença (sobra/falta) se houver',
      '**5.** Confirme — gera o relatório do dia para impressão',
    ],
  },
  {
    id: 'howto-confirmar-entrega',
    titulo: 'Como confirmar entrega',
    patterns: [
      /como\s+confirm.*entreg/i,
      /confirm.*entreg.*como/i,
      /marcar.*entregue/i,
      /finaliz.*entreg/i,
    ],
    icone: '✅',
    severidade: 'info',
    passos: [
      '**1.** Vá em **Expedição** ou **Pedidos**',
      '**2.** Abra o pedido que foi entregue',
      '**3.** Clique em **✅ Confirmar Entrega**',
      '**4.** Se for **Pago na Entrega**, marque a forma de pagamento recebida (Pix, Dinheiro, Cartão)',
      '**5.** Confirme — o status muda para "Entregue" e o pagamento vira "Pago"',
      '💡 **Pelo app do entregador:** ele mesmo confirma direto no celular. O pedido vai pra "Entregue" automaticamente.',
    ],
  },
  {
    id: 'howto-nota-fiscal',
    titulo: 'Como emitir nota fiscal',
    patterns: [
      /como\s+emit.*nota/i,
      /como\s+emit.*nf/i,
      /emit.*nfc.*como/i,
      /emit.*nfe.*como/i,
      /como.*fazer.*nota.*fiscal/i,
    ],
    icone: '🧾',
    severidade: 'info',
    passos: [
      '**1.** Vá no pedido (em **Pedidos** ou **Expedição**) e abra',
      '**2.** Clique no botão **🧾 Emitir Nota** (aparece após o pedido ser pago)',
      '**3.** Selecione o tipo:\n   • **NFC-e** — venda para consumidor final (mais comum)\n   • **NF-e** — para empresas (precisa CNPJ do destinatário)',
      '**4.** Confira os dados (cliente, itens, valor) — corrija se necessário',
      '**5.** Clique em **Emitir**',
      '**6.** Se der erro de SEFAZ, espere 30s e tente de novo (ela costuma destravar sozinha)',
      '⚠️ **Pré-requisito:** o certificado A1 do CNPJ precisa estar configurado em **Configurações → Notas Fiscais**.',
    ],
  },
  {
    id: 'howto-despesa-financeiro',
    titulo: 'Como lançar uma despesa no financeiro',
    patterns: [
      /como\s+lan[cç]ar.*despes/i,
      /lan[cç]ar.*conta/i,
      /como.*registr.*despes/i,
      /financeir.*despes/i,
      /conta.*pagar.*como/i,
    ],
    icone: '💸',
    severidade: 'info',
    passos: [
      '**1.** Vá em **Financeiro** no menu lateral',
      '**2.** Clique em **+ Despesa / Conta a Pagar**',
      '**3.** Preencha:\n   • Descrição (ex: "Aluguel Allegro")\n   • Valor\n   • Categoria (Aluguel, Insumos, Salário, etc)\n   • Data de vencimento\n   • Unidade (se for despesa específica)',
      '**4.** Marque se quer salvar como **Conta Pessoal** (só admin vê)',
      '**5.** Clique em **Salvar**',
      '💡 **Para receitas:** mesmo caminho, mas clique em **+ Receita** em vez de "+ Despesa".',
    ],
  },
  {
    id: 'howto-vale-colaborador',
    titulo: 'Como cadastrar um vale para colaborador',
    patterns: [
      /como\s+cadastr.*vale/i,
      /como\s+lan[cç]ar.*vale/i,
      /vale.*colaborador.*como/i,
      /adiantament.*como/i,
      /retir.*colab/i,
    ],
    icone: '💵',
    severidade: 'info',
    passos: [
      '**1.** Vá em **Financeiro** → aba **Vales / Retiradas**',
      '**2.** Clique em **➕ Novo Vale / Retirada**',
      '**3.** Escolha o **colaborador** na lista',
      '**4.** Selecione o tipo:\n   • **Vale** — adiantamento de salário\n   • **Compra** — produto da loja com desconto\n   • **PIX** — transferência avulsa',
      '**5.** Informe o **valor** e a **descrição** (ex: "Adiantamento 50% maio")',
      '**6.** Clique em **💾 Salvar Vale**',
      '💡 **Importante:** o vale fica como "Aberto" até ser descontado na próxima folha de pagamento.',
    ],
  },
  {
    id: 'howto-trocar-senha',
    titulo: 'Como trocar minha senha',
    patterns: [
      /como\s+troc.*senha/i,
      /alterar.*minha\s+senha/i,
      /mudar.*senha/i,
      /redefinir.*senha/i,
    ],
    icone: '🔒',
    severidade: 'info',
    passos: [
      '**1.** Clique no seu **nome** no canto superior direito (ou em Configurações)',
      '**2.** Procure a opção **🔒 Alterar minha senha**',
      '**3.** Digite a **senha atual**',
      '**4.** Digite a **nova senha** (mínimo 6 caracteres — para admin, 8+ com maiúscula, minúscula e número)',
      '**5.** Confirme a nova senha',
      '**6.** Clique em **Salvar**',
      '⚠️ **Esqueceu a senha?** Só o administrador pode resetar — em **Colaboradores** → editar seu cadastro → nova senha.',
    ],
  },
  {
    id: 'howto-pedidos-dia',
    titulo: 'Como ver os pedidos do dia',
    patterns: [
      /pedidos?\s+do\s+dia/i,
      /pedidos?\s+hoje/i,
      /como.*ver.*pedidos?\s+hoje/i,
      /dashboard.*como/i,
      /entreg.*hoje/i,
    ],
    icone: '📋',
    severidade: 'info',
    passos: [
      '**1.** Vá em **Dashboard** — você vê o resumo do dia (recebidos, em produção, prontos, entregues)',
      '**2.** Para a lista completa, vá em **Pedidos** e filtre por data: clique no calendário e selecione "Hoje"',
      '**3.** Use os **status** no topo (Aguardando / Em Produção / Pronto / Saiu pra Entrega / Entregue) para filtrar',
      '**4.** No campo de busca, digite parte do nome do cliente ou número do pedido',
      '**5.** Para imprimir todos juntos: selecione e clique em **🖨️ Imprimir Comandas**',
    ],
  },
];

// ── AJUDA DA CONTADORA (Marcia 30/dez/2026) ──────────────────
// Só os módulos que ela vê: RH e Notas Fiscais, sempre para consulta.
const AJUDA_CONTADORA = [
  { id: 'c-fechamento', pergunta: 'Como baixar o fechamento do mês?', titulo: 'Como baixar o fechamento do mês', icone: '📋', severidade: 'info', patterns: [/fechamento/i, /planilha/i, /excel/i, /fechar.*m[eê]s/i],
    passos: ['**1.** Abra **RH** e clique em **📋 Fechamento do mês**', '**2.** Escolha o mês nas setas, no alto', '**3.** O quadro de cima mostra se ainda falta algo para a gerência resolver', '**4.** Clique no nome de uma pessoa para ver faltas, atestados, extras, feriados, passes e férias', '**5.** Use **📥 Baixar planilha** (abre no Excel) ou **🖨️ Imprimir ou PDF**'] },
  { id: 'c-faltas', pergunta: 'Como ver faltas e atestados?', titulo: 'Como ver faltas e atestados', icone: '⚠️', severidade: 'info', patterns: [/falta/i, /atestado/i, /justific/i],
    passos: ['**1.** Abra **RH**, **📅 Escala e faltas** e clique em **⚠️ Faltas**', '**2.** Escolha o mês nas setas', '**3.** Cada falta mostra se foi **justificada** (sem desconto) ou **sem justificativa** (será descontada)', '**4.** Quando houver atestado, clique em **📎 Abrir**'] },
  { id: 'c-escala', pergunta: 'Como ver a escala, folgas e férias?', titulo: 'Como ver a escala, folgas e férias', icone: '📅', severidade: 'info', patterns: [/escala/i, /f[eé]rias/i, /turno|hor[aá]rio/i],
    passos: ['**1.** Abra **Escala** no menu e escolha o mês nas setas', '**2.** Escolha uma colaboradora para ver só o calendário dela', '**3.** Embaixo ficam os dias na escala, as horas esperadas e as trabalhadas'] },
  { id: 'c-passes', pergunta: 'Como ver passes e almoços do mês?', titulo: 'Como ver passes e almoços do mês', icone: '🚌', severidade: 'info', patterns: [/passe/i, /vale.?transporte/i, /almo[cç]o/i],
    passos: ['**1.** Abra **Escala** e clique em **🚌 Passes e almoços**', '**2.** Escolha o mês. A quantidade já desconta os dias de bônus pagos antes'] },
  { id: 'c-ponto', pergunta: 'Como ver os pontos de uma colaboradora?', titulo: 'Como ver os pontos', icone: '🕐', severidade: 'info', patterns: [/ponto/i, /batida/i, /entrada|sa[ií]da/i],
    passos: ['**1.** Abra **RH** no menu e clique em **🕐 Pontos e horas**, **Dia a dia**', '**2.** No alto, escolha o **período** (semana, mês, mês anterior ou datas)', '**3.** Escolha a **colaboradora** ou deixe "Todos os colaboradores"', '**4.** Cada dia mostra entrada, almoço, intervalo, saída e o total de horas', '🔴 Um dia em vermelho ainda precisa ser conferido pela gerência. O dia de hoje fica em aberto até a saída.'] },
  { id: 'c-horas', pergunta: 'Como ver o total de horas do mês?', titulo: 'Como ver o total de horas do mês', icone: '⏱️', severidade: 'info', patterns: [/total.*hora/i, /hora.*(m[eê]s|trabalhad)/i, /relat[oó]rio/i],
    passos: ['**1.** Abra **RH** e clique em **🕐 Pontos e horas**, **Resumo de horas**', '**2.** Escolha o mês no filtro de período, no alto da tela', '**3.** Para ver só uma pessoa, escolha o nome no filtro de colaborador'] },
  { id: 'c-extras', pergunta: 'Como ver as horas extras e folgas compradas?', titulo: 'Como ver horas extras e folgas compradas', icone: '⏰', severidade: 'info', patterns: [/hora.*extra/i, /folga/i, /a\s*pagar|paga/i],
    passos: ['**1.** Abra **RH** e clique em **💰 Extras e comissões**', '**2.** Escolha o período no alto da tela', '**3.** Cada registro mostra se já foi **✅ Paga** ou se ainda está **a pagar**', '**4.** As folgas compradas aparecem com o valor de cada uma'] },
  { id: 'c-feriado', pergunta: 'Como ver quem trabalhou em feriados?', titulo: 'Como ver o trabalho em feriados', icone: '🎉', severidade: 'info', patterns: [/feriado/i],
    passos: ['**1.** Abra **RH** e clique em **🕐 Pontos e horas**, **Trabalho em feriados**', '**2.** Escolha o ano para ver quem trabalhou em cada feriado'] },
  { id: 'c-comissao', pergunta: 'Como ver as comissões?', titulo: 'Como ver as comissões', icone: '💰', severidade: 'info', patterns: [/comiss/i],
    passos: ['**1.** Abra **RH** e clique em **💰 Extras e comissões**, **Comissões**', '**2.** Escolha o mês e, se quiser, uma colaboradora', '**3.** Os valores seguem os pedidos com pagamento confirmado no período'] },
  { id: 'c-dados', pergunta: 'Onde vejo CPF, admissão e salário?', titulo: 'Onde ver CPF, admissão e salário', icone: '👥', severidade: 'info', patterns: [/cpf/i, /admiss/i, /sal[aá]rio/i, /dados/i, /cadastro/i],
    passos: ['**1.** Abra **RH** e clique em **🧾 Folha e cadastros**', '**2.** Em **👥 Colaboradores**, encontre a pessoa e clique em **👁️ Ver dados**', '**3.** Se algum dado estiver faltando ou diferente, avise a Marcia para corrigir'] },
  { id: 'c-folha', pergunta: 'Como abrir um recibo já gerado?', titulo: 'Como abrir um recibo já gerado', icone: '📋', severidade: 'info', patterns: [/recibo/i, /holerite/i, /contracheque/i, /folha/i],
    passos: ['**1.** Abra **RH** e clique em **🧾 Folha e cadastros**', '**2.** Clique em **📋 Histórico**', '**3.** No recibo desejado, clique em **🖨️** para abrir e imprimir ou salvar em PDF'] },
  { id: 'c-nota', pergunta: 'Como encontrar uma nota fiscal?', titulo: 'Como encontrar uma nota fiscal', icone: '🧾', severidade: 'info', patterns: [/nota/i, /nf-?c?-?e/i, /encontrar|buscar|procurar/i],
    passos: ['**1.** Abra **Notas Fiscais** no menu', '**2.** Escolha o período: **Este mês**, **Mês anterior** ou **📅 Datas**', '**3.** Na busca, digite o número da nota, o pedido, o cliente, o CPF/CNPJ ou a chave', '**4.** Use os quadros **Autorizadas**, **Pendentes**, **Rejeitadas** e **Canceladas** para ver só aquela situação'] },
  { id: 'c-xml', pergunta: 'Como baixar o XML ou o PDF de uma nota?', titulo: 'Como baixar o XML ou o PDF', icone: '📥', severidade: 'info', patterns: [/xml/i, /pdf/i, /danfe/i, /baixar.*nota/i, /chave/i],
    passos: ['**1.** Abra **Notas Fiscais** e encontre a nota', '**2.** Na linha dela, clique em **XML** ou **PDF**', '**3.** Para copiar a chave de acesso, clique em **Detalhes** e depois em **📋 Copiar chave**'] },
  { id: 'c-canal', pergunta: 'Como ver as notas por canal de venda?', titulo: 'Como ver as notas por canal de venda', icone: '🛍️', severidade: 'info', patterns: [/canal/i, /giuliana|ifood|site|balc[aã]o|whatsapp/i],
    passos: ['**1.** Abra **Notas Fiscais** e escolha o período', '**2.** A linha **Autorizadas por canal** mostra a quantidade e o valor de cada canal', '**3.** Clique em um canal para ver só as notas dele'] },
  { id: 'c-corrigir', pergunta: 'Encontrei um dado errado. O que faço?', titulo: 'Encontrei um dado errado', icone: '✍️', severidade: 'info', patterns: [/errad/i, /corrig/i, /alterar|editar|mudar/i, /n[aã]o.*consigo.*(salvar|editar)/i],
    passos: ['**1.** Seu acesso é de consulta: ele não altera pontos, folha nem notas', '**2.** Clique em **💬 Contactar Admin** aqui embaixo e diga a pessoa ou a nota, o dia e o que precisa mudar'] },
  { id: 'c-senha', pergunta: 'Como trocar minha senha?', titulo: 'Como trocar minha senha', icone: '🔒', severidade: 'info', patterns: [/senha/i],
    passos: ['**1.** A troca é feita pela gerência, no seu cadastro', '**2.** Clique em **💬 Contactar Admin** aqui embaixo para pedir uma senha nova'] },
];
const _baseDaPessoa = () => soConsulta()
  ? [...AJUDA_CONTADORA, ...KNOWLEDGE_BASE.filter(e => ['botao-nao-funciona', 'sistema-lento'].includes(e.id) || /Sistema lento/.test(e.titulo))]
  : KNOWLEDGE_BASE;

// Fallback quando nenhum padrao bate
const FALLBACK_GENERICO = {
  titulo: 'Diagnóstico geral',
  icone: '🔧',
  severidade: 'info',
  passos: [
    '**Passos gerais de troubleshooting:**',
    '**1. Atualize com Ctrl+F5** (limpa o cache desta página)',
    '**2. Verifique a conexão:** bolinha verde no topo direito',
    '**3. Feche e abra o navegador** novamente',
    '**4. Tente em outro navegador** (Chrome, Edge, Firefox)',
    '**5. Abra o Console (F12)** e veja se há erro em vermelho',
    '**6. Se persistir:** envie para o administrador:',
    '   • Descrição detalhada (o que você estava fazendo?)',
    '   • Print da tela',
    '   • Mensagem de erro (se houver)',
    '   • Hora aproximada em que aconteceu',
  ],
};

// ── AVALIADOR ────────────────────────────────────────────────
function diagnosticar(descricao) {
  if (!descricao || descricao.trim().length < 5) {
    return null;
  }
  const texto = descricao.trim();

  const direta = soConsulta() && AJUDA_CONTADORA.find(e => e.pergunta === texto);
  if (direta) return direta;

  // Score cada entrada pela quantidade de patterns que batem
  const candidatos = _baseDaPessoa().map(entry => ({
    entry,
    score: entry.patterns.reduce((acc, rx) => acc + (rx.test(texto) ? 1 : 0), 0),
  })).filter(c => c.score > 0);

  if (candidatos.length === 0) return FALLBACK_GENERICO;

  // Retorna o de maior score
  candidatos.sort((a, b) => b.score - a.score);
  return candidatos[0].entry;
}

// ── HISTORICO LOCAL DE TICKETS ─────────────────────────────
// Salva as ultimas 20 consultas no localStorage para o admin revisar
const TK_KEY = 'fv_ti_tickets';

function getTickets() {
  try { return JSON.parse(localStorage.getItem(TK_KEY) || '[]'); }
  catch { return []; }
}

function saveTicket(descricao, diag) {
  try {
    const tickets = getTickets();
    tickets.unshift({
      id: Date.now() + '_' + Math.random().toString(36).slice(2,7),
      userId: S.user?._id || '',
      userName: S.user?.name || 'Anônimo',
      userRole: S.user?.role || '',
      descricao,
      diagnostico: diag?.titulo || 'Sem diagnóstico',
      severidade: diag?.severidade || 'info',
      createdAt: new Date().toISOString(),
    });
    localStorage.setItem(TK_KEY, JSON.stringify(tickets.slice(0, 20)));
  } catch(_){}
}

// ── RENDER ──────────────────────────────────────────────────
export function renderAgenteTI() {
  const ultimaDesc = S._tiDesc || '';
  const ultimoDiag = S._tiDiag;
  const isAdmin = S.user?.role === 'Administrador' || S.user?.cargo === 'admin';
  const tickets = isAdmin ? getTickets() : [];

  const sevColors = {
    baixa: { bg:'#DBEAFE', color:'#1E40AF', label:'🔵 Baixa' },
    media: { bg:'#FEF3C7', color:'#92400E', label:'🟡 Média' },
    alta:  { bg:'#FEE2E2', color:'#991B1B', label:'🔴 Alta' },
    info:  { bg:'#F3F4F6', color:'#374151', label:'ℹ️ Info' },
  };

  return `
<div class="card" style="background:linear-gradient(135deg,#EEF2FF,#fff);margin-bottom:14px;border-left:5px solid #4F46E5;">
  <div class="card-title" style="display:flex;align-items:center;gap:10px;">
    <span style="font-size:28px;">❓</span>
    <div>
      <div style="font-family:'Playfair Display',serif;font-size:18px;color:#4F46E5;">Ajuda</div>
      <div style="font-size:11px;color:var(--muted);font-weight:normal;">Tire dúvidas sobre o sistema ou descreva um problema — você recebe a resposta passo a passo</div>
    </div>
  </div>
</div>

<!-- Sugestoes rapidas (perguntas comuns) -->
<div class="card" style="margin-bottom:14px;background:#F8FAFC;">
  <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">💡 Perguntas comuns</div>
  <div style="display:flex;gap:6px;flex-wrap:wrap;">
    ${(soConsulta() ? AJUDA_CONTADORA.map(e => e.pergunta) : [
      'Como cadastrar um cliente?',
      'Como cadastrar um produto?',
      'Como lançar um pedido pelo PDV?',
      'Como cancelar um pedido?',
      'Como abrir e fechar o caixa?',
      'Como confirmar entrega?',
      'Como emitir nota fiscal?',
      'Como lançar uma despesa no financeiro?',
      'Como cadastrar um vale para colaborador?',
      'Como adicionar uma foto a um produto?',
      'Como trocar minha senha?',
      'Como ver os pedidos do dia?',
    ]).map(p => `
      <button class="btn btn-ghost btn-sm" data-quick-q="${p.replace(/"/g,'&quot;')}" style="font-size:11px;padding:6px 10px;background:#fff;border:1px solid var(--border);border-radius:999px;">${p}</button>
    `).join('')}
  </div>
</div>

<div class="card" style="margin-bottom:14px;">
  <div class="card-title">📝 Sua dúvida ou problema</div>
  <textarea id="ti-desc" class="fi" rows="4" placeholder="Exemplos:
${soConsulta() ? '• Como ver os pontos de uma colaboradora?\n• Como baixar o XML de uma nota?\n• Onde vejo o salário?' : `• Como cadastrar um cliente?
• Como lançar um pedido pelo PDV?
• Como emitir nota fiscal?
• Produtos não estão carregando
• Não consigo imprimir cartão...`}"
    style="width:100%;resize:vertical;font-family:inherit;padding:12px;border:2px solid var(--border);border-radius:10px;font-size:13px;min-height:100px;">${ultimaDesc}</textarea>

  <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;margin-top:12px;flex-wrap:wrap;">
    <div style="font-size:11px;color:var(--muted);">
      💡 <strong>Dica:</strong> ${soConsulta() ? 'diga o nome da pessoa, o dia ou o número da nota' : 'seja específico — "como cadastrar produto com várias cores?" é melhor que "ajuda com produto"'}
    </div>
    <div style="display:flex;gap:6px;">
      <button class="btn btn-ghost btn-sm" id="btn-ti-clear">✕ Limpar</button>
      <button class="btn btn-primary" id="btn-ti-analyze" style="background:linear-gradient(135deg,#4F46E5,#7C3AED);padding:10px 20px;font-weight:700;">
        🔍 Buscar resposta
      </button>
    </div>
  </div>
</div>

${ultimoDiag ? `
<div class="card" style="margin-bottom:14px;border-left:5px solid ${sevColors[ultimoDiag.severidade]?.color || '#4F46E5'};background:${sevColors[ultimoDiag.severidade]?.bg || '#F3F4F6'};">
  <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
    <span style="font-size:32px;">${ultimoDiag.icone}</span>
    <div style="flex:1;">
      <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:${sevColors[ultimoDiag.severidade]?.color};">Resposta · ${sevColors[ultimoDiag.severidade]?.label || 'Info'}</div>
      <div style="font-size:16px;font-weight:800;color:var(--ink);">${ultimoDiag.titulo}</div>
    </div>
  </div>

  <div style="background:#fff;border-radius:10px;padding:16px;">
    <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">${ultimoDiag.severidade === 'info' ? 'Passo a passo' : '✅ Passos de correção'}</div>
    ${ultimoDiag.passos.map(p => `
      <div style="padding:10px 12px;background:#F8FAFC;border-left:3px solid #4F46E5;border-radius:6px;margin-bottom:6px;font-size:12px;line-height:1.6;white-space:pre-line;">${p.replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/`(.+?)`/g,'<code style="background:#EDE9FE;padding:1px 5px;border-radius:3px;">$1</code>')}</div>
    `).join('')}
  </div>

  <div style="display:flex;gap:8px;margin-top:10px;justify-content:flex-end;flex-wrap:wrap;">
    <button class="btn btn-ghost btn-sm" id="btn-ti-reload">🔄 Recarregar sistema (Ctrl+F5)</button>
    <button class="btn btn-ghost btn-sm" id="btn-ti-new">✍️ Nova consulta</button>
    ${!isAdmin ? '<button class="btn btn-ghost btn-sm" id="btn-ti-whatsapp" style="color:#10B981;border-color:#10B981;">💬 Contactar Admin</button>' : ''}
  </div>
</div>
` : ''}

${isAdmin && tickets.length > 0 ? `
<div class="card">
  <div class="card-title">📋 Últimas consultas <span class="notif">${tickets.length}</span></div>
  <div style="display:flex;flex-direction:column;gap:8px;">
    ${tickets.slice(0, 10).map(t => `
      <div style="border:1px solid var(--border);border-radius:8px;padding:10px 12px;background:var(--cream);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
          <div style="flex:1;min-width:0;">
            <div style="font-weight:700;font-size:12px;">${t.userName} <span style="color:var(--muted);font-weight:normal;">· ${t.userRole}</span></div>
            <div style="font-size:11px;color:var(--muted);margin-top:2px;">"${t.descricao.slice(0,120)}${t.descricao.length>120?'...':''}"</div>
          </div>
          <div style="text-align:right;font-size:10px;">
            <div style="color:var(--muted);">${new Date(t.createdAt).toLocaleString('pt-BR')}</div>
            <div style="margin-top:3px;color:${sevColors[t.severidade]?.color||'#374151'};font-weight:700;">${t.diagnostico}</div>
          </div>
        </div>
      </div>
    `).join('')}
  </div>
</div>
` : ''}
  `;
}

// ── BIND EVENTS ─────────────────────────────────────────────
export function bindAgenteTIEvents() {
  const textarea = document.getElementById('ti-desc');
  if (textarea) textarea.addEventListener('input', e => { S._tiDesc = e.target.value; });

  // Sugestoes rapidas: click no chip preenche o textarea e ja analisa
  document.querySelectorAll('[data-quick-q]').forEach(btn => {
    btn.addEventListener('click', () => {
      const pergunta = btn.getAttribute('data-quick-q') || '';
      S._tiDesc = pergunta;
      const ta = document.getElementById('ti-desc');
      if (ta) { ta.value = pergunta; ta.focus(); }
      // Dispara o analyze imediatamente
      document.getElementById('btn-ti-analyze')?.click();
    });
  });

  document.getElementById('btn-ti-analyze')?.addEventListener('click', () => {
    const desc = document.getElementById('ti-desc')?.value?.trim() || '';
    if (desc.length < 5) {
      toast('❌ Descreva a dúvida ou problema com mais detalhes (mínimo 5 caracteres)');
      return;
    }
    const diag = diagnosticar(desc);
    S._tiDesc = desc;
    S._tiDiag = diag;
    saveTicket(desc, diag);
    render();
    // Scroll suave para o resultado
    setTimeout(() => {
      const resultado = document.querySelector('.card[style*="border-left:5px solid"]:not(:first-child)');
      resultado?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  });

  document.getElementById('btn-ti-clear')?.addEventListener('click', () => {
    S._tiDesc = '';
    S._tiDiag = null;
    render();
  });

  document.getElementById('btn-ti-new')?.addEventListener('click', () => {
    S._tiDesc = '';
    S._tiDiag = null;
    render();
    setTimeout(() => document.getElementById('ti-desc')?.focus(), 100);
  });

  document.getElementById('btn-ti-reload')?.addEventListener('click', () => {
    toast('🔄 Recarregando...');
    setTimeout(() => window.location.reload(), 500);
  });

  document.getElementById('btn-ti-whatsapp')?.addEventListener('click', () => {
    const desc = S._tiDesc || '';
    const diag = S._tiDiag?.titulo || '';
    const msg = encodeURIComponent(
      `Olá! Preciso de ajuda no sistema da Floricultura Laços Eternos:\n\n` +
      `📝 Problema: ${desc}\n` +
      `🔍 Diagnóstico do Agente: ${diag}\n\n` +
      `Usuário: ${S.user?.name || ''}\n` +
      `Horário: ${new Date().toLocaleString('pt-BR')}`
    );
    // Numero da administradora (configurar)
    const numero = '5592993002433'; // Marcia
    window.open(`https://wa.me/${numero}?text=${msg}`, '_blank');
  });
}
