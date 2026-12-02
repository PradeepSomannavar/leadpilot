import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { moverRoteadorParaNumero } from "./mover-roteador-de-numero";

const ORG = "11111111-1111-4111-8111-111111111111";
const ROUTER = "22222222-2222-4222-8222-222222222222";
const OLD_NUMBER = "33333333-3333-4333-8333-333333333333";
const NEW_NUMBER = "44444444-4444-4444-8444-444444444444";
const OTHER_NUMBER = "55555555-5555-4555-8555-555555555555";

interface Channel {
  id: string;
  archived_at: string | null;
}

interface State {
  router: { id: string; name: string; channel_session_id: string } | null;
  canais: Channel[];

  ocupantes: { channel_session_id: string }[];

  semColunaArquivado?: boolean;
  erroNoUpdate?: { code?: string; message: string } | null;
}

function mockDatabase(initial: Partial<State> = {}) {
  const state: State = {
    router: { id: ROUTER, name: "Roteador do atendimento", channel_session_id: OLD_NUMBER },
    canais: [
      { id: OLD_NUMBER, archived_at: "2026-11-01T12:00:00.000Z" },
      { id: NEW_NUMBER, archived_at: null },
      { id: OTHER_NUMBER, archived_at: null },
    ],
    ocupantes: [],
    ...initial,
  };
  const updates: Record<string, unknown>[] = [];
  const requests: string[] = [];

  const db = {
    from(table: string) {
      let requestedArchived = false;
      let requestedOnlyId = false;
      const filters: Array<[string, unknown]> = [];

      function resolveValue() {
        if (table === "ai_routers") {

          return requestedOnlyId
            ? { data: state.ocupantes, error: null }
            : { data: state.router, error: null };
        }
        if (table === "channel_sessions") {
          if (state.semColunaArquivado && requestedArchived) {
            return {
              data: null,
              error: {
                code: "42703",
                message: "column channel_sessions_1.archived_at does not exist",
              },
            };
          }
          const id = filters.find(([c]) => c === "id")?.[1];
          const channel = state.canais.find((c) => c.id === id) ?? null;
          if (!channel) return { data: null, error: null };

          return { data: requestedArchived ? channel : { id: channel.id }, error: null };
        }
        return { data: null, error: null };
      }

      const q = {
        select(columns: string) {
          requests.push(`${table}:${columns}`);
          requestedArchived = columns.includes("archived_at");
          requestedOnlyId = columns.trim() === "id";
          return q;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return q;
        },
        is: () => q,
        order: () => q,
        limit: () => Promise.resolve(resolveValue()),
        maybeSingle: () => Promise.resolve(resolveValue()),
        update(values: Record<string, unknown>) {
          updates.push(values);
          const error = state.erroNoUpdate ?? null;
          if (!error && state.router) {
            state.router = { ...state.router, ...values } as State["router"];
          }
          return {
            eq() {
              return this;
            },
            then(resolve: (v: unknown) => unknown) {
              return Promise.resolve({ data: null, error: error }).then(resolve);
            },
          };
        },
      };
      return q;
    },
  };

  return { db: db as never, estado: state, updates, pedidos: requests };
}

function move(db: unknown, toValue: string = NEW_NUMBER) {
  return moverRoteadorParaNumero(db as never, {
    organizationId: ORG,
    routerId: ROUTER,
    novoChannelSessionId: toValue,
    quemMoveu: {
      userId: "99999999-9999-4999-8999-999999999999",
      apiTokenId: null,
      requestId: "req-1",
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("#4340 — moving the router to the new number", () => {
  it("moves the archived-number row to the new number and audits the old/new pair", async () => {
    const database = mockDatabase();

    const result = await move(database.db);

    expect(result, "o roteador não foi movido para o número novo").toMatchObject({
      ok: true,
      de: OLD_NUMBER,
      para: NEW_NUMBER,
      movido: true,
    });
    expect(
      database.estado.router?.channel_session_id,
      "a linha de ai_routers continuou no número antigo",
    ).toBe(NEW_NUMBER);

    expect(audit, "a mudança não deixou rastro de auditoria").toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]?.[0]).toMatchObject({
      action: "ai.router_channel_moved",
      organizationId: ORG,
      resourceType: "ai_router",
      resourceId: ROUTER,
      metadata: { de: OLD_NUMBER, para: NEW_NUMBER },
    });
  });

  it("a current number STILL alive cannot move through this entry point and is not audited", async () => {
    const database = mockDatabase({
      canais: [
        { id: OLD_NUMBER, archived_at: null },
        { id: NEW_NUMBER, archived_at: null },
      ],
    });

    const result = await move(database.db);

    expect(result).toMatchObject({ ok: false, code: "numero_atual_ainda_ativo" });
    expect(database.estado.router?.channel_session_id).toBe(OLD_NUMBER);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a new number already holding a router cannot receive another; nothing changes", async () => {
    const database = mockDatabase({ ocupantes: [{ channel_session_id: NEW_NUMBER }] });

    const result = await move(database.db);

    expect(result).toMatchObject({ ok: false, code: "numero_novo_ja_tem_roteador" });
    expect(database.estado.router?.channel_session_id).toBe(OLD_NUMBER);
    expect(audit).not.toHaveBeenCalled();
  });

  it("rejects an archived new number: moving to a dead number only swaps problems", async () => {
    const database = mockDatabase({
      canais: [
        { id: OLD_NUMBER, archived_at: "2026-11-01T12:00:00.000Z" },
        { id: NEW_NUMBER, archived_at: "2026-11-02T12:00:00.000Z" },
      ],
    });

    const result = await move(database.db);

    expect(result).toMatchObject({ ok: false, code: "numero_novo_invalido" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("rejects a new number absent from this organization", async () => {
    const database = mockDatabase({
      canais: [{ id: OLD_NUMBER, archived_at: "2026-11-01T12:00:00.000Z" }],
    });

    const result = await move(database.db, OTHER_NUMBER);

    expect(result).toMatchObject({ ok: false, code: "numero_novo_invalido" });
  });

  it("the same number (double click/retry) is an idempotent no-op without a second audit", async () => {
    const database = mockDatabase();

    const result = await move(database.db, OLD_NUMBER);

    expect(result).toMatchObject({
      ok: true,
      de: OLD_NUMBER,
      para: OLD_NUMBER,
      movido: false,
    });
    expect(database.updates, "o no-op não pode regravar a linha").toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("without archived_at in the database, nothing is archived and the current number counts as alive", async () => {
    const database = mockDatabase({ semColunaArquivado: true });

    const result = await move(database.db);

    expect(result).toMatchObject({ ok: false, code: "numero_atual_ainda_ativo" });
    expect(database.estado.router?.channel_session_id).toBe(OLD_NUMBER);
  });

  it("a failed UPDATE does not lie: returns an error without auditing a change", async () => {
    const database = mockDatabase({ erroNoUpdate: { message: "boom" } });

    const result = await move(database.db);

    expect(result).toMatchObject({ ok: false, code: "update_failed" });
    expect(audit).not.toHaveBeenCalled();
  });
});
