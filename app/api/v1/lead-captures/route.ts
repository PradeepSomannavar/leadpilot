/** GET /api/v1/lead-captures — history of leads captured through forms. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import {
  decodeLeadCaptureCursor,
  encodeLeadCaptureCursor,
  leadCapturesQuerySchema,
} from "@/lib/schemas/lead-captures";

export const dynamic = "force-dynamic";

const COLUMNS =
  "id, received_at, source_name, webhook_source_id, lead_id, contact_id, outcome, reject_reason, " +
  "captured_name, captured_phone, captured_email, fields, utm, remote_ip, user_agent, origin";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", {
    requestId,
    resource: "lead_captures",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);
  const { org: activeOrg } = authz;

  const params = Object.fromEntries(new URL(req.url).searchParams.entries());
  const parsed = leadCapturesQuerySchema.safeParse(params);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const q = parsed.data;

  const supabase = await createClient();
  let query = supabase
    .from("webhook_lead_captures")
    .select(COLUMNS)
    .eq("organization_id", activeOrg.orgId)
    .order("received_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(q.limit + 1);

  if (q.source_id) query = query.eq("webhook_source_id", q.source_id);
  if (q.outcome) query = query.eq("outcome", q.outcome);
  if (q.from) query = query.gte("received_at", q.from);
  if (q.to) query = query.lte("received_at", q.to);
  if (q.q) {
    // Search fields people recognize: name, phone number, and email. Escape `%`
    // and `,` because PostgREST separates `or` branches with commas — a …
    const term = q.q.replace(/[%,()]/g, " ").trim();
    if (term) {
      query = query.or(
        `captured_name.ilike.%${term}%,captured_phone.ilike.%${term}%,captured_email.ilike.%${term}%`,
      );
    }
  }

  if (q.cursor) {
    const c = decodeLeadCaptureCursor(q.cursor);
    if (!c) return fail("invalid_cursor", t("Invalid cursor."), 400, { requestId });
    query = query.or(
      `received_at.lt.${c.received_at},and(received_at.eq.${c.received_at},id.lt.${c.id})`,
    );
  }

  const { data, error } = await query;
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const rows = data ?? [];
  const hasMore = rows.length > q.limit;
  const page = hasMore ? rows.slice(0, q.limit) : rows;
  const last = page[page.length - 1] as { received_at: string; id: string } | undefined;
  const nextCursor =
    hasMore && last
      ? encodeLeadCaptureCursor({ received_at: last.received_at, id: last.id })
      : null;

  return ok(page, { requestId, meta: { cursor: nextCursor, has_more: hasMore } });
}
