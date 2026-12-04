// @vitest-environment node






























import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ error: null }) }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/atendimento/origem", () => ({ observeServiceOrigin: async () => "humano" }));

import { recusaDeCamposObrigatorios } from "@/lib/leads/campos-exigidos";
import { transfereParaOFunil } from "@/lib/leads/transfere-para-o-funil";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PIPELINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PIPELINE_B = "11111111-1111-4111-8111-111111111111";
const STAGE_DESTINATION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const STAGE_LOSS = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const LEAD_ORIGIN = "99999999-9999-4999-8999-999999999999";
const LEAD_NEW = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const REASON = "Levado para outro funil pela automação";


const ORIGIN_EXIGENTE_TO_LOSE = {
  fields: [
    { key: "concorrente", label: "Concorrente", type: "text", obrigatorio_em: { ao_perder: true } },
  ],
};


const ORIGIN_EXIGENTE_IN_STAGE = {
  fields: [
    {
      key: "concorrente",
      label: "Concorrente",
      type: "text",
      obrigatorio_em: { etapas: [STAGE_LOSS] },
    },
  ],
};


const ORIGIN_WITHOUT_EXIGENCIA = {
  fields: [{ key: "concorrente", label: "Concorrente", type: "text" }],
};


const MISSING = [{ chave: "concorrente", rotulo: "Concorrente", tipo: "text" as const }];

const ctx = {
  organization_id: ORG,
  actor: { type: "user" as const, id: "user-1" },
  requestId: "req-1",
};


function origin(custom_fields: Record<string, unknown> = {}) {
  return {
    id: LEAD_ORIGIN,
    pipeline_id: PIPELINE,
    status: "open",
    title: "Negócio no funil A",
    description: null,
    contact_id: null,
    value_cents: null,
    currency: "BRL",
    owner_user_id: null,
    owner_agent_id: null,
    expected_close_date: null,
    tags: [],
    source: "manual",
    custom_fields,
    source_metadata: {},
    stage_id: STAGE_LOSS,
    organization_id: ORG,
  };
}

type Answer = { data: unknown; error: { message: string } | null };
type Query = {
  tabela: string;
  metodo: string;
  ordem: number;
  selecao: string;
  eqs: [string, unknown][];
};

function supabaseFake(
  settingsOfOrigin: unknown,
  customFieldsOfOrigin: Record<string, unknown> = {},
): { cliente: never; escritas: { tabela: string; metodo: string; linha: Record<string, unknown> }[] } {
  const orders: Record<string, number> = {};
  const writes: { tabela: string; metodo: string; linha: Record<string, unknown> }[] = [];

  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    const chain = () => q;
    let selection = "";
    const eqs: [string, unknown][] = [];
    for (const name of ["neq", "is", "order", "limit"]) q[name] = chain;
    q.eq = (column: string, value: unknown) => {
      eqs.push([column, value]);
      return q;
    };
    q.select = (cols: string) => {
      selection = String(cols ?? "");
      return q;
    };
    q.insert = (row: Record<string, unknown>) => {
      writes.push({ tabela: table, metodo: "insert", linha: row });
      return q;
    };
    q.update = (row: Record<string, unknown>) => {
      writes.push({ tabela: table, metodo: "update", linha: row });
      return q;
    };
    const next = (metodo: string): Answer => {
      const key = `${table}:${metodo}`;
      orders[key] = (orders[key] ?? 0) + 1;
      return responde(
        { tabela: table, metodo, ordem: orders[key], selecao: selection, eqs },
        settingsOfOrigin,
        customFieldsOfOrigin,
      );
    };
    q.maybeSingle = async () => next("maybeSingle");
    q.single = async () => {
      const r = next("single");
      return r.data === null && r.error === null
        ? { data: { ...(writes.at(-1)?.linha ?? {}), id: LEAD_NEW }, error: null }
        : r;
    };


    q.then = (ok: (v: Answer) => void) => {
      ok(next("lista"));
    };
    return q;
  };

  return { cliente: { from } as never, escritas: writes };
}

