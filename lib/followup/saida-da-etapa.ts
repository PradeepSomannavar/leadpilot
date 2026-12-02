import { EVENTO_DE_ETAPA } from "./gatilho-etapa";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { triggerConfigSchema } from "./api-schemas";
import type { EnrollmentPatch } from "./engine";
import type { EnrollmentStatus } from "./node-handlers";


export const EVENTO_DE_SAIDA = "cancelled_by_stage_change";


export const MOTIVO_DA_SAIDA = "Lead left the follow-up's stage";


export const PREFIXO_DO_ATOR_DO_FLUXO = "followup:";


export function atorDoProprioFluxo(enrollmentId: string): string {
  return `${PREFIXO_DO_ATOR_DO_FLUXO}${enrollmentId}`;
}


export const STATUS_QUE_MORREM: readonly EnrollmentStatus[] = ["active", "waiting_reply", "dormente"];


export interface PointerDaSaida {
  id: string;
  stage_id: string;
}


export interface InscricaoAlcancavel {
  id: string;
  pointer_id: string;
  status: EnrollmentStatus;
  current_node_id: string;
}

export interface SaidaDaEtapaDb {

  carregaPointersDaEtapa(orgId: string, stageId: string): Promise<PointerDaSaida[]>;

  carregaContatoDoNegocio(orgId: string, leadId: string): Promise<string | null>;

  carregaInscricoesVivas(
    orgId: string,
    contactId: string,
    pointerIds: readonly string[],
  ): Promise<InscricaoAlcancavel[]>;
  /** `inserted:false` = a chave idempotente já existia (re-drain): não reaplicar. */
  insereEventoDoEnrollment(event: {
    organization_id: string;
    enrollment_id: string;
    node_id: string;
    event_type: string;
    payload: Record<string, unknown>;
    idempotency_key: string;
  }): Promise<{ inserted: boolean }>;

  cancelaInscricao(id: string, orgId: string, patch: EnrollmentPatch): Promise<boolean>;
}

export interface SaidaDaEtapaSummary {

  matched: boolean;
  pointers_armados: number;
  inscricoes_encontradas: number;
  canceladas: number;

  ja_encerradas: number;
  sem_contato: number;

  proprio_ator: number;
}

export interface SaidaDaEtapaDeps {
  db: SaidaDaEtapaDb;
  clock: () => Date;
}

function textOrNullValue(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}

function empty(): SaidaDaEtapaSummary {
  return {
    matched: false,
    pointers_armados: 0,
    inscricoes_encontradas: 0,
    canceladas: 0,
    ja_encerradas: 0,
    sem_contato: 0,
    proprio_ator: 0,
  };
}

function patchOfCancellation(clock: () => Date): EnrollmentPatch {
  return {
    status: "cancelled",
    cancel_reason: MOTIVO_DA_SAIDA,
    next_eval_at: null,
    claimed_until: null,
    completed_at: clock().toISOString(),
    updated_at: clock().toISOString(),
  };
}


