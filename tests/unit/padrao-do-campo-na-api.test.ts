import { beforeEach, describe, expect, it, vi } from "vitest";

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
    rpc: vi.fn(async () => ({ data: null, error: null })),
  })),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));

import { createContactHandler, patchContactHandler } from "@/app/api/v1/contacts/_handler";
import { createLeadHandler, updateLeadHandler } from "@/app/api/v1/leads/_handler";
import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import {
  MENSAGEM_DE_FORA_DO_PADRAO,
  MENSAGEM_DE_PADRAO_INVALIDO,
} from "@/lib/leads/padrao-do-campo";

const ORG = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const STAGE = "55555555-5555-4555-8555-555555555555";
const USER = "11111111-1111-4111-8111-111111111111";

/** The field from the issue example. */
const FIELD_IDADES = {
  key: "idades",
  label: "Idades das crianças",
  type: "text",
  padrao: "^\\d{1,2}(,\\d{1,2})*$",
  mensagem_padrao: "Use só números separados por vírgula, ex.: 2,9",
};

const FIELD_IDADES_CONTACT = { ...FIELD_IDADES, escopo: "contato" };

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-1",
  idioma: "en",
};


const FIELD_FREE = { key: "idades", label: "Idades das crianças", type: "text" };



function databaseOfContacts(
  fields: unknown[],
  options: { gravados?: Record<string, unknown>; outrosFunis?: unknown[][] } = {},
) {
  const inserts: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const existing = {
    id: CONTACT,
    organization_id: ORG,
    is_anonymized: false,
    tags: [] as string[],
    email: null,
    phone_number: null,
    name: "Ana",
    display_name: null,
    consent: {},
    custom_fields: (options.gravados ?? {}) as Record<string, unknown>,
  };

  const from = (table: string) => {
    let write: Record<string, unknown> | null = null;
    const c: Record<string, unknown> = {};
    const same = () => c;
    c.select = same;
    c.order = same;
    c.limit = same;
    c.eq = same;
    c.in = same;
    c.is = same;
    c.insert = (row: Record<string, unknown>) => {
      write = row;
      inserts.push(row);
      return c;
    };
    c.update = (row: Record<string, unknown>) => {
      write = row;
      updates.push(row);
      return c;
    };
    const row = () => (table === "contacts" ? { ...existing, ...(write ?? {}) } : null);
    c.single = async () => ({
      data: table === "contacts" ? { ...row(), id: "ct-novo" } : null,
      error: null,
    });
    c.maybeSingle = async () => ({ data: row(), error: null });
    c.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve({
        data:
          table === "crm_pipelines"
            ? [{ settings: { fields } }, ...(options.outrosFunis ?? []).map((f) => ({ settings: { fields: f } }))]
            : [],
        error: null,
      }).then(ok, bad);
    return c;
  };

  return {
    cliente: { from, rpc: async () => ({ data: null, error: null }) } as unknown as never,
    inserts,
    updates,
  };
}



function databaseOfLeads(
  fields: unknown[],
  options: { gravados?: Record<string, unknown> } = {},
) {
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
    updated_at: "2026-09-15T12:00:00.000Z",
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
      if (table === "crm_leads" && !write) return { ...recorded };
      return { ...recorded, ...(write ?? {}) };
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
          ? {
              ...(write ?? {}),
              id: "lead-1",
              pipeline_id: PIPELINE,
              stage_id: STAGE,
              title: "Rent",
            }
          : null,
      error: null,
    });
    q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve({ data: null, error: null }).then(ok, bad);
    return q;
  };

  return {
    cliente: {
      from,
      rpc: async () => ({ data: null, error: null }),
    } as unknown as never,
    inserts,
    updates,
  };
}

