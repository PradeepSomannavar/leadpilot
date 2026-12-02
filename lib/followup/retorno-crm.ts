import { beginServiceAtOrigin } from "@/lib/atendimento/origem";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import type { ActivityType } from "@/lib/leads/activity-vocabulary";

import { resolveJanelaDeRetorno, type JanelaDeRetorno } from "./janela";
import {
  agendaRetorno,
  cancelaRetorno,
  listaRetornos,
  situacaoDoRetorno,
  type AgendaRetornoInput,
  type ResultadoDoAgendamento,
  type ResultadoDoCancelamento,
  type RetornoAgendado,
  type RetornoDb,
} from "./retorno";


const COLUMNS =
  "id, contact_id, next_run_at, enabled, payload, cancelled_at, cancel_reason, last_error";

interface CronRow {
  id: string;
  contact_id: string;
  next_run_at: string;
  enabled: boolean;
  payload: Record<string, unknown> | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  last_error: string | null;
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function forReturn(row: CronRow): RetornoAgendado {
  const payload = row.payload ?? {};
  return {
    id: row.id,
    contactId: row.contact_id,
    quando: row.next_run_at,
    prometidoPara: text(payload.promised_at),
    situacao: situacaoDoRetorno({
      enabled: row.enabled,
      cancelled_at: row.cancelled_at,
      last_error: row.last_error,
    }),
    motivo: text(payload.reason) ?? "Follow-up scheduled",
    promessa: text(payload.promise),
    canceladoEm: row.cancelled_at,
    motivoDoCancelamento: row.cancel_reason,
  };
}


export function criaRetornoDbSupabase(admin: SupabaseClient): RetornoDb {
  const base = () =>
    admin.from("cron_jobs").select(COLUMNS).eq("kind", "at").eq("job_kind", "followup_turn");

  return {
    async buscaRetornoVivo(orgId, contactId) {
      const { data, error } = await base()
        .eq("organization_id", orgId)
        .eq("contact_id", contactId)
        .eq("enabled", true)
        .order("next_run_at", { ascending: true })
        .limit(1);
      if (error) throw new Error(`retorno_vivo_query_failed: ${error.message}`);
      const row = (data ?? [])[0] as CronRow | undefined;
      return row ? forReturn(row) : null;
    },

    async insere(orgId, input) {
      const boundary = await beginServiceAtOrigin(admin, orgId, input.contactId);
      const { data, error } = await admin
        .from("cron_jobs")
        .insert({
          organization_id: orgId,
          contact_id: input.contactId,
          kind: "at",
          job_kind: "followup_turn",
          next_run_at: input.quando.toISOString(),
          payload: { ...input.payload, conversation_id: boundary.conversation_id, service_boundary: boundary },
        })
        .select(COLUMNS)
        .single();
      if (error || !data) {
        throw new Error(`retorno_insert_failed: ${error?.message ?? "no row"}`);
      }
      return forReturn(data as unknown as CronRow);
    },

    async buscaPorId(orgId, returnId) {
      const { data, error } = await base()
        .eq("organization_id", orgId)
        .eq("id", returnId)
        .maybeSingle();
      if (error) throw new Error(`retorno_query_failed: ${error.message}`);
      return data ? forReturn(data as unknown as CronRow) : null;
    },

    async marcaCancelado(orgId, returnIdLocal, when, reasonLocal) {


      const { data, error } = await admin
        .from("cron_jobs")
        .update({
          enabled: false,
          cancelled_at: when.toISOString(),
          cancel_reason: reasonLocal.slice(0, 200),
          updated_at: when.toISOString(),
        })
        .eq("organization_id", orgId)
        .eq("id", returnIdLocal)
        .eq("enabled", true)
        .select("id");
      if (error) throw new Error(`retorno_cancel_failed: ${error.message}`);
      return (data ?? []).length > 0;
    },

    async lista(orgId, contactId, limitLocal) {
      const { data, error } = await base()
        .eq("organization_id", orgId)
        .eq("contact_id", contactId)
        .order("next_run_at", { ascending: false })
        .limit(limitLocal);
      if (error) throw new Error(`retorno_lista_failed: ${error.message}`);
      return ((data ?? []) as unknown as CronRow[]).map(forReturn);
    },
  };
}




export interface AlvoDoRetorno {
  contactId: string;

