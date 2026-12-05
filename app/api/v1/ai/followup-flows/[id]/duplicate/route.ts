import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/ai/followup-flows/:id/duplicate — clones the pointer (manager+). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { copyName as buildCopyName } from "@/lib/followup/nome-da-copia";
import { flowDraft } from "@/lib/followup/rascunho";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const SOURCE_COLUMNS =
  "id, name, draft_graph, trigger_config, handoff_policy, send_when_assigned, surface, active_version_id";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteCtx = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  const authz = await requireRole("manager", { requestId, resource: "followup_flows" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  const supabase = await createClient();
  const { data: source, error: fetchErr } = await supabase
    .from("followup_flow_pointers")
    .select(SOURCE_COLUMNS)
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (fetchErr) return fail("internal_error", fetchErr.message, 500, { requestId });
  if (!source) return fail("not_found", t("Flow not found."), 404, { requestId });

  const { data: existingNames, error: namesError } = await supabase
    .from("followup_flow_pointers")
    .select("name")
    .eq("organization_id", activeOrg.orgId);
  if (namesError) return fail("internal_error", namesError.message, 500, { requestId });

  const draft_graph = await flowDraft(
    supabase,
    source as { draft_graph: unknown; active_version_id: string | null },
    activeOrg.orgId,
  );

  const copyName = buildCopyName(
    String(source.name),
    (existingNames ?? []).map((r) => String((r as { name: string }).name)),
  );

  const { data: copy, error: insErr } = await supabase
    .from("followup_flow_pointers")
    .insert({
      organization_id: activeOrg.orgId,
      name: copyName,
      status: "draft",
      draft_graph,
      trigger_config: source.trigger_config,
      handoff_policy: source.handoff_policy,
      // #3974 — the flow's option travels with the copy; duplicating can't silently fall back to the default.
      send_when_assigned: source.send_when_assigned === true,
      surface: source.surface ?? "followup",
    })
    .select("*")
    .single();

  if (insErr || !copy) {
    if (insErr?.code === "23505") {
      return fail("conflict", t("A flow with this name already exists."), 409, { requestId });
    }
    return fail("internal_error", insErr?.message ?? "followup_flow_duplicate_failed", 500, {
      requestId,
    });
  }

  void audit({
    action: "followup_flow.duplicated",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "followup_flow_pointer",
    resourceId: copy.id,
    requestId,
    metadata: { source_pointer_id: id, name: copyName },
  });

  return ok(copy, { requestId, status: 201 });
}
