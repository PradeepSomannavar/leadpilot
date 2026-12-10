import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_SECRET: "segredo", INTERNAL_CRON_SECRET: "" },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/channels/central-de-pausa", () => ({
  synchronizePauseNotice: vi.fn(async () => "aberto"),
}));

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { synchronizePauseNotice } from "@/lib/channels/central-de-pausa";
import {
  scheduleAction,
  channelEligibleForPause,
  channelEligibleForResume,
} from "@/lib/channels/agenda-de-pausa";
import { instantFor } from "@/lib/calendar/time-zone";
import { applySchedules, GET } from "@/app/api/v1/cron/channel-pause-scheduler/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const AUTHOR = "99999999-9999-4999-8999-999999999999";
const CALENDAR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHANNEL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHANNEL_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CALENDAR_2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

type Row = Record<string, unknown>;
type Filter = { metodo: string; args: unknown[] };


interface Program {
  agendas?: Row[];
  canais?: Row[];
  orgsParadas?: string[];
}

const capture: { rpc: Array<Record<string, unknown>>; updates: Array<{ patch: Row; filtros: Filter[] }> } = {
  rpc: [],
  updates: [],
};

function valueOf(filters: Filter[], metodo: string, column: string): unknown {
  return filters.find((f) => f.metodo === metodo && f.args[0] === column)?.args[1];
}

function ofDb(p: Program) {
  function construir(table: string) {
    const ctx: { filtros: Filter[]; patch: Row | null } = { filtros: [], patch: null };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "in", "lte", "neq", "limit", "order"]) {
      b[m] = (...args: unknown[]) => {
        if (m !== "select") ctx.filtros.push({ metodo: m, args });
        return b;
      };
    }
    b.update = (patch: Row) => {
      ctx.patch = patch;
      return b;
    };
    b.then = (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
      resolves().then(ok, error);

    async function resolves(): Promise<{ data: unknown; error: null }> {
      if (ctx.patch) {
        capture.updates.push({ patch: ctx.patch, filtros: [...ctx.filtros] });
        const id = String(valueOf(ctx.filtros, "eq", "id") ?? "");
        const statusExpected = valueOf(ctx.filtros, "eq", "status");
        const calendar = (p.agendas ?? []).find((a) => a.id === id);

        if (calendar && calendar.status === statusExpected) {
          Object.assign(calendar, ctx.patch);
          return { data: [{ id }], error: null };
        }
        return { data: [], error: null };
      }
      if (table === "organizations") {
        return { data: (p.orgsParadas ?? []).map((id) => ({ id })), error: null };
      }
      if (table === "channel_schedules") {
        return { data: (p.agendas ?? []).filter((a) => a.organization_id === ORG), error: null };
      }
      if (table === "channel_sessions") {
        let rows = p.canais ?? [];
        for (const f of ctx.filtros) {
          if (f.metodo === "eq") rows = rows.filter((l) => String(l[String(f.args[0])]) === String(f.args[1]));
        }
        return { data: rows, error: null };
      }
      throw new Error(`tabela não prevista no banco fake: ${table}`);
    }

    return b;
  }

  return {
    from: (table: string) => construir(table),
    rpc: (name: string, args: Record<string, unknown>) => {
      capture.rpc.push({ nome: name, ...args });
      return Promise.resolve({ data: 1, error: null });
    },
  };
}

const calendar = (over: Partial<Row> = {}): Row => ({
  id: CALENDAR,
  organization_id: ORG,
  channel_session_id: null,
  starts_at: "2026-10-10T03:00:00.000Z",
  ends_at: "2026-10-10T05:00:00.000Z",
  status: "scheduled",
  paused_channel_ids: [],
  created_by: AUTHOR,
  ...over,
});

const channel = (id: string, metadata: unknown = null): Row => ({
  id,
  organization_id: ORG,
  archived_at: null,
  metadata,
});

beforeEach(() => {
  capture.rpc = [];
  capture.updates = [];
  vi.clearAllMocks();
});

