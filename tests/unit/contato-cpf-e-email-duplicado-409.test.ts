import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { hashCpf } from "@/lib/contacts/cpf";

const auditSpy = vi.fn(async () => undefined);

vi.mock("@/lib/audit", () => ({
  audit: auditSpy,
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

const ORG = "d0849a00-0000-4000-8000-000000000001";
const OTHER_ORG = "d0849a00-0000-4000-8000-000000000002";
const EXISTING = "d0849a00-0000-4000-8000-0000000000c1";
const NEW = "d0849a00-0000-4000-8000-0000000000c2";
const USER = "d0849a00-0000-4000-8000-0000000000a1";

const CPF = "529.982.247-25";
const CPF_HASH = hashCpf(CPF);
const EMAIL = "ana@example.com";

const INDEX_CPF = "uniq_contacts_org_cpf";
const INDEX_EMAIL = "uniq_contacts_org_email";

interface RowContact {
  id: string;
  organization_id: string;
  phone_number?: string | null;
  cpf_hash?: string | null;
  email?: string | null;
  is_merged_into?: string | null;
}

interface OptionsFake {

  contatos?: RowContact[];

  falhaDoInsert?: { code: string; message: string } | null;

  falhaDoUpdate?: { code: string; message: string } | null;
}

type Filter = [string, unknown];
type Who = "sessao" | "servidor";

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

const searches: Array<{ quem: Who; filtros: Filter[] }> = [];
const inserts: Array<Record<string, unknown>> = [];
const updates: Array<Record<string, unknown>> = [];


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


function emailNormalizado(email: string | null | undefined): string | null {
  return typeof email === "string" ? email.trim().toLowerCase() : null;
}

function rowHomeWith(row: RowContact, filters: Filter[], variants: string[] | null): boolean {
  for (const [column, value] of filters) {
    if (column === "organization_id" && row.organization_id !== value) return false;
    if (column === "id" && row.id !== value) return false;
    if (column === "cpf_hash" && row.cpf_hash !== value) return false;
    if (column === "email_normalized" && emailNormalizado(row.email) !== value) return false;
    if (column === "is_merged_into" && value === null && row.is_merged_into) return false;
  }
  if (variants !== null && !variants.includes(row.phone_number ?? "")) return false;
  return true;
}

function chainOfContacts(opts: OptionsFake = {}, who: Who = "sessao"): Chain {
  const recorded: RowContact[] = [...(opts.contatos ?? [])];
  const filters: Filter[] = [];
  let variants: string[] | null = null;
  let limit: number | null = null;
  let operation: "select" | "insert" | "update" = "select";
  let rowInsert: Record<string, unknown> | null = null;
  let rowUpdate: Record<string, unknown> | null = null;


  const errorOfIndex = (row: Record<string, unknown>, update: boolean): { code: string; message: string } | null => {
    const fork = update ? opts.falhaDoUpdate : opts.falhaDoInsert;
    if (fork) return fork;


    const orgDoFilter = filters.find(([column]) => column === "organization_id")?.[1];
    const orgTarget = (orgDoFilter ?? row.organization_id) as string | undefined;
    const inOrg = recorded.filter(
      (c) => c.organization_id === orgTarget && !c.is_merged_into,
    );
    const cpf = typeof row.cpf_hash === "string" ? row.cpf_hash : null;
    if (cpf && inOrg.some((c) => c.cpf_hash === cpf)) {
      return { code: "23505", message: `duplicate key value violates unique constraint "${INDEX_CPF}"` };
    }
    const email = emailNormalizado(typeof row.email === "string" ? row.email : null);
    if (email && inOrg.some((c) => emailNormalizado(c.email) === email)) {
      return { code: "23505", message: `duplicate key value violates unique constraint "${INDEX_EMAIL}"` };
    }
    const phone = typeof row.phone_number === "string" ? row.phone_number : null;
    if (phone && inOrg.some((c) => (c.phone_number ?? "") === phone)) {
      return {
        code: "23505",
        message: 'duplicate key value violates unique constraint "uniq_contacts_org_phone"',
      };
    }
    return null;
  };

  const filtradas = (): RowContact[] =>
    recorded.filter((c) => rowHomeWith(c, filters, variants));

  const chain: Chain = {
    select: () => chain,
    insert: (row) => {
      operation = "insert";
      rowInsert = row;
      inserts.push(row);
      return chain;
    },
    update: (row) => {
      operation = "update";
      rowUpdate = row;
      updates.push(row);
      return chain;
    },
    eq: (column, value) => {
      filters.push([column, value]);
      return chain;
    },
    in: (column, values) => {
      filters.push([column, values]);
      variants = Array.isArray(values) ? (values as string[]) : null;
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
    maybeSingle: async () => {
      if (operation === "update") {
        const error = errorOfIndex(rowUpdate ?? {}, true);
        if (error) return { data: null, error };
        return { data: { ...(rowUpdate ?? {}), id: EXISTING }, error: null };
      }

      const found = filtradas();
      return { data: found[0] ?? null, error: null };
    },
    single: async () => {
      if (operation !== "insert" || !rowInsert) return { data: null, error: null };
      const error = errorOfIndex(rowInsert, false);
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
      searches.push({ quem: who, filtros: [...filters] });
      const achados = filtradas().map((c) => ({
        id: c.id,
        phone_number: c.phone_number ?? null,
        cpf_hash: c.cpf_hash ?? null,
        email: c.email ?? null,
      }));
      return resolve({ data: limit === null ? achados : achados.slice(0, limit), error: null });
    },
  };
  return chain;
}


let doServer: unknown;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => doServer }));

function customerFalse(opts: OptionsFake = {}): unknown {
  const customer = (who: Who) => ({
    from: (table: string) =>
      table === "contacts" ? chainOfContacts(opts, who) : chainAny(table),


    rpc: (name: string) => ({
      then: (r: (v: unknown) => unknown) =>
        r({
          data: name === "encrypt_cpf" ? new Uint8Array([1, 2, 3]) : null,
          error: null,
        }),
    }),
  });
  doServer = customer("servidor");
  return customer("sessao");
}

function ctxFalse(organizationId = ORG): HandlerCtx {
  return {
    organization_id: organizationId,
    actor: { type: "user", id: USER },
    requestId: "req-3084",
  };
}

async function errorOf(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await promise;
  } catch (e) {
    return e as unknown as Record<string, unknown>;
  }
  throw new Error("esperava que o handler falhasse, e ele resolveu");
}

