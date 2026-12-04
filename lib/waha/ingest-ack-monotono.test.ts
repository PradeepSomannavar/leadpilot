import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { FAILURE_PHRASES } from "@/lib/channels/frases-de-falha";
import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";
import { ackToStatus } from "@/lib/types/messaging";

interface Row {
  id: string;
  organization_id: string;
  external_id: string | null;
  status: string;
  ack?: number | null;
  delivered_at?: string | null;
  read_at?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  updated_at?: string | null;
  conversation_id?: string | null;
  contact_id?: string | null;
  sent_via?: string | null;
  [column: string]: unknown;
}

interface Emitted {
  p_event_type: string;
  p_organization_id: string;
  p_payload: { message_id: string; erro: { codigo: string } };
}

const ORG_A = "org-a";
const ORG_B = "org-b";
const EXTERNAL = "3EB0AAA";
const T1 = "2026-10-20T10:00:00.000Z";
const T2 = "2026-10-20T10:01:00.000Z";

function database(rows: Row[]) {
  const emittedItems: Emitted[] = [];

  class Query {
    private readonly filtros: Array<(l: Row) => boolean> = [];
    private valores: Record<string, unknown> | null = null;

    update(values: Record<string, unknown>) {
      this.valores = values;
      return this;
    }
    select(_columns?: string) {
      return this;
    }
    eq(columnLocal: string, value: unknown) {
      this.filtros.push((l) => l[columnLocal] === value);
      return this;
    }
    in(columnLocal2: string, valuesLocal: unknown[]) {
      this.filtros.push((l) => valuesLocal.includes(l[columnLocal2]));
      return this;
    }
    neq(columnLocal3: string, valueLocal: unknown) {
      this.filtros.push((l) => l[columnLocal3] !== valueLocal);
      return this;
    }
    is(columnLocal4: string, valueLocal2: null) {
      this.filtros.push((l) => (valueLocal2 === null ? l[columnLocal4] == null : l[columnLocal4] === valueLocal2));
      return this;
    }
    then(ok?: (r: unknown) => unknown, failure?: (e: unknown) => unknown): Promise<unknown> {
      const target = rows.filter((l) => this.filtros.every((f) => f(l)));
      if (this.valores) for (const l of target) Object.assign(l, this.valores);
      const result = { data: target.map((l) => ({ ...l })), error: null };
      return Promise.resolve(result).then(ok, failure);
    }
  }

  const admin = {
    from: (table: string) => {
      if (table !== "messages") throw new Error(`tabela inesperada no dublê: ${table}`);
      return new Query();
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "emit_event") emittedItems.push(args as unknown as Emitted);
      return { data: null, error: null };
    },
  };
  return { admin, emitidos: emittedItems };
}

const SESSION = { id: "sessao-1", organization_id: ORG_A, is_warmup_complete: true, warmup_started_at: null };

function notice(ack: number, id = EXTERNAL): WahaEnvelope {
  return { event: "message.ack", session: "default", payload: { id, ack } } as WahaEnvelope;
}

async function arriveNotice(
  admin: ReturnType<typeof database>["admin"],
  ack: number,
  sessionLocal: typeof SESSION = SESSION,
) {
  await dispatchWahaEvent(admin as never, sessionLocal as never, notice(ack), "req-ack");
}

function row(extra: Partial<Row> = {}): Row {
  return {
    id: "m1",
    organization_id: ORG_A,
    external_id: EXTERNAL,
    status: "sent",
    ack: 1,
    delivered_at: null,
    read_at: null,
    ...extra,
  };
}

