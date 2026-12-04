import { beforeEach, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ audit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));

const query = vi.hoisted(() => ({
  horarios: vi.fn(async (db: unknown, _org: string, interval: { de: Date; ate: Date }) => ({
    ok: true,
    publicouHorarios: true,
    fusoDaRegra: "America/Sao_Paulo",
    slots:
      (db as { ocupadoEm?: (start: Date) => boolean }).ocupadoEm?.(interval.de) === true
        ? []
        : [{ inicio: interval.de, fim: interval.ate }],
  })),
  ocupacao: vi.fn(async () => ({ ok: true, ocupados: [] })),
}));
vi.mock("@/lib/agenda/consulta", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  organizationAvailableSlots: query.horarios,
  collectBusyTimes: query.ocupacao,
}));

import { marcarAgendamentoHandler } from "@/app/api/v1/agenda/agendamentos/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const ORG = "00000000-0000-4000-8000-000000000001";
const TYPE = "00000000-0000-4000-8000-0000000000dd";
const OWNER = "00000000-0000-4000-8000-0000000000aa";
const START = "2026-09-21T13:00:00.000Z";
const OTHER_START = "2026-09-21T14:00:00.000Z";

function databaseOfTest() {
  const receipts: Array<Record<string, unknown>> = [];
  const inserted: Array<Record<string, unknown>> = [];
  let sequence = 0;
  const typeLocal = {
    id: TYPE,
    name: "Consultation",
    is_active: true,
    duration_minutes: 30,
    default_owner_user_id: OWNER,
    requires_confirmation: false,
    location_kind: "none",
    location_details: null,
  };

  const matches = (row: Record<string, unknown>, filters: Array<[string, unknown]>) =>
    filters.every(([field, valueLocal]) => String(row[field]) === String(valueLocal));
  const limits: Array<[string, unknown]> = [];

  const db = {
    ocupadoEm: (startLocal: Date) =>
      inserted.some((rowLocal) => new Date(String(rowLocal.starts_at)).getTime() === startLocal.getTime()),
    from(table: string) {
      const filtersLocal: Array<[string, unknown]> = [];
      const q: Record<string, (...args: never[]) => unknown> = {};
      q.select = (() => q) as never;
      q.eq = ((fieldLocal: string, valueLocal2: unknown) => {
        filtersLocal.push([fieldLocal, valueLocal2]);
        return q;
      }) as never;
      q.gt = ((fieldLocal2: string, valueLocal3: unknown) => {
        limits.push([fieldLocal2, valueLocal3]);
        return q;
      }) as never;
      q.maybeSingle = (async () => ({
        data:
          table === "calendar_event_types"
            ? typeLocal
            : (receipts.find(
                (rowLocal2) =>
                  matches(rowLocal2, filtersLocal) &&
                  limits.every(([fieldLocal3, valueLocal4]) => String(rowLocal2[fieldLocal3]) > String(valueLocal4)),
              ) ?? null),
        error: null,
      })) as never;
      q.insert = ((rowLocal3: Record<string, unknown>) => {
        if (table === "idempotency_keys") {
          const existing = receipts.some(
            (r) =>
              r.organization_id === rowLocal3.organization_id &&
              r.key === rowLocal3.key &&
              r.endpoint === rowLocal3.endpoint,
          );
          if (existing) {
            return Promise.resolve({ data: null, error: { code: "23505" } });
          }
          receipts.push({ ...rowLocal3, id: `receipt-${receipts.length + 1}` });
          return Promise.resolve({ data: null, error: null });
        }

        if (table === "calendar_appointments") {
          inserted.push(rowLocal3);
          return {
            select: () => ({
              single: async () => ({
                data: {
                  id: `appointment-${++sequence}`,
                  starts_at: rowLocal3.starts_at,
                  ends_at: rowLocal3.ends_at,
                  status: rowLocal3.status,
                  time_zone: rowLocal3.time_zone,
                  revision: 1,
                  meeting_state: "none",
                  meeting_url: null,
                },
                error: null,
              }),
            }),
          };
        }
        return Promise.resolve({ data: null, error: null });
      }) as never;
      q.update = ((patch: Record<string, unknown>) => {
        const updateLocal = () => {
          const rowLocal4 = receipts.find((item) => matches(item, filtersLocal));
          if (rowLocal4) Object.assign(rowLocal4, patch);
          return rowLocal4;
        };
        const update: Record<string, (...args: never[]) => unknown> = {};
        update.eq = ((fieldLocal4: string, valueLocal5: unknown) => {
          filtersLocal.push([fieldLocal4, valueLocal5]);
          return update;
        }) as never;
        update.select = (() => update) as never;
        update.maybeSingle = (async () => ({
          data: updateLocal() ? { id: "receipt" } : null,
          error: null,
        })) as never;
        update.then = ((resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: updateLocal(), error: null }).then(resolve)) as never;
        return update;
      }) as never;
      return q;
    },
    async rpc() {
      return { data: null, error: null };
    },
  };

  return { db: db as unknown as SupabaseClient, inseridos: inserted, recibos: receipts };
}

