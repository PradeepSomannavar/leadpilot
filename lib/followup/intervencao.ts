
import type { SupabaseClient } from "@supabase/supabase-js";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import type { ActivityType } from "@/lib/leads/activity-vocabulary";
import { logger } from "@/lib/logger";

import { resolveAlvoDoRetorno } from "./retorno-crm";
import { flowGraphSchema, type FlowEdge, type FlowNode } from "./graph-schema";
import { carregaEtapasCitadas, nomesDasEtapas } from "./etapas-citadas";
import { rotuloDaAresta } from "./eventos-legiveis";
import type { NomesDeValor } from "./vocabulario";


export const STATUS_COM_RELOGIO = ["active", "waiting_reply"] as const;
export type StatusComRelogio = (typeof STATUS_COM_RELOGIO)[number];


export const STATUS_PAUSA_MANUAL = "paused_manual";


export const ADIAMENTO_MAXIMO_MS = 7_776_000_000;

export function podePausar(status: string): boolean {
  return (STATUS_COM_RELOGIO as readonly string[]).includes(status);
}
export function podeRetomar(status: string): boolean {
  return status === STATUS_PAUSA_MANUAL;
}

export function podeAdiarOuPular(status: string): boolean {
  return (STATUS_COM_RELOGIO as readonly string[]).includes(status);
}

// As regras, puras


export function restanteDaEspera(nextEvalAt: string | null, now: Date): number {
  if (!nextEvalAt) return 0;
  const t = Date.parse(nextEvalAt);
  if (Number.isNaN(t)) return 0;
  return Math.max(0, t - now.getTime());
}

export interface PayloadDaPausa {
  prior_status?: unknown;
  restante_ms?: unknown;
}


export function retomadaApos(
  payload: PayloadDaPausa | null,
  nowLocal: Date,
): { status: StatusComRelogio; next_eval_at: string } {
  const prior = payload?.prior_status;
  const status: StatusComRelogio = prior === "waiting_reply" ? "waiting_reply" : "active";
  const remaining =
    typeof payload?.restante_ms === "number" && Number.isFinite(payload.restante_ms) && payload.restante_ms > 0
      ? payload.restante_ms
      : 0;
  return { status, next_eval_at: new Date(nowLocal.getTime() + remaining).toISOString() };
}

export type EscolhaDeSaida =
  | { ok: true; edge: FlowEdge }
  | { ok: false; codigo: "sem_caminho" | "escolha_necessaria" | "caminho_invalido"; opcoes: SaidaDoNo[] };

export interface SaidaDoNo {
  edge_id: string;
  target_id: string;
  quando: string;
}


export function escolheSaida(
  edges: FlowEdge[],
  from: string,
  edgeIdRequest?: string | null,

  origin?: FlowNode,

  names: NomesDeValor = {},
): EscolhaDeSaida {
  const candidates = edges.filter((e) => e.source === from).slice().sort((a, b) => b.priority - a.priority);
  const options: SaidaDoNo[] = candidates.map((e) => ({
    edge_id: e.id,
    target_id: e.target,
    quando: rotuloDaAresta(e, origin, names),
  }));

  if (candidates.length === 0) return { ok: false, codigo: "sem_caminho", opcoes: options };

  if (edgeIdRequest) {
    const selected = candidates.find((e) => e.id === edgeIdRequest);


    return selected ? { ok: true, edge: selected } : { ok: false, codigo: "caminho_invalido", opcoes: options };
  }

  if (candidates.length === 1) return { ok: true, edge: candidates[0]! };
  return { ok: false, codigo: "escolha_necessaria", opcoes: options };
}

export type ValidacaoDoAdiamento =
  | { ok: true; quando: Date }
  | { ok: false; motivo: "data_invalida" | "data_no_passado" | "data_longe_demais" };

export function validaAdiamento(iso: string, nowLocal2: Date): ValidacaoDoAdiamento {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return { ok: false, motivo: "data_invalida" };


  if (t <= nowLocal2.getTime() - 60_000) return { ok: false, motivo: "data_no_passado" };
  if (t - nowLocal2.getTime() > ADIAMENTO_MAXIMO_MS) return { ok: false, motivo: "data_longe_demais" };
  return { ok: true, quando: new Date(t) };
}



export interface DepsDaIntervencao {
  /** Client da SESSÃO do humano: a RLS continua valendo sobre o enrollment. */
  supabase: SupabaseClient;
  /**
   * Service role, e SÓ para a timeline do negócio. `fn_can_view_lead` pode
   * esconder do usuário o negócio dono do contato (visibilidade por dono), e …
   */
  admin: SupabaseClient;
  orgId: string;
  userId: string;
  requestId: string;
  agora?: Date;
}

