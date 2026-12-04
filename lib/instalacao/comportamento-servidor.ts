
import { pisoDeExigenciaDeAssinaturaNoWebhook } from "@/lib/channels/exigencia-de-assinatura";
import { normalizarChaveDeOrcamento } from "@/lib/agent-engine/edge/llm/orcamento";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { semearLinhaDaInstalacao } from "@/lib/auth/politica-de-cadastro";

import {
  carregarComportamento,
  invalidarComportamento,
  type ComportamentoDaInstalacao,
  type DivulgacaoDePagamento,
} from "./comportamento";

const COLUMNS =
  "orcamento_de_ia, exigir_assinatura_no_webhook, divulgacao_de_pagamento, promessa_semantica";


export function pisoDaInstalacao(): ComportamentoDaInstalacao {
  return {
    orcamento_de_ia: normalizarChaveDeOrcamento(env.AI_BUDGET_ENFORCEMENT),
    exigir_assinatura_no_webhook: pisoDeExigenciaDeAssinaturaNoWebhook(),
    divulgacao_de_pagamento: modeOfDisclosureOfEnv(env.DISCLOSURE_MODE),
    promessa_semantica: env.PROMISE_SEMANTIC_ENABLED !== "false",
  };
}

function modeOfDisclosureOfEnv(value: string | undefined): DivulgacaoDePagamento {
  return (value ?? "").trim().toLowerCase() === "veto" ? "veto" : "inject";
}


export async function carregarComportamentoDaInstalacao(): Promise<ComportamentoDaInstalacao> {
  return carregarComportamento(async () => {
    const { data, error } = await createAdminClient()
      .from("platform_settings")
      .select(COLUMNS)
      .eq("id", 1)




      .abortSignal(new AbortController().signal)
      .maybeSingle();



    if (error) throw new Error(`${error.code ?? "?"}: ${error.message}`);
    return data;
  }, pisoDaInstalacao());
}


export async function gravarComportamentoDaInstalacao(
  values: ComportamentoDaInstalacao,
  actorUserId: string,
): Promise<boolean> {
  try {


    if (!(await semearLinhaDaInstalacao())) return false;
    const { error } = await createAdminClient()
      .from("platform_settings")
      .upsert({ id: 1, ...values, updated_by: actorUserId }, { onConflict: "id" });

    if (error) {
      logger.error("comportamento da instalação: não deu para gravar", {
        codigo: error.code,
        detalhe: error.message,
      });
      return false;
    }
    invalidarComportamento();
    return true;
  } catch (error) {
    logger.error("comportamento da instalação: gravação falhou", {
      detalhe: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
