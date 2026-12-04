/**
 * Fire-and-forget insert into `ai_invocations`.
 *
 * Caller should NOT await. We use `queueMicrotask` so the parent handler can
 * return without waiting for the audit insert; failures bubble to logger only.
 */

import { normalizarErro } from "@/lib/agent-engine/edge/llm/run-model-call";
import type { OrigemDaEscolha } from "@/lib/ai/pontos/resolver";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";


export type InvocationKind =
  | "bot_respond"
  | "sentiment_classify"
  | "triage_classify"
  | "embedding_generate";

export interface LogInvocationInput {
  organization_id: string;

  agent_id: string | null;
  conversation_id: string | null;
  message_id: string | null;

  invocation_kind: InvocationKind;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  latency_ms: number;

  cost_cents: number | null;
  /**
   * Quando quem chama SABE o provedor — o EFETIVO do endereço da chamada (o
   * provedor do binding, na pilha do gateway). Sem ele, vale
   * `providerDoModelo(model)`, que é palpite.
   *
   * `string` e não `ProvedorComChave`, como no irmão `registrarChamadaDeIa`
   * (`lib/ai/usage/registrar-chamada.ts`): o valor vem de
   * `ai_purpose_bindings.provider`, coluna de texto livre desde a 0127 (o CHECK
   * saiu para a OpenRouter e o provedor personalizado caberem). Estreitar o tipo
   * aqui só obrigaria um `as` em cada chamador — a garantia de que a tela não
   * oferece provedor inválido mora em `lib/ai/pontos/provedores.ts`.
   */
  provider?: string;

  origem_da_escolha?: OrigemDaEscolha;
  finish_reason?: string | null;

  error_code?: string;
  citations?: Array<Record<string, unknown>>;
  error_payload?: Record<string, unknown> | null;
}

export function logInvocation(row: LogInvocationInput): void {
  queueMicrotask(() => {
    void (async () => {
      try {
        const admin = createAdminClient();









        const { error } = await admin.from("llm_calls").insert({
          organization_id: row.organization_id,





          agent_id:
            row.agent_id === null || row.agent_id.trim() === "" ? null : row.agent_id,
          purpose: row.invocation_kind,







          provider: provedorDaChamada(row.provider, row.model),
          model: row.model,
          origem_da_escolha: row.origem_da_escolha ?? null,
          input_tokens: row.prompt_tokens,
          output_tokens: row.completion_tokens,
          cost_cents: row.cost_cents,
          latency_ms: row.latency_ms,
          status: row.error_payload ? "erro" : "ok",










          error_code: row.error_payload ? (row.error_code ?? codigoDoErro(row.error_payload)) : null,
          error_message: row.error_payload
            ? String(JSON.stringify(row.error_payload)).slice(0, 500)
            : null,
        });
        if (error) {
          logger.warn("[llm-calls] insert failed", {
            error: error.message,
            organization_id: row.organization_id,
            invocation_kind: row.invocation_kind,
          });
        }
      } catch (err) {
        logger.warn("[llm-calls] insert threw", {
          error: err instanceof Error ? err.message : String(err),
          organization_id: row.organization_id,
        });
      }
    })();
  });
}


export function codigoDoErro(payload: Record<string, unknown>): string {
  const message =
    typeof payload.message === "string" && payload.message.trim() !== ""
      ? payload.message
      : JSON.stringify(payload);




  const error = Object.assign(new Error(message), {
    ...(typeof payload.status === "number" ? { status: payload.status } : {}),
    ...(typeof payload.statusCode === "number" ? { statusCode: payload.statusCode } : {}),
  });
  return normalizarErro(error).error_code;
}


export function provedorDaChamada(
  reported: string | null | undefined,
  model: string,
): string {
  const said = typeof reported === "string" ? reported.trim() : "";
  return said === "" ? providerDoModelo(model) : said;
}


export function providerDoModelo(model: string): string {
  const m = model.toLowerCase();
  if (m.startsWith("anthropic/") || m.startsWith("claude")) return "anthropic";
  if (m.startsWith("openai/") || m.startsWith("gpt") || m.startsWith("text-embedding")) return "openai";
  if (m.startsWith("google/") || m.startsWith("gemini")) return "google";


  if (m.startsWith("typesafe/") || m.startsWith("jev")) return "typesafe";
  if (m.includes("/")) return "openrouter";
  return "desconhecido";
}
