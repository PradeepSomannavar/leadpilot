import { beforeEach, describe, expect, it, vi } from "vitest";

const SESSION = {
  id: "sess-1",
  organization_id: "org-1",
  waha_session_name: "default",
  webhook_secret_encrypted: "\\x00",
  status: "WORKING",
  is_warmup_complete: true,
  warmup_started_at: null,
};

const archived: Record<string, unknown>[] = [];
const despachados: unknown[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({


      insert: (row: Record<string, unknown>) => {
        archived.push(row);
        return { select: () => ({ maybeSingle: async () => ({ data: { id: "log-1" }, error: null }) }) };
      },
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
    rpc: async () => ({ data: "segredo-decifrado-longo", error: null }),
  }),
}));

vi.mock("@/lib/channels/archived", () => ({
  ARCHIVED_AT: "archived_at",
  queryTolerantToMissingArchived: async () => ({ data: SESSION, error: null }),
}));

vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));

vi.mock("@/lib/waha/webhook-auth", () => ({
  authenticateWahaWebhook: () => ({ ok: true, signatureVerified: true }),
}));

vi.mock("@/lib/waha/ingest", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchWahaEvent: async (_a: unknown, s: unknown, envelope: unknown) => {
    despachados.push(envelope);
  },
}));

import { conferirContratoWaha, lerRoteamentoWaha } from "@/lib/waha/envelope";
import { parseChatId } from "@/lib/waha/ingest";
import { POST } from "@/app/api/v1/webhooks/waha/route";
import { limparMemoriaDeSessoes } from "@/lib/waha/sessao-do-webhook";


beforeEach(() => limparMemoriaDeSessoes());

const REAL = {
  event: "message.any",
  session: "default",
  payload: {
    id: "false_100000000000001@lid_3A60443E83484256AF03",
    from: "100000000000001@lid",
    fromMe: false,
    body: "oi, tudo bem?",
    timestamp: 1_760_000_000,
    hasMedia: false,
    _data: {
      pushName: "Cliente Real",
      key: {
        id: "3A60443E83484256AF03",
        fromMe: false,
        remoteJid: "100000000000001@lid",
        participant: "",
        remoteJidAlt: "5511900000001@s.whatsapp.net",
        addressingMode: "lid",
      },
      message: { conversation: "oi, tudo bem?" },
    },
  },
};

const readEnvelopeWaha = (rawBody: string) => {
  const r = lerRoteamentoWaha(rawBody);
  return r.ok ? conferirContratoWaha(r.envelope) : r;
};

const order = (body: unknown) =>
  ({
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    headers: new Headers({ "x-webhook-hmac": "sha512=abc" }),
  }) as never;

describe("the actual payload goes through integer", () => {
  it("accepts the production event and returns the SAME object that the cast returned", () => {
    const raw = JSON.stringify(REAL);
    const r = readEnvelopeWaha(raw);

    expect(r.ok).toBe(true);

    expect(r.ok && r.envelope).toEqual(JSON.parse(raw));
  });

  it("field that no one cataloged passes intact — this is the risk of this issue", () => {


    const withNovelty = {
      ...REAL,
      campoDoFuturo: { qualquer: [1, 2, 3] },
      payload: { ...REAL.payload, replyTo: "abc", _data: { ...REAL.payload._data, novo: true } },
    };
    const r = readEnvelopeWaha(JSON.stringify(withNovelty));

    expect(r.ok).toBe(true);
    expect(r.ok && r.envelope).toEqual(withNovelty);
  });

  it("`null` is absence, not error — it's like every provider says 'I don't have it'", () => {
    const r = readEnvelopeWaha(
      JSON.stringify({ event: "message", session: "default", payload: { id: "x", body: null, to: null, media: null } }),
    );
    expect(r.ok).toBe(true);
  });

  it("event without any payload continues to pass (ack, status, presence)", () => {
    expect(readEnvelopeWaha(JSON.stringify({ event: "session.status", session: "default" })).ok).toBe(true);
  });
});

describe("the payload outside the contract is rejected, and the field is named", () => {
  const refusal = (payload: Record<string, unknown>): string[] => {
    const r = readEnvelopeWaha(JSON.stringify({ event: "message", session: "default", payload }));
    if (r.ok) throw new Error("o schema ACEITOU um payload que devia recusar");
    expect(r.motivo).toBe("contrato_violado");
    return [...r.campos].sort();
  };

  it("`from` non-string — the field that caused the intake to overflow", () => {
    expect(refusal({ id: "x", from: 5 })).toEqual(["payload.from"]);
  });

  it("without the contract, that same value would be THROWN in there", () => {


    expect(() => parseChatId(5 as unknown as string)).toThrow(TypeError);
  });

  it("names ALL rejected fields, not just the first", () => {
    expect(refusal({ id: "x", from: 2, timestamp: "agora", body: 7 })).toEqual([
      "payload.body",
      "payload.from",
      "payload.timestamp",
    ]);
  });

  it("stage 1 refuses what it reads itself — the session and id that go to the file", () => {


    const r = lerRoteamentoWaha(JSON.stringify({ session: 1, payload: { id: 2 } }));
    if (r.ok) throw new Error("o estágio de roteamento ACEITOU o que devia recusar");
    expect([...r.campos].sort()).toEqual(["payload.id", "session"]);
  });

  it("refusal within `_data.key`, where the customer's phone number lives", () => {
    expect(refusal({ _data: { key: { remoteJidAlt: 55 } } })).toEqual(["payload._data.key.remoteJidAlt"]);
  });

  it("body that is not even an object does not become an empty envelope", () => {
    expect(readEnvelopeWaha('"sou uma string"').ok).toBe(false);
    expect(readEnvelopeWaha("[1,2,3]").ok).toBe(false);
  });

  it("broken json is its own reason — the body is something other than the format", () => {
    const r = readEnvelopeWaha("{nao é json");
    expect(r).toMatchObject({ ok: false, motivo: "json_invalido", campos: [] });
  });

  it("refusal carries the WAY and never the value — which is given to the customer", () => {


    const enorme = "5531988887777".repeat(1500);
    expect(refusal({ id: "x", timestamp: enorme })).toEqual(["payload.timestamp"]);
  });
});

describe("the route — the outcome that the provider sees", () => {
  it("actual payload: 200, and dispatch receives the entire envelope", async () => {
    despachados.length = 0;
    const response = await POST(order(REAL));

    expect(response.status).toBe(200);
    expect(despachados).toHaveLength(1);
    expect(despachados[0]).toEqual(REAL);
  });

  it("`from` non-string: 400 with the field, and NOTHING reaches dispatch", async () => {


    despachados.length = 0;
    archived.length = 0;
    const response = await POST(order({ event: "message", session: "default", payload: { id: "x", from: 5 } }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "validation_failed", details: { campos: ["payload.from"] } },
    });
    expect(despachados).toHaveLength(0);
  });

  it("the raw body is ARCHIVED even when the contract fails — it is the PRD §3.3 AC", async () => {
    despachados.length = 0;
    archived.length = 0;
    const body = { event: "message", session: "default", payload: { id: "wamid.X", from: 5 } };

    const response = await POST(order(body));

    expect(response.status).toBe(400);
    expect(archived, "o corpo cru se perdeu — a evidência do formato novo sumiu").toHaveLength(1);
    expect(archived[0]).toMatchObject({
      raw_body: JSON.stringify(body),
      event_type: "message",
      external_id: "wamid.X",
    });
  });

  it("broken json still returns the same 400 as always", async () => {
    const response = await POST(order("{nao é json"));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_request", message: "invalid_json" } });
  });
});
