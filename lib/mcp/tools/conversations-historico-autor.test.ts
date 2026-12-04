import { beforeEach, describe, expect, it, vi } from "vitest";

const createSignedUrl = vi.fn();
const membersOfOrg = vi.fn();
const getUserById = vi.fn();

const queries = { vinculo: 0, nomes: 0, storage: 0 };
let members: Record<string, string[]> = {};
const NAMES: Record<string, string> = {};

function adminFake() {
  return {
    from: (table: string) => {
      if (table !== "user_organizations") throw new Error(`tabela inesperada: ${table}`);
      return {
        select: () => ({
          eq: (_column: string, orgId: string) => ({
            in: async (_c: string, ids: string[]) => {
              queries.vinculo += 1;
              membersOfOrg(orgId, ids);
              return {
                data: ids
                  .filter((id) => (members[orgId] ?? []).includes(id))
                  .map((user_id) => ({ user_id })),
                error: null,
              };
            },
          }),
        }),
      };
    },
    rpc: async (functionValue: string, args: { p_org: string; p_ids: string[] }) => {
      if (functionValue !== "fn_nomes_dos_membros") throw new Error(`função inesperada: ${functionValue}`);
      queries.vinculo += 1;
      membersOfOrg(args.p_org, args.p_ids);
      return {
        data: args.p_ids
          .filter((id) => (members[args.p_org] ?? []).includes(id))
          .map((user_id) => ({ user_id, full_name: NAMES[user_id] ?? null })),
        error: null,
      };
    },
    auth: {
      admin: {
        getUserById: async (id: string) => {
          queries.nomes += 1;
          getUserById(id);
          if (!NAMES[id]) return { data: { user: null }, error: { message: "no name" } };
          return { data: { user: { user_metadata: { full_name: NAMES[id] } } }, error: null };
        },
      },
    },
    storage: {
      from: () => ({
        createSignedUrl: async () => {
          queries.storage += 1;
          return { data: { signedUrl: "https://s/assinado" }, error: null };
        },
      }),
    },
  };
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminFake() }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ listMessagesHandler: vi.fn() }));
vi.mock("@/app/api/v1/conversations/_handler", () => ({
  getConversationHandler: vi.fn(),
  listConversationsHandler: vi.fn(),
}));
vi.mock("@/lib/audit", async () => {
  const real = await vi.importActual<Record<string, unknown>>("@/lib/audit");
  return { ...real, isServiceRoleConfigured: () => true };
});

import { listMessagesHandler } from "@/app/api/v1/messages/_handler";
import { ensureScope, McpAuthError } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

import { crmGetConversationHistory } from "./conversations";

const mockedList = vi.mocked(listMessagesHandler);
const CONVERSATION_ID = "55555555-5555-4555-8555-555555555555";
const ORG = "org-do-chamador";

const ctx = {
  organizationId: ORG,
  role: "agent",
  actor: { type: "api_token", id: "tok" },
  apiTokenId: "tok",
  tokenScopes: ["mcp:read"],
  requestId: "req",
  supabase: adminFake(),
} as unknown as McpContext;

const msg = (o: Record<string, unknown>) => ({
  id: "m",
  direction: "inbound",
  type: "text",
  body: null,
  media_url: null,
  media_mime: null,
  media_size_bytes: null,
  media_storage_path: null,
  media_derived_text: null,
  media_derived_status: null,
  sent_via: "user",
  sent_by_user_id: null,
  sent_at: "2026-11-05T12:00:00Z",
  status: "delivered",
  ...o,
});

async function history(context: McpContext, messages: Record<string, unknown>[], q = {}) {
  mockedList.mockResolvedValue({
    messages: messages,
    cursor: null,
    has_more: false,
  } as never);
  return (await crmGetConversationHistory.handler(
    { conversation_id: CONVERSATION_ID, limit: 20, ...q } as never,
    context,
  )) as { messages: Array<Record<string, unknown>>; cursor: unknown; has_more: boolean };
}

beforeEach(() => {
  queries.vinculo = 0;
  queries.nomes = 0;
  queries.storage = 0;
  membersOfOrg.mockClear();
  getUserById.mockClear();
  createSignedUrl.mockClear();
  mockedList.mockReset();
  members = { [ORG]: ["u-andreia", "u-thamyres"] };
  for (const k of Object.keys(NAMES)) delete NAMES[k];
  NAMES["u-andreia"] = "Andreia Cristina de Souza";
  NAMES["u-thamyres"] = "Thamyres";
});

