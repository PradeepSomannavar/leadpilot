import type { ScheduleWindow } from "@/lib/schemas/routing";

export const DIAS_UTEIS = [1, 2, 3, 4, 5] as const;

export const ROTULOS_DOS_DIAS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export const LIMITE_DE_JANELAS = 50;

type Translator = (text: string) => string;

export function copiarParaDiasUteis(windows: ScheduleWindow[]): ScheduleWindow[] {
  if (windows.length === 0) return windows;

  const templateDay = windows[0]?.dow;
  if (templateDay === undefined) return windows;
  const ranges = windows
    .filter((w) => w.dow === templateDay)
    .map(({ start, end }) => ({ start, end }));

  const targets: number[] = DIAS_UTEIS.filter((dow) => dow !== templateDay);
  const preserved = windows.filter((w) => !targets.includes(w.dow));
  const copied = targets.flatMap((dow) => ranges.map((range) => ({ dow, ...range })));

  return [...preserved, ...copied];
}

export function podeCopiarParaDiasUteis(windows: ScheduleWindow[]): boolean {
  return windows.length > 0 && copiarParaDiasUteis(windows).length <= LIMITE_DE_JANELAS;
}

export function resumoDaJornada(windows: ScheduleWindow[], t: Translator): string[] {
  if (windows.length === 0) return [t("Not published")];

  const daysByRange = new Map<string, Set<number>>();
  for (const w of windows) {
    const range = `${w.start}–${w.end}`;
    const days = daysByRange.get(range) ?? new Set<number>();
    days.add(w.dow);
    daysByRange.set(range, days);
  }

  return [...daysByRange].map(([range, dows]) => `${labelDays([...dows], t)} ${range}`);
}

function labelDays(dows: number[], t: Translator): string {
  const sorted = [...new Set(dows)].sort((a, b) => a - b);
  const pieces: string[] = [];
  let segment: number[] = [];
  let previous: number | null = null;

  for (const dow of sorted) {
    if (previous !== null && dow === previous + 1) {
      segment.push(dow);
    } else {
      if (segment.length > 0) pieces.push(segmentLabel(segment, t));
      segment = [dow];
    }
    previous = dow;
  }
  if (segment.length > 0) pieces.push(segmentLabel(segment, t));

  return pieces.join(", ");
}

function segmentLabel(segment: number[], t: Translator): string {
  const first = segment[0];
  const last = segment[segment.length - 1];
  if (first === undefined || last === undefined) return "";
  const fromFirst = t(ROTULOS_DOS_DIAS[first] ?? "");
  const fromLast = t(ROTULOS_DOS_DIAS[last] ?? "");
  return segment.length > 1 ? `${fromFirst}–${fromLast}` : fromFirst;
}
