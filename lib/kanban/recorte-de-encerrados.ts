import type { Lead } from "@/lib/types/leads";




export const DIAS_MINIMO_DO_RECORTE = 1;


export const DIAS_MAXIMO_DO_RECORTE = 3650;


export const DIAS_PADRAO_DO_RECORTE = 30;

const MILLISECONDS_BY_DAY = 24 * 60 * 60 * 1000;


export function diasDeRecorte(
  settings: Record<string, unknown> | null | undefined,
): number | null {
  const raw = settings?.ocultar_encerrados_dias;
  if (typeof raw !== "number" || !Number.isInteger(raw)) return null;
  if (raw < DIAS_MINIMO_DO_RECORTE || raw > DIAS_MAXIMO_DO_RECORTE) return null;
  return raw;
}


export function recortaEncerradosAntigos<
  T extends Pick<Lead, "id" | "status" | "closed_at">,
>(
  leads: readonly T[],
  days: number | null | undefined,
  now: Date = new Date(),
  keep: string | null = null,
): T[] {
  if (!isDaysValidItems(days)) return [...leads];
  const cutoff = now.getTime() - days * MILLISECONDS_BY_DAY;

  return leads.filter((lead) => {
    if (lead.status === "open") return true;
    if (keep !== null && lead.id === keep) return true;
    if (!lead.closed_at) return true;
    const closedIn = Date.parse(lead.closed_at);

    if (Number.isNaN(closedIn)) return true;
    return closedIn >= cutoff;
  });
}

function isDaysValidItems(days: number | null | undefined): days is number {
  return (
    typeof days === "number" &&
    Number.isInteger(days) &&
    days >= DIAS_MINIMO_DO_RECORTE &&
    days <= DIAS_MAXIMO_DO_RECORTE
  );
}
