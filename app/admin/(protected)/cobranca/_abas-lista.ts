// Intentionally outside "use client": page.tsx (server) reads this list, and a value
// imported from a client module reaches the server as a reference, not as the array …
export const ABAS_DA_COBRANCA = ["visao-geral", "conexao", "regua", "planos", "clientes"] as const;
export type AbaDaCobranca = (typeof ABAS_DA_COBRANCA)[number];
