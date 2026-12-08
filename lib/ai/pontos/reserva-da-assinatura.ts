




import { SUBSCRIPTION_PROVIDER } from "./provedores";

export { SUBSCRIPTION_PROVIDER };


export const SUBSCRIPTION_FALLBACK_PROVIDER = "openai";

const SUBSCRIPTION_FALLBACK: Readonly<Record<string, string>> = {
  [SUBSCRIPTION_PROVIDER]: SUBSCRIPTION_FALLBACK_PROVIDER,
};


export function fallbackProvider(provider: string): string | null {
  return SUBSCRIPTION_FALLBACK[provider] ?? null;
}


export type FailureReason =

  | "limite_de_uso"
  /** O token do login venceu e precisa ser renovado (401/403 com sinal de expiração). */
  | "token_expirado"
  /** A assinatura recusou a credencial sem dizer que ela venceu (401/403). */
  | "sem_autorizacao"
  /** A assinatura respondeu 5xx: a reserva existe para não deixar o cliente sem resposta. */
  | "falha_do_provedor"
  /** O pedido está errado (400 de payload, 404 de rota, 422 de parâmetro): o defeito é nosso. */
  | "erro_de_pedido"
  /** Não houve resposta (rede, DNS, timeout): a assinatura não chegou a julgar a credencial. */
  | "rede";


const EXPIRATION_SIGNALS: readonly RegExp[] = [
  /expir/,
  /invalid_grant/,
  /vencid/,
];


const USAGE_LIMIT_SIGNALS: readonly RegExp[] = [
  /usage[\s_-]*limits?/, // usage limit / usage_limit / Usage Limits
  /limite[s]? de uso/,
];


export function classifySubscriptionFailure(
  status: number | null,
  detail?: string | null,
): FailureReason | null {
  if (status === null) return "rede";
  if (status === 429 || status === 402) return "limite_de_uso";
  if (status === 401 || status === 403) {
    const text = (detail ?? "").toLowerCase();
    return EXPIRATION_SIGNALS.some((signal) => signal.test(text))
      ? "token_expirado"
      : "sem_autorizacao";
  }
  if (status >= 500) return "falha_do_provedor";
  if (status >= 400) {


    const text = (detail ?? "").toLowerCase();
    return USAGE_LIMIT_SIGNALS.some((signal) => signal.test(text))
      ? "limite_de_uso"
      : "erro_de_pedido";
  }
  return null;
}


export interface FailoverToFallback {
  acao: "tentar_reserva";

  provedorDeReserva: string;
  motivo: FailureReason;
}


export interface HandoffToHuman {
  acao: "passar_para_humano";
  motivo: FailureReason;
}

export type FailoverDecision = FailoverToFallback | HandoffToHuman;


export function decideSubscriptionFailover(input: {
  motivo: FailureReason | null;
  temChaveDeReserva: boolean;
}): FailoverDecision | null {
  const { motivo: reason } = input;
  if (reason === null) return null;
  if (input.temChaveDeReserva) {
    if (reason === "erro_de_pedido") return null;
    return {
      acao: "tentar_reserva",
      provedorDeReserva: SUBSCRIPTION_FALLBACK_PROVIDER,
      motivo: reason,
    };
  }
  return { acao: "passar_para_humano", motivo: reason };
}


export function decideProviderFailover(input: {
  provider: string;
  status: number | null;
  detalhe?: string | null;
  temChaveDeReserva: boolean;
}): FailoverDecision | null {
  if (fallbackProvider(input.provider) === null) return null;
  return decideSubscriptionFailover({
    motivo: classifySubscriptionFailure(input.status, input.detalhe),
    temChaveDeReserva: input.temChaveDeReserva,
  });
}




export interface ConfiguredModelFallback {
  provider: string;
  model: string;
}


export type ModelFailureReason = "cota" | "falha_do_provedor" | "tempo_esgotado";


export interface ModelFallbackFailover {
  acao: "tentar_reserva_do_modelo";
  provedorDeReserva: string;
  modeloDeReserva: string;
  motivo: ModelFailureReason;
}


const TIMEOUT_SIGNALS: readonly RegExp[] = [
  /timed? ?out/, // timeout / timed out / time out
  /etimedout/,
  /deadline exceeded/,
  /aborted due to timeout/,
];


export function hasTimedOut(detail?: string | null): boolean {
  const text = (detail ?? "").toLowerCase();
  return TIMEOUT_SIGNALS.some((signal) => signal.test(text));
}


export function classifyModelFallbackFailure(input: {
  status: number | null;
  detalhe?: string | null;
}): ModelFailureReason | null {
  const { status } = input;


  if (status === null) return hasTimedOut(input.detalhe) ? "tempo_esgotado" : null;
  if (status === 429) return "cota";
  if (status >= 500) return "falha_do_provedor";

  return null;
}


export function decideModelFallbackFailover(input: {
  reserva: ConfiguredModelFallback | null | undefined;
  status: number | null;
  detalhe?: string | null;
  jaCaiuParaAReserva: boolean;
}): ModelFallbackFailover | null {
  const fallback = input.reserva;

  if (fallback === null || fallback === undefined) return null;
  if (fallback.provider.trim() === "" || fallback.model.trim() === "") return null;

  if (input.jaCaiuParaAReserva) return null;
  const reason = classifyModelFallbackFailure({
    status: input.status,
    detalhe: input.detalhe,
  });
  if (reason === null) return null;
  return {
    acao: "tentar_reserva_do_modelo",
    provedorDeReserva: fallback.provider,
    modeloDeReserva: fallback.model,
    motivo: reason,
  };
}