async function refusal(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, "a escrita deveria ter sido recusada").toBeInstanceOf(ApiError);
  return error as ApiError;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/contacts — non-standard value is not created", () => {
  it("refuses with 422, the phrase DO FIELD, and does not record anything", async () => {
    const { cliente: customer, inserts } = databaseOfContacts([FIELD_IDADES_CONTACT]);

    const error = await refusal(
      createContactHandler(customer, ctx, {
        name: "Ana",
        source: "manual",
        custom_fields: { idades: "dois" },
      }),
    );

    expect(error.status).toBe(422);
    expect(error.code).toBe("custom_field_pattern_mismatch");
    expect(error.message).toBe("Use só números separados por vírgula, ex.: 2,9");
    expect(error.details).toEqual({ recusas: [{ campo: "idades", motivo: "fora_do_padrao" }] });
    expect(inserts, "nada foi gravado torto").toHaveLength(0);
  });

  it("the value that goes through and reaches the bank intact", async () => {
    const { cliente: customer, inserts } = databaseOfContacts([FIELD_IDADES_CONTACT]);

    await createContactHandler(customer, ctx, {
      name: "Ana",
      source: "manual",
      custom_fields: { idades: "2,9" },
    });

    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ custom_fields: { idades: "2,9" } });
  });

  it("without `padrao` in the field, the free value continues recording — as usual", async () => {
    const { cliente: customer, inserts } = databaseOfContacts([FIELD_FREE]);

    await createContactHandler(customer, ctx, {
      name: "Ana",
      source: "manual",
      custom_fields: { idades: "dois e meio, com espaço" },
    });

    expect(inserts).toHaveLength(1);
  });

  it("invalid regex configured closes with readable 422 — not 500", async () => {
    const { cliente: customer, inserts } = databaseOfContacts([
      { ...FIELD_IDADES_CONTACT, padrao: "^\\d{1,2(" },
    ]);

    const error = await refusal(
      createContactHandler(customer, ctx, {
        name: "Ana",
        source: "manual",
        custom_fields: { idades: "2,9" },
      }),
    );

    expect(error.status).toBe(422);
    expect(error.code).toBe("custom_field_pattern_invalid");
    expect(error.message).toBe(MENSAGEM_DE_PADRAO_INVALIDO);
    expect(inserts).toHaveLength(0);
  });

});

describe("PATCH /api/v1/contacts/{id} — same ruler when editing", () => {
  it("rejects the non-standard value and the contact is not updated", async () => {
    const { cliente: customer, updates } = databaseOfContacts([FIELD_IDADES_CONTACT]);

    const error = await refusal(
      patchContactHandler(customer, ctx, CONTACT, { custom_fields: { idades: "123" } }),
    );

    expect(error.status).toBe(422);
    expect(error.message).toBe("Use só números separados por vírgula, ex.: 2,9");
    expect(updates, "nada foi atualizado").toHaveLength(0);
  });

  it("the value that matches updates, and standard SEM fields remain free", async () => {
    const { cliente: customer, updates } = databaseOfContacts([FIELD_IDADES_CONTACT, FIELD_FREE]);

    await patchContactHandler(customer, ctx, CONTACT, {
      custom_fields: { idades: "2,9", observacao: "escrevi o que quis" },
    });

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      custom_fields: { idades: "2,9", observacao: "escrevi o que quis" },
    });
  });
});

describe("POST /api/v1/leads — creation asks the same", () => {
  it("refuses non-standard value BEFORE the business is created", async () => {
    const { cliente: customer, inserts } = databaseOfLeads([FIELD_IDADES]);

    const error = await refusal(
      createLeadHandler(
        customer,
        { organization_id: ORG, actor: ctx.actor, requestId: "req-1", idioma: "en" },
        {
          pipeline_id: PIPELINE,
          stage_id: STAGE,
          title: "Rent",
          tags: [],
          source: "manual",
          custom_fields: { idades: "dois" },
        },
      ),
    );

    expect(error.status).toBe(422);
    expect(error.code).toBe("custom_field_pattern_mismatch");
    expect(error.message).toBe("Use só números separados por vírgula, ex.: 2,9");
    expect(inserts).toHaveLength(0);
  });

  it("the value that home creates the business as before", async () => {
    const { cliente: customer, inserts } = databaseOfLeads([FIELD_IDADES]);

    await createLeadHandler(
      customer,
      { organization_id: ORG, actor: ctx.actor, requestId: "req-1", idioma: "en" },
      {
        pipeline_id: PIPELINE,
        stage_id: STAGE,
        title: "Rent",
        tags: [],
        source: "manual",
        custom_fields: { idades: "2,9" },
      },
    );

    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ custom_fields: { idades: "2,9" } });
  });
});

