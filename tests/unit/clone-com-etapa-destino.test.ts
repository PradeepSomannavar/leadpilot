import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { encerraDemanda } from "@/lib/leads/encerramento";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));


vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));


vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: vi.fn() }));
vi.mock("@/lib/leads/encerramento", () => ({ encerraDemanda: vi.fn() }));

import { POST } from "@/app/api/v1/leads/[id]/clone/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const LEAD_NEW = "44444444-4444-4444-8444-444444444444";
const PIPELINE_ORIGIN = "55555555-5555-4555-8555-555555555555";
const PIPELINE_DESTINATION = "66666666-6666-4666-8666-666666666666";

const STAGE_GAIN = "77777777-7777-4777-8777-777777777777";

const STAGE_FIRST = "88888888-8888-4888-8888-888888888888";
const STAGE_SECOND = "99999999-9999-4999-8999-999999999999";

const STAGE_OF_OTHER_PIPELINE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STAGE_OF_LOSS_OF_ORIGIN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const STAGES_DO_DESTINATION = [
  {
    id: STAGE_GAIN,
    pipeline_id: PIPELINE_DESTINATION,
    position: 500,
    is_won: true,
    is_lost: false,
    is_archived: false,
  },
  {
    id: STAGE_FIRST,
    pipeline_id: PIPELINE_DESTINATION,
    position: 1000,
    is_won: false,
    is_lost: false,
    is_archived: false,
  },
  {
    id: STAGE_SECOND,
    pipeline_id: PIPELINE_DESTINATION,
    position: 2000,
    is_won: false,
    is_lost: false,
    is_archived: false,
  },
];


function origin() {
  return {
    id: LEAD,
    organization_id: ORG,
    pipeline_id: PIPELINE_ORIGIN,
    stage_id: STAGE_OF_LOSS_OF_ORIGIN,
    status: "open",
    title: "Negócio na prospecção",
    description: null,
    contact_id: null,
    value_cents: 150000,
    currency: "BRL",
    owner_user_id: USER,
    owner_agent_id: null,
    expected_close_date: null,
    tags: [],
    source: "manual",
    custom_fields: {},
    source_metadata: {},
    lost_reason: null,
    closed_at: null,
  };
}

interface Write {
  tabela: string;
  metodo: string;
  linha: Record<string, unknown>;
}

function customerFake(): { cliente: never; escritas: Write[] } {
  const writes: Write[] = [];
  const calls: Record<string, number> = {};

  const answer = (table: string, columns: string): { data: unknown; error: null } => {
    const key = `${table}:${columns}`;
    calls[key] = (calls[key] ?? 0) + 1;

    if (table === "crm_leads" && columns === "*") {
      return { data: origin(), error: null };
    }

    if (table === "crm_leads" && columns === "source_metadata") {
      return { data: { source_metadata: {} }, error: null };
    }
    if (table === "crm_pipelines" && columns === "id, name") {
      return { data: { id: PIPELINE_DESTINATION, name: "Sales" }, error: null };
    }
    if (table === "crm_pipelines" && columns === "settings, name") {
      return { data: { settings: {}, name: "Prospecting" }, error: null };
    }
    if (table === "crm_pipelines" && columns === "settings") {
      return { data: { settings: {} }, error: null };
    }
    if (table === "crm_stages" && columns.startsWith("id, pipeline_id")) {
      return { data: STAGES_DO_DESTINATION, error: null };
    }
    if (table === "crm_stages" && columns === "id") {
      return { data: { id: STAGE_OF_LOSS_OF_ORIGIN }, error: null };
    }
    return { data: null, error: null };
  };

  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    let columns = "";
    const chain = () => q;
    for (const name of ["eq", "neq", "is", "in", "order", "limit"]) q[name] = chain;
    q.select = (cols: string) => {
      columns = String(cols ?? "");
      return q;
    };
    q.update = (row: Record<string, unknown>) => {
      writes.push({ tabela: table, metodo: "update", linha: row });
      return q;
    };
    q.insert = (row: Record<string, unknown>) => {
      writes.push({ tabela: table, metodo: "insert", linha: row });
      return q;
    };
    q.maybeSingle = async () => answer(table, columns);
    q.single = async () => answer(table, columns);

    q.then = (ok: (v: { data: unknown; error: null }) => void) => ok(answer(table, columns));
    return q;
  };

  return { cliente: { from } as never, escritas: writes };
}

function order(body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD}/clone`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const ctx = { params: Promise.resolve({ id: LEAD }) };


function payloadOfCreation(served = 1): Record<string, unknown> {
  const call = vi.mocked(createLeadHandler).mock.calls[served - 1];
  expect(call).toBeTruthy();
  return call![2] as unknown as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  const { cliente: customer } = customerFake();
  vi.mocked(createClient).mockResolvedValue(customer);
  vi.mocked(createAdminClient).mockReturnValue(customer);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG },
  } as never);
  vi.mocked(createLeadHandler).mockImplementation((async (
    supabase: unknown,
    ctxLocal: unknown,
    payload: Record<string, unknown>,
  ) => ({
    id: LEAD_NEW,
    pipeline_id: payload.pipeline_id,
    stage_id: payload.stage_id,
  })) as never);
  vi.mocked(encerraDemanda).mockResolvedValue({ lead: { id: LEAD, status: "lost" } } as never);
});

describe("POST /clone with target step (#3643)", () => {
  it("CHOSEN step: the clone is born in it, and the answer is 201", async () => {
    const response = await POST(order({ pipeline_id: PIPELINE_DESTINATION, stage_id: STAGE_SECOND }), ctx);

    expect(response.status).toBe(201);
    expect(payloadOfCreation()).toMatchObject({
      pipeline_id: PIPELINE_DESTINATION,
      stage_id: STAGE_SECOND,
    });
  });

  it("NO stage: maintains the usual behavior — first stage OPEN (lowest position)", async () => {
    const response = await POST(order({ pipeline_id: PIPELINE_DESTINATION }), ctx);

    expect(response.status).toBe(201);

    expect(payloadOfCreation()).toMatchObject({
      pipeline_id: PIPELINE_DESTINATION,
      stage_id: STAGE_FIRST,
    });
  });

  it("OTHER funnel step: 422 `stage_pipeline_mismatch` on SERVER and nothing is recorded", async () => {
    const { cliente: customer, escritas: writes } = customerFake();
    vi.mocked(createClient).mockResolvedValue(customer);
    vi.mocked(createAdminClient).mockReturnValue(customer);

    const response = await POST(
      order({ pipeline_id: PIPELINE_DESTINATION, stage_id: STAGE_OF_OTHER_PIPELINE }),
      ctx,
    );
    const body = (await response.json()) as { error: { code: string; message: string } };

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("stage_pipeline_mismatch");
    expect(body.error.message).toBe("The stage doesn't belong to the destination pipeline.");
    expect(createLeadHandler).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("chosen CLOSE step: 422 `stage_destino_terminal` and nothing is recorded", async () => {
    const { cliente: customer, escritas: writes } = customerFake();
    vi.mocked(createClient).mockResolvedValue(customer);
    vi.mocked(createAdminClient).mockReturnValue(customer);

    const response = await POST(order({ pipeline_id: PIPELINE_DESTINATION, stage_id: STAGE_GAIN }), ctx);
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("stage_destino_terminal");
    expect(createLeadHandler).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });
});
