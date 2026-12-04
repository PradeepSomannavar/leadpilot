import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpcAdmin: [] as Array<{ fn: string; args: Record<string, unknown> }>,
}));

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
  hashEmail: (e: string) => e,
}));
vi.mock("@/lib/atendimento/origem", () => ({
  observeServiceOrigin: vi.fn(async () => null),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      h.rpcAdmin.push({ fn, args });
      return { data: null, error: null };
    },
  })),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));
vi.mock("@/lib/mcp/conferencia-de-campos", () => ({
  conferirCamposPersonalizados: vi.fn(async (ctxLocal: unknown, target: unknown, fieldsLocal: unknown) => ({
    custom_fields: fieldsLocal,
    recusados: [],
  })),
}));

import { createLeadHandler, updateLeadHandler } from "@/app/api/v1/leads/_handler";
import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { MENSAGEM_DE_FORA_DA_LISTA } from "@/lib/leads/opcao-do-campo-no-servidor";
import { crmCreateLead, crmUpdateLead } from "@/lib/mcp/tools/leads";

const ORG = "22222222-2222-4222-8222-222222222222";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const STAGE = "55555555-5555-4555-8555-555555555555";
const USER = "11111111-1111-4111-8111-111111111111";

const FIELD_STATE = {
  key: "estado",
  label: "Status",
  type: "select",
  options: [
    { value: "sp", label: "São Paulo", aliases: ["SP", "Sampa"] },
    { value: "mg", label: "Minas Gerais" },
  ],
};

const FIELD_INTERESSES = {
  key: "interesses",
  label: "Interesses",
  type: "multiselect",
  options: [
    { value: "casa", label: "Casa" },
    { value: "apto", label: "Apartamento" },
  ],
};


const FIELD_FREE = { key: "estado", label: "Status", type: "select" };

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-1",
  idioma: "en",
};


const HOW_CAPTURE = {
  exigirCamposDaEtapa: false,
  exigirPadraoDoCampo: false,
  manterForaDaLista: true,
};

const CREATE = {
  pipeline_id: PIPELINE,
  stage_id: STAGE,
  title: "Aluguel em São Paulo",
  tags: [],
  source: "manual",
};



function database(fields: unknown[], options: { gravados?: Record<string, unknown> } = {}) {
  const inserts: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const recorded: Record<string, unknown> = {
    id: "lead-1",
    organization_id: ORG,
    pipeline_id: PIPELINE,
    stage_id: STAGE,
    title: "Rent",
    tags: [],
    custom_fields: (options.gravados ?? {}) as Record<string, unknown>,
    updated_at: "2026-10-27T12:00:00.000Z",
    contact_id: null,
  };

  const from = (table: string) => {
    let write: Record<string, unknown> | null = null;
    const q: Record<string, unknown> = {};
    const same = () => q;
    for (const name of ["select", "eq", "neq", "is", "order", "limit"]) q[name] = same;
    q.insert = (row: Record<string, unknown>) => {
      write = row;
      inserts.push(row);
      return q;
    };
    q.update = (row: Record<string, unknown>) => {
      write = row;
      updates.push(row);
      return q;
    };
    const row = () => {
      if (table !== "crm_leads") return null;
      if (!write) return { ...recorded };
      return { ...recorded, ...write };
    };
    q.maybeSingle = async () => {
      if (table === "crm_stages")
        return { data: { id: STAGE, pipeline_id: PIPELINE, organization_id: ORG }, error: null };
      if (table === "crm_pipelines") return { data: { settings: { fields } }, error: null };
      if (table === "organizations")
        return { data: { currency: "BRL", settings: { currency: "BRL" } }, error: null };
      return { data: row(), error: null };
    };
    q.single = async () => ({
      data:
        table === "crm_leads"
          ? { ...(write ?? {}), id: "lead-1", pipeline_id: PIPELINE, stage_id: STAGE, title: "Rent" }
          : null,
      error: null,
    });
    q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve({ data: null, error: null }).then(ok, bad);
    return q;
  };

  const customer = {
    from,
    rpc: async () => ({ data: null, error: null }),
  } as unknown as never;

  return { cliente: customer, inserts, updates };
}

