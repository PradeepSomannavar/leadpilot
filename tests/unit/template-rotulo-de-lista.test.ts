import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import { renderTemplate } from "@/lib/automation/template";
import type { DepsDaOperacao } from "@/lib/operacao/entradas-automaticas";
import { preencherModeloDeMensagem } from "@/lib/operacao/modelos-de-mensagem";
import type { CustomFieldDef } from "@/lib/schemas/settings";
import { ORG_ID, PIPE, USER_ID, funilRow, makeDb, negocio } from "@/tests/helpers/stages-db-double";

const FIELDS_PIPELINE_IN_CONTEXT = "campos-do-funil";


const DESTINATION: CustomFieldDef = {
  key: "destino",
  label: "Destino",
  type: "searchable_select",
  options: [
    { value: "paris-franca", label: "Paris (França)" },
    { value: "fortaleza-ce", label: "Fortaleza (CE)" },
    { value: "porto-de-galinhas-pe", label: "Porto de Galinhas (PE)" },
  ],
};


const FORNECEDORES: CustomFieldDef = {
  key: "fornecedores",
  label: "Fornecedores",
  type: "searchable_select",
  multiple: true,
  options: [
    { value: "aereo-a", label: "Aéreo A" },
    { value: "hotel-b", label: "Hotel B" },
  ],
};

const FIELDS: CustomFieldDef[] = [
  DESTINATION,
  FORNECEDORES,
  { key: "roteiro", label: "Script", type: "textarea" },
  { key: "pessoas", label: "People", type: "number" },
  { key: "guia", label: "Guia", type: "boolean" },
];


