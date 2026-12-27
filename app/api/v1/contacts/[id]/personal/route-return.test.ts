import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

import { DELETE } from "./route";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";

interface Row {
  id: string;
  organization_id: string;
  [k: string]: unknown;
}

let contacts: Record<string, Row>;
let activities: Array<Record<string, unknown>>;
const touchedTables = new Set<string>();

const context = (id = CONTACT) => ({ params: Promise.resolve({ id }) });
const req = () => new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/personal`, { method: "DELETE" });

function fakeQuery(table: string) {
  touchedTables.add(table);
  const state = { op: "select" as "select" | "update" | "insert", patch: {} as Record<string, unknown>, filtros: {} as Record<string, unknown> };
  const result = () => {
    if (state.op === "insert") {
      activities.push(state.patch);
      return { data: null, error: null };
    }
    const row = contacts[state.filtros["id"] as string];
    const matches = row && row["organization_id"] === state.filtros["organization_id"];
    if (state.op === "update") {
      if (!matches) return { data: null, error: null };
      Object.assign(row, state.patch);
      return { data: { ...row }, error: null };
    }
    return { data: matches ? { ...row } : null, error: null };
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
      state.patch = row;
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
    [CONTACT]: { id: CONTACT, organization_id: ORG, display_name: "Mello", is_personal: true },
  };
  activities = [];
  touchedTables.clear();
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ORG, idioma: "en" },
    org: { orgId: ORG, role: "manager" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockReturnValue({
    // No open deal (D6 says to skip the timeline silently). The marking test
    // covers the timeline when there is a deal to attach it to.
    from: (table: string) => fakeQuery(table),
  } as unknown as ReturnType<typeof createAdminClient>);
  vi.mocked(audit).mockResolvedValue(undefined);
});

describe("unmarking a personal contact (spec 21, step 5)", () => {
  it("only managers and owners can unmark a contact; agents get 403", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Acesso negado.", 403),
    });
    const response = await DELETE(req(), context());
    expect(response.status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("manager", expect.objectContaining({ resource: "contacts" }));
    expect(audit).not.toHaveBeenCalled();
  });

  it("clears the flag and audits the NEW event without including the phone number", async () => {
    const response = await DELETE(req(), context());
    expect(response.status).toBe(200);
    expect(contacts[CONTACT]!["is_personal"]).toBe(false);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contact.unmarked_personal",
        actorUserId: ORG,
        organizationId: ORG,
        resourceType: "contact",
        resourceId: CONTACT,
      }),
    );
    const metadata = vi.mocked(audit).mock.calls[0]?.[0]?.metadata ?? {};
    expect(JSON.stringify(metadata)).not.toContain("+55");
  });

  it("uses the exact event name and never reuses the unblock event (criterion 9)", async () => {
    await DELETE(req(), context());
    const action = vi.mocked(audit).mock.calls[0]?.[0]?.action;
    expect(action).toBe("contact.unmarked_personal");
    expect(action).not.toBe("contact.unblocked");
  });

  it("does not audit again when the contact is already operational", async () => {
    contacts[CONTACT]!["is_personal"] = false;
    const response = await DELETE(req(), context());
    expect(response.status).toBe(200);
    expect(audit).not.toHaveBeenCalled();
  });

  it("leaves messages untouched so the full history is available on return", async () => {
    await DELETE(req(), context());
    expect(touchedTables.has("messages")).toBe(false);
  });

  it("reactivates nothing: only contacts, lead reads, and auditing are involved", async () => {
    await DELETE(req(), context());
    for (const t of touchedTables) {
      expect(["contacts", "crm_leads", "crm_pipelines", "crm_lead_activities"]).toContain(t);
    }
  });
});
