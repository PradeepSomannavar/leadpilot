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

// A lista única (`lib/ai/pontos/provedores.ts`) — não uma quarta cópia. Esta
// rota alimenta o seletor de modelos;

const MODEL_COLUMNS =
  "id, provider, model_id, display_name, description, context_window, input_price_per_million_cents, output_price_per_million_cents, supports_tools, is_default_for_provider, deprecated_at, released_at";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { provider } = await ctx.params;

  // Gestor para cima, como a irmã `GET /api/v1/ai/providers` e a tela que usa
  // esta rota (o editor do agente).
  const authz = await requireRole("manager", { requestId, resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const activeOrg = authz.org;

  if (!ehProvedorSuportado(provider)) {
    return fail("not_found", "Unknown provider.", 404, { requestId });
  }

  // O catálogo da assinatura é por CONTA, não global como `ai_models`.
  if (provider === PROVEDOR_POR_ASSINATURA) {
    let models: ModeloDaAssinatura[] | null;
    try {
      models = await listarModelosDaAssinatura(activeOrg.orgId);
    } catch (erro) {
      // A conta ESTÁ conectada e a listagem falhou (#2602): dizer "Conecte a
      // assinatura" aqui seria mentir para o operador — o editor mostrava uma …
      const motivo =
        erro instanceof FalhaAoListarModelosDaAssinatura ? erro.motivo : "erro_inesperado";
      return fail(
        "internal_error",
        `Couldn't list the models of the ChatGPT subscription (${motivo}). The account is still connected; try again or reconnect it in AI › Credentials.`,
        502,
        // O motivo também viaja estruturado: o seletor de modelo do editor o
        // mostra ao lado do texto traduzido, sem recortar esta frase em pt-BR.
        { requestId, details: { motivo } },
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

  // UM MODELO DE BUSCA NÃO É UM ATENDENTE.
  const models = (data ?? []).filter(
    (m) => m.supports_tools === true && !ehVarianteEmLote(m.model_id),
  );

  return ok({ models }, { requestId });
}
