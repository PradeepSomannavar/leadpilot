
import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import {
  decideClaims,
  sentencesToCheck,
  type FactCheck,
  type SkipCheckReason,
} from "@/lib/agent-engine/guardrails/factual-claim";
import type { CommercialOfferEvidence } from "@/lib/agent-engine/guardrails/promise/evidence-sales";
import { logger } from "@/lib/logger";
import { scrubMessage } from "@/lib/sentry/scrub";
import type { createAdminClient } from "@/lib/supabase/admin";

import { JEV_MODEL, type DecisionFailure, type Question, type Answer } from "./customer";
import { readJevConfig, type TaskState } from "./config";
import { canTry, recordFailure, recordSuccess } from "./circuit-breaker";
import { decideAtPoint, type PointDependencies } from "./point";
import { jevErrorCode } from "./text";
import { storedState, storedTask } from "./storage";
import { FACTUAL_CLAIM, effectiveTaskState, FACTUAL_CLAIM_TASK } from "./tasks";

type Admin = ReturnType<typeof createAdminClient>;


export interface BaseCheckInput {
  organizationId: string;
  conversationId: string | null;
  contactId: string | null;

  agentId: string | null;

  lerEvidencias: () => readonly CommercialOfferEvidence[];

  runId?: string | null;

  rotuloAtual?: string | null;
}

export interface FactCheckInput extends BaseCheckInput {
  estado: TaskState;

  candidata: string;
}

function unchecked(reason: SkipCheckReason, phraseCount = 0): FactCheck {
  return {
    estado: "nao_conferida",
    veredito: "nao_conferido",
    motivo: reason,
    frase: null,
    quantidadeDeFrases: phraseCount,
    pediu: false,
  };
}


export async function claimState(admin: Admin, organizationId: string): Promise<TaskState> {
  try {
    const { data, error } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return effectiveTaskState(readJevConfig(data?.settings ?? null), FACTUAL_CLAIM_TASK);
  } catch (error) {
    logger.warn("a conferência de fato não leu a configuração do Jev; a tarefa fica de fora", {
      organization_id: organizationId,
      erro: (error instanceof Error ? error.message : String(error)).slice(0, 160),
    });
    return "desligada";
  }
}




export function claimQuestions(phrases: readonly string[]): Record<string, Question> {
  const questions: Record<string, Question> = {};
  phrases.forEach((phrase, i) => {
    questions[`claim_${i}`] = {
      tipo: "noul",
      instrucao:
        `Does "${phrase}" state a fact about this business (opening hours, address, prices, ` +
        "product or service features, availability, policies)? Greetings, questions and generic " +
        "marketing slogans are not facts.",
    };
    questions[`supported_${i}`] = {
      tipo: "noul",
      instrucao: `Is the fact in "${phrase}" stated in evidencias, in any wording or format?`,
    };
    questions[`contradicts_${i}`] = {
      tipo: "noul",
      instrucao: `Does evidencias state something that contradicts "${phrase}"?`,
    };
  });
  return questions;
}


export async function checkClaims(
  admin: Admin,
  e: FactCheckInput,
  deps: PointDependencies = {},
): Promise<FactCheck> {

  if (e.estado === "desligada") return unchecked("desligada");


  const evidenceItems = e.lerEvidencias();
  if (evidenceItems.length === 0) return unchecked("sem_evidencia");

  const phrases = sentencesToCheck(scrubMessage(e.candidata));
  if (phrases.length === 0) return unchecked("sem_frases");

  const target = { organizationId: e.organizationId, tarefa: FACTUAL_CLAIM.purpose };
  if (!canTry(target)) {
    await saveFailure(admin, e, {
      ok: false,
      motivo: "disjuntor_aberto",
      exigeAcao: false,
      defeitoNosso: false,
      status: null,
      latenciaMs: undefined,
    });
    return unchecked("falha", phrases.length);
  }



  const r = await decideAtPoint(
    {
      organizationId: e.organizationId,
      ponto: "afirmacao_de_fato",
      estado: { frases: phrases, evidencias: evidenceItems },
      perguntas: claimQuestions(phrases),
    },
    deps,
  );
  if (!r.ok) {
    recordFailure(target, r.motivo, Date.now(), r.retryAfterMs);


    if (r.motivo !== "sem_credencial") {
      logger.warn("a conferência de fato não respondeu; a mensagem segue como hoje", {
        organization_id: e.organizationId,
        motivo: r.motivo,
      });
      await saveFailure(admin, e, r);
    }
    return {
      ...unchecked(r.motivo === "sem_credencial" ? "sem_credencial" : "falha", phrases.length),
      pediu: r.motivo !== "sem_credencial" && r.motivo !== "disjuntor_aberto",
    };
  }
  recordSuccess(target);
  await saveCost(admin, e, r);


  const textEvidence = evidenceItems.map((ev) => `${ev.titulo}\n${ev.conteudo}`).join("\n");
  const calculation = decideClaims(phrases, r.respostas, textEvidence);
  if (calculation.ilegivel) {
    recordFailure(target, "resposta_ilegivel", Date.now());
    logger.warn("a conferência de fato respondeu fora de uma probabilidade", {
      organization_id: e.organizationId,
    });
    await saveFailure(admin, e, {
      ok: false,
      motivo: "resposta_ilegivel",
      exigeAcao: false,
      defeitoNosso: false,
      status: 200,
      latenciaMs: r.latenciaMs,
    });
    return { ...unchecked("falha", phrases.length), pediu: true };
  }

  await saveObservation(
    admin,
    e,
    e.estado,
    { veredito: calculation.veredito ?? "passa", frase: calculation.frase },
    r.respostas,
    phrases,
    r,
  );
  return {
    estado: e.estado,
    veredito: calculation.veredito ?? "passa",
    frase: calculation.frase,
    quantidadeDeFrases: phrases.length,
    pediu: true,
  };
}


