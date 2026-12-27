/** GET /api/v1/ai/runs — the AI executions, with what went wrong. */
import { z } from "zod";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { JEV_PROVIDER } from "@/lib/ai/decision/credential";
import { FIELD_CHECK, CUSTOMER_REQUESTS, jevCallLabel } from "@/lib/ai/decision/tasks";
import {
  JEV_FAILED_IN_PARALLEL,
  JEV_FAILED_AI_TOOK_OVER,
  JEV_FAILED_WITHOUT_FALLBACK,
  JEV_NEXT_STEPS,
} from "@/lib/ai/decision/text";
import { providerLabel } from "@/lib/ai/points/providers";
import { POINT_BY_ID } from "@/lib/ai/points/record";
import { SOURCE_EXPLANATION, type ChoiceSource } from "@/lib/ai/points/resolver";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** What to do about it, per error code. */
const WHAT_TO_DO: Record<string, string> = {
  credencial_recusada:
    "The provider didn't accept the key. Check whether it's still valid in Credentials — keys get revoked or expire.",
  modelo_inexistente:
    "The chosen model no longer exists with that provider. Choose another one in the Providers panel.",
  limite_ou_saldo:
    "The provider declined due to a usage limit or balance. Check the billing on the provider's account.",
  provedor_indisponivel:
    "The provider is down or took too long. It usually resolves itself; if it persists, switch providers for this point.",
  modelo_sem_ferramentas:
    "The chosen model doesn't know how to use the CRM's tools. Switch to one that does, in the Providers panel.",
  // The only row in this table where the product stopped on purpose.
  orcamento_esgotado:
    "The AI stopped because this month's spend hit the limit you set. Adjust the limit (or turn off the stop) in AI Usage › Budget.",
  // The other deliberate refusal: the point targets an address chosen by the
  // company, and the key that went with it was the installation's (decision 22-a).
  endereco_exige_chave_da_empresa:
    "The call was declined because this point uses a custom address and the company doesn't have a key registered for it — the installation's key isn't sent to an address chosen by the company. Register the company's key in AI Agent › Providers, or remove the custom address from the point.",
  erro_desconhecido:
    "We couldn't classify this failure. The provider's original message is below.",
  // Jev's failures (`jev_*`), written next to its own client.
  ...JEV_NEXT_STEPS,
};

interface ExecutionRow {
  id: string;
  purpose: string;
  provider: string;
  model: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  http_status: number | null;
  selection_origin: string | null;
  input_tokens: number;
  output_tokens: number;
  cost_cents: number | null;
  latency_ms: number | null;
  created_at: string;
}

const SELECTION_ORIGIN_TO_LEGACY: Record<string, string> = {
  published_agent: "agente_publicado",
  economy_model_covered_by_fallback: "economico_coberto_pela_reserva",
  provider_economy_model: "economico_do_provedor",
  selected_elevenlabs: "elevenlabs_escolhido",
  product_fixed: "fixo_do_produto",
  inherited_from_caller: "herdado_de_quem_chamou",
  jev_covered: "jev_cobriu",
  jev_observation: "jev_observacao",
  jev_test: "jev_teste",
  organization_default: "padrao_da_organizacao",
  openai_compatible_default: "padrao_openai_compativel",
  openrouter_default: "padrao_openrouter",
  format_fallback: "reserva_de_formato",
  jev_fallback: "reserva_do_jev",
  model_fallback: "reserva_do_modelo",
  installation_service: "servico_da_instalacao",
  environment_variable: "variavel_de_ambiente",
};

