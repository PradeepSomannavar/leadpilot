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

type Row = Record<string, unknown>;

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";
const SESSION = "22222222-2222-4222-8222-222222222222";
const KEY = "aaaaaaa1-1111-4111-8111-111111111111";

const PHONE = "+553284793302";
const OUTSIDE_CONTACT = "0bbbbbbb-2222-4222-8222-222222222222";
const IN_HOUSE_CONTACT = "aaaaaaaa-1111-4111-8111-111111111111";

/** What the handler received instead of a conversation: the double returns this id. */
const conversationFor = (contact: unknown) => `conversa-de-${String(contact)}`;

const mockedAuth = vi.mocked(resolveAuthDual);
const mockedAdmin = vi.mocked(createAdminClient);
const mockedCap = vi.mocked(checkRateLimit);
const mockedSend = vi.mocked(sendMessageHandler);

function idempotencyDatabase() {
  const tables: { idempotency_keys: Row[] } = { idempotency_keys: [] };

  const from = (name: string) => {
    const rows = (tables as Record<string, Row[]>)[name] ?? [];
    const eq: Array<[string, unknown]> = [];
    const isNull: Array<[string, unknown]> = [];
    let gt: [string, unknown] | null = null;
    let patch: Row | null = null;
    let inserting: Row | null = null;

    const matches = (l: Row) =>
      eq.every(([c, v]) => l[c] === v) &&
      isNull.every(([c, v]) => l[c] === v) &&
      (gt ? String(l[gt[0]]) > String(gt[1]) : true);
    const apply = () => {
      if (patch) {
        for (const l of rows.filter(matches)) Object.assign(l, patch);
        patch = null;
      }
      if (inserting) {
        rows.push(inserting);
        inserting = null;
      }
    };

    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (c: string, v: unknown) => (eq.push([c, v]), b);
    b.is = (c: string, v: unknown) => (isNull.push([c, v]), b);
    b.gt = (c: string, v: unknown) => ((gt = [c, v]), b);
    b.insert = (l: Row) => ((inserting = l), b);
    b.update = (p: Row) => ((patch = p), b);
    b.maybeSingle = async () => {
      apply();
      return { data: rows.find(matches) ?? null, error: null };
    };
    b.single = async () => {
      apply();
      const l = rows.find(matches);
      return { data: l ?? null, error: l ? null : { message: "no rows" } };
    };
    b.then = (onOk: (v: unknown) => unknown, onError: (e: unknown) => unknown) => {
      apply();
      return Promise.resolve({ data: null, error: null }).then(onOk, onError);
    };
    return b;
  };

  return { tabelas: tables, supabase: { from } };
}

// ─── Resolver database (the admin, which the route uses only at the phone boundary) ──
type Filter = { tabela: string; coluna: string; valor: unknown };

