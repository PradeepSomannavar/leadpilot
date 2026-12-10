import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
}));

import { audit } from "@/lib/audit";
import {
  ORG_ID,
  PIPE,
  authOk,
  withAttribution,
  stage,
  pipeline,
  makeDb,
} from "@/tests/helpers/stages-db-double";

const urlPipeline = `http://localhost/api/v1/pipelines/${PIPE}/stages`;

const ctxPipeline = { params: Promise.resolve({ id: PIPE }) };
const ctxStage = { params: Promise.resolve({ id: PIPE, stageId: "e2" }) };

function reqPatch(body: unknown) {
  return new NextRequest(`${urlPipeline}/e2`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

function reqPost(body: unknown) {
  return new NextRequest(urlPipeline, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}


type Details = { formErrors?: string[]; fieldErrors?: Record<string, string[]> };


type StageView = Record<string, unknown> & { id: string };

type Body = {
  data?: { etapas?: StageView[] } | StageView[];
  error?: { message?: string; details?: Details };
};


function stagesOf(json: Body): StageView[] {
  const data = json.data;
  if (!data) return [];
  return Array.isArray(data) ? data : (data.etapas ?? []);
}


function stageOf(json: Body, id = "e2") {
  return stagesOf(json).find((e) => e.id === id);
}

async function patch(body: unknown) {
  const { PATCH } = await import("@/app/api/v1/pipelines/[id]/stages/[stageId]/route");
  const response = await PATCH(reqPatch(body), ctxStage);
  return { res: response, json: (await response.json()) as Body };
}

async function post(body: unknown) {
  const { POST } = await import("@/app/api/v1/pipelines/[id]/stages/route");
  const response = await POST(reqPost(body), ctxPipeline);
  return { res: response, json: (await response.json()) as Body };
}

async function get() {
  const { GET } = await import("@/app/api/v1/pipelines/[id]/stages/route");
  const response = await GET(new NextRequest(urlPipeline, { method: "GET" }), ctxPipeline);
  return { res: response, json: (await response.json()) as Body };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PATCH …/stages/[stageId] — the cooling window", () => {
  it("writes `expected_duration_hours` and RETURNS it in step", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });

    const { res: response, json } = await patch({ expected_duration_hours: 48 });

    expect(response.status).toBe(200);

    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ expected_duration_hours: 48 }));
    expect(db.escritas[0]?.filtros).toContainEqual(["id", "e2"]);
    expect(db.escritas[0]?.filtros).toContainEqual(["organization_id", ORG_ID]);
    expect(db.escritas[0]?.filtros).toContainEqual(["pipeline_id", PIPE]);


    expect(db.tabelas.crm_stages.find((e) => e.id === "e2")?.expected_duration_hours).toBe(48);


    expect(stageOf(json)?.expected_duration_hours).toBe(48);

    expect(stageOf(json)?.name).toBe("Proposal");
    expect(stageOf(json)?.is_won).toBe(false);
  });

  it("`null` clears the window and the step returns to default (does not disappear from the answer)", async () => {
    authOk();
    const db = makeDb({
      stages: pipeline().map((e) => (e.id === "e2" ? { ...e, expected_duration_hours: 96 } : e)),
    });

    const { res: response, json } = await patch({ expected_duration_hours: null });

    expect(response.status).toBe(200);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ expected_duration_hours: null }));
    expect(db.tabelas.crm_stages.find((e) => e.id === "e2")?.expected_duration_hours).toBeNull();

    expect(stageOf(json)).toHaveProperty("expected_duration_hours", null);
  });

  it.each([0, -1, 0.5, 48.5, 8761, 100000])(
    "window out of range (%p) → 422, no writing, refuse for range",
    async (value) => {
      authOk();
      const db = makeDb({ stages: pipeline() });

      const { res: response, json } = await patch({ expected_duration_hours: value });

      expect(response.status).toBe(422);
      expect(db.escritas).toEqual([]);
      expect(db.tabelas.crm_stages.find((e) => e.id === "e2")?.expected_duration_hours).toBeNull();

      const details = json.error?.details;
      expect(details?.fieldErrors).toHaveProperty("expected_duration_hours");
      expect((details?.formErrors ?? []).join(" ")).not.toContain("Unrecognized");
    },
  );


  it("control: PATCH without `expected_duration_hours` remains identical to today", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });

    const { res: response, json } = await patch({ name: "Budget" });

    expect(response.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ name: "Budget" }));
    expect(db.escritas[0]?.patch).not.toHaveProperty("expected_duration_hours");

    expect(stageOf(json)?.name).toBe("Budget");
  });


  it("control: name, is_won, is_lost and caso_de remain exactly as they are today", async () => {

    authOk();
    let db = makeDb({ stages: pipeline() });
    let r = await patch({ name: "Budget" });
    expect(r.res.status).toBe(200);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ name: "Budget" }));



    db = makeDb({ stages: pipeline() });
    r = await patch({ is_won: true });
    expect(r.res.status).toBe(200);
    expect(db.escritas.map((w) => w.patch)).toEqual([
      withAttribution({ is_won: false }),
      withAttribution({ is_won: true }),
    ]);
    expect(db.escritas[0]?.filtros).toContainEqual(["id", "e3"]);
    expect(db.escritas[1]?.filtros).toContainEqual(["id", "e2"]);


    db = makeDb({ stages: pipeline() });
    r = await patch({ is_lost: true });
    expect(r.res.status).toBe(200);
    expect(db.escritas.map((w) => w.patch)).toEqual([
      withAttribution({ is_lost: false }),
      withAttribution({ is_lost: true }),
    ]);
    expect(db.escritas[0]?.filtros).toContainEqual(["id", "e4"]);



    db = makeDb({ stages: pipeline() });
    r = await patch({ depois_de: null });
    expect(r.res.status).toBe(200);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toEqual(withAttribution({ position: expect.any(Number) }));
    expect(db.escritas[0]?.patch).not.toHaveProperty("expected_duration_hours");
    expect(db.escritas[0]?.filtros).toContainEqual(["id", "e2"]);
  });
});

