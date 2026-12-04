import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

interface Received {
  caminho: string;
  corpo: Record<string, unknown>;
}

const received: Received[] = [];
let server: Server;
const TOKEN = "123456789:AAH-token-de-prova-local";


function responder(metodo: string): unknown {
  if (metodo === "getMe") return { ok: true, result: { id: 777, is_bot: true, first_name: "Acme", username: "acme_bot" } };
  if (metodo === "setWebhook" || metodo === "deleteWebhook") return { ok: true, result: true };
  if (metodo === "sendMessage") return { ok: true, result: { message_id: 4242 } };
  return { ok: false, error_code: 404, description: "Not Found" };
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let bruto = "";
  for await (const part of req) bruto += String(part);
  return bruto ? (JSON.parse(bruto) as Record<string, unknown>) : {};
}

vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (_a: unknown, text: string) => `enc:${text}`,
  decryptWebhookSecret: async (_a: unknown, encrypted: string) => encrypted.replace(/^enc:/, ""),
}));
vi.mock("@/lib/channels/reactivate", () => ({ reactivateChannelSession: async () => ({ error: null }) }));
vi.mock("@/lib/ai/elegibilidade/pre-go-live", () => ({ metadataInicialDoCanal: () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/channels/bot/credentials", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/channels/bot/credentials")>();
  return { ...real, telegramCredsForBotId: async () => ({ token: TOKEN, botId: "777" }) };
});
const ingeridos = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/channels/bot/ingest", () => ({
  ingestTelegramInbound: async (_a: unknown, entry: { payload: unknown }) => {
    ingeridos.push(entry.payload);
    return { status: "ingested" };
  },
}));


const admin = {
  from() {
    const q: Record<string, unknown> = new Proxy(
      {},
      {
        get(t, prop) {
          if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
          if (prop === "maybeSingle") return async () => ({ data: { id: "sess-1" }, error: null });
          return () => q;
        },
      },
    );
    return q;
  },
} as never;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const path = req.url ?? "";
    received.push({ caminho: path, corpo: await readBody(req) });
    const metodo = path.split("/").pop() ?? "";
    const body = responder(metodo);
    res.writeHead((body as { ok: boolean }).ok ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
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
  ingeridos.length = 0;
});

const { conectarRobo: connectRobot } = await import("@/lib/channels/bot/connect");
const { telegramAdapter } = await import("@/lib/channels/adapters/telegram");
const { handleInboundWebhook } = await import("@/lib/channels/inbound");
const { readTelegramUpdate } = await import("@/lib/channels/bot/webhook");
const { modoDeCampanhaDoCanal: modoOfCampaignOfChannel } = await import("@/lib/channels/capabilities");
const { decidirConteudo: decideContent, lerModoDoCanal: readModoOfChannel } = await import("@/lib/campanhas/conteudo-do-canal");


async function connectECapturarSecret(): Promise<string> {
  const r = await connectRobot(admin, {
    organizationId: "org-1",
    token: TOKEN,
    existente: null,
    webhookUrlBase: "https://crm.exemplo.com.br",
    userId: "u-1",
    requestId: "r-1",
  });
  expect(r.ok).toBe(true);
  const set = received.find((x) => x.caminho.endsWith("/setWebhook"));
  expect(set).toBeDefined();
  return set!.corpo.secret_token as string;
}

const updatePrivate = {
  update_id: 1,
  message: {
    message_id: 10,
    date: 1_762_000_000,
    chat: { id: 5551, type: "private" },
    from: { id: 5551, is_bot: false, first_name: "Ana" },
    text: "oi, tudo bem?",
  },
};

function entry(secretInHeader: string, secretOfSession: string, body: unknown = updatePrivate) {
  return {
    session: { id: "sess-1", organization_id: "org-1", provider: "telegram" },
    rawBody: JSON.stringify(body),
    headers: new Headers({ "x-telegram-bot-api-secret-token": secretInHeader }),
    secret: secretOfSession,
  };
}

