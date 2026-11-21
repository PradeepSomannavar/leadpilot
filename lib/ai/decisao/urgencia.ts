/**
 * O SINAL DE URGÊNCIA QUE A REGRA NÃO VIU, PERGUNTADO AO JEV (#2232) — a
 * terceira tarefa em cascata dele, e a primeira no RAMO REPRESADO do turno …
 */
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

/** Acima disso o Jev diz "há risco AGORA". `>` — igual não passa. */
export const LIMIAR_RISCO_AGORA = 0.8;
/** Abaixo disso o Jev não vê hipótese, fato passado nem figura de linguagem. `<` — igual não passa. */
export const LIMIAR_HIPOTETICO = 0.5;

/**
 * As duas perguntas tipadas, no estado `{ mensagem }` (a última, depois do
 * `scrubMessage` — o aceite em vigor: cada mensagem, sozinha).
 */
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
  /** O estado da tarefa quando ele respondeu — é o que decide se o alerta abre. */
  estado: EstadoQuePergunta;
  risco_agora: number;
  hipotetico: number;
  /** Passou dos dois limiares: a regra não viu, e ele viu. */
  percebeu: boolean;
  /** A versão que DE FATO respondeu — vai para `llm_calls.model` e para o preço. */
  modelo: string;
  tokensDeEntrada: number;
  tokensDeSaida: number;
  latenciaMs: number;
}

/** A probabilidade de "sim" de uma pergunta, ou `null` quando a resposta não é uma. */
function noul(resposta: Resposta | undefined): number | null {
  if (resposta?.tipo !== "noul") return null;
  return Number.isFinite(resposta.noul) && resposta.noul >= 0 && resposta.noul <= 1 ? resposta.noul : null;
}

/** `risco_agora > 0,8` e `hipotetico < 0,5`, em código — a única porta do alerta. */
export function percebeuRisco(risco_agora: number, hipotetico: number): boolean {
  return risco_agora > LIMIAR_RISCO_AGORA && hipotetico < LIMIAR_HIPOTETICO;
}

export interface EntradaDaUrgencia {
  organizationId: string;
  conversationId: string | null;
  /** A mensagem que o cliente digitou — é ela que sai, depois do scrub. */
  mensagem: string;
  messageId: string | null;
  contactId: string | null;
  jobId: string | null;
}

/** Pergunta ao Jev, só onde a regra disse não. `null` quando ele não opina: */
export async function perguntarUrgenciaAoJev(
  pool: pg.Pool,
  entrada: EntradaDaUrgencia,
  deps: DependenciasDoPonto = {},
): Promise<UrgenciaDoJev | null> {
  if (entrada.mensagem.trim() === "") return null;
  const estado = await estadoDaTarefaNoPool(pool, entrada.organizationId, TAREFA_DA_URGENCIA);
  if (estado === "desligada") return null;

  const alvo = { organizationId: entrada.organizationId, tarefa: TAREFA_DA_URGENCIA.id };
  if (!podeTentar(alvo)) return null;

  const perguntas: Record<string, Pergunta> = PERGUNTAS_DA_URGENCIA;
  const r = await decidirNoPonto(
    { organizationId: entrada.organizationId, estado: { mensagem: scrubMessage(entrada.mensagem) }, perguntas },
    {
      ...deps,
      // A chave desta tarefa (e não a de um ponto — não há ponto no registro).
      ...(deps.buscarDestino || deps.buscarChave
        ? {}
        : { buscarDestino: (org: string) => destinoDasTarefas(org, [TAREFA_DA_URGENCIA]) }),
    },
  );
  if (!r.ok) {
    registrarFalha(alvo, r.motivo, Date.now(), r.retryAfterMs);
    // Sem chave é configuração, não falha. As outras ficam no log sem o texto
    // da mensagem: a regra de hoje continuou decidindo, e ela não pede nada.
    if (r.motivo !== "sem_credencial") {
      logger.warn("Jev não respondeu sobre o risco da mensagem represada; vale só a regra de urgência", {
        organization_id: entrada.organizationId,
        motivo: r.motivo,
      });
    }
    return null;
  }

  const risco = noul(r.respostas["risco_agora"]);
  const hipotetico = noul(r.respostas["hipotetico"]);
  if (risco === null || hipotetico === null) {
    registrarFalha(alvo, "resposta_ilegivel", Date.now());
    logger.warn("Jev respondeu sobre o risco da mensagem represada fora de uma probabilidade", {
      organization_id: entrada.organizationId,
    });
    return null;
  }

  registrarSucesso(alvo);
  return {
    estado,
    risco_agora: risco,
    hipotetico,
    percebeu: percebeuRisco(risco, hipotetico),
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

/**
 * Uma linha em `jev_observacoes` (sem texto: só rótulo, probabilidade e
 * ponteiros) e uma em `llm_calls` (o custo, em Execuções), no MESMO comando …
 */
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
        // Por construção a regra disse não: é a cascata do #1747.
        "nao",
        r.urgencia.modelo,
        r.urgencia.latenciaMs,
        r.contactId,
        `typesafe/${r.urgencia.modelo}`,
        r.urgencia.tokensDeEntrada,
        r.urgencia.tokensDeSaida,
        // Fracionário: a centavo por chamada, o Jev custaria ~600x o preço real.
        costCents(r.urgencia.modelo, {
          inputTokens: r.urgencia.tokensDeEntrada,
          outputTokens: r.urgencia.tokensDeSaida,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        }),
        r.urgencia.estado === "decidindo" ? "jev" : "jev_observacao",
      ],
    );
  } catch (erro) {
    // A observação é telemetria: perdê-la não pode derrubar o atendimento.
    logger.warn("observação do Jev sobre o risco represado não foi gravada", {
      organization_id: r.organizationId,
      erro: erro instanceof Error ? erro.message.slice(0, 200) : typeof erro,
    });
  }
}
