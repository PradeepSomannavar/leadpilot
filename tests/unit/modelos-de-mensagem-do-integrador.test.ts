import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { Actor } from "@/lib/api/handlers/types";
import type { McpContext } from "@/lib/mcp/types";
import type { DepsDaOperacao } from "@/lib/operacao/entradas-automaticas";
import {
  crmListMessageTemplates,
  crmRenderMessageTemplate,
} from "@/lib/mcp/tools/operacao";
import {
  VALOR_DE_VARIAVEL_MAX,
  listarModelosDeMensagem,
  preencherModeloDeMensagem,
} from "@/lib/operacao/modelos-de-mensagem";
import { ORG_ID, OUTRA_ORG, USER_ID, makeDb } from "@/tests/helpers/stages-db-double";

const COLLEAGUE = "55555555-5555-4555-8555-555555555555";
const SOURCE = "66666666-6666-4666-8666-666666666666";

const PERSON: Actor = { type: "user", id: USER_ID, role: "agent" };
const TOKEN: Actor = { type: "api_token", id: "tok-1" };

function deps(db: ReturnType<typeof makeDb>, actor: Actor = TOKEN): DepsDaOperacao {
  return {
    supabase: db.client as unknown as SupabaseClient,
    organizationId: ORG_ID,
    actor,
    requestId: "req-1",
  };
}

function ctx(db: ReturnType<typeof makeDb>, actor: Actor = TOKEN): McpContext {
  return {
    organizationId: ORG_ID,
    role: "agent",
    actor,
    apiTokenId: "tok-1",
    requestId: "req-1",
    supabase: db.client as unknown as SupabaseClient,
  };
}


async function refusal(fn: () => Promise<unknown>): Promise<ApiError> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof ApiError) return err;
    throw err;
  }
  throw new Error("a operação NÃO recusou — era para ter lançado ApiError");
}


