/**
 * GET /api/v1/ai/cases/:id — case details + timeline (spec 15 §7, Wave 5).
 * Read-only via PostgREST, organization-scoped, honest 404.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { visibleCaseConversations, readTicket } from "@/lib/escalation/chamados";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agent_cases" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;

  let caseRecord;
  try {
    // The scope is resolved through the SESSION client and covers only THIS case — not the
    // entire organization.
    const visibleTo = await visibleCaseConversations(await createClient(), org.orgId, {
      caseId: id,
    });
    caseRecord = await readTicket(createAdminClient(), org.orgId, id, { visiveisPara: visibleTo });
  } catch (error) {
    // Same fix as the list route (see the `catch` in `app/api/v1/ai/cases/route.ts`):
    logger.error("[ai/cases] falha ao carregar o caso", {
      requestId,
      organizationId: org.orgId,
      caseId: id,
      erro: error instanceof Error ? error.message : String(error),
    });
    return fail("internal_error", t("Failed to load the case."), 500, { requestId });
  }
  if (!caseRecord) return fail("not_found", t("Case not found."), 404, { requestId });

  return ok(caseRecord, { requestId });
}
