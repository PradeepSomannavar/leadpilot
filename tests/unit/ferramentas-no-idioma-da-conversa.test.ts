import { describe, expect, it } from "vitest";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";

type ComShape = { shape?: Record<string, { description?: string }> };

function descricoes(): Array<{ ferramenta: string; campo: string; texto: string }> {
  const out: Array<{ ferramenta: string; campo: string; texto: string }> = [];
  for (const [ferramenta, def] of Object.entries(AGENT_TOOL_DEFS)) {
    const shape = ((def as { inputSchema?: ComShape }).inputSchema as ComShape | undefined)?.shape ?? {};
    for (const [campo, schema] of Object.entries(shape)) {
      if (typeof schema?.description === "string") out.push({ ferramenta, campo, texto: schema.description });
    }
  }
  return out;
}

describe("ferramentas do agente — idioma", () => {
  it("nenhum campo manda escrever em português fixo", () => {
    const fixos = descricoes().filter((d) => /pt-br|em portugu[eê]s/i.test(d.texto));
    expect(fixos).toEqual([]);
  });

  it.each([
    ["send_message", "body"],
    ["search_knowledge", "query"],
    ["open_human_case", "summary"],
    ["open_human_case", "title"],
  ])("%s.%s pede o idioma da conversa", (ferramenta, campo) => {
    const d = descricoes().find((x) => x.ferramenta === ferramenta && x.campo === campo);
    expect(d, `${ferramenta}.${campo} existe`).toBeDefined();
    expect(d!.texto).toMatch(/in the language of the conversation with the lead/i);
  });
});
