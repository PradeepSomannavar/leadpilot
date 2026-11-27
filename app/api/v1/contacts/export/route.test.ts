import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { mapHeader, mapLinha, parseCsv } from "@/lib/contacts/csv";
import { createClient } from "@/lib/supabase/server";
import type { Contact } from "@/lib/types/contacts";

import { listContactsHandler } from "../_handler";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("../_handler", () => ({ listContactsHandler: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const BASE_URL = "http://localhost/api/v1/contacts/export";
const PAGE_SIZE = 100;
const EXPORT_LIMIT = 10_000;

function user(): AuthUser {
  return {
    id: USER_ID,
    email: "gerente@exemplo.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  } as AuthUser;
}

function contact(i: number, overrides: Partial<Contact> = {}): Contact {
  const n = String(i).padStart(6, "0");
  return {
    id: `00000000-0000-4000-8000-${n}`,
    organization_id: ORG_ID,
    name: `Contato ${n}`,
    display_name: null,
    email: `c${n}@exemplo.com`,
    email_normalized: `c${n}@exemplo.com`,
    phone_number: `+55119${n}`,
    cpf_available: false,
    birthdate: null,
    is_blocked: false,
    is_personal: false,
    blocked_reason: null,
    is_anonymized: false,
    anonymized_at: null,
    is_merged_into: null,
    merged_at: null,
    consent: {},
    tags: [],
    source: "manual",
    ...overrides,
  } as Contact;
}

function mockPages(contacts: Contact[]): void {
  vi.mocked(listContactsHandler).mockImplementation(async (_sb, _ctx, raw) => {
    const cursor = (raw as { cursor?: string }).cursor;
    const start = cursor ? Number(cursor) : 0;
    const limit = Number((raw as { limit?: number }).limit) || PAGE_SIZE;
    const slice = contacts.slice(start, start + limit);
    const next = start + slice.length;
    const has_more = next < contacts.length;
    return {
      contacts: slice,
      cursor: has_more ? String(next) : null,
      has_more,
    };
  });
}

const RPC = vi.fn();

async function callRoute(query = ""): Promise<Response> {
  const { GET } = await import("./route");
  return GET(new NextRequest(`${BASE_URL}${query}`));
}

/** DATA rows of the CSV (outside the header and the BOM). */
function csvRows(csv: string): string[] {
  return csv.replace(/^\uFEFF/, "").trimEnd().split("\n").slice(1);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: user(),
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  } as never);
  RPC.mockResolvedValue({ data: null, error: null });
  vi.mocked(createClient).mockResolvedValue({ rpc: RPC } as never);
});

describe("contact CSV export", () => {
  it("carries the record's birthdate into the CSV that import reads", async () => {
    mockPages([
      contact(1, { birthdate: "1990-05-23" }),
      contact(2, { birthdate: null }),
    ]);

    const res = await callRoute();
    const rows = parseCsv(await res.text());
    const { indices } = mapHeader(rows[0]!);

    expect(res.status).toBe(200);
    expect(mapLinha(rows[1]!, indices)).toMatchObject({
      contato: { birthdate: "1990-05-23" },
      motivo: null,
    });
    const withoutBirthdate = mapLinha(rows[2]!, indices);
    expect(withoutBirthdate.motivo).toBeNull();
    expect(withoutBirthdate.contato.birthdate).toBeUndefined();
  });

  it("⭐ keeps the export envelope: its own Content-Type and dated attachment", async () => {
    mockPages([contact(1), contact(2)]);

    const res = await callRoute();

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe(
      `attachment; filename="contatos-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Request-Id")).toBeTruthy();

    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);

    const rows = new TextDecoder().decode(bytes).replace(/^\uFEFF/, "").split("\n");
    expect(rows[0]).toBe("name,display_name,email,phone_number,cpf,birthdate,tags");
    expect(rows).toHaveLength(4); // Header + 2 data rows + trailing newline
    expect(rows[1]).toContain("Contato 000001");
  });

  it("⭐ reads all pages in batches of 100, not just the first page", async () => {
    mockPages(Array.from({ length: 250 }, (_, k) => contact(k + 1)));

    const csv = await (await callRoute()).text();

    expect(csvRows(csv)).toHaveLength(250);
    expect(listContactsHandler).toHaveBeenCalledTimes(3);
    const calls = vi.mocked(listContactsHandler).mock.calls;
    expect(calls.map(([, , raw]) => (raw as { limit: number }).limit)).toEqual([100, 100, 100]);
    // The previous page's cursor is the starting point for the next page.
    expect((calls[1]![2] as { cursor?: string }).cursor).toBe("100");
    expect((calls[2]![2] as { cursor?: string }).cursor).toBe("200");
    // No cursor on the first call — this is the page the UI opens.
    expect((calls[0]![2] as { cursor?: string }).cursor).toBeUndefined();
  });

  it("stops at the 10,000 limit and reports that the file was truncated", async () => {
    mockPages(Array.from({ length: 15_000 }, (_, k) => contact(k + 1)));

    const res = await callRoute();
    const csv = await res.text();

    expect(csvRows(csv)).toHaveLength(EXPORT_LIMIT);
    expect(res.headers.get("X-Export-Truncado")).toBe("true");
    expect(listContactsHandler).toHaveBeenCalledTimes(100);
    const auditCall = vi.mocked(audit).mock.calls[0]![0];
    expect(auditCall.metadata).toMatchObject({ total: EXPORT_LIMIT, truncado: true });
  });

  it("passes all UI filters to the same list handler", async () => {
    mockPages([contact(1)]);

    await callRoute(
      "?formato=csv&search=maria%20silva&tag=vip&tag=or%C3%A7amento&modo=ou&source=whatsapp&pessoais=true&order_by=display_name&order_dir=asc",
    );

    const [, ctx, raw] = vi.mocked(listContactsHandler).mock.calls[0]!;
    expect(ctx).toMatchObject({
      organization_id: ORG_ID,
      actor: { type: "user", id: USER_ID },
    });
    expect(raw).toMatchObject({
      search: "maria silva",
      tag: ["vip", "orçamento"],
      modo: "ou",
      source: "whatsapp",
      pessoais: true,
      order_by: "display_name",
      order_dir: "asc",
      limit: PAGE_SIZE,
    });
  });

  it("decrypts CPF only for contacts with an encrypted CPF", async () => {
    mockPages([
      contact(1, { cpf_available: true }),
      contact(2),
      contact(3, { cpf_available: true }),
    ]);
    RPC.mockImplementation(async (_functionName: string, { p_contact_id }: { p_contact_id: string }) => ({
      data: p_contact_id.endsWith("000001") ? "52998224725" : "39053344705",
      error: null,
    }));

    const csv = await (await callRoute()).text();

    expect(RPC).toHaveBeenCalledTimes(2);
    const decryptedIds = RPC.mock.calls.map(([, params]) => (params as { p_contact_id: string }).p_contact_id);
    expect(decryptedIds).not.toContain("00000000-0000-4000-8000-000002");
    expect(decryptedIds).toContain("00000000-0000-4000-8000-000001");
    expect(csv).toContain("52998224725");
    expect(csv).toContain("39053344705");
  });

  it("does NOT decrypt CPF for vCards, which have no document field", async () => {
    mockPages([contact(1, { cpf_available: true })]);

    await callRoute("?formato=vcf");

    expect(RPC).not.toHaveBeenCalled();
  });
});

describe("vCard export", () => {
  it("⭐ returns text/vcard with a .vcf filename and one card per contact", async () => {
    mockPages([
      contact(1, { name: "Maria Silva", phone_number: "+5511999998888" }),
      contact(2, { name: "João Comércio", phone_number: "+5521988887777" }),
    ]);

    const res = await callRoute("?formato=vcf");
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/vcard; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe(
      `attachment; filename="contatos-${new Date().toISOString().slice(0, 10)}.vcf"`,
    );
    expect(body.match(/BEGIN:VCARD/g)).toHaveLength(2);
    expect(body).toContain("FN:Maria Silva");
    expect(body).toContain("TEL;TYPE=CELL,VOICE:+5511999998888");
    expect(res.headers.get("X-Export-Truncado")).toBeNull();
  });
});

describe("edge cases", () => {
  it("returns 422 for an unknown format and explains the supported formats", async () => {
    const res = await callRoute("?formato=xlsx");

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.message).toContain("?formato=csv");
    expect(listContactsHandler).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("does not read any rows for a role below manager", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(
        JSON.stringify({ error: { code: "forbidden_role", message: "Papel insuficiente." } }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
    } as never);

    const res = await callRoute();

    expect(res.status).toBe(403);
    expect(listContactsHandler).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("takes the role from membership: no options beyond requestId and resource", async () => {
    mockPages([contact(1)]);

    await callRoute();

    const [role, options] = vi.mocked(requireRole).mock.calls[0]!;
    expect(role).toBe("manager");
    expect(Object.keys(options ?? {}).sort()).toEqual(["requestId", "resource"]);
  });
});

describe("audit trail", () => {
  it("⭐ records who, when, and HOW MANY, never the search text", async () => {
    mockPages(Array.from({ length: 3 }, (_, k) => contact(k + 1)));

    await callRoute("?search=maria%20silva&tag=vip&source=whatsapp");

    expect(audit).toHaveBeenCalledTimes(1);
    const entry = vi.mocked(audit).mock.calls[0]![0];
    expect(entry).toMatchObject({
      action: "contacts.exported",
      actorUserId: USER_ID,
      organizationId: ORG_ID,
      resourceType: "contact",
      metadata: {
        formato: "csv",
        total: 3,
        truncado: false,
        filtros: { busca: true, etiquetas: 1, origem: "whatsapp", pessoais: false },
      },
    });
    // A search term is data about the person searched for: the audit records
    // the FILTER, never the text (same rule as the conversation PDF export).
    expect(JSON.stringify(entry.metadata)).not.toContain("maria");
  });

  it("also audits unfiltered exports: exporting the whole database is still an export", async () => {
    mockPages([contact(1)]);

    await callRoute();

    const entry = vi.mocked(audit).mock.calls[0]![0];
    expect(entry.metadata).toMatchObject({
      total: 1,
      filtros: { busca: false, etiquetas: 0, origem: null, pessoais: false },
    });
  });
});
