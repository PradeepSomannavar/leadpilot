/**
 * A CÓPIA QUE O TITULAR RECEBE — o `data.json` que vai por link no e-mail de
 * acesso, no Brasil e fora dele (doc 103, resposta A; Portugal desde o #2354).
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
 * só a IA abre (`openCase`, `lib/agent-engine/agent/human-cases.ts`):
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
 * (doc 103, A); em Portugal ficam — ver o cabeçalho.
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
 * equipe (`app/api/v1/ai/cases/[id]/reply`).
 */
const ORIGEM_ESCRITA_PELA_EQUIPE: OrigemDaPassagem = "caso_escalado";

/**
 * As origens em que o texto livre da passagem — `title` (o `cliente_quer`),
 * `tentativas` (o `o_que_tentei`) e `content` (o `por_que`/`reason`) — foi …
 */
const ORIGENS_DIGITADAS_PELA_IA: ReadonlySet<string> = new Set<OrigemDaPassagem>([
  "ferramenta_do_modelo",
  "mcp_externo",
]);

/**
 * O `body` de evento de caso com estes atores é texto escrito PARA a equipe por
 * quem não se sabe se é IA ou pessoa, e sai em todo país (doc 110, 1A) — a …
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
 * `toolCallsParaOTitular` (passo → chamadas → args) ficam só `step` …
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

// A projeção — linha a linha, sem cópia profunda do payload (#2576)

/**
 * O país decidido UMA vez na entrada: daí para baixo a projeção inteira depende
 * só deste objeto, e é o mesmo objeto que o escritor em partes usa — não existe …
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
 * ações da IA, que `projetaLinha` reescreve) — e é isto que a cópia profunda de …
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
 * PDF segue desenhado do payload inteiro.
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
 * para a régua de chave de banco, como na cópia de antes);
 */
function projetaSecao(secao: string, valor: unknown, p: Projecao): unknown {
  if (Array.isArray(valor)) {
    const projetadas: unknown[] = [];
    for (let i = 0; i < valor.length; i++) {
      const item = valor[i];
      // O que não é objeto não tem chave de banco a tirar; `undefined` de array
      // é `null` no JSON, como deixava a cópia profunda de antes (`stringify` …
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
 * equipe.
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
 * mesma leitura única do worker).
 */
export function copiaDoTitular(data: ExportPayload, pais: string): Objeto {
  const p = projecaoDe(pais);
  const copia: Objeto = {};
  for (const [secao, valor] of planoDeSecoes(data, pais)) copia[secao] = projetaSecao(secao, valor, p);
  return copia;
}

// O arquivo em partes — o mesmo resultado, escrito sem materializar

const INDENTE = "  ";

const temJson = (valor: unknown): valor is { toJSON: () => unknown } =>
  typeof valor === "object" &&
  valor !== null &&
  typeof (valor as { toJSON?: unknown }).toJSON === "function";

/**
 * `JSON.stringify(valor, null, 2)` de UM valor, com o recuo do nível em que ele
 * vai dentro do documento — a regra é a do `JSON.stringify`, porque a escrita em …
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
 * `yield` dela mesma, então o maior pedaço que existe de uma vez é uma linha …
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
 * (`workers/lgpd-export-worker.ts`) — sem a cópia profunda, sem string do …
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
