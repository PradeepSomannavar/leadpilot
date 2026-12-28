

import { logger } from "@/lib/logger";


export type InstallationBudgetKey = "on" | "avisar" | "off";


export type PaymentDisclosure = "inject" | "veto";

export interface InstallationBehavior {
  readonly orcamento_de_ia: InstallationBudgetKey;
  readonly exigir_assinatura_no_webhook: boolean;
  readonly divulgacao_de_pagamento: PaymentDisclosure;
  readonly promessa_semantica: boolean;
}

const KEYS_OF_BUDGET: readonly InstallationBudgetKey[] = ["on", "avisar", "off"];
const DISCLOSURES: readonly PaymentDisclosure[] = ["inject", "veto"];


const TTL_MS = 30_000;

type Memory = { readonly valor: InstallationBehavior; readonly expiraEm: number };

declare global {
  var __comportamentoDaInstalacao: Memory | undefined;

  var __ultimoComportamentoConhecido: InstallationBehavior | undefined;

  var __geracaoDoComportamento: number | undefined;
}


export function invalidateBehavior(): void {
  globalThis.__geracaoDoComportamento = (globalThis.__geracaoDoComportamento ?? 0) + 1;
  globalThis.__comportamentoDaInstalacao = undefined;
}


export function forgetBehavior(): void {
  globalThis.__comportamentoDaInstalacao = undefined;
  globalThis.__ultimoComportamentoConhecido = undefined;
  globalThis.__geracaoDoComportamento = undefined;
}


export function currentBehavior(): InstallationBehavior | null {
  return (
    globalThis.__comportamentoDaInstalacao?.valor ??
    globalThis.__ultimoComportamentoConhecido ??
    null
  );
}


export function interpretRow(
  row: unknown,
  threshold: InstallationBehavior,
): InstallationBehavior {
  if (row === null || typeof row !== "object") return threshold;
  const raw = row as Record<string, unknown>;

  const key = raw.ai_budget ?? raw.orcamento_de_ia;
  const disclosure = raw.payment_disclosure ?? raw.divulgacao_de_pagamento;
  const require = raw.require_webhook_signature ?? raw.exigir_assinatura_no_webhook;
  const promise = raw.semantic_promise ?? raw.promessa_semantica;

  return {
    orcamento_de_ia: isBudgetKey(key) ? key : threshold.orcamento_de_ia,
    exigir_assinatura_no_webhook:
      typeof require === "boolean" ? require : threshold.exigir_assinatura_no_webhook,
    divulgacao_de_pagamento: isDisclosure(disclosure) ? disclosure : threshold.divulgacao_de_pagamento,
    promessa_semantica: typeof promise === "boolean" ? promise : threshold.promessa_semantica,
  };
}

export function isBudgetKey(value: unknown): value is InstallationBudgetKey {
  return typeof value === "string" && KEYS_OF_BUDGET.includes(value as never);
}

export function isDisclosure(value: unknown): value is PaymentDisclosure {
  return typeof value === "string" && DISCLOSURES.includes(value as never);
}


export async function loadBehavior(
  readLocal: () => Promise<unknown>,
  threshold: InstallationBehavior,
): Promise<InstallationBehavior> {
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



  const value = read === null || read === undefined ? threshold : interpretRow(read, threshold);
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




export function installationBudgetKey(
  threshold: InstallationBudgetKey,
): InstallationBudgetKey {
  return currentBehavior()?.orcamento_de_ia ?? threshold;
}


export function requireInstallationWebhookSignature(threshold: boolean): boolean {
  return currentBehavior()?.exigir_assinatura_no_webhook ?? threshold;
}


export function installationDisclosureMode(threshold: PaymentDisclosure): PaymentDisclosure {
  return currentBehavior()?.divulgacao_de_pagamento ?? threshold;
}


export function installationSemanticPromise(threshold: boolean): boolean {
  return currentBehavior()?.promessa_semantica ?? threshold;
}
