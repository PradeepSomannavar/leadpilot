import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ops: { tabela: string; op: string; payload?: unknown }[] = [];

let rowConversation: Record<string, unknown> = { provider_conversation_id: null };
let rpcAnswer: Record<string, unknown> = {
  fn_upsert_wa_contact: "contact-1",
  fn_upsert_wa_conversation: "conv-1",
};
let insertError: { code?: string; message: string } | null = null;

let conversationExisting: { id: string; contact_id: string } | null = null;

let errorOfThread: { code?: string; message: string } | null = null;

let messageRecorded: Record<string, unknown> | null = null;
let stampOfConversation: string | null = null;
let dispatchOrder = false;
let errorOfResume: { message: string } | null = null;


function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  let home = true;
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "maybeSingle" || prop === "single") {
          if (table === "conversations" && op === "select") {
            return async () =>
              payload === "last_inbound_at"
                ? { data: { last_inbound_at: stampOfConversation }, error: null }
                : { data: errorOfThread ? null : conversationExisting, error: errorOfThread };
          }
          if (table === "messages" && op === "select") {
            return async () => ({ data: errorOfResume ? null : messageRecorded, error: errorOfResume });
          }
          if (table === "event_log" && op === "select") {
            return async () => ({ data: dispatchOrder ? { id: "evento-1" } : null, error: null });
          }
          if (table === "contacts" && op === "select") {
            return async () => ({ data: null, error: null });
          }
          return async () =>
            insertError ? { data: null, error: insertError } : { data: { id: "msg-1" }, error: null };
        }
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => {
            if (table === "conversations" && op === "update" && home && payload) {
              Object.assign(rowConversation, payload as Record<string, unknown>);
            }
            return ok({ data: home ? [{ id: "row-1" }] : [], error: null });
          };
        }
        return (...args: unknown[]) => {
          if (prop === "eq" || prop === "neq") {
            const [column, value] = args as [string, unknown];
            const current = table === "conversations" ? rowConversation[column] : undefined;
            if (column === "provider_conversation_id") {


              if (current === null || current === undefined) home = false;
              else if (prop === "eq" ? current !== value : current === value) home = false;
            }
          }
          if (["update", "eq", "neq", "not", "is"].includes(String(prop))) {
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
  rpc: async (name: string, args: unknown) => {
    ops.push({ tabela: "rpc", op: name, payload: args });
    const v = rpcAnswer[name];
    return v === null ? { data: null, error: { message: "falhou" } } : { data: v, error: null };
  },
  from: (table: string) => ({
    select: (columns: string) => chain(table, "select", columns),
    insert: (payload: unknown) => chain(table, "insert", payload),
    update: (payload: unknown) => chain(table, "update", payload),
  }),
} as never;

vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<typeof import("@/lib/channels/zernio/credentials")>()),

  resolveZernioCreds: vi.fn(),
}));

import { resolveZernioCreds } from "@/lib/channels/zernio/credentials";
import { ingestZernioInbound, waIdentityFrom } from "@/lib/channels/zernio/ingest";
import { verifyZernioSignature } from "@/lib/channels/zernio/webhook";
import { acceptsInboundWebhook, handleInboundWebhook } from "@/lib/channels/inbound";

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
    sender: { phoneNumber: "+595991733685", name: "Marcelo" },
    sentAt: "2026-08-08T01:00:00.000Z",
    ...msg,
  },
});

const ENTRY = { organizationId: "org-1", channelSessionId: "sess-1" };

beforeEach(() => {
  ops.length = 0;
  rowConversation = { provider_conversation_id: null };
  conversationExisting = null;
  errorOfThread = null;
  messageRecorded = null;
  stampOfConversation = null;
  dispatchOrder = false;
  errorOfResume = null;
  insertError = null;
  rpcAnswer = { fn_upsert_wa_contact: "contact-1", fn_upsert_wa_conversation: "conv-1" };
});

