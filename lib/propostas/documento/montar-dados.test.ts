// lib/propostas/documento/montar-dados.test.ts
import { describe, expect, it } from "vitest";

import { LINHA_EM_BRANCO, montarDadosDoDocumento } from "./montar-dados";
import { dadosDoNegocio } from "./negocio-do-documento";
import { substituirVariaveis } from "./variaveis";

describe("montarDadosDoDocumento", () => {
  it("espalha the briefing_json in the result", () => {
    const data = montarDadosDoDocumento({ ...PROPOSAL_BASE, briefing_json: { project: { name: "Site Catálogo" } } }, null);
    expect(data).toMatchObject({ project: { name: "Site Catálogo" } });
  });

  it("numero é sempre null (renderer reafirma, nãthe confia — Global Constraint of the M2)", () => {
    const data = montarDadosDoDocumento({ ...PROPOSAL_BASE, briefing_json: { numero: 42 } }, null);
    expect(data.numero).toBeNull();
  });

  it("briefing_json null nãthe lançthe, returns objeto só with numero", () => {
    expect(() => montarDadosDoDocumento(PROPOSAL_BASE, null)).not.toThrow();
    expect(montarDadosDoDocumento(PROPOSAL_BASE, null)).toMatchObject({ numero: null });
  });

  it("briefing_json that nãthe é objeto (array, string) é ignored, nãthe lançthe", () => {
    expect(montarDadosDoDocumento({ ...PROPOSAL_BASE, briefing_json: ["x"] }, null)).toMatchObject({ numero: null });
    expect(montarDadosDoDocumento({ ...PROPOSAL_BASE, briefing_json: "texto solto" }, null)).toMatchObject({
      numero: null,
    });
  });
});

const PROPOSAL_BASE = {
  briefing_json: null,
  total_cents: 250000,
  moeda: "BRL",
  prazo_dias_uteis: 20,
  valid_until: "2026-10-16T00:00:00.000Z",
  created_at: "2026-09-26T00:00:00.000Z",
};

describe("montarDadosDoDocumento — preçthe, prazo and validade (NEVER vêm of the briefing)", () => {
  it("investment.total_formatted vem of total_cents + moeda, formatado by formatCents", () => {
    const data = montarDadosDoDocumento(PROPOSAL_BASE, null);


    const total = (data.investment as { total_formatted: string }).total_formatted.replace(/\u00a0/g, " ");
    expect(total).toBe("R$ 2.500,00");
  });

  it("schedule.estimated_days vem of prazo_dias_uteis, same if the briefing tentar mandar outro valor", () => {
    const data = montarDadosDoDocumento(
      { ...PROPOSAL_BASE, briefing_json: { schedule: { estimated_days: 999 } } },
      null,
    );
    expect(data.schedule).toMatchObject({ estimated_days: 20 });
  });

  it("commercial_terms.validity_days é the diferençthe in days between valid_until and created_at", () => {
    const data = montarDadosDoDocumento(PROPOSAL_BASE, null);
    expect(data.commercial_terms).toMatchObject({ validity_days: 20 });
  });

  it("commercial_terms.validity_days é null when the proposta nãthe tem valid_until", () => {
    const data = montarDadosDoDocumento({ ...PROPOSAL_BASE, valid_until: null }, null);
    expect(data.commercial_terms).toMatchObject({ validity_days: null });
  });

  it("client.name vem of the contact (name escolhido before of display_name — regra of the #906); client.company vem of the briefing", () => {
    const data = montarDadosDoDocumento(
      { ...PROPOSAL_BASE, briefing_json: { client: { company: "Imobiliária Rio" } } },
      { name: "João da Silva", display_name: "João" },
    );
    expect(data.client).toMatchObject({
      name: "João da Silva",
      company: "Imobiliária Rio",
      company_or_name: "Imobiliária Rio",
    });
  });

  it("client.company_or_name cai for the name of the contact when nãthe há company in the briefing", () => {
    const data = montarDadosDoDocumento(PROPOSAL_BASE, { name: "João da Silva", display_name: null });
    expect(data.client).toMatchObject({ name: "João da Silva", company_or_name: "João da Silva" });
  });

  it("contact null nãthe lançthe — client.name cai for what the briefing tiver, or null", () => {
    expect(() => montarDadosDoDocumento(PROPOSAL_BASE, null)).not.toThrow();
    const data = montarDadosDoDocumento(PROPOSAL_BASE, null);
    expect(data.client).toMatchObject({ name: null, company_or_name: null });
  });
});

describe("montarDadosDoDocumento — aprovaçãthe (D2 of the spec of 26/09)", () => {
  it("approval.date é sempre the row in branco of the assinatura", () => {
    const data = montarDadosDoDocumento(PROPOSAL_BASE, null);
    expect(data.approval).toEqual({ date: LINHA_EM_BRANCO });
  });

  it("the briefing nãthe consegue preencher approval.date", () => {
    const data = montarDadosDoDocumento({ ...PROPOSAL_BASE, briefing_json: { approval: { date: "01/01/2026" } } }, null);
    expect(data.approval).toEqual({ date: LINHA_EM_BRANCO });
  });
});

const PIPELINE_OF_DEAL = {
  fields: [
    { key: "endereco_do_imovel", label: "Endereço do imóvel", type: "text" },
    { key: "valor_do_aluguel", label: "Valor do aluguel", type: "currency" },
    { key: "data_de_entrada", label: "Data de entrada", type: "date" },
    { key: "aceita_pet", label: "Aceita pet", type: "boolean" },
    {
      key: "tipo",
      label: "Tipo do imóvel",
      type: "select",
      options: [{ value: "paris-franca", label: "Paris (França)" }],
    },
    { key: "comodidades", label: "Comodidades", type: "multiselect", options: [
      { value: "piscina", label: "Piscina" },
      { value: "academia", label: "Academia" },
    ] },
    { key: "bairro", label: "Neighborhood", type: "text" },
  ],
};

