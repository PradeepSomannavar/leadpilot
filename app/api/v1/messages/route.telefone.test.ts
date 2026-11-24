import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/api/auth-dual", () => ({ resolveAuthDual: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/messaging/ritmo-do-envio-por-token", () => ({
  depsDoRitmo: vi.fn(async () => ({})),
  segurarEnvioPorToken: vi.fn(async () => null),
  registrarEnvioPorToken: vi.fn(async () => {}),
}));
vi.mock("./_handler", () => ({ sendMessageHandler: vi.fn() }));

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { resolveAuthDual } from "@/lib/api/auth-dual";
import { PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";
import { createAdminClient } from "@/lib/supabase/admin";

import { sendMessageHandler } from "./_handler";
import { POST } from "./route";

type Linha = Record<string, unknown>;

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "99999999-9999-4999-8999-999999999999";
const CONVERSA = "44444444-4444-4444-8444-444444444444";
const SESSAO = "22222222-2222-4222-8222-222222222222";
const CHAVE = "aaaaaaa1-1111-4111-8111-111111111111";

const TELEFONE = "+553284793302";
const CONTATO_DE_FORA = "0bbbbbbb-2222-4222-8222-222222222222";
const CONTATO_DA_CASA = "aaaaaaaa-1111-4111-8111-111111111111";

/** What the handler received instead of a conversation: the double returns this id. */
const conversationFor = (contact: unknown) => `conversa-de-${String(contact)}`;

const mockedAuth = vi.mocked(resolveAuthDual);
const mockedAdmin = vi.mocked(createAdminClient);
const mockedTeto = vi.mocked(checkRateLimit);
const mockedSend = vi.mocked(sendMessageHandler);

function idempotencyDatabase() {
  const tables: { idempotency_keys: Linha[] } = { idempotency_keys: [] };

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

  return { tabelas: tables, supabase: { from } };
}

// ─── Resolver database (the admin, which the route uses only at the phone boundary) ──
type Filtro = { tabela: string; coluna: string; valor: unknown };

function resolverDatabase(rows: {
  contacts?: Linha[];
  contact_phones?: Linha[];
  channel_sessions?: Linha[];
} = {}) {
  const tables: Record<string, Linha[]> = {
    contacts: rows.contacts ?? [
      // The OUTSIDE one first: see the `TELEFONE` comment.
      {
        id: CONTATO_DE_FORA,
        organization_id: OUTRA_ORG,
        phone_number: TELEFONE,
        is_merged_into: null,
        is_personal: false,
      },
      {
        id: CONTATO_DA_CASA,
        organization_id: ORG,
        phone_number: TELEFONE,
        is_merged_into: null,
        is_personal: false,
      },
    ],
    contact_phones: rows.contact_phones ?? [],
    channel_sessions: rows.channel_sessions ?? [
      {
        id: SESSAO,
        organization_id: ORG,
        provider: PROVIDERS_DE_TELEFONE[0],
        status: "WORKING",
        metadata: null,
        archived_at: null,
        created_at: "2026-06-01T00:00:00Z",
      },
    ],
    organizations: [],
  };

  const filters: Filtro[] = [];
  const rpcCalls: Array<{ nome: string; args: Record<string, unknown> }> = [];

  const from = (table: string) => {
    let current = [...(tables[table] ?? [])];
    let ceiling: number | null = null;
    const b: Record<string, unknown> = {};
    const limit = () => (ceiling === null ? current : current.slice(0, ceiling));
    b.select = () => b;
    b.eq = (column: string, value: unknown) => {
      filters.push({ tabela: table, coluna: column, valor: value });
      current = current.filter((l) => l[column] === value);
      return b;
    };
    b.in = (column: string, values: unknown[]) => {
      filters.push({ tabela: table, coluna: column, valor: values });
      current = current.filter((l) => values.includes(l[column]));
      return b;
    };
    b.is = (column: string, value: unknown) => {
      filters.push({ tabela: table, coluna: column, valor: value });
      current = current.filter((l) => (l[column] ?? null) === value);
      return b;
    };
    b.order = (column: string) => {
      current = [...current].sort((a, z) =>
        String(a[column] ?? "").localeCompare(String(z[column] ?? "")),
      );
      return b;
    };
    b.limit = (n: number) => {
      ceiling = n;
      return b;
    };
    b.maybeSingle = async () => ({ data: limit()[0] ?? null, error: null });
    b.then = (comOk: (v: unknown) => unknown, comErro: (e: unknown) => unknown) =>
      Promise.resolve({ data: limit(), error: null }).then(comOk, comErro);
    return b;
  };

  const rpc = async (name: string, args: Record<string, unknown> = {}) => {
    rpcCalls.push({ nome: name, args });
    return {
      data: {
        organization_id: args.p_org,
        contact_id: args.p_contact,
        conversation_id: conversationFor(args.p_contact),
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
        status: "open",
        demanda_fechada_em: null,
      },
      error: null,
    };
  };

  return { db: { from, rpc }, filtros: filters, rpcs: rpcCalls };
}

let idempotency = idempotencyDatabase();
let resolver = resolverDatabase();

function authenticated() {
  idempotency = idempotencyDatabase();
  resolver = resolverDatabase();
  mockedAdmin.mockImplementation(() => resolver.db as never);
  mockedAuth.mockResolvedValue({
    ok: true,
    organizationId: ORG,
    actor: { type: "api_token", id: "tok-1" },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: idempotency.supabase as any,
    via: "token",
    scopes: ["mcp:read", "mcp:write"],
    apiTokenId: "tok-1",
  });
}

function pedido(
  body: Record<string, unknown>,
  options: { chave?: string } = {},
): NextRequest {
  return new NextRequest("http://localhost/api/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(options.chave ? { "Idempotency-Key": options.chave } : {}),
    },
    body: JSON.stringify(body),
  });
}

