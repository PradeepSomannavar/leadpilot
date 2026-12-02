import type { FlexibleSchema } from "ai";
import type { z } from "zod";
import { describe, expect, it } from "vitest";

import {
  AGENT_TOOL_DEFS,
  SCHEDULE_FOLLOWUP_COM_NEGOCIO,
} from "@/lib/agent-engine/agent/inbound-turn";
import { esquemaParaOProvedor } from "@/lib/agent-engine/edge/llm/stable-prefix";
import { shapeToZodObject } from "@/lib/ai/runtime/tools";
import { allTools } from "@/lib/mcp/tools";
import { COBERTA_PELA_NATIVA } from "@/lib/mcp/tools/ferramentas-do-harness";

const TOOLS: ReadonlyArray<{
  nome: string;
  description: string;
  schema: FlexibleSchema<unknown>;
}> = [
  ...allTools.map((t) => ({
    nome: t.name,
    description: t.description,
    schema: shapeToZodObject(t.inputSchema as Record<string, z.ZodTypeAny>),
  })),
  ...Object.entries(AGENT_TOOL_DEFS).map(([name, d]) => ({
    nome: name,
    description: d.description,
    schema: d.inputSchema,
  })),
  {
    nome: "schedule_followup",
    description: SCHEDULE_FOLLOWUP_COM_NEGOCIO.description,
    schema: SCHEDULE_FOLLOWUP_COM_NEGOCIO.inputSchema,
  },
];

describe("no tool mentions one that leaves the shift by name", () => {
  it("void guard: scan reaches catalog and natives", () => {
    expect(allTools.length).toBeGreaterThan(50);
    expect(TOOLS.map((f) => f.nome)).toContain("crm_book_appointment");
    expect(TOOLS.map((f) => f.nome)).toContain("crm_list_at_risk_leads");
    expect(TOOLS.map((f) => f.nome)).toContain("send_message");
  });

  it("⭐ description and .describe do not name tool covered by native", async () => {
    const quotes: string[] = [];
    for (const f of TOOLS) {
      const text = JSON.stringify({
        description: f.description,
        schema: await esquemaParaOProvedor(f.schema, { semPadrao: false }),
      });
      for (const coberta of Object.keys(COBERTA_PELA_NATIVA)) {
        if (coberta !== f.nome && text.includes(coberta)) quotes.push(`${f.nome} → ${coberta}`);
      }
    }
    expect(quotes, "troque o nome pelo conceito (ex.: 'a ferramenta de agendar retorno')").toEqual([]);
  });
});
