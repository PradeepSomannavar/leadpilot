import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { ORG_ID, OTHER_ORG, PIPE, authOk, withAttribution, stage, pipeline, makeDb } from "@/tests/helpers/stages-db-double";

const ctx = { params: Promise.resolve({ id: PIPE }) };

function reqPost(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/stages`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/pipelines/[id]/stages", () => {
  it("without auth → forwards the requireRole response without writing", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const db = makeDb({ stages: pipeline() });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "Follow-up" }), ctx);
    expect(res.status).toBe(401);
    expect(db.escritas).toEqual([]);
  });

  it("requires manager", async () => {
    authOk();
    makeDb({ stages: pipeline() });
    const { POST } = await import("./route");
    await POST(reqPost({ name: "Follow-up" }), ctx);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("pipeline from another organization → 404 and NO writes", async () => {
    authOk();
    const db = makeDb({
      pipelineOrg: OTHER_ORG,
      stages: pipeline().map((e) => ({ ...e, organization_id: OTHER_ORG })),
    });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "Follow-up" }), ctx);

    expect(res.status).toBe(404);
    expect(db.escritas).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("name already used in the pipeline → 422 with the rule's message and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { POST } = await import("./route");
    // "proposta" differs from «Proposta» only in case; users read them as the same column.
    const res = await POST(reqPost({ name: "proposal" }), ctx);

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("unprocessable_entity");
    expect(body.error.message).toBe(
      "A stage named «Proposal» already exists in this pipeline. Choose another name.",
    );
    expect(db.escritas).toEqual([]);
  });

  it("blank name → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "   " }), ctx);

    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("creates a stage at the end of the pipeline, with a slug and the tenant from the JWT", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "Pós-venda" }), ctx);

    expect(res.status).toBe(201);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.tipo).toBe("insert");
    expect(db.escritas[0]?.patch).toEqual(
      withAttribution({
        organization_id: ORG_ID,
        pipeline_id: PIPE,
        name: "Pós-venda",
        slug: "pos-venda",
        // The pipeline's last position is 4000 (the fixture is out of order):
        // the new stage goes AFTER it, not in the middle.
        position: 5000,
      }),
    );

    const body = (await res.json()) as { data: { etapas: Array<{ id: string; name: string }> } };
    expect(body.data.etapas.map((e) => e.name)).toEqual([
      "New",
      "Proposal",
      "Pago",
      "Canceled",
      "Pós-venda",
    ]);
  });

  it("adds a suffix when an ARCHIVED stage already uses the slug", async () => {
    authOk();
    // `uniq_crm_stages_pipeline_slug` is NOT partial: archived stages still hold their slugs.
    const db = makeDb({
      stages: [
        ...pipeline(),
        stage({ id: "e9", name: "Retorno antigo", slug: "follow-up", position: 9000, is_archived: true }),
      ],
    });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "Follow-up" }), ctx);

    expect(res.status).toBe(201);
    expect(db.escritas[0]?.patch).toMatchObject({ slug: "follow-up-2" });
  });

  it("successful creation audits pipeline.stage_created", async () => {
    authOk();
    makeDb({ stages: pipeline() });
    const { POST } = await import("./route");
    await POST(reqPost({ name: "Follow-up" }), ctx);

    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "pipeline.stage_created",
        organizationId: ORG_ID,
        resourceType: "crm_stage",
      }),
    );
  });

  it("unique index 23505 → 409 in Portuguese without PostgreSQL text", async () => {
    authOk();
    makeDb({
      stages: pipeline(),
      writeError: () => ({
        code: "23505",
        message: 'duplicate key value violates unique constraint "uniq_crm_stages_pipeline_slug"',
      }),
    });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "Follow-up" }), ctx);

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain("Follow-up");
    expect(body.error.message).not.toContain("unique");
    expect(body.error.message).not.toContain("constraint");
  });

  it("unexpected database error → 500 without claiming success", async () => {
    authOk();
    makeDb({
      stages: pipeline(),
      writeError: () => ({ code: "08006", message: "connection failure" }),
    });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "Follow-up" }), ctx);
    expect(res.status).toBe(500);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/pipelines/[id]/stages", () => {
  it("returns the stage's saved close probability and team notice setting", async () => {
    authOk();
    const stages = pipeline().map((e) =>
      e.id === "e2"
        ? { ...e, win_probability: 40, avisar_na_central: true }
        : e.id === "e3"
          ? { ...e, win_probability: 100, avisar_na_central: false }
          : { ...e, win_probability: null, avisar_na_central: false },
    );
    makeDb({ stages });
    const { GET } = await import("./route");
    const req = new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/stages`, { method: "GET" });
    const res = await GET(req, ctx);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: Array<{ id: string; win_probability: number | null; avisar_na_central: boolean }>;
    };
    const byId = Object.fromEntries(body.data.map((e) => [e.id, e]));
    // A calibrated stage returns its saved value. If the select omits the column,
    // the field is undefined and `toEqual` fails.
    expect(byId["e2"]?.win_probability).toEqual(40);
    expect(byId["e2"]?.avisar_na_central).toEqual(true);
    // Won counts as 100 IN THE RULE (not stored here); the calibrated value is returned unchanged.
    expect(byId["e3"]?.win_probability).toEqual(100);
    // An uncalibrated stage returns null, not undefined, because the select includes the column.
    expect(byId["e1"]?.win_probability).toEqual(null);
  });

  it("honors the tenant from the JWT (stages from other organizations are omitted)", async () => {
    authOk();
    const stages = pipeline().map((e) => ({
      ...e,
      organization_id: OTHER_ORG,
      win_probability: 50,
      avisar_na_central: true,
    }));
    makeDb({ pipelineOrg: OTHER_ORG, stages });
    const { GET } = await import("./route");
    const req = new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/stages`, { method: "GET" });
    const res = await GET(req, ctx);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ id: string }> };
    expect(body.data).toEqual([]);
  });
});

// This test isolates the handler; support authorization is covered by its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