async function refusal(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, "a escrita deveria ter sido recusada").toBeInstanceOf(ApiError);
  return error as ApiError;
}

const notes = () => h.rpcAdmin.filter((r) => r.fn === "fn_lead_anotar_campos");


function ctxMcp(customer: unknown) {
  return {
    organizationId: ORG,
    role: "manager",
    actor: { type: "agent", id: USER },
    apiTokenId: "token-1",
    requestId: "req-mcp",
    supabase: customer,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.rpcAdmin.length = 0;
});



describe("REST API (POST /api/v1/leads) — the option matches and writes the `value`", () => {
  it("the three spellings of São Paulo arrive at the database as `sp`", async () => {
    const { cliente: customer, inserts } = database([FIELD_STATE]);

    for (const entry of ["sao paulo", "SÃO PAULO", "SP"]) {
      await createLeadHandler(customer, ctx, {
        ...(CREATE as object),
        custom_fields: { estado: entry },
      } as never);
    }

    expect(inserts.map((l) => (l as { custom_fields?: unknown }).custom_fields)).toEqual([
      { estado: "sp" },
      { estado: "sp" },
      { estado: "sp" },
    ]);
  });

  it("multiselect with comma becomes the LIST of options", async () => {
    const { cliente: customer, inserts } = database([FIELD_INTERESSES]);

    await createLeadHandler(customer, ctx, {
      ...(CREATE as object),
      custom_fields: { interesses: "casa, apartamento" },
    } as never);

    expect(inserts[0]).toMatchObject({ custom_fields: { interesses: ["casa", "apto"] } });
  });

  it("value outside the list: 422 `custom_field_value_not_in_list` and NOTHING is written", async () => {
    const { cliente: customer, inserts } = database([FIELD_STATE]);

    const error = await refusal(
      createLeadHandler(customer, ctx, {
        ...(CREATE as object),
        custom_fields: { estado: "Bahia" },
      } as never),
    );

    expect(error.status).toBe(422);
    expect(error.code).toBe("custom_field_value_not_in_list");
    expect(error.details).toEqual({
      recusas: [{ campo: "estado", motivo: "fora_da_lista", valor: "Bahia" }],
    });


    expect(error.message).toContain(MENSAGEM_DE_FORA_DA_LISTA);
    expect(error.message).toContain('"estado"');
    expect(error.message).toContain('"Bahia"');
    expect(inserts, "nada foi gravado torto").toHaveLength(0);
  });


  it("CONTROL: field `select` WITHOUT registered options continues recording as it came", async () => {
    const { cliente: customer, inserts } = database([FIELD_FREE]);

    await createLeadHandler(customer, ctx, {
      ...(CREATE as object),
      custom_fields: { estado: "Bahia" },
    } as never);

    expect(inserts[0]).toMatchObject({ custom_fields: { estado: "Bahia" } });
  });

  it("CONTROL: type that does not store an option (`text`) passes byte by byte", async () => {
    const { cliente: customer, inserts } = database([{ key: "estado", label: "Status", type: "text" }]);

    await createLeadHandler(customer, ctx, {
      ...(CREATE as object),
      custom_fields: { estado: "sao paulo" },
    } as never);

    expect(inserts[0]).toMatchObject({ custom_fields: { estado: "sao paulo" } });
  });
});