describe("POST and GET …/stages — the same column at the other end", () => {
  it("POST with the window writes the column in the new step", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });

    const { res: response, json } = await post({ name: "Budget", expected_duration_hours: 72 });

    expect(response.status).toBe(201);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).toMatchObject({ expected_duration_hours: 72 });
    const created = (db.tabelas.crm_stages as Array<Record<string, unknown>>).find(
      (e) => e.name === "Budget",
    );
    expect(created?.expected_duration_hours).toBe(72);
    expect(
      stagesOf(json).find((e) => e.name === "Budget")?.expected_duration_hours,
    ).toBe(72);
  });

  it("control: POST without the window is born as today — without the key in the insert", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });

    const { res: response } = await post({ name: "Budget" });

    expect(response.status).toBe(201);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]?.patch).not.toHaveProperty("expected_duration_hours");
    expect(vi.mocked(audit).mock.calls[0]?.[0]?.action).toBe("pipeline.stage_created");
  });

  it("POST out of range → 422 and no writing", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });

    const { res: response, json } = await post({ name: "Budget", expected_duration_hours: 0 });

    expect(response.status).toBe(422);
    expect(db.escritas).toEqual([]);
    const details = json.error?.details;
    expect(details?.fieldErrors).toHaveProperty("expected_duration_hours");
  });

  it("GET returns the window for each step — including the `null` of the pattern", async () => {
    authOk();
    const db = makeDb({
      stages: pipeline().map((e) => (e.id === "e1" ? { ...e, expected_duration_hours: 4 } : e)),
    });

    const { res: response, json } = await get();

    expect(response.status).toBe(200);
    const list = stagesOf(json);
    expect(list.find((e) => e.id === "e1")?.expected_duration_hours).toBe(4);
    expect(list.find((e) => e.id === "e2")).toHaveProperty("expected_duration_hours", null);

    expect(list.find((e) => e.id === "e3")).toMatchObject({ name: "Pago", is_won: true });
    void db;
  });
});
