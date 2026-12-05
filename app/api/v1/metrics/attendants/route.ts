/** GET /api/v1/metrics/attendants — metrics per owner (spec 13 §6). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { isServiceRoleConfigured } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { normalizarEtiqueta } from "@/lib/metrics/mediana-e-recorte-por-etiqueta";
import { membrosDaOrganizacao } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  owner_user_id: z.string().uuid().optional(),
  // #3212: contact tag whose conversations are left out of the count. The 120-
  // character ceiling is that of a typeable tag;
  excluir_etiqueta: z.string().max(120).optional(),
});

interface AttendantRow {
  user_id: string;
  won: number;
  lost: number;
  conversations_handled: number;
  avg_first_response_seconds: number | null;
  /** #3212: the median sits ALONGSIDE the average; `null` = not measured, never 0. */
  median_first_response_seconds: number | null;
}

interface MetricsPayload {
  funnel: { stage_id: string; stage_name: string; position: number; count: number }[];
  attendants: AttendantRow[];
  /** #3212: the tag used in the split (`null` = no split). */
  excluded_tag?: string | null;
  /** #3212: conversations in the window that the tag left out of the count. */
  excluded_conversations?: number;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // spec 13 §6.1: agent floor (sees their own); RLS gates the manager+ comparison.
  const authz = await requireRole("agent", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    owner_user_id: url.searchParams.get("owner_user_id") ?? undefined,
    excluir_etiqueta: url.searchParams.get("excluir_etiqueta") ?? undefined,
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

  const supabase = await createClient();
  // #3212: the split tag goes through the SAME normalization as the database
  // (`normalizarEtiqueta` = the RPC's `btrim`):
  const excludeTag = normalizarEtiqueta(parsed.data.excluir_etiqueta);
  const { data, error } = await supabase.rpc("fn_attendant_metrics", {
    p_org: activeOrg.orgId,
    p_from: from.toISOString(),
    p_to: to.toISOString(),
    p_owner: parsed.data.owner_user_id,
    p_excluir_etiqueta: excludeTag,
  });
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const metrics = (data ?? { funnel: [], attendants: [] }) as unknown as MetricsPayload;

  // Enriches each attendant with name/email (same pattern as /api/v1/team).
  const names = new Map<string, { name: string | null; email: string | null }>();
  if (isServiceRoleConfigured() && metrics.attendants.length > 0) {
    const admin = createAdminClient();
    const members = await membrosDaOrganizacao(
      admin,
      activeOrg.orgId,
      metrics.attendants.map((a) => a.user_id),
    );
    await Promise.all(
      metrics.attendants
        .filter((a) => members.has(a.user_id))
        .map(async (a) => {
          const { data: userRes } = await admin.auth.admin.getUserById(a.user_id);
          const u = userRes?.user;
          names.set(a.user_id, {
            name: (u?.user_metadata?.full_name as string | undefined) ?? null,
            email: u?.email ?? null,
          });
        }),
    );
  }

  const attendants = metrics.attendants.map((a) => ({
    ...a,
    // #3212: `?? null` is deliberate — a row without the field (database before 0754)
    // becomes "not measured", never `undefined` that vanishes from the JSON nor `0` that lies.
    median_first_response_seconds: a.median_first_response_seconds ?? null,
    name: names.get(a.user_id)?.name ?? null,
    email: names.get(a.user_id)?.email ?? null,
  }));

  return ok(
    {
      window: { from: from.toISOString(), to: to.toISOString() },
      owner_user_id: parsed.data.owner_user_id ?? null,
      // #3212: the split is DECLARED in the response — which tag and how many
      // conversations in the window it left out of the count (0 when there was no split).
      excluded_tag: metrics.excluded_tag ?? null,
      excluded_conversations: metrics.excluded_conversations ?? 0,
      funnel: metrics.funnel,
      attendants,
    },
    { requestId },
  );
}
