import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { apiActiveOrganization } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { getContactHandler } from "../_handler";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({
  apiActiveOrganization: vi.fn(),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("../_handler", () => ({
  getContactHandler: vi.fn(),
  patchContactHandler: vi.fn(),
  deleteContactHandler: vi.fn(),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const CONTACT = "44444444-4444-4444-8444-444444444444";

/** Rows as returned by the database: the fake deliberately includes `wa_lid`. */
const ADDITIONAL_PHONE_ROWS = [
  {
    phone_number: "+5511988887777",
    type: "mobile",
    whatsapp: "yes",
    label: "Trabalho",
    source: "merge",
    wa_lid: "999888777666",
    created_at: "2026-10-02T10:00:00.000Z",
  },
  {
    phone_number: "+551133334444",
    type: "landline",
    whatsapp: "unknown",
    label: null,
    source: "manual",
    wa_lid: "111222333444",
    created_at: "2026-10-01T10:00:00.000Z",
  },
];

const PRIMARY_PHONE_ROW = { phone_type: "mobile", phone_whatsapp: "yes", phone_label: "Casa" };

/** Records each `eq` by table for the organization scope test. */
function fakeSupabase(filters: Array<{ tabela: string; coluna: string; valor: unknown }>, extras: unknown[]) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          filters.push({ tabela: table, coluna: column, valor: value });
          return q;
        },
        // Emulate the database's `order by created_at`; the route relies on it and doesn't reorder.
        order: async () => ({
          data:
            table === "contact_phones"
              ? [...extras].sort((a, b) =>
                  String((a as { created_at: string }).created_at).localeCompare(
                    String((b as { created_at: string }).created_at),
                  ),
                )
              : [],
          error: null,
        }),
        maybeSingle: async () => ({
          data: table === "contacts" ? PRIMARY_PHONE_ROW : null,
          error: null,
        }),
      };
      return q;
    },
  };
}

function reqGet() {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiActiveOrganization).mockResolvedValue({
    ok: true,
    org: { orgId: ORG, name: "Org", role: "agent" },
  } as never);
  vi.mocked(getContactHandler).mockResolvedValue({
    id: CONTACT,
    organization_id: ORG,
    name: "Client",
    phone_number: "+5511999998888",
  } as never);
});

describe("GET /api/v1/contacts/[id] — additional phone numbers", () => {
  it("returns additional phones in API format along with the primary type and WhatsApp status", async () => {
    const filters: Array<{ tabela: string; coluna: string; valor: unknown }> = [];
    vi.mocked(createClient).mockResolvedValue(fakeSupabase(filters, ADDITIONAL_PHONE_ROWS) as never);
    const { GET } = await import("./route");

    const res = await GET(reqGet(), { params: Promise.resolve({ id: CONTACT }) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Record<string, unknown> };

    expect(body.data.phone_type).toBe("celular");
    expect(body.data.phone_whatsapp).toBe("sim");
    // #4242, item 2: the response includes the primary label from the promoted number.
    expect(body.data.phone_label).toBe("Casa");
    // Order by created_at: the 01/10 number precedes the 02/10 number even
    // though the fake stored them in reverse order.
    expect(body.data.additional_phones).toEqual([
      {
        phone_number: "+551133334444",
        type: "fixo",
        whatsapp: "nao_sei",
        label: null,
        origin: "manual",
        created_at: "2026-10-01T10:00:00.000Z",
      },
      {
        phone_number: "+5511988887777",
        type: "celular",
        whatsapp: "sim",
        label: "Trabalho",
        origin: "fusao",
        created_at: "2026-10-02T10:00:00.000Z",
      },
    ]);
  });

  it("never returns wa_lid on an additional number or anywhere else in the response", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeSupabase([], ADDITIONAL_PHONE_ROWS) as never);
    const { GET } = await import("./route");

    const res = await GET(reqGet(), { params: Promise.resolve({ id: CONTACT }) });
    const text = await res.text();
    expect(text).not.toContain("wa_lid");
    expect(text).not.toContain("999888777666");
  });

  it("returns additional_phones [] when the contact has no additional numbers", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeSupabase([], []) as never);
    const { GET } = await import("./route");

    const res = await GET(reqGet(), { params: Promise.resolve({ id: CONTACT }) });
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data.additional_phones).toEqual([]);
  });

  it("filters both reads by organization and contact", async () => {
    const filters: Array<{ tabela: string; coluna: string; valor: unknown }> = [];
    vi.mocked(createClient).mockResolvedValue(fakeSupabase(filters, ADDITIONAL_PHONE_ROWS) as never);
    const { GET } = await import("./route");

    await GET(reqGet(), { params: Promise.resolve({ id: CONTACT }) });
    for (const table of ["contacts", "contact_phones"]) {
      const tableFilters = filters.filter((f) => f.tabela === table);
      expect(tableFilters).toContainEqual({ tabela: table, coluna: "organization_id", valor: ORG });
    }
    expect(filters).toContainEqual({ tabela: "contact_phones", coluna: "contact_id", valor: CONTACT });
  });
});
