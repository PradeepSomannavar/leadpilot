/**
 * A CÓPIA QUE O TITULAR RECEBE — o `data.json` que vai por link no e-mail de
 * acesso, no Brasil e fora dele (doc 103, resposta A; Portugal desde o #2354).
 *
 * O coletor (`collectExportData`) monta o payload INTEIRO, e é dele que sai o
 * PDF — que não muda com isto. O arquivo entregue é esta projeção: o mesmo
 * payload sem o que é da EQUIPE e não do titular. Três categorias saem, e só
 * elas; cada linha abaixo diz por quê.
 *
 * 1. Chave de banco (`id` e `*_id` de cada linha). Não identifica nada para quem
 *    lê, e é o mapa interno do sistema. Ficam: `external_id` do pedido (o número
 *    que a loja mostrou ao cliente) e o envelope — `request_id` é o protocolo do
 *    pedido dele (o e-mail cita o começo) e `organization_id` é o "ID interno"
 *    que o PDF já imprime para o suporte.
 * 2. Nota da equipe e dado de funcionário: o texto que a equipe escreveu PARA a
 *    equipe, e o nome ou telefone de quem trabalha lá (dado de terceiro).
 * 3. Encanamento: estado de sincronização, código de motor, erro interno,
 *    contagem de reenvio — metadado que não diz nada sobre a pessoa.
 *
 * Duas decisões do doc 110 (o dono respondeu "1A, 2A, 3A"):
 *
 * - 1A: das ações da IA (`ai_agent_runs`) fica a LISTA do que ela fez — o nome
 *   de cada ação e quando rodou — e sai o que ela digitou em cada uma. O que
 *   ela digitou ao chamar um atendente sai também da passagem que essa chamada
 *   grava (`ORIGENS_DIGITADAS_PELA_IA`), e o que ela digitou no caso — ao
 *   abri-lo (`TEXTO_DA_IA_NO_CASO`) e nas notas e no encerramento
 *   (`ATORES_DO_CASO_QUE_ESCREVEM_PARA_A_EQUIPE`). O termo
 *   de uma busca de contato pode ser o nome ou o telefone de OUTRO cliente
 *   (`lib/mcp/tools/contacts.ts`), e a razão de chamar um atendente
 *   (`lib/mcp/tools/handoff.ts`) é texto escrito PARA a equipe. A régua: texto
 *   escrito para a equipe por quem pode ser a IA ou uma integração (autoria
 *   desconhecida) sai; a opinião de uma PESSOA da equipe segue a 3A. Por lista de
 *   permissão, não de proibição: ação nova da IA nasce sem argumento no
 *   arquivo. Revê o #1965 só nesse ponto. Vale para todo país.
 * - 3A: em Portugal, as seis notas que a equipe escreve SOBRE o titular voltam
 *   ao arquivo, com o texto e a data e sem o nome de quem escreveu
 *   (`NOTAS_SOBRE_O_TITULAR`). Pelo RGPD a opinião registrada sobre a pessoa é
 *   dado dela (TJUE, Nowak, 2017), e o art. 15.º, n.º 4 só autoriza proteger
 *   OUTRAS pessoas — o funcionário, não o texto. O Brasil segue sem elas
 *   (doc 103, A). Leitura do mantenedor, não parecer jurídico.
 *
 * TODA seção do payload está classificada em `O_QUE_FICA` ou em
 * `SECOES_DA_EQUIPE`, com o motivo: o `satisfies` faz uma seção nova no
 * `ExportPayload` não compilar até alguém decidir se ela vai ao titular, e
 * `tests/unit/lgpd-copia-do-titular.test.ts` cobra o mesmo do payload que o
 * coletor devolve.
 *
 * Saem campos inteiros, nunca trechos de texto: o que fica, fica como foi
 * coletado. Campo que o PDF já imprime NÃO entra nesta lista (`appointments.notes`,
 * `reply_drafts.feedback`): o PDF não muda, e tirar do arquivo o que o relatório
 * entrega não protegeria nada.
 */
import type { OrigemDaPassagem } from "@/lib/escalacao/passagem";
import type { ExportPayload } from "@/lib/lgpd/export-collector";

