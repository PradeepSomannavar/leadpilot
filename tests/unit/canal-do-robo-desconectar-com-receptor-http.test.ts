import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const TOKEN = "123456789:AAH-token-de-prova-local";

const h = vi.hoisted(() => ({
  escritas: [] as string[],
  audit: vi.fn(async (e: unknown) => undefined),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({
  apiActiveOrganization: vi.fn(),
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "33333333-3333-4333-8333-333333333333", idioma: "pt-BR", full_name: "Ana", email: "a@x.test" },
    org: { orgId: ORG, role: "admin" },
  })),
}));
vi.mock("@/lib/auth/server", () => ({ isMfaOutstanding: vi.fn(async () => false), loadAuthUser: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/channels/health", () => ({ resolverSaudeDaConexaoRemovida: vi.fn(async () => "sem_mudanca") }));
vi.mock("@/lib/channels/central-de-pausa", () => ({ sincronizarAvisoDePausa: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (_a: unknown, text: string) => `enc:${text}`,
  decryptWebhookSecret: async (_a: unknown, encrypted: string) => encrypted.replace(/^enc:/, ""),
}));


vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from() {
      let op = "select";
      const q = {
        select: () => q,
        eq: () => q,
        update: () => ((op = "update"), q),
        delete: () => ((op = "delete"), q),
        maybeSingle: async () => ({ data: { telegram_token_encrypted: `enc:${TOKEN}` }, error: null }),
        then: (ok: (r: unknown) => unknown) => {
          if (op !== "select") h.escritas.push(`admin:${op}`);
          return Promise.resolve({ count: 0, data: null, error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from() {
      let op = "select";
      const q = {
        select: () => q,
        eq: () => q,
        update: () => ((op = "update"), q),
        delete: () => ((op = "delete"), q),
        maybeSingle: async () => ({
          data: {
            id: CHANNEL,
            provider: "telegram",
            waha_session_name: null,
            display_name: "Acme",
            phone_number: null,
            meta_phone_number_id: null,
            meta_token_encrypted: null,
            zernio_credencial_da_instalacao: false,
          },
          error: null,
        }),
        then: (ok: (r: unknown) => unknown) => {
          h.escritas.push(op);
          return Promise.resolve({ data: null, error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));

const received: { caminho: string; corpo: Record<string, unknown> }[] = [];
let providerFailure = false;
let server: Server;

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let bruto = "";
  for await (const part of req) bruto += String(part);
  return bruto ? (JSON.parse(bruto) as Record<string, unknown>) : {};
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const path = req.url ?? "";
    received.push({ caminho: path, corpo: await readBody(req) });
    const ok = path.endsWith("/deleteWebhook") && !providerFailure;
    res.writeHead(ok ? 200 : 500, { "content-type": "application/json" });
    res.end(JSON.stringify(ok ? { ok: true, result: true } : { ok: false, error_code: 500, description: "Internal" }));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  process.env.TELEGRAM_API_BASE_URL = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  delete process.env.TELEGRAM_API_BASE_URL;
  await new Promise<void>((end) => server.close(() => end()));
});

beforeEach(() => {
  received.length = 0;
  h.escritas = [];
  h.audit.mockClear();
  providerFailure = false;
});

const { DELETE } = await import("@/app/api/v1/channel-sessions/[id]/route");
const { BOT_CHANNEL_PROVIDER } = await import("@/lib/channels/bot/connect");

async function deleteValue(): Promise<Response> {
  return DELETE(new NextRequest(`https://crm.test/api/v1/channel-sessions/${CHANNEL}`, { method: "DELETE" }), {
    params: Promise.resolve({ id: CHANNEL }),
  });
}

function metadataOfAudit(): Record<string, unknown> {
  expect(h.audit).toHaveBeenCalledTimes(1);
  return (h.audit.mock.calls[0]![0] as { metadata: Record<string, unknown> }).metadata;
}

describe("delete robot connection", () => {
  it("the stunt provider is the robot's provider (otherwise the test would exercise another branch)", () => {
    expect(BOT_CHANNEL_PROVIDER).toBe("telegram");
  });

  it("calls deleteWebhook on the provider, with the token in the path, and the deletion happens", async () => {
    const r = await deleteValue();
    expect(r.status).toBe(200);
    expect(received.map((x) => x.caminho)).toEqual([`/bot${TOKEN}/deleteWebhook`]);
    expect(received[0]!.corpo).toEqual({ drop_pending_updates: false });
    expect(h.escritas).toEqual(["delete"]);
    expect(metadataOfAudit()).toMatchObject({ provider: "telegram", robo: "desfeito" });
  });

  it("supplier fails: deletion follows and audit records robo: 'failed'", async () => {
    providerFailure = true;
    const r = await deleteValue();
    expect(r.status).toBe(200);
    expect(received.map((x) => x.caminho)).toEqual([`/bot${TOKEN}/deleteWebhook`]);
    expect(h.escritas).toEqual(["delete"]);
    expect(metadataOfAudit()).toMatchObject({ robo: "falhou" });
  });
});
