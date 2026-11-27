/** GET /api/v1/ai/cases — lists the organization's human-handled cases (spec 15 §7, Wave 5). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { conversasVisiveisDosCasos, listarChamados } from "@/lib/escalacao/chamados";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  status: z.enum(["open", "resolved"]).default("open"),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agent_cases" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;

  const parsed = querySchema.safeParse(
    Object.fromEntries(new URL(req.url).searchParams.entries()),
  );
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  try {
    // Order matters: the scope is resolved through the SESSION client (RLS
    // applied) BEFORE the privileged read.
    const visibleTo = await conversasVisiveisDosCasos(await createClient(), org.orgId);
    const { chamados: cases, abertos } = await listarChamados(createAdminClient(), org.orgId, {
      estado: parsed.data.status === "open" ? "abertos" : "fechados",
      visiveisPara: visibleTo,
    });
    return ok({ cases: cases, open_count: abertos }, { requestId });
  } catch (error) {
    /** The `catch` used to be EMPTY, leaving the case queue with no recorded cause. */
    logger.error("[ai/cases] falha ao listar os chamados", {
      requestId,
      organizationId: org.orgId,
      erro: error instanceof Error ? error.message : String(error),
    });
    return fail("internal_error", t("Failed to load the cases."), 500, { requestId });
  }
}
