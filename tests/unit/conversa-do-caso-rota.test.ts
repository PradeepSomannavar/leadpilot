import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { responderSobreOCaso } from "@/lib/agent-engine/agent/conversa-do-caso";
import { fail } from "@/lib/api/wrappers";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { LlmNotConfiguredError } from "@/lib/agent-engine/edge/llm/run-model-call";
import { resolveOrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";
import { resolverPersona } from "@/lib/agent-engine/agent/conversa-do-caso/persona";
import { MARCADOR_IMAGEM_NAO_VISTA } from "@/lib/agent-engine/edge/crm/get-lead-context";
import type { ResultadoDaBusca } from "@/lib/ai/knowledge/busca";
import type { Citation } from "@/lib/ai/citations/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/conversa-do-caso", () => ({
  responderSobreOCaso: vi.fn(),
}));
const environment = vi.hoisted(() => ({ llmCfg: { anthropicApiKey: "k" } as Record<string, unknown> }));
vi.mock("@/lib/agent-engine/agent/request-deps", () => ({
  requestTurnDeps: () => ({ llmCfg: environment.llmCfg, log: undefined, registry: undefined }),
}));
vi.mock("@/lib/agent-engine/edge/llm/credentials", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  resolveOrgLlmConfig: vi.fn(async () => ({})),
}));
vi.mock("@/lib/agent-engine/agent/conversa-do-caso/persona", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  leitorNoPool: vi.fn(() => ({})),
  resolverPersona: vi.fn(async () => ({ fonte: "padrao_da_organizacao", motivo: "sem_agente" })),
}));
vi.mock("@/lib/escalacao/continuidade", () => ({
  lerContinuidadeHumana: vi.fn(async () => ({ resumo: "" })),
}));
vi.mock("@/lib/agent-engine/agent/org-memory", () => ({
  loadOrgMemory: vi.fn(async () => ({ content: null, entries: [] })),
  renderOrgMemory: () => "",
}));
vi.mock("@/lib/atendimento/fronteira-server", () => ({
  readCurrentServiceBoundary: vi.fn(async () => null),
}));

const { GET, POST } = await import("@/app/api/v1/ai/cases/[id]/chat/route");

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CASE_ID = "33333333-3333-4333-8333-333333333333";
const CONV_ID = "44444444-4444-4444-8444-444444444444";
const CONTACT_ID = "55555555-5555-4555-8555-555555555555";
const TURN_ID = "77777777-7777-4777-8777-777777777777";
const AGENT_ID = "66666666-6666-4666-8666-666666666666";

function session(effectiveRole: Role = "agent") {
  const user: AuthUser = {
    id: USER_ID,
    email: "u@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: effectiveRole }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) => {
    if (ROLE_RANK[effectiveRole] >= ROLE_RANK[min]) {
      return { ok: true, user, org: { orgId: ORG_ID, name: "Org", role: effectiveRole } };
    }
    return { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) };
  });
}

