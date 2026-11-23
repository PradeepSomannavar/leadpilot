/** A tenant's published agent — the last read the client portfolio needed. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { falhaDaEscritaDePlatformAdmin, requirePlatformAdmin, type PlatformAdminContext } from "@/lib/auth/requirePlatformAdmin";
import { createAdminClient } from "@/lib/supabase/admin";

const paramsSchema = z.object({ id: z.string().uuid() });

/** The version the engine runs. A `draft` never appears here as published. */
export interface TenantAgentVersion {
  id: string;
  version_number: number;
  status: string;
  provider: string;
  model: string;
  published_at: string | null;
  provisioning_origin: string | null;
}

export interface TenantAgent {
  id: string;
  name: string;
  kind: string;
  is_active: boolean;
  is_default: boolean;
  priority: number;
  published_version_id: string | null;
  /**
   * `null` when the agent has no published version — a valid value,
   * not an error:
   */
  published_version: TenantAgentVersion | null;
}

export interface TenantAgentsResponse {
  organization_id: string;
  agents: TenantAgent[];
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdmin();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) {
    return fail("validation_error", "Invalid tenant id", 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const orgId = parsed.data.id;

  const admin = createAdminClient();

  // Check that the tenant exists. Otherwise a missing organization would
  // return an empty list, which the screen would read as "client has no agent".
  const { data: org, error: orgError } = await admin
    .from("organizations")
    .select("id")
    .eq("id", orgId)
    .maybeSingle();
  if (orgError) {
    return fail("db_error", "Failed to fetch organization", 500, { requestId });
  }
  if (!org) {
    return fail("not_found", "Organization not found", 404, { requestId });
  }

  // `archived_at is null` because an archived agent serves no one. Listing it
  // would lead the operator to announce an agent that doesn't reply to anyone.
  const { data: agents, error: agentsError } = await admin
    .from("ai_agents")
    .select("id, name, kind, is_active, is_default, priority, published_version_id")
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .order("priority", { ascending: false });
  if (agentsError) {
    return fail("db_error", "Failed to fetch agents", 500, { requestId });
  }

  const versionIds = [
    ...new Set(
      (agents ?? [])
        .map((a) => a.published_version_id as string | null)
        .filter((v): v is string => v !== null),
    ),
  ];

  const versions: Record<string, TenantAgentVersion> = {};
  if (versionIds.length > 0) {
    // `eq("organization_id")` is not redundant: with the service role, this
    // route is responsible for tenant isolation.
    const { data: rows, error: versionsError } = await admin
      .from("ai_agent_versions")
      .select("id, version_number, status, provider, model, published_at, provisioning_origin")
      .eq("organization_id", orgId)
      .in("id", versionIds);
    if (versionsError) {
      return fail("db_error", "Failed to fetch agent versions", 500, { requestId });
    }
    for (const row of rows ?? []) {
      versions[row.id as string] = row as TenantAgentVersion;
    }
  }

  const agentsWithVersions: TenantAgent[] = (agents ?? []).map((a) => {
    const id = a.published_version_id as string | null;
    return {
      id: a.id as string,
      name: a.name as string,
      kind: a.kind as string,
      is_active: a.is_active as boolean,
      is_default: a.is_default as boolean,
      priority: a.priority as number,
      published_version_id: id,
      published_version: id ? (versions[id] ?? null) : null,
    };
  });

  // Every `admin/` read is audited in this repo, and the rationale applies here:
  // the operator just viewed the agent that serves another tenant's customers.
  void audit({
    action: "platform_admin.tenant_agents_viewed",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    organizationId: orgId,
    resourceType: "organization",
    resourceId: orgId,
    requestId,
    metadata: { agents: agentsWithVersions.length },
  });

  return ok<TenantAgentsResponse>({ organization_id: orgId, agents: agentsWithVersions }, { requestId });
}
