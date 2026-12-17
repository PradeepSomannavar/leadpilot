import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/ai/followup-flows — lists the active org's pointers (any member).
 * POST /api/v1/ai/followup-flows — creates a draft (manager+).
 */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

import { resolveAuthDual, tokenWriteLimit } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createFollowupFlowSchema } from "@/lib/followup/api-schemas";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const LIST_COLUMNS = "id, name, status, active_version_id, handoff_policy, updated_at";

/**
 * `?surface=atendimento` lists the service scripts (their screen arrives in
 * PR 3).
 */
export async function GET(req?: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req ?? new NextRequest("http://local/"), {
    requestId,
    resource: "followup_flows",
    role: "viewer",
    scope: "mcp:read",
  });
  if (!authz.ok) return authz.response;
  const { organizationId, supabase } = authz;

  const wantsServiceScripts = req?.nextUrl.searchParams.get("surface") === "atendimento";
  const base = supabase
    .from("followup_flow_pointers")
    .select(LIST_COLUMNS)
    .eq("organization_id", organizationId);
  const { data, error } = await (wantsServiceScripts
    ? base.eq("surface", "atendimento")
    : base.neq("surface", "atendimento")
  ).order("updated_at", { ascending: false });
  if (error) return fail("internal_error", error.message, 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "followup_flows",
    role: "manager",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.idioma ?? "en");
  const { organizationId, actor, apiTokenId, supabase } = authz;

  const cap = await tokenWriteLimit(authz, "followup_flows", requestId);
  if (cap) return cap;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = createFollowupFlowSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  // The service script is an optional installation module (doc 64): when off,
  // the door doesn't exist — 404, the same response as the external database being off.
  if (
    parsed.data.surface === "atendimento" &&
    !(await isModuleEnabled(createAdminClient(), "fluxos_atendimento"))
  ) {
    return fail("not_found", t("Flow not found."), 404, { requestId });
  }

  const { data: created, error: insErr } = await supabase
    .from("followup_flow_pointers")
    .insert({
      organization_id: organizationId,
      name: parsed.data.name,
      ...(parsed.data.surface !== undefined ? { surface: parsed.data.surface } : {}),
    })
    .select("*")
    .single();

  if (insErr || !created) {
    if (insErr?.code === "23505") {
      return fail("conflict", t("A flow with this name already exists."), 409, { requestId });
    }
    return fail("internal_error", insErr?.message ?? "followup_flow_insert_failed", 500, {
      requestId,
    });
  }

  void audit({
    action: "followup_flow.created",
    actorUserId: actor.type === "user" ? actor.id : null,
    actorApiTokenId: apiTokenId ?? null,
    organizationId,
    resourceType: "followup_flow_pointer",
    resourceId: created.id,
    requestId,
    metadata: { name: parsed.data.name },
  });

  return ok(created, { requestId, status: 201 });
}