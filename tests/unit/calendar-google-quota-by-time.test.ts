import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/v1/cron/agenda-google-sync/route";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

vi.mock("@/lib/env", () => ({ env: { INTERNAL_CRON_SECRET: "cron" } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/calendar/google/members", () => ({
  onlyFromActiveMembers: vi.fn(async (dbLocal, rows) => rows),
}));
vi.mock("@/lib/calendar/google/sync-executor", () => ({
  tokenForConnection: vi.fn(async () => "token"),
  reconcileAppointment: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const ENTRYPOINT = readFileSync(path.join(process.cwd(), "docker/scheduler/entrypoint.sh"), "utf8");


function stepOfCronOfSync(): number {
  const row = ENTRYPOINT.split("\n").find((l) => l.includes("|api/v1/cron/agenda-google-sync"));
  const minute = row?.split("|")[0]?.trim().split(/\s+/)[0];
  if (minute === "*") return 1;
  const step = /^\*\/(\d+)$/.exec(minute ?? "");
  if (!step?.[1]) throw new Error(`cadência ilegível: ${row}`);
  return Number(step[1]);
}

const START = Date.parse("2026-10-15T12:00:00.000Z");

const DELAY_OF_TICK_MS = 500;

const DELAY_OF_GOOGLE_MS = 1_500;
const HOURS = 4;
const QUINZE_MIN = 15 * 60_000;

type Scenario = { passo: number; catalogoFalha: boolean; catalogoVerificadoEm: number };

async function simular({ passo: step, catalogoFalha: catalogFailure, catalogoVerificadoEm: catalogVerificadoIn }: Scenario) {
  const connection: Record<string, unknown> = {
    id: "aaaaaaaa-0000-4000-8000-000000000003",
    organization_id: "aaaaaaaa-0000-4000-8000-000000000001",
    user_id: "aaaaaaaa-0000-4000-8000-000000000009",
    calendar_selection_revision: "1",
    catalog_retry_at: null,
  };
  const calendar = {
    id: "aaaaaaaa-0000-4000-8000-000000000002",
    external_calendar_id: "agenda",
    counts_for_conflicts: true,
    is_destination: true,
    sync_next_attempt_at: START,
    catalog_checked_at: catalogVerificadoIn,
    sync_token: null as string | null,
    sync_cursor: null as Record<string, unknown> | null,
  };
  const claim = () => ({
    token: "aaaaaaaa-0000-4000-8000-000000000004",
    epoch: "1",
    lease_until: new Date(Date.now() + 90_000).toISOString(),
  });
  const snapshot = () => ({
    id: calendar.id,
    organization_id: connection.organization_id,
    connection_id: connection.id,
    external_calendar_id: calendar.external_calendar_id,
    time_zone: "America/Sao_Paulo",
    claim: claim(),
    sync_cursor: calendar.sync_cursor,
  });
  const db = {
    rpc: async (name: string, p: Record<string, unknown>) => {
      if (name === "fn_google_calendar") {
        if (p.p_action === "claim") {
          calendar.sync_cursor ??= {
            generation: "aaaaaaaa-0000-4000-8000-000000000005",
            mode: calendar.sync_token ? "incremental" : "full",
            base_sync_token: calendar.sync_token,
            page_token: null,
            window_start: new Date(Date.now() - 86_400_000).toISOString(),
            window_end: new Date(Date.now() + 90 * 86_400_000).toISOString(),
          };
          return { data: snapshot(), error: null };
        }
        if (p.p_action === "error") calendar.sync_next_attempt_at = Date.now() + QUINZE_MIN;
        return { data: p.p_action === "renew" ? snapshot() : true, error: null };
      }
      if (name === "fn_google_calendar_page_batch") {


        const args = p.p_args as { next_page_token: string | null; next_sync_token: string | null };
        if (args.next_page_token) {
          calendar.sync_cursor = { ...calendar.sync_cursor, page_token: args.next_page_token };
          calendar.sync_next_attempt_at = Date.now();
        } else {
          calendar.sync_token = args.next_sync_token;
          calendar.sync_cursor = null;
          calendar.sync_next_attempt_at = Date.now() + QUINZE_MIN;
        }
        return { data: snapshot(), error: null };
      }
      if (name === "fn_google_catalog") {
        calendar.catalog_checked_at = Date.now();
        calendar.sync_next_attempt_at = Date.now();
        return { data: null, error: null };
      }
      throw new Error(`rpc inesperada: ${name}`);
    },
    from: (table: string) => {
      let projection = "";
      let patch: Record<string, unknown> | null = null;
      let until = Number.POSITIVE_INFINITY;
      const run = () => {
        if (table === "calendar_connections") {
          if (patch) Object.assign(connection, patch);
          if (projection.startsWith("calendar_selection_revision"))
            return { data: { calendar_selection_revision: "1" }, error: null };
          return { data: patch ? null : [{ ...connection }], error: null };
        }
        if (table === "calendar_connection_calendars") {
          if (patch) return { data: null, error: null };
          if (projection === "catalog_checked_at")
            return { data: [{ catalog_checked_at: new Date(calendar.catalog_checked_at).toISOString() }], error: null };
          return { data: calendar.sync_next_attempt_at <= until ? [{ ...calendar }] : [], error: null };
        }
        throw new Error(`tabela inesperada: ${table}`);
      };
      const q = {
        select: (s: string) => ((projection = s), q),
        eq: () => q,
        order: () => q,
        lte: (k: string, v: string) => ((until = Date.parse(v)), q),
        update: (p: Record<string, unknown>) => ((patch = p), q),
        limit: async () => run(),
        single: async () => run(),
        then: (resolves: (value: unknown) => void) => resolves(run()),
      };
      return q;
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(db as never);

  const calls = { eventos: 0, catalogo: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      vi.setSystemTime(Date.now() + DELAY_OF_GOOGLE_MS);
      if (url.includes("/calendarList")) {
        calls.catalogo += 1;
        if (catalogFailure) return new Response("{}", { status: 429 });
        return new Response(JSON.stringify({ items: [] }));
      }
      if (url.includes("/events")) {
        calls.eventos += 1;
        return new Response(JSON.stringify({ items: [], nextSyncToken: `t${calls.eventos}` }));
      }
      throw new Error(`url inesperada: ${url}`);
    }),
  );

  for (let minute = 0; minute < HOURS * 60; minute += step) {
    vi.setSystemTime(START + minute * 60_000 + DELAY_OF_TICK_MS);
    const res = await GET(
      new NextRequest("http://local/cron", { headers: { authorization: "Bearer cron" } }),
    );
    expect(res.status).toBe(200);
  }
  return {
    eventosPorHora: calls.eventos / HOURS,
    catalogoPorHora: calls.catalogo / HOURS,
    auditsPorHora: vi.mocked(audit).mock.calls.length / HOURS,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Google quota per hour on a frozen schedule", () => {
  const catalogRecent = START - 3_600_000;

  it("CONTROL: with the 15 min step in main, the delay causes the agenda to be read every 30 min", async () => {


    const before = await simular({ passo: 15, catalogoFalha: false, catalogoVerificadoEm: catalogRecent });
    expect(before.eventosPorHora).toBe(2);
  });

  it("with the crontab step, the stopped schedule is no more than 4 readings per hour (the 15 min drawing)", async () => {
    const after = await simular({
      passo: stepOfCronOfSync(),
      catalogoFalha: false,
      catalogoVerificadoEm: catalogRecent,
    });
    expect(after.eventosPorHora, `medido: ${after.eventosPorHora}/h`).toBeLessThanOrEqual(4);
    expect(after.catalogoPorHora).toBe(0);
  });

  it("Catalog that fails waits 15 minutes to try again, and does not audit every tick", async () => {
    const twoDaysBehind = START - 2 * 86_400_000;
    const after = await simular({
      passo: stepOfCronOfSync(),
      catalogoFalha: true,
      catalogoVerificadoEm: twoDaysBehind,
    });
    expect(after.catalogoPorHora, `medido: ${after.catalogoPorHora}/h`).toBeLessThanOrEqual(4);
    expect(after.auditsPorHora, `medido: ${after.auditsPorHora}/h`).toBeLessThanOrEqual(4);

    expect(after.eventosPorHora).toBe(0);
  });
});
