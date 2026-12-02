import { parseServiceBoundary, StaleServiceBoundaryError } from "@/lib/atendimento/fronteira";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { flowGraphSchema } from "./graph-schema";
import { triggerConfigSchema } from "./api-schemas";
import {
  canalDaConversaSupabase,
  decidirAgenteDoEnrollmentAutomatico,
  noDeGatilhoDoGrafo,
  type FollowupGateDb,
  type NoDeGatilho,
} from "./agent-followup-gate";


export const EVENTO_CASO_ABERTO = "ai.case_opened";
export const EVENTO_CASO_FECHADO = "ai.case_closed";


export const IDADE_MAXIMA_MS = 60 * 60 * 1000;


export interface PointerDeCaso {
  id: string;
  organization_id: string;
  active_version_id: string;
}

export interface GatilhoCasoDb {
  carregaPointersDeCaso(orgId: string): Promise<PointerDeCaso[]>;

  carregaContatoDaConversa(orgId: string, conversationId: string): Promise<string | null>;

  carregaCanalDaConversa?(orgId: string, conversationId: string): Promise<string | null>;
  carregaNoDeGatilho(orgId: string, versionId: string): Promise<NoDeGatilho | null>;
  insereEnrollment(input: {
    source_case_id?: string | null;
    organization_id: string;
    pointer_id: string;
    version_id: string;
    contact_id: string;
    conversation_id: string;
    current_node_id: string;
    agent_id: string | null;
    // `next_eval_at` OMITIDO de propósito: o `default now()` da 0147 decide. O
    // "agora" do processo é FUTURO para o `now()` do Postgres (17–34 ms medidos)
    // e o claim pularia o tick.
  }): Promise<{ inserted: boolean; id: string | null; reason?: "stale_origin" }>;
  insereEventoDoEnrollment(event: {
    organization_id: string;
    enrollment_id: string;
    node_id: string | null;
    event_type: string;
    payload: Record<string, unknown>;
    idempotency_key: string;
  }): Promise<void>;

  carregaVivosDoCaso(
    orgId: string,
    conversationId: string,
    pointerIds: string[],
  ): Promise<Array<{ id: string; current_node_id: string | null }>>;
  cancelaEnrollment(orgId: string, id: string): Promise<boolean>;
}

export interface GatilhoCasoSummary {

  matched: boolean;
  pointers_armados: number;
  pointers_barrados_pelo_gate: number;
  enrolled: number;
  skipped_existing: number;
  skipped_stale_origin?: number;

  sem_contato: number;
  cancelados: number;

  vencidos: number;
}

export interface GatilhoCasoDeps {
  db: GatilhoCasoDb;
  gateDb: FollowupGateDb;
  clock: () => Date;
}

function textOrNullValue(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}

function empty(): GatilhoCasoSummary {
  return {
    matched: false,
    pointers_armados: 0,
    pointers_barrados_pelo_gate: 0,
    enrolled: 0,
    skipped_existing: 0,
    sem_contato: 0,
    cancelados: 0,
    vencidos: 0,
  };
}


function passedOfCap(row: EventRow, now: Date): boolean {
  if (!row.created_at) return false;
  const emitted = Date.parse(row.created_at);
  if (Number.isNaN(emitted)) return false;
  return now.getTime() - emitted > IDADE_MAXIMA_MS;
}


export async function aplicaGatilhoDeCaso(
  deps: GatilhoCasoDeps,
  row: EventRow,
): Promise<GatilhoCasoSummary> {
  const summary = empty();
  const opened = row.event_type === EVENTO_CASO_ABERTO;
  const closed = row.event_type === EVENTO_CASO_FECHADO;
  if (!opened && !closed) return summary;

  const conversationId = textOrNullValue(row.payload.conversation_id);


  if (!conversationId) return summary;
  summary.matched = true;

  const armed = await deps.db.carregaPointersDeCaso(row.organization_id);
  summary.pointers_armados = armed.length;
  if (armed.length === 0) return summary;


  if (closed) {


    const live = await deps.db.carregaVivosDoCaso(
      row.organization_id,
      conversationId,
      armed.map((p) => p.id),
    );
    for (const liveLocal of live) {
      const ok = await deps.db.cancelaEnrollment(row.organization_id, liveLocal.id);
      if (!ok) continue;
      summary.cancelados++;
      await deps.db.insereEventoDoEnrollment({
        organization_id: row.organization_id,
        enrollment_id: liveLocal.id,
        node_id: liveLocal.current_node_id,
        event_type: "cancelled_by_case_closed",
        payload: {
          case_id: textOrNullValue(row.payload.case_id),
          conversation_id: conversationId,
          status_do_caso: textOrNullValue(row.payload.status),
          event_log_id: row.id,
        },
        idempotency_key: `gatilho-caso-fecha:${row.id}:${liveLocal.id}`,
      });
    }
    return summary;
  }

  // ---- ABRIU ----
  if (passedOfCap(row, deps.clock())) {
    // Contado, jamais `return` mudo: o invariante 6 do Sistema Vivo proíbe que
    // um mecanismo desista em silêncio de estado configurável.
    summary.vencidos = armed.length;
    return summary;
  }

  const contactId =
    textOrNullValue(row.payload.contact_id) ??
    (await deps.db.carregaContatoDaConversa(row.organization_id, conversationId));
  if (!contactId) {
    summary.sem_contato = armed.length;
    return summary;
  }



  const channelConversation = (await deps.db.carregaCanalDaConversa?.(row.organization_id, conversationId)) ?? null;

  for (const pointer of armed) {
    const inOfTrigger = await deps.db.carregaNoDeGatilho(row.organization_id, pointer.active_version_id);
    if (!inOfTrigger) continue;
    const { agentId, barrado: blocked } = await decidirAgenteDoEnrollmentAutomatico(
      deps.gateDb,
      row.organization_id,
      pointer.id,
      inOfTrigger.pedeAgente,
      channelConversation,
    );
    if (blocked) {
      summary.pointers_barrados_pelo_gate++;
      continue;
    }

    const { inserted, id, reason } = await deps.db.insereEnrollment({
      source_case_id: textOrNullValue(row.payload.case_id),
      organization_id: row.organization_id,
      pointer_id: pointer.id,
      version_id: pointer.active_version_id,
      contact_id: contactId,
      conversation_id: conversationId,
      current_node_id: inOfTrigger.id,
      agent_id: agentId,
    });
    if (!inserted) {
      if (reason === "stale_origin") summary.skipped_stale_origin = (summary.skipped_stale_origin ?? 0) + 1;
      else summary.skipped_existing++;
      continue;
    }
    summary.enrolled++;

    if (id) {
      await deps.db.insereEventoDoEnrollment({
        organization_id: row.organization_id,
        enrollment_id: id,
        node_id: inOfTrigger.id,
        event_type: "enrolled_by_case_opened",
        payload: {
          case_id: textOrNullValue(row.payload.case_id),
          conversation_id: conversationId,
          source: textOrNullValue(row.payload.source),
          event_log_id: row.id,
        },


        idempotency_key: `gatilho-caso:${row.id}`,
      });
    }
  }

  return summary;
}

