
import type pg from "pg";

import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { logger } from "@/lib/logger";
import { scrubMessage } from "@/lib/sentry/scrub";

import type { Pergunta, Resposta } from "./cliente";
import type { EstadoQuePergunta } from "./config";
import { podeTentar, registrarFalha, registrarSucesso } from "./disjuntor";
import { estadoDaTarefaNoPool } from "./pool";
import { decidirNoPonto, destinoDasTarefas, type DependenciasDoPonto } from "./ponto";
import { TAREFA_DA_URGENCIA } from "./tarefas";


export const LIMIAR_RISCO_AGORA = 0.8;

export const LIMIAR_HIPOTETICO = 0.5;


export const PERGUNTAS_DA_URGENCIA: Record<string, Pergunta> = {
  risco_agora: {
    tipo: "noul",
    instrucao:
      "Does the message describe a situation where someone's physical safety or health is at risk NOW (accident, fire, gas, failing brakes, injury, fainting), in any language?",
    criterios: {
      true: "Someone is in danger now: accident, fire or smoke, gas leak, brakes that won't hold, injury, fainting or sudden illness.",
      false: "Anything else: a question about product, price, time frame, pests or maintenance, with nobody in danger now.",
    },
  },
  hipotetico: {
    tipo: "noul",
    instrucao:
      "Is the message a hypothetical question, a past event already resolved or a figure of speech, and not a situation happening now?",
    criterios: {
      true: "Speaks as an example, a theoretical chance, something that already happened or a joke — nothing is happening now.",
      false: "Describes something happening now, like the customer's report of what just occurred.",
    },
  },
};

export interface UrgenciaDoJev {

  estado: EstadoQuePergunta;
  risco_agora: number;
  hipotetico: number;

  percebeu: boolean;

  modelo: string;
  tokensDeEntrada: number;
  tokensDeSaida: number;
  latenciaMs: number;
}


function noul(response: Resposta | undefined): number | null {
  if (response?.tipo !== "noul") return null;
  return Number.isFinite(response.noul) && response.noul >= 0 && response.noul <= 1 ? response.noul : null;
}


export function percebeuRisco(current_risk: number, hypothetical: number): boolean {
  return current_risk > LIMIAR_RISCO_AGORA && hypothetical < LIMIAR_HIPOTETICO;
}

export interface EntradaDaUrgencia {
  organizationId: string;
  conversationId: string | null;

  mensagem: string;
  messageId: string | null;
  contactId: string | null;
  jobId: string | null;
}


export async function perguntarUrgenciaAoJev(
  pool: pg.Pool,
  input: EntradaDaUrgencia,
  deps: DependenciasDoPonto = {},
): Promise<UrgenciaDoJev | null> {
  if (input.mensagem.trim() === "") return null;
  const state = await estadoDaTarefaNoPool(pool, input.organizationId, TAREFA_DA_URGENCIA);
  if (state === "desligada") return null;

  const target = { organizationId: input.organizationId, tarefa: TAREFA_DA_URGENCIA.id };
  if (!podeTentar(target)) return null;

  const questions: Record<string, Pergunta> = PERGUNTAS_DA_URGENCIA;
  const r = await decidirNoPonto(
    { organizationId: input.organizationId, estado: { mensagem: scrubMessage(input.mensagem) }, perguntas: questions },
    {
      ...deps,

      ...(deps.buscarDestino || deps.buscarChave
        ? {}
        : { buscarDestino: (org: string) => destinoDasTarefas(org, [TAREFA_DA_URGENCIA]) }),
    },
  );
  if (!r.ok) {
    registrarFalha(target, r.motivo, Date.now(), r.retryAfterMs);
    // Sem chave é configuração, não falha. As outras ficam no log sem o texto
    // da mensagem: a regra de hoje continuou decidindo, e ela não pede nada.
    if (r.motivo !== "sem_credencial") {
      logger.warn("Jev não respondeu sobre o risco da mensagem represada; vale só a regra de urgência", {
        organization_id: input.organizationId,
        motivo: r.motivo,
      });
    }
    return null;
  }

  const risk = noul(r.respostas["risco_agora"]);
  const hypothetical = noul(r.respostas["hipotetico"]);
  if (risk === null || hypothetical === null) {
    registrarFalha(target, "resposta_ilegivel", Date.now());
    logger.warn("Jev respondeu sobre o risco da mensagem represada fora de uma probabilidade", {
      organization_id: input.organizationId,
    });
    return null;
  }

  registrarSucesso(target);
  return {
    estado: state,
    risco_agora: risk,
    hipotetico: hypothetical,
    percebeu: percebeuRisco(risk, hypothetical),
    modelo: r.modelo,
    tokensDeEntrada: r.uso.tokensDeEntrada,
    tokensDeSaida: r.uso.tokensDeSaida,
    latenciaMs: r.latenciaMs,
  };
}

export interface RegistroDaUrgencia {
  organizationId: string;
  contactId: string | null;
  conversationId: string | null;
  messageId: string | null;
  jobId: string | null;
  urgencia: UrgenciaDoJev;
}


export async function registrarUrgenciaDoJev(pool: pg.Pool, r: RegistroDaUrgencia): Promise<void> {
  try {
    await pool.query(
      `with observacao as (
         insert into public.jev_observacoes
          (organization_id, tarefa, estado, conversation_id, message_id, job_id,
           rotulo_jev, probabilidade_jev, rotulo_atual, modelo, latencia_ms)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         -- O retry do job pergunta de novo sobre a MESMA mensagem: a primeira
         -- resposta fica, e o custo da segunda entra em llm_calls, porque houve.
         on conflict (organization_id, tarefa, message_id) where message_id is not null do nothing
      )
      insert into public.llm_calls
        (organization_id, contact_id, job_id, purpose, provider, model,
         input_tokens, output_tokens, cost_cents, latency_ms, status, origem_da_escolha)
      values ($1, $12, $6, 'jev_sinal_de_urgencia', 'typesafe', $13, $14, $15, $16, $11, 'ok', $17)`,
      [
        r.organizationId,
        TAREFA_DA_URGENCIA.id,
        r.urgencia.estado,
        r.conversationId,
        r.messageId,
        r.jobId,
        r.urgencia.percebeu ? "sim" : "nao",
        r.urgencia.risco_agora,

        "nao",
        r.urgencia.modelo,
        r.urgencia.latenciaMs,
        r.contactId,
        `typesafe/${r.urgencia.modelo}`,
        r.urgencia.tokensDeEntrada,
        r.urgencia.tokensDeSaida,

        costCents(r.urgencia.modelo, {
          inputTokens: r.urgencia.tokensDeEntrada,
          outputTokens: r.urgencia.tokensDeSaida,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        }),
        r.urgencia.estado === "decidindo" ? "jev" : "jev_observacao",
      ],
    );
  } catch (error) {

    logger.warn("observação do Jev sobre o risco represado não foi gravada", {
      organization_id: r.organizationId,
      erro: error instanceof Error ? error.message.slice(0, 200) : typeof error,
    });
  }
}
