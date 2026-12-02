

import { logger } from "@/lib/logger";


export type ChaveDeOrcamentoDaInstalacao = "on" | "avisar" | "off";


export type DivulgacaoDePagamento = "inject" | "veto";

export interface ComportamentoDaInstalacao {
  readonly orcamento_de_ia: ChaveDeOrcamentoDaInstalacao;
  readonly exigir_assinatura_no_webhook: boolean;
  readonly divulgacao_de_pagamento: DivulgacaoDePagamento;
  readonly promessa_semantica: boolean;
}

const KEYS_OF_BUDGET: readonly ChaveDeOrcamentoDaInstalacao[] = ["on", "avisar", "off"];
const DISCLOSURES: readonly DivulgacaoDePagamento[] = ["inject", "veto"];


const TTL_MS = 30_000;

type Memory = { readonly valor: ComportamentoDaInstalacao; readonly expiraEm: number };

declare global {
  var __comportamentoDaInstalacao: Memory | undefined;

  var __ultimoComportamentoConhecido: ComportamentoDaInstalacao | undefined;

  var __geracaoDoComportamento: number | undefined;
}


export function invalidarComportamento(): void {
  globalThis.__geracaoDoComportamento = (globalThis.__geracaoDoComportamento ?? 0) + 1;
  globalThis.__comportamentoDaInstalacao = undefined;
}


export function esquecerComportamento(): void {
  globalThis.__comportamentoDaInstalacao = undefined;
  globalThis.__ultimoComportamentoConhecido = undefined;
  globalThis.__geracaoDoComportamento = undefined;
}


export function comportamentoEmVigor(): ComportamentoDaInstalacao | null {
  return (
    globalThis.__comportamentoDaInstalacao?.valor ??
    globalThis.__ultimoComportamentoConhecido ??
    null
  );
}


export function interpretarLinha(
  row: unknown,
  threshold: ComportamentoDaInstalacao,
): ComportamentoDaInstalacao {
  if (row === null || typeof row !== "object") return threshold;
  const raw = row as Record<string, unknown>;

  const key = raw.orcamento_de_ia;
  const disclosure = raw.divulgacao_de_pagamento;
  const require = raw.exigir_assinatura_no_webhook;
  const promise = raw.promessa_semantica;

  return {
    orcamento_de_ia: ehChaveDeOrcamento(key) ? key : threshold.orcamento_de_ia,
    exigir_assinatura_no_webhook:
      typeof require === "boolean" ? require : threshold.exigir_assinatura_no_webhook,
    divulgacao_de_pagamento: ehDivulgacao(disclosure) ? disclosure : threshold.divulgacao_de_pagamento,
    promessa_semantica: typeof promise === "boolean" ? promise : threshold.promessa_semantica,
  };
}

export function ehChaveDeOrcamento(value: unknown): value is ChaveDeOrcamentoDaInstalacao {
  return typeof value === "string" && KEYS_OF_BUDGET.includes(value as never);
}

export function ehDivulgacao(value: unknown): value is DivulgacaoDePagamento {
  return typeof value === "string" && DISCLOSURES.includes(value as never);
}


export async function carregarComportamento(
  readLocal: () => Promise<unknown>,
  threshold: ComportamentoDaInstalacao,
): Promise<ComportamentoDaInstalacao> {
  const memory = globalThis.__comportamentoDaInstalacao;
  if (memory && memory.expiraEm > Date.now()) return memory.valor;



  const generation = globalThis.__geracaoDoComportamento ?? 0;

  let read: unknown;
  try {
    read = await readLocal();
  } catch (error) {
    notifyOneTime("leitura|excecao", {
      detalhe: error instanceof Error ? error.message : String(error),
    });
    return globalThis.__ultimoComportamentoConhecido ?? threshold;
  }



  const value = read === null || read === undefined ? threshold : interpretarLinha(read, threshold);
  globalThis.__ultimoComportamentoConhecido = value;

  if ((globalThis.__geracaoDoComportamento ?? 0) === generation) {
    globalThis.__comportamentoDaInstalacao = { valor: value, expiraEm: Date.now() + TTL_MS };
  }
  return value;
}

const notified = new Set<string>();

function notifyOneTime(key: string, context: Record<string, unknown>): void {
  if (notified.has(key)) return;
  notified.add(key);
  logger.warn(
    "comportamento da instalação: não deu para ler do banco; vale o último valor conhecido",
    context,
  );
}




export function chaveDeOrcamentoDaInstalacao(
  threshold: ChaveDeOrcamentoDaInstalacao,
): ChaveDeOrcamentoDaInstalacao {
  return comportamentoEmVigor()?.orcamento_de_ia ?? threshold;
}


export function exigirAssinaturaNoWebhookDaInstalacao(threshold: boolean): boolean {
  return comportamentoEmVigor()?.exigir_assinatura_no_webhook ?? threshold;
}


export function modoDeDivulgacaoDaInstalacao(threshold: DivulgacaoDePagamento): DivulgacaoDePagamento {
  return comportamentoEmVigor()?.divulgacao_de_pagamento ?? threshold;
}


export function promessaSemanticaDaInstalacao(threshold: boolean): boolean {
  return comportamentoEmVigor()?.promessa_semantica ?? threshold;
}