describe("MCP (crm_create_lead / crm_update_lead) — same handlers, same ruler", () => {
  it("crm_create_lead writes the `value` of the option", async () => {
    const { cliente: customer, inserts } = database([FIELD_STATE]);

    await crmCreateLead.handler(
      {
        pipeline_id: PIPELINE,
        stage_id: STAGE,
        title: "Aluguel em Minas",
        custom_fields: { estado: "minas gerais" },
      } as never,
      ctxMcp(customer),
    );

    expect(inserts[0]).toMatchObject({ custom_fields: { estado: "mg" } });
  });

  it("crm_update_lead sends `value` in atomic merge", async () => {
    const { cliente: customer } = database([FIELD_STATE]);

    await crmUpdateLead.handler(
      { lead_id: "11111111-2222-4333-8444-555555555555", custom_fields: { estado: "São Paulo" } } as never,
      ctxMcp(customer),
    );

    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toMatchObject({ args: { p_campos: { estado: "sp" } } });
  });

  it("crm_update_lead rejects what doesn't match, and the merge doesn't run", async () => {
    const { cliente: customer } = database([FIELD_STATE]);

    const error = await refusal(
      crmUpdateLead.handler(
        { lead_id: "11111111-2222-4333-8444-555555555555", custom_fields: { estado: "Bahia" } } as never,
        ctxMcp(customer),
      ),
    );

    expect(error.status).toBe(422);
    expect(error.code).toBe("custom_field_value_not_in_list");
    expect(notes()).toHaveLength(0);
  });
});



describe("capture via webhook — with the options that ROTA provides", () => {
  it("'sao paulo' becomes `sp` even without requiring a pattern or step fields", async () => {
    const { cliente: customer, inserts } = database([FIELD_STATE]);

    await createLeadHandler(
      customer,
      ctx,
      { ...(CREATE as object), custom_fields: { estado: "sao paulo" } } as never,
      HOW_CAPTURE,
    );

    expect(inserts[0]).toMatchObject({ custom_fields: { estado: "sp" } });
  });

  it("multiselect form with comma becomes the list of `value`", async () => {
    const { cliente: customer, inserts } = database([FIELD_INTERESSES]);

    await createLeadHandler(
      customer,
      ctx,
      { ...(CREATE as object), custom_fields: { interesses: "casa, apartamento" } } as never,
      HOW_CAPTURE,
    );

    expect(inserts[0]).toMatchObject({ custom_fields: { interesses: ["casa", "apto"] } });
  });

  it("off the list: the lead is BORN with the raw text (refusing would lose the lead)", async () => {
    const { cliente: customer, inserts } = database([FIELD_STATE]);

    const lead = await createLeadHandler(
      customer,
      ctx,
      { ...(CREATE as object), custom_fields: { estado: "Bahia" } } as never,
      HOW_CAPTURE,
    );

    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ custom_fields: { estado: "Bahia" } });
    expect(lead.id).toBe("lead-1");
  });

  it("updating the card (resending/adopting) is also not blocked by the list", async () => {
    const { cliente: customer } = database([FIELD_STATE]);

    await updateLeadHandler(
      customer,
      ctx,
      "lead-1",
      { custom_fields: { estado: "Bahia" } },
      { manterForaDaLista: true },
    );

    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toMatchObject({ args: { p_campos: { estado: "Bahia" } } });
  });

  it("WITHOUT the option, the SAME value is rejected — the exception is the capture, not the ruler", async () => {
    const { cliente: customer } = database([FIELD_STATE]);

    const error = await refusal(
      updateLeadHandler(customer, ctx, "lead-1", { custom_fields: { estado: "Bahia" } }),
    );

    expect(error.code).toBe("custom_field_value_not_in_list");
    expect(notes()).toHaveLength(0);
  });
});



describe("PATCH /api/v1/leads/{id} — the diff against what is recorded", () => {
  it("the `value` that house arrives at the merge", async () => {
    const { cliente: customer } = database([FIELD_STATE]);

    await updateLeadHandler(customer, ctx, "lead-1", { custom_fields: { estado: "minas gerais" } });

    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toMatchObject({ args: { p_campos: { estado: "mg" } } });
  });

  it("crooked value ALREADY recorded and UNCHANGED does not bar the editing of another field", async () => {


    const { cliente: customer, updates } = database([FIELD_STATE], { gravados: { estado: "sao paulo" } });

    await updateLeadHandler(customer, ctx, "lead-1", {
      title: "Novo título",
      custom_fields: { estado: "sao paulo" },
    });

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ title: "Novo título" });
  });
});