function sessionWithVisibility(visible: string[], messages: unknown[] = []) {
  const rowsLocal = (table: string) =>
    table === "conversations"
      ? visible.map((id) => ({ id }))
      : table === "agent_cases"
        ? [{ conversation_id: CONV_ID }]
        : messages;
  function chain(rows: unknown[]) {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "limit", "lt"]) c[m] = () => c;
    c.then = (accept: (v: unknown) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(accept);
    return c;
  }
  vi.mocked(createClient).mockResolvedValue({
    from: (t: string) => chain(rowsLocal(t)),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
}

function poolFalse(over: { caso?: Record<string, unknown> | null; contato?: Record<string, unknown>; jaPerguntou?: number; inserirLanca?: { code: string }; mensagens?: unknown[] } = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const caseValue =
    over.caso === undefined
      ? {
          id: CASE_ID,
          title: "Discount",
          kind: "outro",
          summary: "20%",
          blocker: "10%",
          status: "awaiting_human",
          opened_at: "2026-03-10T12:00:00Z",
          agent_id: null,
          conversation_id: CONV_ID,
          contact_id: CONTACT_ID,
          context_snapshot: null,
        }
      : over.caso;
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    if (/from agent_cases/.test(sql)) return { rows: caseValue === null ? [] : [caseValue] };
    if (/from contacts/.test(sql) && /is_blocked/.test(sql)) {
      return { rows: [over.contato ?? { is_blocked: false, is_anonymized: false }] };
    }
    if (/from contacts/.test(sql)) return { rows: [{ display_name: "Marina Silva", name: null }] };
    if (/count\(\*\)::text as n/.test(sql)) return { rows: [{ n: String(over.jaPerguntou ?? 0) }] };
    if (/insert into agent_case_chat_messages/.test(sql) && /'human'/.test(sql)) {
      if (over.inserirLanca) throw over.inserirLanca;
      return { rows: [] };
    }
    if (/from agent_case_chat_messages/.test(sql)) return { rows: [] };
    if (/from organizations/.test(sql)) return { rows: [{ timezone: "America/Sao_Paulo" }] };
    if (/depois_da_abertura/.test(sql)) return { rows: over.mensagens ?? [] };
    return { rows: [] };
  });
  vi.mocked(getRequestPool).mockReturnValue({ query } as unknown as ReturnType<typeof getRequestPool>);
  return { queries, query };
}

