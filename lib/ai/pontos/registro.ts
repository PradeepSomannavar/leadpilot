/**
 * OS PONTOS DO SISTEMA QUE USAM IA — a lista única.
 *
 * ## Por que este arquivo existe
 *
 * O DeskcommCRM chama modelo de linguagem em vários lugares — quantos, quem
 * responde é `PONTOS_DE_IA.length`, não esta frase. Até aqui, QUAL modelo
 * cada um usava estava espalhado por três pilhas que não se falavam
 * (`runModelCall` com BYOK por org, `lib/ai/gateway.ts` por variável de
 * ambiente, `lib/ai/runtime/agent.ts` com um terceiro `switch`) e por sete
 * variáveis de ambiente. Não havia lugar nenhum onde a pergunta "quem usa IA
 * aqui, e com qual chave?" tivesse resposta.
 *
 * A consequência não era teórica. Três casos medidos neste repo:
 *
 *  - Um tenant com Anthropic como padrão e um agente publicado em OpenAI
 *    mandava `gpt-5-mini` para o endpoint da Anthropic; o turno inteiro morria
 *    antes de o agente responder, e a tela não mostrava nada
 *    (`lib/agent-engine/agent/aux-model-args.ts`).
 *  - A transcrição de áudio recebia a chave da Anthropic — o Whisper é da
 *    OpenAI — e recusava toda tentativa, com a chave certa no `.env`
 *    (`workers/media-derive-worker.ts`).
 *  - A descrição de imagem usa o modelo de conversa da organização; se ele não
 *    enxerga imagem, a descrição volta vazia e ninguém é avisado
 *    (`workers/media-derive-worker.ts`).
 *
 * Os três têm a mesma forma: uma escolha de modelo feita longe de quem sofre a
 * consequência, sem superfície para configurar e sem rastro para diagnosticar.
 *
 * ## O que este registro é (e o que não é)
 *
 * É a fonte de verdade de QUAIS pontos existem, o que cada um faz em português
 * de gente, e QUE CAPACIDADE o modelo escolhido precisa ter. Não é onde a
 * escolha mora: a escolha é por organização e vive no banco
 * (`ai_purpose_bindings`). Este arquivo é o catálogo contra o qual essa escolha
 * é validada.
 *
 * Ele alimenta três consumidores: a tela de provedores (`/app/ai/providers`), a
 * tela de execuções (`/app/ai/runs`) e a validação de compatibilidade que
 * impede escolher um modelo sem ferramentas para o ponto que precisa delas.
 *
 * ## A regra que o mantém honesto
 *
 * `tests/unit/pontos-de-ia-completude.test.ts` varre o código e reprova nos
 * dois sentidos: ponto que o código chama e não está aqui (ponto oculto, o
 * problema original), e ponto que está aqui e nenhum código chama (botão que
 * não controla nada, que é pior — gasta a confiança do operador numa tela que
 * mente). Ao adicionar uma chamada de modelo nova, este arquivo entra no mesmo
 * commit.
 *
 * ## Granularidade: por que um ponto por chamada, e não por grupo
 *
 * A tela agrupa por papel para não assustar quem não é engenheiro, mas o
 * registro — e o binding no banco — é por PONTO. Isso não é rigor gratuito: o
 * roteiro do produto prevê modelos locais, e um modelo local pequeno só é
 * confiável quando é especialista em uma tarefa só. Agrupar no armazenamento
 * fecharia essa porta; agrupar só na exibição a mantém aberta.
 */

/** O papel que o ponto cumpre — é como a tela agrupa, para quem não é engenheiro. */
export type PapelDeIa =
  | "atender"
  | "entender"
  | "proteger"
  | "lembrar"
  | "perceber"
  | "melhorar";

export const PAPEIS: Record<PapelDeIa, { rotulo: string; explicacao: string }> = {
  atender: {
    rotulo: "Serve the client",
    explicacao: "Write what the client reads and act in the pipeline during the conversation.",
  },
  entender: {
    rotulo: "Understand the conversation",
    explicacao: "Read what comes in and decide what it means for the business.",
  },
  proteger: {
    rotulo: "Protect the operation",
    explicacao: "Block manipulation and promises the company can't keep.",
  },
  lembrar: {
    rotulo: "Remember and search",
    explicacao: "Save what's essential from the conversation and find the right material from your business.",
  },
  perceber: {
    rotulo: "See and hear",
    explicacao: "Turn the client's audio, image, and video into text the agent understands.",
  },
  melhorar: {
    rotulo: "Improve and test",
    explicacao: "Evaluate its own performance and check that the configuration is working.",
  },
};