/** Seções que não vão no arquivo. */
export const SECOES_DA_EQUIPE = {
  conversation_notes:
    "internal note: what the team noted for the team in the conversation, with the name of whoever wrote it and the attachment's path in storage (in Portugal, the text and the date come back: `NOTAS_SOBRE_O_TITULAR`)",
  case_chat_messages: "the team's internal conversation with the AI about the case",
  appointment_notices:
    "Hub notification TO the team about the appointment (record outcome, review recovery): an internal task, not their data",
} as const satisfies Partial<Record<keyof ExportPayload, string>>;

/**
 * As seções que vão ao titular, e por quê. Seção com campos em
 * `CAMPOS_DA_EQUIPE` vai sem eles.
 */
export const O_QUE_FICA = {
  request_id: "their request's reference number (the email quotes the beginning)",
  organization_id: "the \"internal ID\" the PDF already prints for support",
  organization_legal_name: "the controller: whoever is responsible for the data",
  organization_display_name: "the name the controller presents itself to them with",
  dpo_email: "the officer they contact",
  lei_citada: "the law that grounds the reply",
  lei_rotulo: "that law's label in their country",
  papel_controlador:
    "what the document calls whoever is responsible for the data in their country (issue #2344)",
  papel_encarregado:
    "what the document calls their contact for data requests in their country (issue #2344)",
  fuso: "the time zone of the document's dates",
  art15: "the information under Art. 15 of the GDPR owed to them",
  messages_completas: "all their messages, without the cut at 100 (doc 110, 2A: also in Brazil)",
  secoes_no_limite: "the caveat that there may be more records than those delivered",
  documento_rotulo: "the name of their document in the country (\"CPF\")",
  generated_at: "when the copy was generated",
  no_local_footprint: "whether or not the installation has data about them",
  contact: "their profile, including custom fields and the ad origin",
  consents: "the consents they gave or denied",
  conversations: "their conversations: channel, status and dates",
  messages_count_total: "quantas mensagens ele trocou",
  messages_recent: "their 100 most recent messages",
  leads: "the opportunities open for them: title, status and value",
  honorarios_contratos: "their fee contract (without the firm's internal split)",
  honorarios_parcelas: "the installments they pay",
  cadencias_inscricoes: "the email sequences they were enrolled in, open authorization and unsubscribe",
  cadencias_eventos: "the sends, opens and stops recorded about them, without the provider's internal metadata",
  lead_field_proposals:
    "the fields the AI read in a document of their deal and proposed for the card (the document and the values stay in the attachment)",
  orders: "their orders at the store",
  activities: "what was recorded about them and when",
  checkpoints: "the summary the machine made of the conversation with them (LGPD art. 20)",
  mcp_pedidos_de_acesso: "the authorization links generated for them to access external systems, and when they were used",
  mcp_acessos: "the external systems they authorized the agent to access, with the scopes and dates (never the token)",
  appointments: "their appointments, with the meeting link and the note the PDF already prints",
  calendar_waitlist:
    "their enrollment on the slot waiting list: the service, the windows they asked for, the urgency, the offer they received and the front desk note that anonymization erases (section only in data.json, like `activities`)",
  sales: "their purchases and why they were canceled or reversed",
  proposals: "the commercial proposals sent to them",
  tasks: "what was agreed to do for them",
  scheduled_messages: "the messages scheduled for them: the text, the time and whether they went out",
  webhook_captures:
    "what they sent in a form, with the IP and browser they sent it from: their data, origin of the contact (art. 19, II)",
  audit_log_extract: "the record of who accessed and changed their data (the PDF already delivers it)",
  meeting_deliveries: "the sending of the meeting link to them, and what state it ended up in",
  voice_calls: "their voice calls: number, duration and how they ended",
  prospecting_candidates:
    "the public data about their business that started the outreach (data origin, art. 19, II)",
  meta_ctwa_click_dispatches:
    "their clicks on ads that opened a conversation, when they were received and the result of sending them to the platform",
  cases:
    "that their conversation stopped and went to the team: when, through which path and how it ended (the text the AI typed when opening it is left out: `CAMPOS_DA_EQUIPE`)",
  case_events:
    "their case's timeline: each step, when, and what they provided (without the text written for the team)",
  demandas: "their request: status, whether the AI or a person handles it, next step and outcome",
  passagens:
    "the handoff of their conversation to a person: the reason, when, whether they were told, their last words and — when it wasn't the AI that typed it — the request in one line",
  avisos_de_caso: "that the team was notified of their case, and when",
  campaign_recipients: "the campaign messages they received, and why they were or weren't included",
  campaign_suppressions: "their exclusion from campaigns",
  channel_session_groups: "the WhatsApp groups linked to them",
  group_messages_authored: "what they wrote in groups",
  conversation_drafts: "the text written TO them by another system",
  contact_field_proposals: "their data the AI heard in the conversation and proposed to save, and what was decided",
  lead_attachments: "the documents attached to their deals: name, type, size and date (the file doesn't go in the report)",
  lead_notes: "the memory the AI keeps about them (LGPD art. 20)",
  ai_agent_runs:
    "what the AI did in the conversation with them and when: the name of each action, without what it typed (#1965, revised in doc 110, 1A)",
  lead_state: "their next step and qualification, by machine (LGPD art. 20)",
  b2b: "the person their profile points to, the links to companies and the spreadsheet rows about them",
  reply_drafts: "the replies suggested to them and the review (the PDF already delivers it)",
} as const;

