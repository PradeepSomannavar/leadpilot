import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hashCpf } from "@/lib/contacts/cpf";
import { roleAtLeast, type Role } from "@/lib/auth/types";
import type * as PerfilDoPais from "@/lib/legal/country-profile";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/contacts/conversation-on-create", () => ({
  openNewContactConversation: vi.fn(async () => ({ aberta: false })),
}));
vi.mock("@/lib/legal/country-profile", async () => {
  const real = await vi.importActual<typeof PerfilDoPais>("@/lib/legal/country-profile");
  return { ...real, organizationProfile: vi.fn(async () => real.countryProfile("BR")) };
});

const ORG = "c9f00000-0000-4000-8000-000000000001";
const USER = "c9f00000-0000-4000-8000-0000000000a1";
const WITH_CPF = "c9f00000-0000-4000-8000-0000000000c1";
const WITHOUT_CPF = "c9f00000-0000-4000-8000-0000000000c2";
const CPF = "52998224725";
const HASH = hashCpf(CPF);

const state = vi.hoisted(() => ({
  papel: "viewer" as string,
  buscas: [] as string[],
  decifrou: 0,

  sessaoPediuOHash: [] as string[],

  servidorComparou: [] as unknown[],

  servidorFiltrou: [] as unknown[],
}));

function row(id: string, hash: string | null): Record<string, unknown> {
  return {
    id,
    organization_id: ORG,
    name: "Ana",
    phone_number: null,
    email: null,
    cpf_hash: hash,
    cpf_encrypted: hash ? "\\xc30d04" : null,
    is_anonymized: false,
    tags: [],
    source: "manual",
    created_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
  };
}

const CONTACTS = [row(WITH_CPF, HASH), row(WITHOUT_CPF, null)];


function projetar(rowFull: Record<string, unknown>, columns: string): Record<string, unknown> {
  if (columns === "*") return rowFull;
  const names = columns.split(",").map((c) => c.trim());
  return Object.fromEntries(Object.entries(rowFull).filter(([k]) => names.includes(k)));
}

function chain(table: string, who: "sessao" | "servidor"): unknown {
  let columns = "*";
  let hashOrder: unknown;
  const writeOfSession = (excerpt: string) => {
    if (who === "sessao" && excerpt.includes("cpf_hash")) state.sessaoPediuOHash.push(excerpt);
  };
  let target: Record<string, unknown> = CONTACTS[0] as Record<string, unknown>;
  const oneRow = () => {
    if (table === "user_organizations") return { role: state.papel };
    return table === "contacts" ? projetar(target, columns) : null;
  };
  const proxy: unknown = new Proxy(
    {},
    {
      get(targetLocal, metodo) {
        if (metodo === "select") {
          return (c?: string) => {
            columns = c ?? "*";
            writeOfSession(columns);
            return proxy;
          };
        }
        if (metodo === "eq") {
          return (column: string, value: unknown) => {
            writeOfSession(column);
            if (who === "servidor" && column === "organization_id") state.servidorFiltrou.push(value);
            if (column === "cpf_hash") {
              hashOrder = value;
              if (who === "servidor") state.servidorComparou.push(value);
            }
            if (column === "id") {
              target = CONTACTS.find((c) => c.id === value) ?? target;
            }
            return proxy;
          };
        }
        if (metodo === "or") {
          return (filter: string) => {
            writeOfSession(filter);
            state.buscas.push(filter);
            return proxy;
          };
        }
        if (metodo === "single" || metodo === "maybeSingle") {
          return async () => ({ data: oneRow(), error: null });
        }
        if (metodo === "then") {
          const list =
            table === "contacts"
              ? CONTACTS.filter((c) => hashOrder === undefined || c.cpf_hash === hashOrder).map((c) =>
                  projetar(c, columns),
                )
              : [];
          return (resolve: (v: unknown) => unknown) => resolve({ data: list, error: null });
        }
        return () => proxy;
      },
    },
  );
  return proxy;
}

const customerFalse = {
  auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
  from: (table: string) => chain(table, "sessao"),
  rpc: async (functionValue: string) => {
    if (functionValue === "decrypt_cpf") state.decifrou += 1;
    return {
      data: functionValue === "encrypt_cpf" ? new Uint8Array([1]) : functionValue === "decrypt_cpf" ? CPF : null,
      error: null,
    };
  },
};

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => customerFalse) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({ from: (table: string) => chain(table, "servidor") })),
}));

function user() {
  return { id: USER, idioma: "pt-BR" as const };
}
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(async () => user()) }));
vi.mock("@/lib/auth/require-role", () => ({

  requireRole: vi.fn(async (min: Role) =>
    roleAtLeast(state.papel, min)
      ? {
          ok: true,
          user: user(),
          org: { orgId: ORG, name: "Org", role: state.papel },
        }
      : { ok: false, response: new Response(null, { status: 403 }) },
  ),
  apiActiveOrganization: vi.fn(async () => ({
    ok: true,
    org: { orgId: ORG, name: "Org", role: state.papel },
  })),
}));

const BASE = "https://crm.exemplo/api/v1/contacts";

