import type { Page } from "@playwright/test";
import { waitForLoad } from "./capturar";

export function dayInTimeZone(instant: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(instant));
  const field = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${field("year")}-${field("month")}-${field("day")}`;
}

export function calendarDirectionForDay(days: string[], target: string): "anterior" | "seguinte" | null {
  if (!days.length || [...days, target].some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) throw new Error("grade sem datas válidas");
  if (days.includes(target)) return null;
  const sorted = [...days].sort();
  if (target < sorted[0]!) return "anterior";
  if (target > sorted.at(-1)!) return "seguinte";
  throw new Error("o dia esperado não aparece no período desenhado");
}

export function appointmentTab(start: string, status: string, now: number) {
  return status === "cancelled" ? "cancelados" : status === "pending" ? "aguardando" : Date.parse(start) < now ? "passados" : "proximos";
}

export async function navigateCalendarTo(page: Page, start: string, timezone: string, status: string) {
  const target = dayInTimeZone(start, timezone);
  await page.getByTestId("visao-semana").click();
  await waitForLoad(page);
  for (let attempt = 0; attempt < 1040; attempt++) {
    const days = await page.locator("[data-corpo-do-dia]").evaluateAll((els) => els.map((e) => e.getAttribute("data-corpo-do-dia")!).sort());
    const direction = calendarDirectionForDay(days, target);
    if (!direction) {
      const now = await page.evaluate(() => Date.now());
      const tab = appointmentTab(start, status, now);
      await page.getByTestId(`aba-${tab}`).click();
      await waitForLoad(page);
      return;
    }
    await page.getByTestId(`periodo-${direction}`).click();
    await page.waitForFunction((before) => JSON.stringify([...document.querySelectorAll("[data-corpo-do-dia]")].map((e) => e.getAttribute("data-corpo-do-dia")).sort()) !== before,
      JSON.stringify(days), { timeout: 8_000 });
    await waitForLoad(page);
  }
  throw new Error("agenda não alcançou a data do compromisso após navegar pela interface");
}