/** Toda seção do payload decidida: a que falta não compila. */
const _todaSecaoDecidida = { ...O_QUE_FICA, ...SECOES_DA_EQUIPE } satisfies Record<keyof ExportPayload, string>;
void _todaSecaoDecidida;

/**
 * O título, o resumo e o bloqueio do caso são digitados por quem ABRE o caso, e
 * só a IA abre (`openCase`, `lib/agent-engine/agent/human-cases.ts`): pela
 * ferramenta dela, ou pelo sistema no fail-safe, em que o resumo é a mensagem
 * que ela tentou mandar e foi barrada. É texto da IA para a fila da equipe —
 * a mesma régua de `ORIGENS_DIGITADAS_PELA_IA` (doc 110, 1A). Vale para todo
 * país: a 3A devolve a opinião de uma PESSOA da equipe, não o texto da IA.
 */
const TEXTO_DA_IA_NO_CASO =
  "what the AI (or the system, in the fail-safe) typed when opening the case, for the team's queue (doc 110, 1A)";

/** Campos que saem de cada linha da seção (ou do objeto, quando a seção é um só). */
export const CAMPOS_DA_EQUIPE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  honorarios_contratos: {
    repasse_advogado_pct: "how much the firm passes on to the lawyer: internal split, not their data",
  },
  meeting_deliveries: { run_after: "when the internal queue will try again" },
  activities: { source_module: "telemetry: which system module recorded the activity" },
  appointments: {
    google_base_projection: "Google Calendar sync state",
    google_conflict: "Google Calendar sync state",
    google_pending_write: "Google Calendar sync state",
    meeting_state: "internal state of the meeting link creation (the link itself stays)",
  },
  case_events: {
    metadata: "case engine metadata: stores the (masked) phone of the notified on-call person and internal keys",
  },
  cases: {
    title: TEXTO_DA_IA_NO_CASO,
    summary: TEXTO_DA_IA_NO_CASO,
    blocker: TEXTO_DA_IA_NO_CASO,
  },
  demandas: {
    assunto:
      "only filled in on requests created from the old case queue (migration 0280, R1), and it's a copy of the case's `title`: it would leave through one door and come back through this one",
  },
  passagens: {
    motor: "which of the system's two engines handed over the conversation",
    origem: "the code path the handoff came in through (the reason, `motivo_codigo`, stays)",
    body:
      "the narrative put together FOR whoever will serve them (`montarBriefingDaPassagem`): it repeats the free text of whoever handed over — the AI's `por_que`, `cliente_quer` and `o_que_tentei` (doc 110, 1A) and the reason of whoever escalated — and the rest already goes in `title`, `notes`, `tentativas` and `motivo_codigo`",
  },
  avisos_de_caso: {
    destino_mascarado: "phone, even masked, of the notified EMPLOYEE: third-party data",
    erro_codigo: "error code of the team notification delivery",
    tentativas: "team notification resend count",
  },
  prospecting_candidates: { error: "internal error message of the outreach" },
  "b2b.linhas_importadas": { error: "internal error of the spreadsheet import" },
};

/**
 * As notas que a equipe escreve SOBRE o titular (doc 110, 3A). Saem no Brasil
 * (doc 103, A); em Portugal ficam — ver o cabeçalho. Além destes campos, são
 * notas sobre ele a seção `conversation_notes` (em Portugal só `body` e
 * `created_at`) e o `body` de `case_events` com ator humano. O `body` com ator
 * `agent` não é nota de pessoa: sai em todo país (`ATORES_DO_CASO_QUE_ESCREVEM_PARA_A_EQUIPE`).
 */
