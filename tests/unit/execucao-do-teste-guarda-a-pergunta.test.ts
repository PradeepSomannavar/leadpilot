import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  support: vi.fn(async () => null),
  preview: vi.fn(),
  audit: vi.fn(async () => undefined),
  admin: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.support }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/agent-engine/agent/sandbox", () => ({ testAgentVersion: mocks.preview }));
vi.mock("@/lib/agent-engine/agent/request-deps", () => ({ requestTurnDeps: () => ({}) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));

import { POST } from "@/app/api/v1/ai/agents/[id]/versions/[vid]/test/route";
import { GET } from "@/app/api/v1/ai/agents/[id]/runs/route";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VERSION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const RUN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const CALL_TEST = "11111111-1111-4111-8111-111111111111";
const CALL_REAL = "22222222-2222-4222-8222-222222222222";

const QUESTION = "Vocês entregam em Campinas no sábado?";


function databaseTest() {
  const inserts: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const admin = {
    from(table: string) {
      if (table === "ai_agent_versions") {
        const filters: Record<string, unknown> = {};
        const query = {
          select: () => query,
          eq(column: string, value: unknown) {
            filters[column] = value;
            return query;
          },
          async maybeSingle() {
            return {
              data: { id: VERSION, agent_id: AGENT, organization_id: ORG, channel_session_id: null },
              error: null,
            };
          },
        };
        return query;
      }
      if (table !== "ai_agent_runs") throw new Error(`Escrita inesperada: ${table}`);
      return {
        insert(data: Record<string, unknown>) {
          inserts.push(data);
          return { select: () => ({ single: async () => ({ data: { id: RUN }, error: null }) }) };
        },
        update(data: Record<string, unknown>) {
          const query = {
            eq() {
              return query;
            },
            then(resolve: (v: { error: null }) => void) {
              updates.push(data);
              resolve({ error: null });
            },
          };
          return query;
        },
      };
    },
  };
  return { admin, inserts, updates };
}

function databaseOfTab(
  texts: Record<
    string,
    { input_text: string | null; output_text: string | null; tool_calls?: unknown }
  >,
) {
  const calls = [
    {
      id: CALL_TEST,
      organization_id: ORG,
      agent_id: AGENT,
      contact_id: null,
      purpose: "agent_preview",
      status: "ok",
      error_code: null,
      error_message: null,
      input_tokens: 100,
      output_tokens: 20,
      cost_cents: 1,
      latency_ms: 1200,
      created_at: "2026-11-12T10:00:00.000Z",
      preview_run_id: RUN,
    },
    {
      id: CALL_REAL,
      organization_id: ORG,
      agent_id: AGENT,
      contact_id: "33333333-3333-4333-8333-333333333333",
      purpose: "agent_turn",
      status: "ok",
      error_code: null,
      error_message: null,
      input_tokens: 300,
      output_tokens: 40,
      cost_cents: 2,
      latency_ms: 2000,
      created_at: "2026-11-12T09:00:00.000Z",
      preview_run_id: null,
    },
  ];
  const orders: Array<{ tabela: string; coluna?: string; valores?: unknown }> = [];

  const customer = {
    from(tableLocal: string) {
      if (tableLocal === "ai_agent_runs") {
        const query = {
          select() {
            return query;
          },
          in(column: string, values: unknown) {
            orders.push({ tabela: tableLocal, coluna: column, valores: values });
            return Promise.resolve({
              data: (values as string[])
                .filter((id) => texts[id])
                .map((id) => ({ id, ...texts[id] })),
              error: null,
            });
          },
        };
        return query;
      }
      if (tableLocal !== "llm_calls") throw new Error(`Leitura inesperada: ${tableLocal}`);
      const query = {
        select() {
          return query;
        },
        eq() {
          return query;
        },
        order() {
          return query;
        },
        limit() {
          return query;
        },
        or() {
          return query;
        },
        then(resolve: (v: { data: unknown[]; error: null }) => void) {
          resolve({ data: calls, error: null });
        },
      };
      return query;
    },
  };
  return { cliente: customer, pedidos: orders };
}

const ctxTest = { params: Promise.resolve({ id: AGENT, vid: VERSION }) };
const ctxOfTab = { params: Promise.resolve({ id: AGENT }) };

function requestTest() {
  return new NextRequest("http://localhost/api/v1/ai/agents/x/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sample_message: QUESTION }),
  });
}

