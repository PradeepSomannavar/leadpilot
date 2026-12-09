// lib/proposals/templates/importar.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const runModelCall = vi.hoisted(() => vi.fn());
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({ runModelCall }));

import { generateTemplateFromText } from "./importar";

const entry = { texto: "Proposta para a Imobiliária Rio...", pool: {} as never, cfg: {} as never, tenantId: "org-1" };

function respondWith(args: unknown) {
  runModelCall.mockResolvedValueOnce({ result: { toolCalls: [{ toolName: "propor_modelo", input: args }] } });
}

beforeEach(() => runModelCall.mockReset());

describe("gerarModeloDoTexto", () => {
  it("usa the ponto proposal_template_import and returns the ifções normalizadas", async () => {
    respondWith({
      nome: "Portal imobiliário",
      secoes: [
        { id: "Resumo Geral", title: "Summary", body: "Projeto {{project.name}} para {{client.company}}.", required: true, conditional: false },
        { id: "resumo_geral", title: "Resumo 2", body: "Outro texto.", required: false, conditional: true },
      ],
    });
    const r = await generateTemplateFromText(entry);
    expect(runModelCall).toHaveBeenCalledWith(entry.pool, entry.cfg, expect.objectContaining({ purpose: "proposal_template_import", tenantId: "org-1" }));
    expect(r?.nome).toBe("Portal imobiliário");
    expect(r?.sections.map((s) => s.id)).toEqual(["resumo_geral", "resumo_geral_2"]);
    expect(r?.sectionOrder).toEqual(["resumo_geral", "resumo_geral_2"]);
    expect(r?.sections[0]).toMatchObject({ titleEs: null, bodyEs: null, required: true });
  });

  it("model that nãthe chama the tool returns null", async () => {
    runModelCall.mockResolvedValueOnce({ result: { toolCalls: [] } });
    expect(await generateTemplateFromText(entry)).toBeNull();
  });

  it("formato inesperado returns null", async () => {
    respondWith({ nome: 3 });
    expect(await generateTemplateFromText(entry)).toBeNull();
  });

  it("the texto enviado à IA é cortado in 30.000 caracteres", async () => {
    respondWith({ nome: "X", secoes: [{ id: "a", title: "A", body: "b", required: true, conditional: false }] });
    await generateTemplateFromText({ ...entry, texto: "x".repeat(50000) });
    const message = runModelCall.mock.calls[0]![2].messages[0]!.content as string;
    expect(message.length).toBeLessThan(31000);
  });

  it("the sistema diz that LISTAS viram variável and that ifçãthe opcional é condicional", async () => {
    respondWith({ nome: "X", secoes: [{ id: "a", title: "A", body: "b", required: true, conditional: false }] });
    await generateTemplateFromText(entry);
    const system = runModelCall.mock.calls[0]![2].system as string;

    for (const path of ["scope.pages_list", "scope.features_list", "scope.integrations_list"]) {
      expect(system).toContain(`{{${path}}}`);
    }
    expect(system).toContain("conditional=true");
    expect(system).toContain("required=false");
  });
});