async function create(customer: unknown, entry: Record<string, unknown>): Promise<unknown> {
  const { createContactHandler } = await import("@/app/api/v1/contacts/_handler");
  return createContactHandler(customer as never, ctxFalse(), entry as never);
}

async function edit(customer: unknown, entry: Record<string, unknown>): Promise<unknown> {
  const { patchContactHandler } = await import("@/app/api/v1/contacts/_handler");
  return patchContactHandler(customer as never, ctxFalse(), EXISTING, entry as never);
}

beforeEach(() => {
  auditSpy.mockClear();
  searches.length = 0;
  inserts.length = 0;
  updates.length = 0;
});

describe("#3084 — POST with repeated CPF turns into 409 contact_exists", () => {
  it("CPF that already belongs to a living contact of the organization: 409 with details.contact_id", async () => {
    const errorLocal = await errorOf(
      create(
        customerFalse({ contatos: [{ id: EXISTING, organization_id: ORG, cpf_hash: CPF_HASH }] }),
        { name: "Ana", cpf: CPF },
      ),
    );

    expect(errorLocal).toMatchObject({
      status: 409,
      code: "contact_exists",
      details: { contact_id: EXISTING },
      message: "A contact with this CPF already exists.",
    });



    expect(inserts[0]?.cpf_hash).toBe(CPF_HASH);
    const releitura = searches.at(-1)!;
    expect(releitura.quem).toBe("servidor");
    expect(releitura.filtros).toEqual([
      ["organization_id", ORG],
      ["cpf_hash", CPF_HASH],
      ["is_merged_into", null],
    ]);
  });

  it("CONTROL — the same CPF in ANOTHER organization does not become 409 from here", async () => {


    const errorLocal = await errorOf(
      create(
        customerFalse({
          contatos: [{ id: EXISTING, organization_id: OTHER_ORG, cpf_hash: CPF_HASH }],
          falhaDoInsert: {
            code: "23505",
            message: `duplicate key value violates unique constraint "${INDEX_CPF}"`,
          },
        }),
        { name: "Ana", cpf: CPF },
      ),
    );

    expect(errorLocal).toMatchObject({ status: 500, code: "internal_error" });
    expect(errorLocal.details).toBeUndefined();
    expect(searches.at(-1)!.filtros).toContainEqual(["organization_id", ORG]);
  });

  it("CONTROL — 23505 from another source continues 500", async () => {
    const errorLocal = await errorOf(
      create(
        customerFalse({
          contatos: [{ id: EXISTING, organization_id: ORG, cpf_hash: CPF_HASH }],
          falhaDoInsert: {
            code: "23505",
            message: 'duplicate key value violates unique constraint "contacts_pkey"',
          },
        }),
        { name: "Ana", cpf: CPF },
      ),
    );

    expect(errorLocal).toMatchObject({ status: 500, code: "internal_error" });
  });

  it("Free CPF: create normally", async () => {
    const out = (await create(customerFalse({ contatos: [] }), { name: "Ana", cpf: CPF })) as {
      action: string;
      contact: { id: string };
    };
    expect(out.action).toBe("created");
    expect(out.contact.id).toBe(NEW);
  });
});

