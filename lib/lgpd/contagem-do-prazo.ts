

/** Calendar-day counting for the stored due_at deadline. */
import type { AdminLgpdStatus } from "@/hooks/useAdminLGPDRequests";

import { diasDeAtraso, horasAteOFimDoPrazo } from "./sla";


const TERMINAL: ReadonlySet<AdminLgpdStatus> = new Set<AdminLgpdStatus>(["completed", "failed"]);


const withoutTranslate = (text: string) => text;


export function contagemDoPrazo(
  dueAt: string | null,
  status: AdminLgpdStatus,
  t: (text: string) => string = withoutTranslate,
  now: Date = new Date(),
): string {
  if (TERMINAL.has(status)) return "—";
  const hours = horasAteOFimDoPrazo(dueAt, now);
  if (hours === null) return "—";










  if (diasDeAtraso(dueAt, now) > 0) {



    const hoursOfDelay = Math.max(1, Math.floor(-hours));
    return `${hoursOfDelay}h ${t("overdue")}`;
  }

  const whole = Math.trunc(hours);
  if (whole < 24) return `${whole}h ${t("remaining")}`;
  return `${Math.floor(whole / 24)}d ${t("remaining")}`;
}


export function distanciaDoPrazo(
  dueAt: string | null,
  t: (text: string) => string = withoutTranslate,
  now: Date = new Date(),
): { label: string; urgent: boolean } {
  if (!dueAt) return { label: "—", urgent: false };
  const hours = horasAteOFimDoPrazo(dueAt, now);
  if (hours === null) return { label: dueAt, urgent: false };

  if (diasDeAtraso(dueAt, now) > 0) {
    const hoursOfDelay = -hours;
    return {
      label:
        hoursOfDelay < 24
          ? t("overdue today")
          : `${Math.floor(hoursOfDelay / 24)}${t("d overdue")}`,
      urgent: true,
    };
  }

  const urgent = hours < 48;
  if (hours < 24) return { label: `${t("in")} ${Math.floor(hours)}h`, urgent };
  return { label: `${t("in")} ${Math.floor(hours / 24)}d`, urgent };
}
