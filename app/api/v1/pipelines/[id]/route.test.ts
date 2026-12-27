import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { ORG_ID, OTHER_ORG, PIPE, authOk, pipelineRow, makeDb, deal } from "@/tests/helpers/stages-db-double";

const OTHER_PIPELINE = "55555555-5555-4555-8555-555555555555";
const THIRD_PIPELINE = "66666666-6666-4666-8666-666666666666";

const ctx = (id = OTHER_PIPELINE) => ({ params: Promise.resolve({ id }) });

function reqPatch(body: unknown, id = OTHER_PIPELINE) {
  return new NextRequest(`http://localhost/api/v1/pipelines/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

function reqDelete(id = OTHER_PIPELINE, qs = "") {
  return new NextRequest(`http://localhost/api/v1/pipelines/${id}${qs}`, { method: "DELETE" });
}

/** Two active pipelines, one default and one regular: the minimum needed to archive without hitting the last-pipeline rule. */
const twoPipelines = () => [
  pipelineRow({ id: PIPE, name: "Orders", slug: "pedidos", position: 1000, is_default: true }),
  pipelineRow({ id: OTHER_PIPELINE, name: "Clínica", slug: "clinica", position: 2000 }),
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PATCH /api/v1/pipelines/[id]", () => {
  it("requires manager", async () => {
    authOk();
    makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    await PATCH(reqPatch({ name: "Consultório" }), ctx());
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("without auth → forwards the response without writing", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    expect((await PATCH(reqPatch({ name: "X" }), ctx())).status).toBe(401);
    expect(db.escritas).toEqual([]);
  });

  it("renames the pipeline, filtering by the organization in the JWT", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Consultório" }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toEqual({ name: "Consultório" });
    expect(db.escritas[0]?.filtros).toContainEqual(["organization_id", ORG_ID]);
  });

  it("renaming to an existing name → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Orders" }), ctx());
    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("setting a default → CLEARS the previous default before marking the new one", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    await PATCH(reqPatch({ is_default: true }), ctx());

    expect(db.escritas.map((e) => [e.filtros.find(([c]) => c === "id")?.[1], e.patch])).toEqual([
      [PIPE, { is_default: false }],
      [OTHER_PIPELINE, { is_default: true }],
    ]);
    // Sequential, not parallel: otherwise the database could see both defaults at once.
    expect(db.eventos).toEqual([
      "start:crm_pipelines:0",
      "end:crm_pipelines:0",
      "start:crm_pipelines:1",
      "end:crm_pipelines:1",
    ]);
  });

  it("clearing the default → 422: the default can only be moved, not removed", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ is_default: false }, PIPE), ctx(PIPE));
    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("reordering recalculates position between neighbors", async () => {
    authOk();
    const db = makeDb({
      pipelines: [...twoPipelines(), pipelineRow({ id: THIRD_PIPELINE, name: "Obras", slug: "obras", position: 3000 })],
    });
    const { PATCH } = await import("./route");
    // "Obras" moves after "Pedidos" (1000) and before "Clínica" (2000).
    const res = await PATCH(reqPatch({ depois_de: PIPE }, THIRD_PIPELINE), ctx(THIRD_PIPELINE));

    expect(res.status).toBe(200);
    const patch = db.escritas[0]?.patch as { position: number };
    expect(patch.position).toBeGreaterThan(1000);
    expect(patch.position).toBeLessThan(2000);
  });

  it("depois_de: null moves the pipeline to the top of the list", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    await PATCH(reqPatch({ depois_de: null }), ctx());
    expect((db.escritas[0]?.patch as { position: number }).position).toBeLessThan(1000);
  });

  it("neighbor no longer in the list → 422", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ depois_de: "sumiu" }), ctx());
    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("pipeline from another organization → 404 and NO writes", async () => {
    authOk();
    const db = makeDb({
      pipelines: twoPipelines().map((f) => ({ ...f, organization_id: OTHER_ORG })),
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "X" }), ctx());
    expect(res.status).toBe(404);
    expect(db.escritas).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("editing an archived pipeline → 409", async () => {
    // This can happen innocently if the tab was open before the pipeline was archived.
    authOk();
    const db = makeDb({
      pipelines: [twoPipelines()[0]!, { ...twoPipelines()[1]!, is_archived: true }],
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "X" }), ctx());
    expect(res.status).toBe(409);
    expect(db.escritas).toEqual([]);
  });

  it("empty body → 422", async () => {
    authOk();
    makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    expect((await PATCH(reqPatch({}), ctx())).status).toBe(422);
  });

  it("trying to write `atalhos` through this route → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    const res = await PATCH(
      reqPatch({
        atalhos: [{ rotulo: "Armadilha", icone: "link", url: "javascript:alert(1)" }],
      }),
      ctx(),
    );
    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("emits pipeline.updated audit event", async () => {
    authOk();
    makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    await PATCH(reqPatch({ name: "Consultório" }), ctx());
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "pipeline.updated", resourceId: OTHER_PIPELINE }),
    );
  });

  /** Two pipelines, with the regular one archived — the state used by the archive drawer. */
  const withArchivedPipeline = () => [
    twoPipelines()[0]!,
    { ...twoPipelines()[1]!, is_archived: true },
  ];

  it("is_archived: false on its own → UNARCHIVES and emits pipeline.unarchived", async () => {
    authOk();
    const db = makeDb({ pipelines: withArchivedPipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ is_archived: false }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]).toMatchObject({ tipo: "update", patch: { is_archived: false } });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "pipeline.unarchived" }));

    // The response includes BOTH lists: the pipeline returns to the active list
    // and leaves the archive, so the drawer does not show the old state.
    const body = (await res.json()).data as {
      pipelines: Array<{ id: string }>;
      arquivados: Array<{ id: string }>;
    };
    expect(body.pipelines.map((f) => f.id)).toContain(OTHER_PIPELINE);
    expect(body.arquivados.map((f) => f.id)).not.toContain(OTHER_PIPELINE);
  });

  it("is_archived: true → 422 directing the user to Archive, with no writes", async () => {
    // Archiving has its own route because it counts dependencies first. PATCH
    // does not count any, so accepting this would bypass those checks.
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ is_archived: true }), ctx());
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toMatch(/Archive/i);
    expect(db.escritas).toEqual([]);
  });

  it("unarchiving COMBINED with another change → 409 and no writes", async () => {
    // A mixed request comes from a stale UI: name and position would be validated
    // against the ACTIVE list, which that UI still shows the target in.
    authOk();
    const db = makeDb({ pipelines: withArchivedPipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ is_archived: false, name: "Consultório" }), ctx());
    expect(res.status).toBe(409);
    expect(db.escritas).toEqual([]);
  });

  it("is_archived: false on an ALREADY ACTIVE pipeline → no write or audit", async () => {
    // The request is already satisfied: an old tab asking to unarchive a pipeline
    // that never left the list must not cause a write or an audit entry.
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ is_archived: false }), ctx());
    expect(res.status).toBe(200);
    expect(db.escritas).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/v1/pipelines/[id]", () => {
  it("archives by setting is_archived and does NOT delete", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]).toMatchObject({ tipo: "update", patch: { is_archived: true } });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "pipeline.archived" }));
  });

  it("archives a pipeline WITH deals while preserving its history", async () => {
    authOk();
    const db = makeDb({
      pipelines: twoPipelines(),
      leads: [deal("l1", "e1", { pipeline_id: OTHER_PIPELINE })],
    });
    const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(200);
    expect(db.escritas[0]?.patch).toEqual({ is_archived: true });
  });

  it("last active pipeline → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ pipelines: [pipelineRow({ id: OTHER_PIPELINE, name: "Clínica", is_default: true })] });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toMatch(/«Clínica» is the only active pipeline\./i);
    expect(db.escritas).toEqual([]);
  });

  it("default pipeline → 422 directing the user to choose another default first", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(PIPE), ctx(PIPE));
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toMatch(/Default/i);
    expect(db.escritas).toEqual([]);
  });

  it("webhook source destination → 422 NAMING the source, with no writes", async () => {
    authOk();
    const db = makeDb({
      pipelines: twoPipelines(),
      webhookSources: [
        { id: "w1", name: "Landing page", default_pipeline_id: OTHER_PIPELINE, organization_id: ORG_ID },
      ],
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toMatch(/Landing page/);
    expect(db.escritas).toEqual([]);
  });

  /** `pipeline_id` is stored in jsonb without a foreign key, so the database does not enforce it. */
  it("ACTIVE automation target → 422 naming the rule", async () => {
    authOk();
    const db = makeDb({
      pipelines: twoPipelines(),
      automationRules: [
        {
          id: "r1",
          name: "Lead do site",
          is_active: true,
          organization_id: ORG_ID,
          actions: [{ type: "create_or_move_lead", config: { pipeline_id: OTHER_PIPELINE, stage_id: "s1" } }],
        },
      ],
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toMatch(/Lead do site/);
    expect(db.escritas).toEqual([]);
  });

  it("INACTIVE automation does not prevent archiving — it does not currently move anything", async () => {
    authOk();
    const db = makeDb({
      pipelines: twoPipelines(),
      automationRules: [
        {
          id: "r1",
          name: "Off",
          is_active: false,
          organization_id: ORG_ID,
          actions: [{ type: "create_or_move_lead", config: { pipeline_id: OTHER_PIPELINE, stage_id: "s1" } }],
        },
      ],
    });
    const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(200);
    expect(db.escritas[0]?.patch).toEqual({ is_archived: true });
  });

  it("?definitivo=1 with deals → 422 offering to archive, with no writes", async () => {
    authOk();
    const db = makeDb({
      pipelines: twoPipelines(),
      leads: [deal("l1", "e1", { pipeline_id: OTHER_PIPELINE })],
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(OTHER_PIPELINE, "?definitivo=1"), ctx());
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toMatch(/Archive/i);
    expect(db.escritas).toEqual([]);
  });

  it("?definitivo=1 with all counts at zero → deletes permanently and emits pipeline.deleted", async () => {
    authOk();
    const db = makeDb({ pipelines: twoPipelines() });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(OTHER_PIPELINE, "?definitivo=1"), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas[0]).toMatchObject({ tipo: "delete", table: "crm_pipelines" });
    expect(db.escritas[0]?.filtros).toContainEqual(["organization_id", ORG_ID]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "pipeline.deleted" }));
  });

  it("pipeline from another organization → 404 and no writes", async () => {
    authOk();
    const db = makeDb({
      pipelines: twoPipelines().map((f) => ({ ...f, organization_id: OTHER_ORG })),
    });
    const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(404);
    expect(db.escritas).toEqual([]);
  });

  it("?definitivo=1 on an ARCHIVED pipeline without deals → deletes and emits pipeline.deleted", async () => {
    authOk();
    const db = makeDb({
      pipelines: [twoPipelines()[0]!, { ...twoPipelines()[1]!, is_archived: true }],
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(OTHER_PIPELINE, "?definitivo=1"), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas[0]).toMatchObject({ tipo: "delete", table: "crm_pipelines" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "pipeline.deleted" }));
  });

  it("?definitivo=1 on an ARCHIVED pipeline with deals → 422 without telling the user to archive again", async () => {
    authOk();
    const db = makeDb({
      pipelines: [twoPipelines()[0]!, { ...twoPipelines()[1]!, is_archived: true }],
      leads: [deal("l1", "e1", { pipeline_id: OTHER_PIPELINE })],
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(OTHER_PIPELINE, "?definitivo=1"), ctx());

    expect(res.status).toBe(422);
    const msg = (await res.json()).error.message as string;
    expect(msg).toMatch(/1 negócio/);
    expect(msg).toMatch(/It's already archived, so archiving again doesn't solve it:/i);
    expect(msg).not.toMatch(/Arquive em vez de excluir/);
    expect(db.escritas).toEqual([]);
  });
});

// This test isolates the handler; support authorization is covered by its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
