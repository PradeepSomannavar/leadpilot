import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { enqueueJob } from "@/lib/agent-engine/queue/queue";
import { performHumanHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { avisarLeadDoCrm } from "@/lib/ai/handoff/aviso-ao-lead";
import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));


vi.mock("@/lib/agent-engine/queue/queue", () => ({ enqueueJob: vi.fn(async () => undefined) }));
vi.mock("@/lib/agent-engine/agent/human-handoff", () => ({
  performHumanHandoff: vi.fn(async () => undefined),
}));
vi.mock("@/lib/ai/handoff/aviso-ao-lead", () => ({ avisarLeadDoCrm: vi.fn(async () => null) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CASE_ID = "33333333-3333-4333-8333-333333333333";
const NOTE = "o cliente comprou em outra loja";

function session(effectiveRole: Role) {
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

type Call = { sql: string; params: unknown[] };

function makePoolStub(opts: { status?: string | null; encerrou?: boolean } = {}) {
  const calls: Call[] = [];
  const status = opts.status === undefined ? "awaiting_human" : opts.status;
  const closed = opts.encerrou ?? true;

  const responder = (sql: string) => {
    if (sql.includes("select status from agent_cases")) {
      return { rows: status === null ? [] : [{ status }], rowCount: status === null ? 0 : 1 };
    }


    if (sql.includes("insert into agent_case_events")) {
      return { rows: [], rowCount: closed ? 1 : 0 };
    }
    if (sql.includes("update agent_inbox_items")) {
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return responder(sql);
    }),
    release: vi.fn(),
  };
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return responder(sql);
    }),
    connect: vi.fn(async () => client),
    __client: client,
    __chamadas: calls,
  };
  return pool;
}

