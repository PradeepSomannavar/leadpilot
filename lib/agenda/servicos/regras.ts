import { z } from "zod";
import { diaLocalISO, diaDaSemanaLocal, instanteDe } from "../fuso";
import { fusoValido } from "@/lib/tempo/fusos";

export const MODOS_DE_RESERVA = ["individual", "collective_limited", "collective_unlimited"] as const;
export const REGRAS_DE_CAPACIDADE = ["inherit", "limited", "unlimited"] as const;
export type ModoDeReserva = (typeof MODOS_DE_RESERVA)[number];
export type RegraDeCapacidade = (typeof REGRAS_DE_CAPACIDADE)[number];

const uuid = z.string().uuid();
const integer = (min: number, max: number) => z.number().int().min(min).max(max);
export const horarioDoServicoSchema = z.object({
  id: uuid.optional(),
  weekday: integer(0, 6).nullish(),
  on_date: z.iso.date().nullish(),
  timing_kind: z.enum(["fixed", "window"]),
  start_minute: integer(0, 1439),
  end_minute: integer(1, 1440).nullish(),
  duration_minutes: integer(5, 1440).nullish(),
  capacity_rule: z.enum(REGRAS_DE_CAPACIDADE).default("inherit"),
  capacity_limit: integer(1, 100_000).nullish(),
}).superRefine((value, ctx) => {
  if ((value.weekday == null) === (value.on_date == null))
    ctx.addIssue({ code: "custom", path: ["weekday"], message: "Choose every week or a single date." });
  if (value.timing_kind === "window" && (value.end_minute == null || value.end_minute <= value.start_minute))
    ctx.addIssue({ code: "custom", path: ["end_minute"], message: "The end of the range must come after the start." });
  if (value.capacity_rule === "limited" && value.capacity_limit == null)
    ctx.addIssue({ code: "custom", path: ["capacity_limit"], message: "Enter this time slot's limit." });
});
export type HorarioDoServico = z.infer<typeof horarioDoServicoSchema>;

export const configuracaoDoServicoSchema = z.object({
  event_type_id: uuid,
  expected_revision: integer(1, Number.MAX_SAFE_INTEGER),
  service_enabled: z.boolean(),
  is_active: z.boolean().optional(),
  requires_confirmation: z.boolean().optional(),
  booking_mode: z.enum(MODOS_DE_RESERVA),
  service_capacity: integer(1, 100_000).nullish(),
  service_timezone: z.string().refine(fusoValido, "Choose a valid time zone."),
  destination_calendar_id: uuid.nullish(),
  service_publication_mode: z.enum(["none", "service", "professional"]).default("none"),
  professionals: z.array(uuid).max(100).refine((v) => new Set(v).size === v.length),
  resources: z.array(z.object({ resource_id: uuid, units: integer(1, 100_000) })).max(50)
    .refine((v) => new Set(v.map((r) => r.resource_id)).size === v.length),
  calendar_sources: z.array(uuid).max(100).refine((v) => new Set(v).size === v.length),
  schedule: z.array(horarioDoServicoSchema).max(256),
}).superRefine((value, ctx) => {
  for (let i = 0; i < value.schedule.length; i++) for (let j = i + 1; j < value.schedule.length; j++) {
    const a = value.schedule[i]!, b = value.schedule[j]!;
    const sameDay = a.on_date != null ? a.on_date === b.on_date : b.on_date == null && a.weekday === b.weekday;
    if (sameDay && ((a.timing_kind === "fixed" && b.timing_kind === "fixed" && a.start_minute === b.start_minute)
      || (a.timing_kind === "window" && b.timing_kind === "window" && a.start_minute < (b.end_minute ?? 0) && b.start_minute < (a.end_minute ?? 0))))
      ctx.addIssue({ code: "custom", path: ["schedule", j], message: "There are overlapping times in the schedule. Check the settings." });
  }
  if (value.booking_mode === "collective_limited" && value.service_capacity == null)
    ctx.addIssue({ code: "custom", path: ["service_capacity"], message: "Enter the service's capacity." });
  if (value.booking_mode === "individual" && value.schedule.some((r) => r.capacity_rule !== "inherit"))
    ctx.addIssue({ code: "custom", path: ["schedule"], message: "An individual service always takes one professional." });
  if (value.service_enabled && value.is_active !== false && value.schedule.length === 0)
    ctx.addIssue({ code: "custom", path: ["schedule"], message: "Add at least one time slot before turning it on." });
  if (value.service_enabled && value.is_active !== false && value.booking_mode === "individual" && value.professionals.length === 0)
    ctx.addIssue({ code: "custom", path: ["professionals"], message: "Choose the enabled professionals." });
  if (value.service_publication_mode === "service" && !value.destination_calendar_id)
    ctx.addIssue({ code: "custom", path: ["destination_calendar_id"], message: "Choose the destination calendar." });
  if (value.service_publication_mode === "professional" && value.professionals.length === 0)
    ctx.addIssue({ code: "custom", path: ["professionals"], message: "Choose the professionals who will publish on their calendars." });
});
export type ConfiguracaoDoServico = z.infer<typeof configuracaoDoServicoSchema>;

