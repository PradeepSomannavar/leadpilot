
import { serviceForEvent } from "@/lib/atendimento/origem";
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
import { gapQualificaRetorno, segmentoCasa } from "./gap-de-retorno";

export const EVENTO_DE_RETORNO = "message.received";

export interface PointerDeRetorno {
  id: string;
  organization_id: string;
  active_version_id: string;
  threshold_minutes: number;
  segments: string[];
}

export interface EstadoDaConversaDeRetorno {
  is_group: boolean;
  is_blocked: boolean;
  force_human: boolean;
  assignee_kind: string | null;
  bot_silenced_until: string | null;
  tags: string[];
}

export interface EnrollmentVivoRef {
  pointer_id: string;
}

export interface GatilhoRetornoDb {
  carregaPointersDeRetorno(orgId: string): Promise<PointerDeRetorno[]>;
  carregaInboundAnterior(orgId: string, contactId: string, messageId: string): Promise<Date | null>;
  carregaEstadoDaConversa(
    orgId: string,
    conversationId: string,
    contactId: string,
  ): Promise<EstadoDaConversaDeRetorno | null>;
  carregaEnrollmentVivo(orgId: string, contactId: string): Promise<EnrollmentVivoRef | null>;
  carregaNoDeGatilho(orgId: string, versionId: string): Promise<NoDeGatilho | null>;

  carregaCanalDaConversa?(orgId: string, conversationId: string): Promise<string | null>;
  insereEnrollment(input: {
    service_origin?: unknown;
    event_id?: string;
    organization_id: string;
    pointer_id: string;
    version_id: string;
    contact_id: string;
    conversation_id: string;
    current_node_id: string;
    /**
     * `next_eval_at` OMITIDO de propósito: o `default now()` da 0147 decide. O
     * "agora" do processo ainda é FUTURO para o claim (now() do Postgres).
     */
    next_eval_at?: string;
    agent_id: string | null;
  }): Promise<{ inserted: boolean; id: string | null; reason?: "stale_origin" }>;
  insereEventoDoEnrollment(event: {
    organization_id: string;
    enrollment_id: string;
    node_id: string;
    event_type: string;
    payload: Record<string, unknown>;
    idempotency_key: string;
  }): Promise<void>;
}

export interface GatilhoRetornoSummary {
  matched: boolean;
  pointers_armados: number;
  pointers_barrados_pelo_gate: number;
  enrolled: number;
  skipped_existing: number;
  skipped_stale_origin?: number;
  skipped_gap: number;
  skipped_humano: number;
  skipped_grupo: number;
  skipped_bloqueado: number;

  contact_id: string | null;
}

export interface GatilhoRetornoDeps {
  db: GatilhoRetornoDb;
  gateDb: FollowupGateDb;
  clock: () => Date;
}

function textOrNullValue(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}

function empty(): GatilhoRetornoSummary {
  return {
    matched: false,
    pointers_armados: 0,
    pointers_barrados_pelo_gate: 0,
    enrolled: 0,
    skipped_existing: 0,
    skipped_gap: 0,
    skipped_humano: 0,
    skipped_grupo: 0,
    skipped_bloqueado: 0,
    contact_id: null,
  };
}

export function humanoNoComando(state: EstadoDaConversaDeRetorno, now: Date): boolean {
  if (state.force_human) return true;
  if (state.assignee_kind === "user") return true;
  const until = state.bot_silenced_until;
  if (!until) return false;
  if (until === "infinity") return true;
  const end = Date.parse(until);
  return !Number.isNaN(end) && end > now.getTime();
}


export async function aplicaGatilhoDeRetorno(
  deps: GatilhoRetornoDeps,
  row: EventRow,
): Promise<GatilhoRetornoSummary> {
  const summary = empty();
  if (row.event_type !== EVENTO_DE_RETORNO) return summary;

  const contactIdLocal = textOrNullValue(row.payload.contact_id);
  const conversationIdLocal = textOrNullValue(row.payload.conversation_id);
  const messageIdLocal = textOrNullValue(row.payload.message_id) ?? textOrNullValue(row.entity_id);
  if (!contactIdLocal || !conversationIdLocal || !messageIdLocal) return summary;
  summary.matched = true;
  summary.contact_id = contactIdLocal;

  const armed = await deps.db.carregaPointersDeRetorno(row.organization_id);
  summary.pointers_armados = armed.length;
  if (armed.length === 0) return summary;

  const stateLocal = await deps.db.carregaEstadoDaConversa(row.organization_id, conversationIdLocal, contactIdLocal);
  if (!stateLocal) return summary;
  if (stateLocal.is_group) {
    summary.skipped_grupo = armed.length;
    return summary;
  }
  if (stateLocal.is_blocked) {
    summary.skipped_bloqueado = armed.length;
    return summary;
  }
  if (humanoNoComando(stateLocal, deps.clock())) {
    summary.skipped_humano = armed.length;
    return summary;
  }

  const previous = await deps.db.carregaInboundAnterior(row.organization_id, contactIdLocal, messageIdLocal);
  const nowLocal = deps.clock();



  const channelConversation = (await deps.db.carregaCanalDaConversa?.(row.organization_id, conversationIdLocal)) ?? null;

  const live = await deps.db.carregaEnrollmentVivo(row.organization_id, contactIdLocal);

  for (const pointer of armed) {
    if (!gapQualificaRetorno(previous, nowLocal, pointer.threshold_minutes)) {
      summary.skipped_gap++;
      continue;
    }
    if (!segmentoCasa(pointer.segments, stateLocal.tags)) continue;

    if (live && live.pointer_id !== pointer.id) {


      summary.skipped_existing++;
      continue;
    }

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
      service_origin: row.payload.service_origin,
      event_id: row.id,
      organization_id: row.organization_id,
      pointer_id: pointer.id,
      version_id: pointer.active_version_id,
      contact_id: contactIdLocal,
      conversation_id: conversationIdLocal,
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
        event_type: "enrolled_by_inbound_after_silence",
        payload: {
          conversation_id: conversationIdLocal,
          message_id: messageIdLocal,
          event_log_id: row.id,
          threshold_minutes: pointer.threshold_minutes,
          previous_inbound_at: previous?.toISOString() ?? null,
        },
        idempotency_key: `gatilho-retorno:${row.id}`,
      });
    }
  }

  return summary;
}

