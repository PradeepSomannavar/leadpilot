import type { CalendarProtection } from "./protection-followup";

export const SEND_CHOICES = ["adiar", "enviar", "nao_enviar"] as const;
export type SendChoice = (typeof SEND_CHOICES)[number];

export const DEFAULT_CHOICE: SendChoice = "adiar";

export const CHAVE_DA_ESCOLHA = "quando_ha_compromisso";

export const MOTIVO_DO_PULO = "compromisso_na_agenda";

function isChoice(value: unknown): value is SendChoice {
  return typeof value === "string" && (SEND_CHOICES as readonly string[]).includes(value);
}

export function readSendChoice(raw: unknown): SendChoice {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return DEFAULT_CHOICE;
  const value = (raw as Record<string, unknown>)[CHAVE_DA_ESCOLHA];
  return isChoice(value) ? value : DEFAULT_CHOICE;
}

export type SendDecision =
  | { acao: "enviar"; motivo: CalendarProtection["motivo"]; appointment_id: string | null }
  | {
      acao: "adiar";
      motivo: CalendarProtection["motivo"];
      appointment_id: string | null;
      reavaliar_em: string | null;
    }
  | { acao: "pular"; motivo: typeof MOTIVO_DO_PULO; appointment_id: string | null };

export function decideAtSend(protectionLocal: CalendarProtection, choice: SendChoice): SendDecision {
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

export class CalendarSkipError extends Error {
  constructor(public readonly protection: CalendarProtection) {
    super(`agenda_pulo:${MOTIVO_DO_PULO}`);
    this.name = "AgendaPuladoError";
  }
}
