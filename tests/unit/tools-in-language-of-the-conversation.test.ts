import { describe, expect, it } from "vitest";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";

type WithShape = { shape?: Record<string, { description?: string }> };

function descriptions(): Array<{ ferramenta: string; campo: string; texto: string }> {
  const out: Array<{ ferramenta: string; campo: string; texto: string }> = [];
  for (const [tool, def] of Object.entries(AGENT_TOOL_DEFS)) {
    const shape = ((def as { inputSchema?: WithShape }).inputSchema as WithShape | undefined)?.shape ?? {};
    for (const [field, schema] of Object.entries(shape)) {
      if (typeof schema?.description === "string") out.push({ ferramenta: tool, campo: field, texto: schema.description });
    }
  }
  return out;
}

describe("agent tools — language", () => {
  it("No field requires writing in fixed Portuguese", () => {
    const fixed = descriptions().filter((d) => /pt-br|em portugu[eê]s/i.test(d.texto));
    expect(fixed).toEqual([]);
  });

  it.each([
    ["send_message", "body"],
    ["search_knowledge", "query"],
    ["open_human_case", "summary"],
    ["open_human_case", "title"],
  ])("%s.%s asks for the language of the conversation", (tool, field) => {
    const d = descriptions().find((x) => x.ferramenta === tool && x.campo === field);
    expect(d, `${tool}.${field} existe`).toBeDefined();
    expect(d!.texto).toMatch(/in the language of the conversation with the lead/i);
  });
});
