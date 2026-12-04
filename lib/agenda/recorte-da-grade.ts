import { addDays, format, startOfDay, startOfMonth, startOfWeek, subDays } from "date-fns";

import type { VisaoDaAgenda } from "@/components/agenda/tipos";


export const WEEKS_IN_MONTH_VIEW = 6;

export function firstDayOfMonthView(anchor: Date): Date {
  return startOfWeek(startOfMonth(anchor), { weekStartsOn: 0 });
}

export function gridSlice(view: VisaoDaAgenda, anchor: Date): { de: Date; ate: Date } {
  if (view === "mes") {
    const from = firstDayOfMonthView(anchor);
    return { de: from, ate: addDays(from, WEEKS_IN_MONTH_VIEW * 7) };
  }
  const from = view === "semana" ? startOfWeek(anchor, { weekStartsOn: 0 }) : startOfDay(anchor);
  return { de: from, ate: addDays(from, view === "semana" ? 7 : 1) };
}

export function daysInSlice(view: VisaoDaAgenda, anchor: Date): { de: string; ate: string } {
  const { de: from, ate: until } = gridSlice(view, anchor);
  return { de: format(from, "yyyy-MM-dd"), ate: format(subDays(until, 1), "yyyy-MM-dd") };
}
