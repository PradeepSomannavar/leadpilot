// lib/propostas/documento/documento-da-proposta.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveTemplate = vi.hoisted(() => vi.fn());
vi.mock("../modelos/resolver", () => ({ resolverModelo: resolveTemplate }));

import { MODELOS_BASE } from "../modelos/catalogo-base";
import { lerSecoesEditadas, montarDocumentoDaProposta, type PropostaParaDocumento } from "./documento-da-proposta";

const ORG = "22222222-2222-4222-8222-222222222222";
const db = {} as never;

function dbWithDeal(options: {
  lead?: unknown;
  settings?: unknown;
  etapa?: string | null;
  membro?: { full_name: string | null; whatsapp_e164?: string | null } | null;
  falharNoLead?: boolean;
}) {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (table === "crm_leads") {
                if (options.falharNoLead) return { data: null, error: { message: "indisponível" } };
                return { data: options.lead ?? null, error: null };
              }
              if (table === "crm_pipelines") return { data: { settings: options.settings ?? null }, error: null };
              if (table === "crm_stages") return { data: options.etapa ? { name: options.etapa } : null, error: null };
              if (table === "user_organizations") {
                return { data: options.membro ? { whatsapp_e164: options.membro.whatsapp_e164 ?? null } : null, error: null };
              }
              return { data: null, error: null };
            },
          }),
        }),
      }),
    }),
    rpc: async () => ({
      data: options.membro ? [{ user_id: LEAD_BASE.owner_user_id, full_name: options.membro.full_name }] : [],
      error: null,
    }),
  } as never;
}

const LEAD_BASE = {
  title: "Aluguel — apartamento no Centro",
  stage_id: "etapa-1",
  owner_user_id: "usuario-1",
  pipeline_id: "funil-1",
  currency: "BRL",
  custom_fields: {
    endereco_do_imovel: "Rua X, 10",
    bairro: null,
  },
};

const PIPELINE_BASE = {
  fields: [
    { key: "endereco_do_imovel", label: "Endereço do imóvel", type: "text" },
    { key: "bairro", label: "Neighborhood", type: "text" },
  ],
};


const TEMPLATE_WITH_DEAL = {
  slug: "com_negocio",
  version: 1,
  origem: "organizacao" as const,
  sections: [
    {
      id: "resumo",
      title: "Summary",
      titleEs: null,
      body: "Imóvel: {{lead.endereco_do_imovel}} — bairro: {{lead.bairro}} — corretor: {{lead.responsavel_nome}}",
      bodyEs: null,
      required: true,
      conditional: false,
    },
  ],
  sectionOrder: ["resumo"],
};

function proposal(over: Partial<PropostaParaDocumento> = {}): PropostaParaDocumento {
  return {
    template_slug: "site_institucional",
    secoes_editadas: null,
    briefing_json: null,
    total_cents: 350000,
    moeda: "BRL",
    prazo_dias_uteis: null,
    valid_until: "2026-10-16",
    created_at: "2026-09-26T00:00:00.000Z",
    ...over,
  };
}

const BRIEFING_COMPLETE = {
  client: { company: "Imobiliária Exemplo" },
  project: { name: "Site da imobiliária", objective: "gerar contatos de compradores" },
  scope: { pages_list: "Home, Sobre, Contato" },
  included: { list: "Layout, desenvolvimento e publicação" },
  excluded: { list: "Hospedagem e domínio" },
};

beforeEach(() => {
  resolveTemplate.mockReset();
  resolveTemplate.mockImplementation(async (_db: unknown, _org: string, slug: string) =>
    Object.hasOwn(MODELOS_BASE, slug) ? { ...MODELOS_BASE[slug]!, origem: "base" } : null,
  );
});

