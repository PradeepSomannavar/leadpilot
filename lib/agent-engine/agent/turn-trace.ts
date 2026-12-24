

import type pg from "pg";
import { callRejection } from "@/lib/mcp/call-outcome";
import type { ToolSet } from "../edge/llm/run-model-call";
import type { Logger } from "../obs/logger";
import type { TurnAgentResolution } from "./resolve-turn-agent";


export type ToolState = "ok" | "falhou" | "bloqueada";

export interface TracedTool {
  nome: string;
  estado: ToolState;

  erro: string | null;

  codigo?: string;
  duracao_ms: number;
  /**
   * O modelo marcou este `send_message` como a última ação do turno (knob
   * AGENT_STOP_AFTER_FINAL_SEND ≠ off). Ausente quando não marcou:
   */
  encerra_turno?: true;
}


export const TOOL_LIMIT = 50;


export const ERROR_LIMIT = 300;


export type TurnStatus = "completed" | "failed" | "aborted";


export interface TurnOutcome {
  messagesSent?: number;
  provider?: string | null;
  model?: string | null;
  abortReason?: string | null;

  config?: TurnAgentResolution["config"] | null;

  historicoMensagens?: number;
}

export interface TraceInput {
  organizationId: string;

  jobId: string | null;

  previewRunId: string | null;
  conversationId: string | null;
  contactId: string | null;
  agentId: string | null;
  agentVersionId: string | null;
  isDryRun: boolean;
  status: TurnStatus;
  abortReason: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  provider: string | null;
  model: string | null;
  messagesSent: number;

  historicoMensagens: number | null;

  knowledgeSourceIds: readonly string[];
  ferramentas: readonly TracedTool[];

  ferramentasTruncadas?: boolean;
}


export interface TurnTrace {
  organization_id: string;
  job_id: string | null;
  preview_run_id: string | null;
  conversation_id: string | null;
  contact_id: string | null;
  agent_id: string | null;
  agent_version_id: string | null;
  is_dry_run: boolean;
  status: TurnStatus;
  abort_reason: string | null;
  error_code: string | null;
  error_message: string | null;
  provider: string | null;
  model: string | null;
  messages_sent: number;
  history_message_count: number | null;
  knowledge_source_ids: string[];
  tools: {
    name: string;
    status: "ok" | "failed" | "blocked";
    error: string | null;
    code?: string;
    duration_ms: number;
    ends_turn?: true;
  }[];
  tools_truncated: boolean;
}


export interface ToolTraceCollector {
  registrar(call: TracedTool): void;
  listar(): TracedTool[];

  truncado(): boolean;
}

export interface CollectorOptions {

  limite?: number;

  limiteDoErro?: number;
}

export function createToolTraceCollector(optionsLocal: CollectorOptions = {}): ToolTraceCollector {
  const limit = optionsLocal.limite ?? TOOL_LIMIT;
  const limitOfError = optionsLocal.limiteDoErro ?? ERROR_LIMIT;
  const calls: TracedTool[] = [];
  let truncated = false;

  return {
    registrar(callLocal: TracedTool): void {
      if (calls.length >= limit) {


        truncated = true;
        return;
      }
      calls.push({
        nome: callLocal.nome,
        estado: callLocal.estado,
        erro: callLocal.erro === null ? null : callLocal.erro.slice(0, limitOfError),
        ...(callLocal.codigo === undefined ? {} : { codigo: callLocal.codigo }),
        duracao_ms: Math.max(0, Math.round(callLocal.duracao_ms)),
        ...(callLocal.encerra_turno === true ? { encerra_turno: true } : {}),
      });
    },
    listar(): TracedTool[] {
      return calls.slice();
    },
    truncado(): boolean {
      return truncated;
    },
  };
}




function isBlockOfBreaker(result: unknown): boolean {
  if (typeof result !== "object" || result === null) return false;
  const errorLocal = (result as { error?: { code?: unknown } }).error;
  const codeLocal = errorLocal?.code;
  return typeof codeLocal === "string" && codeLocal.startsWith("circuit_breaker");
}