describe("identity → wa_identity", () => {
  it("phone becomes phone:, the same vocabulary as the channel via QR", () => {
    expect(
      waIdentityFrom({ phone: "+595991733685", bsuid: null, username: null, displayName: null, anchor: { kind: "phone", value: "+595991733685" } }),
    ).toBe("phone:+595991733685");
  });

  it("BSUID becomes lid: — same NATURE of id, so it is the SAME contact on both channels", () => {

    expect(
      waIdentityFrom({ phone: null, bsuid: "BS_1", username: null, displayName: null, anchor: { kind: "bsuid", value: "BS_1" } }),
    ).toBe("lid:BS_1");
  });

  it("without anchor returns null", () => {
    expect(
      waIdentityFrom({ phone: null, bsuid: null, username: "@x", displayName: null, anchor: null }),
    ).toBeNull();
  });
});

describe("what intake RECORDS", () => {
  it("writes the provider thread — this is the reason this module exists", async () => {
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(r.status).toBe("ingested");


    expect(rowConversation.provider_conversation_id).toBe("6a76a2dc4b8fe115e5f6c300");
  });

  it("writes the thread even when the column is NULL — the case for EVERY new conversation", async () => {


    rowConversation = { provider_conversation_id: null };
  conversationExisting = null;
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(rowConversation.provider_conversation_id).toBe("6a76a2dc4b8fe115e5f6c300");
  });

  it("updates the thread when the provider opens a NEW one for the same contact", async () => {
    rowConversation = { provider_conversation_id: "thread-antiga" };
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(rowConversation.provider_conversation_id).toBe("6a76a2dc4b8fe115e5f6c300");
  });

  it("the message enters as inbound with wamid as external_id", async () => {
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    const ins = ops.find((o) => o.tabela === "messages" && o.op === "insert");
    expect(ins?.payload).toMatchObject({
      organization_id: "org-1",
      conversation_id: "conv-1",
      external_id: "wamid.ABC",
      direction: "inbound",
      type: "text",
      body: "hola",
    });
  });

  it("anchors the CTWA click from the inbound message, without confusing the ad's source_id", async () => {
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: eventLocal({ referral: { source_type: "ad", source_id: "ad-123", ctwa_clid: "click-456" } }),
    });
    const ins = ops.find((o) => o.tabela === "messages" && o.op === "insert")?.payload as Record<string, unknown>;
    expect(ins.metadata).toMatchObject({
      meta_ctwa_message_v1: { platform: "meta_ads", source_type: "ad", ctwa_clid: "click-456" },
    });

    ops.length = 0;
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: eventLocal({ referral: { source_type: "ad", source_id: "ad-123" } }),
    });
    const onlyAd = ops.find((o) => o.tabela === "messages" && o.op === "insert")?.payload as Record<string, unknown>;
    expect(onlyAd.metadata).not.toHaveProperty("meta_ctwa_message_v1");
  });

  it("attachment defines the type and the url is in the metadata, not in the body", async () => {
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: eventLocal({ attachments: [{ type: "image", url: "https://z/media/1" }] }),
    });
    const ins = ops.find((o) => o.tabela === "messages" && o.op === "insert")?.payload as Record<string, unknown>;
    expect(ins.type).toBe("image");

    expect(ins.metadata).toEqual({ provider_attachments: [{ type: "image", url: "https://z/media/1" }] });
  });

  it("records the PHONE even when the anchor is the opaque id", async () => {
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: eventLocal({ sender: { phoneNumber: "+595991733685", businessScopedUserId: "PY.853", name: "M" } }),
    });
    const up = ops.find((o) => o.tabela === "contacts" && o.op === "update");
    expect(up?.payload).toEqual({ phone_number: "+595991733685" });

    const rpc = ops.find((o) => o.op === "fn_upsert_wa_contact");
    expect((rpc?.payload as Record<string, unknown>).p_lid).toBe("PY.853");
    expect((rpc?.payload as Record<string, unknown>).p_phone).toBe("+595991733685");
  });

  it("reuse the channel's RPC via QR for the contact — the race is already resolved there", async () => {
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    const rpc = ops.find((o) => o.op === "fn_upsert_wa_contact");
    expect(rpc?.payload).toMatchObject({ p_org: "org-1", p_kind: "phone", p_phone: "+595991733685" });
  });
});

