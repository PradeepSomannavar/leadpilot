
import type { Actor } from "@/lib/api/handlers/types";


export type EspecieDeAutor = "user" | "ai" | "system";


export interface AutoriaDaMudanca {
  last_change_actor_kind: EspecieDeAutor;
  last_change_at: string;
}


export function autoriaDaMudanca(actor: Actor, now: Date = new Date()): AutoriaDaMudanca {
  return {
    last_change_actor_kind: especieDe(actor),
    last_change_at: now.toISOString(),
  };
}

export function especieDe(actor: Actor): EspecieDeAutor {
  if (actor.type === "user") return "user";
  if (actor.type === "ai_agent") return "ai";
  return "system";
}


export function autorNaTela(kind: string | null): string | null {
  if (kind === "ai") return "changed by the assistant";
  if (kind === "system") return "changed automatically by the system";

  return null;
}


export function mudadoPorAgente(kind: string | null): boolean {
  return kind === "ai";
}
