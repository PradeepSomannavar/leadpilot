
import {
  LlmBudgetExceededError,
  LlmModelNotEnabledError,
  LlmNotConfiguredError,
  LlmProviderUnknownError,
} from "@/lib/agent-engine/edge/llm/run-model-call";



import { ACTIONABLE_FAILURE, FAILURE_PHRASE } from "./phrases";

export interface ConversationReason {

  readonly codigo: string;

  readonly texto: string;

  readonly acionavel: boolean;
}

export function caseConversationReason(error: unknown): ConversationReason {
  if (error instanceof LlmNotConfiguredError) return reason("llm_not_configured");
  if (error instanceof LlmBudgetExceededError) return reason("orcamento_esgotado");
  if (error instanceof LlmModelNotEnabledError || error instanceof LlmProviderUnknownError) {
    return reason("modelo_indisponivel");
  }

  return reason("case_chat_unavailable");
}

function reason(code: keyof typeof FAILURE_PHRASE): ConversationReason {
  return { codigo: code, texto: FAILURE_PHRASE[code], acionavel: ACTIONABLE_FAILURE[code] };
}
