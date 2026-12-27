
import type { CadenceConfig, DayOfWeek } from "./types";
const DAY: Record<string, DayOfWeek> = { Mon: "seg", Tue: "ter", Wed: "qua", Thu: "qui", Fri: "sex", Sat: "sab", Sun: "dom" };
export function withinWindow(config: CadenceConfig, now: Date): boolean {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: config.fuso, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
    const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
    const day = DAY[read("weekday")];
    const time = `${read("hour")}:${read("minute")}`;
    return !!day && config.janela.dias.includes(day) && time >= config.janela.inicio && time < config.janela.fim;
  } catch { return false; }
}
