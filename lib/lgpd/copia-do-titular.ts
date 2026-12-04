
import type { OrigemDaPassagem } from "@/lib/escalacao/passagem";
import type { ExportPayload } from "@/lib/lgpd/export-collector";


export const SECOES_DA_EQUIPE = {
  conversation_notes:
    "internal note: what the team noted for the team in the conversation, with the name of whoever wrote it and the attachment's path in storage (in Portugal, the text and the date come back: `NOTAS_SOBRE_O_TITULAR`)",
  case_chat_messages: "the team's internal conversation with the AI about the case",
  appointment_notices:
    "Hub notification TO the team about the appointment (record outcome, review recovery): an internal task, not their data",
} as const satisfies Partial<Record<keyof ExportPayload, string>>;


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


const _everySectionDecided = { ...O_QUE_FICA, ...SECOES_DA_EQUIPE } satisfies Record<keyof ExportPayload, string>;
void _everySectionDecided;


const TEXT_OF_AI_IN_CASE =
  "what the AI (or the system, in the fail-safe) typed when opening the case, for the team's queue (doc 110, 1A)";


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
    title: TEXT_OF_AI_IN_CASE,
    summary: TEXT_OF_AI_IN_CASE,
    blocker: TEXT_OF_AI_IN_CASE,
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


const COUNTRIES_RECEIVING_NOTES = new Set(["PT"]);


const SOURCE_WRITING_BY_TEAM: OrigemDaPassagem = "caso_escalado";


const SOURCES_TYPED_BY_AI: ReadonlySet<string> = new Set<OrigemDaPassagem>([
  "ferramenta_do_modelo",
  "mcp_externo",
]);


const CASE_ACTORS_WRITING_TO_TEAM = new Set(["agent"]);


const KEYS_THAT_REMAIN = new Set(["external_id"]);

const isKeyOfDatabase = (field: string) =>
  !KEYS_THAT_REMAIN.has(field) && (field === "id" || field.endsWith("_id"));

type Object = Record<string, unknown>;

const isObject = (v: unknown): v is Object => typeof v === "object" && v !== null && !Array.isArray(v);


const rowsOf = (v: unknown): Object[] =>
  Array.isArray(v) ? v.filter(isObject) : isObject(v) ? [v] : [];


function onlyAiActions(toolCalls: unknown): unknown[] {
  return rowsOf(toolCalls).map((step) => ({
    ...(step.step !== undefined ? { step: step.step } : {}),
    ...(typeof step.tool_name === "string" ? { tool_name: step.tool_name } : {}),
    ...(step.redacted === true ? { redacted: true } : {}),
    tool_calls: rowsOf(step.tool_calls).map((c) => ({
      tool_name: typeof c.tool_name === "string" ? c.tool_name : "unknown",
    })),
  }));
}




interface Projection {

  recebeAsNotas: boolean;
}

const projectionOf = (country: string): Projection => ({
  recebeAsNotas: COUNTRIES_RECEIVING_NOTES.has(country),
});


function keysThatAreOfRow(section: string, row: Object, p: Projection): Set<string> {
  const output = new Set<string>();
  const fields = CAMPOS_DA_EQUIPE[section];
  if (fields) for (const field of Object.keys(fields)) output.add(field);
  if (!p.recebeAsNotas) {
    const notes = NOTAS_SOBRE_O_TITULAR[section];
    if (notes) for (const field of Object.keys(notes)) output.add(field);
  }
  if (section === "passagens") {


    if (row.origem !== SOURCE_WRITING_BY_TEAM) output.add("content");
    if (SOURCES_TYPED_BY_AI.has(String(row.origem))) {
      output.add("title");
      output.add("tentativas");
    }
  }
  if (section === "case_events") {
    const actor = String(row.actor_kind);
    if (CASE_ACTORS_WRITING_TO_TEAM.has(actor) || (!p.recebeAsNotas && actor === "human")) {
      output.add("body");
    }
  }
  for (const field of Object.keys(row)) if (isKeyOfDatabase(field)) output.add(field);
  return output;
}


