


export const CASE_CHAT_AUTHOR_KINDS = ["human", "ai"] as const;

export type CaseChatAuthorKind = (typeof CASE_CHAT_AUTHOR_KINDS)[number];
