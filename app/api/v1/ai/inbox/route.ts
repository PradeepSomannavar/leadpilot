/**
 * Visible Operation Epic (F1) — the agent's notice center.
 * GET → agent_inbox_items of the org (default: open). Open:
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isNoticeVisibleTo, INBOX_MINIMUM_ROLE, resolveNoticeDestinations } from "@/lib/ai/inbox-destination";
import { attachPaymentLink } from "@/lib/billing/notification-center";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** Open queue order: the top layer comes out whole before the next one. */
const GRAVIDADES = ["critical", "warn", "info"] as const;

const querySchema = z.object({
  status: z.enum(["open", "ack", "resolved", "all"]).default("open"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole(INBOX_MINIMUM_ROLE, { requestId, resource: "agent_inbox_items" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org } = authz;
  // A notice with a recipient (0689) only shows up for them — in the list AND in the bell.
  const visible = isNoticeVisibleTo(authz.user.id);

  const parsed = querySchema.safeParse(
    Object.fromEntries(new URL(req.url).searchParams.entries()),
  );
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { status, limit } = parsed.data;

  const admin = createAdminClient();
  const queryRows = (severity?: (typeof GRAVIDADES)[number]) => {
    let query = admin
      .from("agent_inbox_items")
      .select("id, kind, severity, title, body, ref_kind, ref_id, status, created_at")
      .eq("organization_id", org.orgId)
      .or(visible)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (status !== "all") query = query.eq("status", status);
    if (severity) query = query.eq("severity", severity);
    return query;
  };
  // Sorting the N most recent in memory would hide an older critical one
  // that didn't fit in the N:
  const resultados = await Promise.all(
    status === "open" ? GRAVIDADES.map((g) => queryRows(g)) : [queryRows()],
  );
  if (resultados.some((r) => r.error)) {
    return fail("internal_error", t("Failed to load the notices."), 500, { requestId });
  }
  const data = resultados.flatMap((r) => r.data ?? []).slice(0, limit);

  const { count: openCount } = await admin
    .from("agent_inbox_items")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.orgId)
    .or(visible)
    .eq("status", "open");

  const withRecipients = await resolveNoticeDestinations(await createClient(), org.orgId, org.role, data);
  const items = await attachPaymentLink(admin, org.orgId, org.role, withRecipients);
  return ok({ items, open_count: openCount ?? 0 }, { requestId });
}
