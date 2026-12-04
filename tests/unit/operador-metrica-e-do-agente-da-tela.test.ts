import { beforeEach, describe, expect, it, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";
import { registrarDesfecho } from "@/lib/agent-engine/agent/operator-turn";

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "admin" },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { GET } from "@/app/api/v1/ai/operator-metrics/route";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_ORG = "bbbbbbbb-0000-4000-8000-000000000001";
const AGENT = "aaaaaaaa-0000-4000-8000-00000000000a";
const AGENT_B = "aaaaaaaa-0000-4000-8000-00000000000b";
const AGENT_OF_OTHER_ORG = "bbbbbbbb-0000-4000-8000-00000000000c";

type Row = Record<string, unknown>;

const AGENTS: Row[] = [
  { id: AGENT, organization_id: ORG },
  { id: AGENT_B, organization_id: ORG },
  { id: AGENT_OF_OTHER_ORG, organization_id: OTHER_ORG },
];


function shift(agent: string, extra: Record<string, unknown> = {}): Row {
  return {
    id: `${agent}-${Math.random()}`,
    organization_id: ORG,
    event_type: "agent.operator_turn",
    created_at: new Date().toISOString(),
    payload: {
      desfecho: "agiu",
      agent_id: agent,
      ferramentas_chamadas: [] as string[],
      promessas_declaradas: 0,
      promessa_assumida_por: null,
      promessa_sem_dono_porque: null,
      ...extra,
    },
  };
}


function functionvalueOfnativecode(row: Row, path: string): string | null {
  const parts = path.split(/->>?/).filter((p) => p.length > 0);
  let current: unknown = row[parts[0]!];
  for (const part of parts.slice(1)) {
    if (current === undefined || current === null) return null;
    const key = /^\d+$/.test(part) ? Number(part) : part;
    current = (current as Record<string | number, unknown>)[key];
  }
  if (current === undefined || current === null) return null;
  return typeof current === "object" ? JSON.stringify(current) : String(current);
}

type Filter = (l: Row) => boolean;


function doDb(events: Row[]) {
  const from = (table: string) => {
    const filters: Filter[] = [];
    const matched = () =>
      (table === "event_log" ? events : table === "ai_agents" ? AGENTS : []).filter((l) =>
        filters.every((f) => f(l)),
      );
    const chain = {
      select: () => chain,
      eq: (col: string, val: unknown) => {
        filters.push((l) => functionvalueOfnativecode(l, col) === String(val));
        return chain;
      },
      gte: (col: string, val: unknown) => {
        filters.push((l) => {
          const v = functionvalueOfnativecode(l, col);
          return v !== null && v >= String(val);
        });
        return chain;
      },
      not: (col: string, op: string, val: unknown) => {
        filters.push((l) => {
          const v = functionvalueOfnativecode(l, col);
          if (op === "is" && val === null) return v !== null;
          if (op === "eq") return v !== null && v !== String(val);
          throw new Error(`operador não suportado no dublê: not(${col}, ${op})`);
        });
        return chain;
      },
      maybeSingle: async () => ({ data: matched()[0] ?? null, error: null }),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve({ count: matched().length, error: null }).then(response),
    };
    return chain;
  };
  return { from };
}

async function ask(events: Row[], query: string) {
  vi.mocked(createClient).mockResolvedValue(doDb(events) as never);
  const resp = await GET(new Request(`http://localhost/api/v1/ai/operator-metrics${query}`));
  const body = (await resp.json()) as {
    data?: { turnos: number; agiu: number; quisAgirENaoPode: number };
    error?: { code: string };
  };
  return { status: resp.status, corpo: body };
}

async function measure(events: Row[], agent: string) {
  const { status, corpo: body } = await ask(events, `?agent_id=${agent}`);
  expect(status, "a rota precisa responder 200 para um gerente").toBe(200);
  return body.data!;
}

beforeEach(() => vi.mocked(createClient).mockReset());