describe("montarDocumentoDaProposta", () => {
  it("without model confirmado returns null and nem consulta the model", async () => {
    expect(await montarDocumentoDaProposta(db, ORG, proposal({ template_slug: null }), null)).toBeNull();
    expect(resolveTemplate).not.toHaveBeenCalled();
  });

  it("model that nãthe resolve returns null", async () => {
    expect(await montarDocumentoDaProposta(db, ORG, proposal({ template_slug: "nao_existe" }), null)).toBeNull();
  });

  it("model REAL with briefing and prazo preenchidos: zero pendência (the bloqueio of §1.5 of the spec)", async () => {
    const doc = await montarDocumentoDaProposta(
      db,
      ORG,
      proposal({ briefing_json: BRIEFING_COMPLETE, prazo_dias_uteis: 30 }),
      { name: "Maria", display_name: null },
    );
    expect(doc?.pendencias).toEqual([]);
    expect(doc?.camposFaltando).toEqual([]);
  });

  it("without prazo, the pendência aponta for the field of prazo, with name legível", async () => {
    const doc = await montarDocumentoDaProposta(db, ORG, proposal({ briefing_json: BRIEFING_COMPLETE }), {
      name: "Maria",
      display_name: null,
    });
    expect(doc?.camposFaltando).toEqual([
      { caminho: "schedule.estimated_days", rotulo: "Deadline (business days)", onde: "campo_prazo", secoes: ["schedule"] },
    ]);
  });

  it("variável usada in várias ifções aparece the vez in camposFaltando, with all the ifções", async () => {
    // `excluded.list` está em DUAS seções do projeto_personalizado: "limitations" e "excluded".
    const doc = await montarDocumentoDaProposta(
      db,
      ORG,
      proposal({ template_slug: "projeto_personalizado", prazo_dias_uteis: 30 }),
      { name: "Maria", display_name: null },
    );
    const excluded = doc?.camposFaltando.filter((c) => c.caminho === "excluded.list") ?? [];
    expect(excluded).toHaveLength(1);
    expect(excluded[0]!.secoes).toEqual(["limitations", "excluded"]);
    expect(doc?.pendencias.filter((p) => p === "excluded.list")).toHaveLength(2);
  });

  it("ifçãthe reescrita nãthe gera pendência, stays marcada how editada and mantém the texto", async () => {
    const doc = await montarDocumentoDaProposta(
      db,
      ORG,
      proposal({ briefing_json: BRIEFING_COMPLETE, prazo_dias_uteis: 30, secoes_editadas: { summary: "Texto final." } }),
      { name: "Maria", display_name: null },
    );
    const summary = doc?.secoes.find((s) => s.id === "summary");
    expect(summary).toMatchObject({ body: "Texto final.", faltantes: [], editada: true });
    expect(doc?.secoes.find((s) => s.id === "objectives")?.editada).toBe(false);
  });

  it("lê the NEGÓCIO and renderiza {{lead.<chave>}}; the field vazio vira pendência with the rótulo of the funil", async () => {
    resolveTemplate.mockImplementationOnce(async () => TEMPLATE_WITH_DEAL);
    const doc = await montarDocumentoDaProposta(
      dbWithDeal({
        lead: LEAD_BASE,
        settings: PIPELINE_BASE,
        etapa: "Sent proposal",
        membro: { full_name: "Ana Souza", whatsapp_e164: "+5511999998888" },
      }),
      ORG,
      proposal({ lead_id: "lead-1" }),
      null,
    );

    const body = doc?.secoes[0]?.body ?? "";
    expect(body).toContain("Imóvel: Rua X, 10");
    expect(body).toContain("corretor: Ana Souza");
    // Campo vazio NUNCA vira string vazia: a regra de sempre, agora no card.
    expect(body).toContain("bairro: [a definir]");
    expect(doc?.camposFaltando).toEqual([
      { caminho: "lead.bairro", rotulo: "Neighborhood", onde: "negocio", secoes: ["resumo"] },
    ]);
  });

  it("REGRESSÃthe: lead_id nulo returns the documento of hoje — none reading of card, none pendência nova", async () => {
    const withoutLeadId = await montarDocumentoDaProposta(
      db,
      ORG,
      proposal({ briefing_json: BRIEFING_COMPLETE, prazo_dias_uteis: 30 }),
      { name: "Maria", display_name: null },
    );
    expect(withoutLeadId?.pendencias).toEqual([]);
    expect(withoutLeadId?.camposFaltando).toEqual([]);
  });

  it("reading of the card that failure nãthe derruba the renderizaçãthe: documento idêntico to the of before", async () => {
    resolveTemplate.mockImplementationOnce(async () => TEMPLATE_WITH_DEAL);
    resolveTemplate.mockImplementationOnce(async () => TEMPLATE_WITH_DEAL);
    const reference = await montarDocumentoDaProposta(db, ORG, proposal({ lead_id: null }), null);
    const withFailure = await montarDocumentoDaProposta(
      dbWithDeal({ falharNoLead: true }),
      ORG,
      proposal({ lead_id: "lead-1" }),
      null,
    );
    expect(withFailure).toEqual(reference);

    expect(withFailure?.secoes[0]?.body).toContain("Imóvel: [a definir]");
  });
});

describe("lerSecoesEditadas", () => {
  it("ignora lixo of clone antigo, NEVER lançthe", () => {
    expect(lerSecoesEditadas(null)).toEqual({});
    expect(lerSecoesEditadas(["a"])).toEqual({});
    expect(lerSecoesEditadas("texto")).toEqual({});
    expect(lerSecoesEditadas({ a: "ok", b: 3, c: null })).toEqual({ a: "ok" });
  });
});
