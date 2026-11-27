import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

import { POST } from "./route";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const organization = "11111111-1111-4111-8111-111111111111";
const contact = "22222222-2222-4222-8222-222222222222";
const otherContact = "33333333-3333-4333-8333-333333333333";

const filters: Record<string, unknown> = {};
/** The UPDATE sent by the route — this proves it clears all three fields. */
let sentPatch: Record<string, unknown> | null = null;
let resultRow: Record<string, unknown> | null = null;
let updateError: { message: string } | null = null;

const context = (id = contact) => ({ params: Promise.resolve({ id }) });
const req = () =>
  new NextRequest(`http://localhost/api/v1/contacts/${contact}/unblock`, { method: "POST" });

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(filters)) delete filters[k];
  sentPatch = null;
  resultRow = { id: contact, display_name: "Mello", phone_number: "+5541999953255", is_blocked: false, blocked_reason: null, blocked_at: null };
  updateError = null;
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: organization },
    org: { orgId: organization, role: "admin" },
  } as Awaited<ReturnType<typeof requireRole>>);

  const query = {
    update: (values: Record<string, unknown>) => {
      sentPatch = values;
      return query;
    },
    eq: (key: string, value: unknown) => {
      filters[key] = value;
      return query;
    },
    select: () => query,
    maybeSingle: async () => {
      if (updateError) return { data: null, error: updateError };
      // Filtering by organization and ID prevents an ID from ANOTHER
      // organization from being unblocked — the fake database must enforce this.
      const matches = filters["id"] === contact && filters["organization_id"] === organization;
      return { data: matches ? resultRow : null, error: null };
    },
  };
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => query,
  } as unknown as ReturnType<typeof createAdminClient>);
});

describe("unblock contact (override for rule W-02)", () => {
  it("requires ADMIN — this is not record editing, but reopening a closed channel", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Acesso negado.", 403),
    });
    const response = await POST(req(), context());
    expect(response.status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("admin", expect.objectContaining({ resource: "contacts" }));
    // A denied request touches neither the database nor the audit log: order matters.
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("read-only support is denied before service-role access and auditing", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue({
      id: organization,
      is_platform_admin: true,
      support: { organization_id: organization, status: "active", access_mode: "support_readonly" },
    } as Awaited<ReturnType<typeof loadAuthUser>>);
    const response = await POST(req(), context());
    expect(response.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("clears all THREE fields — leaving `blocked_reason` would make the badge lie", async () => {
    const response = await POST(req(), context());
    expect(response.status).toBe(200);
    expect(sentPatch).toEqual({ is_blocked: false, blocked_reason: null, blocked_at: null });
  });

  it("filters by organization IN ADDITION to ID — an ID from another org is not unblocked", async () => {
    const response = await POST(req(), context(otherContact));
    expect(response.status).toBe(404);
    expect(filters["organization_id"]).toBe(organization);
    // The UPDATE was built, but the filters did not match: nothing was changed.
    expect(sentPatch).toEqual({ is_blocked: false, blocked_reason: null, blocked_at: null });
  });

  it("audits `contact.unblocked` with actor, organization, and contact — but WITHOUT phone", async () => {
    await POST(req(), context());
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contact.unblocked",
        actorUserId: organization,
        organizationId: organization,
        resourceType: "contact",
        resourceId: contact,
      }),
    );
    // The audit log is not a place for personal data: the phone is already in another
    // table, and `contact_id` identifies the record without exposing it.
    const metadata = vi.mocked(audit).mock.calls[0]?.[0]?.metadata ?? {};
    expect(JSON.stringify(metadata)).not.toContain("+5541999953255");
  });

  it("an ID that is not a UUID returns 422 without touching the database", async () => {
    const response = await POST(req(), context("nao-e-uuid"));
    expect(response.status).toBe(422);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("a database failure returns 500 and does NOT audit success", async () => {
    updateError = { message: "boom" };
    const response = await POST(req(), context());
    expect(response.status).toBe(500);
    expect(audit).not.toHaveBeenCalled();
  });
});
