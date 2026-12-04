import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type * as NextServer from "next/server";
import type * as EntradaAceita from "@/lib/channels/entrada-aceita";

const SESSION = {
  id: "sess-1",
  organization_id: "org-1",
  provider: "zernio",
  display_name: "Store",
  phone_number: "+5531999990000",
  webhook_secret_encrypted: "\\xabcd",
  archived_at: null,
};
const SECRET = "segredo-longo-o-suficiente";

const fileClosed: { status: string; erro?: string | null; validSignature: boolean | null }[] = [];
const ingeridos: unknown[] = [];

vi.mock("@/lib/supabase/admin", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq"]) chain[m] = () => chain;
  chain.maybeSingle = async () => ({ data: { zernio_account_id: "6a3572a15f7d1751ab117832" }, error: null });
  return { createAdminClient: () => ({ from: () => chain }) };
});

vi.mock("@/lib/channels/archived", () => ({
  ARCHIVED_AT: "archived_at",
  queryTolerantToMissingArchived: async () => ({ data: SESSION, error: null }),
}));

vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: async () => SECRET }));

vi.mock("@/lib/channels/arquivo-de-webhook", () => ({
  openWebhookArchive: async () => "arquivo-1",
  closeWebhookArchive: async (_a: unknown, id: unknown, outcome: (typeof fileClosed)[number]) => {
    fileClosed.push(outcome);
  },
}));

vi.mock("@/lib/channels/zernio/ingest", () => ({
  ingestZernioInbound: async (_a: unknown, input: unknown) => {
    ingeridos.push(input);
    return { status: "ingested", reason: "mensagem" };
  },
  applyZernioEdit: async () => "aplicada",
}));



const after = vi.hoisted(() => ({ tarefas: [] as Array<() => Promise<unknown>> }));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof NextServer>()),
  after: (task: () => Promise<unknown>) => {
    after.tarefas.push(task);
  },
}));
vi.mock("@/lib/channels/entrada-aceita", async (orig) => ({
  ...(await orig<typeof EntradaAceita>()),
  acceptInbound: async () => true,
}));

import { readZernioEnvelope } from "@/lib/channels/zernio/envelope";
import { parseZernioInbound } from "@/lib/channels/zernio/webhook";
import { POST } from "@/app/api/v1/webhooks/channel/[token]/route";


const REAL = {
  id: "evt_1",
  event: "message.received",
  account: { id: "6a3572a15f7d1751ab117832" },
  message: {
    id: "m_1",
    conversationId: "6a76a2dc4b8fe115e5f6c300",
    platform: "whatsapp",
    platformMessageId: "wamid.ABC",
    direction: "incoming",
    text: "hola",
    attachments: [{ type: "image", url: "https://api.exemplo.invalid/m/1" }],
    sender: { phoneNumber: "+595991733685", name: "Marcelo", businessScopedUserId: "PY.138367" },
    sentAt: "2026-08-08T01:00:00.000Z",
    isRead: false,
  },
};

const order = (body: unknown) => {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return {
    text: async () => raw,
    headers: new Headers({
      "x-zernio-signature": createHmac("sha256", SECRET).update(raw, "utf8").digest("hex"),
    }),
  } as never;
};
const ctx = { params: Promise.resolve({ token: "token-de-teste" }) } as never;