const ctxFromAi = (sourceJobId: string): HandlerCtx =>
  ({
    organization_id: ORG,
    requestId: sourceJobId,
    sourceJobId,
    actor: { type: "ai_agent", id: sourceJobId, role: "ai_operator" },
  }) as unknown as HandlerCtx;

const ctxWithKey = (idempotencyKey: string): HandlerCtx =>
  ({
    organization_id: ORG,
    requestId: "req-external",
    idempotencyKey,
    actor: { type: "ai_agent", id: "external-agent", role: "ai_operator" },
  }) as unknown as HandlerCtx;

const requestOf = (starts_at: string) => ({ event_type_id: TYPE, starts_at });

beforeEach(() => {
  vi.resetAllMocks();
  query.horarios.mockImplementation(async (db, _org, intervalLocal) => ({
    ok: true,
    publicouHorarios: true,
    fusoDaRegra: "America/Sao_Paulo",
    slots:
      (db as { ocupadoEm?: (startLocal2: Date) => boolean }).ocupadoEm?.(intervalLocal.de) === true
        ? []
        : [{ inicio: intervalLocal.de, fim: intervalLocal.ate }],
  }));
  query.ocupacao.mockResolvedValue({ ok: true, ocupados: [] });
});

it("retrying the same agent operation reuses the appointment and original receipt", async () => {
  const database = databaseOfTest();
  const ctx = ctxFromAi("00000000-0000-4000-8000-0000000000bb");
  const input = requestOf(START);

  const first = await marcarAgendamentoHandler(database.db, ctx, input);
  const repeated = await marcarAgendamentoHandler(database.db, ctx, input);

  expect(first).toEqual(repeated);
  expect(first.id).toBe("appointment-1");
  expect(database.inseridos).toHaveLength(1);
  expect(database.recibos).toHaveLength(1);
});

it("two intents with different times in the same job create distinct appointments", async () => {
  const databaseLocal = databaseOfTest();
  const ctx = ctxFromAi("00000000-0000-4000-8000-0000000000bb");

  const firstLocal = await marcarAgendamentoHandler(databaseLocal.db, ctx, requestOf(START));
  const second = await marcarAgendamentoHandler(databaseLocal.db, ctx, requestOf(OTHER_START));

  expect(firstLocal.id).toBe("appointment-1");
  expect(second.id).toBe("appointment-2");
  expect(databaseLocal.inseridos).toHaveLength(2);
  expect(databaseLocal.recibos).toHaveLength(2);
});

it("repeated Idempotency-Key with different content returns conflict without writing", async () => {
  const databaseLocal2 = databaseOfTest();
  const ctx = ctxWithKey("00000000-0000-4000-8000-0000000000cc");

  await marcarAgendamentoHandler(databaseLocal2.db, ctx, requestOf(START));
  await expect(
    marcarAgendamentoHandler(databaseLocal2.db, ctx, requestOf(OTHER_START)),
  ).rejects.toMatchObject({ status: 409, code: "idempotency_conflict" });

  expect(databaseLocal2.inseridos).toHaveLength(1);
  expect(databaseLocal2.recibos).toHaveLength(1);
});
