import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import {
  ORG_ID,
  OUTRA_ORG,
  PIPE,
  authOk,
  etapa,
  grafoDeFluxo,
  makeDb,
} from "@/tests/helpers/stages-db-double";

const ctx = { params: Promise.resolve({ id: PIPE }) };

/** Two pipeline stages — UUIDs because the trigger's `stage_id` is `z.string().uuid()`. */
const STAGE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STAGE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
/** Stage from ANOTHER pipeline: it exists in the database but must not match either stage. */
const STAGE_IN_OTHER_PIPELINE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const FLOW_A = "11111111-aaaa-4aaa-8aaa-111111111111";
const VERSION_A = "99999999-9999-4999-8999-999999999999";

const stages = () => [
  etapa({ id: STAGE_A, name: "Proposal", position: 1000 }),
  etapa({ id: STAGE_B, name: "Pago", position: 2000, is_won: true }),
];

/** A pointer as stored in the database. `over` lets the test override only the field under test. */
function pointer(over: Record<string, unknown> = {}) {
  return {
    id: FLOW_A,
    organization_id: ORG_ID,
    name: "Retomada da proposta",
    status: "active",
    active_version_id: VERSION_A,
    trigger_config: { kind: "stage_change", params: { stage_id: STAGE_A } },
    ...over,
  };
}

/** The active flow version — by default, just fixed text and a trigger node. */
function version(graph: unknown = grafoDeFluxo()) {
  return { id: VERSION_A, organization_id: ORG_ID, graph };
}

/** An agent with a PUBLISHED version and follow-up enabled, arming these flows. */
function agent(pointerIds: string[], over: Record<string, unknown> = {}) {
  return {
    agent_id: "aaaa0000-0000-4000-8000-000000000001",
    organization_id: ORG_ID,
    status: "published",
    followup: { enabled: true, flow_pointer_ids: pointerIds },
    ...over,
  };
}

/** The test database already includes the active version unless that version is under test. */
const dbWithActiveVersion = (opts: Parameters<typeof makeDb>[0]) => makeDb({ flowVersions: [version()], ...opts });

