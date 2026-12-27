import { beforeEach, describe, expect, it, vi } from "vitest";

const ops: { tabela: string; op: string; payload?: unknown }[] = [];
let order: string[];
let emittedItems: Array<Record<string, unknown>>;
let record: { id: string; phone_number: string | null };
let conversationExisting: { id: string; contact_id: string } | null;
let contactOfUpsert: string;

const PHONE = "+5541991234567";

function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  const filters: [string, unknown][] = [];
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "maybeSingle" || prop === "single") {
          if (table === "conversations" && op === "select") {
            return async () => ({ data: conversationExisting, error: null });
          }
          if (table === "contacts" && op === "select") {
            return async () => ({ data: null, error: null });
          }
          return async () => ({ data: { id: "msg-1" }, error: null });
        }
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => {
            if (table === "contacts" && op === "update") {
              const matched = filters.every(([key, value]) => {
                const [typeLocal, column] = key.split(":");
                if (column === "phone_number") {
                  return typeLocal === "is" ? record.phone_number === null : record.phone_number === value;
                }
                if (column === "id") return record.id === value;
                return true;
              });
              order.push("update:contacts");
              if (!matched) return ok({ data: [], error: null });
              Object.assign(record, payload as Record<string, unknown>);
              return ok({ data: [{ id: record.id }], error: null });
            }
            return ok({ data: [{ id: "row-1" }], error: null });
          };
        }
        return (...args: unknown[]) => {
          if (["eq", "is", "neq", "not"].includes(String(prop))) {
            filters.push([`${String(prop)}:${String(args[0])}`, args[1]]);
          }
          if (["update", "insert", "eq", "is", "neq", "not", "select"].includes(String(prop))) {
            ops.push({ tabela: table, op: `${op}.${String(prop)}`, payload: args[0] });
          }
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  ops.push({ tabela: table, op, payload });
  return proxy;
}

const admin = {
  rpc: async (nameLocal: string, args: Record<string, unknown>) => {
    if (nameLocal === "emit_event") {
      if (args.p_event_type === "contact.phone_added") order.push("emit:contact.phone_added");
      emittedItems.push(args);
      return { data: "evt-1", error: null };
    }
    if (nameLocal === "fn_upsert_wa_contact") return { data: contactOfUpsert, error: null };
    if (nameLocal === "fn_upsert_wa_conversation") return { data: "conv-1", error: null };
    return { data: null, error: null };
  },
  from: (tableLocal: string) => ({
    select: () => chain(tableLocal, "select"),
    insert: (payload: unknown) => chain(tableLocal, "insert", payload),
    update: (payload: unknown) => chain(tableLocal, "update", payload),
  }),
} as never;

vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<typeof import("@/lib/channels/zernio/credentials")>()),
  resolveZernioCreds: vi.fn(),
}));

import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { ingestZernioInbound } from "@/lib/channels/zernio/ingest";

const eventLocal = (msg: Record<string, unknown> = {}) => ({
  id: "evt_1",
  event: "message.received",
  account: { id: "acc_1" },
  message: {
    id: "m_1",
    conversationId: "6a76a2dc4b8fe115e5f6c300",
    platform: "whatsapp",
    platformMessageId: "wamid.ABC",
    direction: "incoming",
    text: "hola",
    attachments: [],
    sender: { phoneNumber: PHONE, name: "Marcelo" },
    sentAt: "2026-08-08T01:00:00.000Z",
    ...msg,
  },
});

const ENTRY = { organizationId: "org-1", channelSessionId: "sess-1" };

const won = () => emittedItems.filter((e) => e.p_event_type === "contact.phone_added");

beforeEach(() => {
  ops.length = 0;
  order = [];
  emittedItems = [];
  record = { id: "contact-1", phone_number: null };
  conversationExisting = null;
  contactOfUpsert = "contact-1";
});

describe("Ingestion — the conversation ALREADY EXISTS and the thread identifies the person", () => {
  beforeEach(() => {
    conversationExisting = { id: "conv-1", contact_id: "contact-1" };
  });

  it("An EMPTY record gaining a number emits `contact.phone_added` ONCE", async () => {
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(r.status).toBe("ingested");
    expect(won()).toHaveLength(1);
    expect(won()[0]).toMatchObject({
      p_event_type: "contact.phone_added",
      p_entity_kind: "contact",
      p_entity_id: "contact-1",
      p_organization_id: "org-1",
      p_payload: { phone_number: canonicalPhoneBR(PHONE) },
    });
    expect(record.phone_number).toBe(canonicalPhoneBR(PHONE));
  });

  it("Emits AFTER writing because the rule reads the record to decide", async () => {
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(order.indexOf("update:contacts")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("update:contacts")).toBeLessThan(order.indexOf("emit:contact.phone_added"));
  });

  it("A record ALREADY holding a number does NOT emit — no new information was gained", async () => {
    record = { id: "contact-1", phone_number: "+5541999990000" };
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(r.status).toBe("ingested");
    expect(won()).toHaveLength(0);
  });

  it("CONTROL: an event without a payload phone gains neither number nor event", async () => {
    const withoutNumber = eventLocal({ sender: { phoneNumber: null, name: "Marcelo" } });
    await ingestZernioInbound(admin, { ...ENTRY, payload: withoutNumber });
    expect(won()).toHaveLength(0);
  });
});

describe("Ingestion — contact resolved by `fn_upsert_wa_contact` upsert", () => {
  beforeEach(() => {
    contactOfUpsert = "contact-2";
    record = { id: "contact-2", phone_number: null };
  });

  it("When RPC did not fill the number and UPDATE completes it, emits with the upsert contact", async () => {
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(r.status).toBe("ingested");
    expect(won()).toHaveLength(1);
    expect(won()[0]).toMatchObject({
      p_entity_id: "contact-2",
      p_organization_id: "org-1",
      p_payload: { phone_number: canonicalPhoneBR(PHONE) },
    });
  });

  it("A record already holding a number does NOT emit, including when RPC filled it in SQL", async () => {
    record = { id: "contact-2", phone_number: canonicalPhoneBR(PHONE) };
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(won()).toHaveLength(0);
  });
});
