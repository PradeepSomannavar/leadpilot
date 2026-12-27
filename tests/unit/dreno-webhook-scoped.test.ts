import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: {} }));

const handlers = vi.fn();
const dispatch = vi.fn();
vi.mock("@/lib/event-log/dispatcher", () => ({
  getRegisteredHandlers: () => handlers(),
  dispatchEvent: (row: unknown, opts: unknown) => dispatch(row, opts),
}));

import { drainEventLog } from "@/lib/event-log/drain";

interface Call {
  tabela: string;
  op: string;
  payload?: Record<string, unknown>;
  filtros: Array<[string, string, unknown]>;
}

function dublarAdmin(rows: Array<Record<string, unknown>>) {
  const calls: Call[] = [];
  function chain(table: string) {
    const record: Call = { tabela: table, op: "select", filtros: [] };
    const self: Record<string, unknown> = {
      select: () => {
        if (record.op === "select") calls.push(record);
        return self;
      },
      update: (payload: Record<string, unknown>) => {
        record.op = "update";
        record.payload = payload;
        calls.push(record);
        return self;
      },
      eq: (c: string, v: unknown) => {
        record.filtros.push(["eq", c, v]);
        return self;
      },
      lt: (c: string, v: unknown) => {
        record.filtros.push(["lt", c, v]);
        return self;
      },
      or: (v: unknown) => {
        record.filtros.push(["or", "", v]);
        return self;
      },
      in: (c: string, v: unknown) => {
        record.filtros.push(["in", c, v]);
        return self;
      },
      order: (c: string, o: unknown) => {
        record.filtros.push(["order", c, o]);
        return self;
      },
      limit: () => self,
      then: (resolve: (r: unknown) => void) => {
        if (record.op === "update") return resolve({ data: [{ id: "e1" }], error: null });
        if (table === "organizations") {
          return resolve({ data: [{ id: "org-1", status: "active" }], error: null });
        }
        resolve({ data: rows, error: null });
      },
    };
    return self;
  }
  return { admin: { from: (t: string) => chain(t) }, chamadas: calls };
}

const ROW = {
  id: "e1",
  organization_id: "org-1",
  event_type: "message.received",
  entity_kind: "message",
  entity_id: "msg-1",
  payload: { contact_id: "contato-1" },
  metadata: {},
  consumed_by: [],
  attempts: 0,
  created_at: new Date().toISOString(),
};

const SCOPE = { organizationId: "org-1", handlers: ["followup-gatilho-retorno.v1"] };

function writeEnd(calls: Call[]) {
  return calls.filter(
    (c) => c.tabela === "event_log" && c.op === "update" && c.payload?.status !== "processing",
  );
}

beforeEach(() => {
  handlers.mockReset();
  dispatch.mockReset();
  handlers.mockReturnValue([
    { key: "followup-gatilho-retorno.v1", events: ["message.received"] },
    { key: "ai-sentiment.v1", events: ["message.received"] },
    { key: "rag-indexer.v1", events: ["knowledge_source.updated"] },
  ]);
});

