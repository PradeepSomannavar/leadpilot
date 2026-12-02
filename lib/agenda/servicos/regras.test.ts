import { describe, expect, it } from "vitest";
import { capacidadeEfetiva, candidatosDoServico, configuracaoDoServicoSchema, horarioDoServicoSchema, horarioEfetivo, type RegraDoServico } from "./regras";

const service: RegraDoServico = { booking_mode: "collective_unlimited", service_capacity: null, service_timezone: "America/Sao_Paulo", duration_minutes: 40 };
const weekly = horarioDoServicoSchema.parse({ weekday: 2, timing_kind: "fixed", start_minute: 840 });
const period = [new Date("2026-10-13T00:00:00Z"), new Date("2026-10-15T00:00:00Z")] as const;
describe("service scheduling", () => {
  it("a draft needs no ready offer, but activation requires a time and individual professional", () => {
    const draft = { event_type_id: "10000000-0000-4000-8000-000000000001", expected_revision: 1, service_enabled: true, is_active: false,
      booking_mode: "individual", service_timezone: service.service_timezone, professionals: [], resources: [], calendar_sources: [], schedule: [] };
    expect(configuracaoDoServicoSchema.safeParse(draft).success).toBe(true);
    expect(configuracaoDoServicoSchema.safeParse({ ...draft, is_active: true }).success).toBe(false);
  });
  it("produces a local instant and duration without requiring a fictional owner", () => {
    expect(candidatosDoServico(service, [weekly], ...period)).toEqual([
      { starts_at: "2026-10-13T17:00:00.000Z", ends_at: "2026-10-13T17:40:00.000Z", duration_minutes: 40, capacity_rule: "inherit", capacity_limit: null },
    ]);
  });
  it("a date exception overrides only its declared time range", () => {
    const extra = horarioDoServicoSchema.parse({ on_date: "2026-10-13", timing_kind: "fixed", start_minute: 840, capacity_rule: "limited", capacity_limit: 5 });
    const other = horarioDoServicoSchema.parse({ ...weekly, start_minute: 900 });
    expect(candidatosDoServico(service, [weekly, extra, other], ...period).map((r) => r.capacity_limit)).toEqual([5, null]);
    expect(horarioEfetivo([weekly, extra], "2026-10-20", 2, 840)).toEqual(weekly);
  });
  it("inherits the limit and allows an unlimited exception", () => {
    const limited = { ...service, booking_mode: "collective_limited" as const, service_capacity: 3 };
    expect(capacidadeEfetiva(limited, weekly)).toBe(3);
    expect(capacidadeEfetiva(limited, { ...weekly, capacity_rule: "unlimited" })).toBeNull();
    expect(capacidadeEfetiva({ ...limited, booking_mode: "individual" }, { ...weekly, capacity_rule: "unlimited" })).toBe(1);
  });
  it("a range does not offer a start extending beyond its end", () => {
    const window = horarioDoServicoSchema.parse({ weekday: 2, timing_kind: "window", start_minute: 840, end_minute: 930 });
    expect(candidatosDoServico(service, [window], ...period).map((r) => r.starts_at)).toEqual(["2026-10-13T17:00:00.000Z", "2026-10-13T17:40:00.000Z"]);
  });
  it("ambiguous concurrent schedules create no offer", () => {
    expect(candidatosDoServico(service, [weekly, { ...weekly, capacity_rule: "limited", capacity_limit: 5 }], ...period)).toEqual([]);
  });
  it("rejects individual exceptions that would allow collective capacity", () => {
    const config = { event_type_id: "10000000-0000-4000-8000-000000000001", expected_revision: 1, service_enabled: false, booking_mode: "individual", service_timezone: service.service_timezone, professionals: [], resources: [], calendar_sources: [], schedule: [{ ...weekly, capacity_rule: "unlimited" }] };
    expect(configuracaoDoServicoSchema.safeParse(config).success).toBe(false);
  });
  it("does not interpret the UTC day as the rule's day", () => {
    const night = horarioDoServicoSchema.parse({ weekday: 2, timing_kind: "fixed", start_minute: 1320 });
    const rows = candidatosDoServico(service, [night], new Date("2026-10-14T00:00:00Z"), new Date("2026-10-14T03:00:00Z"));
    expect(rows[0]?.starts_at).toBe("2026-10-14T01:00:00.000Z");
  });
});