const DEAL_BASE = {
  titulo: "Aluguel — apartamento no Centro",
  etapa: "Sent proposal",
  responsavel_nome: "Ana Souza",
  responsavel_telefone: "+5511999998888",
  moeda: "BRL",
  custom_fields: {
    endereco_do_imovel: "Rua X, 10",
    valor_do_aluguel: 250000,
    data_de_entrada: "2026-12-01",
    aceita_pet: true,
    tipo: "paris-franca",
    comodidades: ["piscina", "academia"],
  },
};

describe("montarDadosDoDocumento — the negócio (#4533)", () => {
  it("expõand lead.<chave> formatado by the TIPO of the field, more título, etapa and responsável", () => {
    const data = montarDadosDoDocumento(
      PROPOSAL_BASE,
      null,
      dadosDoNegocio(DEAL_BASE, PIPELINE_OF_DEAL, "BRL"),
    );
    const lead = data.lead as Record<string, unknown>;

    expect(lead.endereco_do_imovel).toBe("Rua X, 10");

    expect((lead.valor_do_aluguel as string).replace(/\u00a0/g, " ")).toBe("R$ 250.000,00");
    expect(lead.data_de_entrada).toBe("01/12/2026");
    expect(lead.aceita_pet).toBe("Yes");
    expect(lead.tipo).toBe("Paris (França)");
    expect(lead.comodidades).toBe("Piscina, Academia");
    expect(lead.titulo).toBe("Aluguel — apartamento no Centro");
    expect(lead.etapa).toBe("Sent proposal");
    expect(lead.responsavel_nome).toBe("Ana Souza");
    expect(lead.responsavel_telefone).toBe("+5511999998888");
  });

  it("field VAZIO nãthe vira string vazia: leaves [the definir] and enters in faltantes", () => {
    const data = montarDadosDoDocumento(
      PROPOSAL_BASE,
      null,
      dadosDoNegocio(DEAL_BASE, PIPELINE_OF_DEAL, "BRL"),
    );
    expect((data.lead as Record<string, unknown>).bairro).toBeUndefined();

    const { textoRenderizado: textRendered, faltantes: missing } = substituirVariaveis(
      "Bairro: {{lead.bairro}} — imóvel: {{lead.endereco_do_imovel}}",
      data,
    );
    expect(textRendered).toBe("Bairro: [a definir] — imóvel: Rua X, 10");
    expect(missing).toEqual(["lead.bairro"]);
  });

  it("data that nãthe existe stays how está gravada, in vez of virar [the definir]", () => {
    const data = montarDadosDoDocumento(
      PROPOSAL_BASE,
      null,
      dadosDoNegocio(
        { ...DEAL_BASE, custom_fields: { data_de_entrada: "2026-02-31" } },
        PIPELINE_OF_DEAL,
        "BRL",
      ),
    );
    expect((data.lead as Record<string, unknown>).data_de_entrada).toBe("2026-02-31");
  });

  it("the card vence the briefing in {{lead.*}}: fato of the negócio nãthe é texto of the IA", () => {
    const data = montarDadosDoDocumento(
      { ...PROPOSAL_BASE, briefing_json: { lead: { endereco_do_imovel: "inventado pela IA" } } },
      null,
      dadosDoNegocio(DEAL_BASE, PIPELINE_OF_DEAL, "BRL"),
    );
    expect((data.lead as Record<string, unknown>).endereco_do_imovel).toBe("Rua X, 10");
  });

  it("field of the funil with the name of the variável fixa (titulo, etapa) NÃthe the apaga: the fixo vence (doc 343)", () => {
    const pipeline = {
      fields: [
        { key: "titulo", label: "Título do anúncio", type: "text" },
        { key: "etapa", label: "Etapa da obra", type: "text" },
      ],
    };
    const lead = dadosDoNegocio(
      { ...DEAL_BASE, custom_fields: { titulo: "Anúncio no portal", etapa: "Fundação" } },
      pipeline,
      "BRL",
    );
    expect(lead.titulo).toBe("Aluguel — apartamento no Centro");
    expect(lead.etapa).toBe("Sent proposal");


    // significa o título do negócio, e o vazio é pendência, não outro dado.
    const withoutTitle = dadosDoNegocio(
      { ...DEAL_BASE, titulo: null, custom_fields: { titulo: "Anúncio no portal" } },
      pipeline,
      "BRL",
    );
    expect(withoutTitle).not.toHaveProperty("titulo");

    const notDeclared = dadosDoNegocio(
      { ...DEAL_BASE, custom_fields: { responsavel_nome: "importado por API" } },
      null,
      "BRL",
    );
    expect(notDeclared.responsavel_nome).toBe("Ana Souza");
  });

  it("REGRESSÃthe: without negócio (lead_id nulo or reading falhando) the dataset é the of hoje, without `lead`", () => {
    const withoutDeal = montarDadosDoDocumento(PROPOSAL_BASE, null);
    expect(withoutDeal).not.toHaveProperty("lead");
    expect(montarDadosDoDocumento(PROPOSAL_BASE, null, null)).toEqual(withoutDeal);

    expect(montarDadosDoDocumento(PROPOSAL_BASE, null, {})).toEqual(withoutDeal);
    expect(montarDadosDoDocumento(PROPOSAL_BASE, null, dadosDoNegocio(
      { titulo: null, etapa: null, responsavel_nome: null, responsavel_telefone: null, moeda: null, custom_fields: null },
      null,
      "BRL",
    ))).toEqual(withoutDeal);
  });
});
