/** GET/POST /api/v1/cron/snooze-watcher — Wave 5.3 (per-conversation snooze). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";

export const dynamic = "force-dynamic";

/** Maximum conversations processed per invocation (safety cap). */
const SCAN_LIMIT = 200;

interface DueConversation {
  id: string;
  organization_id: string;
  snoozed_at: string | null;
  last_inbound_at: string | null;
  status: string;
}

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "const admin",
  "const nowIso",
  "const {data, error}",
  "if (queryError)",
  "const conversations",
  "let reopened",
  "for (c of conversations)",
  "if (reopened > 0)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  // THE IDLE FLOOR (#3731): a conversation with an expired snooze is the only work of this run.
  if (await recursoOcioso("fila_de_soneca")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  const { data: due, error: queryError } = await admin
    .from("conversations")
    .select("id, organization_id, snoozed_at, last_inbound_at, status")
    .not("snooze_until", "is", null)
    .lte("snooze_until", nowIso)
    .limit(SCAN_LIMIT);

  if (queryError) {
    logger.error("[snooze-watcher] query failed", { error: queryError.message, requestId });
    return fail("internal_error", "Failed to query conversations.", 500, { requestId });
  }

  const conversations = (due ?? []) as DueConversation[];
  let reopened = 0;

  for (const c of conversations) {
    // Compare as Date, not string: two ISO timestamptz with subtly
    // different formats (Z vs +00:00, distinct precision fractions) would break the order …
    const leadReplied = !!(
      c.last_inbound_at &&
      c.snoozed_at &&
      new Date(c.last_inbound_at).getTime() > new Date(c.snoozed_at).getTime()
    );
    const clear = { snooze_until: null, snoozed_at: null, snoozed_by_user_id: null };
    const willReopen = !leadReplied && c.status !== "closed" && c.status !== "archived";
    const fields = willReopen ? { ...clear, status: "open", last_message_at: nowIso } : clear;

    // The clear is the atomic claim: `.not("snooze_until","is",null)` guarantees that only
    // whoever still sees the non-null snooze processes the row.
    const { data: claimed } = await admin
      .from("conversations")
      .update(fields)
      .eq("id", c.id)
      .not("snooze_until", "is", null)
      .select("id")
      .maybeSingle();
    if (!claimed) continue; // another tick already processed this conversation

    if (willReopen) {
      await admin.from("agent_inbox_items").insert({
        organization_id: c.organization_id,
        kind: "snooze_expired",
        severity: "warn",
        title: "Lead didn't reply in time",
        ref_kind: "conversation",
        ref_id: c.id,
      });
      reopened++;
    }
  }

  // See the comment in followup-flow-worker: a sweep that reopened nothing isn't
  // a mutation, and there's no reason to take a line in the audit.
  if (reopened > 0) {
    void audit({
      action: "conversation.snooze_watcher_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { scanned: conversations.length, reopened },
      requestId,
    });
  }

  return ok({ scanned: conversations.length, reopened }, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
