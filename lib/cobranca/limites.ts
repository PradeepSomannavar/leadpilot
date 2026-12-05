import type { SupabaseClient } from "@supabase/supabase-js";

import { planResourceOrError } from "@/lib/cobranca/planos";
import type { PlanResource } from "@/lib/cobranca/vocabulario";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";


export type LimitedResource = Extract<PlanResource, "assentos" | "canais">;

const LIMIT_EXCEEDED = /limite_do_plano:(assentos|canais):(\d+)/;

export function readExceededLimit(
  errorLocal: unknown,
): { recurso: LimitedResource; limite: number } | null {
  const text =
    typeof errorLocal === "string" ? errorLocal : (errorLocal as { message?: unknown } | null | undefined)?.message;
  const found = typeof text === "string" ? LIMIT_EXCEEDED.exec(text) : null;
  return found ? { recurso: found[1] as LimitedResource, limite: Number(found[2]) } : null;
}

const PHRASE_OF_LIMIT: Record<LimitedResource, { um: string; varios: string }> = {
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

export function limitMessage(feature: LimitedResource, limit: number, language: Idioma): string {
  const phrase = PHRASE_OF_LIMIT[feature];
  return translate(limit === 1 ? phrase.um : phrase.varios, language).replace("{n}", String(limit));
}

export interface TranslatedPlanLimit {
  code: "plan_limit_reached";
  message: string;
  details: { recurso: LimitedResource; limite: number };
}

export function translatePlanLimit(errorLocal2: unknown, languageLocal: Idioma): TranslatedPlanLimit | null {
  const exceeded = readExceededLimit(errorLocal2);
  if (!exceeded) return null;
  return {
    code: "plan_limit_reached",
    message: limitMessage(exceeded.recurso, exceeded.limite, languageLocal),
    details: exceeded,
  };
}

export async function readPlanLimit(
  db: SupabaseClient,
  organizationId: string,
  featureLocal: LimitedResource,
): Promise<number | null> {
  const { data, error } = await db.rpc("fn_limite_do_plano", {
    p_org: organizationId,
    p_recurso: planResourceOrError(featureLocal),
  });
  if (error) throw new Error(`fn_limite_do_plano: ${error.code ?? "sem_sqlstate"} ${error.message}`);
  return typeof data === "number" ? data : null;
}
