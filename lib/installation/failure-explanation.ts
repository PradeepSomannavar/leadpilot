
export const EXPLANATION_BY_BUCKET = {
  limite_ou_saldo: "The AI provider declined due to insufficient balance or usage limit. Add credit to its account — without that, it won't reply to any client.",
  credencial_recusada: "The AI provider didn't accept this key. Check that it was pasted in full and that it's the key for the provider you chose.",
  modelo_inexistente: "The AI provider doesn't recognize the model chosen for it. You can choose another one in AI › Providers.",
  provedor_indisponivel: "Couldn't reach the AI provider right now — network or service down. This isn't about the key: try again in a few minutes.",
} as const;

/** Balde que este módulo não conhece: nunca vazio, nunca o corpo do provedor. */
export const EXPLANATION_WITHOUT_BUCKET = "The AI provider declined the test call, and I can't tell why from its response. Check the balance and the key in the AI provider's account.";

export function installerExplanation(code: string): string {
  return (EXPLANATION_BY_BUCKET as Record<string, string>)[code] ?? EXPLANATION_WITHOUT_BUCKET;
}