export const NOTAS_SOBRE_O_TITULAR: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  sales: { notes: "note the agent wrote on the tab" },
  "b2b.pessoa": { notes: "team note about the person in the company base" },
  "b2b.vinculos": { notes: "team note about the link to the company" },
  contact_field_proposals: { motivo_recusa: "why the team declined the proposal to save their data" },
  passagens: {
    content:
      "the reason the team member wrote when escalating the case (origin `caso_escalado`). In the other origins it's left out in every country: see `ORIGENS_DIGITADAS_PELA_IA`",
  },
};

/**
 * Os países em que as notas sobre o titular vão no arquivo (doc 110, 3A). O
 * dono decidiu Portugal; país novo entra aqui por decisão, não por herança.
 */
const PAISES_QUE_RECEBEM_AS_NOTAS = new Set(["PT"]);

/**
 * A origem em que a LINHA garante que o `content` foi escrito por uma pessoa da
 * equipe (`app/api/v1/ai/cases/[id]/reply`). Não é a única em que uma pessoa
 * pode ter escrito: ver `ORIGENS_DIGITADAS_PELA_IA`.
 */
const ORIGEM_ESCRITA_PELA_EQUIPE: OrigemDaPassagem = "caso_escalado";

/**
 * As origens em que o texto livre da passagem — `title` (o `cliente_quer`),
 * `tentativas` (o `o_que_tentei`) e `content` (o `por_que`/`reason`) — foi
 * digitado por quem chamou a ferramenta de atendente, e não montado pelo
 * sistema (`montarBriefingDaPassagem`). Esse texto sai em todo país (doc 110,
 * 1A: "a razão, o que a IA já tentou e o que o cliente quer").
 *
 * - `ferramenta_do_modelo`: a IA nativa (`lib/agent-engine/agent/human-handoff.ts`).
 * - `mcp_externo`: quem chamou `crm_request_human_handoff` (`lib/mcp/tools/handoff.ts`)
 *   com um token — um agente de IA, uma integração OU uma pessoa com token
 *   próprio. A linha NÃO guarda o ator (0291 não tem coluna para isso), então a
 *   autoria aqui é DESCONHECIDA e a regra é a conservadora: sai, inclusive em
 *   Portugal, onde o `content` de uma pessoa voltaria pela 3A. Limite
 *   conhecido: a razão que uma pessoa escreveu por MCP não volta em Portugal.
 *   Para devolvê-la, a passagem precisa gravar o tipo do ator.
 *
 * Nas outras origens `tentativas` é sempre vazio e `title` é a leitura do
 * checkpoint, que o arquivo já entrega em `checkpoints`.
 */
const ORIGENS_DIGITADAS_PELA_IA: ReadonlySet<string> = new Set<OrigemDaPassagem>([
  "ferramenta_do_modelo",
  "mcp_externo",
]);

/**
 * O `body` de evento de caso com estes atores é texto escrito PARA a equipe por
 * quem não se sabe se é IA ou pessoa, e sai em todo país (doc 110, 1A) — a
 * mesma régua de `ORIGENS_DIGITADAS_PELA_IA`. Hoje só `agent_noted` tem `body`
 * com ator `agent`: a nota de `crm_add_case_note` e a de encerramento de
 * `crm_close_human_case` (`lib/mcp/tools/escalacao.ts`), chamadas com token —
 * IA, integração ou pessoa, a linha não diz qual. As duas ferramentas pedem o
 * texto "para o próximo atendente".
 *
 * Ficam: `human` segue a 3A (nota de pessoa sobre ele: Portugal sim, Brasil
 * não); `lead` é o que ele informou (`provideCaseUpdate`); `system` não grava
 * `body`.
 */
const ATORES_DO_CASO_QUE_ESCREVEM_PARA_A_EQUIPE = new Set(["agent"]);

/** As chaves de banco que ficam, e por quê — ver o item 1 do cabeçalho. */
const CHAVES_QUE_FICAM = new Set(["external_id"]);

const ehChaveDeBanco = (campo: string) =>
  !CHAVES_QUE_FICAM.has(campo) && (campo === "id" || campo.endsWith("_id"));

type Objeto = Record<string, unknown>;

const ehObjeto = (v: unknown): v is Objeto => typeof v === "object" && v !== null && !Array.isArray(v);