function messageOfResult(result: unknown): string | null {
  if (typeof result !== "object" || result === null) return null;
  const errorLocal2 = (result as { error?: unknown }).error;
  if (typeof errorLocal2 === "string") return errorLocal2;
  if (typeof errorLocal2 === "object" && errorLocal2 !== null) {
    const msg = (errorLocal2 as { message?: unknown }).message;
    if (typeof msg === "string") return msg;
    const codeLocal2 = (errorLocal2 as { code?: unknown }).code;
    if (typeof codeLocal2 === "string") return codeLocal2;
  }
  return null;
}

type AnyExecute = (input: unknown, options: unknown) => unknown;
interface FerramentaEnvolvivel {
  execute?: AnyExecute;
}


export function wrapToolsWithTracing(
  tools: ToolSet,
  collector: ToolTraceCollector | undefined,
  nowLocal: () => number = () => Date.now(),
): ToolSet {
  if (collector === undefined) return tools;

  const wrap = (name: string, execute: AnyExecute): AnyExecute => {
    return async (input: unknown, options: unknown): Promise<unknown> => {
      const start = nowLocal();
      const mark =
        typeof input === "object" && input !== null && (input as { encerra_turno?: unknown }).encerra_turno === true
          ? ({ encerra_turno: true } as const)
          : {};
      try {
        const resultLocal = await execute(input, options);


        const rejection = isBlockOfBreaker(resultLocal) ? null : callRejection(resultLocal);
        const state: ToolState = isBlockOfBreaker(resultLocal)
          ? "bloqueada"
          : rejection !== null
            ? "falhou"
            : "ok";
        collector.registrar({
          nome: name,
          estado: state,
          erro:
            state === "ok"
              ? null
              : (rejection?.mensagem ?? messageOfResult(resultLocal)),
          ...(rejection?.codigo ? { codigo: rejection.codigo } : {}),
          duracao_ms: nowLocal() - start,
          ...mark,
        });
        return resultLocal;
      } catch (errorLocal3) {
        collector.registrar({
          nome: name,
          estado: "falhou",
          erro: errorLocal3 instanceof Error ? errorLocal3.message : String(errorLocal3),
          duracao_ms: nowLocal() - start,
          ...mark,
        });

        throw errorLocal3;
      }
    };
  };

  const involved: ToolSet = {};
  for (const [nameLocal, def] of Object.entries(tools)) {
    const tool = def as FerramentaEnvolvivel;
    if (tool.execute === undefined) {
      involved[nameLocal] = def;
      continue;
    }
    involved[nameLocal] = {
      ...def,
      execute: wrap(nameLocal, tool.execute.bind(def) as AnyExecute),
    } as typeof def;
  }
  return involved;
}


function uuidOuNullValue(value: string | null): string | null {
  return value === null || value.trim() === "" ? null : value;
}


export function buildTurnTrace(inputLocal: TraceInput): TurnTrace {
  const limitOfErrorLocal = ERROR_LIMIT;
  return {
    organization_id: inputLocal.organizationId,
    job_id: inputLocal.jobId,
    preview_run_id: uuidOuNullValue(inputLocal.previewRunId),
    conversation_id: uuidOuNullValue(inputLocal.conversationId),
    contact_id: uuidOuNullValue(inputLocal.contactId),
    agent_id: uuidOuNullValue(inputLocal.agentId),
    agent_version_id: uuidOuNullValue(inputLocal.agentVersionId),
    is_dry_run: inputLocal.isDryRun,
    status: inputLocal.status,
    abort_reason: inputLocal.abortReason,
    error_code: inputLocal.errorCode,
    error_message:
      inputLocal.errorMessage === null ? null : inputLocal.errorMessage.slice(0, limitOfErrorLocal),
    provider: inputLocal.provider,
    model: inputLocal.model,
    messages_sent: Math.max(0, inputLocal.messagesSent),
    history_message_count: inputLocal.historicoMensagens,
    knowledge_source_ids: [...inputLocal.knowledgeSourceIds],
    tools: inputLocal.ferramentas.slice(0, TOOL_LIMIT).map((f) => ({
      name: f.nome,
      status: f.estado === "falhou" ? "failed" : f.estado === "bloqueada" ? "blocked" : "ok",
      error: f.erro === null ? null : f.erro.slice(0, limitOfErrorLocal),
      ...(f.codigo === undefined ? {} : { code: f.codigo }),
      duration_ms: Math.max(0, Math.round(f.duracao_ms)),
      ...(f.encerra_turno === true ? { ends_turn: true as const } : {}),
    })),
    tools_truncated:
      inputLocal.ferramentasTruncadas === true || inputLocal.ferramentas.length > TOOL_LIMIT,
  };
}


