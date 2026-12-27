import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";

const { chamadas: calls } = vi.hoisted(() => ({
  chamadas: [] as Array<{ tabela: string; op: string; filtros: Array<[string, unknown]>; valores?: unknown }>,
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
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

type QueryResult = { data?: unknown; error?: { code?: string; message: string } | null };

/** Fake session client: response by `table.op`, with every call recorded. */
function fakeSupabase(results: Record<string, QueryResult>) {
  return {
    from: (table: string) => {
      const call = { tabela: table, op: "select", filtros: [] as Array<[string, unknown]>, valores: undefined as unknown };
      calls.push(call);
      const resolveResult = () => results[`${table}.${call.op}`] ?? results[table] ?? { data: null, error: null };
      const q: Record<string, unknown> = {
        select: () => q,
        update: (value: unknown) => {
          call.op = "update";
          call.valores = value;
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
        single: async () => resolveResult(),
        maybeSingle: async () => resolveResult(),
        then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
          Promise.resolve(resolveResult()).then(ok, ko),
      };
      return q;
    },
  };
}

const context = { params: Promise.resolve({ id: CONTACT, phoneId: EXTRA }) };
const CONTACT_RECORD = { id: CONTACT, phone_number: "+5511999998888" };
const DATABASE_EXTRA = {
  id: EXTRA,
  phone_number: "+5511988887777",
  type: "mobile",
  whatsapp: "yes",
  label: "Trabalho",
  source: "manual",
  created_at: "2026-10-29T10:00:00.000Z",
};

function requestWithBody(method: "PATCH", body: unknown) {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/phones/${EXTRA}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG },
  } as never);
});

describe("PATCH /api/v1/contacts/[id]/phones/[phoneId]", () => {
  it("empty body → 422, and nothing is written", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeSupabase({ "contacts.select": { data: CONTACT_RECORD } }) as never);
    const { PATCH } = await import("./route");

    const response = await PATCH(requestWithBody("PATCH", {}), context);

    expect(response.status).toBe(422);
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("an extra from ANOTHER record → 404 (the extra query filters by the URL record)", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_RECORD },
        "contact_phones.update": { data: null, error: null },
      }) as never,
    );
    const { PATCH } = await import("./route");

    const response = await PATCH(requestWithBody("PATCH", { type: "fixo" }), context);

    expect(response.status).toBe(404);
    const update = calls.find((c) => c.tabela === "contact_phones" && c.op === "update");
    expect(update?.filtros).toContainEqual(["contact_id", CONTACT]);
    expect(update?.filtros).toContainEqual(["organization_id", ORG]);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("writes type/WhatsApp/label and audits contact.extra_phone_updated, without wa_lid in the response", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_RECORD },
        "contact_phones.update": { data: { ...DATABASE_EXTRA, type: "landline" }, error: null },
      }) as never,
    );
    const { PATCH } = await import("./route");

    const response = await PATCH(requestWithBody("PATCH", { type: "fixo", label: null }), context);
    const body = (await response.json()) as { data: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(body.data.type).toBe("fixo");
    expect(JSON.stringify(body)).not.toContain("wa_lid");
    const update = calls.find((c) => c.tabela === "contact_phones" && c.op === "update");
    expect(update?.valores).toMatchObject({ type: "landline", label: null });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "contact.extra_phone_updated" }),
    );
  });
});

describe("DELETE /api/v1/contacts/[id]/phones/[phoneId]", () => {
  it("removes the extra filtered by organization and record, audits contact.extra_phone_removed, and returns 204", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_RECORD },
        "contact_phones.delete": { data: { id: EXTRA }, error: null },
      }) as never,
    );
    const { DELETE } = await import("./route");

    const response = await DELETE(new NextRequest("http://localhost/x", { method: "DELETE" }), context);

    expect(response.status).toBe(204);
    const deleteCall = calls.find((c) => c.tabela === "contact_phones" && c.op === "delete");
    expect(deleteCall?.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["contact_id", CONTACT],
        ["id", EXTRA],
      ]),
    );
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "contact.extra_phone_removed", resourceId: CONTACT }),
    );
  });

  it("an extra that does not belong to this record → 404, without audit", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        "contacts.select": { data: CONTACT_RECORD },
        "contact_phones.delete": { data: null, error: null },
      }) as never,
    );
    const { DELETE } = await import("./route");

    const response = await DELETE(new NextRequest("http://localhost/x", { method: "DELETE" }), context);

    expect(response.status).toBe(404);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });
});