/** As linhas de uma seção: os itens da lista, ou o próprio objeto. */
const linhasDe = (v: unknown): Objeto[] =>
  Array.isArray(v) ? v.filter(ehObjeto) : ehObjeto(v) ? [v] : [];

/**
 * As ações da IA sem o que ela digitou (doc 110, 1A): da forma de
 * `toolCallsParaOTitular` (passo → chamadas → args) ficam só `step`,
 * `tool_name` e `redacted`, por LISTA DE PERMISSÃO — campo novo não passa.
 */
function soOQueAIaFez(toolCalls: unknown): unknown[] {
  return linhasDe(toolCalls).map((passo) => ({
    ...(passo.step !== undefined ? { step: passo.step } : {}),
    ...(typeof passo.tool_name === "string" ? { tool_name: passo.tool_name } : {}),
    ...(passo.redacted === true ? { redacted: true } : {}),
    tool_calls: linhasDe(passo.tool_calls).map((c) => ({
      tool_name: typeof c.tool_name === "string" ? c.tool_name : "unknown",
    })),
  }));
}

// ---------------------------------------------------------------------------
// A projeção — linha a linha, sem cópia profunda do payload (#2576)
// ---------------------------------------------------------------------------

/**
 * O país decidido UMA vez na entrada: daí para baixo a projeção inteira depende
 * só deste objeto, e é o mesmo objeto que o escritor em partes usa — não existe
 * uma regra para a cópia em objeto e outra para o arquivo em stream.
 */
interface Projecao {
  /** Doc 110, 3A: as seis notas da equipe sobre ele voltam em Portugal. */
  recebeAsNotas: boolean;
}

const projecaoDe = (pais: string): Projecao => ({
  recebeAsNotas: PAISES_QUE_RECEBEM_AS_NOTAS.has(pais),
});

/**
 * As chaves que saem de UMA linha. Aqui só há DELEÇÃO (mais o `tool_calls` das
 * ações da IA, que `projetaLinha` reescreve) — e é isto que a cópia profunda de
 * antes tornava necessária: apagar no payload exigia primeiro copiá-lo. A lista
 * do que sai cabe numa linha, então o payload não precisa ser copiado para
 * alguém descobrir o que sobra (#2576).
 */
function chavesQueSaoDaLinha(secao: string, linha: Objeto, p: Projecao): Set<string> {
  const saida = new Set<string>();
  const campos = CAMPOS_DA_EQUIPE[secao];
  if (campos) for (const campo of Object.keys(campos)) saida.add(campo);
  if (!p.recebeAsNotas) {
    const notas = NOTAS_SOBRE_O_TITULAR[secao];
    if (notas) for (const campo of Object.keys(notas)) saida.add(campo);
  }
  if (secao === "passagens") {
    // Antes de `origem` sair (doc 110, 1A): sem ele a régua não sabe mais quem
    // digitou, e a ordem das duas decisões é a do cabeçalho — a de 1A primeiro.
    if (linha.origem !== ORIGEM_ESCRITA_PELA_EQUIPE) saida.add("content");
    if (ORIGENS_DIGITADAS_PELA_IA.has(String(linha.origem))) {
      saida.add("title");
      saida.add("tentativas");
    }
  }
  if (secao === "case_events") {
    const ator = String(linha.actor_kind);
    if (ATORES_DO_CASO_QUE_ESCREVEM_PARA_A_EQUIPE.has(ator) || (!p.recebeAsNotas && ator === "human")) {
      saida.add("body");
    }
  }
  for (const campo of Object.keys(linha)) if (ehChaveDeBanco(campo)) saida.add(campo);
  return saida;
}

/**
 * Uma linha projetada, num objeto NOVO — a linha de origem nunca é mutada, e o
 * PDF segue desenhado do payload inteiro. A chave de banco sai do NÍVEL DA
 * LINHA: dentro de um `jsonb` do titular (campos personalizados, origem do
 * anúncio) um `pedido_id` é dado dele, e fica.
 */
function projetaLinha(secao: string, linha: Objeto, p: Projecao): Objeto {
  const fora = chavesQueSaoDaLinha(secao, linha, p);
  const projetada: Objeto = {};
  for (const campo of Object.keys(linha)) if (!fora.has(campo)) projetada[campo] = linha[campo];
  // Reatribuição na chave JÁ EXISTENTE não muda a posição dela no objeto — é a
  // mesma ordem que `run.tool_calls = soOQueAIaFez(...)` dava na cópia de antes.
  if (secao === "ai_agent_runs") projetada.tool_calls = soOQueAIaFez(linha.tool_calls);
  return projetada;
}

