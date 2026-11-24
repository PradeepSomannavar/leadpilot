
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  enroll: vi.fn(),
  /** `createAdminClient().from(...)` — the ownership rule reads contact and conversation. */
  adminFrom: vi.fn(),
  /** `createClient().from(...)` — the GET lists the enrollments. */
  lista: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.auth }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (table: string) => mocks.adminFrom(table) }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => mocks.lista() }),
}));
vi.mock("@/lib/followup/enroll", () => ({
  ENROLLMENT_LIST_COLUMNS: "id, pointer_id, contact_id, status, started_at, updated_at",
  enrollFollowupFlow: mocks.enroll,
}));

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "c0000000-0000-4000-8000-000000000001";
const CONVERSATION = "c0000000-0000-4000-8000-0000000000c1";
const FLOW = "f0000000-0000-4000-8000-0000000000aa";
const ATTENDANT = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";

/** The contact's wallet, as the rule reads it (`contacts.carteira_user_id`). */
function adminContact(wallet: string | null = null) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { carteira_user_id: wallet }, error: null }),
  };
  return chain;
}

/** The contact's conversations — the rule reads the queue as a list. */
function fakeConversations(rows: Array<Record<string, unknown>> = []) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(ok, err);
  return chain;
}

/** The GET list: chains `.eq`/`.order` and resolves the way PostgREST resolves. */
function listOf(rows: Array<Record<string, unknown>> = []) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.order = () => chain;
  chain.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(ok, err);
  return chain;
}

function enrollment(body: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost/api/v1/ai/followups/enrollments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pointer_id: FLOW, contact_id: CONTACT, conversation_id: CONVERSATION, ...body }),
  });
}

function listing(contactId: string) {
  return new NextRequest(
    `http://localhost/api/v1/ai/followups/enrollments?contact_id=${encodeURIComponent(contactId)}`,
    { method: "GET" },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.adminFrom.mockImplementation((table: string) =>
    table === "contacts" ? adminContact() : fakeConversations(),
  );
  mocks.lista.mockReturnValue(listOf());
  mocks.enroll.mockResolvedValue({ ok: true, enrollment: { id: "e-1", contact_id: CONTACT } });
  mocks.auth.mockResolvedValue({
    ok: true,
    user: { id: ATTENDANT, idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "agent" },
  });
});

describe("#3746 — the Attendant enrolls the customer they serve", () => {
  it("⭐ `agent` who owns the payload's conversation enrolls: 201 and the enrollment happens", async () => {
    mocks.adminFrom.mockImplementation((table: string) =>
      table === "contacts"
        ? adminContact()
        : fakeConversations([{ id: CONVERSATION, assigned_to_user_id: ATTENDANT }]),
    );

    const response = await POST(enrollment());

    expect(response.status).toBe(201);
    expect(mocks.enroll).toHaveBeenCalledTimes(1);
    expect(mocks.enroll).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ organizationId: ORG, contactId: CONTACT, pointerId: FLOW, actorUserId: ATTENDANT }),
    );
  });

  it("`agent` with the CONTACT in their wallet also enrolls, even without the conversation", async () => {
    // The conversation exists and belongs to SOMEONE ELSE: ownership comes from the wallet, and the rule's OR
    // doesn't require both.
    mocks.adminFrom.mockImplementation((table: string) =>
      table === "contacts"
        ? adminContact(ATTENDANT)
        : fakeConversations([{ id: CONVERSATION, assigned_to_user_id: OTHER }]),
    );

    const response = await POST(enrollment());

    expect(response.status).toBe(201);
    expect(mocks.enroll).toHaveBeenCalledTimes(1);
  });

  it("⭐ an `agent` who is NOT the owner gets 403 `fora_da_posse` and nothing is enrolled", async () => {
    mocks.adminFrom.mockImplementation((table: string) =>
      table === "contacts"
        ? adminContact(OTHER)
        : fakeConversations([{ id: CONVERSATION, assigned_to_user_id: OTHER }]),
    );

    const response = await POST(enrollment());

    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("fora_da_posse");
    expect(mocks.enroll).not.toHaveBeenCalled();
  });

  it("the payload's conversation is the scope: ANOTHER contact's conversation is 404, not 403", async () => {
    // The rule checked the requested conversation and it isn't this contact's — it's a wrong
    // id in the payload, and saying "it isn't yours" would send support chasing permission.
    mocks.adminFrom.mockImplementation((table: string) =>
      table === "contacts" ? adminContact() : fakeConversations([]),
    );

    const response = await POST(enrollment());

    expect(response.status).toBe(404);
    expect(mocks.enroll).not.toHaveBeenCalled();
  });

  it("CONTROL: `manager` enrolls without any ownership (anti-regression)", async () => {
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: OTHER, idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: "manager" },
    });

    const response = await POST(enrollment());

    expect(response.status).toBe(201);
    expect(mocks.enroll).toHaveBeenCalledTimes(1);
  });
});

describe("#3746 — the panel reads the capability from the server (`meta.pode_inscrever`)", () => {
  it("`agent` who owns the customer receives `pode_inscrever: true`", async () => {
    mocks.adminFrom.mockImplementation((table: string) =>
      table === "contacts"
        ? adminContact(ATTENDANT)
        : fakeConversations([{ id: CONVERSATION, assigned_to_user_id: ATTENDANT }]),
    );

    const response = await GET(listing(CONTACT));

    expect(response.status).toBe(200);
    expect((await response.json()) as { meta?: { pode_inscrever?: boolean } }).toMatchObject({
      meta: { pode_inscrever: true },
    });
  });

  it("an `agent` outside the customer receives `pode_inscrever: false` (the button doesn't appear)", async () => {
    mocks.adminFrom.mockImplementation((table: string) =>
      table === "contacts"
        ? adminContact(OTHER)
        : fakeConversations([{ id: CONVERSATION, assigned_to_user_id: OTHER }]),
    );

    const response = await GET(listing(CONTACT));

    expect((await response.json()) as { meta?: { pode_inscrever?: boolean } }).toMatchObject({
      meta: { pode_inscrever: false },
    });
  });
});