describe("POST /test — the question and answer are recorded (#4426)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue({
      ok: true,
      user: { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", idioma: "pt-BR" },
      org: { orgId: ORG, role: "admin" },
    });
    mocks.preview.mockResolvedValue({
      candidates: [{ body: "Entregamos, sim: até as 18h." }],
      proposals: [],
      trace: [],
      midia: [],
      materiais: [],
    });
  });

  it("writes the test message in the INSERT of the run", async () => {
    const db = databaseTest();
    mocks.admin.mockReturnValue(db.admin);

    const answer = await POST(requestTest(), ctxTest);
    expect(answer.status).toBe(200);



    expect(db.inserts).toEqual([
      expect.objectContaining({ is_dry_run: true, contact_id: null, input_text: QUESTION }),
    ]);
  });

  it("records the final response at the end of the run", async () => {
    const db = databaseTest();
    mocks.admin.mockReturnValue(db.admin);

    await POST(requestTest(), ctxTest);

    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]).toEqual(
      expect.objectContaining({ status: "completed", output_text: "Entregamos, sim: até as 18h." }),
    );
  });

  it("the recorded response is the SAME as the screen received", async () => {
    const db = databaseTest();
    mocks.admin.mockReturnValue(db.admin);

    const answer = await POST(requestTest(), ctxTest);
    const body = (await answer.json()) as { data: { final_text: string } };

    expect(db.updates[0]?.["output_text"]).toBe(body.data.final_text);
  });
});

describe("GET /runs — the test line takes the text; the actual execution does not (#4426)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue({
      ok: true,
      user: { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", idioma: "pt-BR" },
      org: { orgId: ORG, role: "admin" },
    });
  });

  it("returns question and answer in the dry-run line, using the preview id", async () => {
    const db = databaseOfTab({
      [RUN]: { input_text: QUESTION, output_text: "Entregamos, sim: até as 18h." },
    });
    mocks.createClient.mockResolvedValue(db.cliente);

    const answer = await GET(
      new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT}/runs`),
      ctxOfTab,
    );
    expect(answer.status).toBe(200);
    const body = (await answer.json()) as {
      data: Array<Record<string, unknown>>;
    };
    const test = body.data.find((row) => row["id"] === CALL_TEST);

    expect(test).toBeDefined();
    expect(test?.["is_dry_run"]).toBe(true);
    expect(test?.["input_text"]).toBe(QUESTION);
    expect(test?.["output_text"]).toBe("Entregamos, sim: até as 18h.");
    expect(db.pedidos).toEqual([{ tabela: "ai_agent_runs", coluna: "id", valores: [RUN] }]);
  });

  it("the actual execution continues without text — nothing is borrowed between lines", async () => {
    const db = databaseOfTab({
      [RUN]: { input_text: QUESTION, output_text: "Entregamos, sim: até as 18h." },
    });
    mocks.createClient.mockResolvedValue(db.cliente);

    const answer = await GET(
      new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT}/runs`),
      ctxOfTab,
    );
    const body = (await answer.json()) as { data: Array<Record<string, unknown>> };
    const real = body.data.find((row) => row["id"] === CALL_REAL);

    expect(real).toBeDefined();
    expect(real?.["is_dry_run"]).toBe(false);
    expect(real?.["input_text"]).toBeNull();
    expect(real?.["output_text"]).toBeNull();
  });

  it("takes the proposed actions from the test to the trace — with nothing in `llm_calls`", async () => {
    const proposals = [
      { tool: "save_lead_note", arguments: { headline: "Prefere ligação à tarde" } },
    ];
    const db = databaseOfTab({
      [RUN]: {
        input_text: QUESTION,
        output_text: "Entregamos, sim: até as 18h.",
        tool_calls: proposals,
      },
    });
    mocks.createClient.mockResolvedValue(db.cliente);

    const answer = await GET(
      new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT}/runs`),
      ctxOfTab,
    );
    const body = (await answer.json()) as { data: Array<Record<string, unknown>> };
    const test = body.data.find((row) => row["id"] === CALL_TEST);
    const real = body.data.find((row) => row["id"] === CALL_REAL);

    expect(test?.["tool_calls"]).toEqual(proposals);

    expect(real?.["tool_calls"]).toBeNull();


    expect(db.pedidos).toEqual([{ tabela: "ai_agent_runs", coluna: "id", valores: [RUN] }]);
  });
});
