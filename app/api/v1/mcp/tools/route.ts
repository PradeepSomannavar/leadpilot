/** GET /api/v1/mcp/tools */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG, fromDisabledCapability, fromDisabledModule } from "@/lib/mcp/tools/catalog";
import { organizationCapabilities } from "@/lib/organization/capacidades";
import { enabledModules as loadEnabledModules } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { joinCatalogWithHandlers } from "@/lib/mcp/tools/catalogo-servido";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authUser = await loadAuthUser();
  if (!authUser) return fail("unauthenticated", "Auth required.", 401, { requestId });
  const activeContext = await apiActiveOrganization(authUser, requestId);
  if (!activeContext.ok) return activeContext.response;
  const activeOrg = activeContext.org;
  if (!activeOrg) return fail("forbidden_tenant", "No active organization.", 403, { requestId });

  let availableTools;
  try {
    availableTools = joinCatalogWithHandlers(allTools, TOOL_CATALOG);
  } catch (err) {
    // A programming error, not user state: serving an unlabeled capability
    // would push the defect onto the clinic owner's screen.
    return fail(
      "internal_error",
      err instanceof Error ? err.message : "Inconsistent capability catalog.",
      500,
      { requestId },
    );
  }

  // Optional module disabled in the installation: the capability does not exist
  // here, so the UI does not offer it as a choice (doc 37).
  const admin = createAdminClient();
  const enabledModules = await loadEnabledModules(admin);
  const capabilities = await organizationCapabilities(admin, activeOrg.orgId);
  const schemaByName = new Map(allTools.map((t) => [t.name, t.inputSchema]));
  const tools = availableTools
    .filter((c) => !fromDisabledModule(c.id, enabledModules) && !fromDisabledCapability(c.id, capabilities))
    .map((capability) => ({
    ...capability,
    input_schema: z.toJSONSchema(z.object(schemaByName.get(capability.id) ?? {}), {
      target: "openapi-3.0",
    }),
  }));

  // Disabled by the ORGANIZATION does not mean "no longer exists":
  const disabled_by_organization = availableTools
    .filter((c) => !fromDisabledModule(c.id, enabledModules) && fromDisabledCapability(c.id, capabilities))
    .map((c) => c.id);

  return ok({ tools, desligadas_pela_organizacao: disabled_by_organization }, { requestId });
}