describe("Positive acknowledgments never regress status (part 1)", () => {
  it("Read plus late ack 2 remains read with both timestamps unchanged", async () => {
    const queues = [row({ status: "read", ack: 3, delivered_at: T1, read_at: T2 })];
    const { admin } = database(queues);
    await arriveNotice(admin, 2);
    expect(queues[0]).toMatchObject({ status: "read", ack: 3, delivered_at: T1, read_at: T2 });
  });

  it("Delivered plus late ack 1 remains delivered", async () => {
    const queuesLocal = [row({ status: "delivered", ack: 2, delivered_at: T1 })];
    const { admin } = database(queuesLocal);
    await arriveNotice(admin, 1);
    expect(queuesLocal[0]).toMatchObject({ status: "delivered", ack: 2, delivered_at: T1 });
  });

  it("Delivered plus repeated ack 2 retains first delivery time", async () => {
    const queuesLocal2 = [row({ status: "delivered", ack: 2, delivered_at: T1 })];
    const { admin } = database(queuesLocal2);
    await arriveNotice(admin, 2);
    expect(queuesLocal2[0]?.delivered_at).toBe(T1);
  });

  it("Sent plus ack 1 advances to sent with recorded server acknowledgment", async () => {
    const queuesLocal3 = [row({ status: "sending", ack: null })];
    const { admin } = database(queuesLocal3);
    await arriveNotice(admin, 1);
    expect(queuesLocal3[0]).toMatchObject({ status: "sent", ack: 1 });
  });

  it("Pending ack 0 changes nothing", async () => {
    const queuesLocal4 = [row({ status: "sent", ack: 1 })];
    const { admin } = database(queuesLocal4);
    await arriveNotice(admin, 0);
    expect(queuesLocal4[0]).toMatchObject({ status: "sent", ack: 1 });
  });

  it("Read without earlier delivery stores both times at the SAME instant", async () => {
    const queuesLocal5 = [row({ status: "sending", ack: null, delivered_at: null, read_at: null })];
    const { admin } = database(queuesLocal5);
    await arriveNotice(admin, 3);
    expect(queuesLocal5[0]?.status).toBe("read");
    expect(queuesLocal5[0]?.delivered_at).not.toBeNull();
    expect(queuesLocal5[0]?.delivered_at).toBe(queuesLocal5[0]?.read_at);
  });

  it("Legacy delivery without timestamp gains one on ack 2", async () => {
    const queuesLocal6 = [row({ status: "sent", ack: 1, delivered_at: null })];
    const { admin } = database(queuesLocal6);
    await arriveNotice(admin, 2);
    expect(queuesLocal6[0]?.status).toBe("delivered");
    expect(typeof queuesLocal6[0]?.delivered_at).toBe("string");
  });
});

describe("Confirmed delivery recovers an earlier failure", () => {
  it.each(["send_timeout", "ack_error"])("%s + ack 2 and 3 → delivered and read", async (errorCode) => {
    const queuesLocal7 = [row({ status: "failed", ack: -1, error_code: errorCode })];
    const { admin } = database(queuesLocal7);
    await arriveNotice(admin, 2);
    expect(queuesLocal7[0]).toMatchObject({ status: "delivered", ack: 2, read_at: null });
    expect(queuesLocal7[0]?.delivered_at).toEqual(expect.any(String));
    const deliveredIn = queuesLocal7[0]?.delivered_at;
    await arriveNotice(admin, 3);
    expect(queuesLocal7[0]).toMatchObject({ status: "read", ack: 3, delivered_at: deliveredIn });
    expect(queuesLocal7[0]?.read_at).toEqual(expect.any(String));
  });

  it.each([0, 1])("failed + ack %s neither proves delivery nor recovers status", async (ack) => {
    const queuesLocal8 = [row({ status: "failed", ack: -1, error_code: "send_timeout" })];
    const { admin } = database(queuesLocal8);
    await arriveNotice(admin, ack);
    expect(queuesLocal8[0]).toMatchObject({ status: "failed", delivered_at: null, read_at: null });
  });

  it("Error, read confirmation and late error preserve device proof in either order", async () => {
    const queuesLocal9 = [row()];
    const { admin, emitidos: emittedItemsLocal } = database(queuesLocal9);
    await arriveNotice(admin, -1);
    expect(queuesLocal9[0]?.status).toBe("failed");
    expect(emittedItemsLocal).toHaveLength(1);

    await arriveNotice(admin, 3);
    expect(queuesLocal9[0]).toMatchObject({ status: "read", ack: 3 });
    const deliveredInLocal = queuesLocal9[0]?.delivered_at;
    const readIn = queuesLocal9[0]?.read_at;
    expect(deliveredInLocal).toEqual(expect.any(String));
    expect(readIn).toEqual(expect.any(String));

    await arriveNotice(admin, -1);
    expect(queuesLocal9[0]).toMatchObject({ status: "read", ack: 3, delivered_at: deliveredInLocal, read_at: readIn });
    expect(emittedItemsLocal).toHaveLength(1);
  });
});

