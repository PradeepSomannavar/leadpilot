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
  op: "select" | "update" | "insert";
  colunas?: string;
  dados?: Record<string, unknown>;
  filtros: Array<[string, unknown]>;
  ordem?: string;
  limite?: number;
}

function columnsOf(call: Call): string[] {
  return (call.colunas ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
}

interface Body {
  payload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  created_at?: string;
}

function dublarAdmin(options: {

  lote?: Array<Record<string, unknown>>;

  corpos?: Record<string, Body>;
  orgs?: Array<{ id: string; status: string | null }>;

  claimPerdido?: boolean;
}) {
  const calls: Call[] = [];

  const responder = (record: Call) => {
    if (record.op === "insert") return { data: null, error: null };
    if (record.op === "update") {
      const isClaim = record.dados?.status === "processing";
      if (!isClaim) return { data: [{ id: "tocado" }], error: null };
      if (options.claimPerdido) return { data: [], error: null };
      const id = record.filtros.find(([c]) => c === "id")?.[1] as string;
      const body = options.corpos?.[id] ?? { payload: {}, metadata: {} };


      const ofQueue = (options.lote ?? []).find((l) => l.id === id) ?? {};
      return {
        data: [
          {
            id,
            consumed_by: ofQueue.consumed_by ?? [],
            attempts: ofQueue.attempts ?? 0,
            payload: body.payload,
            metadata: body.metadata,
            created_at: body.created_at ?? new Date().toISOString(),
          },
        ],
        error: null,
      };
    }
    if (record.tabela === "organizations") return { data: options.orgs ?? [], error: null };
    const askPresos = record.filtros.some(([c, v]) => c === "status" && v === "processing");
    if (askPresos) return { data: [], error: null };
    return { data: options.lote ?? [], error: null };
  };

  function chain(table: string) {
    const record: Call = { tabela: table, op: "select", filtros: [] };
    const self: Record<string, unknown> = {
      select: (cols?: string) => {
        record.colunas = cols ?? "*";

        if (record.op === "select") calls.push(record);
        return self;
      },
      update: (data: Record<string, unknown>) => {
        record.op = "update";
        record.dados = data;
        calls.push(record);
        return self;
      },
      insert: () => {
        record.op = "insert";
        calls.push(record);
        return self;
      },
      eq: (c: string, v: unknown) => {
        record.filtros.push([c, v]);
        return self;
      },
      neq: () => self,
      lt: () => self,
      or: () => self,
      in: () => self,
      order: (col: string) => {
        record.ordem = col;
        return self;
      },
      limit: (n: number) => {
        record.limite = n;
        return self;
      },
      maybeSingle: () => self,
      then: (resolve: (r: unknown) => void) => {
        resolve(responder(record));
      },
    };
    return self;
  }

  return { admin: { from: (t: string) => chain(t) }, chamadas: calls };
}

function scan(calls: Call[]): Call {
  const found = calls.find(
    (c) =>
      c.tabela === "event_log" &&
      c.op === "select" &&
      c.filtros.some(([field, value]) => field === "status" && value === "pending"),
  );
  if (!found) throw new Error("o dreno não varreu a fila");
  return found;
}

function claims(calls: Call[]): Call[] {
  return calls.filter(
    (c) => c.tabela === "event_log" && c.op === "update" && c.dados?.status === "processing",
  );
}

function lastUpdateOfEvent(calls: Call[]): Call {
  const updates = calls.filter(
    (c) => c.tabela === "event_log" && c.op === "update" && c.dados?.status !== "processing",
  );
  const last = updates[updates.length - 1];
  if (!last) throw new Error("o dreno não fechou o estado do evento");
  return last;
}

const ROW_OF_QUEUE = {
  id: "e1",
  organization_id: "org-1",
  event_type: "knowledge_source.updated",
  entity_kind: "ai_knowledge_source",
  entity_id: "ks-1",
  consumed_by: [],
  attempts: 0,
};

const BODY: Body = {
  payload: { source_id: "ks-1", operacao: "reindexar" },
  metadata: { enfileirado_por: "tela" },
};

beforeEach(() => {
  handlers.mockReset();
  dispatch.mockReset();
  handlers.mockReturnValue([{ key: "k", events: ["knowledge_source.updated"] }]);
  dispatch.mockResolvedValue([{ consumer_key: "k", status: "ok" }]);
});

describe("event_log scan — the body of only the processed item (#3878)", () => {
  it("the batch requests minimum columns and the claim is the one requesting payload/metadata", async () => {
    const { admin, chamadas: calls } = dublarAdmin({ lote: [ROW_OF_QUEUE], corpos: { e1: BODY } });

    await drainEventLog(admin as never);

    const batch = columnsOf(scan(calls));
    expect(batch, "a varredura ainda pede o corpo do evento").not.toContain("payload");
    expect(batch, "a varredura ainda pede o corpo do evento").not.toContain("metadata");
    expect(batch, "a varredura ainda pede created_at de 50 linhas").not.toContain("created_at");
    for (const column of ["id", "organization_id", "event_type", "consumed_by", "attempts"]) {
      expect(batch, `a varredura perdeu ${column}`).toContain(column);
    }

    const [claim] = claims(calls);
    expect(claim, "o dreno não reclamou a linha").toBeDefined();
    const doClaim = columnsOf(claim!);
    for (const column of ["payload", "metadata", "created_at", "consumed_by", "attempts"]) {
      expect(doClaim, `o claim não traz ${column} — o handler ficaria sem o corpo`).toContain(
        column,
      );
    }
  });

  it("the handler receives the body that came from the claim, not an empty shell", async () => {
    const { admin } = dublarAdmin({ lote: [ROW_OF_QUEUE], corpos: { e1: BODY } });

    const summary = await drainEventLog(admin as never);

    expect(dispatch).toHaveBeenCalledTimes(1);
    const [rowLocal] = dispatch.mock.calls[0]!;
    expect(rowLocal).toMatchObject({
      id: "e1",
      payload: BODY.payload,
      metadata: BODY.metadata,
      event_type: "knowledge_source.updated",
    });
    expect(summary.done).toBe(1);
    expect(summary.failed).toBe(0);
  });

  it("empty queue does not do extra reading: one scan, zero claim", async () => {
    const { admin, chamadas: calls } = dublarAdmin({ lote: [], corpos: {} });

    const summary = await drainEventLog(admin as never);

    expect(summary.scanned).toBe(0);


    const readings = calls.filter((c) => c.tabela === "event_log" && c.op === "select");
    expect(readings).toHaveLength(2);
    expect(readings.some((c) => !c.colunas)).toBe(false);
    expect(claims(calls)).toHaveLength(0);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("error in the item does not leave it stuck in processing: returns to pending with backoff", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "error", detail: "boom" }]);
    const { admin, chamadas: calls } = dublarAdmin({ lote: [ROW_OF_QUEUE], corpos: { e1: BODY } });

    await drainEventLog(admin as never);

    const end = lastUpdateOfEvent(calls);
    expect(end.dados?.status).toBe("pending");
    expect(end.dados?.attempts).toBe(1);
    expect(end.dados?.next_attempt_at, "sem backoff o evento volta no próximo tique").toBeTruthy();
  });

  it("At the ceiling of attempts, the error continues to kill the event as before", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "error", detail: "boom" }]);
    const { admin, chamadas: calls } = dublarAdmin({
      lote: [{ ...ROW_OF_QUEUE, attempts: 4 }],
      corpos: { e1: BODY },
    });

    await drainEventLog(admin as never);

    const end = lastUpdateOfEvent(calls);
    expect(end.dados?.status).toBe("dead");
    expect(end.dados?.attempts).toBe(5);
  });

  it("whoever loses the claim does not process and does not receive a body", async () => {
    const { admin, chamadas: calls } = dublarAdmin({
      lote: [ROW_OF_QUEUE],
      corpos: { e1: BODY },
      claimPerdido: true,
    });

    const summary = await drainEventLog(admin as never);

    expect(dispatch).not.toHaveBeenCalled();
    expect(summary.scanned).toBe(1);
    expect(summary.done).toBe(0);


    const [claim] = claims(calls);
    expect(claim!.filtros).toContainEqual(["status", "pending"]);

    expect(
      calls.filter(
        (c) => c.tabela === "event_log" && c.op === "update" && c.dados?.status !== "processing",
      ),
    ).toHaveLength(0);
  });

  it("stopped organization continues to reach the handler, and the event closes", async () => {
    const { admin } = dublarAdmin({
      lote: [ROW_OF_QUEUE],
      corpos: { e1: BODY },
      orgs: [{ id: "org-1", status: "suspensa" }],
    });

    await drainEventLog(admin as never);

    const [, options] = dispatch.mock.calls[0]!;
    expect(options).toMatchObject({ orgParada: true });
  });

  it("queue order and limit do not change", async () => {
    const { admin, chamadas: calls } = dublarAdmin({ lote: [], corpos: {} });

    await drainEventLog(admin as never);

    const batch = scan(calls);
    expect(batch.ordem).toBe("created_at");
    expect(batch.limite).toBe(50);
  });
});