async function listLocal(search = ""): Promise<Response> {
  const { GET } = await import("@/app/api/v1/contacts/route");
  return GET(new NextRequest(`${BASE}${search}`));
}

async function detalhar(id: string, headers: Record<string, string> = {}): Promise<Response> {
  const { GET } = await import("@/app/api/v1/contacts/[id]/route");
  return GET(new NextRequest(`${BASE}/${id}`, { headers: headers }), {
    params: Promise.resolve({ id }),
  });
}

async function create(): Promise<Response> {
  const { POST } = await import("@/app/api/v1/contacts/route");
  return POST(
    new NextRequest(BASE, {
      method: "POST",
      body: JSON.stringify({ name: "Ana", cpf: CPF }),
      headers: { "content-type": "application/json" },
    }),
  );
}

async function edit(): Promise<Response> {
  const { PATCH } = await import("@/app/api/v1/contacts/[id]/route");
  return PATCH(
    new NextRequest(`${BASE}/${WITH_CPF}`, {
      method: "PATCH",
      body: JSON.stringify({ name: "Ana Maria" }),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: WITH_CPF }) },
  );
}


async function bodyWithoutValue(response: Response): Promise<{ data: Record<string, unknown> }> {
  const text = await response.text();
  expect(text).not.toContain(HASH);
  expect(text).not.toContain("cpf_hash");
  expect(text).not.toContain("cpf_encrypted");
  return JSON.parse(text);
}

afterEach(() => {

  expect(state.sessaoPediuOHash).toEqual([]);
});

beforeEach(() => {
  state.sessaoPediuOHash = [];
  state.servidorComparou = [];
  state.servidorFiltrou = [];
  state.papel = "viewer";
  state.buscas.length = 0;
  state.decifrou = 0;
});

describe.each(["viewer", "agent"])("reading with paper %s", (role) => {
  beforeEach(() => {
    state.papel = role;
  });

  it("the list says who has a CPF, and that's it", async () => {
    const response = await listLocal();
    expect(response.status).toBe(200);
    const { data } = await bodyWithoutValue(response);
    const records = data as unknown as Array<{ id: string; cpf_available: boolean }>;
    expect(records.map((f) => [f.id, f.cpf_available])).toEqual([
      [WITH_CPF, true],
      [WITHOUT_CPF, false],
    ]);
  });

  it("the detail says if there is a CPF, and that's it", async () => {
    const response = await detalhar(WITH_CPF);
    expect(response.status).toBe(200);
    const { data } = await bodyWithoutValue(response);
    expect(data.cpf_available).toBe(true);
    expect(data.cpf_decrypted).toBeNull();

    const withoutCpf = await bodyWithoutValue(await detalhar(WITHOUT_CPF));
    expect(withoutCpf.data.cpf_available).toBe(false);
  });

  it("requesting the deciphered CPF remains refused below manager", async () => {
    const response = await detalhar(WITH_CPF, { "x-decrypt-purpose": "conferir" });
    const { data } = await bodyWithoutValue(response);
    expect(data.cpf_decrypted).toBeNull();
    expect(data.cpf_decrypt_denied).toBe(true);
    expect(state.decifrou).toBe(0);
  });
});

describe("escrita", () => {
  beforeEach(() => {
    state.papel = "agent";
  });

  it("creation 201 says that there is a CPF, without the value", async () => {
    const response = await create();
    expect(response.status).toBe(201);
    const { data } = await bodyWithoutValue(response);
    const { contact } = data as unknown as { contact: { cpf_available: boolean } };
    expect(contact.cpf_available).toBe(true);
  });

  it("edition 200 says that there is a CPF, without the value", async () => {
    const response = await edit();
    expect(response.status).toBe(200);
    const { data } = await bodyWithoutValue(response);
    expect(data.cpf_available).toBe(true);
  });

  it("control: the paper ruler is alive — viewer does not create", async () => {
    state.papel = "viewer";
    expect((await create()).status).toBe(403);
  });
});

describe("what is internal continues to work", () => {
  it("manager decrypts with declared purpose", async () => {
    state.papel = "manager";
    const { data } = await bodyWithoutValue(
      await detalhar(WITH_CPF, { "x-decrypt-purpose": "conferir" }),
    );
    expect(data.cpf_decrypted).toBe(CPF);
    expect(state.decifrou).toBe(1);
  });

  it("searching for the CPF finds the form, and the server is the one who compares", async () => {
    await listLocal(`?search=${CPF}`);
    expect(state.servidorComparou).toEqual([HASH]);
    expect(state.servidorFiltrou).toEqual([ORG]);
    expect(state.buscas.join(",")).toContain(`id.in.(${WITH_CPF})`);
    expect(state.buscas.join(",")).not.toContain(HASH);
  });

  it("CPF that no one has does not become an ID filter, and the search continues for the rest", async () => {
    await listLocal(`?search=11144477735`);
    expect(state.servidorComparou).toHaveLength(1);
    expect(state.buscas.join(",")).not.toContain("id.in.");
    expect(state.buscas.join(",")).toContain("busca_sem_acento.like.");
  });
});