export interface EnrollmentParaIntervir {
  id: string;
  status: string;
  contact_id: string;
  pointer_id: string;
  version_id: string;
  current_node_id: string;
  next_eval_at: string | null;
  claimed_until: string | null;
  steps_taken: number;
}

const COLUMNS = [
  "id",
  "status",
  "contact_id",
  "pointer_id",
  "version_id",
  "current_node_id",
  "next_eval_at",
  "claimed_until",
  "steps_taken",
].join(", ");

export type FalhaDaIntervencao = {
  ok: false;
  codigo:
    | "nao_encontrado"
    | "estado_incompativel"
    | "motor_ocupado"
    | "sem_caminho"
    | "escolha_necessaria"
    | "caminho_invalido"
    | "adiamento_invalido"
    | "erro_interno";
  mensagem: string;
  detalhes?: unknown;
};

export type ResultadoDaIntervencao =
  | { ok: true; enrollment: EnrollmentParaIntervir; status_novo: string; next_eval_at: string | null }
  | FalhaDaIntervencao;

async function loads(
  deps: DepsDaIntervencao,
  id: string,
): Promise<EnrollmentParaIntervir | null | FalhaDaIntervencao> {
  const { data, error } = await deps.supabase
    .from("followup_enrollments")
    .select(COLUMNS)
    .eq("organization_id", deps.orgId)
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, codigo: "erro_interno", mensagem: error.message };
  return (data as EnrollmentParaIntervir | null) ?? null;
}

interface Patch {
  status?: string;
  next_eval_at?: string | null;
  current_node_id?: string;
  steps_taken?: number;
  claimed_until?: null;
  updated_at: string;
}


async function appliesPatchWithGuard(
  deps: DepsDaIntervencao,
  targetLocal: EnrollmentParaIntervir,
  patch: Patch,
  nowIso: string,
): Promise<{ ok: true } | FalhaDaIntervencao> {
  const { data, error } = await deps.supabase
    .from("followup_enrollments")
    .update(patch)
    .eq("id", targetLocal.id)
    .eq("organization_id", deps.orgId)
    .eq("status", targetLocal.status)
    .or(`claimed_until.is.null,claimed_until.lt.${nowIso}`)
    .select("id");

  if (error) return { ok: false, codigo: "erro_interno", mensagem: error.message };
  if ((data ?? []).length > 0) return { ok: true };

  const reread = await loads(deps, targetLocal.id);
  if (reread && "ok" in reread) return reread;
  if (!reread) return { ok: false, codigo: "nao_encontrado", mensagem: "Follow-up not found." };

  if (reread.claimed_until && Date.parse(reread.claimed_until) > Date.parse(nowIso)) {
    return {
      ok: false,
      codigo: "motor_ocupado",
      mensagem:
        "The automation is running this follow-up right now. Nothing was changed — try again in a few moments.",
    };
  }
  return {
    ok: false,
    codigo: "estado_incompativel",
    mensagem: "This follow-up changed state while you were deciding. Nothing was changed — reload and check again.",
  };
}


async function recordsEvent(
  deps: DepsDaIntervencao,
  targetLocal2: EnrollmentParaIntervir,
  eventType: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const { error } = await deps.supabase.from("followup_enrollment_events").insert({
    organization_id: deps.orgId,
    enrollment_id: targetLocal2.id,
    node_id: targetLocal2.current_node_id,
    event_type: eventType,
    payload: { ...payload, actor_user_id: deps.userId },
  });
  if (error) {
    logger.error("[followup.intervencao] evento não gravado", {
      erro: error.message,
      requestId: deps.requestId,
      enrollmentId: targetLocal2.id,
      eventType,
    });
  }
}


async function recordsInTimeline(
  deps: DepsDaIntervencao,
  targetLocal3: EnrollmentParaIntervir,
  typeLocal: ActivityType,
  reason: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const resolution = await resolveAlvoDoRetorno(deps.admin, deps.orgId, { contactId: targetLocal3.contact_id });
    const leadId = resolution.ok ? resolution.alvo.leadId : null;

    if (!leadId) {
      await registraFalhaDeAtividade(deps.admin, {
        organizationId: deps.orgId,
        leadId: targetLocal3.contact_id,
        tipo: typeLocal,
        origem: "lib/followup/intervencao (no open deal to anchor it)",
        erro: undefined,
        requestId: deps.requestId,
      });
      return;
    }

    const r = await emitLeadActivity(deps.admin, {
      organizationId: deps.orgId,
      leadId,
      contactId: targetLocal3.contact_id,
      type: typeLocal,
      sourceModule: "followup",
      sourceId: targetLocal3.id,
      actor: { type: "user", id: deps.userId },
      reason,
      payload,
    });
    if (!r.ok) {
      await registraFalhaDeAtividade(deps.admin, {
        organizationId: deps.orgId,
        leadId,
        tipo: typeLocal,
        origem: "lib/followup/intervencao",
        erro: r.error,
        requestId: deps.requestId,
      });
    }
  } catch (err) {
    logger.error("[followup.intervencao] timeline do negócio falhou", {
      erro: err instanceof Error ? err.message : String(err),
      requestId: deps.requestId,
      enrollmentId: targetLocal3.id,
    });
  }
}

