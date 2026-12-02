
import { STATUS_DA_OUVIDORIA, type StatusDaOuvidoria } from "./registro";


export const ORDEM_DO_STATUS: Record<StatusDaOuvidoria, number> = {
  recebida: 0,
  em_analise: 1,
  concluida: 2,
};


export const MOTIVO_MINIMO = 10;


export const MOTIVO_MAXIMO = 500;

export type RecusaDaTransicao =
  | "status_invalido"
  | "mesmo_status"
  | "salto_de_etapa"
  | "motivo_obrigatorio"
  | "motivo_longo_demais";

export type ConferenciaDaTransicao =
  | {
      ok: true;
      de: StatusDaOuvidoria;
      para: StatusDaOuvidoria;

      motivo: string | null;

      reabertura: boolean;
    }
  | { ok: false; erro: RecusaDaTransicao };


export function ehStatusDaOuvidoria(v: unknown): v is StatusDaOuvidoria {
  return STATUS_DA_OUVIDORIA.some((s) => s === v);
}


export function proximosStatus(
  from: StatusDaOuvidoria,
): Array<{ para: StatusDaOuvidoria; reabertura: boolean }> {
  const step = ORDEM_DO_STATUS[from];
  const ahead = STATUS_DA_OUVIDORIA
    .filter((s) => ORDEM_DO_STATUS[s] === step + 1)
    .map((to) => ({ para: to, reabertura: false }));
  const ago = STATUS_DA_OUVIDORIA
    .filter((s) => ORDEM_DO_STATUS[s] < step)
    .sort((a, b) => ORDEM_DO_STATUS[b] - ORDEM_DO_STATUS[a])
    .map((to) => ({ para: to, reabertura: true }));
  return [...ahead, ...ago];
}


export function conferirTransicao(
  from: StatusDaOuvidoria,
  request: unknown,
  reasonRaw: unknown,
): ConferenciaDaTransicao {
  if (!ehStatusDaOuvidoria(request)) return { ok: false, erro: "status_invalido" };
  if (request === from) return { ok: false, erro: "mesmo_status" };

  const reason = typeof reasonRaw === "string" ? reasonRaw.trim() : "";


  if (ORDEM_DO_STATUS[request] < ORDEM_DO_STATUS[from]) {
    if (reason.length < MOTIVO_MINIMO) return { ok: false, erro: "motivo_obrigatorio" };
    if (reason.length > MOTIVO_MAXIMO) return { ok: false, erro: "motivo_longo_demais" };
    return { ok: true, de: from, para: request, motivo: reason, reabertura: true };
  }


  if (ORDEM_DO_STATUS[request] > ORDEM_DO_STATUS[from] + 1) {
    return { ok: false, erro: "salto_de_etapa" };
  }



  return { ok: true, de: from, para: request, motivo: null, reabertura: false };
}
