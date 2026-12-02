import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  support: vi.fn(async () => null),
  preview: vi.fn(),
  audit: vi.fn(async () => undefined),
  admin: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.support }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));


vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/agent-engine/agent/sandbox", () => ({ testAgentVersion: mocks.preview }));
vi.mock("@/lib/agent-engine/agent/request-deps", () => ({ requestTurnDeps: () => ({}) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));

import { POST } from "@/app/api/v1/ai/agents/[id]/versions/[vid]/test/route";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AGENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VERSION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const RUN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";


function databaseOfRoute(orgOfVersion: string) {
  const inserts: Array<Record<string, unknown>> = [];
  const updates: Array<{ dados: Record<string, unknown>; filtros: Record<string, unknown> }> = [];
  const readings: Array<Record<string, unknown>> = [];
  const admin = {
    from(table: string) {
      if (table === "ai_agent_versions") {
        const filters: Record<string, unknown> = {};
        const query = {
          select: () => query,
          eq(column: string, value: unknown) { filters[column] = value; return query; },
          async maybeSingle() {
            readings.push({ ...filters });
            const found = filters.id === VERSION && filters.agent_id === AGENT && filters.organization_id === orgOfVersion;
            return { data: found ? { id: VERSION, agent_id: AGENT, organization_id: orgOfVersion, channel_session_id: null } : null, error: null };
          },
        };
        return query;
      }
      if (table !== "ai_agent_runs") throw new Error(`Escrita ou leitura inesperada: ${table}`);
      return {
        insert(dataLocal: Record<string, unknown>) {
          inserts.push(dataLocal);
          return { select: () => ({ single: async () => ({ data: { id: RUN }, error: null }) }) };
        },
        update(dataLocal: Record<string, unknown>) {
          const filters: Record<string, unknown> = {};
          const query = {
            eq(column: string, value: unknown) { filters[column] = value; return query; },
            then(resolve: (v: { error: null }) => void) {
              updates.push({ dados: dataLocal, filtros: { ...filters } });
              resolve({ error: null });
            },
          };
          return query;
        },
      };
    },
  };
  return { admin, inserts, updates, leituras: readings };
}

function request() {
  return new NextRequest("http://localhost/api/v1/ai/agents/test", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ sample_message: "Mensagem de teste" }),
  });
}
const ctx = { params: Promise.resolve({ id: AGENT, vid: VERSION }) };

describe("Agent Test POST: Isolation and Explicit Effects", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue({
      ok: true, user: { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", idioma: "pt-BR" },
      org: { orgId: ORG, role: "admin" },
    });
    mocks.preview.mockResolvedValue({
      candidates: [{ body: "Olá!" }],
      proposals: [],
      trace: [],
      midia: [],
      materiais: [],
    });
  });

  it("refuse another organization's version before creating run or calling model", async () => {
    const db = databaseOfRoute(OTHER_ORG);
    mocks.admin.mockReturnValue(db.admin);
    const answer = await POST(request(), ctx);
    expect(answer.status).toBe(404);
    expect(db.leituras).toEqual([{ id: VERSION, organization_id: ORG, agent_id: AGENT }]);
    expect(db.inserts).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
    expect(mocks.preview).not.toHaveBeenCalled();
  });

  it("writes only run dry-run without contact or message and passes the org to the engine", async () => {
    const db = databaseOfRoute(ORG);
    mocks.admin.mockReturnValue(db.admin);
    const answer = await POST(request(), ctx);
    expect(answer.status).toBe(200);
    expect(db.leituras).toEqual([{ id: VERSION, organization_id: ORG, agent_id: AGENT }]);
    expect(db.inserts).toEqual([expect.objectContaining({
      organization_id: ORG, agent_id: AGENT, agent_version_id: VERSION,
      is_dry_run: true, conversation_id: null, contact_id: null,
      inbound_message_id: null, outbound_message_id: null, status: "running",
    })]);
    expect(db.updates).toEqual([{ dados: expect.objectContaining({ status: "completed" }), filtros: { organization_id: ORG, id: RUN } }]);
    expect(mocks.preview).toHaveBeenCalledOnce();
    expect(mocks.preview).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
      organizationId: ORG, agentId: AGENT, versionId: VERSION, runId: RUN,
      sampleMessage: "Mensagem de teste", channelId: null,
    }));
  });

  it("candidate with pending media exits as BLOCKED test (#2490)", async () => {


    mocks.preview.mockResolvedValue({
      candidates: [{ body: "Segue a foto" }],
      proposals: [],
      trace: [],
      midia: [{
        codigo: "IP15", produtoResolvido: true, fotosCadastradas: 1, fotosPreparadas: 0, anexos: [],
        falha: { code: "midia_nao_preparada", message: "x" },
      }],
      materiais: [],
    });
    const db = databaseOfRoute(ORG);
    mocks.admin.mockReturnValue(db.admin);
    const answer = await POST(request(), ctx);
    expect(answer.status).toBe(200);
    const { data } = (await answer.json()) as { data: { status: string; guardrails: { passou: boolean } } };
    expect(data.status).toBe("blocked");
    expect(data.guardrails.passou).toBe(false);
  });

  it("candidate with pending company MATERIAL is also BLOCKED (#4129)", async () => {


    mocks.preview.mockResolvedValue({
      candidates: [{ body: "Segue o catálogo" }],
      proposals: [],
      trace: [],
      midia: [],
      materiais: [{
        materialId: "11111111-2222-4333-8444-555555555555",
        nome: null,
        anexo: null,
        falha: { code: "material_nao_copiado", message: "x" },
      }],
    });
    const db = databaseOfRoute(ORG);
    mocks.admin.mockReturnValue(db.admin);
    const answer = await POST(request(), ctx);
    expect(answer.status).toBe(200);
    const { data } = (await answer.json()) as {
      data: { status: string; materiais: Array<{ falha?: { code: string } }> };
    };
    expect(data.status).toBe("blocked");
    expect(data.materiais[0]?.falha?.code).toBe("material_nao_copiado");
  });
});
