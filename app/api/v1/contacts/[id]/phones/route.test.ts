import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";

const { chamadas: calls } = vi.hoisted(() => ({
  chamadas: [] as Array<{
    tabela: string;
    op: string;
    filtros: Array<[string, unknown]>;
    valores?: unknown;
  }>,
}));

vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: vi.fn(async () => {
    calls.push({ tabela: "support", op: "check", filtros: [] });
    return null;
  }),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: () => Promise.resolve({ error: null }) }),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const EXTRA = "55555555-5555-4555-8555-555555555555";

type Result = { data?: unknown; error?: { code?: string; message: string } | null };

function fakeSupabase(results: Record<string, Result>) {
  return {
    from: (table: string) => {
      const call = {
        tabela: table,
        op: "select",
        filtros: [] as Array<[string, unknown]>,
        valores: undefined as unknown,
      };
      calls.push(call);
      const resolve = () =>
        results[`${table}.${call.op}`] ?? results[table] ?? { data: null, error: null };
      const q: Record<string, unknown> = {
        select: () => q,
        insert: (v: unknown) => {
          call.op = "insert";
          call.valores = v;
          return q;
        },
        update: (v: unknown) => {
          call.op = "update";
          call.valores = v;
          return q;
        },
        delete: () => {
          call.op = "delete";
          return q;
        },
        eq: (column: string, value: unknown) => {
          call.filtros.push([column, value]);
          return q;
        },
        is: (column: string, value: unknown) => {
          call.filtros.push([column, value]);
          return q;
        },
        limit: () => q,
        order: () => q,
        single: async () => resolve(),
        maybeSingle: async () => resolve(),
        then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
          Promise.resolve(resolve()).then(ok, ko),
      };
      return q;
    },
  };
}

