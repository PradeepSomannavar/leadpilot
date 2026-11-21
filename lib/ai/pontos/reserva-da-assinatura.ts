/** A RESERVA DO PROVEDOR POR ASSINATURA — a política da queda, antes do fluxo. */

/**
 * O id proposto no corpo da issue ("um provedor novo, `openai-assinatura`, ao
 * lado dos que já existem").
 */
// O vocabulário mora em `./provedores.ts` (é dele que a união de provedores
// com chave deriva); reexportado aqui para quem já importava de onde a política nasceu.
import { PROVEDOR_POR_ASSINATURA } from "./provedores";

export { PROVEDOR_POR_ASSINATURA };

/**
 * A chave de API da MESMA OpenAI é a reserva (item 3). Poderia ser outro
 * provedor; a issue escolheu este, e a escolha tem consequência prática:
 */
export const PROVEDOR_DE_RESERVA_DA_ASSINATURA = "openai";

const RESERVA_POR_ASSINATURA: Readonly<Record<string, string>> = {
  [PROVEDOR_POR_ASSINATURA]: PROVEDOR_DE_RESERVA_DA_ASSINATURA,
};

/**
 * Para onde este provedor cai — `null` quando ele não é o provedor por
 * assinatura. Só o id da assinatura tem reserva:
 */
export function provedorDeReserva(provider: string): string | null {
  return RESERVA_POR_ASSINATURA[provider] ?? null;
}

/** O que aconteceu, na linguagem do produto — não o status cru. */
export type MotivoDaQueda =
  /**
   * Janela de uso da assinatura estourada (429, ou 402 de crédito esgotado — e
   * o 400 do ChatGPT que diz "Subscription Sharing usage limit", #3371).
   */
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

/** Sinais de expiração no que o provedor devolveu. Comparados em caixa baixa. */
const SINAIS_DE_EXPIRACAO: readonly RegExp[] = [
  /expir/, // expired / expiration / expirado / expirou
  /invalid_grant/,
  /vencid/,
];

/**
 * Sinais de janela de uso estourada NO CORPO da recusa. Existe porque o ChatGPT
 * por assinatura devolve a cota esgotada como HTTP 400 (#3371:
 */
const SINAIS_DE_LIMITE_DE_USO: readonly RegExp[] = [
  /usage[\s_-]*limits?/, // usage limit / usage_limit / Usage Limits
  /limite[s]? de uso/,
];

/** Traduz o desfecho de uma chamada da assinatura em motivo de queda. */
export function classificarFalhaDaAssinatura(
  status: number | null,
  detalhe?: string | null,
): MotivoDaQueda | null {
  if (status === null) return "rede";
  if (status === 429 || status === 402) return "limite_de_uso";
  if (status === 401 || status === 403) {
    const texto = (detalhe ?? "").toLowerCase();
    return SINAIS_DE_EXPIRACAO.some((sinal) => sinal.test(texto))
      ? "token_expirado"
      : "sem_autorizacao";
  }
  if (status >= 500) return "falha_do_provedor";
  if (status >= 400) {
    // O 4xx que não é de credencial: o corpo decide entre "cota estourada"
    // (#3371) e "o pedido está errado". Sem o corpo, vale o defeito nosso.
    const texto = (detalhe ?? "").toLowerCase();
    return SINAIS_DE_LIMITE_DE_USO.some((sinal) => sinal.test(texto))
      ? "limite_de_uso"
      : "erro_de_pedido";
  }
  return null;
}

/** A chamada cai para a chave de API da organização — a reserva existe. */
export interface QuedaParaAReserva {
  acao: "tentar_reserva";
  /** Quem atende a chamada agora: o provedor cuja chave já está cadastrada. */
  provedorDeReserva: string;
  motivo: MotivoDaQueda;
}

/** Não há para onde cair: a conversa vai para um humano, com o motivo. */
export interface PassarParaHumano {
  acao: "passar_para_humano";
  motivo: MotivoDaQueda;
}

export type DecisaoDaQueda = QuedaParaAReserva | PassarParaHumano;

/**
 * A decisão do item 3, em uma função pura: aconteceu (`motivo`) e existe reserva
 * (`temChaveDeReserva`) → cai; aconteceu e não existe → humano;
 */