function projectRow(section: string, row: Object, p: Projection): Object {
  const outside = keysThatAreOfRow(section, row, p);
  const projected: Object = {};
  for (const field of Object.keys(row)) if (!outside.has(field)) projected[field] = row[field];


  if (section === "ai_agent_runs") projected.tool_calls = onlyAiActions(row.tool_calls);
  return projected;
}


function rowOfTitle(section: string, row: Object, p: Projection): Object {
  if (section !== "conversation_notes" || !p.recebeAsNotas) return row;


  return { body: row.body, created_at: row.created_at };
}


function projectSection(section: string, value: unknown, p: Projection): unknown {
  if (Array.isArray(value)) {
    const projected: unknown[] = [];
    for (let i = 0; i < value.length; i++) {
      const item = value[i];


      projected.push(isObject(item) ? projectRow(section, rowOfTitle(section, item, p), p) : (item ?? null));
    }
    return projected;
  }
  if (section === "b2b" && isObject(value)) {
    const grouped: Object = {};
    for (const [key, block] of Object.entries(value)) {
      if (block === undefined) continue;
      grouped[key] = projectSection(`b2b.${key}`, block, p);
    }
    return grouped;
  }
  return isObject(value) ? projectRow(section, value, p) : value;
}


function* planOfSections(data: ExportPayload, country: string): Generator<[string, unknown]> {
  const ofTeam = new Set(Object.keys(SECOES_DA_EQUIPE));
  for (const [section, value] of Object.entries(data)) {
    if (value === undefined || typeof value === "function") continue;
    if (section === "conversation_notes" || ofTeam.has(section)) continue;
    yield [section, value];
  }
  if (COUNTRIES_RECEIVING_NOTES.has(country) && data.conversation_notes !== undefined) {
    yield ["conversation_notes", data.conversation_notes];
  }
}


export function copiaDoTitular(data: ExportPayload, country: string): Object {
  const p = projectionOf(country);
  const copy: Object = {};
  for (const [section, value] of planOfSections(data, country)) copy[section] = projectSection(section, value, p);
  return copy;
}



const INDENT = "  ";

const hasJson = (value: unknown): value is { toJSON: () => unknown } =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { toJSON?: unknown }).toJSON === "function";


function written(value: unknown, level: number): string {
  const v = hasJson(value) ? value.toJSON() : value;
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "bigint") throw new TypeError("Do not know how to serialize a BigInt");

  if (typeof v !== "object") return "null";
  const indent = INDENT.repeat(level);
  const child = INDENT.repeat(level + 1);
  if (Array.isArray(v)) {

    if (v.length === 0) return "[]";
    const items: string[] = [];
    for (let i = 0; i < v.length; i++) items.push(child + written(v[i], level + 1));
    return `[\n${items.join(",\n")}\n${indent}]`;
  }
  const fields: string[] = [];
  for (const [key, raw] of Object.entries(v)) {
    const field = hasJson(raw) ? raw.toJSON() : raw;
    if (field === undefined || typeof field === "function" || typeof field === "symbol") continue;
    fields.push(child + JSON.stringify(key) + ": " + written(field, level + 1));
  }
  if (fields.length === 0) return "{}";
  return `{\n${fields.join(",\n")}\n${indent}}`;
}


function* writeSection(section: string, value: unknown, level: number, p: Projection): Generator<string> {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      yield "[]";
      return;
    }
    yield "[\n";
    const child = INDENT.repeat(level + 1);
    for (let i = 0; i < value.length; i++) {
      if (i > 0) yield ",\n";
      yield child;
      const item = value[i];
      yield written(
        isObject(item) ? projectRow(section, rowOfTitle(section, item, p), p) : (item ?? null),
        level + 1,
      );
    }
    yield `\n${INDENT.repeat(level)}]`;
    return;
  }
  yield written(projectSection(section, value, p), level);
}


export function* partesDoArquivoDoTitular(data: ExportPayload, country: string): Generator<string> {
  const p = projectionOf(country);
  let first = true;
  yield "{";
  for (const [section, value] of planOfSections(data, country)) {
    yield first ? "\n" : ",\n";
    first = false;
    yield `${INDENT}${JSON.stringify(section)}: `;
    yield* writeSection(section, value, 1, p);
  }
  yield first ? "}" : "\n}";
}
