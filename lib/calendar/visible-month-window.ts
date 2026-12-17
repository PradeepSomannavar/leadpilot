import { addDays, endOfMonth, startOfMonth } from "date-fns";

export function visibleMonthWindow(month: Date, now: Date): { de: Date; ate: Date } {
  const start = startOfMonth(month);
  const until = addDays(endOfMonth(month), 1);
  if (start.getTime() >= now.getTime()) return { de: start, ate: until };
  if (until.getTime() <= now.getTime()) return { de: start, ate: until };
  return { de: now, ate: until };
}
