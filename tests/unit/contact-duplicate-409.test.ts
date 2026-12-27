import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { requireRole } from "@/lib/auth/require-role";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { createClient } from "@/lib/supabase/server";

const auditSpy = vi.fn(async () => undefined);

vi.mock("@/lib/audit", () => ({
  audit: auditSpy,
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));



vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));


vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (table: string) => chainAny(table) }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

const ORG = "c05e7a00-0000-4000-8000-000000000001";
const OTHER_ORG = "c05e7a00-0000-4000-8000-000000000002";
const EXISTING = "c05e7a00-0000-4000-8000-0000000000c1";
const NEW = "c05e7a00-0000-4000-8000-0000000000c2";
const USER = "c05e7a00-0000-4000-8000-0000000000a1";
const PHONE = "(32) 98479-3302";

interface RowContact {
  id: string;
  organization_id: string;
  phone_number: string | null;
  is_merged_into?: string | null;
}

interface OptionsFake {

  contatos?: RowContact[];

  falhaDoInsert?: { code: string; message: string } | null;
}

interface Chain {
  select: (columns?: string, options?: unknown) => Chain;
  insert: (row: Record<string, unknown>) => Chain;
  update: (row: Record<string, unknown>) => Chain;
  eq: (column: string, value: unknown) => Chain;
  in: (column: string, values: unknown) => Chain;
  is: (column: string, value: unknown) => Chain;
  order: (column: string, options?: unknown) => Chain;
  limit: (n: number) => Chain;
  single: () => Promise<{ data: unknown; error: unknown }>;
  maybeSingle: () => Promise<{ data: unknown; error: unknown }>;
  then: (resolve: (v: unknown) => unknown) => unknown;
}

const searches: Array<{ tabela: string; filtros: Array<[string, unknown]> }> = [];
const inserts: Array<Record<string, unknown>> = [];