async function opens(
  deps: DepsDaIntervencao,
  id: string,
  accepted: (status: string) => boolean,
  messageOfState: string,
): Promise<{ ok: true; alvo: EnrollmentParaIntervir } | FalhaDaIntervencao> {
  const read = await loads(deps, id);
  if (read && "ok" in read) return read;
  if (!read) return { ok: false, codigo: "nao_encontrado", mensagem: "Follow-up not found." };
  if (!accepted(read.status)) {
    return { ok: false, codigo: "estado_incompativel", mensagem: messageOfState };
  }
  return { ok: true, alvo: read };
}

export async function pausaEnrollment(
  deps: DepsDaIntervencao,
  id: string,
): Promise<ResultadoDaIntervencao> {
  const nowLocal3 = deps.agora ?? new Date();
  const nowIsoLocal = nowLocal3.toISOString();
  const open = await opens(
    deps,
    id,
    podePausar,
    "You can only pause a follow-up that's in progress (active or waiting for a reply).",
  );
  if (!open.ok) return open;
  const targetLocal4 = open.alvo;

  const remainingLocal = restanteDaEspera(targetLocal4.next_eval_at, nowLocal3);
  const applied = await appliesPatchWithGuard(
    deps,
    targetLocal4,
    { status: STATUS_PAUSA_MANUAL, next_eval_at: null, claimed_until: null, updated_at: nowIsoLocal },
    nowIsoLocal,
  );
  if (!applied.ok) return applied;

  await recordsEvent(deps, targetLocal4, "paused_manual", {
    prior_status: targetLocal4.status,
    prior_next_eval_at: targetLocal4.next_eval_at,
    restante_ms: remainingLocal,
  });
  await recordsInTimeline(
    deps,
    targetLocal4,
    "followup_paused",
    "The automatic flow won't send messages until someone resumes it",
    { enrollment_id: targetLocal4.id, restante_ms: remainingLocal },
  );

  return { ok: true, enrollment: targetLocal4, status_novo: STATUS_PAUSA_MANUAL, next_eval_at: null };
}

export async function retomaEnrollment(
  deps: DepsDaIntervencao,
  id: string,
): Promise<ResultadoDaIntervencao> {
  const nowLocal4 = deps.agora ?? new Date();
  const nowIsoLocal2 = nowLocal4.toISOString();
  const openLocal = await opens(deps, id, podeRetomar, "This follow-up isn't paused by a person.");
  if (!openLocal.ok) return openLocal;
  const targetLocal5 = openLocal.alvo;

  const { data: events } = await deps.supabase
    .from("followup_enrollment_events")
    .select("payload")
    .eq("organization_id", deps.orgId)
    .eq("enrollment_id", targetLocal5.id)
    .eq("event_type", "paused_manual")
    .order("created_at", { ascending: false })
    .limit(1);

  const payloadFromPause = ((events ?? [])[0]?.payload ?? null) as PayloadDaPausa | null;
  const returnValue = retomadaApos(payloadFromPause, nowLocal4);

  const appliedLocal = await appliesPatchWithGuard(
    deps,
    targetLocal5,
    { status: returnValue.status, next_eval_at: returnValue.next_eval_at, claimed_until: null, updated_at: nowIsoLocal2 },
    nowIsoLocal2,
  );
  if (!appliedLocal.ok) return appliedLocal;

  await recordsEvent(deps, targetLocal5, "resumed_manual", {
    status: returnValue.status,
    next_eval_at: returnValue.next_eval_at,
  });
  await recordsInTimeline(deps, targetLocal5, "followup_resumed", "The automatic flow is moving again", {
    enrollment_id: targetLocal5.id,
    next_eval_at: returnValue.next_eval_at,
  });

  return { ok: true, enrollment: targetLocal5, status_novo: returnValue.status, next_eval_at: returnValue.next_eval_at };
}

