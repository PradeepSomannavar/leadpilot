import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { closeExpiredRequests, satisfactionSummary } from "@/lib/customer-service/satisfaction";
import { translate } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/v1/metrics/satisfaction — the AVERAGE and the COUNT of the satisfaction
 * survey (#4023), per period.
 */

export const dynamic = "force-dynamic";

const querySchema = z.object({
  de: z.string().datetime({ offset: true }).optional(),
  ate: z.string().datetime({ offset: true }).optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    de: url.searchParams.get("de") ?? undefined,
    ate: url.searchParams.get("ate") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid period."), 422, { requestId });
  }

  const admin = createAdminClient();
  try {
    const fechados = await closeExpiredRequests(admin, authz.org.orgId);
    const summary = await satisfactionSummary(admin, {
      organizationId: authz.org.orgId,
      de: parsed.data.de ?? null,
      ate: parsed.data.ate ?? null,
    });
    return ok({ ...summary, fechados_agora: fechados }, { requestId });
  } catch (error) {
    return fail(
      "internal_error",
      error instanceof Error ? error.message : t("We couldn't calculate satisfaction."),
      500,
      { requestId },
    );
  }
}
