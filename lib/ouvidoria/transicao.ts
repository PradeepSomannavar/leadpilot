
import { OMBUDSMAN_STATUSES, type OmbudsmanStatus } from "./registro";


export const STATUS_ORDER: Record<OmbudsmanStatus, number> = {
  recebida: 0,
  em_analise: 1,
  concluida: 2,
};


export const MIN_REASON_LENGTH = 10;


export const MAX_REASON_LENGTH = 500;

export type TransitionRejection =
  | "status_invalido"
  | "mesmo_status"
  | "salto_de_etapa"
  | "motivo_obrigatorio"
  | "motivo_longo_demais";

export type TransitionCheck =
  | {
      ok: true;
      de: OmbudsmanStatus;
      para: OmbudsmanStatus;

      motivo: string | null;

      reabertura: boolean;
    }
  | { ok: false; erro: TransitionRejection };


export function isOmbudsmanStatus(v: unknown): v is OmbudsmanStatus {
  return OMBUDSMAN_STATUSES.some((s) => s === v);
}


export function nextStatuses(
  from: OmbudsmanStatus,
): Array<{ para: OmbudsmanStatus; reabertura: boolean }> {
  const step = STATUS_ORDER[from];
  const ahead = OMBUDSMAN_STATUSES
    .filter((s) => STATUS_ORDER[s] === step + 1)
    .map((to) => ({ para: to, reabertura: false }));
  const ago = OMBUDSMAN_STATUSES
    .filter((s) => STATUS_ORDER[s] < step)
    .sort((a, b) => STATUS_ORDER[b] - STATUS_ORDER[a])
    .map((to) => ({ para: to, reabertura: true }));
  return [...ahead, ...ago];
}


export function checkTransition(
  from: OmbudsmanStatus,
  request: unknown,
  reasonRaw: unknown,
): TransitionCheck {
  if (!isOmbudsmanStatus(request)) return { ok: false, erro: "status_invalido" };
  if (request === from) return { ok: false, erro: "mesmo_status" };

  const reason = typeof reasonRaw === "string" ? reasonRaw.trim() : "";


  if (STATUS_ORDER[request] < STATUS_ORDER[from]) {
    if (reason.length < MIN_REASON_LENGTH) return { ok: false, erro: "motivo_obrigatorio" };
    if (reason.length > MAX_REASON_LENGTH) return { ok: false, erro: "motivo_longo_demais" };
    return { ok: true, de: from, para: request, motivo: reason, reabertura: true };
  }


  if (STATUS_ORDER[request] > STATUS_ORDER[from] + 1) {
    return { ok: false, erro: "salto_de_etapa" };
  }



  return { ok: true, de: from, para: request, motivo: null, reabertura: false };
}
