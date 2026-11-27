import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/ai/agents/:id/duplicate (admin) */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { duplicateAgentWithVersion } from "@/lib/ai/agents/duplicate";
import { MENSAGEM_PROVEDOR_DESLIGADO } from "@/lib/ai/pontos/provedores-oferecidos";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "invalid id.", 400, { requestId });

  const authz = await requireRole("admin", { requestId, resource: "ai_agents" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const admin = createAdminClient();

  // Shared implementation with the list's "Duplicate" button
  // (`duplicateAgentAction`), which used to make a shallow copy and return a blank agent.
  const result = await duplicateAgentWithVersion(admin, {
    orgId: activeOrg.orgId,
    agentId: id,
    actorUserId: authUser.id,
    requireVersion: true,
  });

  if (!result.ok) {
    if (result.error === "not_found") {
      return fail("not_found", t("Agent not found."), 404, { requestId });
    }
    if (result.error === "provedor_desligado") {
      return fail("provedor_desligado", MENSAGEM_PROVEDOR_DESLIGADO, 422, { requestId });
    }
    if (result.error === "no_version_to_duplicate") {
      return fail("state_conflict", t("Agent has no version to duplicate."), 409, { requestId });
    }
    return fail(
      "internal_error",
      result.error === "version_insert_failed" ? t("Error duplicating version.") : "Error duplicating the agent.",
      500,
      { requestId },
    );
  }

  void audit({
    action: "ai_agent.duplicated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ai_agent",
    resourceId: (result.agent as { id: string }).id,
    requestId,
    // `source_version_id` answers "copy of WHICH version?" — the new one (`result.version`)
    // does not answer that.
    metadata: {
      source_agent_id: id,
      source_version_id: result.sourceVersionId,
      source_version_copied: result.version !== null,
    },
  });

  return ok({ agent: result.agent, version: result.version }, { status: 201, requestId });
}
