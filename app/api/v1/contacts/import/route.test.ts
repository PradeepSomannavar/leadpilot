// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestWithSize } from "@/tests/helpers/request-with-size";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { hashCpf } from "@/lib/contacts/cpf";
import { requireSupportWrite } from "@/lib/impersonate/support";
import type { CountryProfile } from "@/lib/legal/country-profile";
import { COUNTRY_PROFILES } from "@/lib/legal/country-profile";
import { createClient } from "@/lib/supabase/server";
import { POST } from "./route";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const PHONE = "+5511999998888";

interface Summary {
  total_linhas: number;
  imported: number;
  skipped_duplicates: number;
  errors: Array<{ linha: number; motivo: string }>;
}

/** Mock only external boundaries; multipart handling, CSV parsing, and schemas are real. */
function mockDatabase(options: {
  existentes?: Array<{
    phone_number?: string;
    email_normalized?: string;
    organization_id?: string;
    is_merged_into?: string | null;
  }>;
  falhas?: Array<{ code: string; message: string } | null>;
  /** Country declared by the organization; omitted or `null` means Brazil. */
  pais?: string | null;
  /** The `encrypt_cpf` RPC doesn't respond when the database lacks migration 0597 or the key. */
  cifraIndisponivel?: boolean;
} = {}) {
  const attempts: Record<string, unknown>[] = [];
  const rpc = vi.fn(async (name: string) => {
    if (name !== "encrypt_cpf") return { error: null };
    if (options.cifraIndisponivel) return { error: { message: "encrypt_cpf RPC unavailable" } };
    return { data: new Uint8Array([1, 2, 3]), error: null };
  });
  const from = vi.fn((table: string) => {
    if (table === "organizations") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn(async () => ({ data: { country: options.pais ?? null }, error: null })),
      };
    }
    // Spec 31 B1: the additional-phone check reads `contact_phones`. With no
    // additional numbers in the test database, the list is empty, just as before.
    if (table === "contact_phones") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn(async () => ({ data: [], error: null })),
      };
    }
    expect(table).toBe("contacts");
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      in: vi.fn(async (column: "phone_number" | "email_normalized", values: string[]) => {
        expect(query.eq).toHaveBeenCalledWith("organization_id", ORG);
        const mergeFilter = query.is.mock.calls.find(([column]) => column === "is_merged_into");
        return {
          data: (options.existentes ?? []).filter((r) =>
            (r.organization_id ?? ORG) === ORG
            && values.includes(r[column] ?? "")
            && (!mergeFilter || (r.is_merged_into ?? null) === mergeFilter[1]),
          ),
          error: null,
        };
      }),
      insert: vi.fn((row: Record<string, unknown>) => {
        attempts.push(row);
        return query;
      }),
      single: vi.fn(async () => ({
        data: { id: `contato-${attempts.length}` },
        error: options.falhas?.[attempts.length - 1] ?? null,
      })),
    };
    return query;
  });
  vi.mocked(createClient).mockResolvedValue({ from, rpc } as never);
  return { tentativas: attempts, rpc, from };
}

async function importRows(rows: string[]): Promise<Summary> {
  const form = new FormData();
  form.set("file", new File(
    [["nome,telefone,email", ...rows].join("\n")],
    "contatos.csv",
    { type: "text/csv" },
  ));
  const response = await POST(await requestWithSize("http://localhost/api/v1/contacts/import", {
    method: "POST",
    body: form,
  }));
  expect(response.status).toBe(200);
  const { data } = await response.json() as { data: Summary };
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: USER,
      email: "operador@example.com",
      full_name: "Operator",
      avatar_url: null,
      is_platform_admin: false,
      idioma: "en",
      organizations: [{ organization_id: ORG, organization_name: "Org", role: "agent" }],
    },
    org: { orgId: ORG, name: "Org", role: "agent" },
  });
});