export const bloquearServicoSchema = z.object({
  operation_key: uuid,
  scope_kind: z.enum(["service", "professional", "resource"]),
  event_type_id: uuid.nullish(),
  owner_user_id: uuid.nullish(),
  resource_id: uuid.nullish(),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }),
  reason: z.string().trim().min(1).max(300),
  publish_google: z.boolean().default(false),
}).superRefine((v, ctx) => {
  const target = v.scope_kind === "service" ? v.event_type_id : v.scope_kind === "professional" ? v.owner_user_id : v.resource_id;
  if (!target) ctx.addIssue({ code: "custom", message: "Choose the block's scope." });
  if (new Date(v.ends_at) <= new Date(v.starts_at)) ctx.addIssue({ code: "custom", path: ["ends_at"], message: "The end must come after the start." });
  if (v.publish_google && v.scope_kind !== "service") ctx.addIssue({ code: "custom", message: "To publish, choose a service with a destination calendar." });
});

export interface RegraDoServico {
  booking_mode: ModoDeReserva;
  service_capacity: number | null;
  service_timezone: string;
  duration_minutes: number;
  slot_interval_minutes?: number | null;
}
export function capacidadeEfetiva(service: RegraDoServico, time: HorarioDoServico): number | null {
  if (service.booking_mode === "individual") return 1;
  if (time.capacity_rule === "unlimited") return null;
  if (time.capacity_rule === "limited") return time.capacity_limit ?? null;
  return service.booking_mode === "collective_limited" ? service.service_capacity : null;
}

export interface CandidatoDoServico {
  starts_at: string;
  ends_at: string;
  duration_minutes: number;
  capacity_rule: RegraDeCapacidade;
  capacity_limit: number | null;
  rule_id?: string;
}

export function horarioEfetivo(
  rows: readonly HorarioDoServico[], dayLocal: string, weekday: number, minute: number,
): HorarioDoServico | null {
  const contains = (r: HorarioDoServico) => r.timing_kind === "fixed"
    ? r.start_minute === minute
    : r.start_minute <= minute && r.end_minute != null && minute < r.end_minute;
  const candidates = rows.filter((r) => (r.on_date === dayLocal || (r.on_date == null && r.weekday === weekday)) && contains(r));
  const dated = candidates.filter((r) => r.on_date === dayLocal);
  const priority = dated.length ? dated : candidates;
  const fixed = priority.filter((r) => r.timing_kind === "fixed");
  const chosen = fixed.length ? fixed : priority;
  return chosen.length === 1 ? chosen[0] ?? null : null;
}

export function candidatosDoServico(
  service: RegraDoServico, rows: readonly HorarioDoServico[], from: Date, until: Date,
): CandidatoDoServico[] {
  if (!fusoValido(service.service_timezone) || !(until > from) || until.getTime() - from.getTime() > 62 * 86_400_000)
    throw new Error("Invalid period or time zone.");
  const result = new Map<string, CandidatoDoServico>();
  const firstDate = diaLocalISO(from, service.service_timezone);
  const lastDate = diaLocalISO(until, service.service_timezone);
  for (let civil = new Date(`${firstDate}T12:00:00Z`); civil.toISOString().slice(0, 10) <= lastDate; civil = new Date(civil.getTime() + 86_400_000)) {
    const dayLocal = civil.toISOString().slice(0, 10);
    const [year = Number.NaN, month = Number.NaN, day = Number.NaN] = dayLocal.split("-").map(Number);
    const noon = instanteDe({ ano: year, mes: month, dia: day, hora: 12, minuto: 0 }, service.service_timezone);
    const weekday = diaDaSemanaLocal(noon, service.service_timezone);
    const minutes = new Set<number>();
    for (const r of rows.filter((r) => r.on_date === dayLocal || (r.on_date == null && r.weekday === weekday))) {
      const duration = r.duration_minutes ?? service.duration_minutes;
      const step = service.slot_interval_minutes ?? duration;
      if (!(step > 0)) throw new Error("Invalid range.");
      if (r.timing_kind === "fixed") minutes.add(r.start_minute);
      else for (let m = r.start_minute; m + duration <= (r.end_minute ?? 0); m += step) minutes.add(m);
    }
    for (const minute of minutes) {
      const rule = horarioEfetivo(rows, dayLocal, weekday, minute);
      if (!rule) continue;
      const duration = rule.duration_minutes ?? service.duration_minutes;
      if (rule.timing_kind === "window" && minute + duration > (rule.end_minute ?? 0)) continue;
      const start = instanteDe({ ano: year, mes: month, dia: day, hora: Math.floor(minute / 60), minuto: minute % 60 }, service.service_timezone);
      const end = new Date(start.getTime() + duration * 60_000);
      if (start < from || start >= until) continue;
      result.set(start.toISOString(), {
        starts_at: start.toISOString(), ends_at: end.toISOString(), duration_minutes: duration,
        capacity_rule: rule.capacity_rule, capacity_limit: capacidadeEfetiva(service, rule),
        ...(rule.id ? { rule_id: rule.id } : {}),
      });
      if (result.size > 500) throw new Error("The lookup has more than 500 time slots. Choose a shorter period.");
    }
  }
  return [...result.values()].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}
