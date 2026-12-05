/** GET /api/v1/metrics/serie — the evolution of wins over time (issue #3024, slice 1). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import {
  agregarGanhos,
  totalDeGanhos,
  type FechamentoDeGanho,
  type Granularidade,
} from "@/lib/metrics/serie-temporal";
import { createClient } from "@/lib/supabase/server";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * Read ceiling: up to 5 pages of 1000, above that the response says `truncado`.
 * PAGINATED, not `.limit(5000)`:
 */
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  // Granularity outside the list is REFUSED (422) — never treated as "day".
  granularidade: z.enum(["dia", "semana", "mes"]).optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // Agent floor (sees their own); RLS guarantees each row's scope.
  const authz = await requireRole("agent", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    granularidade: url.searchParams.get("granularidade") ?? undefined,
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
  const de = from.toISOString();
  const until = to.toISOString();
  const granularity: Granularidade = parsed.data.granularidade ?? "dia";

  const supabase = await createClient();

  // FAILS OPEN on the timezone, like `fusoDaOrganizacao`: a read that fails or a value
  // `Intl` refuses falls back to the product default — a day of difference in the …
  const { data: organization } = await supabase
    .from("organizations")
    .select("timezone")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  const timezone = fusoUtilizavel((organization as { timezone?: string | null } | null)?.timezone);

  // DESCENDING order: if the ceiling cuts, the most RECENT period is left.
  const wins: FechamentoDeGanho[] = [];
  let windowTotal: number | null = null;
  let finished = false;
  for (let page = 0; page < MAX_PAGES && !finished; page++) {
    const start = wins.length;
    const { data, error, count } = await supabase
      .from("crm_leads")
      .select("closed_at", page === 0 ? { count: "exact" } : undefined)
      .eq("organization_id", activeOrg.orgId)
      .eq("status", "won")
      .gte("closed_at", de)
      .lt("closed_at", until)
      .order("closed_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + PAGE_SIZE - 1);
    if (error) return fail("internal_error", error.message, 500, { requestId });
    if (page === 0) windowTotal = count;
    const batch = (data ?? []) as FechamentoDeGanho[];
    wins.push(...batch);
    finished = batch.length === 0 || (windowTotal !== null && wins.length >= windowTotal);
  }

  const buckets = agregarGanhos(wins, { from: de, to: until }, granularity, timezone);

  return ok(
    {
      window: { from: de, to: until },
      granularidade: granularity,
      baldes: buckets,
      // The total is the SUM of the buckets: the card title and the bucket table
      // show both, so they can't diverge.
      total: totalDeGanhos(buckets),
      truncado: !finished,
    },
    { requestId },
  );
}
