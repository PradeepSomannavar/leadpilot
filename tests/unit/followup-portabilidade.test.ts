import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { FlowGraph, FlowNode } from "@/lib/followup/graph-schema";
import { validateFlowForPublish } from "@/lib/followup/validate-publish";
import {
  FORMATO_DO_ARQUIVO,
  arquivoDeFluxoSchema,
  idsCitados,
  montarArquivoDeFluxo,
  nomeDoArquivo,
  nomeDoImportado,
  problemasDoArquivo,
  reconciliarComAConta,
  zodNoIdioma,
  resolverPorNome,
  type ContextoDaConta,
  type NomesDaOrigem,
} from "@/lib/followup/portabilidade";

const STAGE_ORIGIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STAGE_DESTINATION = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TEMPLATE_ORIGIN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TEMPLATE_DESTINATION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const PERSON_ORIGIN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const FLOW_ORIGIN = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const post = { x: 0, y: 0 };

function graph(extra: FlowNode[]): FlowGraph {
  const nodes: FlowNode[] = [
    { id: "t1", type: "trigger", label: "Start", position: post, config: {} },
    ...extra,
    { id: "e1", type: "end", label: "End", position: post, config: { outcome: "exhausted" } },
  ];
  const edges = nodes.slice(0, -1).map((n, i) => ({
    id: `x${i}`,
    source: n.id,
    target: nodes[i + 1]!.id,
    priority: 0,
    condition: { type: "always" as const },
  }));
  return { nodes, edges };
}

const namesEmpty = (): NomesDaOrigem => ({
  stages: new Map(),
  templates: new Map(),
  flows: new Map(),
  event_types: new Map(),
});

const accountEmpty = (): ContextoDaConta => ({
  stages: new Map(),
  templates: new Map(),
  users: new Set(),
  flows: new Map(),
  event_types: new Map(),
});

function exportValue(g: FlowGraph, names = namesEmpty(), trigger: unknown = { kind: "manual" }) {
  return montarArquivoDeFluxo(
    {
      name: "Recuperação",
      surface: "followup",
      handoff_policy: "pause",
      trigger_config: trigger,
      graph: g,
    },
    names,
    new Date("2026-10-17T12:00:00Z"),
  );
}


function idaAndReturns(file: unknown) {
  const parsed = arquivoDeFluxoSchema.safeParse(JSON.parse(JSON.stringify(file)));
  if (!parsed.success) throw new Error(problemasDoArquivo(parsed.error).join("\n"));
  return parsed.data;
}

