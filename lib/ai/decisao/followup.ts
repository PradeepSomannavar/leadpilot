
import type pg from "pg";

import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { logger } from "@/lib/logger";
import { scrubMessage } from "@/lib/sentry/scrub";

import type { Pergunta } from "./cliente";
import type { EstadoQuePergunta } from "./config";
import { podeTentar, registrarFalha, registrarSucesso } from "./disjuntor";
import { estadoDaTarefaNoPool, registrarFalhaQuePedeAcao } from "./pool";
import { decidirNoPonto, type DependenciasDoPonto } from "./ponto";
import { saidasCabemNaPergunta, TAREFA_DO_FOLLOWUP } from "./tarefas";

const INSTRUCTION =
  "Which of these follow-up flow outcomes does the customer's reply to the follow-up message fit? It decides where the flow goes next.";


export function perguntaDoFollowup(classes: readonly string[], hint?: string): Pergunta | null {
  if (!saidasCabemNaPergunta(classes)) return null;
  const withHint = hint?.trim() ? `${INSTRUCTION} Dica de quem montou o fluxo: ${hint.trim()}` : INSTRUCTION;
  return { tipo: "choice", instrucao: withHint, criterios: Object.fromEntries(classes.map((c) => [c, null])) };
}

export interface EscolhaDoJev {

  estado: EstadoQuePergunta;

  classe: string;

  probabilidade: number;
  confianca: number;

  modelo: string;
  tokensDeEntrada: number;
  tokensDeSaida: number;
  latenciaMs: number;

  messageId: string;
}

export interface EntradaDoFollowup {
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
  input: EntradaDoFollowup,
  state: EstadoQuePergunta,
  question: Pergunta,
  messageId: string,
  deps: DependenciasDoPonto,
): Promise<EscolhaDoJev | null> {
  const target = { organizationId: input.organizationId, tarefa: TAREFA_DO_FOLLOWUP.id };
  if (!podeTentar(target)) return null;

  const r = await decidirNoPonto(
    {
      ponto: "followup_classify",
      organizationId: input.organizationId,
      estado: scrubMessage(input.mensagem),
      perguntas: { followup: question },
    },
    deps,
  );
  if (!r.ok) {
    registrarFalha(target, r.motivo, Date.now(), r.retryAfterMs);
    if (r.motivo !== "sem_credencial") {
      logger.warn("Jev não respondeu sobre a resposta ao follow-up; vale só a IA de sempre", {
        organization_id: input.organizationId,
        motivo: r.motivo,
      });
    }
    if (r.exigeAcao) await registrarFalhaQuePedeAcao(pool, { ...input, purpose: "followup_classify" }, r);
    return null;
  }

  const response = r.respostas["followup"];
  if (response?.tipo !== "choice" || !input.classes.includes(response.escolha)) {
    registrarFalha(target, "resposta_ilegivel", Date.now());
    logger.warn("Jev respondeu ao follow-up fora das saídas do passo; vale só a IA de sempre", {
      organization_id: input.organizationId,
    });
    return null;
  }

  registrarSucesso(target);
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


export async function registrarFollowupDoJev(
  pool: pg.Pool,
  input: Pick<EntradaDoFollowup, "organizationId" | "contactId" | "jobId" | "conversationId">,
  jev: EscolhaDoJev,
  aiClass: string | null,
): Promise<void> {
  try {
    await pool.query(
      `with observacao as (
         insert into public.jev_observacoes as o
           (organization_id, tarefa, estado, conversation_id, message_id, job_id,
            rotulo_jev, probabilidade_jev, confianca_jev, rotulo_atual, modelo, latencia_ms)
         values ($1, $9, $10, $11, $12, $3, $13, $14, $15, $16, $17, $8)
         on conflict (organization_id, tarefa, message_id) where message_id is not null
         do update set rotulo_atual = excluded.rotulo_atual
          where o.rotulo_atual is null and o.job_id is not distinct from excluded.job_id
       )
       insert into public.llm_calls
         (organization_id, contact_id, job_id, purpose, provider, model,
          input_tokens, output_tokens, cost_cents, latency_ms, status, origem_da_escolha)
       values ($1, $2, $3, 'followup_classify', 'typesafe', $4, $5, $6, $7, $8, 'ok', 'jev_observacao')`,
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
        TAREFA_DO_FOLLOWUP.id,
        jev.estado,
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


export interface JevNoFollowup {

  escolha: Promise<EscolhaDoJev | null>;

  observar(aiClass: string | null): void;
}

export function consultarJevNoFollowup(
  pool: pg.Pool,
  input: EntradaDoFollowup,
  deps: DependenciasDoPonto = {},
): JevNoFollowup {

  const question = input.mensagem.trim() === "" ? null : perguntaDoFollowup(input.classes, input.dica);
  const choice: Promise<EscolhaDoJev | null> =
    question === null
      ? Promise.resolve(null)
      : estadoDaTarefaNoPool(pool, input.organizationId, TAREFA_DO_FOLLOWUP)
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
      void choice.then((jev) => (jev === null ? undefined : registrarFollowupDoJev(pool, input, jev, aiClass)));
    },
  };
}