function responde(
  c: Query,
  settingsOfOrigin: unknown,
  customFieldsOfOrigin: Record<string, unknown>,
): Answer {

  if (c.tabela === "crm_stages" && c.metodo === "lista") {
    return {
      data: [
        {
          id: STAGE_DESTINATION,
          pipeline_id: PIPELINE_B,
          position: 1000,
          is_won: false,
          is_lost: false,
          is_archived: false,
        },
      ],
      error: null,
    };
  }
  if (c.tabela === "crm_stages" && c.metodo === "maybeSingle") {
    if (c.selecao === "id") return { data: { id: STAGE_LOSS }, error: null };
    if (c.selecao === "id, name") {
      return { data: { id: STAGE_LOSS, name: "Lost" }, error: null };
    }
    if (c.selecao === "id, pipeline_id, organization_id") {
      return {
        data: { id: STAGE_DESTINATION, pipeline_id: PIPELINE_B, organization_id: ORG },
        error: null,
      };
    }
    return { data: null, error: null };
  }
  if (c.tabela === "crm_pipelines" && c.metodo === "maybeSingle") {
    const ofOrigin = c.eqs.some(([column, value]) => column === "id" && value === PIPELINE);
    return { data: { settings: ofOrigin ? settingsOfOrigin : ORIGIN_WITHOUT_EXIGENCIA }, error: null };
  }
  if (c.tabela === "crm_leads" && c.metodo === "maybeSingle") {

    if (c.selecao === "position_in_stage") return { data: { position_in_stage: 500 }, error: null };
    return { data: origin(customFieldsOfOrigin), error: null };
  }
  if (c.tabela === "organizations" && c.metodo === "maybeSingle") {
    return { data: { currency: "BRL" }, error: null };
  }
  return { data: null, error: null };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("transfereParaOFunil — Origin LOSS Ruler Asks Before Clone (#2303)", () => {
  it("source that requires `ao_perder` without the field: 422 of the ruler and NOTHING is written", async () => {
    const { cliente: customer, escritas: writes } = supabaseFake(ORIGIN_EXIGENTE_TO_LOSE);

    const error = await transfereParaOFunil(
      customer,
      ORG,
      ctx,
      origin(),
      PIPELINE_B,
      STAGE_DESTINATION,
      REASON,
    ).catch((e: unknown) => e);


    expect(error).toMatchObject({
      name: "ApiError",
      status: 422,
      code: "required_fields_missing",
      details: { faltando: MISSING },
    });
    expect((error as Error).message).toBe(recusaDeCamposObrigatorios(MISSING, undefined).mensagem);

    expect(writes).toHaveLength(0);
  });

  it("source that requires the loss STEP without the field: 422 and NOTHING is written", async () => {
    const { cliente: customer, escritas: writes } = supabaseFake(ORIGIN_EXIGENTE_IN_STAGE);

    const error = await transfereParaOFunil(
      customer,
      ORG,
      ctx,
      origin(),
      PIPELINE_B,
      STAGE_DESTINATION,
      REASON,
    ).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 422, code: "required_fields_missing" });
    expect(writes).toHaveLength(0);
  });

  it("the SAME demanding origin, with the field FILLED in the origin: transfer", async () => {
    const { cliente: customer, escritas: writes } = supabaseFake(ORIGIN_EXIGENTE_TO_LOSE, { concorrente: "ACME" });

    const r = await transfereParaOFunil(
      customer,
      ORG,
      ctx,
      origin({ concorrente: "ACME" }),
      PIPELINE_B,
      STAGE_DESTINATION,
      REASON,
    );

    expect(r.ok).toBe(true);
    const created = writes.filter((e) => e.tabela === "crm_leads" && e.metodo === "insert");
    expect(created).toHaveLength(1);
    expect(created[0]!.linha).toMatchObject({
      pipeline_id: PIPELINE_B,
      stage_id: STAGE_DESTINATION,
      status: "open",
    });
    const closed = writes.filter((e) => e.tabela === "crm_leads" && e.metodo === "update");
    expect(closed).toHaveLength(1);
    expect(closed[0]!.linha).toMatchObject({
      stage_id: STAGE_LOSS,
      lost_reason: "moved_to_another_pipeline",
    });
  });

  it("source funnel SEM `obrigatorio_em`: transfers as before — opt-in", async () => {
    const { cliente: customer, escritas: writes } = supabaseFake(ORIGIN_WITHOUT_EXIGENCIA);

    const r = await transfereParaOFunil(
      customer,
      ORG,
      ctx,
      origin(),
      PIPELINE_B,
      STAGE_DESTINATION,
      REASON,
    );

    expect(r.ok).toBe(true);
    expect(writes.filter((e) => e.tabela === "crm_leads")).toHaveLength(2);
  });
});