export function createSupabaseGatilhoRetornoDb(admin: SupabaseClient): GatilhoRetornoDb {
  return {
    async carregaPointersDeRetorno(orgId) {
      const { data, error } = await admin
        .from("followup_flow_pointers")
        .select("id, organization_id, active_version_id, trigger_config, surface")
        .eq("organization_id", orgId)
        .eq("status", "active")
        .not("active_version_id", "is", null);
      if (error) throw new Error(error.message);

      const pointers: PointerDeRetorno[] = [];
      for (const row of (data ?? []) as Array<{
        id: string;
        organization_id: string;
        active_version_id: string | null;
        trigger_config: unknown;
        surface?: string | null;
      }>) {


        if (!row.active_version_id || row.surface === "atendimento") continue;
        const parsed = triggerConfigSchema.safeParse(row.trigger_config);
        if (!parsed.success || parsed.data.kind !== "inbound_after_silence") continue;
        pointers.push({
          id: row.id,
          organization_id: row.organization_id,
          active_version_id: row.active_version_id,
          threshold_minutes: parsed.data.params.threshold_minutes,
          segments: parsed.data.params.segments ?? [],
        });
      }
      return pointers;
    },

    async carregaInboundAnterior(orgId, contactId, messageId) {
      const { data, error } = await admin
        .from("messages")
        .select("sent_at")
        .eq("organization_id", orgId)
        .eq("contact_id", contactId)
        .eq("direction", "inbound")
        .neq("id", messageId)
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const raw = (data as { sent_at: string | null } | null)?.sent_at;
      if (!raw) return null;
      const at = new Date(raw);
      return Number.isNaN(at.getTime()) ? null : at;
    },

    async carregaEstadoDaConversa(orgId, conversationId, contactId) {
      const { data: conv, error: convErr } = await admin
        .from("conversations")
        .select("is_group, assignee_kind, bot_silenced_until")
        .eq("organization_id", orgId)
        .eq("id", conversationId)
        .maybeSingle();
      if (convErr) throw new Error(convErr.message);
      if (!conv) return null;
      const { data: contact, error: contErr } = await admin
        .from("contacts")
        .select("is_blocked, force_human, tags")
        .eq("organization_id", orgId)
        .eq("id", contactId)
        .maybeSingle();
      if (contErr) throw new Error(contErr.message);
      return {
        is_group: Boolean((conv as { is_group: boolean }).is_group),
        is_blocked: Boolean((contact as { is_blocked?: boolean } | null)?.is_blocked),
        force_human: Boolean((contact as { force_human?: boolean } | null)?.force_human),
        assignee_kind: (conv as { assignee_kind: string | null }).assignee_kind,
        bot_silenced_until: (conv as { bot_silenced_until: string | null }).bot_silenced_until,
        tags: Array.isArray((contact as { tags?: string[] } | null)?.tags)
          ? ((contact as { tags: string[] }).tags as string[])
          : [],
      };
    },

    async carregaEnrollmentVivo(orgId, contactId) {
      const { data, error } = await admin
        .from("followup_enrollments")
        .select("pointer_id")
        .eq("organization_id", orgId)
        .eq("contact_id", contactId)
        .in("status", ["active", "waiting_reply", "paused_handoff", "paused_manual"])
        .maybeSingle();
      if (error) throw new Error(error.message);
      const pointerId = (data as { pointer_id: string } | null)?.pointer_id;
      return pointerId ? { pointer_id: pointerId } : null;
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

    carregaCanalDaConversa(orgId, conversationId) {

      return canalDaConversaSupabase(admin, orgId, conversationId);
    },

    async insereEnrollment(input) {
      const { service_origin: _origin, event_id, ...values } = input;
      const boundary = event_id
        ? await serviceForEvent(admin, input.organization_id, event_id, input.contact_id)
        : null;
      if (!boundary) return { inserted: false, id: null, reason: "stale_origin" };
      const { data, error } = await admin
        .from("followup_enrollments")
        .insert({
          ...values,
          conversation_id: boundary.conversation_id,
          service_boundary: boundary,
        })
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
  };
}
