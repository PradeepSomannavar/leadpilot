/** O que dizer a quem está INSTALANDO, por balde de erro. Sem import nenhum de
 * propósito: quem lê a prova de crédito é uma tela `"use client"`, e
 * `prova-de-credito.ts` arrasta o runtime do modelo para o bundle do browser.
 * As frases chegam à tela por `t(variável)`; o espanhol é cobrado no teste. */
export const EXPLICACAO_POR_BALDE = {
  limite_ou_saldo: "The AI provider declined due to insufficient balance or usage limit. Add credit to its account — without that, it won't reply to any client.",
  credencial_recusada: "The AI provider didn't accept this key. Check that it was pasted in full and that it's the key for the provider you chose.",
  modelo_inexistente: "The AI provider doesn't recognize the model chosen for it. You can choose another one in AI › Providers.",
  provedor_indisponivel: "Couldn't reach the AI provider right now — network or service down. This isn't about the key: try again in a few minutes.",
} as const;

/** Balde que este módulo não conhece: nunca vazio, nunca o corpo do provedor. */
export const EXPLICACAO_SEM_BALDE = "The AI provider declined the test call, and I can't tell why from its response. Check the balance and the key in the AI provider's account.";

export function explicacaoParaQuemInstala(codigo: string): string {
  return (EXPLICACAO_POR_BALDE as Record<string, string>)[codigo] ?? EXPLICACAO_SEM_BALDE;
}