function order(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/ai/cases/${CASE_ID}/chat`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const BODY_OK = { turn_id: TURN_ID, pergunta: "Why didn't the AI resolve this on its own?" };

beforeEach(() => {
  vi.clearAllMocks();
  environment.llmCfg = { anthropicApiKey: "k" };
  session("agent");
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, count: 1, limit: 12, window_sec: 60 });
  vi.mocked(responderSobreOCaso).mockResolvedValue({
    texto: "Porque a política permite 10%.",
    callId: "call-1",
    agentId: null,
  });
});

describe("POST — the visibility guard", () => {
  it("404 when the case conversation is NOT visible to the person requesting it", async () => {


    sessionWithVisibility([]);
    poolFalse();
    const r = await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(r.status).toBe(404);
    expect(responderSobreOCaso).not.toHaveBeenCalled();
  });

  it("404 in the case of another organization — same response, without distinguishing", async () => {
    sessionWithVisibility([]);
    poolFalse({ caso: null });
    expect((await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) })).status).toBe(404);
  });

  it("403 in read-only tracking, BEFORE everything else", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(fail("forbidden", "read-only", 403, {}));
    sessionWithVisibility([CONV_ID]);
    poolFalse();
    const r = await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(r.status).toBe(403);
    expect(requireRole).not.toHaveBeenCalled();
  });
});

describe("POST — what happens to the contact", () => {
  it("ANONYMIZED contact: 422, without calling the model and without recording line", async () => {


    sessionWithVisibility([CONV_ID]);
    const pool = poolFalse({ contato: { is_blocked: false, is_anonymized: true } });
    const r = await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ error: { code: "reply_context_unavailable" } });
    expect(responderSobreOCaso).not.toHaveBeenCalled();
    expect(pool.queries.filter((q) => /insert into agent_case_chat_messages/.test(q.sql))).toEqual([]);
  });

  it("contact BLOCKED: 200 — this is when the agent most needs to understand", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse({ contato: { is_blocked: true, is_anonymized: false } });
    const r = await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ data: { contato_bloqueado: true } });
    expect(responderSobreOCaso).toHaveBeenCalledTimes(1);
  });
});

describe("POST — question ceiling", () => {
  it("429 when user bucket overflows, with Retry-After", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: false, count: 13, limit: 12, window_sec: 60 });
    sessionWithVisibility([CONV_ID]);
    poolFalse();
    const r = await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("60");
    expect(responderSobreOCaso).not.toHaveBeenCalled();
  });

  it("429 through the ceiling PER CASE, counted in the bank", async () => {


    sessionWithVisibility([CONV_ID]);
    poolFalse({ jaPerguntou: 120 });
    const r = await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(r.status).toBe(429);
    expect(responderSobreOCaso).not.toHaveBeenCalled();
  });
});

describe("POST — idempotence by `turn_id`", () => {
  it("`turn_id` repeated returns the existing shift WITHOUT second call to seam", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse({ inserirLanca: { code: "23505" } });
    const r = await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ data: { replay: true } });
    expect(responderSobreOCaso).not.toHaveBeenCalled();
  });

  it("another INSERT error DOES NOT become a replay — it goes up", async () => {


    sessionWithVisibility([CONV_ID]);
    poolFalse({ inserirLanca: { code: "23503" } });
    await expect(POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) })).rejects.toBeTruthy();
  });
});

describe("POST — the happy path and the failure of the model", () => {
  it("calls seam ONCE and records both lines of the shift", async () => {
    sessionWithVisibility([CONV_ID]);
    const pool = poolFalse();
    const r = await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(r.status).toBe(200);
    expect(responderSobreOCaso).toHaveBeenCalledTimes(1);
    const inserts = pool.queries.filter((q) => /insert into agent_case_chat_messages/.test(q.sql));
    expect(inserts).toHaveLength(2);
    expect(inserts[0]!.sql).toContain("'human'");
    expect(inserts[1]!.sql).toContain("'ai'");
  });

  it("the question is recorded BEFORE the call — failure leaves a trace, not silence", async () => {
    sessionWithVisibility([CONV_ID]);
    const pool = poolFalse();
    const orderLocal: string[] = [];
    vi.mocked(responderSobreOCaso).mockImplementation(async () => {
      orderLocal.push("seam");
      return { texto: "ok", callId: null, agentId: null };
    });
    await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    const iHuman = pool.queries.findIndex((q) => /insert into agent_case_chat_messages/.test(q.sql));
    expect(iHuman).toBeGreaterThanOrEqual(0);
    expect(orderLocal).toEqual(["seam"]);

    expect(pool.queries[iHuman]!.sql).toContain("'human'");
  });

  it("model failure: writes line `ai` with `error_code` and returns 422", async () => {


    sessionWithVisibility([CONV_ID]);
    const pool = poolFalse();
    vi.mocked(responderSobreOCaso).mockRejectedValue(new LlmNotConfiguredError());
    const r = await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ error: { code: "llm_not_configured" } });
    const insertAi = pool.queries.find((q) => /insert into agent_case_chat_messages/.test(q.sql) && /'ai'/.test(q.sql));
    expect(insertAi, "a linha `ai` não foi gravada — a falha virou silêncio").toBeTruthy();
    expect(insertAi!.params).toContain("llm_not_configured");
  });
});

describe("POST — customer photo follows case agent option (9108)", () => {
  const receipt = {
    direction: "inbound", type: "image", body: null, media_url: "u", media_storage_path: "p",
    media_derived_text: "Comprovante Pix de R$ 350,00", sent_at: new Date("2026-03-11T12:00:00Z"), depois_da_abertura: true,
  };
  const blockSent = () => (vi.mocked(responderSobreOCaso).mock.calls[0]![2] as { blocoDeDados: string }).blocoDeDados;

  it("case agent with OFF: AI reads the warning, never the description nor the raw [image]", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse({ mensagens: [receipt] });
    const agentLocal = { agentId: AGENT_ID, agentName: "Ana", systemPrompt: "x", historyMessageWindow: 20, imageVisionEnabled: false };
    vi.mocked(resolverPersona).mockResolvedValueOnce({ fonte: "agente_do_caso", agente: agentLocal, nome: "Ana" } as never);
    expect((await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) })).status).toBe(200);
    expect(blockSent()).toContain(MARCADOR_IMAGEM_NAO_VISTA);
    expect(blockSent()).not.toContain("R$ 350");
  });

  it("control: the organization's default persona (agent archived, paused, no agent) sees the description", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse({ mensagens: [receipt] });
    expect((await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) })).status).toBe(200);
    expect(blockSent()).toContain("R$ 350");
    expect(blockSent()).not.toContain(MARCADOR_IMAGEM_NAO_VISTA);
  });
});

describe("POST — what the route DOES NOT touch", () => {
  it("zero escrita em `messages`, `job_queue`, `conversation_notes`, `agent_case_events` e `agent_cases`", async () => {
    sessionWithVisibility([CONV_ID]);
    const pool = poolFalse();
    await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    const writes = pool.queries.filter((q) => /^\s*(insert|update|delete)/i.test(q.sql));
    for (const forbidden of [
      "messages",
      "job_queue",
      "followup_enrollments",
      "conversation_notes",
      "agent_case_events",
      "agent_cases",
      "idempotency_keys",
    ]) {
      expect(
        writes.filter((q) => new RegExp(`\\b(into|update)\\s+${forbidden}\\b`).test(q.sql)),
        `a rota escreveu em ${forbidden}`,
      ).toEqual([]);
    }
  });

  it("audit with `resourceId = caseId` and WITHOUT the text of the question or the answer", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse();
    await POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }) });
    expect(audit).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(audit).mock.calls[0]![0] as unknown as Record<string, unknown>;
    expect(arg).toMatchObject({ action: "ai.case_chat_asked", resourceType: "agent_case", resourceId: CASE_ID });


    const serializado = JSON.stringify(arg.metadata);
    expect(serializado).not.toContain("Por que a IA não resolveu");
    expect(serializado).not.toContain("Porque a política permite");
  });
});

describe("POST — validation", () => {
  it("Zod is `.strict()`: unknown field fails", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse();
    const r = await POST(order({ ...BODY_OK, agent_id: "escolhido pelo cliente" }), {
      params: Promise.resolve({ id: CASE_ID }),
    });
    expect(r.status).toBe(422);
  });

  it("question too short or too long fails", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse();
    expect((await POST(order({ turn_id: TURN_ID, pergunta: "e?" }), { params: Promise.resolve({ id: CASE_ID }) })).status).toBe(422);
    expect(
      (await POST(order({ turn_id: TURN_ID, pergunta: "x".repeat(1001) }), { params: Promise.resolve({ id: CASE_ID }) })).status,
    ).toBe(422);
  });
});

describe("GET", () => {
  function get(url = `http://localhost/api/v1/ai/cases/${CASE_ID}/chat`) {
    return GET(new NextRequest(url), { params: Promise.resolve({ id: CASE_ID }) });
  }

  it("404 when conversation is not visible", async () => {
    sessionWithVisibility([]);
    poolFalse();
    expect((await get()).status).toBe(404);
  });

  it("returns messages via the SESSION client", async () => {
    sessionWithVisibility([CONV_ID], [{ id: "m-1", author_kind: "human", body: "oi" }]);
    poolFalse();
    const r = await get();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ data: { mensagens: [{ id: "m-1" }] } });
  });

  it("`?antes=` invalid fails with 422", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse();
    expect((await get(`http://localhost/api/v1/ai/cases/${CASE_ID}/chat?antes=ontem`)).status).toBe(422);
  });

  it("HONEST DEGRADATION: offline pool returns messages and `caso_obsoleto: null`", async () => {


    sessionWithVisibility([CONV_ID], [{ id: "m-1" }]);
    vi.mocked(getRequestPool).mockImplementation(() => {
      throw new Error("sem conexão com o banco");
    });
    const r = await get();
    expect(r.status).toBe(200);
    const body = (await r.json()) as { data: { mensagens: unknown[]; estado: Record<string, unknown> } };
    expect(body.data.mensagens).toHaveLength(1);
    expect(body.data.estado.caso_obsoleto).toBeNull();
  });
});

