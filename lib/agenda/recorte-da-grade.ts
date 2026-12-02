import { addDays, format, startOfDay, startOfMonth, startOfWeek, subDays } from "date-fns";

import type { VisaoDaAgenda } from "@/components/agenda/tipos";


export const SEMANAS_NA_VISAO_DE_MES = 6;

export function primeiroDiaDaVisaoDeMes(anchor: Date): Date {
  return startOfWeek(startOfMonth(anchor), { weekStartsOn: 0 });
}

export function recorteDaGrade(view: VisaoDaAgenda, anchor: Date): { de: Date; ate: Date } {
  if (view === "mes") {
    const from = primeiroDiaDaVisaoDeMes(anchor);
    return { de: from, ate: addDays(from, SEMANAS_NA_VISAO_DE_MES * 7) };
  }
  const from = view === "semana" ? startOfWeek(anchor, { weekStartsOn: 0 }) : startOfDay(anchor);
  return { de: from, ate: addDays(from, view === "semana" ? 7 : 1) };
}

export function diasDoRecorte(view: VisaoDaAgenda, anchor: Date): { de: string; ate: string } {
  const { de: from, ate: until } = recorteDaGrade(view, anchor);
  return { de: format(from, "yyyy-MM-dd"), ate: format(subDays(until, 1), "yyyy-MM-dd") };
}