describe("the WhatsApp pin — the coordinates come in the webhook itself", () => {
  const pinWebhook = (location: Record<string, unknown>, text = "📍 Location", id = "wamid.PINO") => ({
    ...eventLocal({ text: text, platformMessageId: id }),
    metadata: { location },
  });
  const pinWithoutCoordinates = () => eventLocal({ text: "📍 Location", platformMessageId: "wamid.PINO" });
  const callsToProvider = (f: { mock: { calls: unknown[][] } }) =>
    f.mock.calls.filter(([u]) => String(u).includes("z.test")).length;
  const pediuNewSearch = () =>
    ops.find(
      (o) => o.op === "emit_event" && (o.payload as { p_event_type?: string }).p_event_type === "message.location_retry_requested",
    )?.payload as Record<string, unknown> | undefined;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(resolveZernioCreds).mockResolvedValue({
      accountId: "acc_1", apiKey: "k", baseUrl: "https://z.test/api", source: "session",
    });
  });

  afterEach(() => {
    vi.mocked(resolveZernioCreds).mockReset();
  });

  it("⭐ records location type, map link and webhook coordinates — without any calls to the provider", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: pinWebhook({ latitude: -23.561414, longitude: -46.655881 }),
    });

    expect(callsToProvider(f), "a ingestão perguntou ao provedor o que o webhook já trouxe").toBe(0);
    const ins = ops.find((o) => o.tabela === "messages" && o.op === "insert")?.payload as Record<string, unknown>;
    expect(ins.type).toBe("location");
    expect(ins.body).toBe("📍 https://maps.google.com/?q=-23.561414,-46.655881");
    expect(ins.metadata).toEqual({ location: { latitude: -23.561414, longitude: -46.655881 } });

    expect(pediuNewSearch()).toBeUndefined();
  });

  it("place with name ('📍 Praça…'): name and address of the webhook enter the body", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: pinWebhook(
        { latitude: -23.55, longitude: -46.63, name: "Praça da Matriz", address: "Centro, São Paulo, SP" },
        "📍 Praça da Matriz",
        "wamid.PRACA",
      ),
    });
    const ins = ops.find((o) => o.tabela === "messages" && o.op === "insert")?.payload as Record<string, unknown>;
    expect(ins.type).toBe("location");
    expect(ins.body).toBe("📍 Praça da Matriz — Centro, São Paulo, SP — https://maps.google.com/?q=-23.55,-46.63");
  });

  it("⭐ webhook WITHOUT coordinates: no call to the provider within the request — the search goes to later", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: pinWithoutCoordinates() });

    expect(r.status).toBe("ingested");
    expect(callsToProvider(f), "a busca do pino segurou a resposta ao provedor").toBe(0);
    const ins = ops.find((o) => o.tabela === "messages" && o.op === "insert")?.payload as Record<string, unknown>;
    expect(ins).toMatchObject({ type: "text", body: "📍 Location", metadata: {} });
    expect(pediuNewSearch()).toMatchObject({
      p_event_type: "message.location_retry_requested",
      p_entity_id: "msg-1",
      p_organization_id: "org-1",
      p_payload: { message_id: "msg-1", account_id: "acc_1", provider_conversation_id: "6a76a2dc4b8fe115e5f6c300" },
    });
  });

  it("text that only STARTS with the pin continues as text (the API decides later)", async () => {
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: eventLocal({ text: "📍 minha casa é a do portão azul", platformMessageId: "wamid.TXT" }),
    });
    const ins = ops.find((o) => o.tabela === "messages" && o.op === "insert")?.payload as Record<string, unknown>;
    expect(ins).toMatchObject({ type: "text", body: "📍 minha casa é a do portão azul" });
  });

  it("the same request for a new search in the conversation path ALREADY associated with the thread", async () => {
    conversationExisting = { id: "conv-existente", contact_id: "contact-1" };
    const f = vi.spyOn(globalThis, "fetch");
    await ingestZernioInbound(admin, { ...ENTRY, payload: pinWithoutCoordinates() });
    expect(f).not.toHaveBeenCalled();
    expect(pediuNewSearch()).toMatchObject({ p_payload: { message_id: "msg-1", external_id: "wamid.PINO" } });
  });

  it("Ordinary text does not consult the API — nor does it request a new search", async () => {
    const f = vi.spyOn(globalThis, "fetch");
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(f).not.toHaveBeenCalled();
    expect(pediuNewSearch()).toBeUndefined();
  });
});

