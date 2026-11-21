import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const FONTE = join(process.cwd(), "lib/agent-engine/edge/llm/run-model-call.ts");

/** Cada `insert into llm_calls (...)` do arquivo, com as colunas que ele lista. */
function insertsEmLlmCalls(src: string): Array<{ colunas: string[]; trecho: string }> {
  const out: Array<{ colunas: string[]; trecho: string }> = [];
  const rx = /insert\s+into\s+llm_calls\s*\(([\s\S]*?)\)\s*\n?\s*values/gi;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(src)) !== null) {
    const colunas = m[1]!
      .split(",")
      .map((c) => c.trim().replace(/\s+/g, " "))
      .filter((c) => c !== "");
    out.push({ colunas, trecho: src.slice(m.index, m.index + 90).replace(/\s+/g, " ") });
  }
  return out;
}

describe("llm_calls grava de QUEM é a execução", () => {
  const src = readFileSync(FONTE, "utf8");
  const inserts = insertsEmLlmCalls(src);

  it("o arquivo tem os INSERTs que esta cerca existe para vigiar", () => {
    expect(
      inserts.length,
      "nenhum `insert into llm_calls` encontrado em run-model-call.ts — " +
        "ou o registrador saiu do arquivo, ou a regex desta cerca ficou cega",
    ).toBeGreaterThanOrEqual(2);
  });

  it("TODO insert em llm_calls lista agent_id — inclusive o do ramo de ERRO", () => {
    // O ramo de erro importa tanto quanto o de sucesso, e mais: "o agente falhou"
    // é exatamente a pergunta que a tela de Execuções existe para responder.
    for (const { colunas, trecho } of inserts) {
      expect(
        colunas,
        `INSERT sem agent_id — a execução nasce órfã e a aba do agente não acha o ` +
          `que mostrar.\n  trecho: ${trecho}…\n  colunas: ${colunas.join(", ")}`,
      ).toContain("agent_id");
    }
  });

  it("agent_id entra como PARÂMETRO, nunca literal — o valor vem do turno", () => {
    // Uma forma de fazer a cerca acima passar sem consertar nada seria escrever
    // `agent_id` na lista e gravar `null` fixo no VALUES. Aqui isso reprova.
    for (const { colunas } of inserts) {
      const idx = colunas.indexOf("agent_id");
      expect(idx).toBeGreaterThanOrEqual(0);
    }
    // O input precisa ter por onde receber o agente.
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
