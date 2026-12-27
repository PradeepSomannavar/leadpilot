export const DEFAULT_WINDOW_DAYS = 7;
const DAY = 86_400_000;

export interface ReadWindow {
  de: Date;
  ate: Date;
  fimExclusivo: Date;
  corte: Date;
  dias: number;
  truncada: boolean;
  foraDaRetencao: boolean;
}

function startOfDayUtc(data: Date): Date {
  return new Date(`${isoDay(data)}T00:00:00.000Z`);
}

export function isoDay(data: Date): string {
  return data.toISOString().slice(0, 10);
}

export function readWindow(
  query: { desde?: string; ate?: string },
  retentionDays: number,
  now: Date,
): ReadWindow {
  const until = startOfDayUtc(query.ate ? new Date(`${query.ate}T00:00:00.000Z`) : now);
  const request = query.desde
    ? new Date(`${query.desde}T00:00:00.000Z`)
    : new Date(until.getTime() - (DEFAULT_WINDOW_DAYS - 1) * DAY);
  const cutoff = new Date(now.getTime() - retentionDays * DAY);
  const of = new Date(Math.max(request.getTime(), cutoff.getTime()));
  const endRequest = new Date(until.getTime() + DAY);
  const outsideOfRetention = endRequest.getTime() <= cutoff.getTime();
  return {
    de: of,
    ate: until,
    fimExclusivo: outsideOfRetention ? of : endRequest,
    corte: cutoff,
    dias: outsideOfRetention
      ? 0
      : Math.round((endRequest.getTime() - startOfDayUtc(of).getTime()) / DAY),
    truncada: request.getTime() < cutoff.getTime(),
    foraDaRetencao: outsideOfRetention,
  };
}
