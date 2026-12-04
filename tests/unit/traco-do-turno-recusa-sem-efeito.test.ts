import { describe, expect, it } from "vitest";

import {
  criarColetorDeFerramentas,
  envolverFerramentasComTraco,
} from "../../lib/agent-engine/agent/traco-do-turno";
import type { ToolSet } from "../../lib/agent-engine/edge/llm/run-model-call";

function tool(execute: (input: unknown, options: unknown) => unknown) {
  return { description: "teste", parameters: {}, execute };
}

function clockOfLie(): () => number {
  let t = 0;
  return () => {
    t += 5;
    return t;
  };
}

async function run(result: unknown) {
  const tools = { crm_create_lead: tool(() => result) } as unknown as ToolSet;
  const coletor = criarColetorDeFerramentas();
  const envolvidas = envolverFerramentasComTraco(tools, coletor, clockOfLie());
  const returned = await (
    envolvidas.crm_create_lead as { execute: (i: unknown, o: unknown) => unknown }
  ).execute({}, {});
  return { chamada: coletor.listar()[0], devolvido: returned };
}

describe("shift dash — tool refusal is not ok (#4342)", () => {
  it("`{ erro: 'sem_destino', mensagem }` turns failed, with CODE on dash", async () => {
    const { chamada: call, devolvido: returned } = await run({
      erro: "sem_destino",
      mensagem: "esta receita não aponta para nenhum funil — escolha o funil antes de criar o negócio.",
    });

    expect(call).toMatchObject({
      nome: "crm_create_lead",
      estado: "falhou",
      codigo: "sem_destino",
    });
    expect(call?.erro).toContain("não aponta para nenhum funil");

    expect(returned).toMatchObject({ erro: "sem_destino" });
  });

  it("`{ permitido: false, motivo }` (handler refusal) is also failed, with the reason", async () => {
    const { chamada: call } = await run({
      permitido: false,
      motivo: "fora_da_conversa",
      mensagem: "esta conversa é com outra pessoa.",
    });

    expect(call).toMatchObject({
      estado: "falhou",
      codigo: "fora_da_conversa",
    });
  });

  it("`{ error }` (refusal that the bridge returns to the model) is also failed", async () => {
    const { chamada: call } = await run({ error: "Role 'agent' insufficient (required: 'manager')" });

    expect(call).toMatchObject({ estado: "falhou" });
    expect(call?.erro).toContain("insufficient");
  });

  it("POSITIVE CONTROL: business created remains ok, without refusal code", async () => {
    const { chamada: call } = await run({ lead: { id: "11111111-1111-4111-8111-111111111111" } });

    expect(call).toMatchObject({ nome: "crm_create_lead", estado: "ok", erro: null });
    expect(call).not.toHaveProperty("codigo");
  });
});
