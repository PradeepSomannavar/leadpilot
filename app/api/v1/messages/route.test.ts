import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/api/auth-dual", () => ({ resolveAuthDual: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/messaging/ritmo-do-envio-por-token", () => ({
  depsDoRitmo: vi.fn(async () => ({})),
  segurarEnvioPorToken: vi.fn(async () => null),
  registrarEnvioPorToken: vi.fn(async () => {}),
}));
vi.mock("./_handler", () => ({ sendMessageHandler: vi.fn() }));

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { resolveAuthDual } from "@/lib/api/auth-dual";
import { ApiError } from "@/lib/api/types";
import { registrarEnvioPorToken, segurarEnvioPorToken } from "@/lib/messaging/ritmo-do-envio-por-token";

import { sendMessageHandler } from "./_handler";
import { POST } from "./route";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_ID = "44444444-4444-4444-8444-444444444444";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";

const mockedAuth = vi.mocked(resolveAuthDual);
const mockedTeto = vi.mocked(checkRateLimit);
const mockedSegurar = vi.mocked(segurarEnvioPorToken);
const mockedRegistrar = vi.mocked(registrarEnvioPorToken);
const mockedSend = vi.mocked(sendMessageHandler);

type Linha = Record<string, unknown>;

const PESSOA = "99999999-1111-4111-8111-111111111111";
const CHAVE = "aaaaaaa1-1111-4111-8111-111111111111";

function fakeDatabase() {
  const tables: {
    idempotency_keys: Linha[];
    user_organizations: Linha[];
    api_tokens: Linha[];
  } = {
    idempotency_keys: [],
    user_organizations: [
      { user_id: PESSOA, organization_id: ORG_ID, role: "agent", revoked_at: null },
    ],
    api_tokens: [{ id: "tok-1", organization_id: ORG_ID, name: "ERP Externo" }],
  };

  const from = (name: string) => {
    const rows = (tables as Record<string, Linha[]>)[name] ?? [];
    const eq: Array<[string, unknown]> = [];
    const isNull: Array<[string, unknown]> = [];
    let gt: [string, unknown] | null = null;
    let patch: Linha | null = null;
    let inserindo: Linha | null = null;

    const matches = (l: Linha) =>
      eq.every(([c, v]) => l[c] === v) &&
      isNull.every(([c, v]) => l[c] === v) &&
      (gt ? String(l[gt[0]]) > String(gt[1]) : true);
    const apply = () => {
      if (patch) {
        for (const l of rows.filter(matches)) Object.assign(l, patch);
        patch = null;
      }
      if (inserindo) {
        rows.push(inserindo);
        inserindo = null;
      }
    };

    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (c: string, v: unknown) => (eq.push([c, v]), b);
    b.is = (c: string, v: unknown) => (isNull.push([c, v]), b);
    b.gt = (c: string, v: unknown) => ((gt = [c, v]), b);
    b.insert = (l: Linha) => ((inserindo = l), b);
    b.update = (p: Linha) => ((patch = p), b);
    b.maybeSingle = async () => {
      apply();
      return { data: rows.find(matches) ?? null, error: null };
    };
    b.single = async () => {
      apply();
      const l = rows.find(matches);
      return { data: l ?? null, error: l ? null : { message: "no rows" } };
    };
    b.then = (comOk: (v: unknown) => unknown, comErro: (e: unknown) => unknown) => {
      apply();
      return Promise.resolve({ data: null, error: null }).then(comOk, comErro);
    };
    return b;
  };

  return {
    tabelas: tables,
    supabase: {
      from,
      auth: {
        admin: {
          getUserById: async () => ({
            data: { user: { user_metadata: { full_name: "Fulano da Silva" } } },
            error: null,
          }),
        },
      },
    },
  };
}

/** Fresh state per call: one test's receipt must not leak into the next. */
let database = fakeDatabase();

function authenticated(via: "session" | "token", scopes?: string[]) {
  database = fakeDatabase();
  mockedAuth.mockResolvedValue({
    ok: true,
    organizationId: ORG_ID,
    actor: via === "token" ? { type: "api_token", id: "tok-1" } : { type: "user", id: "u1" },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: database.supabase as any,
    via,
    ...(via === "token"
      ? { scopes: scopes ?? ["mcp:read", "mcp:write"], apiTokenId: "tok-1" }
      : {}),
  });
}

