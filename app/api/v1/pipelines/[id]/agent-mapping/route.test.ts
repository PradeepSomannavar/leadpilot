import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser } from "@/lib/auth/types";
import { grafoDeFluxo } from "@/tests/helpers/stages-db-double";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const PIPE = "44444444-4444-4444-8444-444444444444";

interface StageRow {
  id: string;
  name: string;
  position: number;
  is_won: boolean;
  is_lost: boolean;
  is_archived: boolean;
  agent_stage_hint: string | null;
  win_probability?: number | null;
  pipeline_id: string;
  organization_id: string;
}

function stage(over: Partial<StageRow> & { id: string; name: string }): StageRow {
  return {
    position: 1,
    is_won: false,
    is_lost: false,
    is_archived: false,
    agent_stage_hint: null,
    pipeline_id: PIPE,
    organization_id: ORG_ID,
    ...over,
  };
}

interface DbOpts {
  pipelineOrg?: string;
  stages?: StageRow[];
  updateError?: (n: number) => { code: string; message: string } | null;
  /** #3603 — the organization's follow-up flows; raw `trigger_config`, as in the database. */
  pointers?: Array<Record<string, unknown>>;
  /** `followup_flow_versions` — the graph determines whether the flow has a trigger and needs AI. */
  flowVersions?: Array<Record<string, unknown>>;
}

function makeDb(opts: DbOpts = {}) {
  const record = {
    updates: [] as Array<{ hint: unknown; filtros: Array<[string, unknown]> }>,
    eventos: [] as string[],
  };
  let nUpdate = 0;

  const tables: Record<string, Array<Record<string, unknown>>> = {
    crm_pipelines: [
      { id: PIPE, name: "Orders", organization_id: opts.pipelineOrg ?? ORG_ID },
    ],
    crm_stages: (opts.stages ?? []) as unknown as Array<Record<string, unknown>>,
    followup_flow_pointers: (opts.pointers ?? []) as Array<Record<string, unknown>>,
    followup_flow_versions: (opts.flowVersions ?? []) as Array<Record<string, unknown>>,
  };

  function builder(table: string) {
    const filters: Array<[string, unknown]> = [];
    const pertinencias: Array<[string, unknown[]]> = [];
    let patch: Record<string, unknown> | null = null;
    let columns: string[] | null = null;
    let orderBy: string | null = null;

    const matches = () =>
      (tables[table] ?? [])
        .filter((r) => filters.every(([c, v]) => r[c] === v))
        .filter((r) => pertinencias.every(([c, vs]) => vs.includes(r[c])));

    /** Sorts and projects rows like PostgREST: using `order()` and the `select()` column list. */
    const readRows = () => {
      const rows = [...matches()];
      if (orderBy) rows.sort((a, b) => Number(a[orderBy!]) - Number(b[orderBy!]));
      if (!columns) return rows;
      return rows.map((r) => Object.fromEntries(columns!.map((c) => [c, r[c]])));
    };

    async function run(): Promise<{ data: unknown; error: unknown }> {
      if (patch) {
        const i = nUpdate++;
        record.updates.push({ hint: patch.agent_stage_hint, filtros: [...filters] });
        record.eventos.push(`start:${i}`);
        // Real scheduling gap: without it, parallel updates could interleave just
        // like a sequential loop, and the ordering test would measure nothing.
        await new Promise((r) => setTimeout(r, 0));
        record.eventos.push(`end:${i}`);
        const err = opts.updateError?.(i + 1) ?? null;
        if (err) return { data: null, error: err };
        for (const r of matches()) Object.assign(r, patch);
        return { data: null, error: null };
      }
      return { data: readRows(), error: null };
    }

    const b = {
      select: (cols?: string) => {
        columns = cols ? cols.split(",").map((c) => c.trim()) : null;
        return b;
      },
      update: (p: Record<string, unknown>) => {
        patch = p;
        return b;
      },
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return b;
      },
      in: (c: string, vs: unknown[]) => {
        pertinencias.push([c, vs]);
        return b;
      },
      order: (col: string) => {
        orderBy = col;
        return b;
      },
      maybeSingle: async () => {
        const r = await run();
        return { data: (r.data as unknown[] | null)?.[0] ?? null, error: r.error };
      },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run().then(res, rej),
    };
    return b;
  }

  vi.mocked(createClient).mockResolvedValue({ from: builder } as never);
  return record;
}