describe("what intake REFUSES", () => {
  const refusal = async (payload: unknown, reason: string) => {
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload });
    expect(r.status).toBe("ignored");
    expect(r.reason).toBe(reason);
    expect(ops.some((o) => o.tabela === "messages")).toBe(false);
  };

  it("another platform on the same account", () =>
    refusal(eventLocal({ platform: "instagram" }), "evento_sem_interesse"));

  it("no usable identity — creating anonymous contact would make the next message become a second contact", () =>
    refusal(eventLocal({ sender: { whatsappUsername: "@x" } }), "sem_identidade_utilizavel"));
});

describe("THREAD is proof of identity", () => {
  it("conversation already associated with the thread REUSE the contact — do not create a second one", async () => {
    conversationExisting = { id: "conv-existente", contact_id: "contato-existente" };
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });

    expect(r.conversationId).toBe("conv-existente");

    expect(ops.some((o) => o.op === "fn_upsert_wa_contact")).toBe(false);
    expect(ops.some((o) => o.op === "fn_upsert_wa_conversation")).toBe(false);
  });

  it("the message enters the conversation found by the thread", async () => {
    conversationExisting = { id: "conv-existente", contact_id: "contato-existente" };
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    const ins = ops.find((o) => o.tabela === "messages" && o.op === "insert")
      ?.payload as Record<string, unknown>;
    expect(ins.conversation_id).toBe("conv-existente");
    expect(ins.contact_id).toBe("contato-existente");
  });

  it("no conversation for the thread, it falls back to the normal path and CREATES", async () => {
    conversationExisting = null;
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(ops.some((o) => o.op === "fn_upsert_wa_contact")).toBe(true);
  });
});

describe("sending made OUTSIDE the CRM appears in the history", () => {
  it("outgoing message enters as outbound", async () => {


    const r = await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: {
        ...eventLocal({ direction: "outgoing" }),
        event: "message.sent",
        conversation: { participantId: "595991733685", participantName: "Client" },
      },
    });
    expect(r.status).toBe("ingested");
    const ins = ops.find((o) => o.tabela === "messages" && o.op === "insert")
      ?.payload as Record<string, unknown>;
    expect(ins.direction).toBe("outbound");
    expect(ins.status).toBe("sent");
  });

  it("the echo of OUR sending becomes a duplicate, not a repeated line", async () => {

    insertError = { code: "23505", message: "duplicate key" };
    const r = await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: {
        ...eventLocal({ direction: "outgoing" }),
        event: "message.sent",
        conversation: { participantId: "595991733685" },
      },
    });
    expect(r.status).toBe("duplicate");
  });
});

describe("click on ad", () => {
  it("the referral in metadata marks the contact as coming from the ad (first touch)", async () => {

    const r = await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: {
        ...eventLocal(),
        metadata: {
          referral: { ctwa_clid: "ARAkZ_sintetico", source_id: "1202", source_type: "ad", headline: "FRETE GRÁTIS" },
        },
      },
    });
    expect(r.status).toBe("ingested");
    const estampa = ops.find((o) => o.tabela === "rpc" && o.op === "fn_estampar_atribuicao_de_anuncio");
    expect(estampa?.payload).toMatchObject({
      p_org: "org-1",
      p_platform: "meta_ads",
      p_metadata: { ad_source_id: "ARAkZ_sintetico", ad_id: "1202", ad_title: "FRETE GRÁTIS" },
    });
  });
});

