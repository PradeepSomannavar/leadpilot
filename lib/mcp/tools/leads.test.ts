import { describe, expect, it } from "vitest";
import { z } from "zod";

import { updateLeadSchema } from "@/lib/schemas/leads";

import { crmMoveLeadStage, crmUpdateLead } from "./leads";


function asOHandlerDoes(entry: Record<string, unknown>) {
  const ofShape = z.object(crmUpdateLead.inputSchema).parse(entry);
  const { lead_id: _ignored, ...rest } = ofShape as Record<string, unknown>;
  return updateLeadSchema.parse(rest);
}

const LEAD_ID = "11111111-2222-4333-8444-555555555555";

describe("crm_update_lead — fields personalizados of the funil", () => {
  it("leva the valor até the schema that the handler usa", () => {
    const output = asOHandlerDoes({
      lead_id: LEAD_ID,
      custom_fields: { prescritor: "Dra. Ana", forma_farmaceutica: "capsula" },
    });

    expect(output.custom_fields).toEqual({
      prescritor: "Dra. Ana",
      forma_farmaceutica: "capsula",
    });
  });

  it("aceita any chave, porque quem the nomeia é the dono of the funil", () => {


    const output = asOHandlerDoes({
      lead_id: LEAD_ID,
      custom_fields: { metragem: 82, aceita_permuta: true, ativos: null },
    });

    expect(output.custom_fields).toEqual({
      metragem: 82,
      aceita_permuta: true,
      ativos: null,
    });
  });

  it("continues descartando chave that the tool nãthe declara (controle)", () => {


    const output = asOHandlerDoes({
      lead_id: LEAD_ID,
      title: "Fórmula da Dra. Ana",
      campo_que_ninguem_declarou: "some aqui",
    });

    expect(output).not.toHaveProperty("campo_que_ninguem_declarou");
    expect(output.title).toBe("Fórmula da Dra. Ana");
  });

  it("continues opcional — mexer só in tags nãthe obriga the mandar custom_fields", () => {
    const output = asOHandlerDoes({ lead_id: LEAD_ID, tags: ["controlado"] });

    expect(output.tags).toEqual(["controlado"]);
    expect(output.custom_fields).toBeUndefined();
  });
});


describe("crm_move_lead_stage — reason of ganho (#1536)", () => {
  it("declara won_reason in the shape of the tool (without isto, the valor é descartado before of the schema)", () => {
    const ofShape = z.object(crmMoveLeadStage.inputSchema).parse({
      lead_id: LEAD_ID,
      to_stage_id: LEAD_ID,
      won_reason: "Renovação anual",
    });
    expect(ofShape).toMatchObject({ won_reason: "Renovação anual" });
  });

  it("continues aceitando without won_reason — the movimento comum nãthe muda", () => {
    const ofShape = z.object(crmMoveLeadStage.inputSchema).parse({
      lead_id: LEAD_ID,
      to_stage_id: LEAD_ID,
    });
    expect(ofShape).not.toHaveProperty("won_reason");
  });
});

describe("crm_move_lead_stage — reason of the perda (#917)", () => {
  it("declara lost_reason in the shape of the tool (without isto, the valor é descartado and the database rejection the perda)", () => {
    const ofShape = z.object(crmMoveLeadStage.inputSchema).parse({
      lead_id: LEAD_ID,
      to_stage_id: LEAD_ID,
      lost_reason: "Sem retorno",
    });
    expect(ofShape).toMatchObject({ lost_reason: "Sem retorno" });
  });

  it("continues aceitando without lost_reason — the movimento comum nãthe muda", () => {
    const ofShape = z.object(crmMoveLeadStage.inputSchema).parse({
      lead_id: LEAD_ID,
      to_stage_id: LEAD_ID,
    });
    expect(ofShape).not.toHaveProperty("lost_reason");
  });

  it("aceita lost_reason vazio — quem decide the rejection é reason-of the-perda.ts, nãthe the zod", () => {
    const r = z.object(crmMoveLeadStage.inputSchema).safeParse({
      lead_id: LEAD_ID,
      to_stage_id: LEAD_ID,
      lost_reason: "",
    });
    expect(r.success).toBe(true);
  });
});