describe("scoped drainEventLog", () => {
  it("queries only the organization and types of scoped handlers, without scanning for orphans", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "followup-gatilho-retorno.v1", status: "ok" }]);
    const { admin, chamadas: calls } = dublarAdmin([ROW]);

    await drainEventLog(admin as never, { escopo: SCOPE });

    const selects = calls.filter((c) => c.tabela === "event_log" && c.op === "select");
    expect(
      selects.some((c) => c.filtros.some(([t, col, v]) => t === "eq" && col === "status" && v === "processing")),
      "o dreno da requisição varreu órfãos de todas as organizações",
    ).toBe(false);
    const [search] = selects;
    expect(search!.filtros).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(search!.filtros).toContainEqual(["in", "event_type", ["message.received"]]);
    expect(dispatch.mock.calls[0]![1]).toMatchObject({ soHandlers: SCOPE.handlers });
  });

  it("returns the event to `pending` with consumed_by added while handler is missing", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "followup-gatilho-retorno.v1", status: "ok" }]);
    const { admin, chamadas: calls } = dublarAdmin([ROW]);

    const summary = await drainEventLog(admin as never, { escopo: SCOPE });

    const [end] = writeEnd(calls);
    expect(end!.payload).toMatchObject({
      status: "pending",
      consumed_by: ["followup-gatilho-retorno.v1"],
    });
    expect(summary.done).toBe(0);
    expect(summary.retried, "concluir a parte do escopo não é tentativa de novo").toBe(0);
    expect(summary.deixados_ao_worker).toBe(1);
  });

  it("reads from the youngest: the message of this request does not lag behind the organization's backlog", async () => {
    dispatch.mockResolvedValue([]);
    const { admin, chamadas: calls } = dublarAdmin([]);

    await drainEventLog(admin as never, { escopo: SCOPE });

    const [search] = calls.filter((c) => c.tabela === "event_log" && c.op === "select");
    expect(search!.filtros).toContainEqual(["order", "created_at", { ascending: false }]);
  });

  it("does not claim the line where the scope has already done its part", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "followup-gatilho-retorno.v1", status: "ok" }]);
    const old = Array.from({ length: 10 }, (_, i) => ({
      ...ROW,
      id: `antiga-${i}`,
      consumed_by: ["followup-gatilho-retorno.v1"],
    }));
    const { admin, chamadas: calls } = dublarAdmin([...old, { ...ROW, id: "atual" }]);

    const summary = await drainEventLog(admin as never, { escopo: SCOPE });

    const reclamadas = calls
      .filter((c) => c.tabela === "event_log" && c.op === "update" && c.payload?.status === "processing")
      .map((c) => c.filtros.find(([, col]) => col === "id")?.[2]);
    expect(reclamadas).toEqual(["atual"]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(summary.retried).toBe(0);
  });

  it("marks `done` when the scope was the last one left", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "followup-gatilho-retorno.v1", status: "ok" }]);
    const { admin, chamadas: calls } = dublarAdmin([{ ...ROW, consumed_by: ["ai-sentiment.v1"] }]);

    await drainEventLog(admin as never, { escopo: SCOPE });

    expect(writeEnd(calls)[0]!.payload?.status).toBe("done");
  });

  it("Scoped handler failure does not count attempt or defer the event to the worker", async () => {
    dispatch.mockResolvedValue([
      { consumer_key: "followup-gatilho-retorno.v1", status: "error", detail: "timeout" },
    ]);
    const { admin, chamadas: calls } = dublarAdmin([ROW]);

    await drainEventLog(admin as never, { escopo: SCOPE });

    const [end] = writeEnd(calls);
    expect(end!.payload?.status).toBe("pending");
    expect(end!.payload).not.toHaveProperty("attempts");
    expect(end!.payload).not.toHaveProperty("next_attempt_at");
    expect(end!.payload?.consumed_by).toEqual([]);
  });

  it("without scope, the drain remains global: it sweeps orphans and does not filter organization", async () => {
    dispatch.mockResolvedValue([]);
    const { admin, chamadas: calls } = dublarAdmin([]);

    await drainEventLog(admin as never);

    const selects = calls.filter((c) => c.tabela === "event_log" && c.op === "select");
    expect(
      selects.some((c) => c.filtros.some(([t, col, v]) => t === "eq" && col === "status" && v === "processing")),
    ).toBe(true);
    expect(selects.some((c) => c.filtros.some(([, col]) => col === "organization_id"))).toBe(false);
  });
});

describe("dispatchEvent with soHandlers", () => {
  it("runs only the requested handlers; the others from the same event remain untouched", async () => {
    const real = await vi.importActual<typeof import("@/lib/event-log/dispatcher")>(
      "@/lib/event-log/dispatcher",
    );
    const ran: string[] = [];
    for (const key of ["escopado.v1", "outro.v1"]) {
      real.registerHandler({
        key,
        naOrgParada: "roda",
        events: ["teste.so_handlers"],
        async handle() {
          ran.push(key);
          return { consumer_key: key, status: "ok" };
        },
      });
    }

    const results = await real.dispatchEvent(
      { ...ROW, event_type: "teste.so_handlers" } as never,
      { orgParada: false, soHandlers: ["escopado.v1"] },
    );

    expect(ran).toEqual(["escopado.v1"]);
    expect(results.map((r) => r.consumer_key)).toEqual(["escopado.v1"]);
  });
});