/**
 * O que o modelo escolhido precisa saber fazer. Campo ausente = não exige.
 *
 * É o que transforma o painel de "lista de nomes bonitos" em guarda real: o
 * catálogo da OpenRouter declara `tools` em `supported_parameters` e as
 * modalidades em `architecture.input_modalities`, então a compatibilidade é
 * checada com dado do provedor, não com uma tabela nossa que envelhece.
 */
export interface CapacidadeExigida {
  /** Chamar ferramentas. Sem isso o ponto não cria lead nem move o funil. */
  tools?: boolean;
  /** Ler imagem. */
  imagem?: boolean;
  /** Transcrever áudio. */
  audio?: boolean;
  /** É embedding, e o vetor precisa ter exatamente esta dimensão. */
  embeddingDims?: number;
}

/**
 * Onde o ponto grava telemetria hoje. `nenhum` é dívida — ver Frente 2.
 *
 * `ai_invocations` NÃO está aqui de propósito: a migration 0130 a depreciou e
 * `lib/ai/log-invocation.ts` passou a gravar em `llm_calls`. Enquanto o valor
 * existia no tipo, três pontos continuaram declarando-o e o registro — o
 * artefato que existe para responder "quem usa IA aqui, e onde isso fica
 * registrado" — apontava para uma tabela que ninguém mais escreve. Tirá-lo do
 * union é o que faz o `tsc` reprovar a volta, em vez de depender de alguém
 * reparar.
 */
export type DestinoDeTelemetria =
  | "llm_calls"
  | "ai_agent_runs"
  | "nenhum";

export interface PontoDeIa {
  /** Casa com o `purpose` passado ao seam, ou com o id do ponto fora dele. */
  id: string;
  /** Nome curto na tela. */
  rotulo: string;
  /** O que faz, para quem não é engenheiro. */
  oQueFaz: string;
  papel: PapelDeIa;
  exige: CapacidadeExigida;
  /** Arquivo que emite a chamada — auditável pelo teste de completude. */
  emissor: string;
  /**
   * O que o USUÁRIO vê quando este ponto falha. É a coluna que faz a tela de
   * execuções responder "por que falhou" a quem não lê mensagem de erro —
   * escrita em consequência de negócio, nunca em jargão.
   */
  sintomaDeFalha: string;
  /**
   * Ponto que NÃO aceita troca de modelo, com a razão por escrito. A tela
   * mostra o cadeado junto da razão: sem ela, o operador conclui que o produto
   * é limitado, em vez de entender que a troca quebraria algo em silêncio.
   */
  /**
   * Ponto que o produto resolve sozinho — a escolha do painel não se aplica.
   *
   * `usa` diz o que ele de fato chama, em par fechado: serve para o que NÃO
   * tem degrau. `escada` é o caso contrário — o ponto não tem resposta própria,
   * e o resolvedor devolve o degrau que quem chamou decidiu
   * (`entrada.transcricao`). Marcar `escada` é o que impede a tela de voltar a
   * anunciar um `whisper-1` fixo para quem transcreve pelo modelo de conversa
   * da organização (#2190).
   *
   * `opcoes`, quando presente, é o menu FECHADO de serviços entre os quais o
   * painel deixa escolher — fechado porque o ponto não fala a API de chat. Com
   * `escada`, o menu só escolhe o degrau 0 dela (ver `escada-de-transcricao.ts`);
   * a escolha grava em `ai_purpose_bindings` como qualquer outra. A PRIMEIRA
   * opção é a padrão: é nela que o painel abre quando o efetivo não casa com
   * nenhuma (`CartaoDoPonto`).
   */
  fixo?: {
    razao: string;
    usa?: { provider: string; modelId: string };
    escada?: "transcricao";
    opcoes?: readonly { provider: string; modelId: string; rotulo: string }[];
  };
  registraEm: DestinoDeTelemetria;
  /**
   * O ponto sabe ser decidido pelo Jev (`lib/ai/decisao/`), que devolve decisão
   * tipada em vez de texto. Só marque o ponto que TEM chamador do Jev:
   * `tests/unit/pontos-de-ia-decisao-rapida.test.ts` cobra os dois lados, porque
   * ponto marcado sem chamador é botão que não controla nada.
   */
  decisaoRapida?: {
    primitiva: "score" | "choice" | "noul";
    /** O que o Jev faz neste ponto, para quem não é engenheiro. Vai à tela. */
    oQueOJevFaz: string;
  };
}