export async function recordTurnTrace(
  pool: pg.Pool,
  trace: TurnTrace,
  log?: Logger,
): Promise<void> {
  try {
    await pool.query(
      `with chamadas as (
         select coalesce(sum(input_tokens), 0)::int as tokens_in,
                coalesce(sum(output_tokens), 0)::int as tokens_out,
                coalesce(sum(cost_cents), 0)::numeric as cost_cents,
                coalesce(max(latency_ms), 0)::int as latency_ms,
                max(model) as model,
                max(provider) as provider
           from public.llm_calls
          where organization_id = $1 and job_id = $2
       ), skills as (
         select coalesce(
                  jsonb_agg(
                    jsonb_build_object(
                      'nome', skill_name,
                      'versao_id', skill_version_id,
                      'gatilho', trigger
                    ) order by skill_name, created_at
                  ),
                  '[]'::jsonb
                ) as lista
           from public.skill_activations
          where organization_id = $1 and job_id = $2
       ), fontes as (
         select coalesce(
                  jsonb_agg(
                    jsonb_build_object(
                      'id', id,
                      'versao', active_kb_version_id,
                      'hash', content_hash,
                      'ligada', is_active
                    ) order by id
                  ),
                  '[]'::jsonb
                ) as lista
           from public.ai_knowledge_sources
          where organization_id = $1 and id = any($3::uuid[])
       )
       insert into public.agent_turn_traces (
         organization_id, job_id, preview_run_id, conversation_id, contact_id,
         agent_id, agent_version_id, is_dry_run, status, abort_reason,
         error_code, error_message, provider, model, messages_sent,
          history_message_count, tokens_in, tokens_out, cost_cents, latency_ms,
          skills, tools, kb_sources, tools_truncated
       )
       select $1, $2, $4, $5, $6,
              $7, $8, $9, $10, $11,
              $12, $13, coalesce($14, chamadas.provider), coalesce($15, chamadas.model), $16,
              $17, chamadas.tokens_in, chamadas.tokens_out, chamadas.cost_cents, chamadas.latency_ms,
              skills.lista, $18::jsonb, fontes.lista, $19
         from chamadas, skills, fontes
       on conflict (job_id) where job_id is not null do update set
         agent_id = excluded.agent_id,
         agent_version_id = excluded.agent_version_id,
         provider = excluded.provider,
         model = excluded.model,
         status = excluded.status,
         abort_reason = excluded.abort_reason,
         error_code = excluded.error_code,
         error_message = excluded.error_message,
         messages_sent = excluded.messages_sent,
          history_message_count = excluded.history_message_count,
         tokens_in = excluded.tokens_in,
         tokens_out = excluded.tokens_out,
         cost_cents = excluded.cost_cents,
         latency_ms = excluded.latency_ms,
         skills = excluded.skills,
          tools = excluded.tools,
         kb_sources = excluded.kb_sources,
          tools_truncated = excluded.tools_truncated,
         updated_at = now()`,
      [
        trace.organization_id,
        trace.job_id,
        trace.knowledge_source_ids,
        trace.preview_run_id,
        trace.conversation_id,
        trace.contact_id,
        trace.agent_id,
        trace.agent_version_id,
        trace.is_dry_run,
        trace.status,
        trace.abort_reason,
        trace.error_code,
        trace.error_message,
        trace.provider,
        trace.model,
        trace.messages_sent,
        trace.history_message_count,
        JSON.stringify(trace.tools),
        trace.tools_truncated,
      ],
    );
  } catch (errorLocal4) {


    log?.warn("traço do turno não gravado (o turno segue)", {
      job_id: trace.job_id,
      preview_run_id: trace.preview_run_id,
      erro: errorLocal4 instanceof Error ? errorLocal4.message : String(errorLocal4),
    });
  }
}
