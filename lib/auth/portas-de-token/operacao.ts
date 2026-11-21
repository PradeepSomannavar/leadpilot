/** PORTAS DE TOKEN — OPERAÇÃO (Spec 33, fatia R2). */
import type { ModeloDePorta } from "./porta";

// Cada modelo é o caminho de uma pasta de `app/` cuja `route.ts` chama
// `resolveAuthDual` em pelo menos um método.
export const MODELOS_DA_OPERACAO: readonly ModeloDePorta[] = [];