function pedido(options: { chave?: string; corpo?: Record<string, unknown> } = {}): NextRequest {
  return new NextRequest("http://localhost/api/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(options.chave ? { "Idempotency-Key": options.chave } : {}),
    },
    body: JSON.stringify({
      conversation_id: CONVERSATION_ID,
      type: "text",
      body: "Hi!",
      ...(options.corpo ?? {}),
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedTeto.mockResolvedValue({ allowed: true } as never);
  mockedSegurar.mockResolvedValue(null);
  mockedSend.mockResolvedValue({ id: "m1", status: "sent" } as never);
});

describe("POST /api/v1/messages — idempotency (#1613, item A)", () => {
    it("same Idempotency-Key: TWO calls, ONE send, the SAME response", async () => {
    authenticated("token");

    const firstResponse = await POST(pedido({ chave: CHAVE }));
    const secondResponse = await POST(pedido({ chave: CHAVE }));

    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(201);
    // The proof is the SEND COUNT — see the fake database header above.
    expect(mockedSend).toHaveBeenCalledTimes(1);
    expect(await secondResponse.json()).toEqual(await firstResponse.json());
    expect(mockedTeto).toHaveBeenCalledTimes(2); // 1 execução × (token + org)
    expect(mockedSegurar).toHaveBeenCalledTimes(1);
    expect(mockedRegistrar).toHaveBeenCalledTimes(1);
  });

    it("same key with DIFFERENT body returns 409 idempotency_conflict and doesn't resend", async () => {
    authenticated("token");

    const firstResponse = await POST(pedido({ chave: CHAVE }));
    const secondResponse = await POST(pedido({ chave: CHAVE, corpo: { body: "Outra cobrança." } }));

    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(409);
    const body = (await secondResponse.json()) as { error: { code: string } };
    expect(body.error.code).toBe("idempotency_conflict");
    expect(mockedSend).toHaveBeenCalledTimes(1);
  });

    it("without the key, previous behavior: sends on every call and writes no receipt", async () => {
    authenticated("token");

    await POST(pedido());
    await POST(pedido());

    expect(mockedSend).toHaveBeenCalledTimes(2);
    expect(database.tabelas.idempotency_keys).toHaveLength(0);
  });

    it("a malformed key is refused before any effect, with no receipt", async () => {
    authenticated("token");

    const res = await POST(pedido({ chave: "nao-e-uuid" }));

    expect(res.status).toBe(400);
    expect(mockedSend).not.toHaveBeenCalled();
    expect(database.tabelas.idempotency_keys).toHaveLength(0);
  });
});

describe("POST /api/v1/messages — authorship on behalf of (#1613, item C)", () => {
    it("without messages:on_behalf scope, the field is refused and NOTHING is sent", async () => {
    authenticated("token", ["mcp:read", "mcp:write"]);

    const res = await POST(pedido({ corpo: { on_behalf_of_user_id: PESSOA } }));

    expect(res.status).toBe(403);
    expect(mockedSend).not.toHaveBeenCalled();
  });

    it("the browser SESSION refuses the field — scope is for tokens", async () => {
    authenticated("session");

    const res = await POST(pedido({ corpo: { on_behalf_of_user_id: PESSOA } }));

    expect(res.status).toBe(403);
    expect(mockedSend).not.toHaveBeenCalled();
  });

    it("with scope and an ACTIVE agent+ member, sends and passes the person in ctx", async () => {
    authenticated("token", ["mcp:write", "messages:on_behalf"]);

    const res = await POST(pedido({ corpo: { on_behalf_of_user_id: PESSOA } }));

    expect(res.status).toBe(201);
    expect(mockedSend).toHaveBeenCalledTimes(1);
    // Both names are read on the server so they can be stored on the row: the bubble
    // draws "Fulano · via {token}" without a join.
    expect(mockedSend).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        onBehalfOf: { userId: PESSOA, userName: "Fulano da Silva", tokenName: "ERP Externo" },
      }),
      expect.anything(),
    );
  });

    it("a user from ANOTHER organization is refused (org comes from the token row)", async () => {
    authenticated("token", ["mcp:write", "messages:on_behalf"]);
    database.tabelas.user_organizations = [
      { user_id: PESSOA, organization_id: "outra-org", role: "admin", revoked_at: null },
    ];

    const res = await POST(pedido({ corpo: { on_behalf_of_user_id: PESSOA } }));

    expect(res.status).toBe(403);
    expect(mockedSend).not.toHaveBeenCalled();
  });

    it("a REVOKED member is refused", async () => {
    authenticated("token", ["mcp:write", "messages:on_behalf"]);
    database.tabelas.user_organizations[0]!.revoked_at = "2026-09-01T00:00:00.000Z";

    const res = await POST(pedido({ corpo: { on_behalf_of_user_id: PESSOA } }));

    expect(res.status).toBe(403);
    expect(mockedSend).not.toHaveBeenCalled();
  });

    it("a viewer (below attendant) is refused", async () => {
    authenticated("token", ["mcp:write", "messages:on_behalf"]);
    database.tabelas.user_organizations[0]!.role = "viewer";

    const res = await POST(pedido({ corpo: { on_behalf_of_user_id: PESSOA } }));

    expect(res.status).toBe(403);
    expect(mockedSend).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/messages — per-token pacing", () => {
    it("the browser session applies neither ceiling nor brake", async () => {
    authenticated("session");
    const res = await POST(pedido());
    expect(res.status).toBe(201);
    expect(mockedTeto).not.toHaveBeenCalled();
    expect(mockedSegurar).not.toHaveBeenCalled();
    expect(mockedRegistrar).not.toHaveBeenCalled();
  });

    it("a token passes through the brake before sending and counts the send", async () => {
    authenticated("token");
    const securedSend = { channelSessionId: SESSION_ID };
    mockedSegurar.mockResolvedValue(securedSend);

    const res = await POST(pedido());

    expect(res.status).toBe(201);
    expect(mockedTeto).toHaveBeenCalledWith("messages:tok:tok-1", expect.any(Number), expect.any(Number));
    expect(mockedTeto).toHaveBeenCalledWith(`messages:org:${ORG_ID}`, expect.any(Number), expect.any(Number));
    expect(mockedSegurar.mock.invocationCallOrder[0]!).toBeLessThan(
      mockedSend.mock.invocationCallOrder[0]!,
    );
    expect(mockedRegistrar).toHaveBeenCalledWith(expect.anything(), ORG_ID, securedSend, "sent");
  });

    it("a token above its call ceiling gets 429 without sending", async () => {
    authenticated("token");
    mockedTeto.mockResolvedValueOnce({ allowed: false } as never);

    const res = await POST(pedido());

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(mockedSend).not.toHaveBeenCalled();
  });

    it("a token above the organization ceiling gets 429 without sending", async () => {
    authenticated("token");
    mockedTeto.mockResolvedValueOnce({ allowed: true } as never); // token ok
    mockedTeto.mockResolvedValueOnce({ allowed: false } as never); // org limit

    const res = await POST(pedido());

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(mockedSend).not.toHaveBeenCalled();
  });

    it("when the number exceeds the daily ceiling, token gets 429 with Retry-After", async () => {
    authenticated("token");
    mockedSegurar.mockRejectedValue(
      new ApiError(
        429,
        "rate_limited",
        { motivo: "teto_diario", libera_em: "2026-09-23T03:00:00.000Z", retry_after_seconds: 43_200 },
        "req",
      ),
    );

    const res = await POST(pedido());

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("43200");
    const body = (await res.json()) as { error: { code: string; details?: { motivo?: string } } };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.details?.motivo).toBe("teto_diario");
    expect(mockedSend).not.toHaveBeenCalled();
  });

    it("422 janela_fechada reaches the BODY with details — integrators read `use` and the code", async () => {
    // The window refusal (#1614) only works if details cross the route: without
    // them, the integrator gets a 422 without knowing the approved-template path.
    authenticated("token");
    mockedSend.mockRejectedValue(
      new ApiError(
        422,
        "janela_fechada",
        {
          codigo: "janela_fechada",
          ultima_mensagem_do_cliente: "2026-09-20T10:00:00.000Z",
          use: "template",
          codigo_plataforma: "131047",
        },
        "req",
        "Janela de 24 horas fechada.",
      ),
    );

    const res = await POST(pedido());

    expect(res.status).toBe(422);
    const body = (await res.json()) as {
      error: { code: string; message: string; details?: Record<string, unknown> };
    };
    expect(body.error.code).toBe("janela_fechada");
    expect(body.error.details).toMatchObject({
      codigo: "janela_fechada",
      ultima_mensagem_do_cliente: "2026-09-20T10:00:00.000Z",
      use: "template",
      codigo_plataforma: "131047",
    });
    expect(mockedRegistrar).not.toHaveBeenCalled();
  });
});