// Adapter de produção — `GatilhoCasoDb` sobre o client service-role real.

export function createSupabaseGatilhoCasoDb(admin: SupabaseClient): GatilhoCasoDb {
  return {
    async carregaPointersDeCaso(orgId) {
      const { data, error } = await admin
        .from("followup_flow_pointers")
        .select("id, organization_id, active_version_id, trigger_config, surface")
        .eq("organization_id", orgId)
        .eq("status", "active")
        .not("active_version_id", "is", null);
      if (error) throw new Error(error.message);

      const pointers: PointerDeCaso[] = [];
      for (const row of (data ?? []) as Array<{
        id: string;
        organization_id: string;
        active_version_id: string | null;
        trigger_config: unknown;
        surface?: string | null;
      }>) {


        if (!row.active_version_id || row.surface === "atendimento") continue;


        const parsed = triggerConfigSchema.safeParse(row.trigger_config);
        if (!parsed.success || parsed.data.kind !== "case_opened") continue;
        pointers.push({
          id: row.id,
          organization_id: row.organization_id,
          active_version_id: row.active_version_id,
        });
      }
      return pointers;
    },

    async carregaContatoDaConversa(orgId, conversationId) {
      const { data, error } = await admin
        .from("conversations")
        .select("contact_id")
        .eq("id", conversationId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.contact_id ?? null;
    },

    carregaCanalDaConversa(orgId, conversationId) {

      return canalDaConversaSupabase(admin, orgId, conversationId);
    },

    async carregaNoDeGatilho(orgId, versionId) {
      const { data, error } = await admin
        .from("followup_flow_versions")
        .select("graph")
        .eq("organization_id", orgId)
        .eq("id", versionId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const graph = flowGraphSchema.parse(data.graph);
      return noDeGatilhoDoGrafo(graph);
    },

    async insereEnrollment(input) {
      const { source_case_id, ...values } = input;
      const { data: source, error: sourceError } = await admin.from("agent_cases").select("context_snapshot")
        .eq("organization_id", input.organization_id).eq("id", source_case_id ?? "").maybeSingle();
      if (sourceError) throw sourceError;
      const boundary = parseServiceBoundary(source?.context_snapshot?.service_boundary);
      if (!boundary) return { inserted: false, id: null, reason: "stale_origin" };
      try { await assertServiceBoundarySupabase(admin, boundary); } catch (error) {
        if (error instanceof StaleServiceBoundaryError) return { inserted: false, id: null, reason: "stale_origin" }; throw error;
      }
      const { data, error } = await admin
        .from("followup_enrollments")
        .insert({ ...values, service_boundary: boundary })
        .select("id")
        .maybeSingle();
      if (error) {

        if (error.code === "23505") return { inserted: false, id: null };
        throw new Error(error.message);
      }
      return { inserted: true, id: (data as { id: string } | null)?.id ?? null };
    },

    async insereEventoDoEnrollment(eventLocal) {
      const { error } = await admin.from("followup_enrollment_events").insert(eventLocal);
      if (error && error.code !== "23505") throw new Error(error.message);
    },

    async carregaVivosDoCaso(orgId, conversationId, pointerIds) {
      if (pointerIds.length === 0) return [];
      const { data, error } = await admin
        .from("followup_enrollments")
        .select("id, current_node_id")
        .eq("organization_id", orgId)
        .eq("conversation_id", conversationId)
        .in("pointer_id", pointerIds)
        .in("status", ["active", "waiting_reply", "paused_handoff", "paused_manual"]);
      if (error) throw new Error(error.message);
      return (data ?? []) as Array<{ id: string; current_node_id: string | null }>;
    },

    async cancelaEnrollment(orgId, id) {

      const { data, error } = await admin
        .from("followup_enrollments")
        .update({
          status: "cancelled",
          outcome: "handoff",
          cancel_reason: "case_closed",
          next_eval_at: null,
          claimed_until: null,
          completed_at: new Date().toISOString(),
        })
        .eq("organization_id", orgId)
        .eq("id", id)
        .in("status", ["active", "waiting_reply", "paused_handoff", "paused_manual"])
        .select("id");
      if (error) throw new Error(error.message);
      return (data ?? []).length > 0;
    },
  };
}
