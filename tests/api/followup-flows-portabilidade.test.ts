import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestWithSize } from "@/tests/helpers/pedido-com-tamanho";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { fail } from "@/lib/api/wrappers";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import type { FlowGraph } from "@/lib/followup/graph-schema";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/installation/modulos", async (original) => ({
  ...(await original<typeof import("@/lib/installation/modulos")>()),
  isModuleEnabled: vi.fn(async () => true),
}));
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "22222222-2222-4222-8222-999999999999";
const PIPE = "33333333-3333-4333-8333-333333333333";
const PIPE_OTHER = "33333333-3333-4333-8333-999999999999";
const STAGE_HERE = "44444444-4444-4444-8444-444444444444";
const STAGE_OTHER = "44444444-4444-4444-8444-999999999999";

type Row = Record<string, unknown>;

const nodePosition = { x: 0, y: 0 };
function graphThatMove(stageId: string): FlowGraph {
  return {
    nodes: [
      { id: "t1", type: "trigger", label: "Start", position: nodePosition, config: {} },
      { id: "m1", type: "move_lead", label: "Move", position: nodePosition, config: { stage_id: stageId } },
      { id: "e1", type: "end", label: "End", position: nodePosition, config: { outcome: "exhausted" } },
    ],
    edges: [
      { id: "x1", source: "t1", target: "m1", priority: 0, condition: { type: "always" } },
      { id: "x2", source: "m1", target: "e1", priority: 0, condition: { type: "always" } },
    ],
  };
}

