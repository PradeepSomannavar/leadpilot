import { describe, expect, it } from "vitest";

import {
  criarColetorDeFerramentas,
  envolverFerramentasComTraco,
} from "../../lib/agent-engine/agent/traco-do-turno";
import type { ToolSet } from "../../lib/agent-engine/edge/llm/run-model-call";

function ferramenta(execute: (input: unknown, options: unknown) => unknown) {
  return { description: "teste", parameters: {}, execute };
}

function relogioDeMentira(): () => number {
  let t = 0;
  return () => {
    t += 5;
    return t;
  };
}

async function executar(resultado: unknown) {
  const tools = { crm_create_lead: ferramenta(() => resultado) } as unknown as ToolSet;
  const coletor = criarColetorDeFerramentas();
  const envolvidas = envolverFerramentasComTraco(tools, coletor, relogioDeMentira());
  const devolvido = await (
    envolvidas.crm_create_lead as { execute: (i: unknown, o: unknown) => unknown }
  ).execute({}, {});
  return { chamada: coletor.listar()[0], devolvido };
}

describe("traço do turno — recusa da ferramenta não é ok (#4342)", () => {
  it("`{ erro: 'sem_destino', mensagem }` vira falhou, com o CÓDIGO no traço", async () => {
    const { chamada, devolvido } = await executar({
      erro: "sem_destino",
      mensagem: "esta receita não aponta para nenhum funil — escolha o funil antes de criar o negócio.",
    });

    expect(chamada).toMatchObject({
      nome: "crm_create_lead",
      estado: "falhou",
      codigo: "sem_destino",
    });
    expect(chamada?.erro).toContain("não aponta para nenhum funil");
    // O envoltório OBSERVA: devolve o mesmo objeto que a ferramenta devolveu.
    expect(devolvido).toMatchObject({ erro: "sem_destino" });
  });

  it("`{ permitido: false, motivo }` (recusa do handler) também é falhou, com o motivo", async () => {
    const { chamada } = await executar({
      permitido: false,
      motivo: "fora_da_conversa",
      mensagem: "esta conversa é com outra pessoa.",
    });

    expect(chamada).toMatchObject({
      estado: "falhou",
      codigo: "fora_da_conversa",
    });
  });

  it("`{ error }` (recusa que a ponte devolve ao modelo) também é falhou", async () => {
    const { chamada } = await executar({ error: "Role 'agent' insufficient (required: 'manager')" });

    expect(chamada).toMatchObject({ estado: "falhou" });
    expect(chamada?.erro).toContain("insufficient");
  });

  it("CONTROLE POSITIVO: negócio criado continua ok, sem código de recusa", async () => {
    const { chamada } = await executar({ lead: { id: "11111111-1111-4111-8111-111111111111" } });

    expect(chamada).toMatchObject({ nome: "crm_create_lead", estado: "ok", erro: null });
    expect(chamada).not.toHaveProperty("codigo");
  });
});