describe("the return of the Operator role belongs to the agent that the screen shows (invariant 7)", () => {
  it("ANOTHER agent's shifts are not included in the open agent's count", async () => {
    const rows = [shift(AGENT), shift(AGENT), shift(AGENT_B), shift(AGENT_B), shift(AGENT_B)];
    const m = await measure(rows, AGENT);
    expect(m.turnos, "a contagem somou turnos de outro agente").toBe(2);
  });

  it("'wanted to act but couldn't' is from the open agent — it's the number that tells you to change HIS configuration", async () => {
    const withoutHand = { promessas_declaradas: 1, promessa_sem_dono_porque: "operador_sem_ferramentas" };
    const rows = [shift(AGENT), shift(AGENT_B, withoutHand), shift(AGENT_B, withoutHand)];
    const m = await measure(rows, AGENT);
    expect(m.quisAgirENaoPode, "contou falta de capacidade de outro agente").toBe(0);
  });

  it("'if he stops acting, someone will see' — A standing still with B working shows A standing still", async () => {
    const agiu = { ferramentas_chamadas: ["crm_schedule_followup"] };
    const rows = [shift(AGENT), shift(AGENT_B, agiu), shift(AGENT_B, agiu)];
    const m = await measure(rows, AGENT);
    expect(m.turnos).toBe(1);
    expect(m.agiu, "creditou a A a ação de outro agente").toBe(0);
  });

  it("without `agent_id` the route continues returning the organization aggregate", async () => {
    const { status, corpo: body } = await ask([shift(AGENT), shift(AGENT_B)], "");
    expect(status).toBe(200);
    expect(body.data!.turnos).toBe(2);
  });
});

describe("the requested agent must be from the session organization", () => {
  it("agent from ANOTHER organization responds 404, not 'zero shifts'", async () => {
    const { status, corpo: body } = await ask([shift(AGENT)], `?agent_id=${AGENT_OF_OTHER_ORG}`);
    expect(status).toBe(404);
    expect(body.error?.code).toBe("not_found");
  });

  it("id that is not uuid is refused before reaching the bank", async () => {
    const { status } = await ask([], "?agent_id=nao-e-uuid");
    expect(status).toBe(422);
    expect(vi.mocked(createClient)).not.toHaveBeenCalled();
  });
});

describe("round trip: what the ISSUER records is what the READER filters", () => {

  async function writeByEmissor(agent: string): Promise<Row> {
    const inserts: unknown[][] = [];
    const pool = { query: vi.fn(async (sql: string, params: unknown[]) => void inserts.push(params)) };
    const log = { info: vi.fn(), warn: vi.fn() };
    await registrarDesfecho(
      pool as never,
      {
        tenantId: ORG,
        leadId: "lead-1",
        jobId: "job-1",
        originJobId: "job-0",
        conversationId: "conv-1",
        agentId: agent,
        desfecho: { tipo: "agiu", ferramentas: 1 },
        promessasDeclaradas: 0,
        dono: null,
        ferramentasChamadas: ["crm_update_lead"],
        houveCheckpoint: null,
      },
      log,
    );
    expect(log.warn, "o insert do desfecho falhou no dublê").not.toHaveBeenCalled();
    expect(inserts).toHaveLength(1);
    const [organizationId, , payload] = inserts[0]!;
    return {
      id: "emitida",
      organization_id: organizationId,
      event_type: "agent.operator_turn",
      created_at: new Date().toISOString(),
      payload: JSON.parse(payload as string),
    };
  }

  it("shift recorded by the Operator for A appears on A's panel — not B's", async () => {


    const row = await writeByEmissor(AGENT);
    const ofValue = await measure([row], AGENT);
    expect(ofValue.turnos, "o filtro por agente não casa a chave que o Operador grava").toBe(1);
    expect(ofValue.agiu).toBe(1);
    const ofB = await measure([row], AGENT_B);
    expect(ofB.turnos).toBe(0);
  });
});
