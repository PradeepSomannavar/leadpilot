import { z } from "zod";
import type pg from "pg";
import { tool, type ModelMessage, runModelCall, type LlmEdgeConfig } from "@/lib/agent-engine/edge/llm/run-model-call";
import type { ProposalItemInput } from "./tipos";
import { definirCaminho } from "./briefing-caminho";

export const mudancaSchema = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("editar_item"),
    item_id: z.string(),
    campo: z.enum(["descricao", "quantidade", "preco_unitario_cents", "desconto_cents"]),
    de: z.union([z.string(), z.number()]),
    para: z.union([z.string(), z.number()]),
  }),
  z.object({
    tipo: z.literal("remover_item"),
    item_id: z.string(),
    descricao: z.string(),
  }),
  z.object({
    tipo: z.literal("editar_proposta"),
    campo: z.enum(["valid_until", "condicoes", "titulo"]),
    de: z.string().nullable(),
    para: z.string(),
  }),
  z.object({
    tipo: z.literal("editar_briefing"),
    campo: z.string().min(1),
    de: z.string().nullable(),
    para: z.string(),
  }),
]);
export type Mudanca = z.infer<typeof mudancaSchema>;

const responseShape = {
  mudancas: z.array(mudancaSchema)
    .describe("The changes the instruction asks for — ONLY those, nothing that wasn't asked."),
  nao_entendido: z.string().nullable()
    .describe("Filled in when the instruction doesn't describe a change in this proposal."),
};

export interface EstadoDaProposta {
  titulo: string;
  condicoes: string | null;
  valid_until: string | null;
  itens: Array<ProposalItemInput & { id: string }>;
  briefing: Record<string, unknown>;
}

/**
 * Aplica uma lista de mudanças JÁ REVISADAS pela pessoa (vindas do POST
 * .../assistant, nunca geradas de novo aqui).
 */
export function aplicarMudancas(state: EstadoDaProposta, changes: readonly Mudanca[]): EstadoDaProposta {
  let newValue: EstadoDaProposta = { ...state, itens: state.itens.map((it) => ({ ...it })) };

  for (const m of changes) {
    if (m.tipo === "editar_item") {
      const idx = newValue.itens.findIndex((it) => it.id === m.item_id);
      if (idx === -1) continue;
      const item = newValue.itens[idx]!;
      const value = m.campo === "descricao" ? String(m.para) : Number(m.para);
      newValue = { ...newValue, itens: newValue.itens.map((it, i) => (i === idx ? { ...item, [m.campo]: value } : it)) };
    } else if (m.tipo === "remover_item") {
      newValue = { ...newValue, itens: newValue.itens.filter((it) => it.id !== m.item_id) };
    } else if (m.tipo === "editar_proposta") {
      newValue = { ...newValue, [m.campo]: m.para };
    } else if (m.tipo === "editar_briefing") {
      newValue = { ...newValue, briefing: definirCaminho(newValue.briefing, m.campo, m.para) };
    }
  }
  return newValue;
}

function promptOfState(state: EstadoDaProposta): string {
  const items = state.itens
    .map((it) => `- [${it.id}] ${it.descricao} — qty ${it.quantidade} × ${it.preco_unitario_cents === null ? "a definir" : `R$ ${(it.preco_unitario_cents / 100).toFixed(2)}`}, discount R$ ${(it.desconto_cents / 100).toFixed(2)}`)
    .join("\n");
  return [
    `Proposta atual:`,
    `Title: ${state.titulo}`,
    `Validade: ${state.valid_until ?? "not defined"}`,
    `Terms: ${state.condicoes ?? "nenhuma"}`,
    `Briefing atual (jsonb): ${JSON.stringify(state.briefing)}`,
    `Itens:`,
    items,
  ].join("\n");
}

export async function gerarMudancas(input: {
  instrucao: string;
  estado: EstadoDaProposta;
  pool: pg.Pool;
  cfg: LlmEdgeConfig;
  tenantId: string;
}): Promise<{ mudancas: Mudanca[]; nao_entendido: string | null }> {
  const messages: ModelMessage[] = [
    {
      role: "user",
      content: `${promptOfState(input.estado)}

User's instruction: ${input.instrucao}

ALWAYS call the propor_mudancas tool, even if the instruction doesn't describe any valid change — in that case, mudancas: [] and explain in nao_entendido.`,
    },
  ];

  const { result } = await runModelCall(input.pool, input.cfg, {
    tenantId: input.tenantId,
    purpose: "proposal_assistant",
    system:
      "You adjust a commercial proposal based on a short instruction, using the propor_mudancas tool. Return only the requested changes — never touch an item or field the instruction didn't mention. For briefing information (segment, service, stage, identity, audience, project goal), use type 'editar_briefing' with 'campo' as a dotted path (e.g.: project.name, project.objective, client.company_or_name, scope.pages_list) — they're the SAME names the final document uses, so the value shows up directly in the proposal.",
    messages,
    tools: {
      propor_mudancas: tool({
        inputSchema: z.object(responseShape),
        execute: async (args) => args,
      }),
    },
  });


  // topo é seguro aqui, ao contrário do caso multi-step do turno do agente …
  const call = result.toolCalls?.find((c) => c.toolName === "propor_mudancas");
  if (!call) {
    return { mudancas: [], nao_entendido: "The assistant couldn't interpret this instruction." };
  }
  const parsed = z.object(responseShape).safeParse(call.input);
  if (!parsed.success) {
    return { mudancas: [], nao_entendido: "The assistant returned an unexpected format." };
  }
  return parsed.data;
}