function makeDb(tables: Record<string, Row[]>) {
  const all: Record<string, Row[]> = {
    followup_flow_pointers: [],
    followup_flow_versions: [],
    crm_stages: [],
    crm_pipelines: [],
    message_templates: [],
    meta_templates: [],
    user_organizations: [],
    calendar_event_types: [],
    ...tables,
  };
  function builder(table: string) {
    const filters: Array<[string, unknown]> = [];
    let mode: "select" | "insert" = "select";
    let payload: Row | undefined;
    const matches = (row: Row) =>
      filters.every(([k, v]) => (v instanceof Set ? v.has(row[k]) : (row[k] ?? false) === v));
    function execute(): { data: Row[] | null; error: { code?: string; message: string } | null } {
      const rows = all[table];
      if (!rows) return { data: null, error: { message: `tabela desconhecida: ${table}` } };
      if (mode === "select") return { data: rows.filter(matches), error: null };
      const row: Row = {
        id: randomUUID(),
        active_version_id: null,
        updated_at: new Date().toISOString(),
        ...payload,
      };
      if (rows.some((r) => r.organization_id === row.organization_id && r.name === row.name)) {
        return { data: null, error: { code: "23505", message: "duplicate" } };
      }
      rows.push(row);
      return { data: [row], error: null };
    }
    const b = {
      select: () => b,
      insert(obj: Row) {
        mode = "insert";
        payload = obj;
        return b;
      },
      eq(col: string, val: unknown) {
        filters.push([col, val]);
        return b;
      },
      in(col: string, vals: unknown[]) {
        filters.push([col, new Set(vals)]);
        return b;
      },
      async maybeSingle() {
        const r = execute();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      async single() {
        const r = execute();
        return r.error
          ? { data: null, error: r.error }
          : { data: r.data?.[0] ?? null, error: null };
      },
      then(onF: (v: ReturnType<typeof execute>) => unknown, onR?: (e: unknown) => unknown) {
        return Promise.resolve(execute()).then(onF, onR);
      },
    };
    return b;
  }
  return { from: (table: string) => builder(table), tables: all };
}

function session(role: Role, db: ReturnType<typeof makeDb>) {
  const user: AuthUser = {
    id: USER_ID,
    email: "m@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG_ID, name: "Org", role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createClient).mockResolvedValue(db as any);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createAdminClient).mockReturnValue(db as any);
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const getReq = () => new NextRequest("http://localhost/api/v1/ai/followup-flows/x/export");
const postReq = (body: unknown) =>
  requestWithSize("http://localhost/api/v1/ai/followup-flows/import", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isModuleEnabled).mockResolvedValue(true);
});

describe("GET /api/v1/ai/followup-flows/:id/export", () => {
  it("returns the file with the referenced stage name", async () => {
    const id = randomUUID();
    const db = makeDb({
      followup_flow_pointers: [
        {
          id,
          organization_id: ORG_ID,
          name: "Mover para proposta",
          draft_graph: graphThatMove(STAGE_HERE),
          trigger_config: { kind: "manual" },
          handoff_policy: "cancel",
          surface: "followup",
          active_version_id: null,
        },
      ],
      crm_stages: [
        {
          id: STAGE_HERE,
          organization_id: ORG_ID,
          name: "Proposal",
          pipeline_id: PIPE,
          is_archived: false,
        },
      ],
      crm_pipelines: [{ id: PIPE, organization_id: ORG_ID, name: "Sales" }],
    });
    session("viewer", db);
    const { GET } = await import("@/app/api/v1/ai/followup-flows/[id]/export/route");
    const res = await GET(getReq(), ctx(id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { file_name: string; file: Row } };
    expect(body.data.file_name).toBe("mover-para-proposta.fluxo.json");
    expect(body.data.file).toMatchObject({
      format: "followup_flow",
      version: 1,
      flow: {
        name: "Mover para proposta",
        handoff_policy: "cancel",
        trigger_config: { kind: "manual" },
      },
      references: { stages: { [STAGE_HERE]: "Proposal · Sales" } },
    });
  });

  it("flow from ANOTHER organization → 404", async () => {
    const id = randomUUID();
    const db = makeDb({
      followup_flow_pointers: [
        {
          id,
          organization_id: OTHER_ORG,
          name: "Alheio",
          draft_graph: graphThatMove(STAGE_OTHER),
          active_version_id: null,
        },
      ],
    });
    session("admin", db);
    const { GET } = await import("@/app/api/v1/ai/followup-flows/[id]/export/route");
    expect((await GET(getReq(), ctx(id))).status).toBe(404);
  });

  it("flow without graph → 422 flow_empty", async () => {
    const id = randomUUID();
    const db = makeDb({
      followup_flow_pointers: [
        { id, organization_id: ORG_ID, name: "Vazio", draft_graph: null, active_version_id: null },
      ],
    });
    session("viewer", db);
    const { GET } = await import("@/app/api/v1/ai/followup-flows/[id]/export/route");
    const res = await GET(getReq(), ctx(id));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("flow_empty");
  });
});

function fileLocal(stageId: string, nameFromStage = "Proposal · Sales", nameLocal = "Mover para proposta") {
  return {
    format: "followup_flow",
    version: 1,
    flow: {
      name: nameLocal,
      handoff_policy: "pause",
      trigger_config: { kind: "manual" },
      graph: graphThatMove(stageId),
    },
    references: { stages: { [stageId]: nameFromStage } },
  };
}

describe("POST /api/v1/ai/followup-flows/import", () => {
  it("agent (< manager) → 403, nothing written", async () => {
    const db = makeDb({});
    session("agent", db);
    const { POST } = await import("@/app/api/v1/ai/followup-flows/import/route");
    expect((await POST(await postReq({ file: fileLocal(STAGE_OTHER) }))).status).toBe(403);
    expect(db.tables.followup_flow_pointers!).toHaveLength(0);
  });

  it("creates a DRAFT without a version, remaps stage by name and audits", async () => {
    const db = makeDb({
      crm_stages: [
        {
          id: STAGE_HERE,
          organization_id: ORG_ID,
          name: "Proposal",
          pipeline_id: PIPE,
          is_archived: false,
        },

        {
          id: STAGE_OTHER,
          organization_id: OTHER_ORG,
          name: "Proposal",
          pipeline_id: PIPE_OTHER,
          is_archived: false,
        },
      ],
      crm_pipelines: [
        { id: PIPE, organization_id: ORG_ID, name: "Sales" },
        { id: PIPE_OTHER, organization_id: OTHER_ORG, name: "Sales" },
      ],
    });
    session("manager", db);
    const ofOutside = randomUUID();
    const { POST } = await import("@/app/api/v1/ai/followup-flows/import/route");
    const res = await POST(await postReq({ file: fileLocal(ofOutside) }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { flow: Row; pendencias: Row[] } };

    const stored = db.tables.followup_flow_pointers![0]!;
    expect(stored).toMatchObject({
      organization_id: ORG_ID,
      status: "draft",
      active_version_id: null,
      surface: "followup",
    });
    const move = (stored.draft_graph as FlowGraph).nodes.find((n) => n.id === "m1");
    expect(move?.type === "move_lead" && move.config.stage_id).toBe(STAGE_HERE);
    expect(body.data.pendencias).toEqual([
      expect.objectContaining({ codigo: "etapa_remapeada", bloqueia: false }),
    ]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "followup_flow.imported",
        organizationId: ORG_ID,
        metadata: expect.objectContaining({ pendencias: ["etapa_remapeada"], nodes: 3 }),
      }),
    );
  });

  it("occupied names get an imported suffix; body `name` overrides file name", async () => {
    const db = makeDb({
      followup_flow_pointers: [
        { id: randomUUID(), organization_id: ORG_ID, name: "Mover para proposta" },
      ],
    });
    session("manager", db);
    const { POST } = await import("@/app/api/v1/ai/followup-flows/import/route");
    const r1 = await POST(await postReq({ file: fileLocal(randomUUID()) }));
    expect(((await r1.json()) as { data: { flow: Row } }).data.flow.name).toBe(
      "Mover para proposta (importado)",
    );
    const r2 = await POST(await postReq({ file: fileLocal(randomUUID()), name: "Clínica B" }));
    expect(((await r2.json()) as { data: { flow: Row } }).data.flow.name).toBe("Clínica B");
  });

  it("invalid file → 422 with problem list, nothing written", async () => {
    const db = makeDb({});
    session("manager", db);
    const bad = fileLocal(randomUUID());
    (bad.flow.graph.edges as Row[]).push({
      id: "solta",
      source: "t1",
      target: "fantasma",
      priority: 0,
      condition: { type: "always" },
    });
    const { POST } = await import("@/app/api/v1/ai/followup-flows/import/route");
    const res = await POST(await postReq({ file: bad }));
    expect(res.status).toBe(422);
    const body = (await res.json()) as {
      error: { code: string; details: { problemas: string[] } };
    };
    expect(body.error.code).toBe("invalid_flow_file");
    expect(body.error.details.problemas.join("\n")).toContain("fantasma");
    expect(db.tables.followup_flow_pointers!).toHaveLength(0);
  });

  it("broken JSON → 400", async () => {
    session("manager", makeDb({}));
    const { POST } = await import("@/app/api/v1/ai/followup-flows/import/route");
    expect((await POST(await postReq("{ não é json"))).status).toBe(400);
  });

  it("customer-service script with module disabled → 422 module_disabled", async () => {
    vi.mocked(isModuleEnabled).mockResolvedValue(false);
    const db = makeDb({});
    session("manager", db);
    const script = fileLocal(randomUUID());
    (script.flow as Row).surface = "atendimento";
    const { POST } = await import("@/app/api/v1/ai/followup-flows/import/route");
    const res = await POST(await postReq({ file: script }));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("module_disabled");
    expect(db.tables.followup_flow_pointers!).toHaveLength(0);
  });

  it("a COLLEAGUE'S task stays assigned: members are read outside manager RLS", async () => {
    const COLLEAGUE = "55555555-5555-4555-8555-555555555555";
    const sessionLocal = makeDb({});
    const admin = makeDb({
      user_organizations: [
        { user_id: COLLEAGUE, organization_id: ORG_ID, accepted_at: "2026-01-01", revoked_at: null },
        {
          user_id: USER_ID,
          organization_id: OTHER_ORG,
          accepted_at: "2026-01-01",
          revoked_at: null,
        },
      ],
    });
    session("manager", sessionLocal);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.mocked(createAdminClient).mockReturnValue(admin as any);
    const withTask = fileLocal(randomUUID());
    (withTask.flow.graph.nodes as Row[]).splice(1, 0, {
      id: "it",
      type: "internal_task",
      label: "Turn on",
      position: nodePosition,
      config: {
        titulo: "Turn on",
        vence_em_dias: 1,
        atribuir_a: { usuario_id: COLLEAGUE },
        prioridade: "high",
      },
    });
    (withTask.flow.graph.edges as Row[]).push({
      id: "x3",
      source: "it",
      target: "e1",
      priority: 0,
      condition: { type: "always" },
    });
    const { POST } = await import("@/app/api/v1/ai/followup-flows/import/route");
    const res = await POST(await postReq({ file: withTask }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { pendencias: Row[] } };
    expect(body.data.pendencias.map((p) => p.codigo)).not.toContain("responsavel_trocado");
    const task = (sessionLocal.tables.followup_flow_pointers![0]!.draft_graph as FlowGraph).nodes.find(
      (n) => n.id === "it",
    );
    expect(task?.type === "internal_task" && task.config.atribuir_a).toEqual({
      usuario_id: COLLEAGUE,
    });
  });

  it("exporting and importing in the SAME account preserves everything without pending items", async () => {
    const id = randomUUID();
    const db = makeDb({
      followup_flow_pointers: [
        {
          id,
          organization_id: ORG_ID,
          name: "Original",
          draft_graph: graphThatMove(STAGE_HERE),
          trigger_config: { kind: "lead_created" },
          handoff_policy: "allow",
          surface: "followup",
          active_version_id: null,
        },
      ],
      crm_stages: [
        {
          id: STAGE_HERE,
          organization_id: ORG_ID,
          name: "Proposal",
          pipeline_id: PIPE,
          is_archived: false,
        },
      ],
      crm_pipelines: [{ id: PIPE, organization_id: ORG_ID, name: "Sales" }],
    });
    session("manager", db);
    const { GET } = await import("@/app/api/v1/ai/followup-flows/[id]/export/route");
    const exported = ((await (await GET(getReq(), ctx(id))).json()) as { data: { file: unknown } })
      .data.file;
    const { POST } = await import("@/app/api/v1/ai/followup-flows/import/route");
    const res = await POST(await postReq({ file: JSON.parse(JSON.stringify(exported)) }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { flow: Row; pendencias: Row[] } };
    expect(body.data.pendencias).toEqual([]);
    expect(body.data.flow).toMatchObject({
      name: "Original (importado)",
      status: "draft",
      handoff_policy: "allow",
      trigger_config: { kind: "lead_created" },
      draft_graph: graphThatMove(STAGE_HERE),
    });
  });
});
