
import { partesNoFuso } from "@/lib/agenda/fuso";


export const FUSO_PADRAO = "America/Sao_Paulo";


export const HORA_DA_VARREDURA = 9;


export const TETO_POR_ORGANIZACAO = 200;


export const TAMANHO_DO_LOTE = 100;


export function relogioDaOrganizacao(now: Date, timezoneLocal: string): ReturnType<typeof partesNoFuso> {
  return partesNoFuso(now, timezoneLocal);
}


export function fusoDaOrganizacao(timezone: string | null | undefined): string {
  return timezone?.trim() || FUSO_PADRAO;
}


export function eHoraDaVarredura(now: Date, timezoneLocal: string, time = HORA_DA_VARREDURA): boolean {
  return partesNoFuso(now, timezoneLocal).hora === time;
}


export function diaLocal(now: Date, timezoneLocal: string): string {
  const { ano: year, mes: month, dia: day } = partesNoFuso(now, timezoneLocal);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${year}-${two(month)}-${two(day)}`;
}
