import type { Database, Json } from "@/lib/database.types";
import { ApiErrorCodes } from "@/lib/api/errors";
import { VALID_TOOL_IDS } from "@/lib/mcp/tools/catalog";
import { scrubMessage } from "@/lib/sentry/scrub";

export const LIMITE_MAXIMO = 200;


export const COLUNAS_DO_TRACO =
  "id, job_id, preview_run_id, conversation_id, contact_id, agent_id, agent_version_id, is_dry_run, status, abort_reason, error_code, provider, model, messages_sent, historico_mensagens, tokens_in, tokens_out, cost_cents, latency_ms, skills, ferramentas, ferramentas_truncadas, kb_sources, created_at";

type LinhaDoTraco = Omit<
  Database["public"]["Tables"]["agent_turn_traces"]["Row"],
  "organization_id" | "updated_at" | "error_message"
>;
type Registro = { [key: string]: Json | undefined };

const CODES = new Set<string>([
  ...Object.values(ApiErrorCodes),
  "erro",
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "URIError",
  "EvalError",
  "AggregateError",
  "AbortError",
  "TimeoutError",
  /**
   * O turno ABORTADO grava o `name` do erro que o interrompeu
   * (`lib/agent-engine/agent/inbound-turn.ts`, o `catch` que marca `status = …
   */
  "job_settled",
  "JobSettledError",
]);
const REASONS_OF_ABORT = new Set([
  "handoff_tool",
  "token_budget_exceeded",
  "cost_budget_exceeded",
  "max_steps_reached",
  "sentinel:requested_human",
]);


const TOOLS = new Set([
  ...VALID_TOOL_IDS,
  "get_lead_context",
  "send_message",
  "update_lead_state",
  "schedule_followup",
  "save_lead_note",
  "get_lead_note",
  "search_knowledge",
  "request_human_handoff",
  "read_skill_reference",
  "open_human_case",
  "provide_case_update",
  "send_template",
]);
const STATES = new Set(["ok", "falhou", "bloqueada"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function records(value: Json): Registro[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Registro =>
          item !== null && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}


export function codigo(valueLocal: unknown): string | null {
  return valueLocal === null || valueLocal === undefined || valueLocal === ""
    ? null
    : typeof valueLocal === "string" && CODES.has(valueLocal)
      ? valueLocal
      : "internal_error";
}

function number(valueLocal2: unknown): number | null {
  return typeof valueLocal2 === "number" && Number.isFinite(valueLocal2) ? valueLocal2 : null;
}

function uuid(valueLocal3: unknown): string | null {
  return typeof valueLocal3 === "string" && UUID.test(valueLocal3) ? valueLocal3 : null;
}

/** Identificadores configurados não são mensagens; rejeita prosa, PII e chaves. */
function identifier(valueLocal4: unknown): string | null {
  if (typeof valueLocal4 !== "string" || !/^[a-z0-9][a-z0-9._:/-]{0,149}$/i.test(valueLocal4)) return null;
  if (/^(?:sk-|AIza|apikey_|github_pat_|gh[pousr]_)/i.test(valueLocal4)) return null;
  return scrubMessage(valueLocal4) === valueLocal4 ? valueLocal4 : null;
}


export function reciboDoTraco(row: LinhaDoTraco) {
  return {
    id: row.id,
    job_id: row.job_id,
    preview_run_id: identifier(row.preview_run_id),
    conversation_id: row.conversation_id,
    contact_id: row.contact_id,
    agent_id: row.agent_id,
    agent_version_id: row.agent_version_id,
    is_dry_run: row.is_dry_run,
    status: row.status,
    abort_reason:
      row.abort_reason !== null && REASONS_OF_ABORT.has(row.abort_reason)
        ? row.abort_reason
        : null,
    error_code: codigo(row.error_code),
    provider: identifier(row.provider),
    model: identifier(row.model),
    messages_sent: number(row.messages_sent),
    historico_mensagens: number(row.historico_mensagens),
    tokens_in: number(row.tokens_in),
    tokens_out: number(row.tokens_out),
    cost_cents: number(row.cost_cents),
    latency_ms: number(row.latency_ms),
    skills: records(row.skills).map((skill) => ({ versao_id: uuid(skill.versao_id) })),
    ferramentas: records(row.ferramentas).map((tool) => ({
      nome:
        typeof tool.nome === "string" && TOOLS.has(tool.nome)
          ? tool.nome
          : null,
      estado:
        typeof tool.estado === "string" && STATES.has(tool.estado)
          ? tool.estado
          : null,
      erro: codigo(tool.erro),
      duracao_ms: number(tool.duracao_ms),
    })),
    ferramentas_truncadas: row.ferramentas_truncadas,
    kb_sources: records(row.kb_sources).map((source) => ({
      id: uuid(source.id),
      versao: uuid(source.versao),
      hash:
        typeof source.hash === "string" && /^[0-9a-f]{64}$/i.test(source.hash) ? source.hash : null,
      ligada: typeof source.ligada === "boolean" ? source.ligada : null,
    })),
    created_at: row.created_at,
  };
}
