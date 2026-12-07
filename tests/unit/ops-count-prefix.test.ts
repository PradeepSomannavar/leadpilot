import { tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { serializeStablePrefix } from "@/lib/agent-engine/edge/llm/stable-prefix";
import { formatMeasurement, measurePrefix } from "@/scripts/ops-count-prefix.leitura";

const SECRET = "SEGREDO-DE-TESTE";

const tools = {
  curta: tool({ description: `curta ${SECRET}`, inputSchema: z.object({}) }),
  send_template: tool({
    description: `Envia um modelo aprovado ${SECRET}.`,
    inputSchema: z.object({ template: z.string(), variaveis: z.array(z.string()) }),
  }),
  longa: tool({
    description: `Uma ferramenta de descrição bem mais longa que as outras duas, de propósito. ${SECRET}`,
    inputSchema: z.object({ a: z.string(), b: z.number(), c: z.boolean(), d: z.array(z.string()) }),
  }),
};

const blocks = [
  ["playbook", `Você é o atendente. ${SECRET}`],
  ["memória da organização", ""],
  ["transparência", `Diga que é uma IA quando perguntarem. ${SECRET}`],
] as const;

describe("medirPrefixo", () => {
  it("measures with the knob of the scheme it receives: turned on, the tool with uuid weighs less", async () => {
    const withUuid = { ver: tool({ description: "Lê um lead.", inputSchema: z.object({ lead_id: z.string().uuid() }) }) };
    const enabled = await measurePrefix({ blocos: [], ferramentas: withUuid, esquemaSemPadrao: true });
    const disabled = await measurePrefix({ blocos: [], ferramentas: withUuid, esquemaSemPadrao: false });
    expect(enabled.ferramentas[0]!.chars).toBeLessThan(disabled.ferramentas[0]!.chars);
  });

  it("one line per tool, from largest to smallest", async () => {
    const m = await measurePrefix({ blocos: blocks, ferramentas: tools });
    expect(m.ferramentas.map((l) => l.nome)).toHaveLength(3);
    const chars = m.ferramentas.map((l) => l.chars);
    expect([...chars].sort((a, b) => b - a)).toEqual(chars);
    expect(m.ferramentas[0]!.nome).toBe("longa");
  });

  it("the lines add up to the canonical serialization of the prefix — nothing adds up to the count", async () => {
    const m = await measurePrefix({ blocos: blocks, ferramentas: tools });
    expect(m.totalFerramentas.chars).toBe((await serializeStablePrefix({ tools: tools })).length);
  });

  it("counts o200k tokens, and empty block does not become a line", async () => {
    const m = await measurePrefix({ blocos: blocks, ferramentas: tools });
    expect(m.blocos.map((b) => b.nome)).toEqual(["playbook", "transparência"]);
    for (const l of [...m.blocos, ...m.ferramentas]) expect(l.tokens).toBeGreaterThan(0);
    expect(m.totalBlocos.tokens).toBe(m.blocos.reduce((n, b) => n + b.tokens, 0));
  });

  it("formatted output takes names and numbers, never the content", async () => {
    const output = formatMeasurement(await measurePrefix({ blocos: blocks, ferramentas: tools }));
    expect(output).not.toContain(SECRET);
    expect(output).toContain("playbook");
    expect(output).toContain("longa");
  });

  it("tool that depends on channel or option is marked `condicional`", async () => {
    const m = await measurePrefix({ blocos: blocks, ferramentas: tools });
    expect(m.ferramentas.find((l) => l.nome === "send_template")?.condicional).toBe(true);
    expect(m.ferramentas.find((l) => l.nome === "longa")?.condicional).toBe(false);
    expect(formatMeasurement(m)).toMatch(/send_template.*condicional/);
  });
});