const queryFilters = z.object({
  purpose: z.string().min(1).max(64).optional(),
  status: z.enum(["ok", "erro"]).optional(),
  // This route's header promised the provider filter from day one,
  // and it didn't exist: `?provider=` was dropped and the list came whole.
  provider: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export async function GET(req: NextRequest): Promise<Response> {
  const authz = await requireRole("manager", { resource: "ai_runs" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org } = authz;

  // Zod on the query string, as the sibling usage route already does. `Math.min(Number(…))`
  // validates nothing:
  const filters = queryFilters.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!filters.success) {
    return fail("invalid_query", t("invalid filters"), 422, { details: filters.error.issues });
  }
  const { purpose, status, provider, limit: limitCount } = filters.data;

  const db = await createClient();
  let q = db
    .from("llm_calls")
    .select(
      "id, purpose, provider, model, status, error_code, error_message, http_status, selection_origin, input_tokens, output_tokens, cost_cents, latency_ms, created_at",
    )
    .eq("organization_id", org.orgId)
    .order("created_at", { ascending: false })
    .limit(limitCount);

  if (purpose) q = q.eq("purpose", purpose);
  if (status) q = q.eq("status", status === "erro" ? "error" : status);
  // "Only Jev" includes the rows of the backup that covered it: they're what the card
  // counts in "Times your usual AI covered for Jev", and the card's link brings …
  if (provider === JEV_PROVIDER) {
    q = q.or(`provider.eq.${JEV_PROVIDER},selection_origin.eq.jev_fallback`);
  } else if (provider) {
    q = q.eq("provider", provider);
  }

  const { data, error } = await q;
  if (error) return fail("query_failed", error.message, 500);

  const executions = ((data ?? []) as ExecutionRow[]).map((l) => {
    const point = POINT_BY_ID.get(l.purpose);
    // Jev's calls without a point (the requests, the field check) have their own reason.
    const callWithoutPoint = [CUSTOMER_REQUESTS, FIELD_CHECK].find((c) => c.purpose === l.purpose);
    const isErr = l.status === "error";
    const origin = l.selection_origin;
    const explanation = origin
      ? (SOURCE_EXPLANATION[origin as ChoiceSource] ??
        SOURCE_EXPLANATION[SELECTION_ORIGIN_TO_LEGACY[origin] as ChoiceSource] ??
        null)
      : null;
    return {
      ...l,
      // The point's human name. Without it the screen would show `flywheel_judge`, and
      // the operator has no reason to know what that is.
      pontoRotulo: point?.rotulo ?? jevCallLabel(l.purpose) ?? l.purpose,
      // "typesafe" in the column, "Jev (TypeSafe AI)" on the screen.
      provedorRotulo: providerLabel(l.provider) ?? l.provider,
      // The consequence of that point failing, which is what links a log row
      // to something the person has already seen happen in their business.
      consequencia:
        isErr &&
        origin !== "jev_covered" &&
        origin !== "jev_observation" &&
        origin !== "jev_fallback" &&
        origin !== "economy_model_covered_by_fallback"
          ? (point?.sintomaDeFalha ?? null)
          : null,
      oQueFazer: isErr ? (WHAT_TO_DO[l.error_code ?? ""] ?? null) : null,
      // On Jev's failure rows, the origin's sentence ("Jev decided.", "Jev
      // observed…") would be false — it didn't answer.
      porQueEsteModelo:
        callWithoutPoint !== undefined
          ? isErr
            ? callWithoutPoint.porQueNaFalha
            : callWithoutPoint.porQue
          : isErr && origin === "jev"
          ? JEV_FAILED_WITHOUT_FALLBACK
          : isErr && origin === "jev_observation"
            ? JEV_FAILED_IN_PARALLEL
            : isErr && origin === "jev_fallback"
              ? JEV_FAILED_AI_TOOK_OVER
            : explanation,
    };
  });

  // The summary exists so the screen opens answering "is everything fine?" before
  // forcing you to read a hundred rows.
  const errors = executions.filter((e) => e.status === "error");
  const byCode = new Map<string, number>();
  for (const e of errors) byCode.set(e.error_code ?? "?", (byCode.get(e.error_code ?? "?") ?? 0) + 1);

  return ok({
    execucoes: executions,
    resumo: {
      total: executions.length,
      erros: errors.length,
      porCodigo: [...byCode.entries()].map(([code, count]) => ({
        codigo: code,
        quantas: count,
        oQueFazer: WHAT_TO_DO[code] ?? null,
      })),
    },
  });
}