describe("delivery outcome", () => {
  const statusEvt = (event: string, extra: Record<string, unknown> = {}) => ({
    ...eventLocal({ direction: "outgoing" }),
    event,
    conversation: { participantId: "595991733685" },
    ...extra,
  });

  it("delivered UPDATE, not insert — otherwise there would be one line per transition", async () => {
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: statusEvt("message.delivered") });
    expect(r.reason).toBe("status_delivered");
    expect(ops.some((o) => o.tabela === "messages" && o.op === "insert")).toBe(false);
    const up = ops.find((o) => o.tabela === "messages" && o.op === "update");
    expect(up?.payload).toMatchObject({ status: "delivered" });
  });

  it("failed records the reason — this is what the operator reads to know what to do", async () => {
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: statusEvt("message.failed", {
        error: { code: 131047, title: "Re-engagement message", explanation: "Janela fechada." },
      }),
    });
    const up = ops.find((o) => o.tabela === "messages" && o.op === "update");
    expect(String((up?.payload as Record<string, unknown>).error_message)).toContain("131047");
  });

  it("delivered stamps delivered_at with the WhatsApp time, once", async () => {
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: statusEvt("message.delivered", { statusAt: "2026-09-24T16:10:35.000Z" }),
    });
    const stamp = ops.find(
      (o) => o.tabela === "messages" && o.op === "update" && (o.payload as Record<string, unknown>)?.delivered_at,
    );
    expect(stamp?.payload).toEqual({ delivered_at: "2026-09-24T16:10:35.000Z" });
    expect(ops.some((o) => o.tabela === "messages" && o.op === "update.is" && o.payload === "delivered_at")).toBe(true);
    expect(ops.some((o) => (o.payload as Record<string, unknown> | undefined)?.read_at)).toBe(false);
  });

  it("read stamps read_at — and delivered_at, if delivery was never stamped", async () => {
    await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: statusEvt("message.read", { statusAt: "2026-09-24T14:24:23.000Z" }),
    });
    const carimbos = ops
      .filter((o) => o.tabela === "messages" && o.op === "update" && !("status" in ((o.payload as object) ?? {})))
      .map((o) => o.payload);
    expect(carimbos).toEqual([
      { delivered_at: "2026-09-24T14:24:23.000Z" },
      { read_at: "2026-09-24T14:24:23.000Z" },
    ]);
    const guards = ops.filter((o) => o.tabela === "messages" && o.op === "update.is").map((o) => o.payload);
    expect(guards).toEqual(["delivered_at", "read_at"]);
  });

  it("DO NOT downgrade: a late delivered does not undo a read", async () => {

    await ingestZernioInbound(admin, { ...ENTRY, payload: statusEvt("message.delivered") });
    const notRebaixa = ops.find(
      (o) => o.tabela === "messages" && o.op === "update.not" && o.payload === "status",
    );
    expect(notRebaixa, "falta o guard que impede rebaixar de read para delivered").toBeTruthy();
  });
});

describe("idempotence", () => {
  it("redelivery of the SAME event returns duplicate, not error", async () => {


    insertError = { code: "23505", message: "duplicate key" };
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(r.status).toBe("duplicate");
  });

  it("another writing error LANCE — then redelivery is what we want", async () => {
    insertError = { code: "42501", message: "permission denied" };
    await expect(
      ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() }),
    ).rejects.toThrow(/zernio_ingest_insert_failed/);
  });
});