function authOk(role: "manager" | "admin" = "manager") {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role },
  });
}

const ctx = { params: Promise.resolve({ id: PIPE }) };

function reqGet() {
  return new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/agent-mapping`);
}
function reqPut(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/agent-mapping`, {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

/** The complete seven-step mapping — the PUT body is always total, never a delta. */
function stageMapping(over: Record<string, string | null> = {}): Record<string, string | null> {
  return {
    new: null,
    contacted: null,
    qualifying: null,
    qualified: null,
    negotiating: null,
    won: null,
    lost: null,
    ...over,
  };
}

function pipelineStages(): StageRow[] {
  return [
    stage({ id: "e3", name: "Closed", position: 3, is_won: true, agent_stage_hint: "won" }),
    stage({ id: "e1", name: "New", position: 1 }),
    stage({ id: "e4", name: "Lost", position: 4, is_lost: true, agent_stage_hint: "lost" }),
    stage({ id: "e2", name: "Proposal", position: 2, agent_stage_hint: "negotiating" }),
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/pipelines/[id]/agent-mapping", () => {
  it("without auth → forwards the requireRole response", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const { GET } = await import("./route");
    expect((await GET(reqGet(), ctx)).status).toBe(401);
  });

  it("requires manager", async () => {
    authOk();
    makeDb({ stages: pipelineStages() });
    const { GET } = await import("./route");
    await GET(reqGet(), ctx);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("pipeline from another organization → 404", async () => {
    authOk();
    makeDb({ pipelineOrg: OTHER_ORG, stages: pipelineStages() });
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    expect(res.status).toBe(404);
  });

  it("returns active stages and the seven-step mapping", async () => {
    authOk();
    makeDb({
      stages: [
        ...pipelineStages().map((e) => (e.id === "e2" ? { ...e, win_probability: 40 } : e)),
        stage({ id: "e9", name: "Archived", position: 9, is_archived: true, agent_stage_hint: "qualifying" }),
      ],
    });
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      data: {
        etapas: Array<{ id: string; name: string; is_won: boolean; is_lost: boolean }>;
        mapeamento: Record<string, string | null>;
      };
    };

    expect(body.data.etapas.map((e) => e.id)).toEqual(["e1", "e2", "e3", "e4"]);
    expect(body.data.etapas[0]).toEqual({
      id: "e1",
      name: "New",
      is_won: false,
      is_lost: false,
      // #2999: close probability comes from the same read — the stages UI
      // reads it here. Missing from the fixture = uncalibrated stage = null.
      win_probability: null,
      // Migration 0440: the stages UI reads the "notify in Central" key here.
      // Missing from the fixture = stage predates the column = disabled.
      avisar_na_central: false,
      expected_duration_hours: null,
      last_change_actor_kind: null,
      last_change_at: null,
      fluxos: [],
    });

    // The saved value is returned unchanged (not as `undefined`, which the UI
    // reads as "not calibrated" and renders as an empty field).
    expect(body.data.etapas[1]).toMatchObject({ id: "e2", win_probability: 40 });

    expect(body.data.mapeamento).toEqual(
      stageMapping({ negotiating: "e2", won: "e3", lost: "e4" }),
    );
    // The archived stage's hint does not leak into the mapping.
    expect(body.data.mapeamento.qualifying).toBeNull();
  });

  it("returns the flows armed for each stage, matching the engine's filtering", async () => {
    authOk();
    const STAGE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const STAGE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    makeDb({
      stages: [
        stage({ id: STAGE_A, name: "Proposal", position: 1 }),
        stage({ id: STAGE_B, name: "Pago", position: 2, is_won: true }),
      ],
      pointers: [
        {
          id: "11111111-aaaa-4aaa-8aaa-111111111111",
          organization_id: ORG_ID,
          name: "Retomada da proposta",
          status: "active",
          active_version_id: "99999999-9999-4999-8999-999999999999",
          trigger_config: { kind: "stage_change", params: { stage_id: STAGE_A } },
        },
        // Draft: the engine does not arm, so the UI does not announce it.
        {
          id: "22222222-aaaa-4aaa-8aaa-222222222222",
          organization_id: ORG_ID,
          name: "Esboço",
          status: "draft",
          active_version_id: null,
          trigger_config: { kind: "stage_change", params: { stage_id: STAGE_A } },
        },
      ],
      flowVersions: [
        { id: "99999999-9999-4999-8999-999999999999", organization_id: ORG_ID, graph: grafoDeFluxo() },
      ],
    });
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      data: { etapas: Array<{ id: string; fluxos?: Array<{ id: string; name: string }> }> };
    };
    const byId = Object.fromEntries(body.data.etapas.map((e) => [e.id, e]));
    expect(byId[STAGE_A]?.fluxos).toEqual([
      { id: "11111111-aaaa-4aaa-8aaa-111111111111", name: "Retomada da proposta", sem_agente: false },
    ]);
    expect(byId[STAGE_B]?.fluxos).toEqual([]);
  });
});

describe("PUT /api/v1/pipelines/[id]/agent-mapping", () => {
  it("role below manager → 403 and no UPDATE", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Insufficient permission. Requires role >= manager.", 403, {}),
    });
    const db = makeDb({ stages: pipelineStages() });
    const { PUT } = await import("./route");
    const res = await PUT(reqPut({ mapeamento: stageMapping({ new: "e1" }) }), ctx);
    expect(res.status).toBe(403);
    expect(db.updates).toEqual([]);
  });

  it("requires manager to write", async () => {
    authOk();
    makeDb({ stages: pipelineStages() });
    const { PUT } = await import("./route");
    await PUT(reqPut({ mapeamento: stageMapping({ new: "e1", won: "e3", lost: "e4" }) }), ctx);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("pipeline from another organization → 404 and emits NO UPDATE", async () => {
    authOk();
    const db = makeDb({
      pipelineOrg: OTHER_ORG,
      stages: pipelineStages().map((e) => ({ ...e, organization_id: OTHER_ORG })),
    });
    const { PUT } = await import("./route");
    const res = await PUT(reqPut({ mapeamento: stageMapping({ new: "e1", negotiating: null }) }), ctx);

    expect(res.status).toBe(404);
    expect(db.updates).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("inconsistent mapping → 422 with the rule's message and no UPDATE", async () => {
    authOk();
    const db = makeDb({ stages: pipelineStages() });
    const { PUT } = await import("./route");
    // "New" is not the won stage — the pure rule rejects it before the database.
    const res = await PUT(reqPut({ mapeamento: stageMapping({ won: "e1" }) }), ctx);

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string; details: { erros: string[] } } };
    expect(body.error.code).toBe("unprocessable_entity");
    // The full message arrives, with the stage NAME and Portuguese label.
    expect(body.error.details.erros).toEqual([
      'The stage «Novo» isn\'t this pipeline\'s closing (won) stage, so it can\'t represent «Ganho».',
    ]);
    expect(body.error.message).toBe(body.error.details.erros[0]);
    expect(db.updates).toEqual([]);
  });

  it("body missing any of the seven steps → 422 validation error and no UPDATE", async () => {
    authOk();
    const db = makeDb({ stages: pipelineStages() });
    const { PUT } = await import("./route");
    const res = await PUT(reqPut({ mapeamento: { new: "e1" } }), ctx);

    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("validation_failed");
    expect(db.updates).toEqual([]);
  });

  it("happy path → emits only diff updates, releasing before claiming", async () => {
    authOk();
    const db = makeDb({ stages: pipelineStages() });
    const { PUT } = await import("./route");
    // "Proposal" drops 'negotiating'; "New" becomes 'new'. Won and lost
    // remain unchanged — and must not generate an update.
    const res = await PUT(
      reqPut({ mapeamento: stageMapping({ new: "e1", won: "e3", lost: "e4" }) }),
      ctx,
    );

    expect(res.status).toBe(200);
    expect(db.updates.map((u) => u.hint)).toEqual([null, "new"]);
    expect(db.updates[0]?.filtros).toContainEqual(["id", "e2"]);
    expect(db.updates[1]?.filtros).toContainEqual(["id", "e1"]);
    // Service role is not used here, but the explicit tenant filter is the
    // repo convention and the remaining safety net if RLS changes.
    for (const u of db.updates) {
      expect(u.filtros).toContainEqual(["organization_id", ORG_ID]);
      expect(u.filtros).toContainEqual(["pipeline_id", PIPE]);
    }

    const body = (await res.json()) as { data: { mapeamento: Record<string, string | null> } };
    expect(body.data.mapeamento).toEqual(stageMapping({ new: "e1", won: "e3", lost: "e4" }));
  });

  it("the PUT response also returns the flows armed for each stage", async () => {
    authOk();
    const STAGE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    makeDb({
      stages: [stage({ id: STAGE_A, name: "Proposal", position: 1 })],
      pointers: [
        {
          id: "11111111-aaaa-4aaa-8aaa-111111111111",
          organization_id: ORG_ID,
          name: "Retomada da proposta",
          status: "active",
          active_version_id: "99999999-9999-4999-8999-999999999999",
          trigger_config: { kind: "stage_change", params: { stage_id: STAGE_A } },
        },
      ],
      flowVersions: [
        { id: "99999999-9999-4999-8999-999999999999", organization_id: ORG_ID, graph: grafoDeFluxo() },
      ],
    });
    const { PUT } = await import("./route");
    const res = await PUT(reqPut({ mapeamento: stageMapping({ new: STAGE_A }) }), ctx);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      data: { etapas: Array<{ id: string; fluxos?: Array<{ name: string }> }> };
    };
    expect(body.data.etapas[0]?.fluxos).toEqual([
      { id: "11111111-aaaa-4aaa-8aaa-111111111111", name: "Retomada da proposta", sem_agente: false },
    ]);
  });

  it("applies UPDATEs one at a time, in sequence", async () => {
    authOk();
    const db = makeDb({ stages: pipelineStages() });
    const { PUT } = await import("./route");
    await PUT(reqPut({ mapeamento: stageMapping({ new: "e1", won: "e3", lost: "e4" }) }), ctx);

    // In parallel, both `start` events would occur before the first `end`, and the
    // unique index would reject a claim while the other stage still declares the step.
    expect(db.eventos).toEqual(["start:0", "end:0", "start:1", "end:1"]);
  });

  it("mapping identical to current → 200, no UPDATE, no audit", async () => {
    authOk();
    const db = makeDb({ stages: pipelineStages() });
    const { PUT } = await import("./route");
    const res = await PUT(
      reqPut({ mapeamento: stageMapping({ negotiating: "e2", won: "e3", lost: "e4" }) }),
      ctx,
    );

    expect(res.status).toBe(200);
    expect(db.updates).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("happy path audits pipeline.agent_mapping_updated", async () => {
    authOk();
    makeDb({ stages: pipelineStages() });
    const { PUT } = await import("./route");
    await PUT(reqPut({ mapeamento: stageMapping({ new: "e1", won: "e3", lost: "e4" }) }), ctx);

    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "pipeline.agent_mapping_updated",
        organizationId: ORG_ID,
        resourceId: PIPE,
      }),
    );
  });

  it("unique index 23505 → 409 citing the conflicting stage", async () => {
    authOk();
    makeDb({
      stages: pipelineStages(),
      updateError: (n) =>
        n === 2
          ? { code: "23505", message: 'duplicate key value violates unique constraint "uniq_crm_stages_pipeline_hint"' }
          : null,
    });
    const { PUT } = await import("./route");
    const res = await PUT(reqPut({ mapeamento: stageMapping({ new: "e1", won: "e3", lost: "e4" }) }), ctx);

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain("New");
    expect(body.error.message).not.toContain("e1");
  });

  it("CHECK 23514 → 409 in Portuguese, without PostgreSQL text", async () => {
    authOk();
    makeDb({
      stages: pipelineStages(),
      updateError: (n) =>
        n === 1
          ? {
              code: "23514",
              message:
                'new row for relation "crm_stages" violates check constraint "crm_stages_hint_coerente_com_won_lost"',
            }
          : null,
    });
    const { PUT } = await import("./route");
    const res = await PUT(reqPut({ mapeamento: stageMapping({ new: "e1", won: "e3", lost: "e4" }) }), ctx);

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain("Proposal");
    expect(body.error.message).toContain("Reload the page and try again.");
    expect(body.error.message).not.toContain("check constraint");
  });

  it("unexpected database error → 500, without claiming success", async () => {
    authOk();
    makeDb({
      stages: pipelineStages(),
      updateError: (n) => (n === 1 ? { code: "08006", message: "connection failure" } : null),
    });
    const { PUT } = await import("./route");
    const res = await PUT(reqPut({ mapeamento: stageMapping({ new: "e1", won: "e3", lost: "e4" }) }), ctx);
    expect(res.status).toBe(500);
  });
});

// This test isolates the handler; support authorization is covered by its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
