// @vitest-environment node

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: vi.fn(async () => null),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
// Creation itself is mocked: what we prove here is the response WARNING, not the
// INSERT — without this mock, the test would need doubles for seven tables.
vi.mock("./_handler", () => ({
  createLeadHandler: vi.fn(async () => ({ id: "lead-novo-0000" })),
}));

import { createLeadHandler } from "./_handler";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OUTRA_ORG = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const USER = "11111111-1111-4111-8111-111111111111";
const FUNIL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FUNIL_OUTRO = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ETAPA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CONTATO = "22222222-2222-4222-8222-222222222222";

type Negocio = {
  id: string;
  title: string;
  organization_id: string;
  contact_id: string;
  pipeline_id: string;
  status: string;
};

function deal(overrides: Partial<Negocio> = {}): Negocio {
  return {
    id: "lead-ja-aberto",
    title: "Michelle — contrato antigo",
    organization_id: ORG,
    contact_id: CONTATO,
    pipeline_id: FUNIL,
    status: "open",
    ...overrides,
  };
}

function supabaseCom(negocios: Negocio[]) {
  const filters: Array<{ tabela: string; coluna: string; valor: unknown }> = [];

  const client = {
    from(table: string) {
      const mine: Array<{ coluna: string; valor: unknown }> = [];
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          mine.push({ coluna: column, valor: value });
          filters.push({ tabela: table, coluna: column, valor: value });
          return q;
        },
        limit: () => q,
        maybeSingle: async () => {
          const found =
            negocios.find((n) =>
              mine.every((f) => (n as unknown as Record<string, unknown>)[f.coluna] === f.valor),
            ) ?? null;
          return { data: found, error: null };
        },
      };
      return q;
    },
  };

  return { cliente: client as never, filtros: filters };
}

function authOk() {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG },
  } as never);
}

function req(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/v1/leads", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

function criarBody(overrides: Record<string, unknown> = {}) {
  return {
    pipeline_id: FUNIL,
    stage_id: ETAPA,
    title: "Segundo negócio da Michelle",
    contact_id: CONTATO,
    source: "manual",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  authOk();
});

describe("POST /api/v1/leads — warning about an open duplicate deal", () => {
    it("same contact AND same open pipeline → creates AND returns meta.warnings", async () => {
    const { cliente: client, filtros: filters } = supabaseCom([deal()]);
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await POST(req(criarBody()));
    const body = await res.json();

    // It created anyway — migration 0256 prohibits blocking.
    expect(res.status).toBe(201);
    expect(createLeadHandler).toHaveBeenCalledTimes(1);
    expect(body.data).toMatchObject({ id: "lead-novo-0000" });

    // And warned, with the existing deal at hand (the screen links to it).
    expect(body.meta.avisos).toEqual(["negocio_aberto_existente"]);
    expect(body.meta.negocio_aberto_existente).toMatchObject({
      id: "lead-ja-aberto",
      title: "Michelle — contrato antigo",
    });

    // The query is scoped to this organization: without the filter, the warning would come from
    // another company's data.
    expect(filters).toContainEqual({ tabela: "crm_leads", coluna: "organization_id", valor: ORG });
  });

    it("same OPEN contact in ANOTHER pipeline → creates WITHOUT warning", async () => {
    const { cliente: client } = supabaseCom([deal({ pipeline_id: FUNIL_OUTRO })]);
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await POST(req(criarBody()));
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(createLeadHandler).toHaveBeenCalledTimes(1);
    // No `meta.warnings` — there is no `meta` in this response.
    expect(body.meta?.avisos).toBeUndefined();
  });

    it("same contact AND same pipeline, but CLOSED → creates without warning", async () => {
    // Closed isn't a duplicate: losing and trying again is the normal flow
    // (issue #1538), and warning here would teach the operator to ignore it.
    const { cliente: client } = supabaseCom([deal({ status: "lost" })]);
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await POST(req(criarBody()));
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.meta?.avisos).toBeUndefined();
  });

    it("deal WITHOUT a contact → creates without warning (there's nobody to duplicate)", async () => {
    const { cliente: client, filtros: filters } = supabaseCom([deal()]);
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await POST(req(criarBody({ contact_id: undefined })));
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.meta?.avisos).toBeUndefined();
    // Without a contact, the query doesn't even run: nothing to ask the database.
    expect(filters).toEqual([]);
  });

    it("contact from ANOTHER organization → the warning never crosses tenants", async () => {
    // The other tenant's row would only match if `organization_id` weren't filtered.
    const { cliente: client } = supabaseCom([deal({ organization_id: OUTRA_ORG })]);
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await POST(req(criarBody()));
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.meta?.avisos).toBeUndefined();
  });
});

