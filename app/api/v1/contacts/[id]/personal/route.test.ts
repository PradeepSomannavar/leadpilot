import { describe, expect, it, vi, beforeEach } from "vitest";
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

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const OTHER_CONTACT = "33333333-3333-4333-8333-333333333333";
const DEAL = "44444444-4444-4444-8444-444444444444";
const PIPELINE = "55555555-5555-4555-8555-555555555555";

interface ContactRow {
  id: string;
  organization_id: string;
  display_name: string | null;
  is_personal: boolean;
}

let contacts: Record<string, ContactRow>;
let openLeads: Array<Record<string, unknown>>;
let defaultPipeline: { id: string } | null;
let activities: Array<Record<string, unknown>>;
let failUpdate = false;

const context = (id = CONTACT) => ({ params: Promise.resolve({ id }) });
const req = () => new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/personal`, { method: "POST" });

function fakeQuery(table: string) {
  const state = {
    op: "select" as "select" | "update" | "insert",
    patch: {} as Record<string, unknown>,
    filtros: {} as Record<string, unknown>,
  };
  const result = () => {
    if (table === "contacts" && state.op === "update") {
      const row = Object.values(contacts).find(
        (c) => c.id === state.filtros["id"] && c.organization_id === state.filtros["organization_id"],
      );
      if (failUpdate) return { data: null, error: { message: "boom" } };
      if (!row) return { data: null, error: null };
      Object.assign(row, state.patch);
      return { data: { ...row }, error: null };
    }
    if (table === "contacts") {
      const row = Object.values(contacts).find(
        (c) => c.id === state.filtros["id"] && c.organization_id === state.filtros["organization_id"],
      );
      return { data: row ? { ...row } : null, error: null };
    }
    if (table === "crm_leads") return { data: openLeads, error: null };
    if (table === "crm_pipelines") return { data: defaultPipeline, error: null };
    if (table === "crm_lead_activities" && state.op === "insert") return { data: null, error: null };
    return { data: [], error: null };
  };
  const q = {
    select: () => q,
    update: (p: Record<string, unknown>) => {
      state.op = "update";
      state.patch = p;
      return q;
    },
    insert: (row: Record<string, unknown>) => {
      state.op = "insert";
      activities.push(row);
      return q;
    },
    eq: (k: string, v: unknown) => {
      state.filtros[k] = v;
      return q;
    },
    in: () => q,
    is: () => q,
    order: () => q,
    limit: () => q,
    maybeSingle: async () => result(),
    single: async () => result(),
    then: (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res),
  };
  return q;
}

beforeEach(() => {
  vi.clearAllMocks();
  contacts = {
    [CONTACT]: { id: CONTACT, organization_id: ORG, display_name: "Mello", is_personal: false },
  };
  openLeads = [];
  defaultPipeline = null;
  activities = [];
  failUpdate = false;
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ORG, idioma: "en" },
    org: { orgId: ORG, role: "manager" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => fakeQuery(table),
    // RAG chunk removal (#2394) returns the count, or 0 when there are no chunks.
    rpc: async () => ({ data: 0, error: null }),
  } as unknown as ReturnType<typeof createAdminClient>);
  vi.mocked(audit).mockResolvedValue(undefined);
});

describe("marking a contact as personal (spec 21, step 3)", () => {
  it("only managers and owners can mark a contact; agents get 403", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Acesso negado.", 403),
    });
    const response = await POST(req(), context());
    expect(response.status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("manager", expect.objectContaining({ resource: "contacts" }));
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("rejects read-only support before using the service role or auditing", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue({
      id: ORG,
      is_platform_admin: true,
      support: { organization_id: ORG, status: "active", access_mode: "support_readonly" },
    } as Awaited<ReturnType<typeof loadAuthUser>>);
    const response = await POST(req(), context());
    expect(response.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("returns 422 for a malformed UUID without touching the database", async () => {
    const response = await POST(req(), context("nao-e-uuid"));
    expect(response.status).toBe(422);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("returns 404 without marking a contact from another organization", async () => {
    const response = await POST(req(), context(OTHER_CONTACT));
    expect(response.status).toBe(404);
    expect(contacts[CONTACT]!.is_personal).toBe(false);
  });

  it("lets a manager set the flag and audit the NEW event without the phone number", async () => {
    const response = await POST(req(), context());
    expect(response.status).toBe(200);
    expect(contacts[CONTACT]!.is_personal).toBe(true);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contact.marked_personal",
        actorUserId: ORG,
        organizationId: ORG,
        resourceType: "contact",
        resourceId: CONTACT,
      }),
    );
    const metadata = vi.mocked(audit).mock.calls[0]?.[0]?.metadata ?? {};
    expect(JSON.stringify(metadata)).not.toContain("+55");
    expect(JSON.stringify(metadata)).toContain(CONTACT);
  });

  it("uses the exact event name and never reuses the block event (criterion 9)", async () => {
    await POST(req(), context());
    const action = vi.mocked(audit).mock.calls[0]?.[0]?.action;
    expect(action).toBe("contact.marked_personal");
    expect(action).not.toBe("contact.blocked");
  });

  it("does not audit or add a timeline entry when the contact is already personal", async () => {
    contacts[CONTACT]!.is_personal = true;
    const response = await POST(req(), context());
    expect(response.status).toBe(200);
    expect(audit).not.toHaveBeenCalled();
    expect(activities).toHaveLength(0);
  });

  it("audits without adding a timeline entry when there is no open deal (D6)", async () => {
    await POST(req(), context());
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "contact.marked_personal" }));
    expect(activities).toHaveLength(0);
  });

  it("adds the new timeline entry type to the correct open deal", async () => {
    openLeads = [
      { id: DEAL, organization_id: ORG, pipeline_id: PIPELINE, status: "open", last_activity_at: null, created_at: "2026-01-01T00:00:00Z" },
    ];
    defaultPipeline = { id: PIPELINE };
    await POST(req(), context());
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({
      organization_id: ORG,
      lead_id: DEAL,
      contact_id: CONTACT,
      type: "contact_marked_personal",
    });
  });

  it("returns 500 on database failure and does NOT audit success", async () => {
    failUpdate = true;
    const response = await POST(req(), context());
    expect(response.status).toBe(500);
    expect(audit).not.toHaveBeenCalled();
  });
});