export function decidirQuedaDaAssinatura(entrada: {
  motivo: MotivoDaQueda | null;
  temChaveDeReserva: boolean;
}): DecisaoDaQueda | null {
  const { motivo } = entrada;
  if (motivo === null) return null;
  if (entrada.temChaveDeReserva) {
    if (motivo === "erro_de_pedido") return null;
    return {
      acao: "tentar_reserva",
      provedorDeReserva: PROVEDOR_DE_RESERVA_DA_ASSINATURA,
      motivo,
    };
  }
  return { acao: "passar_para_humano", motivo };
}

/**
 * O atalho que o caminho da chamada usa: junta "de quem era a chamada" com o
 * desfecho e devolve a decisão — ou `null` quando não é assunto deste provedor.
 */
export function decidirQuedaDoProvedor(entrada: {
  provider: string;
  status: number | null;
  detalhe?: string | null;
  temChaveDeReserva: boolean;
}): DecisaoDaQueda | null {
  if (provedorDeReserva(entrada.provider) === null) return null;
  return decidirQuedaDaAssinatura({
    motivo: classificarFalhaDaAssinatura(entrada.status, entrada.detalhe),
    temChaveDeReserva: entrada.temChaveDeReserva,
  });
}

/** A política acima só sabe cair de UM provedor para outro FIXO: o da assinatura. */

/** O degrau configurado: qualquer provedor cadastrado, com o modelo dele. */
export interface ReservaDeModeloConfigurada {
  provider: string;
  model: string;
}

/** Por que a chamada principal caiu — só os três que não são culpa do pedido. */
export type MotivoDaQuedaDoModelo = "cota" | "falha_do_provedor" | "tempo_esgotado";

/** A reserva configurada existe e vai atender a chamada — uma vez. */
export interface QuedaParaAReservaDoModelo {
  acao: "tentar_reserva_do_modelo";
  provedorDeReserva: string;
  modeloDeReserva: string;
  motivo: MotivoDaQuedaDoModelo;
}

/**
 * Sinais de TEMPO ESGOTADO na mensagem do erro. Só valem quando não houve
 * resposta (status nulo): com status, o número já decide.
 */
const SINAIS_DE_TEMPO_ESGOTADO: readonly RegExp[] = [
  /timed? ?out/, // timeout / timed out / time out
  /etimedout/,
  /deadline exceeded/,
  /aborted due to timeout/,
];

/** A mensagem do erro diz que o tempo esgotou? (status nulo, sem resposta.) */
export function estourouOTempo(detalhe?: string | null): boolean {
  const texto = (detalhe ?? "").toLowerCase();
  return SINAIS_DE_TEMPO_ESGOTADO.some((sinal) => sinal.test(texto));
}

/**
 * Traduz o desfecho da chamada principal em motivo de queda para a reserva
 * CONFIGURADA.
 */
export function classificarFalhaDaReservaDoModelo(entrada: {
  status: number | null;
  detalhe?: string | null;
}): MotivoDaQuedaDoModelo | null {
  const { status } = entrada;
  // Sem resposta: só o TEMPO ESGOTADO justifica a reserva. Conexão recusada ou
  // DNS não dizem nada sobre o outro provedor — cair por qualquer coisa fora da …
  if (status === null) return estourouOTempo(entrada.detalhe) ? "tempo_esgotado" : null;
  if (status === 429) return "cota";
  if (status >= 500) return "falha_do_provedor";
  // 400/401/402/403/404/422: o pedido ou a credencial. Não cai.
  return null;
}

/**
 * A decisão da reserva configurada, em uma função pura: existe reserva, o
 * motivo está na régua e ainda não se caiu → devolve a tentativa;
 */
export function decidirQuedaDoModeloDeReserva(entrada: {
  reserva: ReservaDeModeloConfigurada | null | undefined;
  status: number | null;
  detalhe?: string | null;
  jaCaiuParaAReserva: boolean;
}): QuedaParaAReservaDoModelo | null {
  const reserva = entrada.reserva;
  // Desligado por padrão: sem configuração, o comportamento é o de hoje.
  if (reserva === null || reserva === undefined) return null;
  if (reserva.provider.trim() === "" || reserva.model.trim() === "") return null;
  // UMA tentativa, sem laço.
  if (entrada.jaCaiuParaAReserva) return null;
  const motivo = classificarFalhaDaReservaDoModelo({
    status: entrada.status,
    detalhe: entrada.detalhe,
  });
  if (motivo === null) return null;
  return {
    acao: "tentar_reserva_do_modelo",
    provedorDeReserva: reserva.provider,
    modeloDeReserva: reserva.model,
    motivo,
  };
}