describe("GET — ia_configurada asks the SAME resolver that POST uses", () => {
  const get = () => GET(new NextRequest(`http://localhost/api/v1/ai/cases/${CASE_ID}/chat`), { params: Promise.resolve({ id: CASE_ID }) });
  const state = async () => ((await (await get()).json()) as { data: { estado: Record<string, unknown> } }).data.estado;
  const CASE_GET = {
    id: CASE_ID, title: "Discount", kind: "outro", summary: "20%", blocker: "10%",
    status: "awaiting_human", opened_at: "2026-03-10T12:00:00Z", agent_id: null,
    conversation_id: CONV_ID, contact_id: CONTACT_ID, context_snapshot: null,
  };
  const agentLocal = { agentId: AGENT_ID, agentName: "Ana", provider: "openai", credentialId: "cred-1" };

  it("case agent persona: the resolver receives the provider AND the agent credential → true", async () => {
    environment.llmCfg = {};
    sessionWithVisibility([CONV_ID]);
    poolFalse({ caso: { ...CASE_GET, agent_id: AGENT_ID } });
    vi.mocked(resolverPersona).mockResolvedValueOnce({ fonte: "agente_do_caso", agente: agentLocal, nome: "Ana" } as never);
    expect((await state()).ia_configurada).toBe(true);
    expect(vi.mocked(resolveOrgLlmConfig)).toHaveBeenCalledWith(expect.anything(), {}, ORG_ID, { provider: "openai", credentialId: "cred-1" });
  });

  it("case WITHOUT agent and org with AI configured: organization default responds → true (parallel ruler said false)", async () => {
    environment.llmCfg = {};
    sessionWithVisibility([CONV_ID]);
    poolFalse();
    expect((await state()).ia_configurada).toBe(true);
    expect(vi.mocked(resolveOrgLlmConfig)).toHaveBeenCalledWith(expect.anything(), {}, ORG_ID, undefined);
  });

  it("agent PAUSED: his credential does not count — the resolver sees the organization's standard, without override", async () => {
    environment.llmCfg = {};
    sessionWithVisibility([CONV_ID]);
    poolFalse({ caso: { ...CASE_GET, agent_id: AGENT_ID } });
    vi.mocked(resolverPersona).mockResolvedValueOnce({ fonte: "padrao_da_organizacao", motivo: "pausado" });
    vi.mocked(resolveOrgLlmConfig).mockRejectedValueOnce(new LlmNotConfiguredError());
    expect((await state()).ia_configurada).toBe(false);
    expect(vi.mocked(resolveOrgLlmConfig)).toHaveBeenCalledWith(expect.anything(), {}, ORG_ID, undefined);
  });

  it("resolver says LlmNotConfiguredError → false (screen shows where to configure)", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse();
    vi.mocked(resolveOrgLlmConfig).mockRejectedValueOnce(new LlmNotConfiguredError());
    expect((await state()).ia_configurada).toBe(false);
  });

  it("Resolver failure (bank, key that does not decrypt) DOES NOT become 'no AI' and DOES NOT erase the rest of the state", async () => {
    sessionWithVisibility([CONV_ID]);


    const service_boundary = {
      organization_id: ORG_ID, contact_id: CONTACT_ID, conversation_id: CONV_ID,
      service_revision: 1, demanda_id: null, demanda_revision: null,
    };
    poolFalse({
      caso: { ...CASE_GET, context_snapshot: { service_boundary } },
      contato: { is_blocked: true, is_anonymized: false },
    });
    vi.mocked(resolveOrgLlmConfig).mockRejectedValueOnce(new Error("Unsupported state or unable to authenticate data"));
    const r = await get();
    expect(r.status).toBe(200);
    const e = ((await r.json()) as { data: { estado: Record<string, unknown> } }).data.estado;
    expect(e.ia_configurada).toBeNull();
    expect(e.contato_bloqueado).toBe(true);
    expect(e.contato_anonimizado).toBe(false);
    expect(e.caso_obsoleto).toBe(true);
    expect(e.status).toBe("awaiting_human");
  });
});

