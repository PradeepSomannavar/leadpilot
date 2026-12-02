import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: { metodo: string; body: Record<string, unknown>; url: string }[] = [];
let answerGetMe: { ok: boolean; status: number; corpo: unknown } = {
  ok: true,
  status: 200,
  corpo: { ok: true, result: { id: 777, is_bot: true, first_name: "Support", username: "acme_bot" } },
};
let answerSetWebhook: { ok: boolean; status: number; corpo: unknown } = { ok: true, status: 200, corpo: { ok: true, result: true } };

const inserted: Record<string, unknown>[] = [];
const reactivated: Record<string, unknown>[] = [];

vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (adminLocal: unknown, text: string) => `enc:${text}`,
}));
vi.mock("@/lib/channels/reactivate", () => ({
  reactivateChannelSession: async (_a: unknown, b: unknown, row: Record<string, unknown>) => {
    reactivated.push(row);
    return { error: null };
  },
}));
vi.mock("@/lib/ai/elegibilidade/pre-go-live", () => ({
  metadataInicialDoCanal: () => ({ pre_go_live: true }),
}));

const { conectarRobo: connectRobot, novoSegredoDoWebhook: newSecretWebhook, acharSessaoDoRobo: findSessionDoRobot } = await import("@/lib/channels/bot/connect");

const adminFake = {
  from(table: string) {
    const proxy: Record<string, unknown> = new Proxy(
      {},
      {
        get(t, prop) {
          if (prop === "maybeSingle")
            return async () =>
              table === "channel_sessions"
                ? { data: { id: "sess-nova" }, error: null }
                : { data: null, error: null };
          if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
          if (prop === "insert") {
            return (payload: Record<string, unknown>) => {
              if (table === "channel_sessions") inserted.push(payload);
              return proxy;
            };
          }
          return () => proxy;
        },
      },
    );
    return proxy;
  },
} as never;

const BASE = "https://crm.acme.com.br";

