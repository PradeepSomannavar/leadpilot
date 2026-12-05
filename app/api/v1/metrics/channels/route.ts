/** GET /api/v1/metrics/channels — the REPORT BY CHANNEL (issue #2390). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { montarLinhas, type LinhaCanalBruta } from "@/lib/metrics/canais";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * How many days the window can cover. The ceiling limits what the report CLAIMS,
 * not the cost.
 */
const MAX_DAYS = 90;

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  owner_user_id: z.string().uuid().optional(),
});

interface MetricsPayload {
  channels: LinhaCanalBruta[];
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // `agent` floor: RLS is what separates "your own" from "the organization's".
  const authz = await requireRole("agent", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    owner_user_id: url.searchParams.get("owner_user_id") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const to = parsed.data.to ? new Date(parsed.data.to) : new Date();
  const from = parsed.data.from
    ? new Date(parsed.data.from)
    : new Date(to.getTime() - THIRTY_DAYS_MS);
  if (from.getTime() >= to.getTime()) {
    return fail("validation_failed", t("Invalid window: 'from' must be before 'to'."), 422, {
      requestId,
    });
  }

  // The ceiling is declared, not applied under the hood: the route refuses the window it
  // can't measure instead of returning a total that lies about the cut.
  const days = Math.ceil((to.getTime() - from.getTime()) / MS_PER_DAY);
  if (days > MAX_DAYS) {
    return fail(
      "validation_failed",
      t("Window of {dias} days: the channel report covers at most {maximo} days.")
        .replace("{dias}", String(days))
        .replace("{maximo}", String(MAX_DAYS)),
      422,
      { requestId },
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_channel_metrics", {
    p_org: activeOrg.orgId,
    p_from: from.toISOString(),
    p_to: to.toISOString(),
    p_owner: parsed.data.owner_user_id,
  });
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const metrics = (data ?? { channels: [] }) as unknown as MetricsPayload;

  return ok(
    {
      window: { from: from.toISOString(), to: to.toISOString() },
      owner_user_id: parsed.data.owner_user_id ?? null,
      // `montarLinhas` preserves `null` in the average (null ≠ 0) and sorts by volume.
      channels: montarLinhas(metrics.channels),
    },
    { requestId },
  );
}