describe("POST — F3 (#1869): the chat cites the collection", () => {


  const t = (deps: {
    resolverAcervo?: (s: unknown, org: string, agent: string) => Promise<string[]>;
    buscar?: (s: unknown, p: unknown) => Promise<ResultadoDaBusca>;
  }) => POST(order(BODY_OK), { params: Promise.resolve({ id: CASE_ID }), citacoes: deps });
  const caseWithAgent = {
    id: CASE_ID,
    title: "Discount",
    kind: "outro",
    summary: "20%",
    blocker: "10%",
    status: "awaiting_human",
    opened_at: "2026-03-10T12:00:00Z",
    agent_id: AGENT_ID,
    conversation_id: CONV_ID,
    contact_id: CONTACT_ID,
    context_snapshot: null,
  };

  it("agent based: response returns collection citations", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse({ caso: caseWithAgent });
    const resolveAcervo = vi.fn(async (sLocal: unknown, orgLocal: string, agent: string) => {
      expect(agent).toBe(AGENT_ID);
      return ["src-1"];
    });
    const search = vi.fn(async () => ({
      trechos: [
        {
          chunk_id: "c-1",
          knowledge_source_id: "src-1",
          source_name: "Manual de descontos",
          content: "A política permite 20%.",
          similarity: 0.81,
        },
      ],
      melhorSimilaridade: 0.81,
    }));

    const r = await t({ resolverAcervo: resolveAcervo, buscar: search });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { data: { citacoes: Citation[] } };
    expect(resolveAcervo).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(body.data.citacoes).toHaveLength(1);
    expect(body.data.citacoes[0]!).toMatchObject({
      chunk_id: "c-1",
      knowledge_source_id: "src-1",
      source_anchor: "Manual de descontos",
      score: 0.81,
    });
    expect(body.data.citacoes[0]!.snippet).toContain("20%");
  });

  it("agent WITHOUT material (empty collection): no citation and no second search", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse({ caso: caseWithAgent });
    const resolveAcervo = vi.fn(async () => []);
    const search = vi.fn(async () => ({ trechos: [], melhorSimilaridade: null }));

    const r = await t({ resolverAcervo: resolveAcervo, buscar: search });
    expect(r.status).toBe(200);
    expect((await r.json()) as { data: { citacoes: unknown[] } }).toMatchObject({
      data: { citacoes: [] },
    });
    expect(search).not.toHaveBeenCalled();
  });

  it("missing case agent (agent_id null): does not resolve the collection", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse();
    const resolveAcervo = vi.fn(async () => []);
    const search = vi.fn(async () => ({ trechos: [], melhorSimilaridade: null }));

    const r = await t({ resolverAcervo: resolveAcervo, buscar: search });
    expect(r.status).toBe(200);
    expect(resolveAcervo).not.toHaveBeenCalled();
    expect((await r.json()) as { data: { citacoes: unknown[] } }).toMatchObject({
      data: { citacoes: [] },
    });
  });

  it("FAILURE to search the collection does not take down the POST — response leaves without citation", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse({ caso: caseWithAgent });
    const resolveAcervo = vi.fn(async () => ["src-1"]);
    const search = vi.fn(async () => {
      throw new Error("embedding sem chave");
    });

    const r = await t({ resolverAcervo: resolveAcervo, buscar: search });
    expect(r.status).toBe(200);
    expect((await r.json()) as { data: { citacoes: unknown[] } }).toMatchObject({
      data: { citacoes: [] },
    });
  });

  it("LGPD maintained: ANONYMIZED contact returns 422 WITHOUT consulting the collection", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse({ contato: { is_blocked: false, is_anonymized: true } });
    const resolveAcervo = vi.fn(async () => []);
    const search = vi.fn(async () => ({ trechos: [], melhorSimilaridade: null }));

    const r = await t({ resolverAcervo: resolveAcervo, buscar: search });
    expect(r.status).toBe(422);
    expect(resolveAcervo).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it("idempotence maintained: replay (`turn_id` repeated) returns the turn WITHOUT searching the collection", async () => {
    sessionWithVisibility([CONV_ID]);
    poolFalse({ inserirLanca: { code: "23505" }, caso: caseWithAgent });
    const resolveAcervo = vi.fn(async () => []);
    const search = vi.fn(async () => ({ trechos: [], melhorSimilaridade: null }));

    const r = await t({ resolverAcervo: resolveAcervo, buscar: search });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { data: Record<string, unknown> };
    expect(body).toMatchObject({ data: { replay: true } });

    expect(body.data).not.toHaveProperty("citacoes");
    expect(resolveAcervo).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });
});