/** Em Portugal a seção de notas volta com SÓ o texto e a data (doc 110, 3A). */
function linhaDoTitulo(secao: string, linha: Objeto, p: Projecao): Objeto {
  if (secao !== "conversation_notes" || !p.recebeAsNotas) return linha;
  // O anexo fica fora: o arquivo levaria o caminho interno no armazenamento e o
  // nome de quem escreveu (art. 15.º, n.º 4: protege OUTRAS pessoas).
  return { body: linha.body, created_at: linha.created_at };
}

/**
 * Uma seção projetada. `contact` e `art15` são objetos (e viram uma "linha"
 * para a régua de chave de banco, como na cópia de antes); `b2b` é a única que
 * agrupa outras — cada bloco dela tem as suas linhas, com o caminho completo
 * (`b2b.pessoa`), que é como `CAMPOS_DA_EQUIPE` e `NOTAS_SOBRE_O_TITULAR`
 * nomeiam os campos dela.
 */
function projetaSecao(secao: string, valor: unknown, p: Projecao): unknown {
  if (Array.isArray(valor)) {
    const projetadas: unknown[] = [];
    for (let i = 0; i < valor.length; i++) {
      const item = valor[i];
      // O que não é objeto não tem chave de banco a tirar; `undefined` de array
      // é `null` no JSON, como deixava a cópia profunda de antes (`stringify`
      // seguido de `parse`).
      projetadas.push(ehObjeto(item) ? projetaLinha(secao, linhaDoTitulo(secao, item, p), p) : (item ?? null));
    }
    return projetadas;
  }
  if (secao === "b2b" && ehObjeto(valor)) {
    const agrupada: Objeto = {};
    for (const [chave, bloco] of Object.entries(valor)) {
      if (bloco === undefined) continue;
      agrupada[chave] = projetaSecao(`b2b.${chave}`, bloco, p);
    }
    return agrupada;
  }
  return ehObjeto(valor) ? projetaLinha(secao, valor, p) : valor;
}

/**
 * As seções do arquivo, na ordem em que saem: o payload, menos o que é da
 * equipe. `conversation_notes` é deixada de fora do laço e reescrita NO FIM em
 * Portugal — a mesma ordem que o `delete` + reatribuição de antes dava ao
 * arquivo (apagar e repor move a chave para o final).
 *
 * Seção com valor `undefined` não vira chave: é o que o `JSON.parse(
 * JSON.stringify())` de antes descartava, e o arquivo não pode mudar por isto.
 */
function* planoDeSecoes(data: ExportPayload, pais: string): Generator<[string, unknown]> {
  const daEquipe = new Set(Object.keys(SECOES_DA_EQUIPE));
  for (const [secao, valor] of Object.entries(data)) {
    if (valor === undefined || typeof valor === "function") continue;
    if (secao === "conversation_notes" || daEquipe.has(secao)) continue;
    yield [secao, valor];
  }
  if (PAISES_QUE_RECEBEM_AS_NOTAS.has(pais) && data.conversation_notes !== undefined) {
    yield ["conversation_notes", data.conversation_notes];
  }
}

/**
 * O `data.json` do titular, para o país da organização (`perfil.codigo`, a
 * mesma leitura única do worker). Não altera `data` — o PDF é desenhado a
 * partir dele. O que era copiar o payload inteiro (`stringify` seguido de
 * `parse`) e apagar em cima da cópia virou a projeção acima, linha a linha: o
 * mesmo resultado, sem uma segunda cópia do payload em memória (#2576).
 *
 * No caso, o `body` de evento com ator humano (`human_replied`) é a nota de
 * quem resolveu, o motivo de quem escalou ou o pedido de quem precisou de mais
 * informação (`lib/agent-engine/agent/human-cases.ts`): nota da equipe sobre
 * ele, que segue `NOTAS_SOBRE_O_TITULAR`. O `body` de ator `agent` sai em todo
 * país (`ATORES_DO_CASO_QUE_ESCREVEM_PARA_A_EQUIPE`); o que ele informou fica.
 */
