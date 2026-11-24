/** GET /api/v1/ai/providers/:provider/models */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { ehProvedorSuportado, PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import {
  FalhaAoListarModelosDaAssinatura,
  listarModelosDaAssinatura,
  type ModeloDaAssinatura,
} from "@/lib/ai/catalogo/modelos-da-assinatura";
import { ehVarianteEmLote } from "@/lib/ai/catalogo/variante-em-lote";

export const dynamic = "force-dynamic";

// The single list (`lib/ai/pontos/provedores.ts`) — not a fourth copy. This
// route feeds the model selector;

const MODEL_COLUMNS =
  "id, provider, model_id, display_name, description, context_window, input_price_per_million_cents, output_price_per_million_cents, supports_tools, is_default_for_provider, deprecated_at, released_at";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { provider } = await ctx.params;

  // Manager and up, like its sibling `GET /api/v1/ai/providers` and the screen that
  // uses this route (the agent editor).
  const authz = await requireRole("manager", { requestId, resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const activeOrg = authz.org;

  if (!ehProvedorSuportado(provider)) {
    return fail("not_found", "Unknown provider.", 404, { requestId });
  }

  // The subscription catalog is per ACCOUNT, not global like `ai_models`.
  if (provider === PROVEDOR_POR_ASSINATURA) {
    let models: ModeloDaAssinatura[] | null;
    try {
      models = await listarModelosDaAssinatura(activeOrg.orgId);
    } catch (error) {
      // The account IS connected and the listing failed (#2602): saying "Connect the
      // subscription" here would lie to the operator — the editor showed a …
      const reason =
        error instanceof FalhaAoListarModelosDaAssinatura ? error.motivo : "erro_inesperado";
      return fail(
        "internal_error",
        `Couldn't list the models of the ChatGPT subscription (${reason}). The account is still connected; try again or reconnect it in AI › Credentials.`,
        502,
        // The reason also travels structured: the editor's model selector
        // shows it next to the translated text, without trimming this pt-BR sentence.
        { requestId, details: { motivo: reason } },
      );
    }
    if (!models) {
      return fail("credential_invalid", "Connect the ChatGPT subscription to list the models.", 409, { requestId });
    }
    return ok({ models }, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_models")
    .select(MODEL_COLUMNS)
    .eq("provider", provider)
    .is("deprecated_at", null)
    .order("is_default_for_provider", { ascending: false })
    .order("input_price_per_million_cents", { ascending: true });

  if (error) {
    return fail("internal_error", "Error listing models.", 500, { requestId });
  }

  // A SEARCH MODEL IS NOT AN ATTENDANT.
  const models = (data ?? []).filter(
    (m) => m.supports_tools === true && !ehVarianteEmLote(m.model_id),
  );

  return ok({ models }, { requestId });
}
