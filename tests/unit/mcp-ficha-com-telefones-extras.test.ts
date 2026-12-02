import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/api/v1/contacts/_handler", () => ({
  getContactHandler: vi.fn(),
  listContactsHandler: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { getContactHandler } from "@/app/api/v1/contacts/_handler";
import { crmGetContact } from "@/lib/mcp/tools/contacts";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "33333333-3333-4333-8333-333333333333";

const CONTACT_HANDLER = {
  id: CONTACT,
  organization_id: ORG,
  name: "Client",
  display_name: "Client",
  email: null,
  phone_number: "+5511999998888",
  tags: [],
  source: "manual",
  consent: {},
  is_blocked: false,
  is_anonymized: false,
  is_personal: false,
  cpf_available: false,
  created_at: "2026-10-01T00:00:00.000Z",
  last_activity_at: null,
};

const EXTRAS_DATABASE = [
  {
    phone_number: "+5511988887777",
    tipo: "celular",
    whatsapp: "sim",
    rotulo: "Trabalho",
    origem: "fusao",
    created_at: "2026-10-02T10:00:00.000Z",
    wa_lid: "999888777666",
  },
  {
    phone_number: "+551133334444",
    tipo: "fixo",
    whatsapp: "nao_sei",
    rotulo: null,
    origem: "manual",
    created_at: "2026-10-01T10:00:00.000Z",
    wa_lid: "111222333444",
  },
];


function databaseWithExtras(filters: Array<{ tabela: string; coluna: string; valor: unknown }>, extras: unknown[]) {
  return {
    from: (table: string) => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          filters.push({ tabela: table, coluna: column, valor: value });
          return q;
        },
        maybeSingle: async () => ({
          data: table === "contacts" ? { phone_type: "celular", phone_whatsapp: "sim" } : null,
          error: null,
        }),

        then: (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
          Promise.resolve({ data: table === "contact_phones" ? extras : [], error: null }).then(ok, error),
      };
      return q;
    },
  };
}

function ctx(supabase: unknown) {
  return {
    supabase,
    organizationId: ORG,
    role: "agent",
    actor: { type: "user", id: "u-1" },
    apiTokenId: "tok-1",
    requestId: "req-1",
  } as never;
}

describe("crm_get_contact returns the phone numbers from the record", () => {
  it("returns type and WhatsApp of the main and extras in the form of the API, without wa_lid", async () => {
    vi.mocked(getContactHandler).mockResolvedValue(CONTACT_HANDLER as never);
    const filters: Array<{ tabela: string; coluna: string; valor: unknown }> = [];

    const r = (await crmGetContact.handler(
      { contact_id: CONTACT },
      ctx(databaseWithExtras(filters, EXTRAS_DATABASE)),
    )) as Record<string, unknown>;

    expect(r).toMatchObject({ id: CONTACT, phone_type: "celular", phone_whatsapp: "sim" });
    expect(r.additional_phones).toEqual([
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
    expect(JSON.stringify(r)).not.toContain("wa_lid");
    expect(JSON.stringify(r)).not.toContain("999888777666");
  });

  it("filters by organization in both readings (the client is the service role)", async () => {
    vi.mocked(getContactHandler).mockResolvedValue(CONTACT_HANDLER as never);
    const filters: Array<{ tabela: string; coluna: string; valor: unknown }> = [];

    await crmGetContact.handler({ contact_id: CONTACT }, ctx(databaseWithExtras(filters, EXTRAS_DATABASE)));

    expect(filters).toContainEqual({ tabela: "contacts", coluna: "organization_id", valor: ORG });
    expect(filters).toContainEqual({ tabela: "contact_phones", coluna: "organization_id", valor: ORG });
    expect(filters).toContainEqual({ tabela: "contact_phones", coluna: "contact_id", valor: CONTACT });
  });

  it("token without extra returns additional_phones []", async () => {
    vi.mocked(getContactHandler).mockResolvedValue(CONTACT_HANDLER as never);

    const r = (await crmGetContact.handler(
      { contact_id: CONTACT },
      ctx(databaseWithExtras([], [])),
    )) as Record<string, unknown>;

    expect(r.additional_phones).toEqual([]);
    expect(r.phone).toBe("+5511999998888");
  });
});
