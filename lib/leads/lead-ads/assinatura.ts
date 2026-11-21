/** A PORTA DO LEAD ADS: assinatura do provedor e janela de entrega — FALHA FECHADA. */
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * O cabeçalho da Meta. Mora aqui (e não solto na rota) porque tem dois leitores
 * que precisam concordar byte a byte:
 */
export const CABECALHO_DA_ASSINATURA_DA_META = "x-hub-signature-256";

/**
 * Cinco minutos é o limiar do CARIMBO, não da recusa: até aqui a entrega é
 * "normal" (o retry imediato da plataforma, o atraso de fila);
 */
export const ATRASO_QUE_CONTA_SEGUNDOS = 300;

export type RecusaDaAssinatura = "segredo_ausente" | "assinatura_ausente" | "assinatura_invalida";

/** A assinatura confere? `null` = sim; qualquer outra coisa é o MOTIVO da recusa. */
export function assinaturaDaMetaConfere(
  corpo: string,
  cabecalho: string | null,
  segredo: string | null,
): RecusaDaAssinatura | null {
  if (segredo === null || segredo.trim() === "") return "segredo_ausente";
  if (cabecalho === null || cabecalho.trim() === "") return "assinatura_ausente";

  const bruto = cabecalho.trim();
  // A Meta manda `sha256=<hex>`. Sem o prefixo não é a assinatura dela — e
  // aceitar hex solto abriria a porta para um formato que nenhum provedor usa.
  const prefixo = "sha256=";
  if (!bruto.toLowerCase().startsWith(prefixo)) return "assinatura_invalida";
  const recebida = bruto.slice(prefixo.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(recebida)) return "assinatura_invalida";

  const esperada = createHmac("sha256", segredo).update(corpo, "utf8").digest("hex");
  const a = Buffer.from(esperada, "utf8");
  const b = Buffer.from(recebida, "utf8");
  // `timingSafeEqual` lança em tamanhos diferentes; o regex acima já garante 64
  // caracteres dos dois lados, mas a guarda fica escrita porque um dia o formato …
  if (a.length !== b.length) return "assinatura_invalida";
  return timingSafeEqual(a, b) ? null : "assinatura_invalida";
}

export interface IdadeDoSinal {
  /**
   * Quantos segundos o sinal tem, CONTRA o relógio desta instalação — positivo =
   * chegou atrasado, negativo = datado no futuro.
   */
  segundos: number | null;
  /** Passou do limiar (nos dois sentidos). Marca o rastro, não o desfecho. */
  atrasada: boolean;
}

/** A idade da entrega — carimbo, não porteiro. */
export function idadeDoSinal(
  instanteDoSinal: number | null,
  agora: Date,
  limiarSegundos: number = ATRASO_QUE_CONTA_SEGUNDOS,
): IdadeDoSinal {
  if (instanteDoSinal === null || !Number.isFinite(instanteDoSinal) || instanteDoSinal <= 0) {
    return { segundos: null, atrasada: false };
  }
  const segundos =
    Math.trunc(agora.getTime() / 1000) - Math.trunc(instanteDoSinal);
  return { segundos, atrasada: Math.abs(segundos) > limiarSegundos };
}
