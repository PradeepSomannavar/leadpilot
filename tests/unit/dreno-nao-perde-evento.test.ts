import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: {} }));

const handlers = vi.fn();
const dispatch = vi.fn();
vi.mock("@/lib/event-log/dispatcher", () => ({
  getRegisteredHandlers: () => handlers(),
  dispatchEvent: (row: unknown) => dispatch(row),
}));

import { TECHNICAL_DETAIL, AI_DID_NOT_RESPOND } from "@/lib/event-log/dead-letter-event-notice";
import { drainEventLog } from "@/lib/event-log/drain";

interface Call {
  tabela: string;
  op: string;
  payload?: Record<string, unknown>;
  filtros: Array<[string, string, unknown]>;
}

function dublarAdmin(
  rows: Array<Record<string, unknown>>,
  noticeOpen:
    | Record<string, unknown>
    | null
    | ((calls: Call[]) => Record<string, unknown> | null) = null,

  presos: Array<Record<string, unknown>> = [],
) {
  const calls: Call[] = [];

  function chain(table: string) {
    const record: Call = { tabela: table, op: "select", filtros: [] };
    let isUpdateComplaint = false;
    let isClaim = false;

    const self: Record<string, unknown> = {
      select: () => {


        if (record.op === "select") calls.push(record);
        return self;
      },
      update: (payload: Record<string, unknown>) => {
        record.op = "update";
        record.payload = payload;
        calls.push(record);
        isUpdateComplaint = payload.attempts !== undefined && payload.last_error !== undefined;
        isClaim = payload.status === "processing";
        return self;
      },
      eq: (c: string, v: unknown) => {
        record.filtros.push(["eq", c, v]);
        return self;
      },
      neq: (c: string, v: unknown) => {
        record.filtros.push(["neq", c, v]);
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
      insert: (payload: Record<string, unknown>) => {
        record.op = "insert";
        record.payload = payload;
        calls.push(record);
        return self;
      },
      order: () => self,
      limit: () => self,
      maybeSingle: () => self,
      then: (resolve: (r: unknown) => void) => {
        if (record.op === "insert") {
          resolve({ error: null });
          return;
        }
        if (record.op === "update") {
          const id = record.filtros.find(([type, col]) => type === "eq" && col === "id")?.[2];
          resolve({ data: isClaim || isUpdateComplaint ? [{ id: id ?? "e1" }] : [{ id: "e1" }] });
          return;
        }
        if (table === "agent_inbox_items") {
          resolve({
            data: typeof noticeOpen === "function" ? noticeOpen(calls) : noticeOpen,
            error: null,
          });
          return;
        }
        const askPresos = record.filtros.some(
          ([type, col, val]) => type === "eq" && col === "status" && val === "processing",
        );
        resolve({ data: askPresos ? presos : rows, error: null });
      },
    };
    return self;
  }

  return { admin: { from: (t: string) => chain(t) }, chamadas: calls };
}

const ROW = {
  id: "e1",
  organization_id: "org-1",
  event_type: "knowledge_source.updated",
  entity_kind: "ai_knowledge_source",
  entity_id: "ks-1",
  payload: {},
  metadata: {},
  consumed_by: [],
  attempts: 0,
  created_at: new Date().toISOString(),
};

beforeEach(() => {
  handlers.mockReset();
  dispatch.mockReset();
  handlers.mockReturnValue([{ key: "k", events: ["knowledge_source.updated"] }]);
});

describe("drainEventLog — trapped event returns to the queue, and the return counts", () => {
  const STUCK = { id: "p1", organization_id: "org-1", event_type: "knowledge_source.updated", attempts: 0 };

  function complaints(calls: Call[]) {
    return calls.filter(
      (c) =>
        c.tabela === "event_log" &&
        c.op === "update" &&
        c.payload?.attempts !== undefined &&
        c.filtros.some(([type, col, val]) => type === "eq" && col === "status" && val === "processing"),
    );
  }

  it("looks for old `processing` with time window, and returns it to `pending`", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "ok" }]);
    const { admin, chamadas: calls } = dublarAdmin([], null, [STUCK]);

    await drainEventLog(admin as never);

    const search = calls.find(
      (c) =>
        c.tabela === "event_log" &&
        c.op === "select" &&
        c.filtros.some(([type, col, val]) => type === "eq" && col === "status" && val === "processing"),
    );
    expect(search, "nada procura evento preso em processing").toBeDefined();


    expect(
      search!.filtros.some(([type, col]) => type === "lt" && col === "updated_at"),
      "reclamou sem janela de tempo — trocaria evento parado por efeito em dobro",
    ).toBe(true);
    const [returns] = complaints(calls);
    expect(returns, "nada devolve o evento preso").toBeDefined();
    expect(returns!.payload?.status).toBe("pending");
    expect(returns!.filtros).toContainEqual(["eq", "id", "p1"]);
  });

  it("the lap COUNTS as an attempt — and the FIRST lap is ready for the same tick", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "ok" }]);
    const { admin, chamadas: calls } = dublarAdmin([], null, [STUCK]);

    await drainEventLog(admin as never);

    const [returns] = complaints(calls);
    expect(returns!.payload?.attempts, "voltou para a fila com as tentativas intactas").toBe(1);
    expect(String(returns!.payload?.last_error)).toMatch(/attempt didn't come back within 10 min \(process killed\?\)/);
    expect(
      returns!.payload?.next_attempt_at,
      "primeira volta com backoff: o órfão de deploy passaria a esperar, e a espera é o defeito do caso 9",
    ).toBeNull();
  });

  it("from the SECOND round onwards the backoff enters — it is what breaks the loop of the poisoned event", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "ok" }]);
    const { admin, chamadas: calls } = dublarAdmin([], null, [{ ...STUCK, attempts: 1 }]);

    await drainEventLog(admin as never);

    const [returns] = complaints(calls);
    expect(returns!.payload?.attempts).toBe(2);
    expect(returns!.payload?.next_attempt_at, "segunda volta sem backoff").toBeTruthy();
    expect(
      new Date(String(returns!.payload?.next_attempt_at)).getTime(),
      "o backoff da segunda volta é 2^2 = 4 min",
    ).toBeGreaterThan(Date.now() + 60_000);
  });

  it("on the fifth lap the event dies and notifies the Central — same as the fifth failure", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "ok" }]);
    const { admin, chamadas: calls } = dublarAdmin([], null, [{ ...STUCK, attempts: 4 }]);

    const summary = await drainEventLog(admin as never);

    const [returns] = complaints(calls);
    expect(returns!.payload?.status).toBe("dead");
    expect(returns!.payload?.attempts).toBe(5);
    expect(returns!.payload?.next_attempt_at).toBeNull();
    expect(summary.dead).toBe(1);
    const notice = calls.find((c) => c.op === "insert" && c.tabela === "agent_inbox_items");
    expect(notice, "evento envenenado morreu sem abrir aviso na Central").toBeDefined();
    expect(notice!.payload).toMatchObject({ organization_id: "org-1", kind: "event_dead" });
    expect(String(notice!.payload?.body)).toContain("attempt didn't come back within 10 min (process killed?)");
  });

  it("the complaint happens BEFORE the selection, otherwise the returned event would only run on the next tick", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "ok" }]);
    const { admin, chamadas: calls } = dublarAdmin([], null, [STUCK]);

    await drainEventLog(admin as never);

    const iReclama = calls.findIndex((c) => c.op === "update" && c.payload?.status === "pending");
    const iSeleciona = calls.findIndex(
      (c) => c.op === "select" && c.filtros.some(([type, col, val]) => type === "eq" && col === "status" && val === "pending"),
    );
    expect(iReclama).toBeGreaterThanOrEqual(0);
    expect(iSeleciona).toBeGreaterThan(iReclama);
  });

  it("scanning turned off on a tick does not leave the prisoner out of the queue forever (#3693)", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "ok" }]);

    function searchOfProcessing(calls: Call[]) {
      return calls.filter(
        (c) =>
          c.tabela === "event_log" &&
          c.op === "select" &&
          c.filtros.some(([type, col, val]) => type === "eq" && col === "status" && val === "processing"),
      );
    }

    const withoutScan = dublarAdmin([], null, [STUCK]);
    const summary = await drainEventLog(withoutScan.admin as never, { varrerPresos: false });

    expect(
      searchOfProcessing(withoutScan.chamadas),
      "o tick que pulou a varredura consultou `processing` mesmo assim",
    ).toHaveLength(0);
    expect(complaints(withoutScan.chamadas)).toHaveLength(0);
    expect(summary.dead).toBe(0);



    const after = dublarAdmin([], null, [STUCK]);
    await drainEventLog(after.admin as never);

    const [returns] = complaints(after.chamadas);
    expect(returns, "o preso nunca mais foi procurado depois de um tick sem varredura").toBeDefined();
    expect(returns!.filtros).toContainEqual(["eq", "id", "p1"]);
  });

  it("no stuck event, nothing is claimed (control)", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "ok" }]);
    const { admin, chamadas: calls } = dublarAdmin([]);

    await drainEventLog(admin as never);

    expect(complaints(calls)).toHaveLength(0);
  });
});

