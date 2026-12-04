import { describe, expect, it, vi } from "vitest";

import type { TemplateContract } from "@/lib/channels/meta/template-contract";
import {
  resolverVariaveisDoModelo,
  type DadosParaVariaveis,
} from "@/lib/channels/meta/variaveis-do-fluxo";
import { avancarEnrollmentAtivo, type AdminClient, type TickDeps } from "@/lib/followup/engine";
import { actionConfigSchema, type FlowGraph } from "@/lib/followup/graph-schema";
import type { EnrollmentRow } from "@/lib/followup/node-handlers";

function contract(slots: TemplateContract["slots"]): TemplateContract {
  return { name: "pedido_web", language: "es", parameterFormat: "POSITIONAL", slots };
}
const body = (key: string) => ({
  address: { kind: "body" as const },
  key,
  expects: "text" as const,
  contextBefore: "",
  contextAfter: "",
});
const DATA: DadosParaVariaveis = {
  nomeDoContato: "Maria José Pereira",
  camposDoNegocio: { produto_nome: "Cafeteira Elétrica", precio: 18990, vacio: "   " },
};

describe("1. resolution of variables", () => {
  it("⭐ first name, full name, text field and numeric field", () => {
    const r = resolverVariaveisDoModelo(
      contract([body("1"), body("2"), body("3"), body("4")]),
      {
        "1": { kind: "contact_first_name" },
        "2": { kind: "contact_name" },
        "3": { kind: "lead_custom", key: "produto_nome" },
        "4": { kind: "lead_custom", key: "precio" },
      },
      DATA,
    );
    expect(r).toEqual({
      ok: true,
      values: {
        "1": "Maria",
        "2": "Maria José Pereira",
        "3": "Cafeteira Elétrica",
        "4": "18990",
      },
    });
  });

  it("model without variable: empty values, as it always was", () => {
    expect(resolverVariaveisDoModelo(contract([]), undefined, DATA)).toEqual({
      ok: true,
      values: {},
    });
  });

  it("variable without origin, empty origin and non-existent field: refuse, naming each one", () => {
    const r = resolverVariaveisDoModelo(
      contract([body("1"), body("2"), body("3")]),
      { "2": { kind: "lead_custom", key: "vacio" }, "3": { kind: "lead_custom", key: "ciudad" } },
      DATA,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problemas).toEqual([
      "{{1}} without a source chosen in the step",
      '{{2}} empty for this contact (deal field "vacio")',
      '{{3}} empty for this contact (deal field "ciudad")',
    ]);
  });

  it("variable that is not text (header image) refuses: contact and deal have no image", () => {
    const r = resolverVariaveisDoModelo(
      contract([
        {
          address: { kind: "header" },
          key: "1",
          expects: "image",
          contextBefore: "",
          contextAfter: "",
        },
      ]),
      { "header:1": { kind: "contact_name" } },
      DATA,
    );
    expect(r).toEqual({
      ok: false,
      problemas: ["{{1}} in the header isn't text, and the flow only fills in text"],
    });
  });

  it("name that is just a phone number does not become a greeting", () => {
    const r = resolverVariaveisDoModelo(
      contract([body("1")]),
      { "1": { kind: "contact_first_name" } },
      {
        nomeDoContato: "+55 11 98765-4321",
        camposDoNegocio: {},
      },
    );
    expect(r.ok).toBe(false);
  });
});

describe("2. the graph stores the map", () => {
  it("accepts the model step with the variable map", () => {
    const r = actionConfigSchema.safeParse({
      mode: "template",
      template_id: "22222222-2222-4222-8222-222222222222",
      template_values: {
        "1": { kind: "contact_first_name" },
        "2": { kind: "lead_custom", key: "produto_nome" },
      },
    });
    expect(r.success).toBe(true);
  });

  it("reject invalid field key and unknown origin", () => {
    const base = { mode: "template", template_id: "22222222-2222-4222-8222-222222222222" };
    expect(
      actionConfigSchema.safeParse({
        ...base,
        template_values: { "1": { kind: "lead_custom", key: "1x; drop" } },
      }).success,
    ).toBe(false);
    expect(
      actionConfigSchema.safeParse({ ...base, template_values: { "1": { kind: "telefone" } } })
        .success,
    ).toBe(false);
  });

  it("the map only exists in model mode: in other modes the key is rejected", () => {
    expect(
      actionConfigSchema.safeParse({
        mode: "text",
        body: "oi",
        template_values: { "1": { kind: "contact_name" } },
      }).success,
    ).toBe(false);
  });
});

describe("3. The engine takes the map from the node to the shipping order", () => {
  const NOW = new Date("2026-10-02T12:00:00.000Z");
  const MAP = {
    "1": { kind: "contact_first_name" },
    "2": { kind: "lead_custom", key: "produto_nome" },
  } as const;

  const enrollment: EnrollmentRow = {
    id: "enr-1",
    organization_id: "org-1",
    pointer_id: "ptr-1",
    version_id: "ver-1",
    contact_id: "contact-1",
    conversation_id: null,
    current_node_id: "conf",
    status: "active",
    next_eval_at: NOW.toISOString(),
    claimed_until: null,
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    steps_taken: 1,
    outcome: null,
    cancel_reason: null,
    started_at: NOW.toISOString(),
    completed_at: null,
    updated_at: NOW.toISOString(),
  };

  it("⭐ the model step with map asks for sending with the map", async () => {
    const graph = {
      nodes: [
        {
          id: "conf",
          type: "action",
          config: {
            mode: "template",
            template_id: "22222222-2222-4222-8222-222222222222",
            template_values: MAP,
          },
        },
        { id: "fim", type: "end", config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "e1", source: "conf", target: "fim", priority: 0, condition: { type: "always" } },
      ],
    } as unknown as FlowGraph;
    const base = {
      loadFlowGraph: vi.fn(async () => graph),
      loadLeadFacts: vi.fn(async () => ({ lead_stage: null, tags: [] })),
      loadEnrollmentEvents: vi.fn(async () => []),
      insertEnrollmentEvent: vi.fn(async () => ({ inserted: true })),
    } as Record<string, unknown>;
    const db = new Proxy(base, {
      get: (target, keyLocal) => target[keyLocal as string] ?? (async () => null),
    }) as unknown as AdminClient;
    const enqueueJob = vi.fn(async (req: unknown) => {});
    const deps = { db, clock: () => NOW, enqueueJob } as unknown as TickDeps;

    await avancarEnrollmentAtivo(deps, enrollment);

    expect(enqueueJob).toHaveBeenCalledTimes(1);
    const order = enqueueJob.mock.calls[0]![0] as { payload: Record<string, unknown> };
    expect(order.payload.template_id).toBe("22222222-2222-4222-8222-222222222222");
    expect(order.payload.template_values).toEqual(MAP);
  });
});
