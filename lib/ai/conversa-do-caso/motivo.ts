
import {
  LlmBudgetExceededError,
  LlmModelNotEnabledError,
  LlmNotConfiguredError,
  LlmProviderUnknownError,
} from "@/lib/agent-engine/edge/llm/run-model-call";



import { FALHA_ACIONAVEL, FRASE_DA_FALHA } from "./frases";

export interface MotivoDaConversa {

  readonly codigo: string;

  readonly texto: string;

  readonly acionavel: boolean;
}

export function motivoDaConversaDoCaso(error: unknown): MotivoDaConversa {
  if (error instanceof LlmNotConfiguredError) return reason("llm_not_configured");
  if (error instanceof LlmBudgetExceededError) return reason("orcamento_esgotado");
  if (error instanceof LlmModelNotEnabledError || error instanceof LlmProviderUnknownError) {
    return reason("modelo_indisponivel");
  }

  return reason("case_chat_unavailable");
}

function reason(code: keyof typeof FRASE_DA_FALHA): MotivoDaConversa {
  return { codigo: code, texto: FRASE_DA_FALHA[code], acionavel: FALHA_ACIONAVEL[code] };
}