function chainAny(table: string): Chain {
  const chain: Chain = {
    select: () => chain,
    insert: () => chain,
    update: () => chain,
    eq: () => chain,
    in: () => chain,
    is: () => chain,
    order: () => chain,
    limit: () => chain,
    single: async () => ({ data: null, error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
    then: (resolve) => resolve({ data: [], error: null, tabela: table }),
  };
  return chain;
}

function chainOfContacts(opts?: OptionsFake, recorded: RowContact[] = []): Chain {
  const filters: Array<[string, unknown]> = [];
  let variants: string[] = [];
  let limit: number | null = null;
  let rowInsert: Record<string, unknown> | null = null;

  const errorOfIndex = (row: Record<string, unknown>) => {
    if (opts?.falhaDoInsert) return opts.falhaDoInsert;
    const phone = typeof row.phone_number === "string" ? row.phone_number : null;
    if (!phone) return null;
    const repeated = recorded.some(
      (c) =>
        c.organization_id === row.organization_id &&
        !c.is_merged_into &&
        canonicalPhoneBR(c.phone_number ?? "") === canonicalPhoneBR(phone),
    );
    return repeated
      ? {
          code: "23505",
          message: 'duplicate key value violates unique constraint "uniq_contacts_org_phone"',
        }
      : null;
  };

  const chain: Chain = {
    select: () => chain,
    insert: (row) => {
      rowInsert = row;
      inserts.push(row);
      return chain;
    },
    update: () => chain,
    eq: (column, value) => {
      filters.push([column, value]);
      return chain;
    },
    in: (column, values) => {
      filters.push([column, values]);
      variants = Array.isArray(values) ? (values as string[]) : [];
      return chain;
    },
    is: (column, value) => {
      filters.push([column, value]);
      return chain;
    },
    order: () => chain,
    limit: (n) => {
      limit = n;
      return chain;
    },
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => {
      if (!rowInsert) return { data: null, error: null };
      const error = errorOfIndex(rowInsert);
      if (error) return { data: null, error };
      return {
        data: {
          ...rowInsert,
          id: NEW,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
        error: null,
      };
    },
    then: (resolve) => {
      searches.push({ tabela: "contacts", filtros: filters });
      const ofOrg = filters.find(([column]) => column === "organization_id")?.[1];
      const onlyVivos = filters.some(([column]) => column === "is_merged_into");
      const achados = recorded
        .filter((c) => c.organization_id === ofOrg)
        .filter((c) => !onlyVivos || !c.is_merged_into)
        .filter((c) => variants.length === 0 || variants.includes(c.phone_number ?? ""))
        .map((c) => ({ id: c.id, phone_number: c.phone_number }));
      return resolve({ data: limit === null ? achados : achados.slice(0, limit), error: null });
    },
  };
  return chain;
}

function customerFalse(opts?: OptionsFake): unknown {
  return {
    from: (table: string) =>
      table === "contacts"
        ? chainOfContacts(opts, [...(opts?.contatos ?? [])])
        : chainAny(table),
    rpc: () => ({ then: (r: (v: unknown) => unknown) => r({ error: null }) }),
  };
}

function ctxFalse(organizationId = ORG): HandlerCtx {
  return { organization_id: organizationId, actor: { type: "user", id: USER }, requestId: "req-1" };
}

function create(customer: unknown, entry: Record<string, unknown> = { name: "Ana" }) {
  return import("@/app/api/v1/contacts/_handler").then(({ createContactHandler }) =>
    createContactHandler(customer as never, ctxFalse(), {
      phone_number: PHONE,
      ...entry,
    } as never),
  );
}

async function errorOf(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await promise;
  } catch (e) {
    return e as unknown as Record<string, unknown>;
  }
  throw new Error("esperava que o handler falhasse, e ele resolveu");
}

const contactOfOrg = (organization_id: string): RowContact => ({
  id: EXISTING,
  organization_id,
  phone_number: canonicalPhoneBR(PHONE),
});

describe("createContactHandler — repeated phone (slice S1 of #852)", () => {
  beforeEach(() => {
    auditSpy.mockClear();
    searches.length = 0;
    inserts.length = 0;
  });

  it("phone number that already exists in the organization: 409 contact_exists with the id of someone who was already there", async () => {
    const errorLocal = await errorOf(create(customerFalse({ contatos: [contactOfOrg(ORG)] })));

    expect(errorLocal).toMatchObject({
      status: 409,
      code: "contact_exists",
      details: { contact_id: EXISTING },
    });



    expect(inserts[0]?.phone_number).toBe(canonicalPhoneBR(PHONE));
    expect(searches).toEqual([
      {
        tabela: "contacts",
        filtros: [
          ["organization_id", ORG],
          ["phone_number", phoneLookupVariants(PHONE)],
          ["is_merged_into", null],
        ],
      },
    ]);


    expect(auditSpy).not.toHaveBeenCalledWith(expect.objectContaining({ action: "contact.created" }));
  });

  it("same phone in ANOTHER organization: creates normally", async () => {
    const out = (await create(customerFalse({ contatos: [contactOfOrg(OTHER_ORG)] }))) as {
      contact: { id: string };
      action: string;
    };

    expect(out.action).toBe("created");
    expect(out.contact.id).toBe(NEW);
    expect(searches).toEqual([]);
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: "contact.created", organizationId: ORG }),
    );
  });

  it("23505 without any live contact with that phone: continues 500, without inventing 409", async () => {


    const errorLocal = await errorOf(
      create(customerFalse({ falhaDoInsert: { code: "23505", message: "uniq_contacts_org_email" } })),
    );

    expect(errorLocal).toMatchObject({ status: 500, code: "internal_error" });
    expect(errorLocal.details).toBeUndefined();
  });

  it("23505 raw: if there is live contact with the phone, the state already guarantees the phone lock", async () => {
    const errorLocal = await errorOf(
      create(
        customerFalse({
          contatos: [contactOfOrg(ORG)],
          falhaDoInsert: { code: "23505", message: 'duplicate key value violates unique constraint "contacts_pkey"' },
        }),
      ),
    );

    expect(errorLocal).toMatchObject({ status: 409, code: "contact_exists", details: { contact_id: EXISTING } });
  });

  it("error of another nature (23503) maintains the outcome as before", async () => {
    const errorLocal = await errorOf(
      create(customerFalse({ falhaDoInsert: { code: "23503", message: "fk de organização" } })),
    );

    expect(errorLocal).toMatchObject({ status: 500, code: "internal_error" });

    expect(searches).toEqual([]);
  });
});

describe("POST /api/v1/contacts — 409 reaches the entire response body", () => {

  const PHONE_AND_164 = "+5532984793302";

  beforeEach(() => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: {
        id: USER,
        email: "agente@example.com",
        full_name: null,
        avatar_url: null,
        is_platform_admin: false,
        idioma: "en" as const,
        organizations: [{ organization_id: ORG, organization_name: "Org", role: "agent" }],
      },
      org: { orgId: ORG, name: "Org", role: "agent" },
    });
  });

  it("repeated phone: status 409, error.code contact_exists and error.details.contact_id of existing contact", async () => {
    vi.mocked(createClient).mockResolvedValue(
      customerFalse({
        contatos: [{ id: EXISTING, organization_id: ORG, phone_number: canonicalPhoneBR(PHONE_AND_164) }],
      }) as never,
    );
    const { POST } = await import("@/app/api/v1/contacts/route");

    const response = await POST(
      new NextRequest("http://localhost/api/v1/contacts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Ana", phone_number: PHONE_AND_164 }),
      }),
    );

    expect(response.status).toBe(409);
    const body = (await response.json()) as {
      error: { code: string; message: string; details?: Record<string, unknown> };
    };
    expect(body.error.code).toBe("contact_exists");
    expect(body.error.details).toEqual({ contact_id: EXISTING });


    expect(body.error.message).toBe("A contact with this phone number already exists.");
  });
});