function reqPost(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/phones`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const CONTEXT = { params: Promise.resolve({ id: CONTACT }) };
const CONTACT_WITH_PRIMARY = { id: CONTACT, phone_number: "+5511999998888" };
const CONTACT_WITHOUT_PRIMARY = { id: CONTACT, phone_number: null };
const CREATED_EXTRA = {
  id: EXTRA,
  phone_number: "+5511988887777",
  tipo: "celular",
  whatsapp: "sim",
  rotulo: "Trabalho",
  origem: "manual",
  created_at: "2026-10-29T10:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG },
  } as never);
});

describe("POST /api/v1/contacts/[id]/phones", () => {
  it("returns 422 invalid_phone for an invalid number and writes nothing", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ "contacts.select": { data: CONTACT_WITH_PRIMARY } }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(reqPost({ phone_number: "123" }), CONTEXT);
    const body = (await res.json()) as { error: { code: string } };

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("invalid_phone");
    expect(calls.some((c) => c.op === "insert" || c.op === "update")).toBe(false);
  });

  it("rejects a national number outside Brazil without adding +55 or writing anything", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        organizations: { data: { country: "PT" } },
        "contacts.select": { data: CONTACT_WITHOUT_PRIMARY },
      }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(reqPost({ phone_number: "1123456789" }), CONTEXT);
    const body = (await res.json()) as { error: { code: string } };

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("invalid_phone");
    expect(calls.some((c) => c.op === "insert" || c.op === "update")).toBe(false);
  });

  it("accepts an E.164 number unchanged for an organization outside Brazil", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        organizations: { data: { country: "PT" } },
        "contacts.select": { data: CONTACT_WITHOUT_PRIMARY },
        "contacts.update": { data: { id: CONTACT } },
      }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(reqPost({ phone_number: "+351912345678" }), CONTEXT);

    expect(res.status).toBeLessThan(300);
    const write = calls.find((c) => c.tabela === "contacts" && c.op === "update");
    expect((write?.valores as { phone_number?: string })?.phone_number).toBe("+351912345678");
  });

  it("returns 409 phone_in_use without auditing a number already on another record (23505)", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_WITH_PRIMARY },
        "contact_phones.insert": { data: null, error: { code: "23505", message: "unique" } },
      }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(reqPost({ phone_number: "(11) 98888-7777" }), CONTEXT);
    const body = (await res.json()) as { error: { code: string; message: string } };

    expect(res.status).toBe(409);
    expect(body.error.code).toBe("phone_in_use");
    expect(body.error.message).toBe("This number is already on another record.");
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("sets the primary number and returns became_primary: true if there was none", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_WITHOUT_PRIMARY },
        // The conditional update returns its written row. Without a row, the
        // number becomes additional (the race in item 4).
        "contacts.update": { data: { id: CONTACT } },
      }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(reqPost({ phone_number: "11 99999-8888", type: "celular" }), CONTEXT);
    const body = (await res.json()) as { data: unknown };

    expect(res.status).toBe(200);
    expect(body.data).toEqual({ became_primary: true });
    const update = calls.find((c) => c.tabela === "contacts" && c.op === "update");
    expect(update?.valores).toMatchObject({
      phone_number: "+5511999998888",
      phone_type: "celular",
    });
    expect(calls.some((c) => c.tabela === "contact_phones" && c.op === "insert")).toBe(false);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "contact.primary_phone_changed" }),
    );
  });

  it("keeps the entered label as phone_label when adding the first number", async () => {
    // Observed in the #4249 UI test: the first number on an empty record
    // became primary, but the "pessoal" label ended up with phone_label null.
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_WITHOUT_PRIMARY },
        "contacts.update": { data: { id: CONTACT } },
      }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(reqPost({ phone_number: "11 99999-8888", label: "pessoal" }), CONTEXT);

    expect(res.status).toBe(200);
    const update = calls.find((c) => c.tabela === "contacts" && c.op === "update");
    expect(update?.valores).toMatchObject({ phone_number: "+5511999998888", phone_label: "pessoal" });
  });

  it("inserts an additional number with manual origin and returns 201 without wa_lid when a primary exists", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_WITH_PRIMARY },
        "contact_phones.insert": { data: CREATED_EXTRA, error: null },
      }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(
      reqPost({
        phone_number: "+55 11 98888-7777",
        type: "celular",
        whatsapp: "sim",
        label: "Trabalho",
      }),
      CONTEXT,
    );
    const body = (await res.json()) as { data: Record<string, unknown> };

    expect(res.status).toBe(201);
    const insert = calls.find((c) => c.tabela === "contact_phones" && c.op === "insert");
    expect(insert?.valores).toMatchObject({
      organization_id: ORG,
      contact_id: CONTACT,
      phone_number: "+5511988887777",
      origem: "manual",
      tipo: "celular",
      whatsapp: "sim",
      rotulo: "Trabalho",
    });
    expect(body.data).toEqual({
      id: EXTRA,
      phone_number: "+5511988887777",
      type: "celular",
      whatsapp: "sim",
      label: "Trabalho",
      origin: "manual",
      created_at: "2026-10-29T10:00:00.000Z",
    });
    expect(JSON.stringify(body)).not.toContain("wa_lid");
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "contact.extra_phone_added" }),
    );
  });

  it("keeps the losing concurrent POST as an additional number without overwriting the winner (#4242, item 4)", async () => {
    // The record started without a primary number and the OTHER request wrote first.
    // This update, conditional on `phone_number is null`, no longer matches any row.
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_WITHOUT_PRIMARY },
        "contacts.update": { data: null, error: null },
        "contact_phones.insert": { data: CREATED_EXTRA, error: null },
      }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(reqPost({ phone_number: "11 97777-6666" }), CONTEXT);

    expect(res.status).toBe(201);
    const update = calls.find((c) => c.tabela === "contacts" && c.op === "update");
    // Mutation check: removing `.is("phone_number", null)` lets the second request
    // overwrite the first. This case verifies that filter.
    expect(update?.filtros).toContainEqual(["phone_number", null]);
    expect(calls.some((c) => c.tabela === "contact_phones" && c.op === "insert")).toBe(true);
    // The other request's primary number is untouched: there are no further updates.
    expect(calls.filter((c) => c.tabela === "contacts" && c.op === "update")).toHaveLength(1);
  });

  it("explains the country's format in the operator's language outside Brazil (#4242, item 1)", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: USER, idioma: "es" },
      org: { orgId: ORG },
    } as never);
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        organizations: { data: { country: "PT" } },
        "contacts.select": { data: CONTACT_WITHOUT_PRIMARY },
      }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(reqPost({ phone_number: "912345678" }), CONTEXT);
    const body = (await res.json()) as { error: { code: string; message: string } };

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("invalid_phone");
    // The API uses a dictionary key for the message and an example from the organization's
    // COUNTRY. Users in Portugal do not get the Brazilian "check the area code" prompt.
    expect(body.error.message).toMatch(/^El teléfono debe estar en formato E\.164 \(\+351/);
    expect(body.error.message).not.toContain("DDD");
  });

  it("returns 403 for a viewer and writes nothing", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Papel insuficiente.", 403),
    } as never);
    vi.mocked(createClient).mockResolvedValue(fakeSupabase({}) as never);
    const { POST } = await import("./route");

    const res = await POST(reqPost({ phone_number: "11999998888" }), CONTEXT);

    expect(res.status).toBe(403);
    expect(calls.some((c) => c.op === "insert" || c.op === "update")).toBe(false);
  });

  it("runs requireSupportWrite BEFORE the insert", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_WITH_PRIMARY },
        "contact_phones.insert": { data: CREATED_EXTRA, error: null },
      }) as never,
    );
    const { POST } = await import("./route");

    await POST(reqPost({ phone_number: "11988887777" }), CONTEXT);

    const supportCheck = calls.findIndex((c) => c.tabela === "support");
    const effect = calls.findIndex((c) => c.op === "insert");
    expect(supportCheck).toBeGreaterThanOrEqual(0);
    expect(supportCheck).toBeLessThan(effect);
  });
});
