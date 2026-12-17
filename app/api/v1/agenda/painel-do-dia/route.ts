/** GET /api/v1/agenda/painel-do-dia?dia=YYYY-MM-DD — the daily dashboard, READ ONLY. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { todayInTimeZone } from "@/lib/calendar/week-seed";
import { readDailyDashboard } from "@/lib/calendar/daily-dashboard";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { isUsableTimeZone } from "@/lib/time/time-zones";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "The day is a date in the YYYY-MM-DD format." })
    .optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const parsed = querySchema.safeParse({
    dia: req.nextUrl.searchParams.get("dia") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  // The ORGANIZATION timezone defines the day. `fusoUtilizavel` never throws:
  const timezone = isUsableTimeZone(authz.org.timezone);
  const day = parsed.data.dia ?? todayInTimeZone(new Date(), timezone);

  const supabase = await createClient();
  try {
    const dashboard = await readDailyDashboard(supabase, authz.org.orgId, day, timezone);
    return ok(dashboard, { requestId });
  } catch (queryError) {
    return fail("internal_error", t("Couldn't read the day's dashboard right now."), 500, {
      details: { motivo: queryError instanceof Error ? queryError.message : String(queryError) },
      requestId,
    });
  }
}