describe("export", () => {
  it("the exported file returns identically when imported", () => {
    const g = graph([
      {
        id: "w1",
        type: "wait",
        label: "Esperar 1 dia",
        position: post,
        config: { mode: "fixed", duration_ms: 86_400_000 },
      },
      {
        id: "a1",
        type: "action",
        label: "Message",
        position: post,
        config: { mode: "text", body: "Oi, {{contact.name}}!" },
      },
      {
        id: "tg",
        type: "edit_lead_tag",
        label: "Tag",
        position: post,
        config: { tags: ["retorno"] },
      },
    ]);
    const file = idaAndReturns(exportValue(g));
    expect(file.format).toBe(FORMATO_DO_ARQUIVO);
    expect(file.flow.graph).toEqual(g);
    expect(file.flow.trigger_config).toEqual({ kind: "manual" });
    expect(file.references).toBeUndefined();
  });

  it("the 'send with assigned conversation' option (#3974) is turned on, and the old file without it is turned off", () => {
    const g = graph([
      { id: "a1", type: "action", label: "Message", position: post, config: { mode: "text", body: "Hi!" } },
    ]);
    const enabled = montarArquivoDeFluxo(
      { name: "Stage", surface: "followup", handoff_policy: "pause", send_when_assigned: true, trigger_config: { kind: "manual" }, graph: g },
      namesEmpty(),
      new Date("2026-10-17T12:00:00Z"),
    );
    expect(idaAndReturns(enabled).flow.send_when_assigned).toBe(true);

    const old = JSON.parse(JSON.stringify(exportValue(g))) as { flow: Record<string, unknown> };
    delete old.flow.send_when_assigned;
    expect(idaAndReturns(old).flow.send_when_assigned).toBe(false);
  });

  it("takes the NAME of each step/model/flow mentioned, so that the import can find it in another account", () => {
    const g = graph([
      {
        id: "m1",
        type: "move_lead",
        label: "Move",
        position: post,
        config: { stage_id: STAGE_ORIGIN },
      },
      {
        id: "a1",
        type: "action",
        label: "Model",
        position: post,
        config: { mode: "template", template_id: TEMPLATE_ORIGIN },
      },
    ]);
    const names = namesEmpty();
    names.stages.set(STAGE_ORIGIN, "Proposta · Funil de Vendas");
    names.templates.set(TEMPLATE_ORIGIN, "Boas-vindas");
    const file = exportValue(g, names);
    expect(file.references).toEqual({
      stages: { [STAGE_ORIGIN]: "Proposta · Funil de Vendas" },
      templates: { [TEMPLATE_ORIGIN]: "Boas-vindas" },
    });
  });

  it("trigger that doesn't parse comes out as manual — the file always comes back", () => {
    const file = exportValue(graph([]), namesEmpty(), { kind: "inexistente" });
    expect(idaAndReturns(file).flow.trigger_config).toEqual({ kind: "manual" });
  });

  it("file name without accent or character that the file system refuses", () => {
    expect(nomeDoArquivo("Recuperação / Carrinho: 2ª vez")).toBe(
      "recuperacao-carrinho-2-vez.fluxo.json",
    );
    expect(nomeDoArquivo("***")).toBe("fluxo.fluxo.json");
  });

  it("idsCitados reads condition step, booking model, person, next flow and step trigger", () => {
    const g = graph([
      {
        id: "c1",
        type: "condition",
        label: "Etapa?",
        position: post,
        config: {
          combinator: "and",
          checks: [{ field: "lead_stage", op: "eq", value: STAGE_ORIGIN }],
        },
      },
      {
        id: "a1",
        type: "action",
        label: "AI",
        position: post,
        config: { mode: "ai_message", prompt_hint: "retome", fallback_template_id: TEMPLATE_ORIGIN },
      },
      {
        id: "it",
        type: "internal_task",
        label: "Turn on",
        position: post,
        config: {
          titulo: "Turn on",
          vence_em_dias: 1,
          atribuir_a: { usuario_id: PERSON_ORIGIN },
          prioridade: "medium",
        },
      },
    ]);
    g.nodes[g.nodes.length - 1] = {
      id: "e1",
      type: "end",
      label: "End",
      position: post,
      config: {
        outcome: "converted",
        ao_finalizar: { tipo: "proximo_fluxo", fluxo: FLOW_ORIGIN },
      },
    };
    const ids = idsCitados(g, { kind: "stage_change", params: { stage_id: STAGE_DESTINATION } });
    expect([...ids.stages].sort()).toEqual([STAGE_ORIGIN, STAGE_DESTINATION].sort());
    expect([...ids.templates]).toEqual([TEMPLATE_ORIGIN]);
    expect([...ids.users]).toEqual([PERSON_ORIGIN]);
    expect([...ids.flows]).toEqual([FLOW_ORIGIN]);
  });
});

describe("import: invalid file", () => {
  it("rejects what is not of this format, saying where", () => {
    const r = arquivoDeFluxoSchema.safeParse({ format: "outro", version: 1, flow: {} });
    expect(r.success).toBe(false);
    if (!r.success) {
      const problems = problemasDoArquivo(r.error);
      expect(problems.some((p) => p.startsWith("format"))).toBe(true);
    }
  });

  it("rejects graph with edge for non-existent node — the same ratchet as the editor", () => {
    const g = graph([]);
    g.edges.push({
      id: "solta",
      source: "t1",
      target: "nao-existe",
      priority: 0,
      condition: { type: "always" },
    });
    const r = arquivoDeFluxoSchema.safeParse(JSON.parse(JSON.stringify(exportValue(g))));
    expect(r.success).toBe(false);
    if (!r.success) expect(problemasDoArquivo(r.error).join("\n")).toContain("nao-existe");
  });

  it("refuses to wait below the 5-minute floor, with the path to the field", () => {
    const file = JSON.parse(JSON.stringify(exportValue(graph([]))));
    file.flow.graph.nodes.splice(1, 0, {
      id: "w1",
      type: "wait",
      label: "Wait",
      position: post,
      config: { mode: "fixed", duration_ms: 1000 },
    });
    const r = arquivoDeFluxoSchema.safeParse(file);
    expect(r.success).toBe(false);
    if (!r.success)
      expect(problemasDoArquivo(r.error)[0]).toMatch(/^flow\.graph\.nodes\.1\.config/);
  });
});

describe("import: problems come out in the language of the reader", () => {


  function fileBroken() {
    const file = JSON.parse(
      JSON.stringify(
        exportValue(
          graph([
            { id: "m1", type: "action", label: "Model", position: post, config: { mode: "template", template_id: TEMPLATE_ORIGIN } },
            { id: "a2", type: "action", label: "Text", position: post, config: { mode: "text", body: "Oi" } },
          ]),
        ),
      ),
    );
    file.flow.graph.nodes[1].config.template_id = "nao-e-uuid";
    delete file.flow.graph.nodes[2].config;
    return file;
  }


  it("file of another format: no lines are in English", () => {
    const r = arquivoDeFluxoSchema.safeParse({ format: "outro", version: 1, flow: {} }, zodNoIdioma("en"));
    expect(r.success).toBe(false);
    if (!r.success)
      expect(problemasDoArquivo(r.error)).toEqual([
        'format: Invalid input: expected "followup_flow"',
        "flow.name: Invalid input: expected string, received undefined",
        "flow.graph: Invalid input: expected object, received undefined",
      ]);
  });

});

