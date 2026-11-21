/** PORTAS DE TOKEN — CONFIGURAÇÃO (Spec 33, fatia R1). */
import type { ModeloDePorta } from "./porta";

// Cada modelo é o caminho de uma pasta de `app/` cuja `route.ts` chama
// `resolveAuthDual` em pelo menos um método.
export const MODELOS_DA_CONFIGURACAO: readonly ModeloDePorta[] = [];
