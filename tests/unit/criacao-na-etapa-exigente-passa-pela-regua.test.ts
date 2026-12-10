// @vitest-environment node





























import { describe, expect, it, vi, beforeEach } from "vitest";
import { z } from "zod";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ error: null }) }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/customer-service/source", () => ({ observeServiceOrigin: async () => "humano" }));

import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { crmCreateLead } from "@/lib/mcp/tools/leads";
import { requiredFieldsRejection } from "@/lib/leads/fields-exigidos";
import { transferToPipeline } from "@/lib/leads/transfers-for-the-pipeline";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PIPELINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PIPELINE_B = "11111111-1111-4111-8111-111111111111";
const STAGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const STAGE_DESTINATION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const STAGE_LOSS = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const LEAD_ORIGIN = "99999999-9999-4999-8999-999999999999";
const LEAD_NEW = "ffffffff-ffff-4fff-8fff-ffffffffffff";


const EXIGENTE = pipelineThatRequires(STAGE);


const EXIGENTE_IN_DESTINATION = pipelineThatRequires(STAGE_DESTINATION);

function pipelineThatRequires(stage: string) {
  return {
    fields: [
      { key: "concorrente", label: "Concorrente", type: "text", obrigatorio_em: { etapas: [stage] } },
    ],
  };
}


const MISSING = [{ chave: "concorrente", rotulo: "Concorrente", tipo: "text" as const }];

const ctx = {
  organization_id: ORG,
  actor: { type: "user" as const, id: "user-1" },
  requestId: "req-1",
};

const payloadBase = {
  pipeline_id: PIPELINE,
  stage_id: STAGE,
  title: "Negócio criado direto",
  tags: [],
  source: "manual",
};

type Answer = { data: unknown; error: { message: string } | null };

function supabaseFake(responder: (table: string, metodo: string, order: number) => Answer) {
  const orders: Record<string, number> = {};
  const inserted: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];

  const next = (table: string, metodo: string): Answer => {
    const key = `${table}:${metodo}`;
    orders[key] = (orders[key] ?? 0) + 1;
    return responder(table, metodo, orders[key]);
  };

  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    const chain = () => q;
    for (const name of ["select", "eq", "neq", "is", "order", "limit"]) q[name] = chain;
    q.insert = (row: Record<string, unknown>) => {
      inserted.push(row);
      return q;
    };
    q.update = (row: Record<string, unknown>) => {
      updates.push(row);
      return q;
    };
    q.maybeSingle = async () => next(table, "maybeSingle");
    q.single = async () => {
      const r = next(table, "single");
      return r.data === null && r.error === null
        ? { data: { ...inserted.at(-1), id: LEAD_NEW }, error: null }
        : r;
    };
    q.then = (ok: (v: Answer) => void) => {
      ok(next(table, "lista"));
    };
    return q;
  };

  return { cliente: { from } as never, inseridos: inserted, atualizacoes: updates };
}


function creation(settings: unknown, errorOfSettings = false) {
  return supabaseFake((table, metodo) => {
    if (table === "crm_stages" && metodo === "maybeSingle") {
      return {
        data: { id: STAGE, pipeline_id: PIPELINE, organization_id: ORG },
        error: null,
      };
    }
    if (table === "crm_pipelines" && metodo === "maybeSingle") {
      return errorOfSettings
        ? { data: null, error: { message: "leitura indisponível" } }
        : { data: settings === undefined ? null : { settings }, error: null };
    }
    if (table === "organizations" && metodo === "maybeSingle") {
      return { data: { currency: "BRL" }, error: null };
    }
    return { data: null, error: null };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createLeadHandler — the stage at which the business is BORN", () => {
  it("refuses direct creation in the demanding stage without the field, with the SAME ruler error", async () => {
    const { cliente: customer, inseridos: inserted } = creation(EXIGENTE);

    const error = await createLeadHandler(customer, ctx, payloadBase).catch((e: unknown) => e);

    expect(error).toMatchObject({
      name: "ApiError",
      status: 422,
      code: "required_fields_missing",
      details: { faltando: MISSING },
    });

    expect((error as Error).message).toBe(
      requiredFieldsRejection(MISSING, undefined).mensagem,
    );

    expect(inserted).toHaveLength(0);
  });

  it("with the field filled in the body, the SAME creation passes", async () => {
    const { cliente: customer, inseridos: inserted } = creation(EXIGENTE);

    await createLeadHandler(customer, ctx, {
      ...payloadBase,
      custom_fields: { concorrente: "ACME" },
    });

    expect(inserted).toHaveLength(1);
  });

  it("sanitizes the reserved test without circumventing mandatory_em or removing common metadata", async () => {
    const metadata = {
      campanha: "outubro",
      meta_capi_lead_birth_v1: { ctwa_clid: "forjado" },
    };
    const withoutField = creation(EXIGENTE);
    await expect(createLeadHandler(withoutField.cliente, ctx, {
      ...payloadBase,
      source_metadata: metadata,
    })).rejects.toMatchObject({ code: "required_fields_missing" });
    expect(withoutField.inseridos).toHaveLength(0);

    const withField = creation(EXIGENTE);
    await createLeadHandler(withField.cliente, ctx, {
      ...payloadBase,
      custom_fields: { concorrente: "ACME" },
      source_metadata: metadata,
    });
    expect(withField.inseridos[0]?.source_metadata).toEqual({ campanha: "outubro" });
  });

  it("SEM funnel `obrigatorio_em`: create as before — rule remains opt-in", async () => {


    const { cliente: customer, inseridos: inserted } = creation({
      fields: [{ key: "concorrente", label: "Concorrente", type: "text", required: true }],
    });

    await createLeadHandler(customer, ctx, payloadBase);

    expect(inserted).toHaveLength(1);
  });

  it("funnel settings unreadable: fail-open, creates as before", async () => {
    const { cliente: customer, inseridos: inserted } = creation(undefined, true);

    await createLeadHandler(customer, ctx, payloadBase);

    expect(inserted).toHaveLength(1);
  });
});

describe("crm_create_lead (MCP) — same writer", () => {
  it("falls into the SAME refusal when the step asks for a field that the argument does not include", async () => {
    const { cliente: customer, inseridos: inserted } = creation(EXIGENTE);

    const error = await crmCreateLead
      .handler(
        { pipeline_id: PIPELINE, stage_id: STAGE, title: "Negócio aberto pelo agente" },
        {
          supabase: customer,
          organizationId: ORG,
          actor: { type: "user", id: "user-1" },
          requestId: "req-1",
        } as never,
      )
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 422, code: "required_fields_missing" });
    expect(inserted).toHaveLength(0);
  });

  it("with `custom_fields` in the argument, the SAME creation in the demanding step passes", async () => {
    const { cliente: customer, inseridos: inserted } = creation(EXIGENTE);

    const argument = z.object(crmCreateLead.inputSchema).parse({
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Negócio aberto pelo agente",
      custom_fields: { concorrente: "ACME" },
    });

    await crmCreateLead.handler(argument, {
      supabase: customer,
      organizationId: ORG,
      actor: { type: "user", id: "user-1" },
      requestId: "req-1",
    } as never);

    expect(inserted).toHaveLength(1);
  });
});