describe("drainEventLog — the reason a `skipped` survives the line", () => {
  it("writes the skip detail to last_error, without changing the outcome", async () => {
    dispatch.mockResolvedValue([
      { consumer_key: "rag-indexer.v1", status: "skipped", detail: "conversas_tem_pipeline_proprio" },
    ]);
    const { admin, chamadas: calls } = dublarAdmin([ROW]);

    const summary = await drainEventLog(admin as never);

    expect(summary.done, "skipped continua contando como concluído").toBe(1);
    const end = calls.filter((c) => c.op === "update" && c.payload?.status === "done").pop();
    expect(end, "o evento não foi concluído").toBeDefined();
    expect(String(end!.payload?.last_error)).toContain("conversas_tem_pipeline_proprio");
  });

  it("skip SEM detail does not invent last_error (control)", async () => {


    dispatch.mockResolvedValue([{ consumer_key: "k", status: "skipped" }]);
    const { admin, chamadas: calls } = dublarAdmin([ROW]);

    await drainEventLog(admin as never);

    const end = calls.filter((c) => c.op === "update" && c.payload?.status === "done").pop();
    expect(end!.payload).not.toHaveProperty("last_error");
  });
});

describe("drainEventLog — dead event opens warning in Central", () => {
  const MORIBUNDO = { ...ROW, attempts: 4 };

  function notices(calls: Call[]) {
    return calls.filter((c) => c.op === "insert" && c.tabela === "agent_inbox_items");
  }

  it("in the attempt that kills, insert `event_dead` with the reason and organization", async () => {
    dispatch.mockResolvedValue([
      { consumer_key: "media-derive.v1", status: "error", detail: "transcription_401" },
    ]);
    const { admin, chamadas: calls } = dublarAdmin([MORIBUNDO]);

    const summary = await drainEventLog(admin as never);

    expect(summary.dead, "o evento não foi dado como morto").toBe(1);
    const [notice] = notices(calls);
    expect(notice, "evento morreu sem abrir aviso na Central").toBeDefined();
    expect(notice!.payload).toMatchObject({
      organization_id: "org-1",
      kind: "event_dead",
      severity: "critical",
    });
    expect(String(notice!.payload?.body)).toContain("transcription_401");

    expect(String(notice!.payload?.title)).not.toContain(MORIBUNDO.event_type);
    expect(String(notice!.payload?.body)).toContain(MORIBUNDO.event_type);


    const body = String(notice!.payload?.body);
    expect(body.indexOf(TECHNICAL_DETAIL), "o corpo sem o rótulo de detalhe técnico").toBeGreaterThan(0);
    expect(body.slice(body.indexOf(TECHNICAL_DETAIL))).toContain(MORIBUNDO.event_type);
    expect(String(notice!.payload?.body)).not.toMatch(/reprocess/i);
    expect(String(notice!.payload?.body)).toContain("once the cause is fixed, mark it as resolved to be notified again.");
    expect(notice!.payload).not.toHaveProperty("ref_kind");
  });

  it("failure that will still try again does not warn (control)", async () => {


    dispatch.mockResolvedValue([{ consumer_key: "k", status: "error", detail: "timeout" }]);
    const { admin, chamadas: calls } = dublarAdmin([{ ...ROW, attempts: 0 }]);

    const summary = await drainEventLog(admin as never);

    expect(summary.failed).toBe(1);
    expect(summary.dead).toBe(0);
    expect(notices(calls), "avisou antes de o evento morrer").toHaveLength(0);
  });

  it("with warning of the same kind already opened, do not open another", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "error", detail: "boom" }]);
    const { admin, chamadas: calls } = dublarAdmin([MORIBUNDO], { id: "aviso-1" });

    await drainEventLog(admin as never);

    expect(notices(calls), "Central inundada é Central que ninguém abre").toHaveLength(0);
  });

  it("the open warning of the AI that has stopped responding DOES NOT silence that of other processing", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "media-derive.v1", status: "error", detail: "timeout" }]);
    const onlyNoticeOfIaOpen = (feitas: Call[]) => {
      const query = [...feitas]
        .reverse()
        .find((c) => c.tabela === "agent_inbox_items" && c.op === "select");
      const deletesIa = query?.filtros.some(
        ([op, column, value]) => op === "neq" && column === "title" && value === AI_DID_NOT_RESPOND.titulo,
      );
      return deletesIa ? null : { id: "aviso-da-ia" };
    };
    const { admin, chamadas: calls } = dublarAdmin([MORIBUNDO], onlyNoticeOfIaOpen);

    await drainEventLog(admin as never);

    const [notice] = notices(calls);
    expect(notice, "o aviso aberto da IA engoliu a morte de outro processamento").toBeDefined();

    expect(String(notice!.payload?.title)).not.toContain(MORIBUNDO.event_type);
    expect(String(notice!.payload?.body)).toContain(MORIBUNDO.event_type);
    expect(String(notice!.payload?.body)).toContain("While this warning is open, other automatic tasks that stop trying don't open a new warning (an AI that stops replying to a customer opens its own):");
  });

  it("a thousand dead events in the same round open ONE warning, not a thousand", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "error", detail: "boom" }]);
    const thousand = Array.from({ length: 1000 }, (_, i) => ({ ...MORIBUNDO, id: `e${i}` }));
    const { admin, chamadas: calls } = dublarAdmin(thousand, (feitas) =>
      feitas.some((c) => c.op === "insert" && c.tabela === "agent_inbox_items") ? { id: "aviso-1" } : null,
    );

    const summary = await drainEventLog(admin as never, { limit: 1000 });

    expect(summary.dead, "o dublê não matou os mil").toBe(1000);
    expect(notices(calls), "Central inundada é Central que ninguém abre").toHaveLength(1);
  });

  it("INSERT refusal does not knock down the drain", async () => {
    dispatch.mockResolvedValue([{ consumer_key: "k", status: "error", detail: "boom" }]);
    const { admin } = dublarAdmin([MORIBUNDO]);
    const original = admin.from;
    admin.from = (t: string) => {
      const c = original(t) as Record<string, unknown>;
      if (t === "agent_inbox_items") {
        const insert = c.insert as (p: unknown) => unknown;
        c.insert = (p: unknown) => {
          insert(p);
          return { then: (r: (x: unknown) => void) => r({ error: { message: "23514" } }) };
        };
      }
      return c as never;
    };

    const summary = await drainEventLog(admin as never);

    expect(summary.dead, "aviso recusado derrubou o dreno").toBe(1);
  });
});
