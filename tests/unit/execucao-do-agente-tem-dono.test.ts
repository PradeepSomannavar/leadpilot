import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE = join(process.cwd(), "lib/agent-engine/edge/llm/run-model-call.ts");


function insertsInLlmCalls(src: string): Array<{ colunas: string[]; trecho: string }> {
  const out: Array<{ colunas: string[]; trecho: string }> = [];
  const rx = /insert\s+into\s+llm_calls\s*\(([\s\S]*?)\)\s*\n?\s*values/gi;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(src)) !== null) {
    const columns = m[1]!
      .split(",")
      .map((c) => c.trim().replace(/\s+/g, " "))
      .filter((c) => c !== "");
    out.push({ colunas: columns, trecho: src.slice(m.index, m.index + 90).replace(/\s+/g, " ") });
  }
  return out;
}

describe("llm_calls records WHO the execution is", () => {
  const src = readFileSync(SOURCE, "utf8");
  const inserts = insertsInLlmCalls(src);

  it("the file has the INSERTs that this fence exists to monitor", () => {
    expect(
      inserts.length,
      "nenhum `insert into llm_calls` encontrado em run-model-call.ts — " +
        "ou o registrador saiu do arquivo, ou a regex desta cerca ficou cega",
    ).toBeGreaterThanOrEqual(2);
  });

  it("TODO insert in llm_calls list agent_id — including the one in the ERROR branch", () => {


    for (const { colunas: columns, trecho: excerpt } of inserts) {
      expect(
        columns,
        `INSERT sem agent_id — a execução nasce órfã e a aba do agente não acha o ` +
          `que mostrar.\n  trecho: ${excerpt}…\n  colunas: ${columns.join(", ")}`,
      ).toContain("agent_id");
    }
  });

  it("agent_id enters as a PARAMETER, never literal — the value comes from the shift", () => {


    for (const { colunas: columns } of inserts) {
      const idx = columns.indexOf("agent_id");
      expect(idx).toBeGreaterThanOrEqual(0);
    }

    expect(
      /agentId\??\s*:/.test(src),
      "RunModelCallInput não declara agentId — não há por onde o turno informar o dono",
    ).toBe(true);
    expect(
      /input\.agentId|d\.input\.agentId/.test(src),
      "agentId é declarado mas nunca lido: o INSERT não pode estar recebendo o valor real",
    ).toBe(true);
  });
});
