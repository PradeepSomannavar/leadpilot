import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ error: null }),
    from: (table: string) => {
      const query = (db.client as unknown as { from: (t: string) => Record<string, (row: Row) => unknown> }).from(
        table,
      );
      for (const metodo of ["insert", "update"]) {
        const original = query[metodo]!;
        query[metodo] = (row: Row) => {
          serviceWrites.push(`${table}:${metodo}`);
          if (linkFailure && table === "crm_leads" && metodo === "update") {
            const recusa = { data: null, error: { message: "falha simulada no vínculo" } };
            const chain = { eq: () => chain, select: () => chain, maybeSingle: async () => recusa };
            return chain;
          }
          return original(row);
        };
      }
      return query;
    },
  }),
}));
vi.mock("@/lib/customer-service/origem", () => ({
  observeServiceOrigin: vi.fn(async () => "api"),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => ({ source: "user", reason: "clone_cross_pipeline" }),
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  recordActivityFailure: vi.fn(async () => undefined),
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "33333333-3333-4333-8333-333333333333";
const P1 = "44444444-4444-4444-8444-444444444444";
const P2 = "55555555-5555-4555-8555-555555555555";
const S1_A = "66666666-6666-4666-8666-666666666666";
const S1_LOST = "77777777-7777-4777-8777-777777777777";
const S2_A = "88888888-8888-4888-8888-888888888888";
const S2_B = "99999999-9999-4999-8999-999999999999";
const S2_LOST = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Row = Record<string, unknown>;

function fakeDb(seed: Record<string, Row[]>) {
  const tables = seed;

  function from(table: string) {
    const filters: [string, unknown][] = [];
    const orders: [string, boolean][] = [];
    let limit = Number.POSITIVE_INFINITY;
    let operation: "select" | "insert" | "update" = "select";
    let patch: Row | null = null;
    let pending: Row | null = null;

    const rows = (): Row[] => (tables[table] ??= []);
    const inFilters: [string, unknown[]][] = [];
    const matches = () =>
      rows().filter(
        (row) =>
          filters.every(([c, v]) => row[c] === v) &&
          inFilters.every(([c, vs]) => vs.includes(row[c])),
      );

    function selectRows(): Row[] {
      return matches()
        .sort((a, b) => {
          for (const [column, ascending] of orders) {
            const difference = Number(a[column] ?? 0) - Number(b[column] ?? 0);
            if (difference !== 0) return ascending ? difference : -difference;
          }
          return 0;
        })
        .slice(0, limit === Number.POSITIVE_INFINITY ? undefined : limit);
    }

    function resolveOne(required: boolean) {
      if (operation === "insert" && pending) {
        rows().push(pending);
        return { data: pending, error: null };
      }
      if (operation === "update" && patch) {
        let updated: Row | null = null;
        for (const row of matches()) {
          Object.assign(row, patch);
                    // The database closes through trigger `fn_crm_lead_close_on_stage`: the
                    // outcome is determined by the STAGE, not a `status` field in the patch.
          const stage = (tables.crm_stages ?? []).find((candidate) => candidate.id === row.stage_id);
          if (stage?.is_won === true) {
            row.status = "won";
            row.closed_at ??= "2026-09-15T10:05:00.000Z";
          } else if (stage?.is_lost === true) {
            row.status = "lost";
            row.closed_at ??= "2026-09-15T10:05:00.000Z";
          }
          updated = row;
        }
        if (!updated) return { data: null, error: null };
        return { data: updated, error: null };
      }
      const row = selectRows()[0] ?? null;
      if (!row && required) return { data: null, error: { message: "row not found" } };
      return { data: row, error: null };
    }

    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      in: (column: string, values: unknown[]) => {
        inFilters.push([column, values]);
        return builder;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        orders.push([column, options?.ascending ?? true]);
        return builder;
      },
      limit: (value: number) => {
        limit = value;
        return builder;
      },
      insert: (row: Row) => {
        operation = "insert";
        pending = { id: `novo-${rows().length + 1}`, ...row };
        return builder;
      },
      update: (value: Row) => {
        operation = "update";
        patch = value;
        return builder;
      },
      maybeSingle: async () => resolveOne(false),
      single: async () => resolveOne(true),
            // Direct `await` on the builder is a LIST select — and that's how `encerraDemanda`
            // applies the update (without `.select()`), so the update must work here too.
      then: async (resolve: (value: unknown) => unknown) =>
        resolve(
          operation === "select" ? { data: selectRows(), error: null } : resolveOne(false),
        ),
    };

    return builder;
  }

  return { client: { from } as never, tables };
}

function seed() {
  return {
    crm_pipelines: [
      { id: P1, organization_id: ORG_ID, name: "Comercial", position: 1000, is_archived: false },
      { id: P2, organization_id: ORG_ID, name: "Suporte", position: 2000, is_archived: false },
    ],
    crm_stages: [
      { id: S1_A, organization_id: ORG_ID, pipeline_id: P1, name: "New", position: 1000, is_won: false, is_lost: false, is_archived: false },
      { id: S1_LOST, organization_id: ORG_ID, pipeline_id: P1, name: "Lost", position: 9000, is_won: false, is_lost: true, is_archived: false },
      { id: S2_A, organization_id: ORG_ID, pipeline_id: P2, name: "Triagem", position: 1000, is_won: false, is_lost: false, is_archived: false },
      { id: S2_B, organization_id: ORG_ID, pipeline_id: P2, name: "Under review", position: 2000, is_won: false, is_lost: false, is_archived: false },
      { id: S2_LOST, organization_id: ORG_ID, pipeline_id: P2, name: "Lost", position: 9000, is_won: false, is_lost: true, is_archived: false },
    ],
    crm_leads: [
      {
        id: LEAD_ID,
        organization_id: ORG_ID,
        pipeline_id: P1,
        stage_id: S1_A,
        status: "open",
        position_in_stage: 1000,
        title: "Orçamento da loja",
        description: "Cliente quer trocar o piso",
        contact_id: null,
        value_cents: 150000,
        currency: "BRL",
        owner_user_id: null,
        owner_agent_id: null,
        owner_kind: null,
        expected_close_date: null,
        tags: ["piso"],
        source: "manual",
        source_metadata: { canal: "whatsapp" },
        custom_fields: {},
        external_id: "pedido-8821",
        lost_reason: null,
        closed_at: null,
        updated_at: "2026-09-15T10:00:00.000Z",
      },
    ],
  } as Record<string, Row[]>;
}

let db: ReturnType<typeof fakeDb>;
/** What the service client wrote (table:method), and whether the link UPDATE fails. */
let serviceWrites: string[] = [];
let linkFailure = false;

beforeEach(() => {
  vi.clearAllMocks();
  serviceWrites = [];
  linkFailure = false;
  db = fakeDb(seed());
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID },
  } as never);
  vi.mocked(createClient).mockResolvedValue(db.client);
});

