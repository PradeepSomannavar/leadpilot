/** AS FRASES DE FALHA DA CONVERSA DO CASO — UM DONO SÓ, PARA DOIS LEITORES. */

/** Os códigos que a rota grava em `agent_case_chat_messages.error_code`. */
export const CASE_CHAT_ERROR_CODES = [
  "llm_not_configured",
  "orcamento_esgotado",
  "modelo_indisponivel",
  "case_chat_unavailable",
] as const;

export type CaseChatErrorCode = (typeof CASE_CHAT_ERROR_CODES)[number];

/** pt-BR — a chave do dicionário É o texto (`lib/i18n/dicionario.ts`). */
export const FRASE_DA_FALHA: Record<CaseChatErrorCode, string> = {
  llm_not_configured:
    "No AI provider is configured. Ask an admin to configure it in AI › Providers.",
  orcamento_esgotado:
    "The AI stopped because this month's spend hit the defined limit. Adjust it in AI Usage › Budget.",
  modelo_indisponivel:
    "The model chosen for this use isn't available. Review the choice in AI › Providers.",
  case_chat_unavailable:
    "Couldn't respond right now. Try again; if it keeps happening, send this code to whoever installed the system.",
};

/** Há um gesto concreto de quem administra que resolve? */
export const FALHA_ACIONAVEL: Record<CaseChatErrorCode, boolean> = {
  llm_not_configured: true,
  orcamento_esgotado: true,
  modelo_indisponivel: true,
  case_chat_unavailable: false,
};

/** A frase de um código vindo do banco — desconhecido cai na genérica. */
export function fraseDaFalha(codigo: string | null | undefined): string {
  return (
    (FRASE_DA_FALHA as Record<string, string>)[codigo ?? ""] ??
    FRASE_DA_FALHA.case_chat_unavailable
  );
}
