/** The revenue report. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { periodExceedsCap } from "@/lib/reports/builder/window";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const periodSchema = z.object({
  de: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid start date."),
  ate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid end date."),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "reports" });
  if (!authz.ok) return authz.response;

  const url = new URL(req.url);
  const today = new Date().toISOString().slice(0, 10);
  const firstOfMonth = `${today.slice(0, 7)}-01`;

  const parsed = periodSchema.safeParse({
    de: url.searchParams.get("de") ?? firstOfMonth,
    ate: url.searchParams.get("ate") ?? today,
  });
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "invalid period", 422, {
      requestId,
    });
  }
  if (parsed.data.de > parsed.data.ate) {
    // An inverted range would return zero for everything, which reads as
    // "we had no revenue" — the most convincing wrong answer this report could give.
    return fail("validation_failed", "The start date is after the end date.", 422, { requestId });
  }

  // The limit and calculation are shared with `/reports/comercial`.
  if (periodExceedsCap(parsed.data.de, parsed.data.ate)) {
    return fail("validation_failed", "The period can't be longer than 400 days.", 422, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_relatorio_financeiro", {
    p_org: authz.org.orgId,
    p_de: parsed.data.de,
    p_ate: parsed.data.ate,
  });

  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok(data, { requestId });
}