function closeReq(body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/v1/ai/cases/${CASE_ID}/close`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

async function importRoute() {
  return import("@/app/api/v1/ai/cases/[id]/close/route");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/ai/cases/:id/close — close without warning the client", () => {
  it("cancel the case, record the note in the event, resolve the bell and DO NOT queue anything", async () => {
    session("agent");
    const pool = makePoolStub({ status: "awaiting_human" });
    vi.mocked(getRequestPool).mockReturnValue(pool as unknown as ReturnType<typeof getRequestPool>);

    const { POST } = await importRoute();
    const response = await POST(closeReq({ note: NOTE }), { params: Promise.resolve({ id: CASE_ID }) });

    expect(response.status).toBe(200);
    const bodyLocal = (await response.json()) as { data: { status: string } };
    expect(bodyLocal.data.status).toBe("cancelled");



    const closing = pool.__chamadas.find((c) => c.sql.includes("insert into agent_case_events"));
    expect(closing, "a rota não gravou evento nenhum").toBeDefined();
    expect(closing!.sql).toContain("update agent_cases");
    expect(closing!.params).toContain("cancelled");


    expect(closing!.params).toContain(NOTE);


    expect(closing!.sql).toContain("actor_kind");
    expect(closing!.sql).toContain("'human'");
    expect(closing!.params).toContain(USER_ID);
    expect(closing!.params).toContain("cancelled");


    const sino = pool.__chamadas.find((c) => c.sql.includes("update agent_inbox_items"));
    expect(sino, "os avisos do sino do caso não foram resolvidos").toBeDefined();
    expect(sino!.sql).toContain("'resolved'");
    expect(sino!.params).toEqual([ORG_ID, CASE_ID]);


    expect(
      pool.__chamadas.filter((c) => c.sql.includes("job_queue")),
      "a ação enfileirou um job: o cliente seria avisado",
    ).toEqual([]);
    expect(enqueueJob).not.toHaveBeenCalled();
    expect(performHumanHandoff).not.toHaveBeenCalled();
    expect(avisarLeadDoCrm).not.toHaveBeenCalled();



    const commands = pool.__client.query.mock.calls.map(([sql]) => String(sql));
    expect(commands[0]).toBe("begin");
    expect(commands).toContain("commit");
    expect(commands).not.toContain("rollback");

    expect(
      vi
        .mocked(audit)
        .mock.calls.some(([e]) => e.action === "ai.case_closed_without_reply"),
    ).toBe(true);
  });

  it("no rating → 400 and NOTHING changes (not even open transaction)", async () => {
    session("agent");
    const pool = makePoolStub();
    vi.mocked(getRequestPool).mockReturnValue(pool as unknown as ReturnType<typeof getRequestPool>);

    const { POST } = await importRoute();
    const response = await POST(closeReq({}), { params: Promise.resolve({ id: CASE_ID }) });

    expect(response.status).toBe(400);
    expect(pool.query).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("blank note is also 400 (space is not a note)", async () => {
    session("agent");
    const pool = makePoolStub();
    vi.mocked(getRequestPool).mockReturnValue(pool as unknown as ReturnType<typeof getRequestPool>);

    const { POST } = await importRoute();
    const response = await POST(closeReq({ note: "   " }), { params: Promise.resolve({ id: CASE_ID }) });

    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("case that is NOT in awaiting_human → 409, without touching the bank", async () => {
    session("agent");
    const pool = makePoolStub({ status: "resolved" });
    vi.mocked(getRequestPool).mockReturnValue(pool as unknown as ReturnType<typeof getRequestPool>);

    const { POST } = await importRoute();
    const response = await POST(closeReq({ note: NOTE }), { params: Promise.resolve({ id: CASE_ID }) });

    expect(response.status).toBe(409);
    expect(pool.connect).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("case of another (or non-existent) org → 404", async () => {
    session("agent");
    const pool = makePoolStub({ status: null });
    vi.mocked(getRequestPool).mockReturnValue(pool as unknown as ReturnType<typeof getRequestPool>);

    const { POST } = await importRoute();
    const response = await POST(closeReq({ note: NOTE }), { params: Promise.resolve({ id: CASE_ID }) });

    expect(response.status).toBe(404);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("lost race (transition did not match) → 409 and rollback: nothing is half done", async () => {
    session("agent");
    const pool = makePoolStub({ status: "awaiting_human", encerrou: false });
    vi.mocked(getRequestPool).mockReturnValue(pool as unknown as ReturnType<typeof getRequestPool>);

    const { POST } = await importRoute();
    const response = await POST(closeReq({ note: NOTE }), { params: Promise.resolve({ id: CASE_ID }) });

    expect(response.status).toBe(409);
    const commands = pool.__client.query.mock.calls.map(([sql]) => String(sql));
    expect(commands).toContain("rollback");
    expect(commands).not.toContain("commit");

    expect(pool.__chamadas.some((c) => c.sql.includes("update agent_inbox_items"))).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });

  it("viewer is blocked (403) before any reading", async () => {
    session("viewer");
    const pool = makePoolStub();
    vi.mocked(getRequestPool).mockReturnValue(pool as unknown as ReturnType<typeof getRequestPool>);

    const { POST } = await importRoute();
    const response = await POST(closeReq({ note: NOTE }), { params: Promise.resolve({ id: CASE_ID }) });

    expect(response.status).toBe(403);
    expect(pool.query).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("refusal of impersonation custody reaches the client intact", async () => {
    session("agent");
    vi.mocked(requireSupportWrite).mockResolvedValueOnce(
      fail("forbidden", "Sessão de acompanhamento é somente leitura.", 403) as never,
    );
    const pool = makePoolStub();
    vi.mocked(getRequestPool).mockReturnValue(pool as unknown as ReturnType<typeof getRequestPool>);

    const { POST } = await importRoute();
    const response = await POST(closeReq({ note: NOTE }), { params: Promise.resolve({ id: CASE_ID }) });

    expect(response.status).toBe(403);
    expect(pool.query).not.toHaveBeenCalled();
  });
});
