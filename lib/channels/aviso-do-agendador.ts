import type { SupabaseClient } from "@supabase/supabase-js";

import type { Logger } from "@/lib/agent-engine/obs/logger";

export const TITULO_DO_AVISO_DO_AGENDADOR =
  "The scheduled connection pause isn't being applied";

export const CORPO_DO_AVISO_DO_AGENDADOR =
  "The maintenance window scheduler couldn't apply a tick: a window may have failed to pause or resume at the set time. The next attempt is automatic; if this warning stays open, check the scheduler log.";

const KIND_OF_NOTICE = "other";

export type EstadoDoAgendador =
  | { estado: "falhou"; motivo: string }
  | { estado: "saudavel" };

export async function sincronizarAvisoDoAgendador(
  admin: SupabaseClient,
  state: EstadoDoAgendador,
  log: Logger,
): Promise<void> {
  try {
    if (state.estado === "saudavel") {
      const { data: openItems, error: errorRead } = await admin
        .from("agent_inbox_items")
        .select("id")
        .eq("kind", KIND_OF_NOTICE)
        .eq("title", TITULO_DO_AVISO_DO_AGENDADOR)
        .eq("status", "open")
        .limit(1);
      if (errorRead) throw new Error(`read open notifications: ${errorRead.message}`);
      if ((openItems ?? []).length === 0) return;

      const { error } = await admin
        .from("agent_inbox_items")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .eq("kind", KIND_OF_NOTICE)
        .eq("title", TITULO_DO_AVISO_DO_AGENDADOR)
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
      .eq("kind", KIND_OF_NOTICE)
      .eq("title", TITULO_DO_AVISO_DO_AGENDADOR)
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
        kind: KIND_OF_NOTICE,
        severity: "warn" as const,
        title: TITULO_DO_AVISO_DO_AGENDADOR,
        body: CORPO_DO_AVISO_DO_AGENDADOR,
        ref_kind: null,
        ref_id: null,
      })),
    );
    if (errorInsert) throw new Error(`open notification: ${errorInsert.message}`);
    log.info("[channel-pause-scheduler] aviso do agendador aberto na Central", {
      organizacoes: missing.length,
      motivo: state.motivo.slice(0, 300),
    });
  } catch (err) {
    log.warn("[channel-pause-scheduler] falhei ao sincronizar o aviso do agendador na Central", {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    });
  }
}
