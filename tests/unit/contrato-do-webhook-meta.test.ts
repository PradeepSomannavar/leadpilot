import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const SESSION = { id: "sess-1", organizationId: "org-1", wabaId: "2434045433735175" };
const APP_SECRET = "app-secret-de-teste";
const ingeridos: unknown[] = [];

const archived: Record<string, unknown>[] = [];

vi.mock("@/lib/channels/meta/session", () => ({
  metaSessionByWebhookToken: async () => SESSION,
}));

vi.mock("@/lib/channels/meta/ingest", () => ({
  ingestMetaEcho: async () => ({ status: "ingested" }),
  ingestMetaInbound: async (_a: unknown, e: unknown) => {
    ingeridos.push(e);
    return { status: "ingested" };
  },
}));

vi.mock("@/lib/supabase/admin", () => {

  const chain = (result: unknown) => {
    const p = Promise.resolve(result) as unknown as Record<string, unknown>;
    p.eq = () => p;
    p.neq = () => p;
    p.select = () => p;
    p.maybeSingle = async () => result;
    return p;
  };
  return {
    createAdminClient: () => ({
      from: (table: string) => ({
        update: () => chain({ data: null, error: null }),
        insert: (row: Record<string, unknown>) => {
          if (table === "webhook_events_log") archived.push(row);
          return chain({ data: { id: String(row.id) }, error: null });
        },
      }),
    }),
  };
});

import { readMetaEnvelope } from "@/lib/channels/meta/envelope";
import { parseMetaWebhook } from "@/lib/channels/meta/webhook";
import { POST } from "@/app/api/v1/webhooks/meta/[token]/route";


const REAIS = JSON.parse(readFileSync("tests/fixtures/meta/inbound-webhooks.json", "utf8")) as unknown[];

const order = (body: unknown) => {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return {
    text: async () => raw,
    headers: new Headers({
      "x-hub-signature-256": `sha256=${createHmac("sha256", APP_SECRET).update(raw, "utf8").digest("hex")}`,
    }),
  } as never;
};
const ctx = { params: Promise.resolve({ token: "token-de-teste" }) } as never;

describe("os payloads reais atravessam inteiros", () => {
  it.each(REAIS.map((p, i) => [i, p] as const))("real payload #%i passes and nothing disappears", (iLocal, raw) => {
    const r = readMetaEnvelope(JSON.stringify(raw));
    expect(r.ok).toBe(true);
    expect(r.ok && r.envelope).toEqual(raw);
  });

  it("the parser produces EXACTLY the same events with and without the schema in between", () => {


    for (const raw of REAIS) {
      const validated = readMetaEnvelope(JSON.stringify(raw));
      expect(validated.ok).toBe(true);
      expect(validated.ok && parseMetaWebhook(validated.envelope)).toEqual(
        parseMetaWebhook(raw as Parameters<typeof parseMetaWebhook>[0]),
      );
    }
  });

  it("unknown field in the envelope, in the entry and change passes intact", () => {
    const withNovelty = {
      object: "whatsapp_business_account",
      campoDoFuturo: 1,
      entry: [{ id: "waba-1", time: 123, changes: [{ field: "messages", value: {}, extra: true }] }],
    };
    const r = readMetaEnvelope(JSON.stringify(withNovelty));
    expect(r.ok).toBe(true);
    expect(r.ok && r.envelope).toEqual(withNovelty);
  });

  it("the core of `value` is NOT tight — whoever reads it already treats it anyway", () => {


    const r = readMetaEnvelope(
      JSON.stringify({
        object: "whatsapp_business_account",
        entry: [
          {
            id: "w",
            changes: [{ field: "messages", value: { messages: "nem é lista", metadata: 7 } }],
          },
        ],
      }),
    );
    expect(r.ok).toBe(true);
  });

  it("envelope of another product (`object: page`) passes in the contract and the parser is the one who ignores it", () => {


    const r = readMetaEnvelope(JSON.stringify({ object: "page", entry: [{ id: "x" }] }));
    expect(r.ok).toBe(true);
    expect(r.ok && parseMetaWebhook(r.envelope)).toEqual([]);
  });
});

describe("the payload outside the contract is rejected, and the field is named", () => {
  const refusal = (body: unknown): string[] => {
    const r = readMetaEnvelope(JSON.stringify(body));
    if (r.ok) throw new Error("o schema ACEITOU um payload que devia recusar");
    expect(r.motivo).toBe("contrato_violado");
    return [...r.campos].sort();
  };

  it("`entry` which is not a list — the field that became 500", () => {
    expect(refusal({ object: "whatsapp_business_account", entry: 3 })).toEqual(["entry"]);
  });

  it("without the contract, this same value would be LAUNCHED in the parser", () => {
    expect(() =>
      parseMetaWebhook({ object: "whatsapp_business_account", entry: 3 } as never),
    ).toThrow(TypeError);
  });

  it("`changes` which is not a list, and `value` which is not an object", () => {
    expect(refusal({ object: "whatsapp_business_account", entry: [{ id: "w", changes: 1 }] })).toEqual([
      "entry.0.changes",
    ]);
    expect(
      refusal({ object: "whatsapp_business_account", entry: [{ id: "w", changes: [{ value: "texto" }] }] }),
    ).toEqual(["entry.0.changes.0.value"]);
  });

  it("broken json is its own reason", () => {
    expect(readMetaEnvelope("{nao é json")).toMatchObject({ ok: false, motivo: "json_invalido" });
  });
});

describe("the route — the outcome that the Goal sees", () => {
  it("well-signed real payload: 200 and the message is ingested", async () => {
    vi.stubEnv("META_APP_SECRET", APP_SECRET);
    ingeridos.length = 0;

    const response = await POST(order(REAIS[0]), ctx);

    expect(response.status).toBe(200);
    expect(ingeridos).toHaveLength(1);
    vi.unstubAllEnvs();
  });

  it("`entry` crookedly signed: 200 saying he refused, and NOTHING is ingested", async () => {
    vi.stubEnv("META_APP_SECRET", APP_SECRET);
    ingeridos.length = 0;
    archived.length = 0;

    const response = await POST(order({ object: "whatsapp_business_account", entry: 3 }), ctx);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      accepted: false,
      reason: "payload_fora_do_contrato",
      campos: ["entry"],
      arquivo: "error",
    });
    expect(ingeridos).toHaveLength(0);
    expect(archived).toHaveLength(1);
    expect(archived[0]).toMatchObject({ status: "error" });
    vi.unstubAllEnvs();
  });

  it("the signature keeps coming BEFORE the contract — crooked body without HMAC is 401", async () => {
    vi.stubEnv("META_APP_SECRET", APP_SECRET);

    const response = await POST(
      { text: async () => '{"entry":3}', headers: new Headers() } as never,
      ctx,
    );

    expect(response.status).toBe(401);
    vi.unstubAllEnvs();
  });
});
