import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SESSION = { id: "sess-1", organizationId: "org-1", wabaId: "2434045433735175" };
const APP_SECRET = "app-secret-de-teste";
const VERIFY_TOKEN = "verify-token-de-teste";
const TOKEN = "token-de-teste-do-webhook-meta";
const ingeridos: unknown[] = [];

vi.mock("@/lib/channels/meta/session", () => ({
  metaSessionByWebhookToken: async () => SESSION,
}));

vi.mock("@/lib/channels/meta/app", () => ({
  appDaMeta: async () => ({ appSecret: APP_SECRET, verifyToken: VERIFY_TOKEN }),
}));

vi.mock("@/lib/channels/meta/ingest", () => ({
  ingestMetaEcho: async () => ({ status: "ingested" }),
  ingestMetaInbound: async (_a: unknown, e: unknown) => {
    ingeridos.push(e);
    return { status: "ingested" };
  },
  ingestMetaReaction: async () => ({ status: "ingested" }),
  ingestMetaAppContactSync: async () => ({ status: "ingested" }),
}));

const archived = new Map<string, Record<string, unknown>>();
const notices: Record<string, unknown>[] = [];

let failureOfWrite = false;


function chain(result: unknown): Record<string, unknown> {
  const p = Promise.resolve(result) as unknown as Record<string, unknown>;
  p.eq = () => p;
  p.neq = () => p;
  p.is = () => p;
  p.select = () => p;
  p.order = () => p;
  p.limit = () => p;
  p.maybeSingle = async () => result;
  return p;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        if (table === "webhook_events_log") {
          const id = String(row.id);
          if (failureOfWrite) {
            return chain({ data: null, error: { code: "XX000", message: "banco indisponível" } });
          }
          if (archived.has(id)) {
            return chain({ data: null, error: { code: "23505", message: "duplicate key" } });
          }
          archived.set(id, row);
          return chain({ data: { id }, error: null });
        }
        if (table === "agent_inbox_items") {
          const alreadyOpen = notices.some(
            (a) =>
              a.organization_id === row.organization_id &&
              a.kind === row.kind &&
              a.title === row.title &&
              a.status === "open",
          );
          if (alreadyOpen) {
            return chain({ data: null, error: { code: "23505", message: "duplicate key" } });
          }
          notices.push({ ...row, status: "open" });
          return chain({ data: null, error: null });
        }
        return chain({ data: null, error: null });
      },
      update: () => chain({ data: null, error: null }),
      select: () => chain({ data: [], error: null }),
    }),
  }),
}));

import { POST, GET } from "@/app/api/v1/webhooks/meta/[token]/route";

const assinado = (body: unknown) => {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return {
    text: async () => raw,
    headers: new Headers({
      "x-hub-signature-256": `sha256=${createHmac("sha256", APP_SECRET).update(raw, "utf8").digest("hex")}`,
    }),
  } as never;
};

const ctx = { params: Promise.resolve({ token: TOKEN }) } as never;


const OUT_DO_CONTRACT = { object: "whatsapp_business_account", entry: 3 };

beforeEach(() => {
  archived.clear();
  notices.length = 0;
  ingeridos.length = 0;
  failureOfWrite = false;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("(a) payload outside the contract: 200, ERROR line with reason and warning", () => {
  it("responds 200 saying he refused — he doesn't lie saying he sued", async () => {
    const response = await POST(assinado(OUT_DO_CONTRACT), ctx);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      received: 0,
      accepted: false,
      outcomes: ["recusado:contrato_violado"],
      reason: "payload_fora_do_contrato",
      campos: ["entry"],
      arquivo: "error",
    });
    expect(ingeridos).toHaveLength(0);
  });

  it("the file line is born `error`, with the reason and the raw body — never `received`", async () => {
    await POST(assinado(OUT_DO_CONTRACT), ctx);

    expect(archived.size).toBe(1);
    const row = [...archived.values()][0] ?? {};
    expect(row).toMatchObject({
      organization_id: "org-1",
      channel_session_id: "sess-1",
      provider: "meta_cloud",
      webhook_path_token: TOKEN,
      http_method: "POST",
      raw_body: JSON.stringify(OUT_DO_CONTRACT),
      valid_signature: true,
      status: "error",
      attempts: 0,
    });


    expect(String(row.error_message)).toMatch(/^contrato_violado: /);
    expect(String(row.error_message)).toContain("entry");


    expect(row.event_type ?? null).toBeNull();
    expect(row.payload_parsed).toEqual(OUT_DO_CONTRACT);
  });

  it("the warning reaches the Central once, as operational degradation (`other`)", async () => {
    await POST(assinado(OUT_DO_CONTRACT), ctx);

    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      organization_id: "org-1",
      kind: "other",
      severity: "warn",
      ref_kind: null,
      ref_id: null,
    });
    expect(String(notices[0]?.title)).toContain("Meta");


    expect(String(notices[0]?.body)).not.toContain("entry");
  });

  it("the structured log continues to output at level `error`", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi
      .spyOn((await import("@/lib/logger")).logger, "error")
      .mockImplementation(() => undefined);

    await POST(assinado(OUT_DO_CONTRACT), ctx);

    const calls = [...log.mock.calls, ...error.mock.calls].map((c) => String(c[0]));
    expect(calls.some((c) => c.includes("fora do contrato"))).toBe(true);
  });

  it("if the bank refuses the writing, the 200 does NOT pretend that the line exists", async () => {
    failureOfWrite = true;
    const log = vi
      .spyOn((await import("@/lib/logger")).logger, "error")
      .mockImplementation(() => undefined);

    const response = await POST(assinado(OUT_DO_CONTRACT), ctx);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accepted: false, arquivo: "nao_arquivado" });

    expect(log.mock.calls.some((c) => String(c[0]).includes("não consegui arquivar"))).toBe(true);
  });
});

