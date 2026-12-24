
import type pg from "pg";

import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { logger } from "@/lib/logger";
import { scrubMessage } from "@/lib/sentry/scrub";

import type { Question } from "./customer";
import type { QueryingTaskState } from "./config";
import { canTry, recordFailure, recordSuccess } from "./circuit-breaker";
import { taskStateFromPool, recordActionableFailure } from "./pool";
import { decideAtPoint, type PointDependencies } from "./point";
import { canAskAboutOutputs, FOLLOWUP_TASK } from "./tasks";
import { storedState, storedTask } from "./storage";

const INSTRUCTION =
  "Which of these follow-up flow outcomes does the customer's reply to the follow-up message fit? It decides where the flow goes next.";


export function followupQuestion(classes: readonly string[], hint?: string): Question | null {
  if (!canAskAboutOutputs(classes)) return null;
  const withHint = hint?.trim() ? `${INSTRUCTION} Dica de quem montou o fluxo: ${hint.trim()}` : INSTRUCTION;
  return { tipo: "choice", instrucao: withHint, criterios: Object.fromEntries(classes.map((c) => [c, null])) };
}

export interface JevChoice {

  estado: QueryingTaskState;

  classe: string;

  probabilidade: number;
  confianca: number;

  modelo: string;
  tokensDeEntrada: number;
  tokensDeSaida: number;
  latenciaMs: number;

  messageId: string;
}

export interface FollowupInput {
  organizationId: string;
  contactId: string | null;
  jobId: string | null;
  conversationId: string | null;

  mensagem: string;

  classes: readonly string[];
  dica?: string;

  idDaMensagem: () => Promise<string | null>;
}


async function ask(
  pool: pg.Pool,
  input: FollowupInput,
  state: QueryingTaskState,
  question: Question,
  messageId: string,
  deps: PointDependencies,
): Promise<JevChoice | null> {
  const target = { organizationId: input.organizationId, tarefa: FOLLOWUP_TASK.id };
  if (!canTry(target)) return null;

  const r = await decideAtPoint(
    {
      ponto: "followup_classify",
      organizationId: input.organizationId,
      estado: scrubMessage(input.mensagem),
      perguntas: { followup: question },
    },
    deps,
  );
  if (!r.ok) {
    recordFailure(target, r.motivo, Date.now(), r.retryAfterMs);
    if (r.motivo !== "sem_credencial") {
      logger.warn("Jev não respondeu sobre a resposta ao follow-up; vale só a IA de sempre", {
        organization_id: input.organizationId,
        motivo: r.motivo,
      });
    }
    if (r.exigeAcao) await recordActionableFailure(pool, { ...input, purpose: "followup_classify" }, r);
    return null;
  }

  const response = r.respostas["followup"];
  if (response?.tipo !== "choice" || !input.classes.includes(response.escolha)) {
    recordFailure(target, "resposta_ilegivel", Date.now());
    logger.warn("Jev respondeu ao follow-up fora das saídas do passo; vale só a IA de sempre", {
      organization_id: input.organizationId,
    });
    return null;
  }

  recordSuccess(target);
  return {
    estado: state,
    classe: response.escolha,
    probabilidade: response.probabilidades[response.escolha] ?? response.confianca,
    confianca: response.confianca,
    modelo: r.modelo,
    tokensDeEntrada: r.uso.tokensDeEntrada,
    tokensDeSaida: r.uso.tokensDeSaida,
    latenciaMs: r.latenciaMs,
    messageId,
  };
}


export async function recordJevFollowup(
  pool: pg.Pool,
  input: Pick<FollowupInput, "organizationId" | "contactId" | "jobId" | "conversationId">,
  jev: JevChoice,
  aiClass: string | null,
): Promise<void> {
  try {
    await pool.query(
      `with observacao as (
         insert into public.jev_observations as o
           (organization_id, task, status, conversation_id, message_id, job_id,
            jev_label, jev_probability, jev_confidence, current_label, model, latency_ms)
         values ($1, $9, $10, $11, $12, $3, $13, $14, $15, $16, $17, $8)
         on conflict (organization_id, task, message_id) where message_id is not null
         do update set current_label = excluded.current_label
          where o.current_label is null and o.job_id is not distinct from excluded.job_id
       )
       insert into public.llm_calls
         (organization_id, contact_id, job_id, purpose, provider, model,
          input_tokens, output_tokens, cost_cents, latency_ms, status, selection_origin)
       values ($1, $2, $3, 'followup_classify', 'typesafe', $4, $5, $6, $7, $8, 'ok', 'jev_observation')`,
      [
        input.organizationId,
        input.contactId,
        input.jobId,
        `typesafe/${jev.modelo}`,
        jev.tokensDeEntrada,
        jev.tokensDeSaida,

        costCents(jev.modelo, {
          inputTokens: jev.tokensDeEntrada,
          outputTokens: jev.tokensDeSaida,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        }),
        jev.latenciaMs,
        storedTask[FOLLOWUP_TASK.id],
        storedState[jev.estado],
        input.conversationId,
        jev.messageId,
        jev.classe,
        jev.probabilidade,
        jev.confianca,
        aiClass,
        jev.modelo,
      ],
    );
  } catch (error) {

    logger.warn("resposta do Jev sobre o follow-up não foi gravada", {
      organization_id: input.organizationId,
      erro: error instanceof Error ? error.message.slice(0, 200) : typeof error,
    });
  }
}


export interface JevInFollowup {

  escolha: Promise<JevChoice | null>;

  observar(aiClass: string | null): void;
}

export function consultJevInFollowup(
  pool: pg.Pool,
  input: FollowupInput,
  deps: PointDependencies = {},
): JevInFollowup {

  const question = input.mensagem.trim() === "" ? null : followupQuestion(input.classes, input.dica);
  const choice: Promise<JevChoice | null> =
    question === null
      ? Promise.resolve(null)
      : taskStateFromPool(pool, input.organizationId, FOLLOWUP_TASK)
          .then(async (state) => {
            if (state === "desligada") return null;
            const messageId = await input.idDaMensagem();
            return messageId === null ? null : ask(pool, input, state, question, messageId, deps);
          })
          .catch((error: unknown) => {
            logger.warn("Jev não pôde ser perguntado sobre o follow-up; vale só a IA de sempre", {
              organization_id: input.organizationId,
              erro: error instanceof Error ? error.name : typeof error,
            });
            return null;
          });
  return {
    escolha: choice,
    observar: (aiClass) => {
      void choice.then((jev) => (jev === null ? undefined : recordJevFollowup(pool, input, jev, aiClass)));
    },
  };
}
