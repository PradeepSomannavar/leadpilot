




import { PROVEDOR_POR_ASSINATURA } from "./provedores";

export { PROVEDOR_POR_ASSINATURA };


export const PROVEDOR_DE_RESERVA_DA_ASSINATURA = "openai";

const SUBSCRIPTION_FALLBACK: Readonly<Record<string, string>> = {
  [PROVEDOR_POR_ASSINATURA]: PROVEDOR_DE_RESERVA_DA_ASSINATURA,
};


export function provedorDeReserva(provider: string): string | null {
  return SUBSCRIPTION_FALLBACK[provider] ?? null;
}


export type MotivoDaQueda =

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


export function classificarFalhaDaAssinatura(
  status: number | null,
  detail?: string | null,
): MotivoDaQueda | null {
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


export interface QuedaParaAReserva {
  acao: "tentar_reserva";

  provedorDeReserva: string;
  motivo: MotivoDaQueda;
}


export interface PassarParaHumano {
  acao: "passar_para_humano";
  motivo: MotivoDaQueda;
}

export type DecisaoDaQueda = QuedaParaAReserva | PassarParaHumano;


export function decidirQuedaDaAssinatura(input: {
  motivo: MotivoDaQueda | null;
  temChaveDeReserva: boolean;
}): DecisaoDaQueda | null {
  const { motivo: reason } = input;
  if (reason === null) return null;
  if (input.temChaveDeReserva) {
    if (reason === "erro_de_pedido") return null;
    return {
      acao: "tentar_reserva",
      provedorDeReserva: PROVEDOR_DE_RESERVA_DA_ASSINATURA,
      motivo: reason,
    };
  }
  return { acao: "passar_para_humano", motivo: reason };
}


export function decidirQuedaDoProvedor(input: {
  provider: string;
  status: number | null;
  detalhe?: string | null;
  temChaveDeReserva: boolean;
}): DecisaoDaQueda | null {
  if (provedorDeReserva(input.provider) === null) return null;
  return decidirQuedaDaAssinatura({
    motivo: classificarFalhaDaAssinatura(input.status, input.detalhe),
    temChaveDeReserva: input.temChaveDeReserva,
  });
}




export interface ReservaDeModeloConfigurada {
  provider: string;
  model: string;
}


export type MotivoDaQuedaDoModelo = "cota" | "falha_do_provedor" | "tempo_esgotado";


export interface QuedaParaAReservaDoModelo {
  acao: "tentar_reserva_do_modelo";
  provedorDeReserva: string;
  modeloDeReserva: string;
  motivo: MotivoDaQuedaDoModelo;
}


const TIMEOUT_SIGNALS: readonly RegExp[] = [
  /timed? ?out/, // timeout / timed out / time out
  /etimedout/,
  /deadline exceeded/,
  /aborted due to timeout/,
];


export function estourouOTempo(detail?: string | null): boolean {
  const text = (detail ?? "").toLowerCase();
  return TIMEOUT_SIGNALS.some((signal) => signal.test(text));
}


export function classificarFalhaDaReservaDoModelo(input: {
  status: number | null;
  detalhe?: string | null;
}): MotivoDaQuedaDoModelo | null {
  const { status } = input;


  if (status === null) return estourouOTempo(input.detalhe) ? "tempo_esgotado" : null;
  if (status === 429) return "cota";
  if (status >= 500) return "falha_do_provedor";

  return null;
}


export function decidirQuedaDoModeloDeReserva(input: {
  reserva: ReservaDeModeloConfigurada | null | undefined;
  status: number | null;
  detalhe?: string | null;
  jaCaiuParaAReserva: boolean;
}): QuedaParaAReservaDoModelo | null {
  const fallback = input.reserva;

  if (fallback === null || fallback === undefined) return null;
  if (fallback.provider.trim() === "" || fallback.model.trim() === "") return null;

  if (input.jaCaiuParaAReserva) return null;
  const reason = classificarFalhaDaReservaDoModelo({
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
