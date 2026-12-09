
import type { Actor } from "@/lib/api/handlers/types";


export type AuthorKind = "user" | "ai" | "system";


export interface ChangeAuthorship {
  last_change_actor_kind: AuthorKind;
  last_change_at: string;
}


export function changeAuthorship(actor: Actor, now: Date = new Date()): ChangeAuthorship {
  return {
    last_change_actor_kind: actorKind(actor),
    last_change_at: now.toISOString(),
  };
}

export function actorKind(actor: Actor): AuthorKind {
  if (actor.type === "user") return "user";
  if (actor.type === "ai_agent") return "ai";
  return "system";
}


export function displayedAuthor(kind: string | null): string | null {
  if (kind === "ai") return "changed by the assistant";
  if (kind === "system") return "changed automatically by the system";

  return null;
}


export function changedByAgent(kind: string | null): boolean {
  return kind === "ai";
}
