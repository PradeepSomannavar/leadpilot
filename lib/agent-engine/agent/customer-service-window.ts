

export interface CustomerServiceWindow {

  timezone: string;
  /** `HH:MM` local. */
  start: string;

  end: string;

  weekdays: number[];
}

const TIME_RX = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

function minutesOf(hhmm: string): number | null {
  const m = TIME_RX.exec(hhmm);
  if (m === null) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}


export function readCustomerServiceWindow(triggerConfig: unknown): CustomerServiceWindow | null {
  if (typeof triggerConfig !== 'object' || triggerConfig === null) return null;
  const filters = (triggerConfig as { filters?: unknown }).filters;
  if (typeof filters !== 'object' || filters === null) return null;
  const bh = (filters as { business_hours?: unknown }).business_hours;
  if (typeof bh !== 'object' || bh === null) return null;

  const { timezone, start, end, weekdays } = bh as {
    timezone?: unknown;
    start?: unknown;
    end?: unknown;
    weekdays?: unknown;
  };
  if (typeof timezone !== 'string' || timezone.trim() === '') return null;
  if (typeof start !== 'string' || typeof end !== 'string') return null;

  const startLocal = minutesOf(start);
  const endLocal = minutesOf(end);
  if (startLocal === null || endLocal === null) return null;


  if (endLocal <= startLocal) return null;

  if (!Array.isArray(weekdays) || weekdays.length === 0) return null;
  const days = [
    ...new Set(
      weekdays.filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6),
    ),
  ];
  if (days.length === 0) return null;


  try {
    clockLocal(timezone, new Date());
  } catch {
    return null;
  }

  return { timezone, start, end, weekdays: days };
}


function clockLocal(timezone: string, now: Date): { dia: number; minutos: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);

  const valueLocal = (typeLocal: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === typeLocal)?.value ?? '';

  const DAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const day = DAYS[valueLocal('weekday')] ?? 0;

  const time = Number(valueLocal('hour')) % 24;
  return { dia: day, minutos: time * 60 + Number(valueLocal('minute')) };
}


export function msUntilWindowOpens(window: CustomerServiceWindow, nowLocal: Date): number | null {
  let local: { dia: number; minutos: number };
  try {
    local = clockLocal(window.timezone, nowLocal);
  } catch {
    return null; // falha aberta
  }

  const startLocal2 = minutesOf(window.start);
  const endLocal2 = minutesOf(window.end);
  if (startLocal2 === null || endLocal2 === null) return null;

  const open =
    window.weekdays.includes(local.dia) && local.minutos >= startLocal2 && local.minutos < endLocal2;
  if (open) return null;

  for (let offset = 0; offset <= 7; offset += 1) {
    const dayLocal = (local.dia + offset) % 7;
    if (!window.weekdays.includes(dayLocal)) continue;
    if (offset === 0 && local.minutos >= startLocal2) continue;
    const minutesUntilOpen = offset * 24 * 60 + startLocal2 - local.minutos;
    if (minutesUntilOpen > 0) return minutesUntilOpen * 60_000;
  }

  return null; // inalcançável com weekdays não-vazio; falha aberta por precaução
}


export function closedPeriodStart(windowLocal: CustomerServiceWindow, nowLocal2: Date): Date | null {
  let local: { dia: number; minutos: number };
  try {
    local = clockLocal(windowLocal.timezone, nowLocal2);
  } catch {
    return null; // falha aberta: sem relógio local não há período
  }

  const endLocal3 = minutesOf(windowLocal.end);
  if (endLocal3 === null) return null;



  for (let returns = 0; returns <= 7; returns += 1) {
    const dayLocal2 = (local.dia - returns + 14) % 7;
    if (!windowLocal.weekdays.includes(dayLocal2)) continue;
    const minutesSinceClosure = local.minutos - endLocal3 + returns * 24 * 60;
    if (minutesSinceClosure < 0) continue;


    const nowInMinute = Math.floor(nowLocal2.getTime() / 60_000) * 60_000;
    return new Date(nowInMinute - minutesSinceClosure * 60_000);
  }

  return null;
}


export function readClosedOnNationalHoliday(triggerConfig: unknown): boolean {
  if (typeof triggerConfig !== 'object' || triggerConfig === null) return false;
  const filters = (triggerConfig as { filters?: unknown }).filters;
  if (typeof filters !== 'object' || filters === null) return false;
  const bh = (filters as { business_hours?: unknown }).business_hours;
  if (typeof bh !== 'object' || bh === null) return false;
  const cfg = bh as { closed_on_national_holiday?: unknown; fechado_em_feriado_nacional?: unknown };
  return cfg.closed_on_national_holiday === true || cfg.fechado_em_feriado_nacional === true;
}


export function msUntilWindowOpensSkippingHolidays(
  windowLocal2: CustomerServiceWindow,
  nowLocal3: Date,
  isHoliday: (instant: Date) => boolean,
): number | null {
  const withoutHoliday = msUntilWindowOpens(windowLocal2, nowLocal3);
  const endLocal4 = minutesOf(windowLocal2.end);
  if (endLocal4 === null) return withoutHoliday;

  let reference = nowLocal3;
  for (let attempts = 0; attempts < 31; attempts += 1) {
    const wait = msUntilWindowOpens(windowLocal2, reference);
    const opening = wait === null ? reference : new Date(reference.getTime() + wait);
    if (!isHoliday(opening)) {
      const ms = opening.getTime() - nowLocal3.getTime();
      return ms > 0 ? ms : null;
    }


    let local: { dia: number; minutos: number };
    try {
      local = clockLocal(windowLocal2.timezone, opening);
    } catch {
      return withoutHoliday; // falha aberta
    }
    reference = new Date(opening.getTime() + (endLocal4 - local.minutos) * 60_000);
  }
  return withoutHoliday;
}