export function createClaimChecker(
  admin: Admin,
  base: BaseCheckInput,
  deps: PointDependencies = {},
): (candidate: string) => Promise<FactCheck> {
  let state: TaskState | null = null;
  let requestedThisTurn = false;
  const cache = new Map<string, FactCheck>();
  return async (candidate: string): Promise<FactCheck> => {
    const inCache = cache.get(candidate);
    if (inCache !== undefined) return inCache;


    if (requestedThisTurn) return unchecked("outra_por_turno");
    if (base.lerEvidencias().length === 0) {
      const withoutEvidence = unchecked("sem_evidencia");
      cache.set(candidate, withoutEvidence);
      return withoutEvidence;
    }
    if (state === null) state = await claimState(admin, base.organizationId);
    const r = await checkClaims(admin, { ...base, estado: state, candidata: candidate }, deps);
    if (r.pediu) requestedThisTurn = true;
    cache.set(candidate, r);
    return r;
  };
}


export async function recordApprovedReplySent(
  admin: Admin,
  e: { organizationId: string; runId: string },
): Promise<void> {
  const { error } = await admin
    .from("jev_observations")
    .update({ current_label: "enviado" })
    .eq("organization_id", e.organizationId)
    .eq("task", storedTask[FACTUAL_CLAIM_TASK.id])
    .eq("job_id", e.runId)
    .is("current_label", null);
  if (error) {
    logger.warn("a observação da resposta aprovada não foi registrada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}


function largestClaim(responses: Readonly<Record<string, Answer>>, phraseCount: number): number {
  let largest = 0;
  for (let i = 0; i < phraseCount; i += 1) {
    const response = responses[`claim_${i}`];
    if (response?.tipo === "noul" && Number.isFinite(response.noul) && response.noul > largest) {
      largest = response.noul;
    }
  }
  return largest;
}


async function saveObservation(
  admin: Admin,
  e: FactCheckInput,
  state: TaskState,
  calculation: { veredito: string; frase: string | null },
  responses: Readonly<Record<string, Answer>>,
  phrases: readonly string[],
  r: { modelo: string; latenciaMs: number },
): Promise<void> {
  if (state === "desligada") return;
  const label =
    calculation.veredito === "contradiz"
      ? "vetado_contradicao"
      : calculation.veredito === "nao_esta_na_base"
        ? "vetado_sem_base"
        : "enviado";
  const { error } = await admin.from("jev_observations").insert({
    organization_id: e.organizationId,
    task: storedTask[FACTUAL_CLAIM_TASK.id],
    status: storedState[state],
    conversation_id: e.conversationId,


    job_id: e.runId ?? null,
    jev_label: label,
    jev_probability: largestClaim(responses, phrases.length),

    current_label: e.rotuloAtual === undefined ? "enviado" : e.rotuloAtual,
    model: r.modelo,
    latency_ms: r.latenciaMs,
  });
  if (error) {
    logger.warn("observação da conferência de fato não foi gravada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}


async function saveCost(
  admin: Admin,
  e: FactCheckInput,
  r: { modelo: string; latenciaMs: number; uso: { tokensDeEntrada: number; tokensDeSaida: number } },
): Promise<void> {
  const { error } = await admin.from("llm_calls").insert({
    organization_id: e.organizationId,
    contact_id: e.contactId,
    agent_id: e.agentId,
    purpose: FACTUAL_CLAIM.purpose,
    provider: "typesafe",
    model: `typesafe/${r.modelo}`,
    input_tokens: r.uso.tokensDeEntrada,
    output_tokens: r.uso.tokensDeSaida,
    cost_cents: costCents(r.modelo, {
      inputTokens: r.uso.tokensDeEntrada,
      outputTokens: r.uso.tokensDeSaida,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }),
    latency_ms: r.latenciaMs,
    status: "ok",
    selection_origin: e.estado === "decidindo" ? "jev" : "jev_observation",
  });
  if (error) {
    logger.warn("custo da conferência de fato não foi gravado", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}


async function saveFailure(admin: Admin, e: FactCheckInput, failure: DecisionFailure): Promise<void> {
  const { error } = await admin.from("llm_calls").insert({
    organization_id: e.organizationId,
    contact_id: e.contactId,
    agent_id: e.agentId,
    purpose: FACTUAL_CLAIM.purpose,
    provider: "typesafe",
    model: `typesafe/${JEV_MODEL}`,
    input_tokens: 0,
    output_tokens: 0,
    cost_cents: 0,
    latency_ms: failure.latenciaMs ?? null,
    status: "error",
    error_code: jevErrorCode(failure.motivo),
    http_status: failure.status,
    selection_origin: e.estado === "decidindo" ? "jev" : "jev_observation",
  });
  if (error) {
    logger.warn("falha da conferência de fato não foi gravada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}
