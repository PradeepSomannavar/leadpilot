import type { ProtecaoAgenda } from "./protecao-followup";

/** A ESCOLHA DE ENVIO QUANDO O CONTATO TEM HORÁRIO MARCADO (#3813). */
export const ESCOLHAS_NO_ENVIO = ["adiar", "enviar", "nao_enviar"] as const;
export type EscolhaNoEnvio = (typeof ESCOLHAS_NO_ENVIO)[number];

/** Sem escolha configurada o comportamento é o de HOJE: adiar. */
export const ESCOLHA_PADRAO: EscolhaNoEnvio = "adiar";

/** A chave, uma só, nas três superfícies (regra, follow-up, tela). */
export const CHAVE_DA_ESCOLHA = "quando_ha_compromisso";

/**
 * O motivo do pulo, no vocabulário que a aba Atividade/fila já usa (snake_case,
 * curto, estável). É ele que aparece no registro do pulo — não uma frase.
 */
export const MOTIVO_DO_PULO = "compromisso_na_agenda";

function ehEscolha(valor: unknown): valor is EscolhaNoEnvio {
  return typeof valor === "string" && (ESCOLHAS_NO_ENVIO as readonly string[]).includes(valor);
}

/**
 * Lê a escolha de um config qualquer (config de ação da regra, config
 * publicada do follow-up). NUNCA lança:
 */
export function lerEscolhaNoEnvio(bruto: unknown): EscolhaNoEnvio {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return ESCOLHA_PADRAO;
  const valor = (bruto as Record<string, unknown>)[CHAVE_DA_ESCOLHA];
  return ehEscolha(valor) ? valor : ESCOLHA_PADRAO;
}

/** O que o envio faz, dado o que a agenda respondeu e a escolha da regra/fluxo. */
export type DecisaoNoEnvio =
  | { acao: "enviar"; motivo: ProtecaoAgenda["motivo"]; appointment_id: string | null }
  | {
      acao: "adiar";
      motivo: ProtecaoAgenda["motivo"];
      appointment_id: string | null;
      reavaliar_em: string | null;
    }
  | { acao: "pular"; motivo: typeof MOTIVO_DO_PULO; appointment_id: string | null };

/** A decisão do envio, pura. */
export function decidirNoEnvio(protecao: ProtecaoAgenda, escolha: EscolhaNoEnvio): DecisaoNoEnvio {
  if (!protecao.adiar) {
    return { acao: "enviar", motivo: protecao.motivo, appointment_id: protecao.appointment_id };
  }
  if (protecao.motivo === "leitura_indisponivel" || escolha === "adiar") {
    return {
      acao: "adiar",
      motivo: protecao.motivo,
      appointment_id: protecao.appointment_id,
      reavaliar_em: protecao.reavaliar_em,
    };
  }
  if (escolha === "enviar") {
    return { acao: "enviar", motivo: protecao.motivo, appointment_id: protecao.appointment_id };
  }
  // literal, e não a constante: a cerca motivo-de-parada-tem-frase só lê literais no produtor. O tipo typeof MOTIVO_DO_PULO obriga os dois a baterem.
  return { acao: "pular", motivo: "compromisso_na_agenda", appointment_id: protecao.appointment_id };
}

/**
 * A escolha `nao_enviar` é um PULO, não um adiamento — e um pulo precisa de um
 * tipo próprio para quem chama saber registrar o motivo em vez de tratar o …
 */
export class AgendaPuladoError extends Error {
  constructor(public readonly protection: ProtecaoAgenda) {
    super(`agenda_pulo:${MOTIVO_DO_PULO}`);
    this.name = "AgendaPuladoError";
  }
}