function resolverDatabase(rows: {
  contacts?: Row[];
  contact_phones?: Row[];
  channel_sessions?: Row[];
} = {}) {
  const tables: Record<string, Row[]> = {
    contacts: rows.contacts ?? [
      // The OUTSIDE one first: see the `TELEFONE` comment.
      {
        id: OUTSIDE_CONTACT,
        organization_id: OTHER_ORG,
        phone_number: PHONE,
        is_merged_into: null,
        is_personal: false,
      },
      {
        id: IN_HOUSE_CONTACT,
        organization_id: ORG,
        phone_number: PHONE,
        is_merged_into: null,
        is_personal: false,
      },
    ],
    contact_phones: rows.contact_phones ?? [],
    channel_sessions: rows.channel_sessions ?? [
      {
        id: SESSION,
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

  const filters: Filter[] = [];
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
    b.then = (onOk: (v: unknown) => unknown, onError: (e: unknown) => unknown) =>
      Promise.resolve({ data: limit(), error: null }).then(onOk, onError);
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

function request(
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
const BY_PHONE = { phone_number: PHONE, type: "text", body: "Ligação perdida de +55 32 98479-3302" };
const BY_CONVERSATION = { conversation_id: CONVERSATION, type: "text", body: "Hi!" };

beforeEach(() => {
  vi.clearAllMocks();
  mockedCap.mockResolvedValue({ allowed: true } as never);
  mockedSend.mockResolvedValue({ id: "m1", status: "sent", conversation_id: CONVERSATION } as never);
});

describe("POST /api/v1/messages — only `conversation_id`: the old contract, byte for byte", () => {
    it("sends to the body's conversation and does NOT use the phone resolver", async () => {
    authenticated();

    const res = await POST(request(BY_CONVERSATION));

    expect(res.status).toBe(201);
    expect(mockedSend).toHaveBeenCalledTimes(1);
    expect(mockedSend.mock.calls[0]![2]).toEqual({
      conversation_id: CONVERSATION,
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

    const res = await POST(request(BY_PHONE));

    expect(res.status).toBe(201);
    expect(mockedSend).toHaveBeenCalledTimes(1);
    // The conversation passed to the handler is from THIS organization's record, opened
    // by `fn_service_begin` — not a conversation invented by the route.
    expect(mockedSend.mock.calls[0]![2]).toEqual({
      conversation_id: conversationFor(IN_HOUSE_CONTACT),
      type: "text",
      body: BY_PHONE.body,
    });
    // One opening, not two: the helper is the single point, and it runs once.
    expect(resolver.rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(1);
    expect(resolver.rpcs[0]!.args.p_contact).toBe(IN_HOUSE_CONTACT);
    // `phone_number` belongs to the ROUTE boundary: the handler doesn't see it.
    expect(mockedSend.mock.calls[0]![2]).not.toHaveProperty("phone_number");
  });

    it("the SAME organization lookup: the phone exists in both, and the outside one isn't reached", async () => {
    authenticated();

    const res = await POST(request(BY_PHONE));

    expect(res.status).toBe(201);
    expect(resolver.rpcs[0]!.args.p_contact).toBe(IN_HOUSE_CONTACT);
    expect(resolver.rpcs[0]!.args.p_contact).not.toBe(OUTSIDE_CONTACT);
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

    const res = await POST(request({ ...BY_PHONE, conversation_id: CONVERSATION }, { chave: KEY }));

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

    const res = await POST(request({ type: "text", body: "Hi!" }));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; details?: unknown } };
    expect(body.error.code).toBe("validation_error");
    expect(body.error.details).toBeDefined();
    expect(mockedSend).not.toHaveBeenCalled();
    expect(resolver.rpcs).toHaveLength(0);
  });

    it("an empty phone isn't a valid identifier", async () => {
    authenticated();

    const res = await POST(request({ phone_number: "   ", body: "Hi!" }));

    expect(res.status).toBe(422);
    expect(mockedSend).not.toHaveBeenCalled();
    expect(resolver.rpcs).toHaveLength(0);
  });
});

describe("POST /api/v1/messages — Idempotency-Key at the phone boundary (#1613 preserved)", () => {
    it("same key and same body: ONE send, ONE conversation opened, the SAME response", async () => {
    authenticated();

    const firstResponse = await POST(request(BY_PHONE, { chave: KEY }));
    const secondResponse = await POST(request(BY_PHONE, { chave: KEY }));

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

    await POST(request(BY_PHONE, { chave: KEY }));
    const secondResponse = await POST(
      request({ ...BY_PHONE, body: "Outro aviso, mesmo callId." }, { chave: KEY }),
    );

    expect(secondResponse.status).toBe(409);
    const body = (await secondResponse.json()) as { error: { code: string } };
    expect(body.error.code).toBe("idempotency_conflict");
    expect(mockedSend).toHaveBeenCalledTimes(1);
    expect(resolver.rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(1);
  });

    it("the hash comes from the body that ARRIVED: the same key by phone and conversation conflicts", async () => {
    authenticated();

    await POST(request(BY_PHONE, { chave: KEY }));
    const secondResponse = await POST(
      request({ conversation_id: CONVERSATION, type: "text", body: BY_PHONE.body }, { chave: KEY }),
    );

    expect(secondResponse.status).toBe(409);
    expect(mockedSend).toHaveBeenCalledTimes(1);
  });
});
