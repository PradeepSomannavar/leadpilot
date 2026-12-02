
import { extrairObjetoJsonDoTexto } from "@/lib/agent-engine/texto/extrair-json-do-texto";


export interface OpcaoDeDecisao {
  id: string;
  rotulo: string;
  acao: { type: string; config?: Record<string, unknown> };
}


export type MotivoDaDecisao =
  | "resposta_vazia"
  | "sem_json"
  | "escolha_ausente"
  | "escolha_fora_do_conjunto";

export type DecisaoDeAcao =
  | { ok: true; escolha: string }
  | { ok: false; motivo: MotivoDaDecisao };

export interface EntradaDaDecisao {

  instrucao: string;

  opcoes: readonly OpcaoDeDecisao[];

  contexto: Record<string, unknown>;
}


const CONTEXT_LIMIT = 6000;

const INSTRUCTION_FIXED =
  "You're the decision-maker for a CRM automation (you DON'T talk to the customer and DON'T execute anything yourself). Read the instruction from whoever built the rule, the event's context and the available options, and choose ONE option. Reply ONLY with JSON, without explanation: {\"escolha\": \"<id of ONE option, exactly as it is in the list>\"}. Choose an id that exists in the list; outside the list the automation doesn't execute anything.";

function formatOptions(options: readonly OpcaoDeDecisao[]): string {
  return options.map((o) => `- id: ${o.id} — ${o.rotulo} (action: ${o.acao.type})`).join("\n");
}


const DECISION_RECORD = {
  evento: ["body_preview", "added_tags", "event_type_name", "status", "lost_reason", "won_reason"],


  lead: ["status", "value_cents", "currency", "tags", "custom_fields", "source", "won_reason", "lost_reason"],
  contact: ["tags"],
} as const;

function project(origin: unknown, fields: readonly string[]): Record<string, unknown> | undefined {
  if (!origin || typeof origin !== "object") return undefined;
  const row = origin as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const field of fields) if (row[field] !== undefined && row[field] !== null) out[field] = row[field];
  return Object.keys(out).length ? out : undefined;
}


export function fichaDaDecisao(context: Record<string, unknown>): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  const event = project(context.event, DECISION_RECORD.evento);
  const deal = project(context.lead, DECISION_RECORD.lead);
  const contact = project(context.contact, DECISION_RECORD.contact);
  if (event) record.evento = event;
  if (deal) record.negocio = deal;
  if (contact) record.contato = contact;
  return record;
}

function formatContext(context: Record<string, unknown>): string {
  let text: string;
  try {
    text = JSON.stringify(context) ?? "";
  } catch {


    text = "";
  }
  if (text.length > CONTEXT_LIMIT) {
    return `${text.slice(0, CONTEXT_LIMIT)}…(context cut at ${CONTEXT_LIMIT} characters)`;
  }
  return text;
}


export function montarMensagemDaDecisao(entry: EntradaDaDecisao): string {
  return [
    INSTRUCTION_FIXED,
    "",
    "## Instruction from whoever built the rule",
    entry.instrucao.trim(),
    "",
    "## Options (closed set — only these exist)",
    formatOptions(entry.opcoes),
    "",
    "## Event context",
    formatContext(fichaDaDecisao(entry.contexto)),
  ].join("\n");
}


export function interpretarDecisao(
  rawResponse: string | null | undefined,
  options: readonly OpcaoDeDecisao[],
): DecisaoDeAcao {
  const response = (rawResponse ?? "").trim();
  if (!response) return { ok: false, motivo: "resposta_vazia" };

  const obj = extrairObjetoJsonDoTexto(response);
  if (obj === null) return { ok: false, motivo: "sem_json" };

  const choice = typeof obj.escolha === "string" ? obj.escolha.trim() : null;
  if (!choice) return { ok: false, motivo: "escolha_ausente" };

  const known = options.map((o) => o.id);
  if (!known.includes(choice)) return { ok: false, motivo: "escolha_fora_do_conjunto" };

  return { ok: true, escolha: choice };
}