/**
 * Ids dos dois pontos que gravam em `llm_calls` FORA do seam, por insert direto
 * do worker de mídia — constante, para o `purpose` gravado e o id daqui não
 * divergirem (a tela de Execuções rotula a linha pelo id). As entradas abaixo
 * seguem com o id LITERAL, porque testes ancoram o recorte do ponto nele;
 * `midia-grava-custo-em-llm-calls` confere que cada constante casa com uma entrada.
 */
export const PONTO_TRANSCRICAO_DE_AUDIO = "transcricao_de_audio";
export const PONTO_VISAO_DE_IMAGEM = "visao_de_imagem";

export const PONTOS_DE_IA: readonly PontoDeIa[] = [
  {
    id: "agent_preview",
    rotulo: "Test or review reply",
    oQueFaz: "Prepares a response using the agent's version and knowledge, without applying any changes to the client.",
    papel: "atender",
    exige: {tools:true,imagem:true},
    emissor: "lib/agent-engine/agent/inbound-turn.ts",
    sintomaDeFalha: "The test or suggestion can't prepare the response for review.",
    registraEm: "llm_calls",
  },
  // ─────────────────────────── Atender o cliente ───────────────────────────
  {
    id: "agent_turn",
    rotulo: "Respond to the client",
    oQueFaz:
      "Writes the response the client reads on WhatsApp, consulting your business material and using the CRM's tools.",
    papel: "atender",
    exige: { tools: true, imagem: true },
    emissor: "lib/agent-engine/agent/inbound-turn.ts",
    sintomaDeFalha:
      "The client sends a message and no one responds. The conversation sits stalled in the Inbox with no alert.",
    registraEm: "llm_calls",
  },
  {
    // ═══ POR QUE O FOLLOW-UP TEM PONTO PRÓPRIO, separado de `agent_turn` ═══
    //
    // O mesmo turno do agente (`executarTurnoDoAgente`, em `inbound-turn.ts`)
    // roda em dois tipos de trabalho que custam e exigem coisas diferentes:
    //
    //  - `inbound_turn` RESPONDE quem escreveu. É ali que o agente opera o CRM
    //    de verdade — move etapa, grava o pedido —, e o modelo é a
    //    personalidade dele: fica na versão publicada (`agent_turn`).
    //  - `followup_turn` RETOMA quem parou de responder — o passo de IA de um
    //    fluxo de follow-up, ou o retorno que o próprio agente combinou. Não há
    //    pergunta nova do cliente: o trabalho é quase só escrever.
    //
    // Medido numa instalação real (30/09–02/10/2026): os follow-ups eram 31%
    // do gasto do agente (162 turnos, 3,7¢ cada no modelo da versão publicada).
    // Comparados em 42 turnos reais, um modelo barato escreveu bem as retomadas
    // e NÃO operou o CRM (não moveu etapa nem guardou pedido) — então trocar o
    // modelo do agente inteiro custaria o funil. Trocar só aqui, não.
    //
    // A escolha mora no painel, mas SEM escolha nada muda: vale o modelo da
    // versão publicada, como antes deste ponto existir
    // (`PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL`, em `resolver.ts`). Exige
    // ferramentas como `agent_turn`, porque o turno é o mesmo e as ferramentas
    // do CRM continuam na mão do modelo — a catraca recusa o modelo que não as
    // sabe usar.
    id: "followup_turn",
    rotulo: "Write the follow-up",
    oQueFaz:
      "Writes the messages the agent sends on its own when the client stops replying: the AI steps of follow-up flows and the check-ins it agreed to. With nothing chosen here, it uses the model of the agent's published version.",
    papel: "atender",
    exige: { tools: true, imagem: true },
    emissor: "lib/agent-engine/agent/inbound-turn.ts",
    sintomaDeFalha:
      "The follow-up does not go out: the client who stopped replying never hears back, and the flow stays stuck on the message step.",
    registraEm: "llm_calls",
  },
  {
    id: "operator_turn",
    rotulo: "Work the pipeline",
    oQueFaz:
      "Creates the lead, moves it between stages, and records what was agreed, as the conversation happens.",
    papel: "atender",
    exige: { tools: true },
    emissor: "lib/agent-engine/agent/operator-turn.ts",
    sintomaDeFalha:
      "The client is served normally, but nothing appears in the pipeline — no lead created, no stage moved.",
    registraEm: "llm_calls",
  },
  {
    id: "automation_ai_message",
    rotulo: "Reach out to whoever filled out the form",
    oQueFaz:
      "Writes the first message to whoever just filled out a form, using the fields the person answered and the guidance you gave in the automation.",
    papel: "atender",
    // Sem tools: o texto vem e quem envia é a automação, com janela de horário
    // e opt-out. Dar `send_message` ao modelo faria dele o remetente.
    exige: {},
    emissor: "lib/agent-engine/agent/abordagem-de-formulario.ts",
    sintomaDeFalha:
      "The lead comes in through the form, the automation runs, and the outreach message is never written — the contact stays in the pipeline with no one talking to them.",
    registraEm: "llm_calls",
  },
  {
    id: "prospecting_agent_setup_chat",
    rotulo: "Build an agent by chatting",
    oQueFaz: "Chats with the administrator and prepares an agent proposal for a campaign. Creation depends on confirmation in the summary.",
    papel: "melhorar",
    exige: {},
    emissor: "lib/prospecting/agent-chat.ts",
    sintomaDeFalha: "The setup conversation shows an error and preserves what was written; no agent is created.",
    registraEm: "llm_calls",
  },
  {
    id: "draft_suggestion",
    rotulo: "Suggest a reply to the human agent",
    oQueFaz:
      "Writes a draft reply for the human agent to review before sending.",
    papel: "atender",
    exige: {},
    emissor: "lib/agent-engine/agent/draft-reply.ts",
    sintomaDeFalha:
      "The suggest-reply button doesn't return anything, and the agent writes from scratch without knowing why.",
    registraEm: "llm_calls",
  },
  {
    id: "proposal_assistant",
    rotulo: "Adjust proposal by instruction",
    oQueFaz:
      "Interprets a short request ('lower it 10% and remove hosting') and builds the changes to the commercial proposal, for a person to review before applying.",
    papel: "atender",
    exige: { tools: true },
    emissor: "lib/propostas/assistente.ts",
    sintomaDeFalha:
      "The button to adjust the proposal by instruction returns no changes, and whoever is editing has to change field by field by hand.",
    registraEm: "llm_calls",
  },
  {
    id: "proposal_fill_from_conversation",
    rotulo: "Fill in proposal from the conversation",
    oQueFaz:
      "Reads the conversation with the client and suggests values for the fields still missing in the proposal document, for a person to review and confirm field by field.",
    papel: "atender",
    exige: { tools: true },
    emissor: "lib/propostas/preencher-com-conversa.ts",
    sintomaDeFalha:
      "The 'Fill in from the conversation' button suggests nothing, and whoever reviews it fills in each field by reading the conversation manually.",
    registraEm: "llm_calls",
  },
  {
    id: "proposal_template_import",
    rotulo: "Turn the company's proposal into a template",
    oQueFaz:
      "Reads the proposal the company already uses (PDF or text) and splits it into template sections, swapping a specific client's data for fillable fields, for a person to review before saving.",
    papel: "atender",
    exige: { tools: true },
    emissor: "lib/propostas/modelos/importar.ts",
    sintomaDeFalha:
      "The button to create a template from a file returns nothing, and the person builds the template section by section by hand.",
    registraEm: "llm_calls",
  },
  {
    id: "bot_respond",
    rotulo: "Reply (legacy engine)",
    oQueFaz:
      "Response path that predates the current agent engine, kept for installations that still use it.",
    papel: "atender",
    exige: {},
    emissor: "workers/ai-response-worker.ts",
    sintomaDeFalha:
      "In installations that still depend on it, the client gets no response and the conversation doesn't move forward.",
    registraEm: "llm_calls",
  },

  // ────────────────────────── Entender a conversa ──────────────────────────
  {
    id: "intent_router",
    rotulo: "Choose which agent handles it",
    oQueFaz:
      "Reads the incoming message and decides which of your agents should take that conversation.",
    papel: "entender",
    exige: {},
    emissor: "lib/agent-engine/agent/intent-classifier.ts",
    sintomaDeFalha:
      "The conversation always lands on the same agent, or on none — as if the routers you configured didn't exist.",
    registraEm: "llm_calls",
    decisaoRapida: {
      primitiva: "choice",
      oQueOJevFaz:
        "Reads the client's last message on its own, and chooses which agent should handle it among your router's intents.",
    },
  },
  {
    id: "stage_classifier",
    rotulo: "Identify the lead's stage",
    oQueFaz:
      "Reads the conversation and suggests which pipeline stage that client is really in.",
    papel: "entender",
    exige: {},
    emissor: "lib/agent-engine/agent/stage-classifier.ts",
    sintomaDeFalha:
      "Leads stop moving through the pipeline on their own and all stay in the stage they entered in.",
    registraEm: "llm_calls",
  },
  {
    id: "case_chat",
    rotulo: "Discuss the case with the team",
    oQueFaz:
      "Answers the questions of whoever will decide a case: reads the case, what the team has already decided, and the conversation with the client, and explains in English. It never talks to the client or touches the case.",
    papel: "entender",
    // `exige: {}` porque o ponto roda SEM FERRAMENTA NENHUMA: o servidor monta o
    // contexto inteiro antes de chamar o modelo. Ferramenta de leitura
    // alcançaria outros casos e outros contatos da organização; ferramenta de
    // efeito faria a consulta virar ação. Sem exigência, qualquer modelo barato
    // serve — e a tela não recusa a escolha por falta de ferramentas.
    exige: {},
    emissor: "lib/agent-engine/agent/conversa-do-caso.ts",
    sintomaDeFalha:
      "Whoever will decide the case asks and gets no answer — they decide without context, or leave the case in the queue.",
    registraEm: "llm_calls",
  },
  {
    id: "sentiment_classify",
    rotulo: "Measure the conversation's mood",
    oQueFaz:
      "Assesses whether the client is satisfied or upset, to escalate to a human before losing the sale.",
    papel: "entender",
    exige: {},
    emissor: "workers/ai-sentiment-worker.ts",
    sintomaDeFalha:
      "An upset client no longer gets escalated to a human, and the dissatisfaction only shows up once they've already disappeared.",
    registraEm: "llm_calls",
    decisaoRapida: {
      primitiva: "score",
      oQueOJevFaz:
        "Detects, usually in under a second, whether the client is upset — and flags it to hand the conversation to a person.",
    },
  },
  {
    id: "followup_classify",
    rotulo: "Read the follow-up reply",
    // As saídas são as que a empresa criou no passo "Classificar (IA)", não uma
    // lista fixa: "aceitou, recusou ou pediu para falar depois" prometia classes
    // que o fluxo pode nem ter.
    oQueFaz:
      "Reads the client's reply to the follow-up message and says which of the outputs you created in the flow it fits — the flow continues through that output.",
    papel: "entender",
    exige: {},
    emissor: "lib/agent-engine/agent/followup-flow-classify.ts",
    sintomaDeFalha:
      "The follow-up gets stuck at the same step: the client responded, but the flow doesn't move anywhere.",
    registraEm: "llm_calls",
    decisaoRapida: {
      primitiva: "choice",
      oQueOJevFaz:
        "Reads the client's reply to the follow-up message, on its own, and says which of the outputs you created in the flow it fits.",
    },
  },
  {
    id: "followup_decide_timing",
    rotulo: "Choose the follow-up time",
    oQueFaz: "Decides the best time to pick a cooled-off conversation back up.",
    papel: "entender",
    exige: {},
    emissor: "lib/agent-engine/agent/followup-flow-classify.ts",
    sintomaDeFalha:
      "Follow-ups all go out at the same fixed time, without respecting each client's pace.",
    registraEm: "llm_calls",
  },

  {
    id: "flow_validate",
    rotulo: "Validate the flow's response",
    oQueFaz:
      "When the flow is waiting for a response, reads the client's message with the conversation's context and returns ONLY the data that should be saved — or says they didn't respond.",
    papel: "entender",
    exige: {},
    emissor: "lib/agent-engine/agent/flow-validate.ts",
    sintomaDeFalha:
      "Wrong data enters the client's record (e.g., the model saves the answer under the wrong question) or the client is left without the next question.",
    registraEm: "llm_calls",
  },
  {
    id: "conversion_value_from_conversation",
    rotulo: "Read the sale value from the conversation",
    oQueFaz:
      "When a deal that came from a Meta ad is won with no value filled in, reads the conversation and finds the value and the product sold, so the purchase can be reported to Meta. Only accepts a value that appears written in the conversation.",
    papel: "entender",
    exige: { tools: true },
    emissor: "lib/conversoes/valor-da-conversa.ts",
    sintomaDeFalha:
      "The sale that came from an ad stays pending as 'no value' in Settings › Conversions, and Meta does not receive the purchase until someone fills in the deal value.",
    registraEm: "llm_calls",
  },

  // ────────────────────────── Proteger a operação ──────────────────────────
  {
    id: "jailbreak_detect",
    rotulo: "Block manipulation attempts",
    oQueFaz:
      "Detects when someone tries to trick the agent into breaking its rules.",
    papel: "proteger",
    exige: {},
    emissor: "lib/agent-engine/guardrails/jailbreak/classifier.ts",
    sintomaDeFalha:
      "The agent starts accepting instructions from strangers and may say things on the company's behalf that you never authorized.",
    registraEm: "llm_calls",
    decisaoRapida: {
      primitiva: "choice",
      oQueOJevFaz:
        "Detects, in the client's message, who's trying to trick the agent into breaking its rules — and adds that signal to your regular AI's, without ever overriding it.",
    },
  },
  {
    id: "promise_semantic",
    rotulo: "Prevent promises that don't get kept",
    oQueFaz:
      "Checks whether the response promises a deadline, discount, or condition the company can't honor.",
    papel: "proteger",
    exige: {},
    emissor: "lib/agent-engine/guardrails/promise/semantic.ts",
    sintomaDeFalha:
      "The agent promises the client things the operation doesn't deliver, and the complaint comes later.",
    registraEm: "llm_calls",
  },

  {
    // A conferência de fato (#2231): o ponto é dela (o Jev responde por aqui, e
    // a credencial é a que resolve), não uma IA de sempre reservada — quem
    // decide é só o Jev, e sem resposta a frase segue como está (fail-open).
    id: "afirmacao_de_fato",
    rotulo: "Check factual claims in the reply",
    oQueFaz:
      "Reads the reply the assistant is about to send and checks, against the evidence consulted in this turn, whether what it says about the business is written there — or whether the material says the opposite.",
    papel: "proteger",
    exige: {},
    emissor: "lib/ai/decisao/afirmacao-de-fato.ts",
    sintomaDeFalha:
      "The agent tells the customer a time, a price or an address that isn't in any material, and the person goes to the store or the front desk for something that isn't true.",
    registraEm: "llm_calls",
    decisaoRapida: {
      primitiva: "noul",
      oQueOJevFaz:
        "Reads the reply the assistant is about to send and checks, against the evidence consulted in this turn, whether what it says about the business is written there — or whether the material says the opposite.",
    },
  },

  // ─────────────────────────── Lembrar e buscar ────────────────────────────
  {
    id: "compaction",
    rotulo: "Summarize the long conversation",
    oQueFaz:
      "Condenses a long conversation down to the essentials, so the agent doesn't lose the thread or make every response more expensive.",
    papel: "lembrar",
    exige: {},
    emissor: "lib/agent-engine/agent/compaction.ts",
    sintomaDeFalha:
      "In long conversations the agent forgets what was already agreed and starts repeating questions.",
    registraEm: "llm_calls",
  },
  {
    id: "flush",
    rotulo: "Save what was agreed",
    oQueFaz:
      "Extracts commitments, objections, and client data from the conversation before closing the conversation.",
    papel: "lembrar",
    exige: {},
    emissor: "lib/agent-engine/agent/compaction.ts",
    sintomaDeFalha:
      "What was agreed with the client doesn't get recorded, and the next conversation starts from zero.",
    registraEm: "llm_calls",
  },
  {
    id: "checkpoint",
    rotulo: "Close the conversation",
    oQueFaz:
      "Writes the closing summary of the shift, which the next conversation reads when it opens.",
    papel: "lembrar",
    exige: {},
    emissor: "lib/agent-engine/agent/inbound-turn.ts",
    sintomaDeFalha:
      "Every time a conversation resumes it feels like the first: the agent doesn't know what happened before.",
    registraEm: "llm_calls",
  },
  {
    id: "embedding_indexar",
    rotulo: "Index your material",
    oQueFaz:
      "Prepares your business documents so the agent can find them when it's time to respond.",
    papel: "lembrar",
    exige: { embeddingDims: 1536 },
    emissor: "lib/ai/embed.ts",
    fixo: {
      razao:
        "The indexed material and the search need to use exactly the same model — they're coordinates on the same map. Changing only one side doesn't throw an error: the agent simply stops finding your content, without warning. To change the model here, you need to reindex everything at once.",
    },
    sintomaDeFalha:
      "You upload a document and it never becomes ready to use; the agent responds without knowing your material.",
    // `nenhum`, e não `llm_calls`: `lib/ai/embed.ts` não chama `logInvocation`
    // nem passa pelo seam — não há uma linha de telemetria para este ponto em
    // lugar nenhum. Declarar a tabela certa seria mentir sobre uma cobertura
    // que não existe; a dívida fica visível com o nome dela.
    registraEm: "nenhum",
  },
  {
    id: "embedding_consultar",
    rotulo: "Search your material",
    oQueFaz:
      "Finds, among your documents, the passages that answer the client's question.",
    papel: "lembrar",
    exige: { embeddingDims: 1536 },
    emissor: "lib/agent-engine/edge/llm/embed.ts",
    fixo: {
      razao:
        "Needs to use the same model the material was indexed with. If it doesn't match, the search keeps working but returns wrong results — a silent failure, which is why the switch is made together with reindexing, not here.",
    },
    sintomaDeFalha:
      "The agent responds generically, ignoring what's written in your documents.",
    registraEm: "nenhum",
  },

  // ───────────────────────────── Ver e ouvir ───────────────────────────────
  {
    id: "transcricao_de_audio",
    rotulo: "Listen to the client's audio",
    oQueFaz: "Turns the audio the client sent into text the agent reads.",
    papel: "perceber",
    exige: { audio: true },
    emissor: "lib/messaging/media/transcription.ts",
    fixo: {
      razao:
        "This point has no model chosen in the panel: whoever listens to the audio is the transcription ladder, and it decides on each voice note. First this installation's service (TRANSCRIPTION_API_KEY); without it, the OpenAI key with the usual transcription model (whisper-1, or whatever TRANSCRIPTION_MODEL sets); if the organization's conversation provider is OpenRouter, OpenRouter itself transcribes with the same key; and when there's no OpenAI key at all, the organization's conversation model — as long as it declares audio capability, which is how an organization with only Gemini transcribes. Without any of the four, the audio doesn't become text, and the reason appears here. That's why pinning a provider here would erase the next steps. The only choice is to use ElevenLabs (Scribe) before all of them, with the organization's ElevenLabs key; without that key, the order above applies.",
      // ⚠️ POR QUE NÃO HÁ MAIS um par fixo (provider "openai" + "whisper-1")
      // neste ponto (#2190): o objeto `fixo` vive sem o campo que declarava
      // esse par.
      //
      // Depois da #2189 quem ouve o áudio é a ESCADA
      // (`lib/messaging/media/escada-de-transcricao.ts`), e a organização SEM
      // chave OpenAI transcreve pelo próprio modelo de conversa. O par fixo
      // continuava anunciando `whisper-1` — e o texto ao lado dizendo "exige
      // uma chave desse serviço" —, ou seja, a tela apontava um caminho que
      // ninguém vai usar para uma organização que já está ouvindo o áudio. Dois
      // caminhos anunciados para o mesmo áudio.
      //
      // O anúncio certo não cabe num literal: depende de quem chamou. Por isso
      // o ponto declara `escada: "transcricao"` e o resolvedor devolve o que a
      // escada decidiu (`entrada.transcricao`); quem roda a escada é a rota do
      // painel, com a MESMA `decidirTranscricao` do worker. A régua em
      // `tests/unit/a-tela-e-o-motor-concordam-sobre-imagem.test.ts` compara os
      // dois lados e reprova a volta de um provider fixo.
      escada: "transcricao",
      // O menu é a única escolha que a escada aceita de fora: o ElevenLabs
      // (Scribe) é o degrau 0 dela, e só vale quando escolhido aqui — ter a
      // chave do ElevenLabs para a VOZ do agente não é escolher transcrever com
      // ele. "Automático" é a escada sem o degrau 0; o par openai/whisper-1 é só
      // a etiqueta gravada dessa escolha, porque não há como apagar um binding
      // pela tela. Nenhum dos dois é OpenAI-compatível com o outro: o Scribe
      // mora em `transcription-elevenlabs.ts` (`/v1/speech-to-text`, `xi-api-key`).
      opcoes: [
        { provider: "openai", modelId: "whisper-1", rotulo: "Automatic" },
        { provider: "elevenlabs", modelId: "scribe_v1", rotulo: "ElevenLabs (Scribe)" },
      ],
    },
    sintomaDeFalha:
      "The client sends audio and the agent responds as if it had received nothing.",
    registraEm: "llm_calls",
  },
  {
    id: "visao_de_imagem",
    rotulo: "See the client's image",
    oQueFaz:
      "Describes the photo, screenshot, or receipt the client sent, so the agent knows what it's about.",
    papel: "perceber",
    exige: { imagem: true },
    emissor: "workers/media-derive-worker.ts",
    sintomaDeFalha:
      "The client sends a photo of the product or a receipt and the agent acts as if the image didn't exist.",
    registraEm: "llm_calls",
  },
  {
    id: "sintese_de_voz",
    rotulo: "Reply to the customer by speaking",
    oQueFaz:
      "Turns the agent's reply into a voice note, in the organizations and versions that turned on this option.",
    papel: "atender",
    exige: {},
    emissor: "lib/agent-engine/edge/crm/send-message.ts",
    fixo: {
      razao:
        "Uses ElevenLabs — it isn't a conversation model, and today there's no second synthesis service to choose between.",
      usa: { provider: "elevenlabs", modelId: "eleven_multilingual_v2" },
    },
    sintomaDeFalha:
      "The organization turned on voice replies and the agent keeps replying only in text.",
    registraEm: "llm_calls",
  },

  // ────────────────────────── Melhorar e testar ────────────────────────────
  {
    id: "flywheel_judge",
    rotulo: "Evaluate its own conversations",
    oQueFaz:
      "Reviews conversations already completed and judges which ones were good, so the agent can learn from them.",
    papel: "melhorar",
    exige: {},
    emissor: "lib/agent-engine/flywheel/live.ts",
    sintomaDeFalha:
      "The Proposals screen stops suggesting improvements, and the agent's performance plateaus.",
    registraEm: "llm_calls",
  },
  {
    id: "flywheel_distiller",
    rotulo: "Extract the lesson",
    oQueFaz:
      "Turns good conversations into practical guidance for the agent to apply in the next ones.",
    papel: "melhorar",
    exige: {},
    emissor: "lib/agent-engine/flywheel/live.ts",
    sintomaDeFalha:
      "Identified improvements never become instructions, and the same win has to be rediscovered every time.",
    registraEm: "llm_calls",
  },
  {
    id: "connection_test",
    rotulo: "Test the connection with the provider",
    oQueFaz:
      "Makes a real call to the provider to confirm that the chosen key and model work.",
    papel: "melhorar",
    exige: {},
    emissor: "lib/agent-engine/edge/llm/test-model.ts",
    sintomaDeFalha:
      "The test button never finishes, and you're left not knowing whether the configuration works before going live.",
    registraEm: "llm_calls",
  },
  {
    id: "teste_de_agente",
    rotulo: "Rehearse the agent before publishing",
    oQueFaz:
      "Runs the agent against a mock conversation, so you can see how it would respond without talking to a real client.",
    papel: "melhorar",
    exige: { tools: true },
    emissor: "lib/ai/runtime/agent.ts",
    fixo: {
      razao:
        "Uses the model from the agent version you're rehearsing — and that's exactly what makes the rehearsal worthwhile. If this point had its own model, you'd be testing a different configuration from the one you're about to publish, and the rehearsal would stop predicting real behavior. To change the model, change it in the agent version.",
    },
    sintomaDeFalha:
      "The agent rehearsal doesn't return a response, and you have to publish blind to find out if it turned out well.",
    registraEm: "ai_agent_runs",
  },
  {
    id: "contagem_de_tokens",
    rotulo: "Measure the context size",
    oQueFaz:
      "Calculates how much of the model's limit the conversation is already using, to decide when to summarize.",
    papel: "melhorar",
    exige: {},
    emissor: "lib/agent-engine/edge/llm/count-tokens.ts",
    fixo: {
      razao:
        "Each model family counts text size its own way, so the measurement needs to come from the same provider as the model in use — it isn't a separate choice.",
    },
    sintomaDeFalha:
      "The system gets the timing wrong for summarizing the conversation: it summarizes too early and loses context, or too late and the response gets rejected.",
    registraEm: "nenhum",
  },
] as const;

/** Índice por id, para quem resolve um binding. */
export const PONTO_POR_ID: ReadonlyMap<string, PontoDeIa> = new Map(
  PONTOS_DE_IA.map((p) => [p.id, p]),
);

/**
 * Os pontos agrupados como a tela mostra. A ordem dentro de cada papel é a de
 * declaração, que já está escrita na ordem em que o operador pensa (o que o
 * cliente vê primeiro, depois o que sustenta aquilo).
 */
export function pontosPorPapel(): Record<PapelDeIa, PontoDeIa[]> {
  const vazio = Object.fromEntries(
    Object.keys(PAPEIS).map((k) => [k, [] as PontoDeIa[]]),
  ) as Record<PapelDeIa, PontoDeIa[]>;

  for (const ponto of PONTOS_DE_IA) vazio[ponto.papel].push(ponto);
  return vazio;
}

/** Os pontos que aceitam troca de modelo — os únicos que a tela deixa editar. */
export function pontosConfiguraveis(): PontoDeIa[] {
  return PONTOS_DE_IA.filter((p) => p.fixo === undefined);
}