describe("pure pause schedule rule (injected clock)", () => {
  const window = { starts_at: "2026-10-10T03:00:00Z", ends_at: "2026-10-10T05:00:00Z", status: "scheduled" as const };

  it("before the start is waiting; inside the window, pause", () => {
    expect(scheduleAction(window, new Date("2026-10-10T02:59:00Z"))).toBe("aguardando");
    expect(scheduleAction(window, new Date("2026-10-10T03:00:00Z"))).toBe("pausar");
    expect(scheduleAction(window, new Date("2026-10-10T04:59:00Z"))).toBe("pausar");
  });

  it("scheduled window that has already passed in its entirety is expired — does not pause after the end", () => {
    expect(scheduleAction(window, new Date("2026-10-10T05:00:00Z"))).toBe("expirada");
    expect(scheduleAction(window, new Date("2026-10-10T09:00:00Z"))).toBe("expirada");
  });

  it("in execution it only resumes at the end; canceled and closed do nothing", () => {
    const running = { ...window, status: "running" as const };
    expect(scheduleAction(running, new Date("2026-10-10T04:00:00Z"))).toBe("nada");
    expect(scheduleAction(running, new Date("2026-10-10T05:00:00Z"))).toBe("retomar");
    expect(scheduleAction({ ...window, status: "cancelled" }, new Date("2026-10-10T04:00:00Z"))).toBe("nada");
    expect(scheduleAction({ ...window, status: "done" }, new Date("2026-10-10T06:00:00Z"))).toBe("nada");
  });

  it("eligibility: pause only those who are connected; resume only those who THIS agenda paused", () => {
    expect(channelEligibleForPause(null)).toBe(true);
    expect(channelEligibleForPause({ disabled: true, disabled_by: "manual" })).toBe(false);
    expect(channelEligibleForResume({ disabled: true, disabled_by: "schedule", disabled_schedule_id: CALENDAR }, CALENDAR)).toBe(true);

    expect(channelEligibleForResume({ disabled: true, disabled_by: "manual" }, CALENDAR)).toBe(false);

    expect(
      channelEligibleForResume(
        { disabled: true, disabled_by: "schedule", disabled_schedule_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
        CALENDAR,
      ),
    ).toBe(false);

    expect(channelEligibleForResume({ disabled: true }, CALENDAR)).toBe(false);
  });
});

describe("channel-pause-scheduler — cron applies the window", () => {
  it("at the start time pauses the channels in the schedule and records the programmed source", async () => {
    const schedules = [calendar()];
    const db = ofDb({
      agendas: schedules,
      canais: [
        channel(CHANNEL),

        channel(CHANNEL_B, { disabled: true, disabled_by: "manual" }),
      ],
    });

    const summary = await applySchedules(db as never, new Date("2026-10-10T03:00:00Z"));

    expect(summary.pausadas).toBe(1);
    expect(capture.rpc).toHaveLength(1);
    expect(capture.rpc[0]).toMatchObject({
      nome: "fn_definir_pausa_de_canal",
      p_org: ORG,
      p_canal: CHANNEL,
      p_desativado: true,
      p_origem: "schedule",
      p_agenda: CALENDAR,
    });
    expect(schedules[0]).toMatchObject({ status: "running", paused_channel_ids: [CHANNEL] });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.disabled",
        organizationId: ORG,
        resourceId: CHANNEL,
        metadata: expect.objectContaining({ disabled: true, agenda_id: CALENDAR }),
      }),
    );
  });

  it("at the end it resumes ONLY what the calendar paused — the window's manual pause remains", async () => {
    const schedules = [calendar({ status: "running", paused_channel_ids: [CHANNEL] })];
    const db = ofDb({
      agendas: schedules,
      canais: [

        channel(CHANNEL, { disabled: true, disabled_by: "schedule", disabled_schedule_id: CALENDAR }),

        channel(CHANNEL_B, { disabled: true, disabled_by: "manual" }),
      ],
    });

    const summary = await applySchedules(db as never, new Date("2026-10-10T05:00:00Z"));

    expect(summary.retomadas).toBe(1);
    expect(capture.rpc).toHaveLength(1);
    expect(capture.rpc[0]).toMatchObject({
      p_canal: CHANNEL,
      p_desativado: false,
      p_origem: "schedule",
      p_agenda: CALENDAR,
    });
    expect(schedules[0]).toMatchObject({ status: "done", paused_channel_ids: [] });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "channel.enabled", resourceId: CHANNEL }),
    );
    expect(capture.rpc.map((r) => r.p_canal)).not.toContain(CHANNEL_B);
  });

  it("missed window: does not pause after the end and closes the agenda", async () => {
    const schedules = [calendar()];
    const db = ofDb({ agendas: schedules, canais: [channel(CHANNEL)] });

    const summary = await applySchedules(db as never, new Date("2026-10-10T06:00:00Z"));

    expect(summary.expiradas).toBe(1);
    expect(capture.rpc).toHaveLength(0);
    expect(schedules[0]).toMatchObject({ status: "done" });
  });

  it("organization stopped is not touched", async () => {
    const schedules = [calendar()];
    const db = ofDb({ agendas: schedules, canais: [channel(CHANNEL)], orgsParadas: [ORG] });

    await applySchedules(db as never, new Date("2026-10-10T03:00:00Z"));

    expect(capture.rpc).toHaveLength(0);
    expect(capture.updates).toHaveLength(0);
    expect(schedules[0]).toMatchObject({ status: "scheduled" });
  });

  it("pause and resume through the window opens and closes the Central warning (#2389), like manual pause", async () => {
    const schedules = [calendar()];
    const db = ofDb({ agendas: schedules, canais: [channel(CHANNEL)] });
    const start = new Date("2026-10-10T03:00:00Z");

    await applySchedules(db as never, start);

    expect(synchronizePauseNotice).toHaveBeenCalledTimes(1);
    expect(synchronizePauseNotice).toHaveBeenCalledWith(
      db,
      { id: CHANNEL, organization_id: ORG },
      expect.objectContaining({ agora: start, autor: "the scheduled maintenance window" }),
    );

    vi.mocked(synchronizePauseNotice).mockClear();
    const dbEnd = ofDb({
      agendas: [calendar({ status: "running", paused_channel_ids: [CHANNEL] })],
      canais: [channel(CHANNEL, { disabled: true, disabled_by: "schedule", disabled_schedule_id: CALENDAR })],
    });
    await applySchedules(dbEnd as never, new Date("2026-10-10T05:00:00Z"));

    expect(synchronizePauseNotice).toHaveBeenCalledTimes(1);
    expect(synchronizePauseNotice).toHaveBeenCalledWith(
      dbEnd,
      { id: CHANNEL, organization_id: ORG },
      expect.objectContaining({ agora: new Date("2026-10-10T05:00:00Z") }),
    );
  });

  it("overlapping windows: the end of the first does not reconnect the channel — ownership passes to the one that remains open", async () => {

    const schedules = [
      calendar({ status: "running", paused_channel_ids: [CHANNEL] }),
      calendar({
        id: CALENDAR_2,
        status: "running",
        starts_at: "2026-10-10T04:00:00.000Z",
        ends_at: "2026-10-10T06:00:00.000Z",
      }),
    ];
    const db = ofDb({
      agendas: schedules,
      canais: [channel(CHANNEL, { disabled: true, disabled_by: "schedule", disabled_schedule_id: CALENDAR })],
    });

    const summary = await applySchedules(db as never, new Date("2026-10-10T05:00:00Z"));


    expect(capture.rpc).toEqual([
      expect.objectContaining({ p_canal: CHANNEL, p_desativado: true, p_origem: "schedule", p_agenda: CALENDAR_2 }),
    ]);
    expect(summary).toMatchObject({ retomadas: 0, transferidas: 1, encerradas: 1 });
    expect(schedules[0]).toMatchObject({ status: "done" });

    expect(synchronizePauseNotice).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();


    capture.rpc = [];
    const dbEndB = ofDb({
      agendas: [schedules[1]!],
      canais: [channel(CHANNEL, { disabled: true, disabled_by: "schedule", disabled_schedule_id: CALENDAR_2 })],
    });
    const endB = await applySchedules(dbEndB as never, new Date("2026-10-10T06:00:00Z"));
    expect(endB.retomadas).toBe(1);
    expect(capture.rpc).toEqual([expect.objectContaining({ p_canal: CHANNEL, p_desativado: false })]);
  });

  it("Open OTHER channel window does not hold the resumption of this", async () => {
    const schedules = [
      calendar({ status: "running", paused_channel_ids: [CHANNEL] }),
      calendar({ id: CALENDAR_2, status: "running", channel_session_id: CHANNEL_B, ends_at: "2026-10-10T06:00:00.000Z" }),
    ];
    const db = ofDb({
      agendas: schedules,
      canais: [channel(CHANNEL, { disabled: true, disabled_by: "schedule", disabled_schedule_id: CALENDAR })],
    });

    const summary = await applySchedules(db as never, new Date("2026-10-10T05:00:00Z"));

    expect(summary).toMatchObject({ retomadas: 1, transferidas: 0 });
    expect(capture.rpc).toEqual([expect.objectContaining({ p_canal: CHANNEL, p_desativado: false })]);
  });

  it("without any secret, cron does not run (fail-closed)", async () => {
    const db = ofDb({ agendas: [] });
    vi.mocked(createAdminClient).mockReturnValue(db as never);

    const r = await GET(new NextRequest("http://localhost/x"));
    expect(r.status).toBe(403);
    expect(capture.rpc).toHaveLength(0);
  });
});

describe("organization spindle in the window (criterion 7)", () => {


  const TIMEZONE = "America/Sao_Paulo";
  const start = instantFor({ ano: 2018, mes: 11, dia: 3, hora: 23, minuto: 30 }, TIMEZONE);
  const end = instantFor({ ano: 2018, mes: 11, dia: 4, hora: 2, minuto: 30 }, TIMEZONE);

  it("the final instant is that of that time zone and not that of reading the time as UTC", () => {


    expect(end.getTime()).not.toBe(Date.UTC(2018, 10, 4, 2, 30));
    expect(start.getTime()).not.toBe(Date.UTC(2018, 10, 3, 23, 30));

    expect(end.getTime() - start.getTime()).toBe(2 * 3_600_000);
  });

  it("the rule resumes exactly at the end of the window, not before", () => {
    const window = {
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      status: "running" as const,
    };
    expect(scheduleAction(window, new Date(end.getTime() - 60_000))).toBe("nada");
    expect(scheduleAction(window, end)).toBe("retomar");
  });
});
