/** O CLIMA DA CONVERSA, MEDIDO PELO SYSTEM ONE. */
import { scrubMessage } from "@/lib/sentry/scrub";

import type { MotivoComRede } from "./cliente";
import { podeTentar, registrarFalha, registrarSucesso } from "./disjuntor";
import { decidirNoPonto, type DependenciasDoPonto } from "./ponto";
import { TAREFA_DO_CLIMA } from "./tarefas";

/**
 * A escala, ORDENADA do pior ao melhor — a ordem É o contrato do `score`, porque o
 * fornecedor devolve a posição.
 */
export const NIVEIS_DE_CLIMA = [
  "customer angry, outraged or threatening to leave — open hostility toward whoever is replying: a threat, swearing or an aggressive demand to talk to a person",
  "customer dissatisfied WITH THE SERVICE, without open hostility — complaining about delays, a reply that doesn't solve it or a curt charge",
  "customer just describing the problem that brought them here or exchanging information, without irritation toward whoever is replying (e.g.: \"I got blocked on Uber\")",
  "customer satisfied or cooperative",
  "customer enthusiastic, complimenting or expressing thanks",
] as const;

/**
 * A instrução diz o que medir, e não só onde olhar: "relatar o problema é
 * informação, não reclamação" é a separação que o prompt da IA de sempre ganhou …
 */
const INSTRUCAO =
  "Based on the customer's LAST message, where is the mood of the conversation? Measure hostility toward the SERVICE, not the subject: describing the problem the person has is information, not a complaint.";

export interface EntradaDoClima {
  organizationId: string;
  mensagem: string;
}

export type ClimaMedido =
  | {
      ok: true;
      /** 0 = péssimo, 1 = ótimo — a mesma régua que `messages.metadata.sentiment_score` usa. */
      score01: number;
      /** Probabilidade calibrada do fornecedor. Guardada para a telemetria, não para decidir. */
      confianca: number;
      /** A versão que DE FATO respondeu — vai para `llm_calls.model` e para o preço. */
      modelo: string;
      tokensDeEntrada: number;
      tokensDeSaida: number;
      latenciaMs: number;
    }
  | {
      ok: false;
      /** A pergunta saiu para a rede — e é só nesse caso que a falha vira linha em Execuções. */
      tentouRede: true;
      motivo: MotivoComRede;
      exigeAcao: boolean;
      defeitoNosso: boolean;
      latenciaMs: number;
    }
  | {
      ok: false;
      /** Nada saiu: é configuração (sem chave) ou o disjuntor segurando, não incidente. */
      tentouRede: false;
      motivo: "sem_credencial" | "disjuntor_aberto";
      exigeAcao: false;
      defeitoNosso: false;
      latenciaMs: number;
    };

export async function medirClima(
  entrada: EntradaDoClima,
  deps: DependenciasDoPonto = {},
): Promise<ClimaMedido> {
  const inicio = Date.now();
  const alvo = { organizationId: entrada.organizationId, tarefa: TAREFA_DO_CLIMA.id };
  if (!podeTentar(alvo, inicio)) {
    return { ok: false, motivo: "disjuntor_aberto", exigeAcao: false, defeitoNosso: false, tentouRede: false, latenciaMs: 0 };
  }

  const r = await decidirNoPonto(
    {
      ponto: "sentiment_classify",
      organizationId: entrada.organizationId,
      estado: scrubMessage(entrada.mensagem),
      perguntas: {
        clima: { tipo: "score", instrucao: INSTRUCAO, criterios: NIVEIS_DE_CLIMA },
      },
    },
    deps,
  );
  // A régua é a da chamada (`r.latenciaMs`), não a do relógio acima, que conta
  // também a busca da chave no banco — a IA de sempre, ao lado em Execuções …
  const latenciaMs = r.latenciaMs ?? Date.now() - inicio;

  if (!r.ok) {
    registrarFalha(alvo, r.motivo, Date.now(), r.retryAfterMs);
    if (r.motivo === "sem_credencial" || r.motivo === "disjuntor_aberto") {
      return { ok: false, motivo: r.motivo, exigeAcao: false, defeitoNosso: false, tentouRede: false, latenciaMs };
    }
    return {
      ok: false,
      motivo: r.motivo,
      exigeAcao: r.exigeAcao,
      defeitoNosso: r.defeitoNosso,
      tentouRede: true,
      latenciaMs,
    };
  }

  const resposta = r.respostas["clima"];
  const teto = NIVEIS_DE_CLIMA.length - 1;
  if (
    resposta === undefined ||
    resposta.tipo !== "score" ||
    !Number.isFinite(resposta.score) ||
    resposta.score < 0 ||
    resposta.score > teto
  ) {
    // Fora da escala = contrato mudou. Normalizar assim mesmo produziria um número
    // plausível e errado, e o limiar de handoff passaria a disparar por régua trocada.
    registrarFalha(alvo, "resposta_ilegivel", Date.now());
    return { ok: false, motivo: "resposta_ilegivel", exigeAcao: false, defeitoNosso: false, tentouRede: true, latenciaMs };
  }

  registrarSucesso(alvo);
  return {
    ok: true,
    score01: resposta.score / teto,
    confianca: resposta.confianca,
    modelo: r.modelo,
    tokensDeEntrada: r.uso.tokensDeEntrada,
    tokensDeSaida: r.uso.tokensDeSaida,
    latenciaMs,
  };
}