export function copiaDoTitular(data: ExportPayload, pais: string): Objeto {
  const p = projecaoDe(pais);
  const copia: Objeto = {};
  for (const [secao, valor] of planoDeSecoes(data, pais)) copia[secao] = projetaSecao(secao, valor, p);
  return copia;
}

// ---------------------------------------------------------------------------
// O arquivo em partes — o mesmo resultado, escrito sem materializar
// ---------------------------------------------------------------------------

const INDENTE = "  ";

const temJson = (valor: unknown): valor is { toJSON: () => unknown } =>
  typeof valor === "object" &&
  valor !== null &&
  typeof (valor as { toJSON?: unknown }).toJSON === "function";

/**
 * `JSON.stringify(valor, null, 2)` de UM valor, com o recuo do nível em que ele
 * vai dentro do documento — a regra é a do `JSON.stringify`, porque a escrita em
 * partes tem de produzir byte a byte o mesmo arquivo que ele produzia.
 */
function escrito(valor: unknown, nivel: number): string {
  const v = temJson(valor) ? valor.toJSON() : valor;
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "bigint") throw new TypeError("Do not know how to serialize a BigInt");
  // função e símbolo: fora de objeto nem entram no JSON, de array viram null.
  if (typeof v !== "object") return "null";
  const recuo = INDENTE.repeat(nivel);
  const filho = INDENTE.repeat(nivel + 1);
  if (Array.isArray(v)) {
    // Índice, e não `map`: array com buraco tem de virar `null`, como no de antes.
    if (v.length === 0) return "[]";
    const itens: string[] = [];
    for (let i = 0; i < v.length; i++) itens.push(filho + escrito(v[i], nivel + 1));
    return `[\n${itens.join(",\n")}\n${recuo}]`;
  }
  const campos: string[] = [];
  for (const [chave, bruto] of Object.entries(v)) {
    const campo = temJson(bruto) ? bruto.toJSON() : bruto;
    if (campo === undefined || typeof campo === "function" || typeof campo === "symbol") continue;
    campos.push(filho + JSON.stringify(chave) + ": " + escrito(campo, nivel + 1));
  }
  if (campos.length === 0) return "{}";
  return `{\n${campos.join(",\n")}\n${recuo}}`;
}

/**
 * Uma seção inteira, em partes. As LISTAS são o que importa: cada linha vira um
 * `yield` dela mesma, então o maior pedaço que existe de uma vez é uma linha —
 * e não a seção, nem o arquivo (`messages_completas` tem linhas de mais para
 * caber em memória como texto, #2576).
 */
function* escreveSecao(secao: string, valor: unknown, nivel: number, p: Projecao): Generator<string> {
  if (Array.isArray(valor)) {
    if (valor.length === 0) {
      yield "[]";
      return;
    }
    yield "[\n";
    const filho = INDENTE.repeat(nivel + 1);
    for (let i = 0; i < valor.length; i++) {
      if (i > 0) yield ",\n";
      yield filho;
      const item = valor[i];
      yield escrito(
        ehObjeto(item) ? projetaLinha(secao, linhaDoTitulo(secao, item, p), p) : (item ?? null),
        nivel + 1,
      );
    }
    yield `\n${INDENTE.repeat(nivel)}]`;
    return;
  }
  yield escrito(projetaSecao(secao, valor, p), nivel);
}

/**
 * O `data.json` do titular em PEDAÇOS, para o worker subir direto no upload
 * (`workers/lgpd-export-worker.ts`) — sem a cópia profunda, sem string do
 * arquivo inteiro e sem `Buffer` do arquivo inteiro morando na memória junto
 * do payload (#2576). O maior pedaço de uma vez é uma linha.
 *
 * Byte a byte é o `JSON.stringify(copiaDoTitular(data, pais), null, 2)` de
 * sempre: `tests/unit/lgpd-arquivo-em-stream.test.ts` compara os dois.
 */
export function* partesDoArquivoDoTitular(data: ExportPayload, pais: string): Generator<string> {
  const p = projecaoDe(pais);
  let primeiro = true;
  yield "{";
  for (const [secao, valor] of planoDeSecoes(data, pais)) {
    yield primeiro ? "\n" : ",\n";
    primeiro = false;
    yield `${INDENTE}${JSON.stringify(secao)}: `;
    yield* escreveSecao(secao, valor, 1, p);
  }
  yield primeiro ? "}" : "\n}";
}
