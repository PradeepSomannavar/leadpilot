/** PORTAS DE TOKEN — LEITURA E ANÁLISE (Spec 33, fatia R3). */
import type { ModeloDePorta } from "./porta";

// Cada modelo é o caminho de uma pasta de `app/` cuja `route.ts` chama
// `resolveAuthDual` em pelo menos um método.
export const MODELOS_DA_LEITURA: readonly ModeloDePorta[] = [
  // EXPORTAR A LISTA DA CAMPANHA (issue #4360). Rota de LEITURA — dois `select`
  // e o CSV — que aceita sessão OU Bearer `dsk_…` com `mcp:read`, resolvidos …
  "/api/v1/prospecting/[id]/exportar",
];