describe("POST /api/v1/leads — attendant default owner in 'own' mode (#2547)", () => {
  const COLEGA = "33333333-3333-4333-8333-333333333333";

  function papel(role: string) {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: USER, idioma: "pt-BR" },
      org: { orgId: ORG, role },
    } as never);
  }

  /** Org with the given `settings`; records filters to prove where the mode comes from. */
  function orgCom(settings: Record<string, unknown> | null, error: { message: string } | null = null) {
    const filters: Array<{ tabela: string; coluna: string; valor: unknown }> = [];
    const admin = {
      from(table: string) {
        const q = {
          select: () => q,
          eq: (column: string, value: unknown) => {
            filters.push({ tabela: table, coluna: column, valor: value });
            return q;
          },
          maybeSingle: async () => ({ data: error ? null : { settings }, error: error }),
        };
        return q;
      },
    };
    vi.mocked(createAdminClient).mockReturnValue(admin as never);
    return filters;
  }

  function donoEnviado(): unknown {
    const call = vi.mocked(createLeadHandler).mock.calls[0];
    return (call?.[2] as { owner_user_id?: unknown }).owner_user_id;
  }

  beforeEach(() => {
    vi.mocked(createClient).mockResolvedValue(supabaseCom([]).cliente);
  });

    it("attendant in 'own' without an owner → self is assigned, read from the cookie's org", async () => {
    papel("agent");
    const filters = orgCom({ visibility_mode: "own" });

    const res = await POST(req(criarBody()));

    expect(res.status).toBe(201);
    expect(donoEnviado()).toBe(USER);
    expect(filters).toEqual([
      { tabela: "organizations", coluna: "id", valor: ORG },
      { tabela: "contacts", coluna: "id", valor: CONTATO },
      { tabela: "contacts", coluna: "organization_id", valor: ORG },
    ]);
  });

    it("attendant in 'own' requesting a COLLEAGUE as owner → request is passed through (the rule refuses it)", async () => {
    papel("agent");
    orgCom({ visibility_mode: "own" });

    await POST(req(criarBody({ owner_user_id: COLEGA })));

    expect(donoEnviado()).toBe(COLEGA);
  });

    it("attendant in 'own' explicitly sending null owner → null passes through (not omission)", async () => {
    papel("agent");
    orgCom({ visibility_mode: "own" });

    await POST(req(criarBody({ owner_user_id: null })));

    expect(donoEnviado()).toBeNull();
  });

    it("attendant in 'own_and_unassigned' (the default) → creates without an owner, as before", async () => {
    papel("agent");
    orgCom({ visibility_mode: "own_and_unassigned" });

    await POST(req(criarBody()));

    expect(donoEnviado()).toBeUndefined();
  });

    it("attendant in an org with no stored visibility_mode → default, no owner", async () => {
    papel("agent");
    orgCom({});

    await POST(req(criarBody()));

    expect(donoEnviado()).toBeUndefined();
  });

    it("manager in 'own' → creates as today, without an owner and without reading the org", async () => {
    papel("manager");
    orgCom({ visibility_mode: "own" });

    await POST(req(criarBody()));

    expect(donoEnviado()).toBeUndefined();
    expect(createAdminClient).not.toHaveBeenCalled();
  });

    it("org read fails → proceeds without the default (RLS decides) and logs it", async () => {
    papel("agent");
    orgCom(null, { message: "boom" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    await POST(req(criarBody()));

    expect(createLeadHandler).toHaveBeenCalledTimes(1);
    expect(donoEnviado()).toBeUndefined();
    expect(error.mock.calls.flat().join(" ")).toContain("leitura do modo de visibilidade falhou");
    error.mockRestore();
  });
});
