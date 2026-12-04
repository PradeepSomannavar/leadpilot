import type { SupabaseClient } from "@supabase/supabase-js";

import type { Logger } from "@/lib/agent-engine/obs/logger";


export const TITULO_LACO_EVENT_LOG_DEGRADADO =
  "Fast event processing is in degraded mode";

const BODY_LOOP_EVENT_LOG_DEGRADED =
  "Fast event_log processing didn't load on this worker. The safety cron keeps processing the queue, but automations and derived effects may take up to about 1 minute longer. Whoever administers the installation should review the worker.";

type NoticeState = "degradado" | "saudavel";


export async function sincronizarAvisoDoLacoDeEventLog(
  admin: SupabaseClient,
  state: NoticeState,
  log: Logger,
): Promise<void> {
  try {
    if (state === "saudavel") {
      const { error } = await admin
        .from("agent_inbox_items")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .eq("kind", "other")
        .eq("title", TITULO_LACO_EVENT_LOG_DEGRADADO)
        .eq("status", "open");
      if (error) throw new Error(`resolve notification: ${error.message}`);
      return;
    }

    const { data: organizations, error: errorOrganizations } = await admin
      .from("organizations")
      .select("id");
    if (errorOrganizations) throw new Error(`list organizations: ${errorOrganizations.message}`);

    const ids = (organizations ?? []).map((o) => o.id as string).filter(Boolean);
    if (ids.length === 0) return;

    const { data: existing, error: errorExisting } = await admin
      .from("agent_inbox_items")
      .select("organization_id")
      .eq("kind", "other")
      .eq("title", TITULO_LACO_EVENT_LOG_DEGRADADO)
      .eq("status", "open");
    if (errorExisting) throw new Error(`list existing notifications: ${errorExisting.message}`);

    const alreadyNotified = new Set(
      (existing ?? [])
        .map((item) => item.organization_id as string | null)
        .filter((id): id is string => typeof id === "string"),
    );
    const missing = ids.filter((id) => !alreadyNotified.has(id));
    if (missing.length === 0) return;

    const { error: errorInsert } = await admin.from("agent_inbox_items").insert(
      missing.map((organization_id) => ({
        organization_id,
        kind: "other",
        severity: "warn",
        title: TITULO_LACO_EVENT_LOG_DEGRADADO,
        body: BODY_LOOP_EVENT_LOG_DEGRADED,
        ref_kind: null,
        ref_id: null,
      })),
    );
    if (errorInsert) throw new Error(`open notification: ${errorInsert.message}`);
  } catch (err) {


    log.warn("event-log drain: falhei ao sincronizar o aviso de degradação na Central", {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    });
  }
}