export async function aplicaSaidaDaEtapa(
  deps: SaidaDaEtapaDeps,
  row: EventRow,
): Promise<SaidaDaEtapaSummary> {
  const summary = empty();
  if (row.event_type !== EVENTO_DE_ETAPA) return summary;

  const stageOfOrigin = textOrNullValue(row.payload.from_stage_id);
  const stageOfDestination = textOrNullValue(row.payload.to_stage_id);
  const dealId = textOrNullValue(row.entity_id);


  if (!stageOfOrigin || !stageOfDestination || !dealId) return summary;

  if (stageOfOrigin === stageOfDestination) return summary;
  summary.matched = true;

  const armed = await deps.db.carregaPointersDaEtapa(row.organization_id, stageOfOrigin);
  summary.pointers_armados = armed.length;


  if (armed.length === 0) return summary;

  const contactIdLocal = await deps.db.carregaContatoDoNegocio(row.organization_id, dealId);
  if (!contactIdLocal) {
    summary.sem_contato = 1;
    return summary;
  }

  const enrollments = await deps.db.carregaInscricoesVivas(
    row.organization_id,
    contactIdLocal,
    armed.map((p) => p.id),
  );
  summary.inscricoes_encontradas = enrollments.length;
  if (enrollments.length === 0) return summary;

  const stageByPointer = new Map(armed.map((p) => [p.id, p.stage_id]));
  const patch = patchOfCancellation(deps.clock);


  const authorOfEvent = textOrNullValue(row.metadata.actor_id);

  for (const enrollment of enrollments) {


    if (authorOfEvent !== null && authorOfEvent === atorDoProprioFluxo(enrollment.id)) {
      summary.proprio_ator += 1;
      continue;
    }

    // A inscrição PRIMEIRO, a guarda de status depois: um cancelamento
    // concorrente (opt-out, handoff) que chegou antes não é sobrescrito aqui.
    if (!STATUS_QUE_MORREM.includes(enrollment.status)) continue;

    const { inserted } = await deps.db.insereEventoDoEnrollment({
      organization_id: row.organization_id,
      enrollment_id: enrollment.id,
      node_id: enrollment.current_node_id,
      event_type: EVENTO_DE_SAIDA,
      payload: {
        lead_id: dealId,
        from_stage_id: stageOfOrigin,
        to_stage_id: stageOfDestination,
        pointer_id: enrollment.pointer_id,
        stage_id: stageByPointer.get(enrollment.pointer_id) ?? stageOfOrigin,
        event_log_id: row.id,
      },
      idempotency_key: `saida-da-etapa:${row.id}:${enrollment.id}`,
    });

    if (!inserted) continue;

    if (await deps.db.cancelaInscricao(enrollment.id, row.organization_id, patch)) summary.canceladas += 1;
    else summary.ja_encerradas += 1;
  }

  return summary;
}

// Adapter de produção — `SaidaDaEtapaDb` sobre o client service-role real.

export function createSupabaseSaidaDaEtapaDb(admin: SupabaseClient): SaidaDaEtapaDb {
  return {
    async carregaPointersDaEtapa(orgId, stageId) {
      const { data, error } = await admin
        .from("followup_flow_pointers")
        .select("id, trigger_config, surface, status, active_version_id")
        .eq("organization_id", orgId)
        .eq("status", "active")
        .not("active_version_id", "is", null);
      if (error) throw new Error(error.message);

      const pointers: PointerDaSaida[] = [];
      for (const raw of (data ?? []) as Array<{
        id: string;
        trigger_config: unknown;
        surface?: string | null;
      }>) {


        if (raw.surface === "atendimento") continue;
        const parsed = triggerConfigSchema.safeParse(raw.trigger_config);
        if (!parsed.success || parsed.data.kind !== "stage_change") continue;
        if (parsed.data.params.stage_id !== stageId) continue;
        pointers.push({ id: raw.id, stage_id: parsed.data.params.stage_id });
      }
      return pointers;
    },

    async carregaContatoDoNegocio(orgId, leadId) {
      const { data, error } = await admin
        .from("crm_leads")
        .select("contact_id")
        .eq("id", leadId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.contact_id ?? null;
    },

    async carregaInscricoesVivas(orgId, contactIdLocal2, pointerIds) {
      if (pointerIds.length === 0) return [];
      const { data, error } = await admin
        .from("followup_enrollments")
        .select("id, pointer_id, status, current_node_id")
        .eq("organization_id", orgId)
        .eq("contact_id", contactIdLocal2)
        .in("pointer_id", [...pointerIds])
        .in("status", [...STATUS_QUE_MORREM]);
      if (error) throw new Error(error.message);
      return ((data ?? []) as Array<{ id: string; pointer_id: string; status: string; current_node_id: string }>).map(
        (e) => ({
          id: e.id,
          pointer_id: e.pointer_id,
          status: e.status as EnrollmentStatus,
          current_node_id: e.current_node_id,
        }),
      );
    },

    async insereEventoDoEnrollment(eventLocal) {
      const { error } = await admin.from("followup_enrollment_events").insert(eventLocal);
      // 23505 é o índice de idempotência: re-drain do mesmo evento, caminho normal.
      if (error) {
        if (error.code === "23505") return { inserted: false };
        throw new Error(error.message);
      }
      return { inserted: true };
    },

    async cancelaInscricao(id, orgId, patch) {


      const { data, error } = await admin
        .from("followup_enrollments")
        .update(patch)
        .eq("id", id)
        .eq("organization_id", orgId)
        .in("status", [...STATUS_QUE_MORREM])
        .select("id");
      if (error) throw new Error(error.message);
      return (data ?? []).length > 0;
    },
  };
}
