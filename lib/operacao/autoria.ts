/** Quem mexeu na CONFIGURAÇÃO da operação, gravado ao lado do estado que mudou. */
import type { Actor } from "@/lib/api/handlers/types";

/** As espécies de autor que uma mudança de configuração pode ter. */
export type EspecieDeAutor = "user" | "ai" | "system";

/** As colunas que toda tabela de configuração ganha (migration 0101). */
export interface AutoriaDaMudanca {
  last_change_actor_kind: EspecieDeAutor;
  last_change_at: string;
}

/** A autoria pronta para entrar no `insert`/`update`. */
export function autoriaDaMudanca(actor: Actor, agora: Date = new Date()): AutoriaDaMudanca {
  return {
    last_change_actor_kind: especieDe(actor),
    last_change_at: agora.toISOString(),
  };
}

export function especieDe(actor: Actor): EspecieDeAutor {
  if (actor.type === "user") return "user";
  if (actor.type === "ai_agent") return "ai";
  return "system";
}

/** Como a autoria é dita na tela — e QUANDO ela não é dita. */
export function autorNaTela(kind: string | null): string | null {
  if (kind === "ai") return "changed by the assistant";
  if (kind === "system") return "changed automatically by the system";
  // `user` e `null` não falam: ver o aviso acima.
  return null;
}

/** `true` quando a última mudança NÃO foi de uma pessoa — o que a tela destaca. */
export function mudadoPorAgente(kind: string | null): boolean {
  return kind === "ai";
}