beforeEach(() => {
  calls.length = 0;
  inserted.length = 0;
  reactivated.length = 0;
  answerGetMe = {
    ok: true,
    status: 200,
    corpo: { ok: true, result: { id: 777, is_bot: true, first_name: "Support", username: "acme_bot" } },
  };
  answerSetWebhook = { ok: true, status: 200, corpo: { ok: true, result: true } };

  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const metodo = String(url).split("/").pop() ?? "";
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ metodo, body, url: String(url) });
    const r = metodo === "getMe" ? answerGetMe : answerSetWebhook;
    return {
      ok: r.ok,
      status: r.status,
      text: async () => JSON.stringify(r.corpo),
      json: async () => r.corpo,
    } as unknown as Response;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("conectarRobo", () => {
  it("register the webhook BEFORE recording the session", async () => {
    const r = await connectRobot(adminFake, {
      organizationId: "org-1",
      token: "123456789:AAH-segredo-do-botfather",
      existente: null,
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    expect(r.ok).toBe(true);
    const order = calls.map((c) => c.metodo);
    expect(order).toEqual(["getMe", "setWebhook"]);
    expect(inserted).toHaveLength(1);
  });

  it("the registered URL is the NEUTRAL route of the webhook, with path token", async () => {
    const r = await connectRobot(adminFake, {
      organizationId: "org-1",
      token: "123456789:AAH-segredo-do-botfather",
      existente: null,
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.webhookUrl).toMatch(new RegExp(`^${BASE}/api/v1/webhooks/channel/[a-f0-9]{48}$`));
    const setWebhook = calls.find((c) => c.metodo === "setWebhook");
    expect(setWebhook?.body.url).toBe(r.webhookUrl);

    expect(typeof setWebhook?.body.secret_token).toBe("string");
  });

  it("the webhook's `secret_token` is NOT the bot's token", async () => {
    const token = "123456789:AAH-segredo-do-botfather";
    await connectRobot(adminFake, {
      organizationId: "org-1",
      token,
      existente: null,
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    const setWebhook = calls.find((c) => c.metodo === "setWebhook");
    expect(setWebhook?.body.secret_token).not.toBe(token);
    expect(String(setWebhook?.body.secret_token)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("delivery only `message` — other types of update are not treated in v1", async () => {
    await connectRobot(adminFake, {
      organizationId: "org-1",
      token: "123456789:AAH-segredo-do-botfather",
      existente: null,
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    expect(calls.find((c) => c.metodo === "setWebhook")?.body.allowed_updates).toEqual(["message"]);


    expect(calls.find((c) => c.metodo === "setWebhook")?.body.drop_pending_updates).toBe(false);
  });

  it("records the ENCRYPTED token and the robot id; the name comes out of the bot", async () => {
    await connectRobot(adminFake, {
      organizationId: "org-1",
      token: "123456789:AAH-segredo-do-botfather",
      existente: null,
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    expect(inserted[0]).toMatchObject({
      organization_id: "org-1",
      provider: "telegram",
      telegram_bot_id: "777",
      telegram_token_encrypted: "enc:123456789:AAH-segredo-do-botfather",
      display_name: "Support",
      status: "WORKING",
    });
  });

  it("token refused (401): 422 with the right cause and NOTHING recorded", async () => {
    answerGetMe = { ok: false, status: 401, corpo: { ok: false, error_code: 401, description: "Unauthorized" } };
    const r = await connectRobot(adminFake, {
      organizationId: "org-1",
      token: "123456789:token-revogado",
      existente: null,
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    expect(r).toMatchObject({ ok: false, status: 422 });
    if (r.ok) throw new Error("esperava falha");
    expect(r.reason).toMatch(/@BotFather/);
    expect(inserted).toHaveLength(0);
    expect(calls.map((c) => c.metodo)).not.toContain("setWebhook");
  });

  it("network down: 502 — not 'invalid token'", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("getaddrinfo EAI_AGAIN api.telegram.org");
    });
    const r = await connectRobot(adminFake, {
      organizationId: "org-1",
      token: "123456789:AAH-segredo-do-botfather",
      existente: null,
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    expect(r).toMatchObject({ ok: false, status: 502 });
    if (r.ok) throw new Error("esperava falha");
    expect(r.reason).toMatch(/Couldn't reach Telegram\./);
    expect(inserted).toHaveLength(0);
  });

  it("URL refused by Telegram: 502 and nothing recorded (the screen cannot turn green)", async () => {
    answerSetWebhook = {
      ok: false,
      status: 400,
      corpo: { ok: false, error_code: 400, description: "Bad Request: bad webhook: HTTPS url must be provided" },
    };
    const r = await connectRobot(adminFake, {
      organizationId: "org-1",
      token: "123456789:AAH-segredo-do-botfather",
      existente: null,
      webhookUrlBase: "http://localhost:3000",
      userId: "user-1",
      requestId: "req-1",
    });
    expect(r).toMatchObject({ ok: false, status: 502 });
    expect(inserted).toHaveLength(0);
  });

  it("reconnect RESUSCITE the archived session instead of creating another", async () => {
    const r = await connectRobot(adminFake, {
      organizationId: "org-1",
      token: "123456789:AAH-segredo-do-botfather",
      existente: {
        id: "sess-antiga",
        botId: "777",
        displayName: "Suporte ACME",
        status: "FAILED",
        webhookPathToken: "abc123",
        hasToken: true,
        webhookSecretEncrypted: "enc:antigo",
        archivedAt: "2026-10-01T00:00:00Z",
      },
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    expect(r.ok).toBe(true);
    expect(inserted).toHaveLength(0);
    expect(reactivated).toHaveLength(1);


    expect((reactivated[0] as { webhook_path_token?: string }).webhook_path_token).toBe("abc123");
    const setWebhook = calls.find((c) => c.metodo === "setWebhook");
    expect(setWebhook?.body.url).toBe(`${BASE}/api/v1/webhooks/channel/abc123`);
  });

  it("bot token never appears in success response", async () => {
    const token = "123456789:AAH-segredo-do-botfather";
    const r = await connectRobot(adminFake, {
      organizationId: "org-1",
      token,
      existente: null,
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    expect(JSON.stringify(r)).not.toContain(token);
  });
});

describe("robot already connected to another connection", () => {

  function adminWithRobot(rows: unknown[], filters: string[]) {
    return {
      from() {
        const proxy: Record<string, unknown> = new Proxy(
          {},
          {
            get(t, prop) {
              if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: rows, error: null });
              if (prop === "insert") return (payload: Record<string, unknown>) => (inserted.push(payload), proxy);
              return (...args: unknown[]) => {
                filters.push(`${String(prop)}(${args.map(String).join(",")})`);
                return proxy;
              };
            },
          },
        );
        return proxy;
      },
    } as never;
  }

  it("refusal with 409 BEFORE setWebhook: the connection that was already answered is not touched", async () => {
    const filters: string[] = [];
    const r = await connectRobot(adminWithRobot([{ id: "sess-de-outra" }], filters), {
      organizationId: "org-2",
      token: "123456789:AAH-segredo-do-botfather",
      existente: null,
      webhookUrlBase: BASE,
      userId: "user-2",
      requestId: "req-2",
    });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(calls.map((c) => c.metodo)).toEqual(["getMe"]);
    expect(inserted).toHaveLength(0);


    expect(filters).toContain("eq(telegram_bot_id,777)");
    expect(filters).toContain("is(archived_at,null)");
    expect(filters.some((f) => f.startsWith("eq(organization_id"))).toBe(false);
  });

  it("reconnecting OWN session does not count as another connection", async () => {
    const filters: string[] = [];
    const r = await connectRobot(adminWithRobot([], filters), {
      organizationId: "org-1",
      token: "123456789:AAH-segredo-do-botfather",
      existente: {
        id: "sess-propria",
        botId: "777",
        displayName: "Support",
        status: "WORKING",
        webhookPathToken: "caminho-antigo",
        hasToken: true,
        webhookSecretEncrypted: "enc:x",
        archivedAt: null,
      },
      webhookUrlBase: BASE,
      userId: "user-1",
      requestId: "req-1",
    });
    expect(r.ok).toBe(true);
    expect(filters).toContain("neq(id,sess-propria)");
    expect(calls.map((c) => c.metodo)).toEqual(["getMe", "setWebhook"]);
  });
});

describe("novoSegredoDoWebhook", () => {
  it("32 bytes in hex: true entropy and within what Telegram accepts", () => {
    const a = newSecretWebhook();
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(newSecretWebhook()).not.toBe(a);
  });
});

describe("acharSessaoDoRobo", () => {
  it("consultation by the provider and the organization — the client is a service role and ignores RLS", async () => {
    const filters: [string, unknown][] = [];

    function builder(): Record<string, unknown> {
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(t, prop) {
            if (prop === "maybeSingle") return async () => ({ data: null, error: null });
            if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
            if (prop === "eq")
              return (c: string, v: unknown) => {
                filters.push([c, v]);
                return proxy;
              };
            return () => proxy;
          },
        },
      );
      return proxy;
    }
    const admin = { from: () => builder() } as never;

    await findSessionDoRobot(admin, "org-9");

    expect(filters).toContainEqual(["organization_id", "org-9"]);
    expect(filters).toContainEqual(["provider", "telegram"]);
  });
});
