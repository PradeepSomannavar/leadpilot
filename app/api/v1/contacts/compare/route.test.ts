import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ apiActiveOrganization: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Row = Record<string, unknown>;

function record(id: string, overrides: Row = {}): Row {
  return {
    id,
    organization_id: ORG_ID,
    name: `Ficha ${id.slice(0, 2)}`,
    display_name: null,
    address_book_name: null,
    email: null,
    phone_number: "+5531999990000",
    source: "prospecting",
    source_metadata: { maps_url: "https://maps.example.com/x" },
    custom_fields: { link_site: "https://empresa.example.com/", outro_campo: "não sai" },
    created_at: "2026-01-01T00:00:00.000Z",
    last_activity_at: null,
    is_merged_into: null,
    is_anonymized: false,
    ...overrides,
  };
}

function fakeSupabase(rowsByTable: Record<string, Row[]>, counts: Record<string, number> = {}) {
  const queries: Array<{ tabela: string; filtros: Array<[string, unknown]> }> = [];
  const client = {
    from(table: string) {
      const entry = { tabela: table, filtros: [] as Array<[string, unknown]> };
      queries.push(entry);
      const predicates: Array<(l: Row) => boolean> = [];
      const builder: Record<string, unknown> = {};
      let head = false;
      builder.select = (_c: string, options?: { head?: boolean }) => {
        head = options?.head === true;
        return builder;
      };
      builder.eq = (column: string, value: unknown) => {
        entry.filtros.push([column, value]);
        predicates.push((l) => l[column] === value);
        return builder;
      };
      builder.in = (column: string, values: unknown[]) => {
        entry.filtros.push([column, values]);
        predicates.push((l) => values.includes(l[column]));
        return builder;
      };
      const resolve = () => {
        const rows = (rowsByTable[table] ?? []).filter((l) => predicates.every((p) => p(l)));
        if (head) return Promise.resolve({ data: null, error: null, count: counts[table] ?? 0 });
        return Promise.resolve({ data: rows, error: null, count: null });
      };
      builder.then = (cb: (v: unknown) => unknown) => resolve().then(cb);
      return builder;
    },
  };
  return { consultas: queries, client };
}

beforeEach(() => {
  vi.mocked(loadAuthUser).mockResolvedValue({
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "viewer" }],
  } as never);
  vi.mocked(apiActiveOrganization).mockResolvedValue({ ok: true, org: { orgId: ORG_ID, name: "Org" } } as never);
});

function request(ids: string | null): NextRequest {
  const qs = ids === null ? "" : `?ids=${encodeURIComponent(ids)}`;
  return new NextRequest(`http://localhost/api/v1/contacts/compare${qs}`);
}

async function callRoute(ids: string | null): Promise<Response> {
  const { GET } = await import("./route");
  return GET(request(ids));
}

describe("GET /contacts/compare: request shape", () => {
  it("returns 422 for a single ID without querying the database", async () => {
    const { client } = fakeSupabase({ contacts: [record(A)] });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await callRoute(A);

    expect(res.status).toBe(422);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("returns 422 for the same ID twice", async () => {
    const res = await callRoute(`${A},${A}`);
    expect(res.status).toBe(422);
  });
});

describe("GET /contacts/compare: session visibility", () => {
  it("returns 404 when only one record is visible to the session", async () => {
    // RLS lets the session see only A; B may belong to another organization or not exist.
    const { client } = fakeSupabase({ contacts: [record(A)] });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await callRoute(`${A},${B}`);

    expect(res.status).toBe(404);
  });

  it("treats a merged record as not found and returns 404", async () => {
    // Mutation check: omitting the `is_merged_into` filter exposes the tombstone in the comparison.
    const { client } = fakeSupabase({
      contacts: [record(A), record(B, { is_merged_into: A })],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await callRoute(`${A},${B}`);

    expect(res.status).toBe(404);
  });
});

describe("GET /contacts/compare: prospecting read scope", () => {
  it("queries prospecting by the SESSION organization and only the IDs the session read", async () => {
    // Mutation check: querying prospecting by request IDs (without the session read) or without
    // `eq("organization_id")` makes this test fail.
    const { client } = fakeSupabase({ contacts: [record(A), record(B)] }, { conversations: 0 });
    vi.mocked(createClient).mockResolvedValue(client as never);
    const prospecting = fakeSupabase({
      prospecting_candidates: [
        { contact_id: A, organization_id: ORG_ID, data: { category: "Odontologia", website: "https://a.example.com" } },
        { contact_id: "ffffffff-ffff-4fff-8fff-ffffffffffff", organization_id: ORG_ID, data: { category: "Other" } },
      ],
    });
    vi.mocked(createAdminClient).mockReturnValue(prospecting.client as never);

    const res = await callRoute(`${A},${B}`);
    const json = (await res.json()) as { data: { contatos: Array<{ id: string; prospeccao: { categorias: string[]; sites: string[] } }> } };

    expect(res.status).toBe(200);
    const prospectingQuery = prospecting.consultas.find((c) => c.tabela === "prospecting_candidates");
    expect(prospectingQuery?.filtros).toContainEqual(["organization_id", ORG_ID]);
    const requestedIds = prospectingQuery?.filtros.find(([column]) => column === "contact_id")?.[1] as string[];
    expect(requestedIds.slice().sort()).toEqual([A, B].sort());
    // The candidate from another record must not leak into the response.
    const contactA = json.data.contatos.find((c) => c.id === A)!;
    expect(contactA.prospeccao.categorias).toEqual(["Odontologia"]);
    expect(contactA.prospeccao.sites).toEqual(["https://a.example.com"]);
  });

  it("does not return all of custom_fields or source_metadata", async () => {
    const { client } = fakeSupabase({ contacts: [record(A), record(B)] });
    vi.mocked(createClient).mockResolvedValue(client as never);
    vi.mocked(createAdminClient).mockReturnValue(fakeSupabase({}).client as never);

    const json = (await (await callRoute(`${A},${B}`)).json()) as { data: { contatos: Array<Record<string, unknown>> } };

    const contact = json.data.contatos[0]!;
    expect(contact).not.toHaveProperty("custom_fields");
    expect(contact).not.toHaveProperty("source_metadata");
    expect(contact.maps_url).toBe("https://maps.example.com/x");
    // Only the displayable link passes through; the non-link field is left out.
    expect(contact.links).toEqual([{ tipo: "site", href: "https://empresa.example.com/" }]);
  });
});
