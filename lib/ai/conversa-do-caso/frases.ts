


export const CASE_CHAT_ERROR_CODES = [
  "llm_not_configured",
  "orcamento_esgotado",
  "modelo_indisponivel",
  "case_chat_unavailable",
] as const;

export type CaseChatErrorCode = (typeof CASE_CHAT_ERROR_CODES)[number];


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


export const FALHA_ACIONAVEL: Record<CaseChatErrorCode, boolean> = {
  llm_not_configured: true,
  orcamento_esgotado: true,
  modelo_indisponivel: true,
  case_chat_unavailable: false,
};


export function fraseDaFalha(code: string | null | undefined): string {
  return (
    (FRASE_DA_FALHA as Record<string, string>)[code ?? ""] ??
    FRASE_DA_FALHA.case_chat_unavailable
  );
}