describe("connect, against the receiver", () => {
  it("getMe and setWebhook arrive over the wire, with the token in the path and the neutral URL in the body", async () => {
    const secret = await connectECapturarSecret();
    expect(received.map((x) => x.caminho)).toEqual([`/bot${TOKEN}/getMe`, `/bot${TOKEN}/setWebhook`]);
    const set = received[1]!.corpo;
    expect(String(set.url)).toMatch(/^https:\/\/crm\.exemplo\.com\.br\/api\/v1\/webhooks\/channel\/[0-9a-f]{48}$/);
    expect(set.allowed_updates).toEqual(["message"]);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(secret).not.toContain(TOKEN);
  });
});

describe("text in both directions", () => {
  it("input: with the right secret in the header, the update goes to ingestion", async () => {
    const secret = await connectECapturarSecret();
    const r = await handleInboundWebhook(admin, entry(secret, secret));
    expect(r.ok).toBe(true);
    expect(ingeridos).toEqual([updatePrivate]);
  });

  it("output: the response comes out as sendMessage to the conversation chat", async () => {
    const r = await telegramAdapter.send({
      organizationId: "org-1",
      sessionRef: "777",
      to: "provider-chat",
      providerConversationId: "5551",
      kind: "text",
      body: "Tudo ótimo, como posso ajudar?",
    });
    expect(received).toHaveLength(1);
    expect(received[0]!.caminho).toBe(`/bot${TOKEN}/sendMessage`);
    expect(received[0]!.corpo).toMatchObject({ chat_id: "5551", text: "Tudo ótimo, como posso ajudar?" });
    expect(r.externalId).toBe("tg:777:5551:4242");
  });
});

describe("what v1 refuses", () => {
  it("wrong or missing secret: 'unauthorized', and nothing reaches ingestion", async () => {
    const secret = await connectECapturarSecret();
    const wrong = await handleInboundWebhook(admin, entry("x".repeat(64), secret));
    expect(wrong).toMatchObject({ ok: false, code: "unauthorized" });
    const withoutHeader = await handleInboundWebhook(admin, { ...entry("", secret), headers: new Headers() });
    expect(withoutHeader).toMatchObject({ ok: false, code: "unauthorized" });
    expect(ingeridos).toEqual([]);
  });

  it("group: the update is read as of no interest, not as conversation", () => {
    const group = { ...updatePrivate, message: { ...updatePrivate.message, chat: { id: -100, type: "group" } } };
    expect(readTelegramUpdate(group, "777")).toMatchObject({ ok: false, motivo: "sem_interesse" });

    expect(readTelegramUpdate(updatePrivate, "777")).toMatchObject({ ok: true });
  });

  it("group: the adapter does not resolve destination to respond in a group", () => {
    expect(telegramAdapter.resolveRecipient({ isGroup: true } as never)).toBeNull();
  });

  it("campaign: the channel does not have a campaign mode, and creating one through this connection responds 409", async () => {
    expect(modoOfCampaignOfChannel("telegram")).toBeNull();

    const oneRow = (provider: string) =>
      ({
        from: () => {
          const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { id: "sess-1", provider } }) };
          return q;
        },
      }) as never;
    const read = await readModoOfChannel(oneRow("telegram"), "org-1", "sess-1");
    expect(read).toEqual({ existe: true, modo: null, transmissao: false });
    const decisao = await decideContent(oneRow("telegram"), {
      organizationId: "org-1",
      channelSessionId: "sess-1",
      extras: [],
      modoDoCanal: read.existe ? read.modo : null,
      pedido: { message_body: "Promoção!" },
    });
    expect(decisao).toMatchObject({ ok: false, codigo: "campanha_canal_indisponivel", status: 409 });



    expect(await readModoOfChannel(oneRow("waha"), "org-1", "sess-1")).toMatchObject({ modo: "text" });
  });
});