describe("bank failure does not become `ignored`", () => {


  it("contact RPC failed: throws", async () => {
    rpcAnswer.fn_upsert_wa_contact = null;
    await expect(ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() })).rejects.toThrow(
      /zernio_contact_upsert_failed/,
    );
  });

  it("conversation RPC failed: launch", async () => {
    rpcAnswer.fn_upsert_wa_conversation = null;
    await expect(ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() })).rejects.toThrow(
      /zernio_conversation_upsert_failed/,
    );
  });

  it("reading by thread failed: launches before creating contact", async () => {
    errorOfThread = { code: "57014", message: "canceling statement due to statement timeout" };
    await expect(ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() })).rejects.toThrow(
      /zernio_thread_lookup_failed/,
    );
    expect(ops.some((o) => o.op === "fn_upsert_wa_contact"), "falha de leitura virou contato novo").toBe(false);
  });

  it("control: two conversations on the same thread are not bank failure, and the anchor resolves", async () => {
    errorOfThread = { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" };
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(r.status).toBe("ingested");
  });

  it("control: RPC without error and without id follows `ignored` — it is absence, not failure", async () => {
    delete rpcAnswer.fn_upsert_wa_contact;
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(r).toEqual({ status: "ignored", reason: "contato_nao_resolvido" });
  });
});

describe("reprocessing resumes the recorded message without the effects", () => {
  const SENT_AT = "2026-08-08T01:00:00.000Z";
  const emitidos = (type: string) =>
    ops.filter((o) => o.op === "emit_event" && (o.payload as { p_event_type?: string }).p_event_type === type);
  const carimbos = () => ops.filter((o) => o.op === "fn_mark_conversation_message");
  const DISPATCH = "ai_agent.dispatch_requested";

  beforeEach(() => {
    insertError = { code: "23505", message: "duplicate key" };
    messageRecorded = {
      id: "msg-gravada",
      conversation_id: "conv-1",
      contact_id: "contact-1",
      direction: "inbound",
      sent_at: SENT_AT,
    };
  });

  it("⭐ died shortly after INSERT: stamp once, dispatch once, with the message that already exists", async () => {
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal(), retomada: true });

    expect(r).toEqual({ status: "duplicate", conversationId: "conv-1", reason: "efeitos_retomados" });
    expect(carimbos()).toHaveLength(1);
    expect((carimbos()[0]!.payload as { p_at: string }).p_at).toBe(SENT_AT);
    expect(emitidos(DISPATCH)).toHaveLength(1);
    expect((emitidos(DISPATCH)[0]!.payload as { p_entity_id: string }).p_entity_id).toBe("msg-gravada");
  });

  it("⭐ died after the postmark: the unread item does not add up again, and the order is sent out", async () => {
    stampOfConversation = SENT_AT;
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal(), retomada: true });
    expect(carimbos()).toHaveLength(0);
    expect(emitidos(DISPATCH)).toHaveLength(1);
  });

  it("⭐ the order has already been issued: nothing runs, and there is no second round", async () => {
    dispatchOrder = true;
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal(), retomada: true });
    expect(r).toEqual({ status: "duplicate", conversationId: "conv-1" });
    expect(carimbos()).toHaveLength(0);
    expect(emitidos(DISPATCH)).toHaveLength(0);
  });

  it("It is also valid in the path of the conversation already associated with the thread", async () => {
    conversationExisting = { id: "conv-1", contact_id: "contact-1" };
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal(), retomada: true });
    expect(r.reason).toBe("efeitos_retomados");
    expect(emitidos(DISPATCH)).toHaveLength(1);
  });

  it("⭐ live entry does not resume: effects of the first delivery may be ongoing", async () => {
    const r = await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    expect(r).toEqual({ status: "duplicate", conversationId: "conv-1" });
    expect(carimbos()).toHaveLength(0);
    expect(emitidos(DISPATCH)).toHaveLength(0);
  });

  it("duplicate output is not resumed: it is the echo of our sending", async () => {
    messageRecorded = { ...messageRecorded, direction: "outbound" };
    const r = await ingestZernioInbound(admin, {
      ...ENTRY,
      payload: {
        ...eventLocal({ direction: "outgoing" }),
        event: "message.sent",
        conversation: { participantId: "+595991733685" },
      },
      retomada: true,
    });
    expect(r.reason).toBeUndefined();
    expect(carimbos()).toHaveLength(0);
  });

  it("reading that fails launches: the line is pending for the next round", async () => {
    errorOfResume = { message: "canceling statement due to statement timeout" };
    await expect(ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal(), retomada: true })).rejects.toThrow(
      /zernio_retomada_failed/,
    );
  });
});