function cloneRequest(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}/clone`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

function moveRequest(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}/move`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const params = { params: Promise.resolve({ id: LEAD_ID }) };

function getRequest(): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}/clone`, {
    method: "GET",
  });
}

describe("GET /api/v1/leads/[id]/clone", () => {
  it("lists the destination pipelines, without the lead's CURRENT pipeline", async () => {
    const { GET } = await import("./route");

    const response = await GET(getRequest(), params);
    const body = await response.json();

    expect(response.status).toBe(200);
        // The destination's unarchived stages come along (#3643), in board order.
    expect(body.data.pipelines).toEqual([
      {
        id: P2,
        name: "Suporte",
        stages: [
          { id: S2_A, name: "Triagem", position: 1000, is_won: false, is_lost: false },
          { id: S2_B, name: "Under review", position: 2000, is_won: false, is_lost: false },
          { id: S2_LOST, name: "Lost", position: 9000, is_won: false, is_lost: true },
        ],
      },
    ]);
  });

  it("minimal payload: never settings/description, only id, name and the lean stages", async () => {
    const base = seed();
    db = fakeDb({
      ...base,
      crm_pipelines: (base.crm_pipelines ?? []).map((pipeline) =>
        pipeline.id === P2
          ? { ...pipeline, description: "Interno", settings: { lost_reasons: ["x"] } }
          : pipeline,
      ),
    });
    vi.mocked(createClient).mockResolvedValue(db.client);
    const { GET } = await import("./route");

    const response = await GET(getRequest(), params);
    const body = await response.json();

    expect(Object.keys(body.data.pipelines[0])).toEqual(["id", "name", "stages"]);
    expect(Object.keys(body.data.pipelines[0].stages[0])).toEqual([
      "id",
      "name",
      "position",
      "is_won",
      "is_lost",
    ]);
  });

  it("refuses a lead that does not exist in the organization", async () => {
    const { GET } = await import("./route");

    const response = await GET(getRequest(), {
      params: Promise.resolve({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }),
    });
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body.error.code).toBe("not_found");
  });
});

describe("POST /api/v1/leads/[id]/clone", () => {
  it("does not copy the causal proof when transferring, and does not expose it in the response", async () => {
    const origem = seed();
    origem.crm_leads![0]!.source_metadata = {
      canal: "whatsapp",
      meta_capi_lead_birth_v1: { platform: "meta_ads", ctwa_clid: "clique-antigo" },
    };
    db = fakeDb(origem);
    vi.mocked(createClient).mockResolvedValue(db.client);
    const { POST } = await import("./route");
    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.data.lead.source_metadata).not.toHaveProperty("meta_capi_lead_birth_v1");
    expect(body.data.origem.source_metadata).not.toHaveProperty("meta_capi_lead_birth_v1");
    const stored = (db.tables.crm_leads ?? []).find((lead) => lead.id === LEAD_ID);
    expect(stored?.source_metadata).toHaveProperty("meta_capi_lead_birth_v1");
  });

  it("creates the deal in the destination pipeline and closes the origin as lost", async () => {
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();

    expect(response.status).toBe(201);
    const clone = body.data.lead as Row;
    expect(clone.pipeline_id).toBe(P2);
    expect(clone.stage_id).toBe(S2_A);
    expect(clone.title).toBe("Orçamento da loja");
    expect(clone.value_cents).toBe(150000);
    expect(clone.status).toBe("open");
        // `external_id` identifies the SOURCE request: repeating its value would collide with
        // uniq_crm_leads_org_source_external and break the clone.
    expect(clone.external_id).toBeNull();

    const origem = (db.tables.crm_leads ?? []).find((row) => row.id === LEAD_ID) as Row;
    expect(origem.status).toBe("lost");
    expect(origem.stage_id).toBe(S1_LOST);
    expect(origem.pipeline_id).toBe(P1);
    expect(origem.lost_reason).toBe("moved_to_another_pipeline");
    expect((origem.source_metadata as Row).movido_para).toMatchObject({
      lead_id: clone.id,
      pipeline_id: P2,
      stage_id: S2_A,
    });
    expect((origem.source_metadata as Row).canal).toBe("whatsapp");
  });

  function inspectedSession(recusaInsert = false) {
    const session = db.client as unknown as {
      from: (t: string) => Record<string, (row: Row) => unknown>;
    };
    const inserted: Row[] = [];
    const withLink: string[] = [];
    vi.mocked(createClient).mockResolvedValue({
      from: (table: string) => {
        const query = session.from(table);
        if (table !== "crm_leads") return query;
        for (const metodo of ["insert", "update"]) {
          const original = query[metodo]!;
          query[metodo] = (row: Row) => {
            const meta = (row?.source_metadata ?? {}) as Row;
            for (const key of ["clonado_de", "movido_para"]) {
              if (key in meta) withLink.push(`${metodo}:${key}`);
            }
            if (metodo === "insert") {
              inserted.push(row);
              if (recusaInsert) {
                const recusa = {
                  data: null,
                  error: { code: "42501", message: 'new row violates row-level security policy for table "crm_leads"' },
                };
                const chain = { select: () => chain, single: async () => recusa, maybeSingle: async () => recusa };
                return chain;
              }
            }
            return original(row);
          };
        }
        return query;
      },
    } as never);
    return { inseridos: inserted, comVinculo: withLink };
  }

  it("the clone's INSERT goes through the SESSION, without the link; `clonado_de` and `movido_para` come in through the service (migration 9389)", async () => {
    const inspector = inspectedSession();
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();

    expect(response.status).toBe(201);
        // The `crm_leads_insert` policy still decides creation: the INSERT uses the session.
    expect(inspector.inseridos).toHaveLength(1);
    expect(inspector.comVinculo).toEqual([]);
    expect(serviceWrites.filter((e) => e === "crm_leads:insert")).toEqual([]);
    expect(serviceWrites.filter((e) => e === "crm_leads:update")).toHaveLength(2);

    const clone = (db.tables.crm_leads ?? []).find((row) => row.id === body.data.lead.id) as Row;
    expect((clone.source_metadata as Row).clonado_de).toMatchObject({ lead_id: LEAD_ID, pipeline_id: P1 });
    expect((clone.source_metadata as Row).canal).toBe("whatsapp");
    expect((body.data.lead.source_metadata as Row).clonado_de).toMatchObject({ lead_id: LEAD_ID });
    const origem = (db.tables.crm_leads ?? []).find((row) => row.id === LEAD_ID) as Row;
    expect((origem.source_metadata as Row).movido_para).toMatchObject({ lead_id: clone.id });
  });

  it("the policy refuses the clone's INSERT (e.g. 'only mine' mode with the owner discarded): 403, nothing is written by the service and the origin stays open", async () => {
    const inspector = inspectedSession(true);
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();

    expect(inspector.inseridos).toHaveLength(1);
    expect(response.status).toBe(403);
    expect(body.error.code).toBe("forbidden");
    expect(serviceWrites).toEqual([]);
    expect(db.tables.crm_leads).toHaveLength(1);
    const origem = (db.tables.crm_leads ?? []).find((row) => row.id === LEAD_ID) as Row;
    expect(origem.status).toBe("open");
    expect(origem.source_metadata).toEqual({ canal: "whatsapp" });
  });

  it("the link's UPDATE fails: 500 with the clone id, a log record, and the origin is NOT closed", async () => {
    linkFailure = true;
    const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();

    expect(response.status).toBe(500);
    const clone = (db.tables.crm_leads ?? []).find((row) => row.id !== LEAD_ID) as Row;
    expect(body.error.details).toEqual({ cloned_lead_id: clone.id });
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("vínculo"),
      expect.objectContaining({ lead_id: LEAD_ID, cloned_lead_id: clone.id }),
    );
    const origem = (db.tables.crm_leads ?? []).find((row) => row.id === LEAD_ID) as Row;
    expect(origem.status).toBe("open");
    expect(origem.source_metadata).toEqual({ canal: "whatsapp" });
    error.mockRestore();
  });

  it("each side tells the swap in the TIMELINE — and the origin does not say 'Perdido — other'", async () => {
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();
    expect(response.status).toBe(201);
    const cloneId = (body.data.lead as Row).id;

    const rows = vi.mocked(emitLeadActivity).mock.calls.map(([, entrada]) => entrada);
    expect(rows).toContainEqual(
      expect.objectContaining({
        leadId: cloneId,
        type: "moved_from_pipeline",
        reason: "Came from the Comercial pipeline",
        payload: { from_pipeline_id: P1, from_lead_id: LEAD_ID },
      }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({
        leadId: LEAD_ID,
        type: "demand_closed",
        reason: "Moved to the Suporte pipeline",
        payload: expect.objectContaining({ to_pipeline_id: P2, to_lead_id: cloneId }),
      }),
    );
    expect(rows.map((l) => l.reason)).not.toContain("Perdido — other");
  });

  it("accepts the destination stage informed by the client", async () => {
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2, stage_id: S2_B }), params);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect((body.data.lead as Row).stage_id).toBe(S2_B);
  });

  it("a reason outside the pipeline's vocabulary: 422 and NO writes", async () => {
    const previous = (db.tables.crm_leads ?? []).length;
    const { POST } = await import("./route");

    const response = await POST(
      cloneRequest({ pipeline_id: P2, lost_reason: "mudou de funil" }),
      params,
    );
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("lost_reason_invalid");
    expect((db.tables.crm_leads ?? []).length).toBe(previous);
    const origem = (db.tables.crm_leads ?? []).find((row) => row.id === LEAD_ID) as Row;
    expect(origem.status).toBe("open");
  });

  it("a reason EXTENDED by the origin pipeline passes", async () => {
    const base = seed();
    db = fakeDb({
      ...base,
      crm_pipelines: (base.crm_pipelines ?? []).map((pipeline) =>
        pipeline.id === P1 ? { ...pipeline, settings: { lost_reasons: ["mudou de funil"] } } : pipeline,
      ),
    });
    vi.mocked(createClient).mockResolvedValue(db.client);
    const { POST } = await import("./route");

    const response = await POST(
      cloneRequest({ pipeline_id: P2, lost_reason: "mudou de funil" }),
      params,
    );

    expect(response.status).toBe(201);
    const origem = (db.tables.crm_leads ?? []).find((row) => row.id === LEAD_ID) as Row;
    expect(origem.lost_reason).toBe("mudou de funil");
  });

  it("uses the informed loss reason when it is canonical", async () => {
    const { POST } = await import("./route");

    await POST(cloneRequest({ pipeline_id: P2, lost_reason: "price" }), params);

    const origem = (db.tables.crm_leads ?? []).find((row) => row.id === LEAD_ID) as Row;
    expect(origem.lost_reason).toBe("price");
  });

  it("refuses a swap to the same pipeline (the path is /move)", async () => {
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P1 }), params);
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("pipeline_unchanged");
  });

  it("refuses a stage that does not belong to the destination pipeline", async () => {
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2, stage_id: S1_A }), params);
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("stage_pipeline_mismatch");
  });

  it("refuses an already-closed deal", async () => {
    const { POST } = await import("./route");
    const deal = (db.tables.crm_leads ?? [])[0];
    if (!deal) throw new Error("o teste espera um crm_leads semeado neste ponto");
    deal.status = "won";

    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("lead_not_open");
  });

  it("refuses a pipeline that does not exist in the organization", async () => {
    const { POST } = await import("./route");

    const response = await POST(
      cloneRequest({ pipeline_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }),
      params,
    );
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body.error.code).toBe("pipeline_not_found");
  });

  it("refuses a terminal destination stage (the clone would be born closed)", async () => {
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2, stage_id: S2_LOST }), params);
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("stage_destino_terminal");
  });

  it("refuses a destination pipeline with no open stage to receive the deal", async () => {
    db = fakeDb({
      ...seed(),
      crm_stages: (seed().crm_stages ?? []).filter((row) => row.id !== S2_A && row.id !== S2_B),
    });
    vi.mocked(createClient).mockResolvedValue(db.client);
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("pipeline_without_initial_stage");
  });

  it("refuses BEFORE creating the clone when the origin pipeline has no loss stage", async () => {
    db = fakeDb({
      ...seed(),
      crm_stages: (seed().crm_stages ?? []).filter((row) => row.id !== S1_LOST),
    });
    vi.mocked(createClient).mockResolvedValue(db.client);
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("pipeline_no_lost_stage");
    expect(db.tables.crm_leads).toHaveLength(1);
    expect((db.tables.crm_leads ?? [])[0]?.status).toBe("open");
  });

  it("the clone carries the custom fields WHOLE, including the ones the destination does not declare", async () => {
    const base = seed();
    const origem = (base.crm_leads ?? [])[0];
    if (!origem) throw new Error("o teste espera um crm_leads semeado neste ponto");
    origem.custom_fields = { metragem: "120m2", numero_da_os: "OS-99" };
    db = fakeDb({
      ...base,
      crm_pipelines: (base.crm_pipelines ?? []).map((pipeline) =>
        pipeline.id === P2
          ? { ...pipeline, settings: { fields: [{ key: "metragem", label: "Metragem", type: "text" }] } }
          : pipeline,
      ),
    });
    vi.mocked(createClient).mockResolvedValue(db.client);
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2 }), params);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect((body.data.lead as Row).custom_fields).toEqual({
      metragem: "120m2",
      numero_da_os: "OS-99",
    });
  });
  it("the clone's destination stage goes through the required-fields ruler", async () => {
    const base = seed();
    db = fakeDb({
      ...base,
      crm_pipelines: (base.crm_pipelines ?? []).map((pipeline) =>
        pipeline.id === P2
          ? {
              ...pipeline,
              settings: {
                fields: [
                  {
                    key: "concorrente",
                    label: "Concorrente",
                    type: "text",
                    obrigatorio_em: { etapas: [S2_B] },
                  },
                ],
              },
            }
          : pipeline,
      ),
    });
    vi.mocked(createClient).mockResolvedValue(db.client);
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2, stage_id: S2_B }), params);
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("required_fields_missing");
    expect(body.error.details.faltando).toEqual([
      { chave: "concorrente", rotulo: "Concorrente", tipo: "text" },
    ]);
        // NO writes: the deal can't be born in the destination only to have the requirement
        // enforced on the next write.
    expect(db.tables.crm_leads).toHaveLength(1);
    const origemIntocada = (db.tables.crm_leads ?? [])[0] as Row;
    expect(origemIntocada.status).toBe("open");
    expect(origemIntocada.pipeline_id).toBe(P1);
  });

  it("a FILE field required at the destination does not block the clone (#2829)", async () => {
    const base = seed();
    db = fakeDb({
      ...base,
      crm_pipelines: (base.crm_pipelines ?? []).map((pipeline) =>
        pipeline.id === P2
          ? {
              ...pipeline,
              settings: {
                fields: [
                  {
                    key: "voucher",
                    label: "Voucher da emissão",
                    type: "file",
                    obrigatorio_em: { etapas: [S2_B] },
                  },
                ],
              },
            }
          : pipeline,
      ),
    });
    vi.mocked(createClient).mockResolvedValue(db.client);
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2, stage_id: S2_B }), params);

    expect(response.status).toBe(201);
        // The deal was born in the destination — with no attachments, the only state
        // possible at this point.
    const clone = (db.tables.crm_leads ?? []).find((row) => row.pipeline_id === P2) as Row;
    expect(clone?.stage_id).toBe(S2_B);
  });

  it("the clone passes when the required field already comes filled from the origin", async () => {
    const base = seed();
    const origem = (base.crm_leads ?? [])[0];
    if (!origem) throw new Error("o teste espera um crm_leads semeado neste ponto");
    origem.custom_fields = { concorrente: "Loja do bairro" };
    db = fakeDb({
      ...base,
      crm_pipelines: (base.crm_pipelines ?? []).map((pipeline) =>
        pipeline.id === P2
          ? {
              ...pipeline,
              settings: {
                fields: [
                  {
                    key: "concorrente",
                    label: "Concorrente",
                    type: "text",
                    obrigatorio_em: { etapas: [S2_B] },
                  },
                ],
              },
            }
          : pipeline,
      ),
    });
    vi.mocked(createClient).mockResolvedValue(db.client);
    const { POST } = await import("./route");

    const response = await POST(cloneRequest({ pipeline_id: P2, stage_id: S2_B }), params);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect((body.data.lead as Row).stage_id).toBe(S2_B);
    expect((body.data.lead as Row).custom_fields).toEqual({ concorrente: "Loja do bairro" });
  });
});

describe("POST /api/v1/leads/[id]/move cross-pipeline", () => {
  it("points at the clone endpoint in the 422 (the clone P-01 told you to use did not exist)", async () => {
    const { POST } = await import("../move/route");

    const response = await POST(
      moveRequest({
        stage_id: S2_A,
        position_in_stage: 1000,
        expected_updated_at: "2026-09-15T10:00:00.000Z",
      }),
      params,
    );
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("pipeline_immutable_use_clone");
    expect(body.error.details).toMatchObject({ use: "/api/v1/leads/{id}/clone" });
  });
});
