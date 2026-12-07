// Intentionally outside "use client": page.tsx (server) reads this list, and a value
// imported from a client module reaches the server as a reference, not as the array …
export const BILLING_TABS = ["visao-geral", "conexao", "regua", "planos", "clientes"] as const;
export type BillingTab = (typeof BILLING_TABS)[number];