describe("PATCH /api/v1/leads/{id} — editing too", () => {
  it("refuses non-standard values and does not change the fields", async () => {
    const { cliente: customer, updates } = databaseOfLeads([FIELD_IDADES]);

    const error = await refusal(
      updateLeadHandler(customer, ctx, "lead-1", { custom_fields: { idades: "abc" } }),
    );

    expect(error.status).toBe(422);
    expect(error.message).toBe("Use só números separados por vírgula, ex.: 2,9");
    expect(updates).toHaveLength(0);
  });

  it("without `padrao`, editing continues recording what the person typed", async () => {
    const { cliente: customer, updates } = databaseOfLeads([FIELD_FREE]);

    await updateLeadHandler(customer, ctx, "lead-1", {
      custom_fields: { idades: "livre mesmo" },
    });

    expect(updates).toHaveLength(1);
  });
});


const FIELD_HAS_CRIANCAS = { key: "tem_criancas", label: "Tem crianças", type: "text" };


const FIELD_IDADES_HIDDEN = {
  ...FIELD_IDADES_CONTACT,
  mostrar_quando: { campo: "tem_criancas", operador: "igual", valor: "sim" },
};

describe("PATCH /api/v1/contacts/{id} — judge only what changed (#2814)", () => {
  it("hidden field with invalid value SAVED does not stop changing the name", async () => {


    const { cliente: customer, updates } = databaseOfContacts([FIELD_HAS_CRIANCAS, FIELD_IDADES_HIDDEN], {
      gravados: { tem_criancas: "nao", idades: "dois" },
    });

    await patchContactHandler(customer, ctx, CONTACT, {
      name: "Ana Maria",
      custom_fields: { tem_criancas: "nao", idades: "dois" },
    });

    expect(updates, "a troca do nome tinha de passar").toHaveLength(1);
    expect(updates[0]).toMatchObject({ name: "Ana Maria" });
  });

  it("but the SAME field, when the value CHANGES out of default, remains 422", async () => {

    const { cliente: customer, updates } = databaseOfContacts([FIELD_HAS_CRIANCAS, FIELD_IDADES_HIDDEN], {
      gravados: { tem_criancas: "nao", idades: "2,9" },
    });

    const error = await refusal(
      patchContactHandler(customer, ctx, CONTACT, {
        custom_fields: { tem_criancas: "nao", idades: "dois" },
      }),
    );

    expect(error.status).toBe(422);
    expect(error.message).toBe("Use só números separados por vírgula, ex.: 2,9");
    expect(updates).toHaveLength(0);
  });

  it("editing via the contact list: the map that the screen has not even rendered does not refuse", async () => {
    const { cliente: customer, updates } = databaseOfContacts([FIELD_IDADES_CONTACT], {
      gravados: { idades: "dois" },
    });

    await patchContactHandler(customer, ctx, CONTACT, {
      name: "Ana Maria",
      custom_fields: { idades: "dois" },
    });

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ custom_fields: { idades: "dois" } });
  });
});

describe("PATCH /api/v1/leads/{id} — the dossier file sends the entire form", () => {
  it("untouched and non-standard field does not bar editing", async () => {
    const { cliente: customer, updates } = databaseOfLeads([FIELD_IDADES], {
      gravados: { idades: "dois", observacao: "anotado ontem" },
    });

    await updateLeadHandler(customer, ctx, "lead-1", {
      title: "Aluguel — revisado",
      custom_fields: { idades: "dois", observacao: "anotado ontem" },
    });

    expect(updates, "a edição do título tinha de passar").toHaveLength(1);
  });

  it("value that CHANGED out of default remains 422", async () => {
    const { cliente: customer, updates } = databaseOfLeads([FIELD_IDADES], {
      gravados: { idades: "2,9" },
    });

    const error = await refusal(
      updateLeadHandler(customer, ctx, "lead-1", { custom_fields: { idades: "dois" } }),
    );

    expect(error.status).toBe(422);
    expect(updates).toHaveLength(0);
  });
});




