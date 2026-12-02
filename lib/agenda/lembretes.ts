
export const LEMBRETE_MIN_MINUTOS = 15;
export const LEMBRETE_MAX_MINUTOS = 10_080;

export const TETO_DE_LEMBRETES_EXTRAS = 20;

export interface PassoDeLembrete {
  minutes: number;
  body: string;
}

export interface LembretesEmpacotados {
  principal: number;
  extras: number[];
  corpoPrincipal: string;
  corposExtras: Record<string, string>;
}

export function lerCorposDoLembrete(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d+$/.test(k) || typeof v !== "string") continue;
    const t = v.trim();
    if (t) out[k] = t.slice(0, 1000);
  }
  return out;
}

export function empacotarLembretes(rows: PassoDeLembrete[]): LembretesEmpacotados {
  const seen = new Set<number>();
  const clean: PassoDeLembrete[] = [];
  for (const l of rows) {
    const m = Number(l.minutes);
    if (!Number.isInteger(m) || m < LEMBRETE_MIN_MINUTOS || m > LEMBRETE_MAX_MINUTOS) continue;
    if (seen.has(m)) continue;
    seen.add(m);
    clean.push({ minutes: m, body: (l.body ?? "").trim().slice(0, 1000) });
  }
  clean.sort((a, b) => b.minutes - a.minutes);
  const first = clean[0] ?? { minutes: 1440, body: "" };
  const extras = clean.slice(1);
  const extraBodies: Record<string, string> = {};
  for (const e of extras) {
    if (e.body) extraBodies[String(e.minutes)] = e.body;
  }
  return {
    principal: first.minutes,
    extras: extras.map((e) => e.minutes),
    corpoPrincipal: first.body,
    corposExtras: extraBodies,
  };
}

export function desempacotarLembretes(type: {
  reminder_minutes_before: number;
  reminder_extra_offsets_minutes: number[] | null;
  reminder_body: string | null;
  reminder_bodies: unknown;
}): PassoDeLembrete[] {
  const bodies = lerCorposDoLembrete(type.reminder_bodies);
  const extras = (type.reminder_extra_offsets_minutes ?? []).filter(
    (m) => m !== type.reminder_minutes_before,
  );
  return [
    { minutes: type.reminder_minutes_before, body: (type.reminder_body ?? "").trim() },
    ...extras.map((m) => ({ minutes: m, body: bodies[String(m)] ?? "" })),
  ].sort((a, b) => b.minutes - a.minutes);
}

export function moldeDoDegrau(
  type: {
    reminder_minutes_before: number;
    reminder_body: string | null;
    reminder_bodies: unknown;
  },
  step: number,
): string | null {
  const bodies = lerCorposDoLembrete(type.reminder_bodies);
  const own = bodies[String(step)];
  if (own) return own;
  if (step === type.reminder_minutes_before) {
    const p = type.reminder_body?.trim();
    return p ? p : null;
  }
  return null;
}

export type UnidadeDeAntecedencia = "minutos" | "horas" | "dias";

export function paraMinutos(quantity: number, unit: UnidadeDeAntecedencia): number {
  if (unit === "dias") return quantity * 1440;
  if (unit === "horas") return quantity * 60;
  return quantity;
}

export function deMinutos(minutesLocal: number): { quantidade: number; unidade: UnidadeDeAntecedencia } {
  if (minutesLocal >= 1440 && minutesLocal % 1440 === 0) return { quantidade: minutesLocal / 1440, unidade: "dias" };
  if (minutesLocal >= 60 && minutesLocal % 60 === 0) return { quantidade: minutesLocal / 60, unidade: "horas" };
  return { quantidade: minutesLocal, unidade: "minutos" };
}

export function minutosLivres(used: Iterable<number>): number {
  const set = new Set(used);
  for (const c of [180, 60, 30, 1440, 120, 90, 15]) {
    if (!set.has(c)) return c;
  }
  for (let m = LEMBRETE_MIN_MINUTOS; m <= LEMBRETE_MAX_MINUTOS; m += 15) {
    if (!set.has(m)) return m;
  }
  return LEMBRETE_MIN_MINUTOS;
}

export function lerPassosDoFormulario(raw: string | null): PassoDeLembrete[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const minutes = Number((item as { minutes?: unknown }).minutes);
      const body = String((item as { body?: unknown }).body ?? "");
      if (!Number.isFinite(minutes)) return [];
      return [{ minutes, body }];
    });
  } catch {
    return [];
  }
}
