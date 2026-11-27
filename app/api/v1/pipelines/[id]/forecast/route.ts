/** GET /api/v1/pipelines/[id]/forecast — weighted forecast for ONE pipeline (issue #1535). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { carregarPrevisao } from "@/lib/leads/previsao";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "pipeline_forecast" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { id } = await ctx.params;

  try {
    const supabase = await createClient();
    const previsao = await carregarPrevisao(supabase, {
      organizationId: authz.org.orgId,
      pipelineId: id,
      requestId,
    });
    // Same pattern as the board (`X-Quadro-Truncado`, #4321): the body includes
    // `truncado` when the read could not prove the end, and the header alerts consumers.
    return ok(previsao, {
      requestId,
      headers: previsao.truncado ? { "X-Previsao-Truncada": "1" } : undefined,
    });
  } catch (e) {
    if (e instanceof ApiError) {
      return fail(e.code, e.message, e.status, { requestId, details: e.details });
    }
    return fail("internal_error", t("Failed to calculate the pipeline forecast."), 500, { requestId });
  }
}