/** The body the DeskVoice connector sends, already translated for the new route. */
const POR_TELEFONE = { phone_number: TELEFONE, type: "text", body: "Ligação perdida de +55 32 98479-3302" };
const POR_CONVERSA = { conversation_id: CONVERSA, type: "text", body: "Hi!" };

beforeEach(() => {
  vi.clearAllMocks();
  mockedTeto.mockResolvedValue({ allowed: true } as never);
  mockedSend.mockResolvedValue({ id: "m1", status: "sent", conversation_id: CONVERSA } as never);
});

describe("POST /api/v1/messages — only `conversation_id`: the old contract, byte for byte", () => {
    it("sends to the body's conversation and does NOT use the phone resolver", async () => {
    authenticated();

    const res = await POST(pedido(POR_CONVERSA));

    expect(res.status).toBe(201);
    expect(mockedSend).toHaveBeenCalledTimes(1);
    expect(mockedSend.mock.calls[0]![2]).toEqual({
      conversation_id: CONVERSA,
      type: "text",
      body: "Hi!",
    });
    // No conversation was opened, no contact was queried: the
    // old path gained no side effect.
    expect(resolver.rpcs).toHaveLength(0);
    expect(resolver.filtros.filter((f) => f.tabela === "contacts")).toHaveLength(0);
  });
});