async function get() {
  const { GET } = await import("./route");
  const req = new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/stages`, {
    method: "GET",
  });
  return GET(req, ctx);
}

type StageResult = {
  id: string;
  name: string;
  fluxos?: Array<{ id: string; name: string; sem_agente: boolean }>;
};

async function readStages(): Promise<Record<string, StageResult>> {
  const res = await get();
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: StageResult[] };
  return Object.fromEntries(body.data.map((e) => [e.id, e]));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/pipelines/[id]/stages — flows armed by stage (#3603)", () => {
  it("returns the flow armed for stage A and an empty list for stage B", async () => {
    authOk();
    dbWithActiveVersion({ stages: stages(), pointers: [pointer()] });

    const byId = await readStages();

    expect(byId[STAGE_A]?.fluxos).toEqual([
      { id: FLOW_A, name: "Retomada da proposta", sem_agente: false },
    ]);
    expect(byId[STAGE_B]?.fluxos).toEqual([]);
  });

  it("omits draft and disabled flows but includes the active flow for the same stage", async () => {
    authOk();
    dbWithActiveVersion({
      stages: stages(),
      pointers: [
        pointer({ id: "22222222-aaaa-4aaa-8aaa-222222222222", name: "Draft", status: "draft" }),
        pointer({
          id: "33333333-aaaa-4aaa-8aaa-333333333333",
          name: "Off",
          status: "disabled",
        }),
        // Active but WITHOUT a published version: the engine also ignores it
        // (null `active_version_id` arms nothing), so omit it.
        pointer({
          id: "44444444-aaaa-4aaa-8aaa-444444444444",
          name: "Ativo sem versão",
          active_version_id: null,
        }),
        pointer(),
      ],
    });

    const byId = await readStages();

    expect(byId[STAGE_A]?.fluxos).toEqual([
      { id: FLOW_A, name: "Retomada da proposta", sem_agente: false },
    ]);
  });

  /** Another trigger type on the SAME stage does not count as a stage flow. */
  it("omits flows with manual or silence triggers", async () => {
    authOk();
    dbWithActiveVersion({
      stages: stages(),
      pointers: [
        pointer({
          id: "55555555-aaaa-4aaa-8aaa-555555555555",
          name: "Manual",
          trigger_config: { kind: "manual" },
        }),
        pointer({
          id: "66666666-aaaa-4aaa-8aaa-666666666666",
          name: "Silence",
          trigger_config: { kind: "silence", params: { hours: 24 } },
        }),
      ],
    });

    const byId = await readStages();

    expect(byId[STAGE_A]?.fluxos).toEqual([]);
    expect(byId[STAGE_B]?.fluxos).toEqual([]);
  });

  it("omits flows from another organization and flows armed on another pipeline's stage", async () => {
    authOk();
    dbWithActiveVersion({
      stages: stages(),
      pointers: [
        pointer({
          id: "77777777-aaaa-4aaa-8aaa-777777777777",
          name: "Fluxo de outra empresa",
          organization_id: OUTRA_ORG,
        }),
        pointer({
          id: "88888888-aaaa-4aaa-8aaa-888888888888",
          name: "Fluxo de outro funil",
          trigger_config: { kind: "stage_change", params: { stage_id: STAGE_IN_OTHER_PIPELINE } },
        }),
      ],
    });

    const byId = await readStages();

    expect(byId[STAGE_A]?.fluxos).toEqual([]);
    expect(byId[STAGE_B]?.fluxos).toEqual([]);
  });

  it("uses ONE pointer read for the entire pipeline", async () => {
    authOk();
    const db = dbWithActiveVersion({
      stages: [
        ...stages(),
        etapa({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", name: "Negociação", position: 1500 }),
        etapa({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", name: "Canceled", position: 3000 }),
      ],
      pointers: [
        pointer(),
        pointer({ id: "12121212-aaaa-4aaa-8aaa-121212121212", name: "Segundo toque" }),
        pointer({
          id: "13131313-aaaa-4aaa-8aaa-131313131313",
          name: "Terceiro toque",
          trigger_config: { kind: "stage_change", params: { stage_id: STAGE_B } },
        }),
      ],
    });

    await readStages();

    expect(db.leituras.filter((t) => t === "followup_flow_pointers")).toHaveLength(1);
    // The other two engine checks use ONE read each, never one per flow.
    expect(db.leituras.filter((t) => t === "followup_flow_versions")).toHaveLength(1);
    expect(db.leituras.filter((t) => t === "ai_agent_versions")).toHaveLength(1);
  });

  it("omits customer service scripts", async () => {
    authOk();
    dbWithActiveVersion({ stages: stages(), pointers: [pointer({ surface: "atendimento" })] });

    const byId = await readStages();

    expect(byId[STAGE_A]?.fluxos).toEqual([]);
  });

  it("omits active versions without a trigger node", async () => {
    authOk();
    makeDb({
      stages: stages(),
      pointers: [pointer()],
      flowVersions: [version(grafoDeFluxo({ gatilho: false }))],
    });

    const byId = await readStages();

    expect(byId[STAGE_A]?.fluxos).toEqual([]);
  });

  it("flags a flow that needs AI when no agent with follow-up enabled arms it", async () => {
    authOk();
    makeDb({
      stages: stages(),
      pointers: [pointer()],
      flowVersions: [version(grafoDeFluxo({ pedeIA: true }))],
      // An agent that lists the flow but has follow-up DISABLED does not arm it.
      // Neither does a draft-only agent with follow-up enabled.
      agentVersions: [
        agent([FLOW_A], { followup: { enabled: false, flow_pointer_ids: [FLOW_A] } }),
        agent([FLOW_A], { agent_id: "aaaa0000-0000-4000-8000-000000000002", status: "draft" }),
      ],
    });

    const byId = await readStages();

    expect(byId[STAGE_A]?.fluxos).toEqual([
      { id: FLOW_A, name: "Retomada da proposta", sem_agente: true },
    ]);
  });

  it("does not flag a flow that needs AI if a published agent with follow-up enabled arms it", async () => {
    authOk();
    makeDb({
      stages: stages(),
      pointers: [pointer()],
      flowVersions: [version(grafoDeFluxo({ pedeIA: true }))],
      agentVersions: [agent([FLOW_A])],
    });

    const byId = await readStages();

    expect(byId[STAGE_A]?.fluxos).toEqual([
      { id: FLOW_A, name: "Retomada da proposta", sem_agente: false },
    ]);
  });

  /** BOUNDARY: the read neither writes nor calls the follow-up engine. */
  it("does not write any rows", async () => {
    authOk();
    const db = dbWithActiveVersion({ stages: stages(), pointers: [pointer()] });

    await readStages();

    expect(db.escritas).toEqual([]);
    expect(db.rpcs).toEqual([]);
  });
});