const FIELD_IDADES_DEAL = {
  ...FIELD_IDADES,
  padrao: "^\\d{1,2}$",
  mensagem_padrao: "Só um número, ex.: 9",
};

describe("the two rulers filter by scope (#2852)", () => {
  it("contact: the default of a BUSINESS field does not reject the contact record", async () => {


    const { cliente: customer, updates } = databaseOfContacts([FIELD_IDADES_DEAL], {
      gravados: { idades: "2,9" },
    });

    await patchContactHandler(customer, ctx, CONTACT, {
      custom_fields: { idades: "2,9" },
    });

    expect(updates).toHaveLength(1);
  });

  it("contact: the pattern of a `contato` field is still valid", async () => {
    const contact = { ...FIELD_IDADES, escopo: "contato" };
    const { cliente: customer, updates } = databaseOfContacts([contact], { gravados: {} });

    const error = await refusal(
      patchContactHandler(customer, ctx, CONTACT, { custom_fields: { idades: "dois" } }),
    );

    expect(error.status).toBe(422);
    expect(updates).toHaveLength(0);
  });

  it("organization with more than one funnel: the pattern of the OTHER funnel does not dictate the contact", async () => {
    const { cliente: customer, updates } = databaseOfContacts([{ ...FIELD_IDADES, escopo: "contato" }], {
      gravados: {},
      outrosFunis: [[FIELD_IDADES_DEAL]],
    });

    await patchContactHandler(customer, ctx, CONTACT, { custom_fields: { idades: "2,9" } });

    expect(updates).toHaveLength(1);
  });

  it("deal: the default of a `contato` field does not refuse the deal", async () => {
    const contact = {
      ...FIELD_IDADES,
      escopo: "contato",
      mensagem_padrao: "Frase do campo do contato",
    };
    const { cliente: customer, updates } = databaseOfLeads([contact], { gravados: {} });

    await updateLeadHandler(customer, ctx, "lead-1", { custom_fields: { idades: "dois" } });

    expect(updates, "o negócio não guarda campo de contato").toHaveLength(1);
  });
});

describe("creation that inherits or captures: those who did not type are not barred", () => {
  const create = (customer: never, extra: Record<string, unknown>, options = {}) =>
    createLeadHandler(
      customer,
      { organization_id: ORG, actor: ctx.actor, requestId: "req-1", idioma: "en" },
      { pipeline_id: PIPELINE, stage_id: STAGE, title: "Rent", tags: [], source: "manual", ...extra },
      options,
    );

  it("transfer between funnels: the old value inherited from the origin does not stop the clone", async () => {
    const { cliente: customer, inserts } = databaseOfLeads([FIELD_IDADES]);

    await create(customer, {
      custom_fields: { idades: "dois" },
      custom_fields_da_origem: { idades: "dois" },
    });

    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ custom_fields: { idades: "dois" } });
    expect(inserts[0]).not.toHaveProperty("custom_fields_da_origem");
  });

  it("but the value that DIFFERS from the origin remains judged", async () => {
    const { cliente: customer, inserts } = databaseOfLeads([FIELD_IDADES]);

    const error = await refusal(
      create(customer, {
        custom_fields: { idades: "dois" },
        custom_fields_da_origem: { idades: "2,9" },
      }),
    );

    expect(error.code).toBe("custom_field_pattern_mismatch");
    expect(inserts).toHaveLength(0);
  });

  it("form capture: the non-standard value enters as it came, and the lead is born", async () => {
    const { cliente: customer, inserts } = databaseOfLeads([FIELD_IDADES]);

    await create(customer, { custom_fields: { idades: "dois" } }, {
      exigirCamposDaEtapa: false,
      exigirPadraoDoCampo: false,
    });

    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ custom_fields: { idades: "dois" } });
  });
});