describe("POST /api/v1/messages — only `phone_number`: the new route (#4513)", () => {
    it("resolves contact + conversation through the single helper and passes the conversation to the handler", async () => {
    authenticated();

    const res = await POST(pedido(POR_TELEFONE));

    expect(res.status).toBe(201);
    expect(mockedSend).toHaveBeenCalledTimes(1);
    // The conversation passed to the handler is from THIS organization's record, opened
    // by `fn_service_begin` — not a conversation invented by the route.
    expect(mockedSend.mock.calls[0]![2]).toEqual({
      conversation_id: conversationFor(CONTATO_DA_CASA),
      type: "text",
      body: POR_TELEFONE.body,
    });
    // One opening, not two: the helper is the single point, and it runs once.
    expect(resolver.rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(1);
    expect(resolver.rpcs[0]!.args.p_contact).toBe(CONTATO_DA_CASA);
    // `phone_number` belongs to the ROUTE boundary: the handler doesn't see it.
    expect(mockedSend.mock.calls[0]![2]).not.toHaveProperty("phone_number");
  });

    it("the SAME organization lookup: the phone exists in both, and the outside one isn't reached", async () => {
    authenticated();

    const res = await POST(pedido(POR_TELEFONE));

    expect(res.status).toBe(201);
    expect(resolver.rpcs[0]!.args.p_contact).toBe(CONTATO_DA_CASA);
    expect(resolver.rpcs[0]!.args.p_contact).not.toBe(CONTATO_DE_FORA);
    // And scope is a real query filter, not a lucky sort order.
    expect(resolver.filtros).toContainEqual({
      tabela: "contacts",
      coluna: "organization_id",
      valor: ORG,
    });
  });
});

describe("POST /api/v1/messages — both identifiers together are AMBIGUOUS", () => {
    it("refuses with 422 `ambiguous_target` without sending, opening a conversation or writing a receipt", async () => {
    authenticated();

    const res = await POST(pedido({ ...POR_TELEFONE, conversation_id: CONVERSA }, { chave: CHAVE }));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("ambiguous_target");
    expect(mockedSend).not.toHaveBeenCalled();
    expect(resolver.rpcs).toHaveLength(0);
    expect(idempotency.tabelas.idempotency_keys).toHaveLength(0);
  });
});

describe("POST /api/v1/messages — neither identifier", () => {
    it("refuses with named 422 `validation_error`, not 500", async () => {
    authenticated();

    const res = await POST(pedido({ type: "text", body: "Hi!" }));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; details?: unknown } };
    expect(body.error.code).toBe("validation_error");
    expect(body.error.details).toBeDefined();
    expect(mockedSend).not.toHaveBeenCalled();
    expect(resolver.rpcs).toHaveLength(0);
  });

    it("an empty phone isn't a valid identifier", async () => {
    authenticated();

    const res = await POST(pedido({ phone_number: "   ", body: "Hi!" }));

    expect(res.status).toBe(422);
    expect(mockedSend).not.toHaveBeenCalled();
    expect(resolver.rpcs).toHaveLength(0);
  });
});

describe("POST /api/v1/messages — Idempotency-Key at the phone boundary (#1613 preserved)", () => {
    it("same key and same body: ONE send, ONE conversation opened, the SAME response", async () => {
    authenticated();

    const firstResponse = await POST(pedido(POR_TELEFONE, { chave: CHAVE }));
    const secondResponse = await POST(pedido(POR_TELEFONE, { chave: CHAVE }));

    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(201);
    expect(mockedSend).toHaveBeenCalledTimes(1);
    // The key covers the open-conversation + send PAIR: replay must not open
    // a second conversation or create a second contact.
    expect(resolver.rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(1);
    expect(await secondResponse.json()).toEqual(await firstResponse.json());
  });

    it("same key and DIFFERENT body: 409 idempotency_conflict and no resend", async () => {
    authenticated();

    await POST(pedido(POR_TELEFONE, { chave: CHAVE }));
    const secondResponse = await POST(
      pedido({ ...POR_TELEFONE, body: "Outro aviso, mesmo callId." }, { chave: CHAVE }),
    );

    expect(secondResponse.status).toBe(409);
    const body = (await secondResponse.json()) as { error: { code: string } };
    expect(body.error.code).toBe("idempotency_conflict");
    expect(mockedSend).toHaveBeenCalledTimes(1);
    expect(resolver.rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(1);
  });

    it("the hash comes from the body that ARRIVED: the same key by phone and conversation conflicts", async () => {
    authenticated();

    await POST(pedido(POR_TELEFONE, { chave: CHAVE }));
    const secondResponse = await POST(
      pedido({ conversation_id: CONVERSA, type: "text", body: POR_TELEFONE.body }, { chave: CHAVE }),
    );

    expect(secondResponse.status).toBe(409);
    expect(mockedSend).toHaveBeenCalledTimes(1);
  });
});
