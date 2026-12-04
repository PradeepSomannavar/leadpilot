import { describe, expect, it } from "vitest";

import { lerLeadsDoFormularioMeta } from "./payload";
import {
  ESPERADO_DO_EXEMPLO,
  PAYLOAD_DOCUMENTADO_DA_META,
  entregaDoLeadAds,
} from "./payload-de-exemplo";

describe("lerLeadsDoFormularioMeta", () => {
  it("reads documented Meta payload: identity, answers and signal timestamp", () => {
    const read = lerLeadsDoFormularioMeta(PAYLOAD_DOCUMENTADO_DA_META);
    expect(read.ok).toBe(true);
    if (!read.ok) return;

    expect(read.descartados).toEqual([]);
    expect(read.leads).toHaveLength(1);
    const lead = read.leads[0]!;

    expect(lead.leadgenId).toBe(ESPERADO_DO_EXEMPLO.leadgenId);
    expect(lead.formId).toBe(ESPERADO_DO_EXEMPLO.formId);
    expect(lead.pageId).toBe(ESPERADO_DO_EXEMPLO.pageId);
    expect(lead.adId).toBe(ESPERADO_DO_EXEMPLO.adId);
    expect(lead.campaignId).toBe(ESPERADO_DO_EXEMPLO.campaignId);
    expect(lead.entradaEm).toBe(1793448000);
    expect(lead.criadoEm).toBe(1793447940);

    expect(lead.nome).toBe(ESPERADO_DO_EXEMPLO.nome);


    expect(lead.telefone).toBe(ESPERADO_DO_EXEMPLO.telefone);
    expect(lead.email).toBe(ESPERADO_DO_EXEMPLO.email);


    expect(lead.respostas.map((r) => r.campo)).toEqual([
      "full_name",
      "phone_number",
      "email",
      "qual_o_seu_objetivo",
      "cidade",
    ]);

    expect(lead.campos).toEqual({
      qual_o_seu_objetivo: "Comprar nos próximos 30 dias",
      cidade: "São Paulo",
    });
  });

  it("without field_data returns ANONYMOUS lead: entry point decides after lookup", () => {
    const read = lerLeadsDoFormularioMeta(entregaDoLeadAds({ comRespostas: false }));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.descartados).toEqual([]);
    expect(read.leads).toHaveLength(1);
    const lead = read.leads[0]!;
    expect(lead.leadgenId).toBe(ESPERADO_DO_EXEMPLO.leadgenId);
    expect(lead.pageId).toBe(ESPERADO_DO_EXEMPLO.pageId);
    expect(lead.respostas).toEqual([]);
    expect(lead.nome).toBeNull();
    expect(lead.telefone).toBeNull();
    expect(lead.email).toBeNull();
    expect(lead.campos).toEqual({});
  });

  it("without leadgen_id: named discard, not identity-less lead", () => {
    const read = lerLeadsDoFormularioMeta(entregaDoLeadAds({ comLeadgenId: false }));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.leads).toEqual([]);
    expect(read.descartados).toEqual([{ leadgenId: null, motivo: "sem_leadgen_id" }]);
  });

  it("non-leadgen change ignored: same endpoint subscribes to other events", () => {
    const body = JSON.stringify({
      object: "page",
      entry: [{ id: "102938475657483", time: 1793448000, changes: [{ field: "feed", value: {} }] }],
    });
    const read = lerLeadsDoFormularioMeta(body);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.leads).toEqual([]);
    expect(read.descartados).toEqual([]);
  });

  it("invalid JSON does not throw: `json_invalido`", () => {
    expect(lerLeadsDoFormularioMeta("{ isso não é json")).toEqual({
      ok: false,
      motivo: "json_invalido",
    });

    expect(lerLeadsDoFormularioMeta("42")).toEqual({ ok: false, motivo: "json_invalido" });
  });

  it("unrecognized phone becomes null while raw answer stays visible", () => {
    const read = lerLeadsDoFormularioMeta(entregaDoLeadAds({ telefone: "não tenho" }));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const lead = read.leads[0]!;
    expect(lead.telefone).toBeNull();


    expect(lead.respostas).toContainEqual({ campo: "phone_number", valor: "não tenho" });
  });

  it("combines two-part name without `full_name`", () => {
    const body = JSON.stringify({
      object: "page",
      entry: [
        {
          id: "102938475657483",
          time: 1793448000,
          changes: [
            {
              field: "leadgen",
              value: {
                leadgen_id: "123",
                field_data: [
                  { name: "first_name", values: ["Maria"] },
                  { name: "last_name", values: ["Souza"] },
                  { name: "telefone", values: ["+5511988887777"] },
                ],
              },
            },
          ],
        },
      ],
    });
    const read = lerLeadsDoFormularioMeta(body);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.leads[0]?.nome).toBe("Maria Souza");


    expect(read.leads[0]?.telefone).toBe("+5511988887777");
  });
});
