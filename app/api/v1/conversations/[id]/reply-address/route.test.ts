import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { enderecoDaUltimaRecebida } from "@/lib/channels/endereco-da-ultima-recebida";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
// The test channel "canal-com-chat" replies using the last inbound address;
// the real channel-specific rule lives in the channel endpoint.
vi.mock("@/lib/channels/endereco-da-ultima-recebida", () => ({
  enderecoDaUltimaRecebida: vi.fn(async () => null),
  respondePelaUltimaRecebida: (p: string | null | undefined) => p === "canal-com-chat",
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";

interface FixtureConfig {
  principal?: { phone_number: string; wa_lid?: string | null; is_personal?: boolean };
  extras?: Array<{ phone_number: string; wa_lid: string | null }>;
  provider?: string;
  isGroup?: boolean;
  semContato?: boolean;
}

/** Read fake: conversation, profile, and extras, always recording the organization filter. */
function fakeSupabase(config: FixtureConfig) {
  const filters: Array<{ tabela: string; coluna: string; valor: unknown }> = [];
  const selectedColumns: Record<string, string> = {};
  const responses: Record<string, unknown> = {
    conversations: {
      id: CONVERSATION,
      contact_id: config.semContato ? null : CONTACT,
      is_group: config.isGroup ?? false,
      channel_sessions: { provider: config.provider ?? "canal-com-chat" },
    },
    contacts: config.principal ?? null,
    contact_phones: config.extras ?? [],
  };
  return {
    filtros: filters,
    cliente: {
      from: (tableName: string) => {
        const q: Record<string, unknown> = {
          select: (columns: string) => {
            selectedColumns[tableName] = columns;
            return q;
          },
          eq: (column: string, value: unknown) => {
            filters.push({ tabela: tableName, coluna: column, valor: value });
            return q;
          },
          limit: () => q,
          // Like PostgREST: columns not requested by select are not returned.
          maybeSingle: async () => ({
            data:
              tableName === "contacts" && config.principal && !selectedColumns.contacts?.includes("is_personal")
                ? { ...config.principal, is_personal: undefined }
                : responses[tableName],
            error: null,
          }),
          then: (onSuccess: (v: unknown) => unknown, onError: (e: unknown) => unknown) =>
            Promise.resolve({ data: responses[tableName], error: null }).then(onSuccess, onError),
        };
        return q;
      },
    },
  };
}

function makeRequest() {
  return new NextRequest(`http://localhost/api/v1/conversations/${CONVERSATION}/reply-address`);
}

const ROUTE_CONTEXT = { params: Promise.resolve({ id: CONVERSATION }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG },
  } as never);
  vi.mocked(enderecoDaUltimaRecebida).mockResolvedValue(null);
});

describe("GET /api/v1/conversations/[id]/reply-address", () => {
  it("profile without extras → primary route, has_extras false", async () => {
    const { cliente: client } = fakeSupabase({ principal: { phone_number: "+5511999998888" }, extras: [] });
    vi.mocked(createClient).mockResolvedValue(client as never);
    const { GET } = await import("./route");

    const response = await GET(makeRequest(), ROUTE_CONTEXT);
    const body = (await response.json()) as { data: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(body.data).toEqual({
      phone_number: "+5511999998888",
      via: "principal",
      has_extras: false,
      follows_last_inbound: true,
    });
  });

  it("last inbound @c.us from a number no longer on the profile → primary, without exposing the unlinked number", async () => {
    vi.mocked(enderecoDaUltimaRecebida).mockResolvedValue("5521977776666@c.us");
    const { cliente: client } = fakeSupabase({
      principal: { phone_number: "+5511999998888" },
      extras: [{ phone_number: "+5515999998888", wa_lid: null }],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    const { GET } = await import("./route");

    const res = await GET(makeRequest(), ROUTE_CONTEXT);
    const body = (await res.json()) as { data: Record<string, unknown> };

    expect(body.data).toEqual({
      phone_number: "+5511999998888",
      via: "principal",
      has_extras: true,
      follows_last_inbound: true,
    });
  });

  it("last inbound @c.us → +digits, via ultima_recebida", async () => {
    vi.mocked(enderecoDaUltimaRecebida).mockResolvedValue("5515999998888@c.us");
    const { cliente: client } = fakeSupabase({
      principal: { phone_number: "+5511999998888" },
      extras: [{ phone_number: "+5515999998888", wa_lid: null }],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    const { GET } = await import("./route");

    const res = await GET(makeRequest(), ROUTE_CONTEXT);
    const body = (await res.json()) as { data: Record<string, unknown> };

    expect(body.data).toEqual({
      phone_number: "+5515999998888",
      via: "ultima_recebida",
      has_extras: true,
      follows_last_inbound: true,
    });
  });

  it("@lid belonging to an extra → the extra's number", async () => {
    vi.mocked(enderecoDaUltimaRecebida).mockResolvedValue("777666555444@lid");
    const { cliente: client } = fakeSupabase({
      principal: { phone_number: "+5511999998888", wa_lid: "111222333444" },
      extras: [{ phone_number: "+5515988887777", wa_lid: "777666555444" }],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    const { GET } = await import("./route");

    const res = await GET(makeRequest(), ROUTE_CONTEXT);
    const body = (await res.json()) as { data: Record<string, unknown> };

    expect(body.data.phone_number).toBe("+5515988887777");
    expect(body.data.via).toBe("ultima_recebida");
  });

  it("spec 21, D10: same 404 as sibling endpoints, with no phone number in the response", async () => {
    vi.mocked(enderecoDaUltimaRecebida).mockResolvedValue("5511999998888@c.us");
    const { cliente: client } = fakeSupabase({
      principal: { phone_number: "+5511999998888", is_personal: true },
      extras: [{ phone_number: "+5521977776666", wa_lid: null }],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    const { GET } = await import("./route");

    const res = await GET(makeRequest(), ROUTE_CONTEXT);
    const body = await res.text();

    expect(res.status).toBe(404);
    expect(body).toContain("not_found");
    expect(body).not.toContain("5511999998888");
    expect(body).not.toContain("5521977776666");
  });

  it("all queries filter by the session's organization", async () => {
    const { cliente: client, filtros: filters } = fakeSupabase({ principal: { phone_number: "+5511999998888" }, extras: [] });
    vi.mocked(createClient).mockResolvedValue(client as never);
    const { GET } = await import("./route");

    await GET(makeRequest(), ROUTE_CONTEXT);

    for (const table of ["conversations", "contacts", "contact_phones"]) {
      expect(filters).toContainEqual({ tabela: table, coluna: "organization_id", valor: ORG });
    }
  });
});
