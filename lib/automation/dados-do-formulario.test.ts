import { describe, it, expect } from "vitest";

import { dadosDoFormularioDoContexto } from "@/lib/automation/dados-do-formulario";
import type { ActionCtx } from "@/lib/automation/types";

const ORG = "00000000-0000-4000-8000-000000000001";
const PIPELINE = "00000000-0000-4000-8000-0000000000aa";

function adminFake(
  tables: Record<string, unknown>,
  filters: Array<[string, string, unknown]> = [],
) {
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {};
      const returnValue = () => chain;
      chain.select = returnValue;
      chain.order = returnValue;
      chain.limit = returnValue;
      chain.eq = (column: string, value: unknown) => {
        filters.push([table, column, value]);
        return chain;
      };
      chain.maybeSingle = async () => ({ data: tables[table] ?? null, error: null });
      return chain;
    },
  } as unknown as ActionCtx["admin"];
}

function ctx(admin: ActionCtx["admin"], lead: Record<string, unknown> | undefined): ActionCtx {
  return {
    admin,
    organizationId: ORG,
    ruleId: "r1",
    context: { lead, contact: { name: "Maria Teste", phone_number: "+5511988887777" } },
  } as unknown as ActionCtx;
}

const pipeline = {
  settings: {
    fields: [
      { key: "servico", label: "Serviço que precisa", type: "select" },
      { key: "message", label: "Message", type: "textarea" },
    ],
  },
};

describe("dadosDoFormularioDoContexto — pipeline labels replace raw keys", () => {
  it("registered fields use labels; unregistered fields keep keys", async () => {
    const admin = adminFake({
      webhook_lead_captures: {
        fields: { servico: "projeto_customizado", message: "quero orçamento", qtd: "3" },
        utm: {},
        source_name: "Website",
      },
      crm_pipelines: pipeline,
    });
    const r = await dadosDoFormularioDoContexto(ctx(admin, { id: "l1", pipeline_id: PIPELINE }));
    expect(r.dados).toMatchObject({
      Name: "Maria Teste",
      "Serviço que precisa": "projeto_customizado",
      Message: "quero orçamento",
      qtd: "3",
    });
    expect(r.dados).not.toHaveProperty("servico");
    expect(r.origemDaAbordagem).toBe("formulario");
  });

  it("fallback without a capture also uses labels", async () => {
    const admin = adminFake({ crm_pipelines: pipeline });
    const r = await dadosDoFormularioDoContexto(
      ctx(admin, { id: "l1", pipeline_id: PIPELINE, custom_fields: { servico: "consultoria" } }),
    );
    expect(r.dados["Serviço que precisa"]).toBe("consultoria");
    expect(r.origemDaAbordagem).toBe("automacao");
  });

  it("without registered definitions, the model receives raw keys as before", async () => {
    const admin = adminFake({
      webhook_lead_captures: { fields: { servico: "x" }, utm: {}, source_name: "Website" },
      crm_pipelines: { settings: {} },
    });
    const r = await dadosDoFormularioDoContexto(ctx(admin, { id: "l1", pipeline_id: PIPELINE }));
    expect(r.dados.servico).toBe("x");
  });

  it("lead without a pipeline in context neither queries pipelines nor crashes", async () => {
    const admin = adminFake({
      webhook_lead_captures: { fields: { servico: "x" }, utm: {}, source_name: "Website" },
    });
    const r = await dadosDoFormularioDoContexto(ctx(admin, { id: "l1" }));
    expect(r.dados.servico).toBe("x");
  });

  it("pipeline reads filter organization: service role cannot trust a bare ID", async () => {
    const filters: Array<[string, string, unknown]> = [];
    const admin = adminFake({ crm_pipelines: pipeline }, filters);
    await dadosDoFormularioDoContexto(ctx(admin, { id: "l1", pipeline_id: PIPELINE }));
    expect(filters).toContainEqual(["crm_pipelines", "organization_id", ORG]);
    expect(filters).toContainEqual(["crm_pipelines", "id", PIPELINE]);
  });

  it("a label colliding with contact data does not overwrite it", async () => {
    const admin = adminFake({
      webhook_lead_captures: { fields: { nome_do_cliente: "Other" }, utm: {}, source_name: "Website" },
      crm_pipelines: {
        settings: { fields: [{ key: "nome_do_cliente", label: "Name", type: "text" }] },
      },
    });
    const r = await dadosDoFormularioDoContexto(ctx(admin, { id: "l1", pipeline_id: PIPELINE }));
    expect(r.dados.Name).toBe("Maria Teste");
  });
});
