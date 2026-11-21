import { addDays, format, startOfDay, startOfMonth, startOfWeek, subDays } from "date-fns";

import type { VisaoDaAgenda } from "@/components/agenda/tipos";

/** O PERÍODO QUE A GRADE DESENHA — e, por ser a mesma função, o que ela BUSCA. */

/** Seis linhas sempre, mesmo quando o mês cabe em cinco — ver `VisaoDeMes`. */
export const SEMANAS_NA_VISAO_DE_MES = 6;

/** O domingo da primeira linha da visão Mês. */
export function primeiroDiaDaVisaoDeMes(ancora: Date): Date {
  return startOfWeek(startOfMonth(ancora), { weekStartsOn: 0 });
}

/** `[de, ate)` em hora local do navegador — o fim é exclusivo. */
export function recorteDaGrade(visao: VisaoDaAgenda, ancora: Date): { de: Date; ate: Date } {
  if (visao === "mes") {
    const de = primeiroDiaDaVisaoDeMes(ancora);
    return { de, ate: addDays(de, SEMANAS_NA_VISAO_DE_MES * 7) };
  }
  const de = visao === "semana" ? startOfWeek(ancora, { weekStartsOn: 0 }) : startOfDay(ancora);
  return { de, ate: addDays(de, visao === "semana" ? 7 : 1) };
}

/** O primeiro e o último dia que a grade desenha, em `YYYY-MM-DD`. */
export function diasDoRecorte(visao: VisaoDaAgenda, ancora: Date): { de: string; ate: string } {
  const { de, ate } = recorteDaGrade(visao, ancora);
  return { de: format(de, "yyyy-MM-dd"), ate: format(subDays(ate, 1), "yyyy-MM-dd") };
}
