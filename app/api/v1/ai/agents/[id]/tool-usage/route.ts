/** GET /api/v1/ai/agents/:id/tool-usage (manager+) */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  montarUsoDeCapacidades,
  resumirUso,
  termosSemResultado,
  type LinhaDeTermo,
  type LinhaDeUso,
} from "@/lib/ai/agents/uso-de-capacidades";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(30),
});

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "invalid id.", 400, { requestId });

  const authz = await requireRole("manager", { requestId, resource: "ai_agents" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const parsed = querySchema.safeParse({
    days: req.nextUrl.searchParams.get("days") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid window."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const windowInDays = parsed.data.days;
  const since = new Date(Date.now() - windowInDays * 86_400_000).toISOString();

  const admin = createAdminClient();

  // Does the agent exist in THIS organization? Without this check, service role
  // would return data about another tenant's agent.
  const { data: agent, error: agentError } = await admin
    .from("ai_agents")
    .select("id, published_version_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (agentError) return fail("internal_error", "Error loading the agent.", 500, { requestId });
  if (!agent) return fail("not_found", t("Agent not found."), 404, { requestId });

  // What is ACTIVE: the published version. If there is none, use the most
  // recent draft — what the human sees in the configuration tab.
  const { data: version } = agent.published_version_id
    ? await admin
        .from("ai_agent_versions")
        .select("id, tool_ids, status, created_at")
        .eq("organization_id", activeOrg.orgId)
        .eq("id", agent.published_version_id)
        .maybeSingle()
    : await admin
        .from("ai_agent_versions")
        .select("id, tool_ids, status, created_at")
        .eq("organization_id", activeOrg.orgId)
        .eq("agent_id", id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

  const enabledTools = ((version?.tool_ids as string[] | null) ?? []).filter(
    (t): t is string => typeof t === "string",
  );

  const { data: usageRows, error: usageError } = await admin.rpc("fn_agent_tool_usage", {
    p_organization_id: activeOrg.orgId,
    p_agent_id: id,
    p_since: since,
  });
  if (usageError) {
    return fail("internal_error", "Error reading capability usage.", 500, { requestId });
  }

  // The BY-TERM read (#484, path 2): "crm_search_products failed 12×" does not
  // say WHICH term was not found.
  const { data: rowsByTerm, error: termError } = await admin.rpc(
    "fn_agent_tool_usage_por_termo",
    {
      p_organization_id: activeOrg.orgId,
      p_agent_id: id,
      p_since: since,
    },
  );
  if (termError) {
    logger.warn("leitura por termo do uso das capacidades falhou", {
      organization_id: activeOrg.orgId,
      agent_id: id,
      erro: termError.message,
    });
  }
  const termsWithoutResults = termosSemResultado(
    ((rowsByTerm ?? []) as LinhaDeTermo[]).map((l) => ({
      tool_name: l.tool_name,
      termo: l.termo,
      total: Number(l.total),
      falhas: Number(l.falhas),
      ultima_vez: l.ultima_vez,
    })),
  );

  const capabilities = montarUsoDeCapacidades({
    ligadas: enabledTools,
    catalogo: TOOL_CATALOG.map((t) => ({
      name: t.name,
      rotulo: t.rotulo,
      o_que_toca: t.oQueToca,
      risco: t.risco,
    })),
    linhas: ((usageRows ?? []) as LinhaDeUso[]).map((l) => ({
      tool_name: l.tool_name,
      total: Number(l.total),
      falhas: Number(l.falhas),
      em_teste: Number(l.em_teste),
      ultima_vez: l.ultima_vez,
    })),
    janelaEmDias: windowInDays,
    // Without this, a configuration made just now gets "not used in the last 30
    // days, consider disabling" — advice to disable what the owner just …
    configuradaEm: (version?.created_at as string | undefined) ?? null,
  });

  return ok(
    {
      janela_em_dias: windowInDays,
      versao_lida: version
        ? { id: version.id as string, status: version.status as string }
        : null,
      resumo: resumirUso(capabilities),
      capacidades: capabilities,
      // (#484, path 2) What was NOT found, by term, from most to least problematic.
      // Empty = nobody searched for anything nonexistent in the window.
      termos_sem_resultado: termsWithoutResults,
    },
    { requestId },
  );
}
