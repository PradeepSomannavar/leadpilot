/** O vocabulário da conversa do caso — o par TypeScript do CHECK da 0281. */

/** Quem escreveu a linha: a pessoa da equipe, ou a IA respondendo a ela. */
export const CASE_CHAT_AUTHOR_KINDS = ["human", "ai"] as const;

export type CaseChatAuthorKind = (typeof CASE_CHAT_AUTHOR_KINDS)[number];