describe("POST /api/v1/contacts/import — per-row outcomes", () => {
  it.each([
    { caso: "telefone", linhas: [`Ana,${PHONE},`, `Ana,${PHONE},`, `Ana,${PHONE},`] },
    { caso: "e-mail sem telefone e sem distinguir maiúsculas", linhas: [
      "Ana,,ana@example.com", "Ana,,ANA@example.com", "Ana,,ana@example.com",
    ] },
    { caso: "e-mail compartilhado por telefones diferentes", linhas: [
      `Ana,${PHONE},ana@example.com`, "Ana,+5521999998888,ana@example.com", "Ana,,ana@example.com",
    ] },
  ])("counts all duplicates for $caso without repeating the insert or event", async ({ linhas: rows }) => {
    const db = mockDatabase();
    const summary = await importRows(rows);

    expect(summary).toEqual({ total_linhas: 3, imported: 1, skipped_duplicates: 2, errors: [] });
    expect(db.tentativas).toHaveLength(1);
    expect(db.tentativas[0]).toMatchObject({
      organization_id: ORG, created_by_user_id: USER, source: "import_csv",
    });
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("emit_event", expect.objectContaining({
      p_event_type: "contact.created", p_entity_id: "contato-1", p_organization_id: ORG,
    }));
    expect(audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      action: "contacts.imported",
      organizationId: ORG,
      metadata: { actor_type: "user", total_linhas: 3, imported: 1, skipped_duplicates: 2, erros: 0 },
    }));
  });

  it("a row rejected by the schema does not block the next row with the same phone", async () => {
    const db = mockDatabase();
    const summary = await importRows([
      `Inválida,${PHONE},ana..silva@example.com`,
      `Corrigida,${PHONE},ana.silva@example.com`,
    ]);

    expect(summary).toEqual({
      total_linhas: 2, imported: 1, skipped_duplicates: 0,
      errors: [{ linha: 2, motivo: expect.any(String) }],
    });
    expect(db.tentativas).toHaveLength(1);
    expect(db.tentativas[0]).toMatchObject({ name: "Corrigida", email: "ana.silva@example.com" });
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });

  it("continues after a write error without reserving the failed row's phone", async () => {
    const db = mockDatabase({ falhas: [{ code: "23514", message: "Falha de gravação" }, null] });
    const summary = await importRows([`Primeira,${PHONE},`, `Segunda,${PHONE},`]);

    expect(summary).toEqual({
      total_linhas: 2, imported: 1, skipped_duplicates: 0,
      errors: [{ linha: 2, motivo: "Falha de gravação" }],
    });
    expect(db.tentativas).toHaveLength(2);
    expect(db.tentativas[1]).toMatchObject({ name: "Segunda", phone_number: PHONE });
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("emit_event", expect.objectContaining({
      p_entity_id: "contato-2",
    }));
  });

  it("skips an existing email without reserving a phone that hasn't been imported", async () => {
    const db = mockDatabase({ existentes: [{ email_normalized: "existente@example.com" }] });
    const summary = await importRows([
      `Existente,${PHONE},existente@example.com`,
      `Nova,${PHONE},nova@example.com`,
    ]);

    expect(summary).toEqual({ total_linhas: 2, imported: 1, skipped_duplicates: 1, errors: [] });
    expect(db.tentativas).toHaveLength(1);
    expect(db.tentativas[0]).toMatchObject({ name: "Nova", email: "nova@example.com" });
  });

  it("counts each row that repeats a contact already in the database", async () => {
    const db = mockDatabase({ existentes: [{ phone_number: PHONE }] });
    const summary = await importRows([`Ana,${PHONE},`, `Ana,${PHONE},`]);

    expect(summary).toEqual({ total_linhas: 2, imported: 0, skipped_duplicates: 2, errors: [] });
    expect(db.tentativas).toHaveLength(0);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("counts unique-index conflicts as duplicates without blocking the next row", async () => {
    const db = mockDatabase({ falhas: [{ code: "23505", message: "Conflito" }, null] });
    const summary = await importRows([`Ana,${PHONE},`, "Bia,+5521999998888,"]);

    expect(summary).toEqual({ total_linhas: 2, imported: 1, skipped_duplicates: 1, errors: [] });
    expect(db.tentativas).toHaveLength(2);
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/v1/contacts/import — identifiers after merging", () => {
  const PRIMARY = "33333333-3333-4333-8333-333333333333";
  const CASES = [
    {
      campo: "telefone",
      linha: `Pessoa,${PHONE},`,
      identificador: { phone_number: PHONE },
      principal: { phone_number: "+5521999998888" },
    },
    {
      campo: "e-mail",
      linha: "Pessoa,,secundario@example.com",
      identificador: { email_normalized: "secundario@example.com" },
      principal: { email_normalized: "principal@example.com" },
    },
  ];

  it.each(CASES)("imports $campo when it exists only on the absorbed record", async ({ linha: row, identificador: identifier, principal: primary }) => {
    // Merging only fills missing values on the primary record. When both have
    // different values, the secondary keeps its own outside the unique index.
    const db = mockDatabase({ existentes: [
      { ...primary, is_merged_into: null },
      { ...identifier, is_merged_into: PRIMARY },
    ] });

    const summary = await importRows([row]);

    expect(summary).toEqual({ total_linhas: 1, imported: 1, skipped_duplicates: 0, errors: [] });
    expect(db.tentativas).toHaveLength(1);
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("emit_event", expect.objectContaining({
      p_event_type: "contact.created", p_organization_id: ORG,
    }));
  });

  it.each(CASES)("still skips $campo inherited by an active contact", async ({ linha: row, identificador: identifier }) => {
    const db = mockDatabase({ existentes: [
      { ...identifier, is_merged_into: null },
      { ...identifier, is_merged_into: PRIMARY },
    ] });

    const summary = await importRows([row]);

    expect(summary).toEqual({ total_linhas: 1, imported: 0, skipped_duplicates: 1, errors: [] });
    expect(db.tentativas).toHaveLength(0);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it.each(CASES)("does not reserve $campo from another organization", async ({ linha: row, identificador: identifier }) => {
    const db = mockDatabase({ existentes: [{
      ...identifier,
      organization_id: "44444444-4444-4444-8444-444444444444",
      is_merged_into: null,
    }] });

    const summary = await importRows([row]);

    expect(summary).toEqual({ total_linhas: 1, imported: 1, skipped_duplicates: 0, errors: [] });
    expect(db.tentativas).toHaveLength(1);
    expect(db.tentativas[0]).toMatchObject({ organization_id: ORG });
  });
});

describe("POST /api/v1/contacts/import — the spreadsheet follows the organization's COUNTRY (issue #1033)", () => {
  const XISTAO_PROFILE: CountryProfile = {
    codigo: "XI",
    nome: "Xistão",
    // The synthetic country declares its OWN organization labels (#1946, item 4).
    empresa: { rotuloNomeLegal: "Razão do Xistão", rotuloNumero: "Registro do Xistão" },
    // The synthetic country declares its OWN legal roles (#2344).
    papel: { controlador: "Controlador do Xistão", encarregado: "Encarregado do Xistão" },
    telefoneExemplo: "+999000000000",
    documento: {
      rotulo: "Bilhete",
      exemplo: "123456789XI000",
      regra: "forma — 9 dígitos, 2 letras e 3 dígitos; não confere dígito verificador",
      mensagemInvalido: "Bilhete inválido",
      confereDigito: false,
      apelidosDoCabecalho: ["bilhete"],
      valida: (value) => /^\d{9}[A-Z]{2}\d{3}$/.test(value),
      normaliza: (value) => value.toUpperCase().replace(/[^0-9A-Z]/g, ""),
    },
    idioma: "xi-XI",
    fusoDoSugerido: "UTC",
    lei: { nome: "Lei do Xistão", numero: "Lei nº 1/2020", artigo: "Art. 5º", revisada: false },
    calendario: { feriados: [], rotulo: "feriados do Xistão" },
    padroesDePii: [],
  };

  beforeEach(() => {
    COUNTRY_PROFILES.XI = XISTAO_PROFILE;
  });

  afterEach(() => {
    delete COUNTRY_PROFILES.XI;
  });

  async function importWithHeader(header: string, rows: string[]) {
    const form = new FormData();
    form.set("file", new File(
      [[header, ...rows].join("\n")],
      "contatos.csv",
      { type: "text/csv" },
    ));
    const response = await POST(await requestWithSize("http://localhost/api/v1/contacts/import", {
      method: "POST",
      body: form,
    }));
    return { status: response.status, corpo: await response.json() as { data?: Summary } };
  }

  it("accepts the country's document header and saves the value normalized for that country", async () => {
    const db = mockDatabase({ pais: "XI" });
    const { status, corpo: body } = await importWithHeader("nome,telefone,bilhete", [`Ana,${PHONE},123456789xi000`]);

    expect(status).toBe(200);
    expect(body.data).toEqual({ total_linhas: 1, imported: 1, skipped_duplicates: 0, errors: [] });
    expect(db.tentativas[0]).toMatchObject({ cpf_hash: hashCpf("123456789XI000") });
    expect(db.rpc).toHaveBeenCalledWith("emit_event", expect.objectContaining({
      p_payload: expect.objectContaining({ has_cpf: true }),
    }));
  });

  it("explains the country's rules without promising a nonexistent check digit", async () => {
    const db = mockDatabase({ pais: "XI" });
    const { corpo: body } = await importWithHeader("nome,telefone,bilhete", [`Ana,${PHONE},123`]);

    expect(body.data).toEqual({
      total_linhas: 1,
      imported: 0,
      skipped_duplicates: 0,
      errors: [{ linha: 2, motivo: expect.stringContaining("Bilhete inválido") }],
    });
    expect(body.data?.errors[0]?.motivo).not.toContain("CPF");
    expect(db.tentativas).toHaveLength(0);
  });

  it("keeps Brazil as the default when no country is declared", async () => {
    const db = mockDatabase();
    const { corpo: body } = await importWithHeader("nome,telefone,cpf", [`Ana,${PHONE},111.111.111-11`]);

    expect(body.data?.errors[0]?.motivo).toContain("invalid CPF");
    expect(db.tentativas).toHaveLength(0);
  });
});

describe("POST /api/v1/contacts/import — CPF writes BOTH fields or neither (#2522)", () => {
  /** CPF from the issue's own example, with valid check digits. */
  const CPF = "529.982.247-25";

  async function importCpf(rows: string[]) {
    const form = new FormData();
    form.set("file", new File(
      [["nome,telefone,cpf", ...rows].join("\n")],
      "contatos.csv",
      { type: "text/csv" },
    ));
    const response = await POST(await requestWithSize("http://localhost/api/v1/contacts/import", {
      method: "POST",
      body: form,
    }));
    return { status: response.status, corpo: await response.json() as { data?: Summary } };
  }

  it("writes both hash AND ciphertext when the RPC is available in the schema", async () => {
    const db = mockDatabase();
    const { status, corpo: body } = await importCpf([`Ana,${PHONE},${CPF}`]);

    expect(status).toBe(200);
    expect(body.data).toEqual({ total_linhas: 1, imported: 1, skipped_duplicates: 0, errors: [] });
    expect(db.tentativas[0]).toMatchObject({
      cpf_hash: hashCpf(CPF),
      cpf_encrypted: expect.anything(),
    });
  });

  it("saves the row WITHOUT CPF when encryption is unavailable, never cpf_hash alone (#2522)", async () => {
    const db = mockDatabase({ cifraIndisponivel: true });
    const { status, corpo: body } = await importCpf([`Ana,${PHONE},${CPF}`]);

    // Reported bug: the row was returned in `errors` with
    // `violates check constraint "contacts_cpf_consistency"`. Now it is imported.
    expect(status).toBe(200);
    expect(body.data).toEqual({ total_linhas: 1, imported: 1, skipped_duplicates: 0, errors: [] });
    // BOTH are absent, preserving the parity required by the CHECK.
    expect(db.tentativas[0]).not.toHaveProperty("cpf_hash");
    expect(db.tentativas[0]).not.toHaveProperty("cpf_encrypted");
  });
});

describe("POST /api/v1/contacts/import — bulk import does not open conversations (#3718)", () => {
  it("does not look up a session or open a conversation for an imported contact with a phone", async () => {
    const db = mockDatabase();

    const summary = await importRows([`Ana,${PHONE},`]);

    expect(summary).toEqual({ total_linhas: 1, imported: 1, skipped_duplicates: 0, errors: [] });
    // The fake only knows `organizations`, `contact_phones`, and `contacts`.
    // Querying `channel_sessions` would throw from `from` here.
    const tables = db.from.mock.calls.map(([table]) => table);
    expect(tables).not.toContain("channel_sessions");
    // No conversation is opened: the only RPC on this path is `emit_event`.
    expect(db.rpc.mock.calls.map(([name]) => name)).toEqual(["emit_event"]);
  });

  it("uses the SAME rule at both entry points: only single-contact creation opens a conversation", async () => {
    const { opensConversationOnCreate: opensConversationOnCreate } = await import("@/lib/contacts/conversation-on-create");

    expect(opensConversationOnCreate("importacao_csv")).toBe(false);
    expect(opensConversationOnCreate("manual")).toBe(true);
  });
});