function withTemplates(extra: Array<Record<string, unknown>> = []) {
  const db = makeDb();
  (db.tabelas as unknown as Record<string, unknown[]>).message_templates = [
    {
      id: "t-compartilhado",
      organization_id: ORG_ID,
      owner_user_id: null,
      title: "Exchange policy",
      body: "A troca vale por {{dias}} dias.",
      shortcut: "troca",
      updated_at: "2026-09-20T10:00:00.000Z",
    },
    {
      id: "t-meu",
      organization_id: ORG_ID,
      owner_user_id: USER_ID,
      title: "Meu rascunho",
      body: "Oi {{nome}}",
      shortcut: null,
      updated_at: "2026-09-21T10:00:00.000Z",
    },
    {
      id: "t-do-colega",
      organization_id: ORG_ID,
      owner_user_id: COLLEAGUE,
      title: "Rascunho do colega",
      body: "Anotação particular do colega",
      shortcut: null,
      updated_at: "2026-09-22T10:00:00.000Z",
    },
    {
      id: "t-outra-empresa",
      organization_id: OUTRA_ORG,
      owner_user_id: null,
      title: "De outra empresa",
      body: "nada",
      shortcut: null,
      updated_at: "2026-09-23T10:00:00.000Z",
    },
    ...extra,
  ];
  return db;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("list message templates — the policy ruler, under service-role", () => {
  it("⭐ integration token DOES NOT see anyone's personal template, not even with include_personals", async () => {
    const db = withTemplates();

    const withoutPersonal = await listarModelosDeMensagem(deps(db));
    const askingPersonal = await listarModelosDeMensagem(deps(db), { incluirPessoais: true });

    expect(withoutPersonal.map((m) => m.id)).toEqual(["t-compartilhado"]);
    expect(askingPersonal.map((m) => m.id)).toEqual(["t-compartilhado"]);
  });

  it("not even the person sees the staff without asking for them", async () => {
    const db = withTemplates();

    const list = await listarModelosDeMensagem(deps(db, PERSON));

    expect(list.map((m) => m.id)).toEqual(["t-compartilhado"]);
    expect(list[0]!.compartilhado).toBe(true);
  });

  it("with personal_include, the person sees their own and still doesn't see their colleague's", async () => {
    const db = withTemplates();

    const list = await listarModelosDeMensagem(deps(db, PERSON), { incluirPessoais: true });

    expect(list.map((m) => m.id).sort()).toEqual(["t-compartilhado", "t-meu"]);
    expect(list.map((m) => m.id)).not.toContain("t-do-colega");
    expect(list.map((m) => m.id)).not.toContain("t-outra-empresa");
  });

  it("⭐ ANOTHER company’s personal model does not apply even to those who requested the staff", async () => {


    const db = withTemplates([
      {
        id: "t-pessoal-de-outra-empresa",
        organization_id: OUTRA_ORG,
        owner_user_id: USER_ID,
        title: "Meu, noutra empresa",
        body: "nada",
        shortcut: null,
        updated_at: "2026-09-24T10:00:00.000Z",
      },
    ]);

    const list = await listarModelosDeMensagem(deps(db, PERSON), { incluirPessoais: true });

    expect(list.map((m) => m.id)).not.toContain("t-pessoal-de-outra-empresa");
  });

  it("the list informs the variables of each model, without repeating and in the order of the body", async () => {
    const db = withTemplates([
      {
        id: "t-duas-vezes",
        organization_id: ORG_ID,
        owner_user_id: null,
        title: "Com duas marcações iguais",
        body: "Oi {{nome}}, sobre {{pedido_id}}: {{nome}}",
        shortcut: null,
        updated_at: "2026-09-25T10:00:00.000Z",
      },
    ]);

    const list = await listarModelosDeMensagem(deps(db));
    const withVariables = list.find((m) => m.id === "t-duas-vezes");

    expect(withVariables?.variaveis).toEqual(["nome", "pedido_id"]);

    expect(list.find((m) => m.id === "t-compartilhado")?.variaveis).toEqual(["dias"]);
  });
});

describe("fill in by id — the same ruler as the list owner", () => {


  const AGENT: Actor = { type: "ai_agent", id: "run-1", role: "agent" };

  it("⭐ token filling colleague's personal template gets 404, not the body", async () => {
    const db = withTemplates();

    const err = await refusal(() =>
      crmRenderMessageTemplate.handler({ template_id: "t-do-colega" }, ctx(db)),
    );

    expect(err.status).toBe(404);
    expect(JSON.stringify(err)).not.toContain("Anotação particular");
  });

  it("token does not fulfill anyone's personal model, nor that of the user who created it", async () => {
    const db = withTemplates();

    expect((await refusal(() => preencherModeloDeMensagem(deps(db), { templateId: "t-meu" }))).status).toBe(404);
    expect(
      (await refusal(() => preencherModeloDeMensagem(deps(db, AGENT), { templateId: "t-meu" }))).status,
    ).toBe(404);
  });

  it("the person fills in their own personal model", async () => {
    const db = withTemplates();

    const r = await preencherModeloDeMensagem(deps(db, PERSON), { templateId: "t-meu" });

    expect(r.id).toBe("t-meu");
    expect(r.lacunas).toEqual(["nome"]);
  });

  it("⭐ the person DOES NOT fill in the colleague’s personal template", async () => {
    const db = withTemplates();

    const err = await refusal(() =>
      preencherModeloDeMensagem(deps(db, PERSON), { templateId: "t-do-colega" }),
    );

    expect(err.status).toBe(404);
  });

  it("the shared remains fillable by token, agent and person", async () => {
    const db = withTemplates();

    for (const actorLocal of [TOKEN, AGENT, PERSON]) {
      const r = await preencherModeloDeMensagem(deps(db, actorLocal), {
        templateId: "t-compartilhado",
        valores: { dias: "7" },
      });
      expect(r.texto).toBe("A troca vale por 7 dias.");
    }
  });
});

describe("fill model with integrator variables", () => {
  function withTemplate(body: string, contact?: Record<string, unknown>) {
    const db = makeDb();
    (db.tabelas as unknown as Record<string, unknown[]>).message_templates = [
      { id: "t1", organization_id: ORG_ID, owner_user_id: null, title: "Billing", body: body },
    ];
    (db.tabelas as unknown as Record<string, unknown[]>).contacts = contact ? [contact] : [];
    return db;
  }

  const CONTACT = {
    id: "c1",
    organization_id: ORG_ID,
    name: "Joana",
    phone_number: "+551****8888",
    email: null,
  };

  it("fill in the integrator's appointment along with the contact details", async () => {
    const db = withTemplate("Olá {{nome}}, pague em {{link_formulario}}", CONTACT);

    const r = await preencherModeloDeMensagem(deps(db), {
      templateId: "t1",
      contactId: "c1",
      valores: { link_formulario: "https://pagar.exemplo/abc" },
    });

    expect(r.texto).toBe("Olá Joana, pague em https://pagar.exemplo/abc");
    expect(r.lacunas).toEqual([]);
  });

  it("what did not come in values remains listed in gaps", async () => {
    const db = withTemplate("Olá {{nome}}, pague {{valor_aberto}} em {{link_formulario}}", CONTACT);

    const r = await preencherModeloDeMensagem(deps(db), {
      templateId: "t1",
      contactId: "c1",
      valores: { link_formulario: "https://pagar.exemplo/abc" },
    });

    expect(r.lacunas).toEqual(["valor_aberto"]);
  });

  it("⭐ variable that the model does NOT use is rejected, with its name and what it uses", async () => {


    const db = withTemplate("Pague em {{link_formulario}}", CONTACT);

    const error = await refusal(() =>
      preencherModeloDeMensagem(deps(db), {
        templateId: "t1",
        valores: { link_form: "https://pagar.exemplo/abc" },
      }),
    );

    expect(error.status).toBe(422);
    expect(error.message).toContain('"link_form"');
    expect(error.message).toContain("link_formulario");
  });

  it("⭐ contact variable is refused, and the refusal points the right way", async () => {


    const db = withTemplate("Olá {{nome}}", CONTACT);

    const error = await refusal(() =>
      preencherModeloDeMensagem(deps(db), {
        templateId: "t1",
        valores: { nome: "Joana" },
      }),
    );

    expect(error.status).toBe(422);
    expect(error.message).toContain('"nome"');
    expect(error.message).toContain("contact_id");
  });

  it("key out of format is rejected with format accepted", async () => {
    const db = withTemplate("Pague em {{link_formulario}}");

    const error = await refusal(() =>
      preencherModeloDeMensagem(deps(db), {
        templateId: "t1",
        valores: { "Link-Formulario": "https://pagar.exemplo/abc" },
      }),
    );

    expect(error.status).toBe(422);
    expect(error.message).toContain('"Link-Formulario"');
    expect(error.message).toContain("\" doesn't work as a variable name (use lowercase letters and _, up to 40 characters)");
  });

  it("value above the ceiling is rejected, and the message says ceiling", async () => {
    const db = withTemplate("Pague em {{link_formulario}}");

    const error = await refusal(() =>
      preencherModeloDeMensagem(deps(db), {
        templateId: "t1",
        valores: { link_formulario: "x".repeat(VALOR_DE_VARIAVEL_MAX + 1) },
      }),
    );

    expect(error.status).toBe(422);
    expect(error.message).toContain(String(VALOR_DE_VARIAVEL_MAX));
  });

  it("the refusal comes out in one round: the three classes of problem come together", async () => {
    const db = withTemplate("Pague em {{link_formulario}}");

    const error = await refusal(() =>
      preencherModeloDeMensagem(deps(db), {
        templateId: "t1",
        valores: { nome: "Joana", "Link-X": "y", link_form: "z" },
      }),
    );

    expect(error.message).toContain('"nome"');
    expect(error.message).toContain('"Link-X"');
    expect(error.message).toContain('"link_form"');
  });

  it("model without any variable rejects any value, without citing an empty list", async () => {
    const db = withTemplate("Bom dia!");

    const error = await refusal(() =>
      preencherModeloDeMensagem(deps(db), { templateId: "t1", valores: { oi: "x" } }),
    );

    expect(error.message).toContain("this template doesn't use any variable, so \"oi\" has nowhere to go");
  });
});

describe("the integration tool", () => {
  it("⭐ crm_list_message_templates with token and include_personals returns only the shared one", async () => {
    const db = withTemplates();

    const answer = (await crmListMessageTemplates.handler(
      { incluir_pessoais: true },
      ctx(db),
    )) as { modelos: Array<{ id: string; variaveis: string[] }> };

    expect(answer.modelos.map((m) => m.id)).toEqual(["t-compartilhado"]);
    expect(answer.modelos[0]!.variaveis).toEqual(["dias"]);
  });

  it("crm_render_message_template takes `valores` until render", async () => {
    const db = makeDb();
    (db.tabelas as unknown as Record<string, unknown[]>).message_templates = [
      {
        id: SOURCE,
        organization_id: ORG_ID,
        owner_user_id: null,
        title: "Billing",
        body: "Pague em {{link_formulario}}",
      },
    ];

    const r = (await crmRenderMessageTemplate.handler(
      { template_id: SOURCE, valores: { link_formulario: "https://pagar.exemplo/abc" } },
      ctx(db),
    )) as { texto: string; lacunas: string[] };

    expect(r.texto).toBe("Pague em https://pagar.exemplo/abc");
    expect(r.lacunas).toEqual([]);
  });

  it("audit receives the variable NAMES, never the values", async () => {
    const redacted = crmRenderMessageTemplate.redigirParaAuditoria?.({
      template_id: SOURCE,
      valores: { link_formulario: "https://pagar.exemplo/abc", protocolo: "8817" },
    });

    expect(redacted).toEqual({ template_id: SOURCE, valores: ["link_formulario", "protocolo"] });
    expect(JSON.stringify(redacted)).not.toContain("pagar.exemplo");
  });

  it("without `valores`, audit does not gain a new field", async () => {
    const redacted = crmRenderMessageTemplate.redigirParaAuditoria?.({ template_id: SOURCE });

    expect(redacted).toEqual({ template_id: SOURCE });
  });
});