describe("Error acknowledgment ack=-1 (part 2)", () => {
  it("Sent + ack -1 becomes failed/ack_error with wording and message.failed", async () => {
    const queuesLocal10 = [row({ status: "sent", ack: 1, conversation_id: "c1", contact_id: "k1", sent_via: "ai" })];
    const { admin, emitidos: emittedItemsLocal2 } = database(queuesLocal10);
    await arriveNotice(admin, -1);
    expect(queuesLocal10[0]).toMatchObject({
      status: "failed",
      ack: -1,
      error_code: "ack_error",
      error_message: FAILURE_PHRASES.ack_error,
    });
    expect(emittedItemsLocal2).toHaveLength(1);
    expect(emittedItemsLocal2[0]).toMatchObject({
      p_event_type: "message.failed",
      p_organization_id: ORG_A,
      p_payload: { message_id: "m1", erro: { codigo: "ack_error" } },
    });
  });

  it("Sending + ack -1 never returns to sending", async () => {
    const queuesLocal11 = [row({ status: "sending", ack: null })];
    const { admin } = database(queuesLocal11);
    await arriveNotice(admin, -1);
    expect(queuesLocal11[0]?.status).toBe("failed");
    expect(queuesLocal11[0]?.status).not.toBe("sending");
  });

  it("Delivered + ack -1 remains delivered without message.failed", async () => {
    const queuesLocal12 = [row({ status: "delivered", ack: 2, delivered_at: T1 })];
    const { admin, emitidos: emittedItemsLocal3 } = database(queuesLocal12);
    await arriveNotice(admin, -1);
    expect(queuesLocal12[0]).toMatchObject({ status: "delivered", ack: 2, delivered_at: T1 });
    expect(emittedItemsLocal3).toHaveLength(0);
  });

  it("Read + ack -1 remains read without events", async () => {
    const queuesLocal13 = [row({ status: "read", ack: 3, delivered_at: T1, read_at: T2 })];
    const { admin, emitidos: emittedItemsLocal4 } = database(queuesLocal13);
    await arriveNotice(admin, -1);
    expect(queuesLocal13[0]?.status).toBe("read");
    expect(emittedItemsLocal4).toHaveLength(0);
  });

  it("Existing send_timeout failure + ack -1 is neither rewritten nor reemitted", async () => {
    const queuesLocal14 = [row({ status: "failed", ack: null, error_code: "send_timeout" })];
    const { admin, emitidos: emittedItemsLocal5 } = database(queuesLocal14);
    await arriveNotice(admin, -1);
    expect(queuesLocal14[0]).toMatchObject({ status: "failed", error_code: "send_timeout" });
    expect(emittedItemsLocal5).toHaveLength(0);
  });
});

describe("ackToStatus (part 1)", () => {
  it("-1 and 0 never change status or invent sending", () => {
    expect(ackToStatus(-1)).toBeNull();
    expect(ackToStatus(-7)).toBeNull();
    expect(ackToStatus(0)).toBeNull();
    expect(ackToStatus(null)).toBeNull();
    expect(ackToStatus(undefined)).toBeNull();
  });

  it("1 means server, 2 device, 3 and 4 read/listened", () => {
    expect(ackToStatus(1)).toBe("sent");
    expect(ackToStatus(2)).toBe("delivered");
    expect(ackToStatus(3)).toBe("read");
    expect(ackToStatus(4)).toBe("read");
  });
});

describe("Organization isolation (part 1)", () => {
  it("The same external_id in two organizations never lets A's ack touch B", async () => {
    const queuesLocal15 = [
      row({ id: "da-a", organization_id: ORG_A, status: "sent", ack: 1 }),
      row({ id: "da-b", organization_id: ORG_B, status: "sent", ack: 1 }),
    ];
    const { admin } = database(queuesLocal15);
    await arriveNotice(admin, 2);
    expect(queuesLocal15.find((f) => f.id === "da-a")).toMatchObject({ status: "delivered" });
    expect(queuesLocal15.find((f) => f.id === "da-b")).toMatchObject({ status: "sent", ack: 1, delivered_at: null });
  });

  it("Organization A's ack -1 never marks B's message failed", async () => {
    const queuesLocal16 = [
      row({ id: "da-a", organization_id: ORG_A, status: "sent", ack: 1 }),
      row({ id: "da-b", organization_id: ORG_B, status: "sent", ack: 1 }),
    ];
    const { admin, emitidos: emittedItemsLocal6 } = database(queuesLocal16);
    await arriveNotice(admin, -1);
    expect(queuesLocal16.find((f) => f.id === "da-a")?.status).toBe("failed");
    expect(queuesLocal16.find((f) => f.id === "da-b")?.status).toBe("sent");
    expect(emittedItemsLocal6.map((e) => e.p_payload.message_id)).toEqual(["da-a"]);
  });
});
