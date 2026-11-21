/**
 * A leitura e a escrita do comportamento da instalação pelo NEXT — Supabase
 * admin, o mesmo caminho do molde `lib/auth/politica-de-cadastro.ts`.
 */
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

const COLUNAS =
  "orcamento_de_ia, exigir_assinatura_no_webhook, divulgacao_de_pagamento, promessa_semantica";

/**
 * O PISO do Next: o que o `.env` desta instalação declara. Responde quando a
 * linha não existe (instalação que nunca abriu a tela) e quando o processo …
 */
export function pisoDaInstalacao(): ComportamentoDaInstalacao {
  return {
    orcamento_de_ia: normalizarChaveDeOrcamento(env.AI_BUDGET_ENFORCEMENT),
    exigir_assinatura_no_webhook: pisoDeExigenciaDeAssinaturaNoWebhook(),
    divulgacao_de_pagamento: modoDeDivulgacaoDoEnv(env.DISCLOSURE_MODE),
    promessa_semantica: env.PROMISE_SEMANTIC_ENABLED !== "false",
  };
}

function modoDeDivulgacaoDoEnv(valor: string | undefined): DivulgacaoDePagamento {
  return (valor ?? "").trim().toLowerCase() === "veto" ? "veto" : "inject";
}

/**
 * Lê a linha da instalação e devolve o valor EFETIVO (linha acima, `.env` como
 * piso). NUNCA LANÇA:
 */
export async function carregarComportamentoDaInstalacao(): Promise<ComportamentoDaInstalacao> {
  return carregarComportamento(async () => {
    const { data, error } = await createAdminClient()
      .from("platform_settings")
      .select(COLUNAS)
      .eq("id", 1)
      // Fora da deduplicação de `fetch` do Next dentro de um render: sem o `signal`,
      // uma 2ª leitura do MESMO render, feita depois de uma escrita ter invalidado o
      // memo, recebe a resposta de ANTES dela e a memoiza. O porquê inteiro está em
      // `lerLinha` de `lib/branding/instalacao.ts` (#1218). Nunca é abortado.
      .abortSignal(new AbortController().signal)
      .maybeSingle();

    // Erro = o banco NÃO falou; a degradação (último valor conhecido) é decisão
    // de `carregarComportamento`. Ausência de linha é outra coisa:
    if (error) throw new Error(`${error.code ?? "?"}: ${error.message}`);
    return data;
  }, pisoDaInstalacao());
}

/**
 * Grava o comportamento inteiro. `upsert` e não `update`: a linha só passa a
 * existir quando alguém configura algo, e é por isso que a leitura trata "sem …
 */
export async function gravarComportamentoDaInstalacao(
  valores: ComportamentoDaInstalacao,
  atorUserId: string,
): Promise<boolean> {
  try {
    // Sem a semente, esta gravação criaria a linha com `signup_mode='aberto'`
    // e reabriria o cadastro de quem declarou `SIGNUP_MODE=so_convite`.
    if (!(await semearLinhaDaInstalacao())) return false;
    const { error } = await createAdminClient()
      .from("platform_settings")
      .upsert({ id: 1, ...valores, updated_by: atorUserId }, { onConflict: "id" });

    if (error) {
      logger.error("comportamento da instalação: não deu para gravar", {
        codigo: error.code,
        detalhe: error.message,
      });
      return false;
    }
    invalidarComportamento();
    return true;
  } catch (erro) {
    logger.error("comportamento da instalação: gravação falhou", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return false;
  }
}
