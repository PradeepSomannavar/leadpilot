import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  client: vi.fn(),
  modulo: vi.fn(),
  suporte: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.suporte }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: deps.modulo }));

import { POST } from "./route";

const CONTACT = "11111111-1111-4111-8111-111111111111";
const ENROLLMENT = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const ctx = { params: Promise.resolve({ id: CONTACT, enrollmentId: ENROLLMENT }) };
const req = (body: unknown = { lead_id: LEAD }) =>
  new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/roteiros/${ENROLLMENT}/negocio`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

interface InsertedRow {
  [k: string]: unknown;
}

function queryChain(result: unknown) {
  const c = {
    select: () => c,
    eq: () => c,
    order: () => c,
    limit: () => c,
    maybeSingle: async () => result,
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(res, rej),
  };
  return c;
}

function fakeClient(opts: {
  enrollment?: unknown;
  lead?: unknown;
  vinculo?: unknown;
  erroDoInsert?: { code?: string; message: string } | null;
  inseridos?: InsertedRow[];
}) {
  const insertedRows = opts.inseridos ?? [];
  return {
    from: (table: string) => {
      if (table === "followup_enrollments") return queryChain({ data: opts.enrollment ?? null, error: null });
      if (table === "crm_leads") return queryChain({ data: opts.lead ?? null, error: null });
      if (table === "followup_enrollment_events") {
        return {
          ...queryChain({ data: opts.vinculo ?? null, error: null }),
          insert: async (row: InsertedRow) => {
            insertedRows.push(row);
            return { data: null, error: opts.erroDoInsert ?? null };
          },
        };
      }
      return queryChain({ data: null, error: null });
    },
  };
}

const activeEnrollment = { id: ENROLLMENT, status: "coletando", contact_id: CONTACT };
const openLead = { id: LEAD, status: "open", contact_id: CONTACT };

beforeEach(() => {
  vi.clearAllMocks();
  deps.modulo.mockResolvedValue(true);
  deps.suporte.mockResolvedValue(null);
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "eu", idioma: "pt-BR" },
    org: { orgId: "org", role: "manager" },
  });
});

describe("POST .../roteiros/:enrollmentId/negocio", () => {
  it("rejects read-only support before checking RBAC", async () => {
    deps.suporte.mockResolvedValue(new Response(null, { status: 403 }));
    const res = await POST(req(), ctx);
    expect(res.status).toBe(403);
    expect(deps.role).not.toHaveBeenCalled();
    expect(deps.client).not.toHaveBeenCalled();
  });

  it("returns 404 without touching the database when the module is disabled", async () => {
    deps.modulo.mockResolvedValue(false);
    const res = await POST(req(), ctx);
    expect(res.status).toBe(404);
    expect(deps.client).not.toHaveBeenCalled();
  });

  it("returns 400 when lead_id is not a UUID", async () => {
    const res = await POST(req({ lead_id: "lead-1" }), ctx);
    expect(res.status).toBe(400);
  });

  it("returns 404 for another contact's script", async () => {
    deps.client.mockResolvedValue(fakeClient({ enrollment: null }));
    const res = await POST(req(), ctx);
    expect(res.status).toBe(404);
  });

  it("returns 409 for a finished run (the next one resolves it again)", async () => {
    deps.client.mockResolvedValue(
      fakeClient({ enrollment: { ...activeEnrollment, status: "completed" } }),
    );
    const res = await POST(req(), ctx);
    expect(res.status).toBe(409);
  });

  it("returns 422 for a closed card or one belonging to another contact", async () => {
    deps.client.mockResolvedValue(
      fakeClient({ enrollment: activeEnrollment, lead: { ...openLead, status: "won" } }),
    );
    expect((await POST(req(), ctx)).status).toBe(422);

    deps.client.mockClear();
    deps.client.mockResolvedValue(
      fakeClient({ enrollment: activeEnrollment, lead: { ...openLead, contact_id: "outro" } }),
    );
    expect((await POST(req(), ctx)).status).toBe(422);
  });

  it("FIRST WINS: returns an existing link without writing it again", async () => {
    const insertedRows: InsertedRow[] = [];
    deps.client.mockResolvedValue(
      fakeClient({
        enrollment: activeEnrollment,
        lead: openLead,
        vinculo: { payload: { lead_id: "44444444-4444-4444-8444-444444444444" } },
        inseridos: insertedRows,
      }),
    );
    const res = await POST(req(), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      data: { lead_id: "44444444-4444-4444-8444-444444444444" },
    });
    expect(insertedRows).toHaveLength(0);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("writes the link to the run's TRAIL with a fixed key and only lead_id", async () => {
    const insertedRows: InsertedRow[] = [];
    deps.client.mockResolvedValue(
      fakeClient({ enrollment: activeEnrollment, lead: openLead, vinculo: null, inseridos: insertedRows }),
    );
    const res = await POST(req(), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { lead_id: LEAD } });
    expect(insertedRows).toEqual([
      {
        organization_id: "org",
        enrollment_id: ENROLLMENT,
        node_id: null,
        event_type: "roteiro_negocio",
        payload: { lead_id: LEAD },
        idempotency_key: "roteiro_negocio",
      },
    ]);
    // The audit log records who chose the deal; the trail has no author.
    expect(deps.audit).toHaveBeenCalledTimes(1);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "followup_enrollment.negocio_escolhido",
        actorUserId: "eu",
        organizationId: "org",
        resourceId: ENROLLMENT,
        metadata: { lead_id: LEAD, contact_id: CONTACT },
      }),
    );
  });

  it("on a concurrent insert (23505), returns the first link rather than an error", async () => {
    deps.client.mockResolvedValue(
      fakeClient({
        enrollment: activeEnrollment,
        lead: openLead,
        vinculo: null,
        erroDoInsert: { code: "23505", message: "duplicate key" },
      }),
    );
    const res = await POST(req(), ctx);
    // If no link can be read after the conflict, return 200 with the requested deal:
    // reloading the record shows the card that was actually saved.
    expect(res.status).toBe(200);
  });
});