  leadId: string | null;
}

export type ResolucaoDoAlvo =
  | { ok: true; alvo: AlvoDoRetorno }
  | { ok: false; codigo: "negocio_nao_encontrado" | "negocio_sem_contato" | "cliente_nao_encontrado" };


export async function resolveAlvoDoRetorno(
  admin: SupabaseClient,
  orgId: string,
  ref: { leadId?: string | null; contactId?: string | null },
): Promise<ResolucaoDoAlvo> {
  if (ref.leadId) {
    const { data, error } = await admin
      .from("crm_leads")
      .select("id, contact_id")
      .eq("organization_id", orgId)
      .eq("id", ref.leadId)
      .maybeSingle();
    if (error) throw new Error(`alvo_query_failed: ${error.message}`);
    if (data) {
      const contactId = (data as { contact_id: string | null }).contact_id;


      if (!contactId) return { ok: false, codigo: "negocio_sem_contato" };
      return { ok: true, alvo: { contactId, leadId: ref.leadId } };
    }

    if (!ref.contactId) return { ok: false, codigo: "negocio_nao_encontrado" };
  }

  if (!ref.contactId) return { ok: false, codigo: "cliente_nao_encontrado" };

  const { data: contact, error: contactErr } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .eq("id", ref.contactId)
    .maybeSingle();
  if (contactErr) throw new Error(`alvo_query_failed: ${contactErr.message}`);
  if (!contact) return { ok: false, codigo: "cliente_nao_encontrado" };

  const { data: candidates } = await admin
    .from("crm_leads")
    .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
    .eq("organization_id", orgId)
    .eq("contact_id", ref.contactId);

  const { data: defaultValue } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .limit(1)
    .maybeSingle();

  const route = resolveActiveLeadForContact((candidates ?? []) as LeadCandidate[], {
    defaultPipelineId: (defaultValue as { id: string } | null)?.id ?? null,
  });

  return {
    ok: true,
    alvo: { contactId: ref.contactId, leadId: route.routed ? route.leadId : null },
  };
}

// Atividade

interface ReturnActivity {
  orgId: string;
  alvo: AlvoDoRetorno;
  tipo: ActivityType;
  actor: Actor;
  reason: string;
  payload: Record<string, unknown>;
  origem: string;
  requestId?: string;
}


async function recordsActivity(
  admin: SupabaseClient,
  input: ReturnActivity,
): Promise<void> {
  if (!input.alvo.leadId) {
    await registraFalhaDeAtividade(admin, {
      organizationId: input.orgId,


      leadId: input.alvo.contactId,
      tipo: input.tipo,
      origem: `${input.origem} (no open deal to anchor it)`,
      erro: undefined,
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return;
  }

  const result = await emitLeadActivity(admin, {
    organizationId: input.orgId,
    leadId: input.alvo.leadId,
    contactId: input.alvo.contactId,
    type: input.tipo,
    sourceModule: "followup",
    sourceId: input.alvo.leadId,
    actor: input.actor,
    reason: input.reason,
    payload: input.payload,
  });
  if (!result.ok) {
    await registraFalhaDeAtividade(admin, {
      organizationId: input.orgId,
      leadId: input.alvo.leadId,
      tipo: input.tipo,
      origem: input.origem,
      erro: result.error,
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  }
}



export interface DepsDoRetorno {
  admin: SupabaseClient;
  orgId: string;
  actor: Actor;
  requestId?: string;

  agora?: Date;

  janela?: JanelaDeRetorno;
}

function windowOf(deps: DepsDoRetorno): JanelaDeRetorno {
  return deps.janela ?? resolveJanelaDeRetorno(process.env);
}


export type FalhaDeAlvo = Extract<ResolucaoDoAlvo, { ok: false }>;


function reasonReadable(textLocal: string): string {
  const clean = textLocal.trim();
  if (clean === "") return "No reason given";
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}


export async function agendaRetornoNoCrm(
  deps: DepsDoRetorno,
  ref: { leadId?: string | null; contactId?: string | null },
  input: AgendaRetornoInput,
): Promise<(ResultadoDoAgendamento & { alvo?: AlvoDoRetorno }) | FalhaDeAlvo> {
  const target = await resolveAlvoDoRetorno(deps.admin, deps.orgId, ref);
  if (!target.ok) return { ok: false, codigo: target.codigo };

  const now = deps.agora ?? new Date();
  const resultLocal = await agendaRetorno(
    criaRetornoDbSupabase(deps.admin),
    { agora: now, janela: windowOf(deps) },
    { orgId: deps.orgId, contactId: target.alvo.contactId },
    input,
  );
  if (!resultLocal.ok) return { ...resultLocal, alvo: target.alvo };

  await recordsActivity(deps.admin, {
    orgId: deps.orgId,
    alvo: target.alvo,
    tipo: "followup_scheduled",
    actor: deps.actor,
    reason: reasonReadable(input.motivo),
    payload: {
      retorno_id: resultLocal.retorno.id,
      quando: resultLocal.retorno.quando,
      prometido_para: resultLocal.retorno.prometidoPara,
    },
    origem: "lib/followup/retorno-crm.agendaRetornoNoCrm",
    ...(deps.requestId ? { requestId: deps.requestId } : {}),
  });

  return { ...resultLocal, alvo: target.alvo };
}


export async function cancelaRetornoNoCrm(
  deps: DepsDoRetorno,
  returnIdLocal2: string,
  input: { motivo: string },
): Promise<ResultadoDoCancelamento & { alvo?: AlvoDoRetorno }> {
  const nowLocal = deps.agora ?? new Date();
  const resultLocal2 = await cancelaRetorno(
    criaRetornoDbSupabase(deps.admin),
    { agora: nowLocal },
    { orgId: deps.orgId, retornoId: returnIdLocal2 },
    input,
  );
  if (!resultLocal2.ok) return resultLocal2;

  const targetLocal = await resolveAlvoDoRetorno(deps.admin, deps.orgId, {
    contactId: resultLocal2.retorno.contactId,
  });
  const targetResolved: AlvoDoRetorno = targetLocal.ok
    ? targetLocal.alvo
    : { contactId: resultLocal2.retorno.contactId, leadId: null };

  await recordsActivity(deps.admin, {
    orgId: deps.orgId,
    alvo: targetResolved,
    tipo: "followup_cancelled",
    actor: deps.actor,
    reason: reasonReadable(input.motivo),
    payload: {
      retorno_id: resultLocal2.retorno.id,
      quando: resultLocal2.retorno.quando,
    },
    origem: "lib/followup/retorno-crm.cancelaRetornoNoCrm",
    ...(deps.requestId ? { requestId: deps.requestId } : {}),
  });

  return { ...resultLocal2, alvo: targetResolved };
}

export async function listaRetornosNoCrm(
  deps: DepsDoRetorno,
  ref: { leadId?: string | null; contactId?: string | null },
  opts: { limite?: number } = {},
): Promise<{ ok: true; alvo: AlvoDoRetorno; retornos: RetornoAgendado[] } | FalhaDeAlvo> {
  const targetLocal2 = await resolveAlvoDoRetorno(deps.admin, deps.orgId, ref);
  if (!targetLocal2.ok) return { ok: false, codigo: targetLocal2.codigo };

  const returns = await listaRetornos(
    criaRetornoDbSupabase(deps.admin),
    { orgId: deps.orgId, contactId: targetLocal2.alvo.contactId },
    opts,
  );
  return { ok: true, alvo: targetLocal2.alvo, retornos: returns };
}