describe("#3084 — PATCH with repeated email turns into 409 contact_exists", () => {
  const rowExisting: RowContact = {
    id: EXISTING,
    organization_id: ORG,
    email: "antigo@example.com",
  };

  it("email that already belongs to another contact: 409 with details.contact_id", async () => {
    const errorLocal = await errorOf(
      edit(
        customerFalse({
          contatos: [
            rowExisting,
            { id: NEW, organization_id: ORG, email: EMAIL },
          ],
        }),
        { email: EMAIL },
      ),
    );

    expect(errorLocal).toMatchObject({
      status: 409,
      code: "contact_exists",
      details: { contact_id: NEW },
      message: "A contact with this email already exists.",
    });



    expect(updates[0]?.email).toBe(EMAIL);
    expect(updates[0]?.email_normalized).toBeUndefined();
    expect(searches.at(-1)!.filtros).toEqual([
      ["organization_id", ORG],
      ["email_normalized", EMAIL],
      ["is_merged_into", null],
    ]);
  });

  it("CONTROL — the same email in ANOTHER organization does not become a 409 from here", async () => {
    const errorLocal = await errorOf(
      edit(
        customerFalse({
          contatos: [
            rowExisting,
            { id: NEW, organization_id: OTHER_ORG, email: EMAIL },
          ],
          falhaDoUpdate: {
            code: "23505",
            message: `duplicate key value violates unique constraint "${INDEX_EMAIL}"`,
          },
        }),
        { email: EMAIL },
      ),
    );

    expect(errorLocal).toMatchObject({ status: 500, code: "internal_error" });
    expect(searches.at(-1)!.filtros).toContainEqual(["organization_id", ORG]);
  });

  it("CONTROL — 23505 from another source in the UPDATE remains 500", async () => {
    const errorLocal = await errorOf(
      edit(
        customerFalse({
          contatos: [rowExisting, { id: NEW, organization_id: ORG, email: EMAIL }],
          falhaDoUpdate: {
            code: "23505",
            message: 'duplicate key value violates unique constraint "contacts_pkey"',
          },
        }),
        { email: EMAIL },
      ),
    );

    expect(errorLocal).toMatchObject({ status: 500, code: "internal_error" });
  });

  it("free email: updates normally", async () => {
    const out = (await edit(customerFalse({ contatos: [rowExisting] }), {
      email: "novo@example.com",
    })) as { id: string };
    expect(out.id).toBe(EXISTING);
    expect(updates[0]?.email).toBe("novo@example.com");
  });
});

describe("#3084 — the phone follows the usual path", () => {
  it("23505 without telephone name, but with live contact with the same number: 409", async () => {
    const phone = "+5532984793302";
    const errorLocal = await errorOf(
      create(
        customerFalse({
          contatos: [
            { id: EXISTING, organization_id: ORG, phone_number: canonicalPhoneBR(phone) },
          ],
          falhaDoInsert: {
            code: "23505",
            message: 'duplicate key value violates unique constraint "contacts_pkey"',
          },
        }),
        { name: "Ana", phone_number: phone },
      ),
    );

    expect(errorLocal).toMatchObject({
      status: 409,
      code: "contact_exists",
      details: { contact_id: EXISTING },
    });
  });
});

describe("#3084 — PATCH on the screen resends the contact's own phone number", () => {
  it("other's email + own phone number: 409 email with the OTHER's ID", async () => {
    const phone = canonicalPhoneBR("+5532984793302");
    const errorLocal = await errorOf(
      edit(
        customerFalse({
          contatos: [
            { id: EXISTING, organization_id: ORG, email: "antigo@example.com", phone_number: phone },
            { id: NEW, organization_id: ORG, email: EMAIL },
          ],
        }),
        { email: EMAIL, phone_number: "+5532984793302" },
      ),
    );
    expect(errorLocal).toMatchObject({
      status: 409,
      code: "contact_exists",
      details: { contact_id: NEW },
      message: "A contact with this email already exists.",
    });
  });

  it("own phone + 23505 of unknown index: 500, not 409 pointing to you", async () => {
    const phone = canonicalPhoneBR("+5532984793302");
    const errorLocal = await errorOf(
      edit(
        customerFalse({
          contatos: [{ id: EXISTING, organization_id: ORG, phone_number: phone }],
          falhaDoUpdate: {
            code: "23505",
            message: 'duplicate key value violates unique constraint "uq_contacts_grupo"',
          },
        }),
        { phone_number: "+5532984793302" },
      ),
    );
    expect(errorLocal).toMatchObject({ status: 500, code: "internal_error" });
  });
});