export async function adiaEnrollment(
  deps: DepsDaIntervencao,
  id: string,
  whenIso: string,
): Promise<ResultadoDaIntervencao> {
  const nowLocal5 = deps.agora ?? new Date();
  const nowIsoLocal3 = nowLocal5.toISOString();

  const validation = validaAdiamento(whenIso, nowLocal5);
  if (!validation.ok) {
    const messageLocal =
      validation.motivo === "data_invalida"
        ? "Invalid date."
        : validation.motivo === "data_no_passado"
          ? "Choose a time in the future."
          : "The maximum postponement is 90 days.";
    return { ok: false, codigo: "adiamento_invalido", mensagem: messageLocal, detalhes: { motivo: validation.motivo } };
  }

  const openLocal2 = await opens(
    deps,
    id,
    podeAdiarOuPular,
    "You can only postpone a follow-up that's in progress (active or waiting for a reply).",
  );
  if (!openLocal2.ok) return openLocal2;
  const targetLocal6 = openLocal2.alvo;

  const newValue = validation.quando.toISOString();
  const appliedLocal2 = await appliesPatchWithGuard(
    deps,
    targetLocal6,
    { next_eval_at: newValue, claimed_until: null, updated_at: nowIsoLocal3 },
    nowIsoLocal3,
  );
  if (!appliedLocal2.ok) return appliedLocal2;

  await recordsEvent(deps, targetLocal6, "snoozed_manual", {
    de: targetLocal6.next_eval_at,
    next_eval_at: newValue,
  });
  await recordsInTimeline(deps, targetLocal6, "followup_snoozed", "The flow's next step was rescheduled", {
    enrollment_id: targetLocal6.id,
    de: targetLocal6.next_eval_at,
    para: newValue,
  });

  return { ok: true, enrollment: targetLocal6, status_novo: targetLocal6.status, next_eval_at: newValue };
}

export async function pulaPassoDoEnrollment(
  deps: DepsDaIntervencao,
  id: string,
  edgeId?: string | null,
): Promise<ResultadoDaIntervencao> {
  const nowLocal6 = deps.agora ?? new Date();
  const nowIsoLocal4 = nowLocal6.toISOString();
  const openLocal3 = await opens(
    deps,
    id,
    podeAdiarOuPular,
    "You can only skip the step of a follow-up that's in progress (active or waiting for a reply).",
  );
  if (!openLocal3.ok) return openLocal3;
  const targetLocal7 = openLocal3.alvo;

  const { data: version, error: versionErr } = await deps.supabase
    .from("followup_flow_versions")
    .select("graph")
    .eq("organization_id", deps.orgId)
    .eq("id", targetLocal7.version_id)
    .maybeSingle();
  if (versionErr) return { ok: false, codigo: "erro_interno", mensagem: versionErr.message };
  if (!version) {
    return { ok: false, codigo: "erro_interno", mensagem: "The flow version this follow-up runs on is gone." };
  }

  const graphLocal = flowGraphSchema.safeParse(version.graph);
  if (!graphLocal.success) {
    return {
      ok: false,
      codigo: "erro_interno",
      mensagem: "The flow version this follow-up runs on couldn't be read.",
    };
  }

  const originLocal = graphLocal.data.nodes.find((n) => n.id === targetLocal7.current_node_id);


  const cited = await carregaEtapasCitadas(deps.supabase, deps.orgId, originLocal ? [originLocal] : []);
  if (!cited.ok) {
    logger.warn("[followup.intervencao] nomes das etapas indisponíveis", { enrollment_id: targetLocal7.id, erro: cited.mensagem });
  }
  const selection = escolheSaida(
    graphLocal.data.edges,
    targetLocal7.current_node_id,
    edgeId,
    originLocal,
    cited.ok ? nomesDasEtapas(cited.etapas) : {},
  );
  if (!selection.ok) {
    const messageLocal2 =
      selection.codigo === "sem_caminho"
        ? "This step has no output in the flow — there's nowhere to skip to."
        : selection.codigo === "caminho_invalido"
          ? "The chosen path doesn't leave this step."
          : "This step has more than one path. Choose which way to go.";
    return { ok: false, codigo: selection.codigo, mensagem: messageLocal2, detalhes: { opcoes: selection.opcoes } };
  }

  const destination = selection.edge.target;
  const appliedLocal3 = await appliesPatchWithGuard(
    deps,
    targetLocal7,
    {
      current_node_id: destination,


      status: "active",
      next_eval_at: nowIsoLocal4,


      steps_taken: targetLocal7.steps_taken + 1,
      claimed_until: null,
      updated_at: nowIsoLocal4,
    },
    nowIsoLocal4,
  );
  if (!appliedLocal3.ok) return appliedLocal3;

  await recordsEvent(deps, targetLocal7, "skipped_manual", {
    from_node_id: targetLocal7.current_node_id,
    next_node_id: destination,
    edge_id: selection.edge.id,
  });
  await recordsInTimeline(
    deps,
    targetLocal7,
    "followup_step_skipped",
    "The flow went straight to the next step",
    { enrollment_id: targetLocal7.id, de: targetLocal7.current_node_id, para: destination },
  );

  return { ok: true, enrollment: targetLocal7, status_novo: "active", next_eval_at: nowIsoLocal4 };
}