describe("import: references", () => {
  it("in the same account, every id exists and nothing changes", () => {
    const g = graph([
      {
        id: "m1",
        type: "move_lead",
        label: "Move",
        position: post,
        config: { stage_id: STAGE_ORIGIN },
      },
    ]);
    const account = accountEmpty();
    account.stages.set(STAGE_ORIGIN, "Proposta · Funil de Vendas");
    const r = reconciliarComAConta(idaAndReturns(exportValue(g)), account);
    expect(r.graph).toEqual(g);
    expect(r.pendencias).toEqual([]);
  });

  it("in another account, the step is remapped by name (without accent and without box)", () => {
    const g = graph([
      {
        id: "m1",
        type: "move_lead",
        label: "Move",
        position: post,
        config: { stage_id: STAGE_ORIGIN },
      },
    ]);
    const names = namesEmpty();
    names.stages.set(STAGE_ORIGIN, "Negociação · Funil de Vendas");
    const account = accountEmpty();
    account.stages.set(STAGE_DESTINATION, "negociacao · funil de vendas");
    const r = reconciliarComAConta(idaAndReturns(exportValue(g, names)), account);
    const move = r.graph.nodes.find((n) => n.id === "m1");
    expect(move?.type === "move_lead" && move.config.stage_id).toBe(STAGE_DESTINATION);
    expect(r.pendencias).toEqual([
      {
        codigo: "etapa_remapeada",
        bloqueia: false,
        no: { id: "m1", label: "Move" },
        referencia: "Negociação · Funil de Vendas",
      },
    ]);
  });

  it("unparalleled stage becomes an empty field — and the publication refuses until the person chooses", () => {
    const g = graph([
      {
        id: "m1",
        type: "move_lead",
        label: "Move",
        position: post,
        config: { stage_id: STAGE_ORIGIN },
      },
    ]);
    const r = reconciliarComAConta(idaAndReturns(exportValue(g)), accountEmpty());
    const move = r.graph.nodes.find((n) => n.id === "m1");
    expect(move?.type === "move_lead" && move.config.stage_id).toBe("");
    expect(r.pendencias[0]).toMatchObject({ codigo: "etapa_nao_encontrada", bloqueia: true });
    const publication = validateFlowForPublish(r.graph, { etapas: new Map() });
    expect(publication.ok).toBe(false);
  });

  it("name that matches TWO steps is not kicked", () => {
    const fromHere = new Map([
      [STAGE_DESTINATION, "Proposta · Funil A"],
      [STAGE_ORIGIN, "Proposta · Funil B"],
    ]);
    expect(resolverPorNome("Proposta · Funil C", fromHere)).toBeNull();
    expect(resolverPorNome("Proposta · Funil A", fromHere)).toBe(STAGE_DESTINATION);
  });

  it("stage alone (without the same funnel) only matches when it is unique in the account", () => {
    const fromHere = new Map([[STAGE_DESTINATION, "Proposta · Vendas"]]);
    expect(resolverPorNome("Proposta · Comercial", fromHere)).toBe(STAGE_DESTINATION);
  });

  it("missing reservation model leaves the node; missing main model stays and blocks", () => {
    const g = graph([
      {
        id: "a1",
        type: "action",
        label: "AI",
        position: post,
        config: { mode: "ai_message", prompt_hint: "x", fallback_template_id: TEMPLATE_ORIGIN },
      },
      {
        id: "a2",
        type: "action",
        label: "Model",
        position: post,
        config: { mode: "template", template_id: TEMPLATE_ORIGIN },
      },
    ]);
    const r = reconciliarComAConta(idaAndReturns(exportValue(g)), accountEmpty());
    const ia = r.graph.nodes.find((n) => n.id === "a1");
    const template = r.graph.nodes.find((n) => n.id === "a2");
    expect(ia?.type === "action" && ia.config).toEqual({ mode: "ai_message", prompt_hint: "x" });
    expect(template?.type === "action" && template.config).toEqual({
      mode: "template",
      template_id: TEMPLATE_ORIGIN,
    });
    expect(r.pendencias.map((p) => [p.codigo, p.bloqueia])).toEqual([
      ["modelo_reserva_removido", false],
      ["modelo_nao_encontrado", true],
    ]);
  });

  it("template is remapped by title", () => {
    const g = graph([
      {
        id: "a2",
        type: "action",
        label: "Model",
        position: post,
        config: { mode: "template", template_id: TEMPLATE_ORIGIN },
      },
    ]);
    const names = namesEmpty();
    names.templates.set(TEMPLATE_ORIGIN, "Boas-vindas");
    const account = accountEmpty();
    account.templates.set(TEMPLATE_DESTINATION, "Boas-vindas");
    const r = reconciliarComAConta(idaAndReturns(exportValue(g, names)), account);
    const template = r.graph.nodes.find((n) => n.id === "a2");
    expect(
      template?.type === "action" && template.config.mode === "template" && template.config.template_id,
    ).toBe(TEMPLATE_DESTINATION);
  });

  it("person from another account becomes “lead owner”", () => {
    const g = graph([
      {
        id: "it",
        type: "internal_task",
        label: "Turn on",
        position: post,
        config: {
          titulo: "Turn on",
          vence_em_dias: 1,
          atribuir_a: { usuario_id: PERSON_ORIGIN },
          prioridade: "medium",
        },
      },
    ]);
    const r = reconciliarComAConta(idaAndReturns(exportValue(g)), accountEmpty());
    const task = r.graph.nodes.find((n) => n.id === "it");
    expect(task?.type === "internal_task" && task.config.atribuir_a).toBe("dono_do_lead");
    expect(r.pendencias[0]).toMatchObject({ codigo: "responsavel_trocado", bloqueia: false });
  });

  it("next missing flow becomes «nothing»", () => {
    const g = graph([]);
    g.nodes[g.nodes.length - 1] = {
      id: "e1",
      type: "end",
      label: "End",
      position: post,
      config: {
        outcome: "converted",
        ao_finalizar: { tipo: "proximo_fluxo", fluxo: FLOW_ORIGIN },
      },
    };
    const r = reconciliarComAConta(idaAndReturns(exportValue(g)), accountEmpty());
    const end = r.graph.nodes.find((n) => n.id === "e1");
    expect(end?.type === "end" && end.config.ao_finalizar).toEqual({ tipo: "nada" });
  });

  it("unmatched step trigger returns to manual (preserving cancel_on_reply) and blocks", () => {
    const file = idaAndReturns(
      exportValue(graph([]), namesEmpty(), {
        kind: "stage_change",
        params: { stage_id: STAGE_ORIGIN },
        cancel_on_reply: true,
      }),
    );
    const r = reconciliarComAConta(file, accountEmpty());
    expect(r.trigger_config).toEqual({ kind: "manual", cancel_on_reply: true });
    expect(r.pendencias).toEqual([{ codigo: "gatilho_trocado_para_manual", bloqueia: true }]);
  });

  it("step trigger is remapped by name", () => {
    const names = namesEmpty();
    names.stages.set(STAGE_ORIGIN, "Ganho · Vendas");
    const account = accountEmpty();
    account.stages.set(STAGE_DESTINATION, "Ganho · Vendas");
    const file = idaAndReturns(
      exportValue(graph([]), names, { kind: "stage_change", params: { stage_id: STAGE_ORIGIN } }),
    );
    const r = reconciliarComAConta(file, account);
    expect(r.trigger_config).toEqual({ kind: "stage_change", params: { stage_id: STAGE_DESTINATION } });
  });

  it("fault trigger with missing type DOES NOT extend to all types: returns to manual", () => {
    const file = idaAndReturns(
      exportValue(graph([]), namesEmpty(), {
        kind: "appointment_no_show",
        params: { event_type_ids: [STAGE_ORIGIN] },
      }),
    );
    const r = reconciliarComAConta(file, accountEmpty());
    expect(r.trigger_config.kind).toBe("manual");
  });
});

describe("name of the imported", () => {
  it("keeps the name free and suffixes the busy", () => {
    expect(nomeDoImportado("Recuperação", [])).toBe("Recuperação");
    expect(nomeDoImportado("Recuperação", ["Recuperação"])).toBe("Recuperação (importado)");
    expect(nomeDoImportado("Recuperação", ["Recuperação", "Recuperação (importado)"])).toBe(
      "Recuperação (importado 2)",
    );
    expect(nomeDoImportado("x".repeat(80), ["x".repeat(80)]).length).toBeLessThanOrEqual(80);
  });
});

describe("the documentation example", () => {
  it("docs/features/exemplos/produto-de-examlo.produto.json is a valid and publishable file", () => {
    const bruto = JSON.parse(
      readFileSync(
        join(process.cwd(), "docs/features/exemplos/fluxo-de-exemplo.fluxo.json"),
        "utf8",
      ),
    );
    const file = idaAndReturns(bruto);
    const r = reconciliarComAConta(file, accountEmpty());
    expect(r.pendencias).toEqual([]);
    expect(validateFlowForPublish(r.graph, {}).ok).toBe(true);
  });
});