function transfer() {
  return supabaseFake((table, metodo, order) => {

    if (table === "crm_stages" && metodo === "lista" && order === 1) {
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

    if (table === "crm_stages" && metodo === "maybeSingle" && order === 1) {
      return { data: { id: STAGE_LOSS }, error: null };
    }

    if (table === "crm_stages" && metodo === "maybeSingle" && order === 2) {
      return {
        data: { id: STAGE_DESTINATION, pipeline_id: PIPELINE_B, organization_id: ORG },
        error: null,
      };
    }
    if (table === "crm_pipelines" && metodo === "maybeSingle") {
      return { data: { settings: EXIGENTE_IN_DESTINATION }, error: null };
    }
    if (table === "organizations" && metodo === "maybeSingle") {
      return { data: { currency: "BRL" }, error: null };
    }
    return { data: null, error: null };
  });
}

describe("transfereParaOFunil — changing the automation funnel (create_or_move_lead)", () => {
  it("refuses the clone at the demanding stage and does NOT close the source", async () => {
    const { cliente: customer, inseridos: inserted, atualizacoes: updates } = transfer();

    const origin = {
      id: LEAD_ORIGIN,
      pipeline_id: PIPELINE,
      status: "open",
      title: "Negócio no funil A",
      tags: [],
      custom_fields: {},
    };

    const error = await transferToPipeline(
      customer,
      ORG,
      ctx,
      origin,
      PIPELINE_B,
      STAGE_DESTINATION,
      "Levado para outro funil pela automação",
    ).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 422, code: "required_fields_missing" });

    expect(inserted).toHaveLength(0);

    expect(updates).toHaveLength(0);
  });
});

const ctxOfAutomation = {
  organization_id: ORG,
  actor: { type: "webhook_source" as const, id: "rule-1" },
  requestId: "req-1",
};

describe("automation actor `webhook_source` remains on the ruler (#2295)", () => {
  it("createLeadHandler with webhook_source actor refuses with 422", async () => {
    const { cliente: customer, inseridos: inserted } = creation(EXIGENTE);

    const error = await createLeadHandler(customer, ctxOfAutomation, payloadBase).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 422, code: "required_fields_missing" });
    expect(inserted).toHaveLength(0);
  });

  it("transfereParaOFunil with actor webhook_source refuses with 422 and does not close the origin", async () => {
    const { cliente: customer, inseridos: inserted, atualizacoes: updates } = transfer();

    const error = await transferToPipeline(
      customer,
      ORG,
      ctxOfAutomation,
      {
        id: LEAD_ORIGIN,
        pipeline_id: PIPELINE,
        status: "open",
        title: "Negócio no funil A",
        tags: [],
        custom_fields: {},
      },
      PIPELINE_B,
      STAGE_DESTINATION,
      "Levado para outro funil pela automação",
    ).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 422, code: "required_fields_missing" });
    expect(inserted).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });
});

describe("option `exigirCamposDaEtapa: false` — only capture passes (#2295)", () => {
  it("creates in the demanding stage without the field, as before", async () => {
    const { cliente: customer, inseridos: inserted } = creation(EXIGENTE);

    await createLeadHandler(
      customer,
      { ...ctxOfAutomation, actor: { type: "webhook_source" as const, id: "fonte-1" } },
      payloadBase,
      { exigirCamposDaEtapa: false },
    );

    expect(inserted).toHaveLength(1);
  });
});
