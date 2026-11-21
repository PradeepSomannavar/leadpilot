/** ERRO DO SEAM DE MODELO → CÓDIGO + FRASE ACIONÁVEL, para o chat do caso. */
import {
  LlmBudgetExceededError,
  LlmModelNotEnabledError,
  LlmNotConfiguredError,
  LlmProviderUnknownError,
} from "@/lib/agent-engine/edge/llm/run-model-call";

// As frases moram em `frases.ts` e não aqui porque a TELA precisa delas sem ter
// erro nenhum em mãos — ela lê `error_code` já gravado no banco — e este módulo …
import { FALHA_ACIONAVEL, FRASE_DA_FALHA } from "./frases";

export interface MotivoDaConversa {
  /** Vai para `agent_case_chat_messages.error_code` e para o `fail()` da rota. */
  readonly codigo: string;
  /** pt-BR. A chave do dicionário É o texto — ver `lib/i18n/dicionario.ts`. */
  readonly texto: string;
  /** Há um gesto concreto de quem administra que resolve? */
  readonly acionavel: boolean;
}

export function motivoDaConversaDoCaso(erro: unknown): MotivoDaConversa {
  if (erro instanceof LlmNotConfiguredError) return motivo("llm_not_configured");
  if (erro instanceof LlmBudgetExceededError) return motivo("orcamento_esgotado");
  if (erro instanceof LlmModelNotEnabledError || erro instanceof LlmProviderUnknownError) {
    return motivo("modelo_indisponivel");
  }
  // Diz o GESTO, não o estado do servidor: a pessoa que lê ia decidir o caso.
  return motivo("case_chat_unavailable");
}

function motivo(codigo: keyof typeof FRASE_DA_FALHA): MotivoDaConversa {
  return { codigo, texto: FRASE_DA_FALHA[codigo], acionavel: FALHA_ACIONAVEL[codigo] };
}
