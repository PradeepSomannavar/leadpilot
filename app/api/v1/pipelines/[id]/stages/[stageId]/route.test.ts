import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import {
  ORG_ID,
  OTHER_ORG,
  PIPE,
  USER_ID,
  authOk,
  withAttribution,
  stage,
  pipeline,
  makeDb,
  deal,
} from "@/tests/helpers/stages-db-double";

const url = `http://localhost/api/v1/pipelines/${PIPE}/stages/e2`;

function ctx(stageId = "e2") {
  return { params: Promise.resolve({ id: PIPE, stageId }) };
}

function reqPatch(body: unknown) {
  return new NextRequest(url, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

function reqDelete(destination?: string) {
  return new NextRequest(destination ? `${url}?destino=${destination}` : url, { method: "DELETE" });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PATCH /api/v1/pipelines/[id]/stages/[stageId]", () => {
  it("without auth → forwards the requireRole response without writing", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Insufficient permission. Requires role >= manager.", 403, {}),
    });
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Budget" }), ctx());
    expect(res.status).toBe(403);
    expect(db.escritas).toEqual([]);
  });

  it("requires manager", async () => {
    authOk();
    makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    await PATCH(reqPatch({ name: "Budget" }), ctx());
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("stage from another organization → 404 and NO writes", async () => {
    authOk();
    const db = makeDb({
      stages: pipeline().map((e) => ({ ...e, organization_id: OTHER_ORG })),
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Budget", is_won: true }), ctx());

    expect(res.status).toBe(404);
    expect(db.escritas).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("pipeline from another organization → 404 and NO writes", async () => {
    authOk();
    const db = makeDb({
      pipelineOrg: OTHER_ORG,
      stages: pipeline().map((e) => ({ ...e, organization_id: OTHER_ORG })),
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Budget" }), ctx());

    expect(res.status).toBe(404);
    expect(db.escritas).toEqual([]);
  });

  it("stage from another pipeline in the same organization → 404 and NO writes", async () => {
    authOk();
    const db = makeDb({
      stages: [
        ...pipeline(),
        stage({ id: "x1", name: "Etapa alheia", slug: "alheia", pipeline_id: "outro-funil" }),
      ],
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Budget" }), ctx("x1"));

    expect(res.status).toBe(404);
    expect(db.escritas).toEqual([]);
  });

  it("marking an ARCHIVED stage as won → 409 and NO writes", async () => {
    authOk();
    const db = makeDb({
      stages: [
        ...pipeline(),
        stage({ id: "e9", name: "Proposta antiga", slug: "antiga", position: 9000, is_archived: true }),
      ],
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ is_won: true }), ctx("e9"));

    expect(res.status).toBe(409);
    expect((await res.json() as { error: { message: string } }).error.message).toContain("archived");
    // The status is not enough: the actual won stage must still be «Pago».
    expect(db.escritas).toEqual([]);
    expect(db.tabelas.crm_stages.find((e) => e.id === "e3")?.is_won).toBe(true);
  });

  it("renaming an ARCHIVED stage → 409 and no writes", async () => {
    authOk();
    const db = makeDb({
      stages: [...pipeline(), stage({ id: "e9", name: "Antiga", slug: "antiga", is_archived: true })],
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Renomeada" }), ctx("e9"));

    expect(res.status).toBe(409);
    expect(db.escritas).toEqual([]);
  });

  it("empty body → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({}), ctx());

    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("renaming → a single update with tenant filters", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Budget" }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ name: "Budget" }));
    expect(db.escritas[0]?.filtros).toContainEqual(["id", "e2"]);
    expect(db.escritas[0]?.filtros).toContainEqual(["organization_id", ORG_ID]);
    expect(db.escritas[0]?.filtros).toContainEqual(["pipeline_id", PIPE]);

    // The slug does NOT follow the name: it is a technical key with a unique index.
    expect(db.escritas[0]?.patch).not.toHaveProperty("slug");

    const body = (await res.json()) as { data: { etapas: Array<{ id: string; name: string }> } };
    expect(body.data.etapas.find((e) => e.id === "e2")?.name).toBe("Budget");
  });

  it("name already used by another stage → 422 with the rule's message and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "New" }), ctx());

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("«New»");
    expect(db.escritas).toEqual([]);
  });

  it("setting the stage's close probability → a single update with tenant filters", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ win_probability: 40 }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ win_probability: 40 }));
    expect(db.escritas[0]?.filtros).toContainEqual(["id", "e2"]);
    expect(db.escritas[0]?.filtros).toContainEqual(["organization_id", ORG_ID]);
    expect(db.escritas[0]?.filtros).toContainEqual(["pipeline_id", PIPE]);
    // Won and lost do not get a number here: the rule treats them as 100 and 0.
    expect(db.escritas[0]?.patch).not.toHaveProperty("is_won");
    expect(db.escritas[0]?.patch).not.toHaveProperty("is_lost");
  });

  it("clearing calibration → win_probability is null in the update, not omitted", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ win_probability: null }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ win_probability: null }));
  });

  it("probability outside 0 to 100 → Zod 422 and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ win_probability: 150 }), ctx());

    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("non-integer probability → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ win_probability: 37.5 }), ctx());

    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("moving the won flag → two updates in SEQUENCE, clearing the old flag first", async () => {
    authOk();
    const stages = pipeline().map((e) =>
      e.id === "e3" ? { ...e, agent_stage_hint: "won" } : e,
    );
    const db = makeDb({ stages });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ is_won: true }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas.map((e) => [e.filtros.find(([c]) => c === "id")?.[1], e.patch])).toEqual([
      // The assistant step follows the flag: otherwise the CHECK
      // `crm_stages_hint_consistent_with_won_lost` fails with 23514.
      ["e3", withAttribution({ is_won: false, agent_stage_hint: null })],
      ["e2", withAttribution({ is_won: true, agent_stage_hint: "won" })],
    ]);
    expect(db.eventos).toEqual([
      "start:crm_stages:0",
      "end:crm_stages:0",
      "start:crm_stages:1",
      "end:crm_stages:1",
    ]);
  });

  it("clearing the won flag without a replacement → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ is_won: false }), ctx("e3"));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("«Pago»");
    expect(db.escritas).toEqual([]);
  });

  it("reordering: depois_de computes the position between neighbors", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    // «Proposta» (2000) moves after «Pago» (3000), before «Cancelado» (4000).
    const res = await PATCH(reqPatch({ depois_de: "e3" }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ position: 3500 }));
  });

  it("moving to the start: depois_de null goes before the first stage", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ depois_de: null }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ position: 0 }));
  });

  it("moving after a nonexistent stage → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    // Without the rejection, a missing neighbor would move the stage to the
    // start of the board even though nobody requested it.
    const res = await PATCH(reqPatch({ depois_de: "e99" }), ctx());

    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("reordering with tied neighbors → 409 and no writes", async () => {
    authOk();
    // `midpoint` returns NaN for tied positions; NaN becomes `null` in JSON and
    // the column is NOT NULL (raw 23502). Reject before querying the database.
    const db = makeDb({
      stages: [
        stage({ id: "e1", name: "New", slug: "novo", position: 1000 }),
        stage({ id: "e2", name: "Proposal", slug: "proposta", position: 2000 }),
        stage({ id: "e5", name: "Empate", slug: "empate", position: 1000 }),
      ],
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ depois_de: "e1" }), ctx());

    expect(res.status).toBe(409);
    expect(db.escritas).toEqual([]);
  });

  it("renaming and reordering together → a single update", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Budget", depois_de: "e3" }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ name: "Budget", position: 3500 }));
  });

  it("renaming while setting the flag → the name goes in the target update, not a third update", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Closed", is_won: true }), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas.map((e) => [e.filtros.find(([c]) => c === "id")?.[1], e.patch])).toEqual([
      ["e3", withAttribution({ is_won: false })],
      ["e2", withAttribution({ is_won: true, name: "Closed" })],
    ]);
  });

  it("audits pipeline.stage_updated", async () => {
    authOk();
    makeDb({ stages: pipeline() });
    const { PATCH } = await import("./route");
    await PATCH(reqPatch({ name: "Budget" }), ctx());

    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "pipeline.stage_updated",
        organizationId: ORG_ID,
        resourceType: "crm_stage",
        resourceId: "e2",
      }),
    );
  });

  it("unique index 23505 → 409 in Portuguese without PostgreSQL text", async () => {
    authOk();
    makeDb({
      stages: pipeline(),
      writeError: (n) =>
        n === 1
          ? {
              code: "23505",
              message:
                'duplicate key value violates unique constraint "uniq_crm_stages_pipeline_won"',
            }
          : null,
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ is_won: true }), ctx());

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain("Pago");
    // Without this part, a 500 returning the raw PostgreSQL message would
    // also include the stage name and pass.
    expect(body.error.message).not.toContain("unique");
    expect(body.error.message).not.toContain("constraint");
  });

  it("unexpected database error → 500", async () => {
    authOk();
    makeDb({
      stages: pipeline(),
      writeError: () => ({ code: "08006", message: "connection failure" }),
    });
    const { PATCH } = await import("./route");
    const res = await PATCH(reqPatch({ name: "Budget" }), ctx());
    expect(res.status).toBe(500);
  });
});