function context(
  custom_fields: Record<string, unknown>,
  fields: CustomFieldDef[] = FIELDS,
): Record<string, unknown> {
  return {
    contact: { name: "Ana" },
    lead: { id: "l1", pipeline_id: "p1", custom_fields },
    [FIELDS_PIPELINE_IN_CONTEXT]: fields,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("simple list: the label comes out, not the code (#3605)", () => {
  it("⭐ `{{destino}}` solves for the label of the chosen option", () => {
    const ctx = context({ destino: "paris-franca" });
    expect(renderTemplate("Sua viagem para {{destino}} está chegando", ctx)).toBe(
      "Sua viagem para Paris (França) está chegando",
    );
  });

  it("the long path `{{lead.custom_fields.destino}}` also uses the label", () => {
    const ctx = context({ destino: "fortaleza-ce" });
    expect(renderTemplate("Destino: {{lead.custom_fields.destino}}", ctx)).toBe(
      "Destino: Fortaleza (CE)",
    );
  });

  it("the same option in two places in the text comes out with the label in both", () => {
    const ctx = context({ destino: "porto-de-galinhas-pe" });
    expect(renderTemplate("{{destino}} — de novo: {{destino}}", ctx)).toBe(
      "Porto de Galinhas (PE) — de novo: Porto de Galinhas (PE)",
    );
  });
});

describe("multiple choice: labels joined by the domain separator", () => {
  it("⭐ `multiple: true` comes out with the labels separated by commas", () => {
    const ctx = context({ fornecedores: ["aereo-a", "hotel-b"] });
    expect(renderTemplate("Comprado com {{fornecedores}}", ctx)).toBe(
      "Comprado com Aéreo A, Hotel B",
    );
  });

  it("code outside the list in the middle of multiple choice leaves as it came, without disappearing", () => {
    const ctx = context({ fornecedores: ["aereo-a", "operadora-removida"] });
    expect(renderTemplate("{{fornecedores}}", ctx)).toBe("Aéreo A, operadora-removida");
  });
});

describe("what CANNOT change", () => {
  it("value without corresponding option (option removed) comes out as the value, never empty", () => {
    const ctx = context({ destino: "gramado-rs" });
    expect(renderTemplate("Destino: {{destino}}", ctx)).toBe("Destino: gramado-rs");
  });

  it("common text field passes the same", () => {
    const ctx = context({ roteiro: "7 dias, 6 noites" });
    expect(renderTemplate("Roteiro: {{roteiro}}", ctx)).toBe("Roteiro: 7 dias, 6 noites");
  });

  it("number and boolean remain as they were", () => {
    const ctx = context({ pessoas: 3, guia: true });
    expect(renderTemplate("{{pessoas}} pessoas, guia: {{guia}}", ctx)).toBe(
      "3 pessoas, guia: true",
    );
  });

  it("empty field continues using the variable reservation", () => {
    const ctx = context({ destino: "" });
    expect(renderTemplate('Destino: {{destino|"a definir"}}', ctx)).toBe("Destino: a definir");
  });

  it("with value, the reservation is ignored and the label enters", () => {
    const ctx = context({ destino: "paris-franca" });
    expect(renderTemplate('Destino: {{destino|"a definir"}}', ctx)).toBe("Destino: Paris (França)");
  });

  it("alias `{{nome}}` is not hijacked by custom field of the same name", () => {
    const fields: CustomFieldDef[] = [
      {
        key: "nome",
        label: "Nome do pacote",
        type: "select",
        options: [{ value: "Ana", label: "Pacote Ana" }],
      },
    ];
    const ctx = context({ nome: "Ana" }, fields);
    expect(renderTemplate("Oi {{nome}}", ctx)).toBe("Oi Ana");
  });

  it("context WITHOUT the definitions (the caller did not hydrate) comes out as before: the value", () => {
    const withoutDefinitions = { lead: { custom_fields: { destino: "paris-franca" } } };
    expect(renderTemplate("{{destino}}", withoutDefinitions)).toBe("paris-franca");
  });

  it("list without definitions continues to be separated by commas (the join from before)", () => {
    const withoutDefinitions = { lead: { custom_fields: { interesses: ["a", "b"] } } };
    expect(renderTemplate("{{interesses}}", withoutDefinitions)).toBe("a, b");
  });

  it("funnel definition without `options` does not invent label", () => {
    const fields: CustomFieldDef[] = [{ key: "destino", label: "Destino", type: "text" }];
    const ctx = context({ destino: "paris-franca" }, fields);
    expect(renderTemplate("{{destino}}", ctx)).toBe("paris-franca");
  });
});

describe("quick answer: the SAME renderer, with hydrated settings", () => {
  const PERSON: Actor = { type: "user", id: USER_ID, role: "agent" };

  function deps(db: ReturnType<typeof makeDb>): DepsDaOperacao {
    return {
      supabase: db.client as unknown as SupabaseClient,
      organizationId: ORG_ID,
      actor: PERSON,
      requestId: "req-3605",
    };
  }


  function withTemplateAndList(body: string) {
    const db = makeDb({
      leads: [
        negocio("l1", "e1", {
          title: "Viagem Paris",
          value_cents: 0,
          currency: "BRL",
          contact_id: "c1",
          pipeline_id: PIPE,
          custom_fields: { destino: "paris-franca" },
        }),
      ],
      pipelines: [
        funilRow({
          id: PIPE,
          name: "Viagens",
          settings: { fields: [DESTINATION] },
        }),
      ],
      contacts: [
        { id: "c1", organization_id: ORG_ID, name: "Ana", phone_number: "+5511", email: null },
      ],
    });
    (db.tabelas as unknown as Record<string, unknown[]>).message_templates = [
      {
        id: "t1",
        organization_id: ORG_ID,
        owner_user_id: null,
        title: "Boas-vindas",
        body: body,
        shortcut: null,
      },
    ];
    return db;
  }

  it("⭐ the quick answer comes with the label, not the code", async () => {
    const db = withTemplateAndList("Sua viagem para {{destino}} está chegando");
    const r = await preencherModeloDeMensagem(deps(db), { templateId: "t1", leadId: "l1" });
    expect(r.texto).toBe("Sua viagem para Paris (França) está chegando");
    expect(r.lacunas).toEqual([]);
  });

  it("the variable reservation continues to be valid in the quick response when the field is empty", async () => {
    const db = withTemplateAndList('Destino: {{destino|"a definir"}}');
    (db.tabelas.crm_leads[0] as Record<string, unknown>).custom_fields = { destino: "" };
    const r = await preencherModeloDeMensagem(deps(db), { templateId: "t1", leadId: "l1" });
    expect(r.texto).toBe("Destino: a definir");
    expect(r.lacunas).toEqual([]);
  });
});
