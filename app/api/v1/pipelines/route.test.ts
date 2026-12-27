import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { ORG_ID, OTHER_ORG, PIPE, authOk, pipelineRow, makeDb } from "@/tests/helpers/stages-db-double";

function reqPost(body: unknown) {
  return new NextRequest("http://localhost/api/v1/pipelines", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const onePipeline = () => [pipelineRow({ id: PIPE, name: "Orders", slug: "pedidos", is_default: true })];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/pipelines", () => {
  it("without auth → forwards the requireRole response without writing", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const db = makeDb({ pipelines: onePipeline() });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "Clínica" }));
    expect(res.status).toBe(401);
    expect(db.escritas).toEqual([]);
  });

  /** The 401 test would also pass if the route required `viewer`. This test verifies the role. */
  it("requires manager", async () => {
    authOk();
    makeDb({ pipelines: onePipeline() });
    const { POST } = await import("./route");
    await POST(reqPost({ name: "Clínica" }));
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("duplicate name → 422 with the rule's message and NO writes", async () => {
    authOk();
    const db = makeDb({ pipelines: onePipeline() });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "orders" }));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toBe("A pipeline named «Orders» already exists. Choose another name.");
    expect(db.escritas).toEqual([]);
  });

  it("creates the pipeline WITH all four stages in the same request", async () => {
    // ⚠️ A pipeline without stages is a dead board: the board opens with no columns and
    // receives no deals. Stages are not optional — they are part of creation.
    authOk();
    const db = makeDb({ pipelines: onePipeline() });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "Clínica" }));

    expect(res.status).toBe(201);
    const pipelineInsert = db.escritas.find((e) => e.table === "crm_pipelines");
    expect(pipelineInsert?.tipo).toBe("insert");
    expect(pipelineInsert?.patch).toMatchObject({
      organization_id: ORG_ID,
      name: "Clínica",
      slug: "clinica",
    });

    const stagesInsert = db.escritas.find((e) => e.table === "crm_stages");
    const stages = stagesInsert?.patch as Record<string, unknown>[];
    expect(stages).toHaveLength(4);
    expect(stages.map((e) => e.name)).toEqual(["New", "In progress", "Won", "Lost"]);
    expect(stages.filter((e) => e.is_won)).toHaveLength(1);
    expect(stages.every((e) => e.organization_id === ORG_ID)).toBe(true);
  });

  it("stages are inserted AFTER the pipeline — they need its pipeline_id", async () => {
    authOk();
    const db = makeDb({ pipelines: onePipeline() });
    const { POST } = await import("./route");
    await POST(reqPost({ name: "Clínica" }));
    const order = db.escritas.map((e) => e.table);
    expect(order.indexOf("crm_pipelines")).toBeLessThan(order.indexOf("crm_stages"));
  });

  it("the organization's FIRST pipeline is created as the default", async () => {
    // If the seed trigger did not run during installation, the organization has no
    // default pipeline and every lead created without a selected pipeline disappears.
    authOk();
    const db = makeDb({ pipelines: [] });
    const { POST } = await import("./route");
    await POST(reqPost({ name: "Clínica" }));
    expect(db.escritas[0]?.patch).toMatchObject({ is_default: true });
  });

  it("the second pipeline does NOT take the default from the existing one", async () => {
    authOk();
    const db = makeDb({ pipelines: onePipeline() });
    const { POST } = await import("./route");
    await POST(reqPost({ name: "Clínica" }));
    expect(db.escritas[0]?.patch).toMatchObject({ is_default: false });
  });

  it("slug does not collide with an ARCHIVED pipeline — the unique index is not partial", async () => {
    authOk();
    const db = makeDb({
      pipelines: [
        ...onePipeline(),
        pipelineRow({ id: "f-velho", name: "Antiga clínica", slug: "clinica", is_archived: true }),
      ],
    });
    const { POST } = await import("./route");
    await POST(reqPost({ name: "Clínica" }));
    expect((db.escritas[0]?.patch as Record<string, unknown>).slug).not.toBe("clinica");
  });

  it("emits audit pipeline.created", async () => {
    authOk();
    makeDb({ pipelines: onePipeline() });
    const { POST } = await import("./route");
    await POST(reqPost({ name: "Clínica" }));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "pipeline.created", organizationId: ORG_ID }),
    );
  });

  it("stage creation fails → the newly created pipeline is DELETED and the response is an error", async () => {
    authOk();
    const db = makeDb({
      pipelines: onePipeline(),
      writeError: (_n, table) =>
        table === "crm_stages" ? { code: "XX000", message: "boom" } : null,
    });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "Clínica" }));

    expect(res.status).toBe(500);
    const compensation = db.escritas.find((e) => e.tipo === "delete");
    expect(compensation?.table).toBe("crm_pipelines");
    expect(compensation?.filtros).toContainEqual(["organization_id", ORG_ID]);
    expect(audit).not.toHaveBeenCalledWith(expect.objectContaining({ action: "pipeline.created" }));
  });

  it("blank name → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ pipelines: onePipeline() });
    const { POST } = await import("./route");
    const res = await POST(reqPost({ name: "   " }));
    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("non-JSON body → 400", async () => {
    authOk();
    makeDb({ pipelines: onePipeline() });
    const { POST } = await import("./route");
    const req = new NextRequest("http://localhost/api/v1/pipelines", {
      method: "POST",
      body: "nao-e-json",
      headers: { "content-type": "application/json" },
    });
    expect((await POST(req)).status).toBe(400);
  });
});

  describe("GET /api/v1/pipelines — active organization", () => {
  it("does not return a pipeline from another organization of the same user", async () => {
    authOk();
    const db = makeDb({
      pipelines: [
        pipelineRow({ id: "p-minha", name: "Orders" }),
        pipelineRow({ id: "p-alheia", name: "Funil da outra empresa", organization_id: OTHER_ORG }),
      ],
    });
    const { GET } = await import("./route");
    const res = await GET();

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ id: string; organization_id: string }> };
    expect(body.data.map((p) => p.id)).toEqual(["p-minha"]);
    // The assertion above would pass with an empty list; this distinguishes "filtered correctly"
    // from "returned nothing".
    expect(body.data).toHaveLength(1);
    expect(db.escritas).toEqual([]);
  });
});

// This test isolates the handler; support authorization is covered by its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
