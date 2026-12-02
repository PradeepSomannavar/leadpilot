
import { scrubMessage } from "@/lib/sentry/scrub";

import type { MotivoComRede } from "./cliente";
import { podeTentar, registrarFalha, registrarSucesso } from "./disjuntor";
import { decidirNoPonto, type DependenciasDoPonto } from "./ponto";
import { TAREFA_DO_CLIMA } from "./tarefas";


export const NIVEIS_DE_CLIMA = [
  "customer angry, outraged or threatening to leave — open hostility toward whoever is replying: a threat, swearing or an aggressive demand to talk to a person",
  "customer dissatisfied WITH THE SERVICE, without open hostility — complaining about delays, a reply that doesn't solve it or a curt charge",
  "customer just describing the problem that brought them here or exchanging information, without irritation toward whoever is replying (e.g.: \"I got blocked on Uber\")",
  "customer satisfied or cooperative",
  "customer enthusiastic, complimenting or expressing thanks",
] as const;


const INSTRUCTION =
  "Based on the customer's LAST message, where is the mood of the conversation? Measure hostility toward the SERVICE, not the subject: describing the problem the person has is information, not a complaint.";

export interface EntradaDoClima {
  organizationId: string;
  mensagem: string;
}

export type ClimaMedido =
  | {
      ok: true;

      score01: number;

      confianca: number;

      modelo: string;
      tokensDeEntrada: number;
      tokensDeSaida: number;
      latenciaMs: number;
    }
  | {
      ok: false;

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
  input: EntradaDoClima,
  deps: DependenciasDoPonto = {},
): Promise<ClimaMedido> {
  const start = Date.now();
  const target = { organizationId: input.organizationId, tarefa: TAREFA_DO_CLIMA.id };
  if (!podeTentar(target, start)) {
    return { ok: false, motivo: "disjuntor_aberto", exigeAcao: false, defeitoNosso: false, tentouRede: false, latenciaMs: 0 };
  }

  const r = await decidirNoPonto(
    {
      ponto: "sentiment_classify",
      organizationId: input.organizationId,
      estado: scrubMessage(input.mensagem),
      perguntas: {
        clima: { tipo: "score", instrucao: INSTRUCTION, criterios: NIVEIS_DE_CLIMA },
      },
    },
    deps,
  );


  const latencyMs = r.latenciaMs ?? Date.now() - start;

  if (!r.ok) {
    registrarFalha(target, r.motivo, Date.now(), r.retryAfterMs);
    if (r.motivo === "sem_credencial" || r.motivo === "disjuntor_aberto") {
      return { ok: false, motivo: r.motivo, exigeAcao: false, defeitoNosso: false, tentouRede: false, latenciaMs: latencyMs };
    }
    return {
      ok: false,
      motivo: r.motivo,
      exigeAcao: r.exigeAcao,
      defeitoNosso: r.defeitoNosso,
      tentouRede: true,
      latenciaMs: latencyMs,
    };
  }

  const response = r.respostas["clima"];
  const cap = NIVEIS_DE_CLIMA.length - 1;
  if (
    response === undefined ||
    response.tipo !== "score" ||
    !Number.isFinite(response.score) ||
    response.score < 0 ||
    response.score > cap
  ) {


    registrarFalha(target, "resposta_ilegivel", Date.now());
    return { ok: false, motivo: "resposta_ilegivel", exigeAcao: false, defeitoNosso: false, tentouRede: true, latenciaMs: latencyMs };
  }

  registrarSucesso(target);
  return {
    ok: true,
    score01: response.score / cap,
    confianca: response.confianca,
    modelo: r.modelo,
    tokensDeEntrada: r.uso.tokensDeEntrada,
    tokensDeSaida: r.uso.tokensDeSaida,
    latenciaMs: latencyMs,
  };
}
