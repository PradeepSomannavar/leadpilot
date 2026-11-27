import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

import { DELETE, POST } from "./route";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

interface ContactRow {
  id: string;
  organization_id: string;
  display_name: string | null;
  ai_opt_out: boolean;
  force_human: boolean;
}

let contacts: ContactRow[];
let failUpdate = false;

const context = (id = CONTACT) => ({ params: Promise.resolve({ id }) });
const request = (method: "POST" | "DELETE") =>
  new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/always-human`, { method });

function fakeQuery() {
  let patch: Record<string, unknown> | null = null;
  const filters: Record<string, unknown> = {};
  // Without an organization filter, the fake matches by id alone — this lets
  // filter sabotage show up as a contact from another organization being changed.
  const matches = (c: ContactRow) =>
    c.id === filters["id"] && (!("organization_id" in filters) || c.organization_id === filters["organization_id"]);
  const q = {
    select: () => q,
    update: (p: Record<string, unknown>) => {
      patch = p;
      return q;
    },
    eq: (k: string, v: unknown) => {
      filters[k] = v;
      return q;
    },
    maybeSingle: async () => {
      const row = contacts.find(matches);
      if (patch) {
        if (failUpdate) return { data: null, error: { message: "boom" } };
        if (!row) return { data: null, error: null };
        Object.assign(row, patch);
      }
      return { data: row ? { ...row } : null, error: null };
    },
  };
  return q;
}

beforeEach(() => {
  vi.clearAllMocks();
  contacts = [
    { id: CONTACT, organization_id: ORG, display_name: "Mello", ai_opt_out: false, force_human: false },
    { id: OTHER, organization_id: "99999999-9999-4999-8999-999999999999", display_name: "Alheio", ai_opt_out: false, force_human: false },
  ];
  failUpdate = false;
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ORG, idioma: "en" },
    org: { orgId: ORG, role: "manager" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => fakeQuery(),
  } as unknown as ReturnType<typeof createAdminClient>);
  vi.mocked(audit).mockResolvedValue(undefined);
});

const myContact = () => contacts[0]!;

describe("always-human contact (issue 2379)", () => {
  it("only managers and owners can mark — agents receive 403 without touching the database", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: fail("forbidden", "Acesso negado.", 403) });
    const response = await POST(request("POST"), context());
    expect(response.status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("manager", expect.objectContaining({ resource: "contacts" }));
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("read-only support denies POST and DELETE before service-role access", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue({
      id: ORG,
      is_platform_admin: true,
      support: { organization_id: ORG, status: "active", access_mode: "support_readonly" },
    } as Awaited<ReturnType<typeof loadAuthUser>>);
    expect((await POST(request("POST"), context())).status).toBe(403);
    expect((await DELETE(request("DELETE"), context())).status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("an ID that is not a UUID returns 422 without touching the database", async () => {
    expect((await POST(request("POST"), context("nao-e-uuid"))).status).toBe(422);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("an ID from another organization is not marked — 404, nothing changed or audited", async () => {
    const response = await POST(request("POST"), context(OTHER));
    expect(response.status).toBe(404);
    expect(contacts[1]).toMatchObject({ ai_opt_out: false, force_human: false });
    expect(audit).not.toHaveBeenCalled();
  });

  it("marking enables the flag AND the lock, and audits without the contact's name", async () => {
    const response = await POST(request("POST"), context());
    expect(response.status).toBe(200);
    expect(myContact()).toMatchObject({ ai_opt_out: true, force_human: true });
    expect(audit).toHaveBeenCalledTimes(1);
    const auditCall = vi.mocked(audit).mock.calls[0]![0];
    expect(auditCall).toMatchObject({
      action: "contacts.always_human_marked",
      organizationId: ORG,
      resourceType: "contact",
      resourceId: CONTACT,
    });
    expect(JSON.stringify(auditCall.metadata)).toContain(CONTACT);
    expect(JSON.stringify(auditCall.metadata)).not.toContain("Mello");
  });

  it("marking again does not re-audit, but repairs a partial flag (unlocked)", async () => {
    myContact().ai_opt_out = true;
    const response = await POST(request("POST"), context());
    expect(response.status).toBe(200);
    expect(myContact().force_human).toBe(true);
    expect(audit).not.toHaveBeenCalled();
  });

  it("unmarking clears only the flag: it does NOT return the conversation", async () => {
    Object.assign(myContact(), { ai_opt_out: true, force_human: true });
    const response = await DELETE(request("DELETE"), context());
    expect(response.status).toBe(200);
    expect(myContact()).toMatchObject({ ai_opt_out: false, force_human: true });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "contacts.always_human_unmarked" }));
  });

  it("unmarking a contact that was not marked is not audited", async () => {
    expect((await DELETE(request("DELETE"), context())).status).toBe(200);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a database failure returns 500 and does NOT audit success", async () => {
    failUpdate = true;
    expect((await POST(request("POST"), context())).status).toBe(500);
    expect(audit).not.toHaveBeenCalled();
  });
});