describe("the actual payload goes through integer", () => {
  it("accepts the measured event and returns the SAME object that `JSON.parse` returned", () => {
    const r = readZernioEnvelope(JSON.stringify(REAL));
    expect(r.ok).toBe(true);
    expect(r.ok && r.envelope).toEqual(REAL);
  });

  it("the parser produces the SAME result with and without the schema in between", () => {
    const r = readZernioEnvelope(JSON.stringify(REAL));
    expect(r.ok && parseZernioInbound(r.envelope)).toEqual(parseZernioInbound(REAL));
  });

  it("field that no one cataloged passes intact", () => {
    const withNovelty = {
      ...REAL,
      campoDoFuturo: [1, 2],
      message: { ...REAL.message, quotedMessageId: "wamid.X", reactions: [{ emoji: "👍" }] },
    };
    const r = readZernioEnvelope(JSON.stringify(withNovelty));
    expect(r.ok).toBe(true);
    expect(r.ok && r.envelope).toEqual(withNovelty);
  });

  it("crooked `attachments` does NOT drop the message — the reader already handles any shape", () => {

    for (const attachments of [null, "nem é lista", {}, [1, 2], [{ semUrl: true }]]) {
      const r = readZernioEnvelope(JSON.stringify({ ...REAL, message: { ...REAL.message, attachments } }));
      expect(r.ok, `attachments=${JSON.stringify(attachments)} foi recusado`).toBe(true);
    }
  });

  it("message WITHOUT attachment no one gets through — most of them", () => {
    const { attachments: out, ...withoutAttachment } = REAL.message;
    expect(readZernioEnvelope(JSON.stringify({ ...REAL, message: withoutAttachment })).ok).toBe(true);
  });

  it("`error.code` arrives as a NUMBER in the real payload, and keeps arriving", () => {
    const r = readZernioEnvelope(
      JSON.stringify({ event: "message.failed", message: REAL.message, error: { code: 131047, title: "x" } }),
    );
    expect(r.ok).toBe(true);
  });

  it("warning event, without any `message`, passes", () => {
    const r = readZernioEnvelope(
      JSON.stringify({ event: "whatsapp.number.suspended", reason: "pagamento", number: { reason: "kyc" } }),
    );
    expect(r.ok).toBe(true);
  });

  it("`null` is absence, not error", () => {
    expect(readZernioEnvelope(JSON.stringify({ event: "x", message: null, account: null })).ok).toBe(true);
  });
});

describe("the payload outside the contract is rejected, and the field is named", () => {
  const refusal = (body: unknown): string[] => {
    const r = readZernioEnvelope(JSON.stringify(body));
    if (r.ok) throw new Error("o schema ACEITOU um payload que devia recusar");
    expect(r.motivo).toBe("contrato_violado");
    return [...r.campos].sort();
  };

  it("numeric `conversationId` — the field that made the message vanish", () => {
    expect(refusal({ ...REAL, message: { ...REAL.message, conversationId: 12345 } })).toEqual([
      "message.conversationId",
    ]);
  });

  it("without the contract, that same payload became 200 `evento_sem_interesse`", () => {


    expect(parseZernioInbound({ ...REAL, message: { ...REAL.message, conversationId: 12345 } })).toBeNull();
  });

  it("`phoneNumber` from the sender with the wrong type — becomes an orphan contact", () => {
    expect(refusal({ ...REAL, message: { ...REAL.message, sender: { phoneNumber: 595991733685 } } })).toEqual([
      "message.sender.phoneNumber",
    ]);
  });

  it("body that is not even an object does not become an empty envelope", () => {
    expect(readZernioEnvelope("[1,2,3]").ok).toBe(false);
    expect(readZernioEnvelope("null").ok).toBe(false);
  });
});

describe("the route — the outcome that the provider sees", () => {
  it("real well-signed payload: 200 before ingestion, and the message is ingested after", async () => {
    ingeridos.length = 0;
    fileClosed.length = 0;
    after.tarefas.length = 0;

    const response = await POST(order(REAL), ctx);

    expect(response.status).toBe(200);
    expect(ingeridos, "a resposta esperou a ingestão").toHaveLength(0);
    for (const task of after.tarefas.splice(0)) await task();
    expect(ingeridos).toHaveLength(1);
    expect(fileClosed[0]).toMatchObject({ status: "processed" });
  });

  it("contract violated: 400, nothing ingested, and the archive holds the FIELD", async () => {


    ingeridos.length = 0;
    fileClosed.length = 0;

    const response = await POST(order({ ...REAL, message: { ...REAL.message, conversationId: 12345 } }), ctx);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_request" } });
    expect(ingeridos).toHaveLength(0);
    expect(fileClosed[0]).toMatchObject({ status: "error", validSignature: null });
    expect(String(fileClosed[0]!.erro)).toContain("message.conversationId");
  });

  it("the signature keeps coming BEFORE the contract — crooked body without HMAC is 401", async () => {
    fileClosed.length = 0;
    const response = await POST(
      { text: async () => '{"message":{"conversationId":1}}', headers: new Headers() } as never,
      ctx,
    );
    expect(response.status).toBe(401);
  });
});
