import { serviceForEvent } from "@/lib/atendimento/origem";
/** Gatilho LEAD CRIADO (`trigger_config.kind='lead_created'`). */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { aiEventInAssistedMode } from "@/lib/automation/parada-no-assistido";
import { ORIGEM_DA_PLANILHA } from "@/lib/leads/planilha";
import { normalizarTag } from "@/lib/contacts/tag-normalizada";
import { flowGraphSchema } from "./graph-schema";
import { triggerConfigSchema } from "./api-schemas";
import {
  decidirAgenteDoEnrollmentAutomatico,
  noDeGatilhoDoGrafo,
  type FollowupGateDb,
  type NoDeGatilho,
} from "./agent-followup-gate";

export const EVENTO_DE_LEAD_CRIADO = "lead.created";


export interface FiltroDeLead {
  pipelineId?: string;
  tag?: string;
}

export interface PointerDeLead {
  id: string;
  organization_id: string;
  active_version_id: string;
  filtro?: FiltroDeLead;
}


export interface CartaoDoNegocio {
  contactId: string | null;
  pipelineId: string | null;
  tags: string[];
}

export interface GatilhoLeadDb {
  carregaPointersDeLead(orgId: string): Promise<PointerDeLead[]>;
  carregaCartaoDoNegocio(orgId: string, leadId: string): Promise<CartaoDoNegocio | null>;
  carregaNoDeGatilho(orgId: string, versionId: string): Promise<NoDeGatilho | null>;
  insereEnrollment(input: {
    service_origin?: unknown;
    event_id?: string;
    organization_id: string;
    pointer_id: string;
    version_id: string;
    contact_id: string;
    current_node_id: string;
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

export interface GatilhoLeadSummary {
  matched: boolean;
  pointers_armados: number;
  pointers_barrados_pelo_gate: number;
  enrolled: number;
  skipped_existing: number;
  skipped_stale_origin?: number;

  parados_no_assistido?: number;

  fora_do_filtro?: number;
  sem_contato: number;
  vindos_de_planilha: number;
}

export interface GatilhoLeadDeps {
  db: GatilhoLeadDb;
  gateDb: FollowupGateDb;
  clock: () => Date;
}

function textOrNullValue(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}


export function casaComOFiltro(
  filter: FiltroDeLead | undefined,
  card: CartaoDoNegocio,
): boolean {
  if (!filter) return true;
  if (filter.pipelineId && card.pipelineId !== filter.pipelineId) return false;
  if (filter.tag) {
    const target = normalizarTag(filter.tag);
    if (!card.tags.some((t) => normalizarTag(t) === target)) return false;
  }
  return true;
}

function empty(): GatilhoLeadSummary {
  return {
    matched: false,
    pointers_armados: 0,
    pointers_barrados_pelo_gate: 0,
    enrolled: 0,
    skipped_existing: 0,
    sem_contato: 0,
    vindos_de_planilha: 0,
  };
}

export async function aplicaGatilhoDeLead(
  deps: GatilhoLeadDeps,
  row: EventRow,
): Promise<GatilhoLeadSummary> {
  const summary = empty();
  if (row.event_type !== EVENTO_DE_LEAD_CRIADO) return summary;
  if (row.entity_kind !== "crm_lead") return summary;

  const dealId = textOrNullValue(row.entity_id);
  if (!dealId) return summary;
  summary.matched = true;

  const armed = await deps.db.carregaPointersDeLead(row.organization_id);
  summary.pointers_armados = armed.length;
  if (armed.length === 0) return summary;

  if (row.metadata?.via === ORIGEM_DA_PLANILHA) {
    summary.vindos_de_planilha = armed.length;
    return summary;
  }

  const cardLocal = await deps.db.carregaCartaoDoNegocio(row.organization_id, dealId);
  if (!cardLocal?.contactId) {
    summary.sem_contato = armed.length;
    return summary;
  }
  const contactIdLocal = cardLocal.contactId;


  if (aiEventInAssistedMode(row)) {
    summary.parados_no_assistido = armed.length;
    return summary;
  }

  for (const pointer of armed) {

    if (!casaComOFiltro(pointer.filtro, cardLocal)) {
      summary.fora_do_filtro = (summary.fora_do_filtro ?? 0) + 1;
      continue;
    }
    const inOfTrigger = await deps.db.carregaNoDeGatilho(row.organization_id, pointer.active_version_id);
    if (!inOfTrigger) continue;


    const { agentId, barrado: blocked } = await decidirAgenteDoEnrollmentAutomatico(
      deps.gateDb,
      row.organization_id,
      pointer.id,
      inOfTrigger.pedeAgente,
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
        event_type: "enrolled_by_lead_created",
        payload: { lead_id: dealId, event_log_id: row.id },
        idempotency_key: `gatilho-lead:${row.id}`,
      });
    }
  }

  return summary;
}

export function createSupabaseGatilhoLeadDb(admin: SupabaseClient): GatilhoLeadDb {
  return {
    async carregaPointersDeLead(orgId) {
      const { data, error } = await admin
        .from("followup_flow_pointers")
        .select("id, organization_id, active_version_id, trigger_config, surface")
        .eq("organization_id", orgId)
        .eq("status", "active")
        .not("active_version_id", "is", null);
      if (error) throw new Error(error.message);

      const pointers: PointerDeLead[] = [];
      for (const row of (data ?? []) as Array<{
        id: string;
        organization_id: string;
        active_version_id: string | null;
        trigger_config: unknown;
        surface?: string | null;
      }>) {


        if (!row.active_version_id || row.surface === "atendimento") continue;
        const parsed = triggerConfigSchema.safeParse(row.trigger_config);
        if (!parsed.success || parsed.data.kind !== "lead_created") continue;


        const params = parsed.data.params;
        const filterLocal: FiltroDeLead = {};
        if (params?.pipeline_id) filterLocal.pipelineId = params.pipeline_id;
        if (params?.tag) filterLocal.tag = params.tag;
        pointers.push({
          id: row.id,
          organization_id: row.organization_id,
          active_version_id: row.active_version_id,
          ...(filterLocal.pipelineId || filterLocal.tag ? { filtro: filterLocal } : {}),
        });
      }
      return pointers;
    },

    async carregaCartaoDoNegocio(orgId, leadId) {
      const { data, error } = await admin
        .from("crm_leads")
        .select("contact_id, pipeline_id, tags")
        .eq("id", leadId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const rowLocal = data as { contact_id: string | null; pipeline_id: string | null; tags: string[] | null };
      return {
        contactId: rowLocal.contact_id ?? null,
        pipelineId: rowLocal.pipeline_id ?? null,
        tags: Array.isArray(rowLocal.tags) ? rowLocal.tags : [],
      };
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
      return noDeGatilhoDoGrafo(flowGraphSchema.parse(data.graph));
    },

    async insereEnrollment(input) {
      const { service_origin: _origin, event_id, ...values } = input;
      const boundary = event_id
        ? await serviceForEvent(admin, input.organization_id, event_id, input.contact_id)
        : null;
      if (!boundary) return { inserted: false, id: null, reason: "stale_origin" };
      const { data, error } = await admin
        .from("followup_enrollments")
        .insert({ ...values, conversation_id: boundary.conversation_id, service_boundary: boundary })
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
