import type { ProtecaoAgenda } from "./protecao-followup";

export const ESCOLHAS_NO_ENVIO = ["adiar", "enviar", "nao_enviar"] as const;
export type EscolhaNoEnvio = (typeof ESCOLHAS_NO_ENVIO)[number];

export const ESCOLHA_PADRAO: EscolhaNoEnvio = "adiar";

export const CHAVE_DA_ESCOLHA = "quando_ha_compromisso";

export const MOTIVO_DO_PULO = "compromisso_na_agenda";

function isChoice(value: unknown): value is EscolhaNoEnvio {
  return typeof value === "string" && (ESCOLHAS_NO_ENVIO as readonly string[]).includes(value);
}

export function lerEscolhaNoEnvio(raw: unknown): EscolhaNoEnvio {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ESCOLHA_PADRAO;
  const value = (raw as Record<string, unknown>)[CHAVE_DA_ESCOLHA];
  return isChoice(value) ? value : ESCOLHA_PADRAO;
}

export type DecisaoNoEnvio =
  | { acao: "enviar"; motivo: ProtecaoAgenda["motivo"]; appointment_id: string | null }
  | {
      acao: "adiar";
      motivo: ProtecaoAgenda["motivo"];
      appointment_id: string | null;
      reavaliar_em: string | null;
    }
  | { acao: "pular"; motivo: typeof MOTIVO_DO_PULO; appointment_id: string | null };

export function decidirNoEnvio(protectionLocal: ProtecaoAgenda, choice: EscolhaNoEnvio): DecisaoNoEnvio {
  if (!protectionLocal.adiar) {
    return { acao: "enviar", motivo: protectionLocal.motivo, appointment_id: protectionLocal.appointment_id };
  }
  if (protectionLocal.motivo === "leitura_indisponivel" || choice === "adiar") {
    return {
      acao: "adiar",
      motivo: protectionLocal.motivo,
      appointment_id: protectionLocal.appointment_id,
      reavaliar_em: protectionLocal.reavaliar_em,
    };
  }
  if (choice === "enviar") {
    return { acao: "enviar", motivo: protectionLocal.motivo, appointment_id: protectionLocal.appointment_id };
  }
  return { acao: "pular", motivo: "compromisso_na_agenda", appointment_id: protectionLocal.appointment_id };
}

export class AgendaPuladoError extends Error {
  constructor(public readonly protection: ProtecaoAgenda) {
    super(`agenda_pulo:${MOTIVO_DO_PULO}`);
    this.name = "AgendaPuladoError";
  }
}