describe("#4077 — autor of the message in the histórico MCP", () => {
  it("message of pessoa of the equipe leaves with the id and the name; the of the cliente leaves without autor", async () => {
    const out = await history(ctx, [
      msg({ id: "in", direction: "inbound", body: "bom dia" }),
      msg({ id: "out", direction: "outbound", sent_via: "user", sent_by_user_id: "u-andreia" }),
    ]);

    expect(out.messages[1]).toMatchObject({
      id: "out",
      sent_by_user_id: "u-andreia",
      sent_by_user_name: "Andreia Cristina de Souza",
    });
    expect(out.messages[0]).toMatchObject({
      id: "in",
      sent_by_user_id: null,
      sent_by_user_name: null,
    });
  });

  it("áudio transcrito vem with the texto; áudio still without transcriçãthe diz the estado and nãthe inventa", async () => {
    const out = await history(
      { ...ctx, tokenScopes: ["mcp:read", "messages:derived:read"] } as McpContext,
      [
        msg({
          id: "pronto",
          type: "audio",
          direction: "inbound",
          media_url: "https://gateway/a",
          media_storage_path: "p/a.ogg",
          media_derived_status: "ready",
          media_derived_text: "quero fechar os 300",
        }),
        msg({
          id: "pendente",
          type: "audio",
          direction: "inbound",
          media_url: "https://gateway/b",
          media_storage_path: "p/b.ogg",
          media_derived_status: "pending",
        }),
      ],
    );

    expect(out.messages[0]).toMatchObject({
      media_derived_status: "ready",
      media_derived_text: "quero fechar os 300",
    });
    expect(out.messages[1]).toMatchObject({
      media_derived_status: "pending",
      media_derived_text: null,
    });
  });

  it("message without míday nãthe ganha field derivado without the escopo próprio", async () => {
    const out = await history(ctx, [msg({ id: "texto", body: "oi" })]);

    expect(out.messages[0]).not.toHaveProperty("media_derived_text");
    expect(out.messages[0]).not.toHaveProperty("media_derived_status");
    expect(out.messages[0]).toMatchObject({ media_status: "none" });
  });

  it("the consulta by página — none call by autor nem by message", async () => {
    await history(ctx, [
      msg({ id: "m1", direction: "outbound", sent_by_user_id: "u-andreia" }),
      msg({ id: "m2", direction: "outbound", sent_by_user_id: "u-andreia" }),
      msg({ id: "m3", direction: "outbound", sent_by_user_id: "u-thamyres" }),
      msg({ id: "m4", direction: "outbound", sent_by_user_id: "u-andreia" }),
    ]);

    expect(queries.vinculo).toBe(1);


    expect(queries.nomes).toBe(0);
    expect(membersOfOrg).toHaveBeenCalledWith(ORG, ["u-andreia", "u-thamyres"]);
  });

  it("IA, automaçãthe, sistema and celular nãthe pagam lookup and saem with name vazio", async () => {
    const out = await history(ctx, [
      msg({ id: "ia", direction: "outbound", sent_via: "ai", sent_by_user_id: null }),
      msg({ id: "auto", direction: "outbound", sent_via: "automation", sent_by_user_id: null }),
      msg({ id: "sis", direction: "outbound", sent_via: "system", sent_by_user_id: null }),
      msg({ id: "cel", direction: "outbound", sent_via: "external_device", sent_by_user_id: null }),
    ]);

    expect(queries.vinculo).toBe(0);
    expect(queries.nomes).toBe(0);
    expect(out.messages.map((m) => m.sent_by_user_name)).toEqual([null, null, null, null]);
  });

  it("autor of OUTRA organizaçãthe leaves without name: the id nãthe vira name in the resposta", async () => {
    const out = await history(ctx, [
      msg({ id: "de-fora", direction: "outbound", sent_by_user_id: "u-de-fora" }),
    ]);

    expect(out.messages[0]).toMatchObject({
      sent_by_user_id: "u-de-fora",
      sent_by_user_name: null,
    });
    expect(getUserById).not.toHaveBeenCalled();
  });

  it("name nãthe resolvido nãthe derruba the histórico: leaves vazio and the id continues being the verdade", async () => {
    delete NAMES["u-thamyres"];
    const out = await history(ctx, [
      msg({ id: "m1", direction: "outbound", sent_by_user_id: "u-thamyres" }),
    ]);

    expect(out.messages[0]).toMatchObject({
      sent_by_user_id: "u-thamyres",
      sent_by_user_name: null,
    });
  });

  it("limite, cursor, `cursor` and `has_more` passam iguais to the of before", async () => {
    mockedList.mockResolvedValue({
      messages: [msg({ id: "m1", body: "oi" })],
      cursor: "proximo",
      has_more: true,
    } as never);
    const out = (await crmGetConversationHistory.handler(
      { conversation_id: CONVERSATION_ID, limit: 5, cursor: "atual" } as never,
      ctx,
    )) as { messages: unknown[]; cursor: unknown; has_more: boolean };

    expect(mockedList).toHaveBeenCalledWith(expect.anything(), expect.anything(), CONVERSATION_ID, {
      limit: 5,
      cursor: "atual",
    });
    expect(out).toMatchObject({ cursor: "proximo", has_more: true });
    expect(out.messages).toHaveLength(1);
  });

  it("chamador without `mcp:read` continues recusado", () => {
    expect(crmGetConversationHistory.requiresScope).toBe("mcp:read");
    expect(() => ensureScope([], "mcp:read")).toThrow(McpAuthError);
  });
});
