/** GET /api/v1/conversations/[id]/passagens — what the AI left for the next agent. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { agentNames } from "@/lib/users/attendant-name";

export const dynamic = "force-dynamic";

/**
 * Row limit. A conversation with dozens of handoffs is pathological (each is
 * an entire back-and-forth episode), but "pathological" does not mean "impossible":
 */
const HANDOFF_LIMIT = 20;

/** The columns read by the UI. A single literal — supabase-js infers the row type from the string's TYPE. */
const COLUMNS =
  "id, origin, reason_code, title, body, notes, content, attempts, customer_notified, notice_reason_code, case_id, created_at, acknowledged_at, acknowledged_by";

interface RouteParameters {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParameters): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "passagens_de_atendimento" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;

  const supabase = await createClient();

  // Confirm existence FIRST: without this, a conversation from another
  // organization would return `[]` with 200, which reads as "this conversation had no handoff …
  const { data: conversation } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const { data, error } = await supabase
    .from("customer_service_handoffs")
    .select(COLUMNS)
    .eq("conversation_id", id)
    .eq("organization_id", org.orgId)
    .order("created_at", { ascending: true })
    .limit(HANDOFF_LIMIT);

  if (error) {
    logger.error("[passagens] leitura falhou", {
      conversation_id: id,
      organization_id: org.orgId,
      error: error.message,
      requestId,
    });
    return fail("internal_error", t("Couldn't load the handoff's context."), 500, {
      requestId,
    });
  }

  const rows = data ?? [];
  const names = await agentNames(org.orgId, rows.map((row) => row.acknowledged_by));

  return ok(
    // `acknowledged_by` remains in the row even without a name: the ID is the
    // SOURCE OF TRUTH; the name is a courtesy.
    rows.map((row) => ({ ...row, reconhecido_por_nome: names.get(row.acknowledged_by ?? "") ?? null })),
    { requestId },
  );
}