describe("(b) the same repeated delivery does not create a second event or second warning", () => {
  it("two identical deliveries: 200 for both, ONE line and ONE warning", async () => {
    const first = await POST(assinado(OUT_DO_CONTRACT), ctx);
    const second = await POST(assinado(OUT_DO_CONTRACT), ctx);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(archived.size, "a reentrega da Meta criou um segundo evento").toBe(1);
    expect(notices, "a reentrega abriu um segundo aviso").toHaveLength(1);


    expect(await second.json()).toMatchObject({ arquivo: "ja_arquivado", accepted: false });
  });

  it("the idempotence key is the content of the delivery, not the arrival time", async () => {
    await POST(assinado(OUT_DO_CONTRACT), ctx);
    const firstId = [...archived.keys()][0];


    await POST(assinado({ object: "whatsapp_business_account", entry: "x" }), ctx);

    expect(archived.size).toBe(2);
    expect([...archived.keys()][0]).toBe(firstId);

    expect([...archived.values()].every((l) => l.status === "error")).toBe(true);
  });
});

describe("(c) invalid signature remains refused and does NOT become an event", () => {
  it("crooked body without HMAC: 401, file empty, no warning", async () => {
    const response = await POST(
      { text: async () => JSON.stringify(OUT_DO_CONTRACT), headers: new Headers() } as never,
      ctx,
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "unauthorized" } });
    expect(archived.size, "payload não autenticado entrou no arquivo").toBe(0);
    expect(notices).toHaveLength(0);
    expect(ingeridos).toHaveLength(0);
  });

  it("HMAC from another secret: 401 and nothing recorded", async () => {
    const body = JSON.stringify(OUT_DO_CONTRACT);
    const wrong = `sha256=${createHmac("sha256", "segredo-errado").update(body, "utf8").digest("hex")}`;

    const response = await POST(
      { text: async () => body, headers: new Headers({ "x-hub-signature-256": wrong }) } as never,
      ctx,
    );

    expect(response.status).toBe(401);
    expect(archived.size).toBe(0);
    expect(notices).toHaveLength(0);
  });
});

describe("(d) success continues success", () => {
  it("Real well-signed payload: 200, ingested, and no error lines", async () => {
    const { readFileSync } = await import("node:fs");
    const reais = JSON.parse(
      readFileSync("tests/fixtures/meta/inbound-webhooks.json", "utf8"),
    ) as unknown[];

    const response = await POST(assinado(reais[0]), ctx);

    expect(response.status).toBe(200);
    expect(ingeridos).toHaveLength(1);
    expect(archived.size).toBe(0);
    expect(notices).toHaveLength(0);
  });
});

describe("(e) the verification GET remains untouched", () => {
  const orderGet = (params: Record<string, string>) =>
    ({
      nextUrl: new URL(
        `https://exemplo.test/api/v1/webhooks/meta/${TOKEN}?${new URLSearchParams(params)}`,
      ),
    }) as never;

  it("returns the challenge in plain text", async () => {
    const response = await GET(
      orderGet({
        "hub.mode": "subscribe",
        "hub.verify_token": VERIFY_TOKEN,
        "hub.challenge": "12345",
      }),
      ctx,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(await response.text()).toBe("12345");
  });

  it("verify wrong token keeps 403", async () => {
    const response = await GET(
      orderGet({ "hub.mode": "subscribe", "hub.verify_token": "outro", "hub.challenge": "12345" }),
      ctx,
    );

    expect(response.status).toBe(403);
  });
});