describe("the entrance to the sea — what the route calls", () => {
  const SECRET = "segredo-longo-o-suficiente";
  const body = JSON.stringify(eventLocal());
  const firma = createHmac("sha256", SECRET).update(body).digest("hex");
  const headers = (v: string | null) => new Headers(v ? { "x-zernio-signature": v } : {});
  const session = { id: "sess-1", organization_id: "org-1", provider: "zernio" };

  it("accept the channel you receive here and reject the others", () => {
    expect(acceptsInboundWebhook("zernio")).toBe(true);
    expect(acceptsInboundWebhook("waha")).toBe(false);
    expect(acceptsInboundWebhook("meta_cloud")).toBe(false);
  });

  it("valid signature ingests", async () => {
    const r = await handleInboundWebhook(admin, {
      session: session,
      rawBody: body,
      headers: headers(firma),
      secret: SECRET,
    });
    expect(r.ok).toBe(true);
  });

  it("invalid signature DO NOT ingest", async () => {
    const r = await handleInboundWebhook(admin, {
      session: session,
      rawBody: body,
      headers: headers("deadbeef"),
      secret: SECRET,
    });
    expect(r).toMatchObject({ ok: false, code: "unauthorized" });
    expect(ops.some((o) => o.tabela === "messages")).toBe(false);
  });

  it("NO usable secret does not process — fail-closed, without neighbor exception", async () => {


    for (const s of [null, "curto"]) {
      const r = await handleInboundWebhook(admin, {
        session: session,
        rawBody: body,
        headers: headers(firma),
        secret: s,
      });
      expect(r).toMatchObject({ ok: false, code: "unauthorized" });
    }
    expect(ops.some((o) => o.tabela === "messages")).toBe(false);
  });

  it("channel that does not receive via this route returns provider_mismatch", async () => {
    const r = await handleInboundWebhook(admin, {
      session: { ...session, provider: "waha" },
      rawBody: body,
      headers: headers(firma),
      secret: SECRET,
    });
    expect(r).toMatchObject({ ok: false, code: "provider_mismatch" });
  });

  it("invalid json with valid signature returns invalid_json, not 500", async () => {
    const raw = "{nao é json";
    const f = createHmac("sha256", SECRET).update(raw).digest("hex");
    const r = await handleInboundWebhook(admin, {
      session: session,
      rawBody: raw,
      headers: headers(f),
      secret: SECRET,
    });
    expect(r).toMatchObject({ ok: false, code: "invalid_json" });
  });

  it("the signature covers the BODY — tampering with the payload invalidates", () => {
    expect(verifyZernioSignature(body + " ", firma, SECRET)).toBe(false);
  });
});

describe("the stamp of the conversation — the missing link", () => {
  it("mark the conversation with the message that arrived", async () => {
    ops.length = 0;
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    const stamp = ops.find((o) => o.op === "fn_mark_conversation_message");
    expect(stamp, "a conversa não foi carimbada").toBeTruthy();
    expect(stamp?.payload).toMatchObject({ p_direction: "inbound" });
  });

  it("uses the PROVIDER time, not the webhook arrival time", async () => {


    ops.length = 0;
    await ingestZernioInbound(admin, { ...ENTRY, payload: eventLocal() });
    const stamp = ops.find((o) => o.op === "fn_mark_conversation_message");
    expect((stamp?.payload as { p_at?: string })?.p_at).toBe("2026-08-08T01:00:00.000Z");
  });

  it("output also stamps — sending made outside the CRM account", async () => {
    ops.length = 0;
    await ingestZernioInbound(admin, {
      ...ENTRY,


      payload: {
        ...eventLocal({ direction: "outgoing" }),
        event: "message.sent",
        conversation: { participantId: "+595991733685" },
      },
    });
    const stamp = ops.find((o) => o.op === "fn_mark_conversation_message");
    expect(stamp?.payload).toMatchObject({ p_direction: "outbound" });
  });
});
