import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: {} }));

const admin = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin() }));

import { runRoutingWorker } from "@/lib/routing/worker";

interface Call {
  tabela: string;
  op: "select" | "update";
  colunas?: string;
  dados?: Record<string, unknown>;
  filtros: Array<[string, unknown]>;
  limite?: number;
}

function columnsOf(call: Call): string[] {
  return (call.colunas ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
}

const CONVERSATION = "11111111-1111-4111-8111-111111111111";

function dublarAdmin(options: {

  lote?: Array<Record<string, unknown>>;

  corpos?: Record<string, { payload: Record<string, unknown>; metadata: Record<string, unknown> }>;

  claimPerdido?: boolean;
}) {
  const calls: Call[] = [];

  function responder(record: Call) {
    if (record.op === "update") {
      const isClaim = record.dados?.status === "processing";
      if (!isClaim) return { data: null, error: null };
      if (options.claimPerdido) return { data: null, error: null };
      const id = record.filtros.find(([c]) => c === "id")?.[1] as string;
      const body = options.corpos?.[id] ?? { payload: {}, metadata: {} };
      return {
        data: {
          id,
          updated_at: new Date().toISOString(),
          payload: body.payload,
          metadata: body.metadata,
        },
        error: null,
      };
    }
    if (record.tabela === "event_log") {
      const askPresos = record.filtros.some(([c, v]) => c === "status" && v === "processing");
      if (askPresos) return { data: [], error: null };
      return { data: options.lote ?? [], error: null };
    }
    if (record.tabela === "conversations") {
      return {
        data: {
          id: CONVERSATION,
          organization_id: "org-1",
          contact_id: "contato-1",
          channel_session_id: null,
          assigned_to_user_id: null,
          status: "open",
          metadata: {},
          last_inbound_at: null,
          sector_id: null,
        },
        error: null,
      };
    }
    if (record.tabela === "organizations") return { data: { settings: {} }, error: null };

    return { data: null, error: null };
  }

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
      eq: (c: string, v: unknown) => {
        record.filtros.push([c, v]);
        return self;
      },
      lte: () => self,
      or: () => self,
      in: () => self,
      order: () => self,
      limit: (n: number) => {
        record.limite = n;
        return self;
      },
      maybeSingle: () => self,
      single: () => self,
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
  if (!found) throw new Error("o worker não varreu a fila de roteamento");
  return found;
}

function claims(calls: Call[]): Call[] {
  return calls.filter(
    (c) => c.tabela === "event_log" && c.op === "update" && c.dados?.status === "processing",
  );
}

function closing(calls: Call[]): Call {
  const updates = calls.filter(
    (c) => c.tabela === "event_log" && c.op === "update" && c.dados?.status !== "processing",
  );
  const last = updates[updates.length - 1];
  if (!last) throw new Error("o worker não fechou o estado do evento");
  return last;
}

const IN_QUEUE = {
  id: "e1",
  organization_id: "org-1",
  consumed_by: [],
  attempts: 0,
};

const BODY = {
  payload: { organization_id: "org-1", conversation_id: CONVERSATION },
  metadata: { enfileirado_por: "trigger" },
};

beforeEach(() => {
  admin.mockReset();
});

describe("routing scan — the claim body only (#3878)", () => {
  it("the batch requests minimum columns and the claim is the one requesting payload/metadata", async () => {
    const double = dublarAdmin({ lote: [IN_QUEUE], corpos: { e1: BODY } });
    admin.mockReturnValue(double.admin);

    await runRoutingWorker({ now: new Date() });

    const batch = columnsOf(scan(double.chamadas));
    expect(batch, "a varredura ainda pede o corpo do evento").not.toContain("payload");
    expect(batch, "a varredura ainda pede o corpo do evento").not.toContain("metadata");
    for (const column of ["id", "organization_id", "consumed_by", "attempts"]) {
      expect(batch, `a varredura perdeu ${column}`).toContain(column);
    }

    const [claim] = claims(double.chamadas);
    expect(claim, "o worker não reclamou a linha").toBeDefined();
    const doClaim = columnsOf(claim!);
    for (const column of ["payload", "metadata"]) {
      expect(
        doClaim,
        `o claim não traz ${column} — o worker ficaria sem saber qual conversa rotear`,
      ).toContain(column);
    }
  });

  it("with the body coming from the claim, the event routes as before", async () => {
    const double = dublarAdmin({ lote: [IN_QUEUE], corpos: { e1: BODY } });
    admin.mockReturnValue(double.admin);

    const summary = await runRoutingWorker({ now: new Date() });

    expect(summary.outcomes.skipped_manual).toBe(1);
    expect(summary.outcomes.skipped_invalid_payload).toBe(0);
    expect(double.chamadas.some((c) => c.tabela === "conversations")).toBe(true);

    const end = closing(double.chamadas);
    expect(end.dados?.status).toBe("done");


    expect(end.dados?.metadata).toMatchObject({
      enfileirado_por: "trigger",
      outcome: "skipped_manual",
    });
  });

  it("whoever loses the claim does not process and does not read the conversation", async () => {
    const double = dublarAdmin({ lote: [IN_QUEUE], corpos: { e1: BODY }, claimPerdido: true });
    admin.mockReturnValue(double.admin);

    const summary = await runRoutingWorker({ now: new Date() });

    expect(summary.batch_size).toBe(0);
    expect(double.chamadas.some((c) => c.tabela === "conversations")).toBe(false);
    expect(
      double.chamadas.filter(
        (c) => c.tabela === "event_log" && c.op === "update" && c.dados?.status !== "processing",
      ),
    ).toHaveLength(0);
  });

  it("the claim remains atomic: it only takes `pending`, and the event organization", async () => {
    const double = dublarAdmin({ lote: [IN_QUEUE], corpos: { e1: BODY } });
    admin.mockReturnValue(double.admin);

    await runRoutingWorker({ now: new Date() });

    const [claim] = claims(double.chamadas);
    expect(claim!.filtros).toContainEqual(["status", "pending"]);
    expect(claim!.filtros).toContainEqual(["id", "e1"]);
    expect(claim!.filtros).toContainEqual(["organization_id", "org-1"]);
  });

  it("empty queue does not make claims or read conversations", async () => {
    const double = dublarAdmin({ lote: [], corpos: {} });
    admin.mockReturnValue(double.admin);

    const summary = await runRoutingWorker({ now: new Date() });

    expect(summary.batch_size).toBe(0);
    expect(claims(double.chamadas)).toHaveLength(0);
    expect(double.chamadas.filter((c) => c.tabela !== "event_log")).toHaveLength(0);
  });

  it("event already consumed by this worker is not claimed nor paid body", async () => {
    const double = dublarAdmin({
      lote: [{ ...IN_QUEUE, consumed_by: ["worker.routing.v1"] }],
      corpos: { e1: BODY },
    });
    admin.mockReturnValue(double.admin);

    const summary = await runRoutingWorker({ now: new Date() });

    expect(summary.batch_size).toBe(0);
    expect(claims(double.chamadas)).toHaveLength(0);
  });
});
