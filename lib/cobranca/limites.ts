import type { SupabaseClient } from "@supabase/supabase-js";

import { recursoDoPlanoOuErro } from "@/lib/cobranca/planos";
import type { RecursoDoPlano } from "@/lib/cobranca/vocabulario";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";


export type RecursoComLimite = Extract<RecursoDoPlano, "assentos" | "canais">;

const LIMIT_EXCEEDED = /limite_do_plano:(assentos|canais):(\d+)/;

export function lerLimiteEstourado(
  errorLocal: unknown,
): { recurso: RecursoComLimite; limite: number } | null {
  const text =
    typeof errorLocal === "string" ? errorLocal : (errorLocal as { message?: unknown } | null | undefined)?.message;
  const found = typeof text === "string" ? LIMIT_EXCEEDED.exec(text) : null;
  return found ? { recurso: found[1] as RecursoComLimite, limite: Number(found[2]) } : null;
}

const PHRASE_OF_LIMIT: Record<RecursoComLimite, { um: string; varios: string }> = {
  assentos: {
    um: "Your plan allows 1 person and the seat is taken. Revoke someone's access in Team or change plans in Settings › Plan and billing.",
    varios:
      "Your plan allows {n} people and all seats are taken. Revoke someone's access in Team or change plans in Settings › Plan and billing.",
  },
  canais: {
    um: "Your plan allows 1 connected number. Delete a number in Connections or change plans in Settings › Plan and billing.",
    varios:
      "Your plan allows {n} connected numbers. Delete a number in Connections or change plans in Settings › Plan and billing.",
  },
};

export function mensagemDoLimite(feature: RecursoComLimite, limit: number, language: Idioma): string {
  const phrase = PHRASE_OF_LIMIT[feature];
  return traduzir(limit === 1 ? phrase.um : phrase.varios, language).replace("{n}", String(limit));
}

export interface LimiteDoPlanoTraduzido {
  code: "plan_limit_reached";
  message: string;
  details: { recurso: RecursoComLimite; limite: number };
}

export function traduzirLimiteDoPlano(errorLocal2: unknown, languageLocal: Idioma): LimiteDoPlanoTraduzido | null {
  const exceeded = lerLimiteEstourado(errorLocal2);
  if (!exceeded) return null;
  return {
    code: "plan_limit_reached",
    message: mensagemDoLimite(exceeded.recurso, exceeded.limite, languageLocal),
    details: exceeded,
  };
}

export async function lerLimiteDoPlano(
  db: SupabaseClient,
  organizationId: string,
  featureLocal: RecursoComLimite,
): Promise<number | null> {
  const { data, error } = await db.rpc("fn_limite_do_plano", {
    p_org: organizationId,
    p_recurso: recursoDoPlanoOuErro(featureLocal),
  });
  if (error) throw new Error(`fn_limite_do_plano: ${error.code ?? "sem_sqlstate"} ${error.message}`);
  return typeof data === "number" ? data : null;
}