describe("DELETE /api/v1/pipelines/[id]/stages/[stageId]", () => {
  it("requires manager", async () => {
    authOk();
    makeDb({ stages: pipeline() });
    const { DELETE } = await import("./route");
    await DELETE(reqDelete(), ctx());
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("stage from another organization → 404 and NO writes", async () => {
    authOk();
    const db = makeDb({
      stages: pipeline().map((e) => ({ ...e, organization_id: OTHER_ORG })),
      leads: [deal("l1", "e2")],
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete("e1"), ctx());

    expect(res.status).toBe(404);
    expect(db.escritas).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("deals without a destination → 422 with the COUNT in the message and no writes", async () => {
    authOk();
    const db = makeDb({
      stages: pipeline(),
      leads: [deal("l1", "e2"), deal("l2", "e2"), deal("l3", "e4")],
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(422);
    const body = (await res.json()) as {
      error: { message: string; details?: { negocios?: number; precisa_destino?: boolean } };
    };
    // 2, not 3: the deal in «Cancelado» is not in this stage.
    expect(body.error.message).toContain("2 negócios");
    expect(body.error.message).toContain("«Proposal»");
    // ⭐ The SAME 2 arrives in `details` as a number. The UI uses it to ask
    // "where should the 2 deals go?" without parsing the message.
    expect(body.error.details?.negocios).toBe(2);
    expect(body.error.details?.precisa_destino).toBe(true);
    expect(db.escritas).toEqual([]);
  });

  it("with a destination → moves deals BEFORE archiving the stage", async () => {
    authOk();
    const db = makeDb({
      stages: pipeline(),
      leads: [deal("l1", "e2"), deal("l2", "e2"), deal("l3", "e4")],
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete("e1"), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas.map((e) => e.table)).toEqual([
      "crm_leads",
      "crm_stages",
      "crm_lead_activities",
    ]);
    expect(db.escritas[0]?.patch).toEqual({ stage_id: "e1" });
    expect(db.escritas[1]?.patch).toEqual(withAttribution({ is_archived: true }));
    expect(db.eventos.slice(0, 4)).toEqual([
      "start:crm_leads:0",
      "end:crm_leads:0",
      "start:crm_stages:1",
      "end:crm_stages:1",
    ]);
    // Every deal ended up where it should: the two in the archived stage moved,
    // and the one in «Cancelado» stayed put.
    expect(db.tabelas.crm_leads.map((l) => [l.id, l.stage_id])).toEqual([
      ["l1", "e1"],
      ["l2", "e1"],
      ["l3", "e4"],
    ]);
    // Both UPDATEs are scoped to the tenant: the deal update by source stage,
    // and the stage update by pipeline.
    expect(db.escritas[0]?.filtros).toContainEqual(["organization_id", ORG_ID]);
    expect(db.escritas[0]?.filtros).toContainEqual(["stage_id", "e2"]);
    expect(db.escritas[1]?.filtros).toContainEqual(["organization_id", ORG_ID]);
    expect(db.escritas[1]?.filtros).toContainEqual(["pipeline_id", PIPE]);
    expect(db.escritas[1]?.filtros).toContainEqual(["id", "e2"]);
  });

  it("with a destination → records activity for each moved deal in a SINGLE insert", async () => {
    authOk();
    const db = makeDb({
      stages: pipeline(),
      leads: [deal("l1", "e2", { contact_id: "c1" }), deal("l2", "e2"), deal("l3", "e4")],
    });
    const { DELETE } = await import("./route");
    await DELETE(reqDelete("e1"), ctx());

    const inserts = db.escritas.filter((e) => e.table === "crm_lead_activities");
    // ONE insert, not N database round trips.
    expect(inserts).toHaveLength(1);

    const rows = inserts[0]!.patch as Array<Record<string, unknown>>;
    expect(rows.map((l) => l.lead_id)).toEqual(["l1", "l2"]);
    expect(rows[0]).toMatchObject({
      organization_id: ORG_ID,
      contact_id: "c1",
      type: "stage_changed",
      // A PERSON archived the stage — not the system acting alone.
      actor_kind: "user",
      performed_by_user_id: USER_ID,
      payload: { from_stage_id: "e2", to_stage_id: "e1", stage_archived: true },
    });
    // People read the reason: it names both columns and explains the move.
    expect(rows[0]!.reason).toBe("Moved from Proposal to New (the stage «Proposal» was archived)");
  });

  it("activity write fails → still returns 200 and warns in event_log", async () => {
    authOk();
    const db = makeDb({
      stages: pipeline(),
      leads: [deal("l1", "e2")],
      writeError: (_n, table) =>
        table === "crm_lead_activities" ? { code: "23503", message: "fk violation" } : null,
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete("e1"), ctx());

    expect(res.status).toBe(200);
    expect(db.tabelas.crm_stages.find((e) => e.id === "e2")?.is_archived).toBe(true);
    expect(db.rpcs.map((r) => r.nome)).toEqual(["emit_event"]);
  });

  it("destination is the WON stage → 422 and no writes", async () => {
    authOk();
    // `fn_crm_lead_close_on_stage` would mark the deals won with
    // `closed_at=now()`, changing revenue through a settings action.
    const db = makeDb({ stages: pipeline(), leads: [deal("l1", "e2")] });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete("e3"), ctx());

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("«Pago»");
    expect(db.escritas).toEqual([]);
  });

  it("destination is the LOST stage → 422 and no writes", async () => {
    authOk();
    // The database would raise 22023 (`fn_validate_lost_reason_required`) and
    // the UI would receive PostgreSQL text embedded in a Portuguese message.
    const db = makeDb({ stages: pipeline(), leads: [deal("l1", "e2")] });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete("e4"), ctx());

    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("empty stage without a destination → archives directly", async () => {
    authOk();
    const db = makeDb({ stages: pipeline(), leads: [deal("l1", "e1")] });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(200);
    expect(db.escritas.map((e) => e.table)).toEqual(["crm_stages"]);

    const body = (await res.json()) as { data: { etapas: Array<{ id: string }> } };
    expect(body.data.etapas.map((e) => e.id)).toEqual(["e1", "e3", "e4"]);
  });

  it("won stage → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete("e1"), ctx("e3"));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("«Pago»");
    expect(db.escritas).toEqual([]);
  });

  it("destination outside the pipeline → 422 and no writes", async () => {
    authOk();
    const db = makeDb({ stages: pipeline(), leads: [deal("l1", "e2")] });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete("e99"), ctx());

    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });

  it("audits pipeline.stage_archived with the number of moved deals", async () => {
    authOk();
    makeDb({ stages: pipeline(), leads: [deal("l1", "e2"), deal("l2", "e2")] });
    const { DELETE } = await import("./route");
    await DELETE(reqDelete("e1"), ctx());

    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "pipeline.stage_archived",
        organizationId: ORG_ID,
        resourceType: "crm_stage",
        resourceId: "e2",
        metadata: expect.objectContaining({ destino_id: "e1", negocios_movidos: 2 }),
      }),
    );
  });

  it("moving deals fails → 500 and the stage stays on the board", async () => {
    authOk();
    const db = makeDb({
      stages: pipeline(),
      leads: [deal("l1", "e2")],
      writeError: (_n, table) =>
        table === "crm_leads" ? { code: "08006", message: "connection failure" } : null,
    });
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete("e1"), ctx());

    expect(res.status).toBe(500);
    expect(db.escritas.map((e) => e.table)).toEqual(["crm_leads"]);
    expect(db.tabelas.crm_stages.find((e) => e.id === "e2")?.is_archived).toBe(false);

    const body = (await res.json()) as { error: { message: string; details: { erro: string } } };
    expect(body.error.message).toContain("«Proposal»");
    expect(body.error.message).not.toContain("connection failure");
    expect(body.error.details.erro).toBe("connection failure");
  });
});

describe("save → reload the stage (#2999)", () => {
  const stagesUrl = `http://localhost/api/v1/pipelines/${PIPE}/stages`;
  const pipelineContext = { params: Promise.resolve({ id: PIPE }) };

  it("25% and notifications enabled survive the GET after PATCH", async () => {
    authOk();
    // DEFAULT stage state: no calibration and notifications disabled, as set
    // by the migration — an actual `null`, not a missing column.
    const db = makeDb({
      stages: pipeline().map((e) => ({ ...e, win_probability: null, notify_in_inbox: false })),
    });
    const { GET } = await import("../route");
    const { PATCH } = await import("./route");

    const before = await GET(new NextRequest(stagesUrl, { method: "GET" }), pipelineContext);
    const beforeBody = (await before.json()) as {
      data: Array<{ id: string; win_probability: number | null; avisar_na_central: boolean }>;
    };
    const stage2Before = beforeBody.data.find((e) => e.id === "e2");
    // Default state: no calibration and no notice — `null`, not `undefined`.
    expect(stage2Before?.win_probability).toBeNull();
    expect(stage2Before?.avisar_na_central).toBe(false);

    const res = await PATCH(
      reqPatch({ win_probability: 25, avisar_na_central: true }),
      ctx("e2"),
    );
    expect(res.status).toBe(200);

    // The PATCH body already includes the full stage with both fields.
    expect(db.escritas[0]?.patch).toEqual(
      withAttribution({ win_probability: 25, notify_in_inbox: true }),
    );
    const patchBody = (await res.json()) as {
      data: { etapas: Array<{ id: string; win_probability: number | null; avisar_na_central: boolean }> };
    };
    const stage2AfterPatch = patchBody.data.etapas.find((e) => e.id === "e2");
    expect(stage2AfterPatch?.win_probability).toBe(25);
    expect(stage2AfterPatch?.avisar_na_central).toBe(true);

    // The UI's subsequent GET through the SWR cache returns the same thing.
    // This step fails if `select()` omits the column.
    const after = await GET(new NextRequest(stagesUrl, { method: "GET" }), pipelineContext);
    const afterBody = (await after.json()) as {
      data: Array<{ id: string; win_probability: number | null; avisar_na_central: boolean }>;
    };
    const stage2After = afterBody.data.find((e) => e.id === "e2");
    expect(stage2After?.win_probability).toBe(25);
    expect(stage2After?.avisar_na_central).toBe(true);
    // The other stages keep their state: they do not inherit the saved value.
    const stage1After = afterBody.data.find((e) => e.id === "e1");
    expect(stage1After?.win_probability).toBeNull();
  });
});

// This test isolates the handler; support authorization is covered by its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
