import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const seam = read("lib/agent-engine/edge/llm/run-model-call.ts");
const shift = read("lib/agent-engine/agent/inbound-turn.ts");

describe("seam: finishReason arrives in both branches", () => {
  it("the seam type REQUIRES finishReason (removing turns into a type error immediately)", () => {
    expect(seam).toMatch(
      /'text' \| 'usage' \| 'response' \| 'responseMessages' \| 'steps' \| 'toolCalls' \| 'finishReason'/,
    );
  });

  it("the subscription branch captures streamed.finishReason in Promise.all and passes it in the result", () => {


    expect(seam).toMatch(/\[text, usage, response, steps, responseMessages, toolCalls, finishReason\] = await Promise\.all\(\[/);
    expect(seam).toMatch(/streamed\.finishReason,/);
    expect(seam).toMatch(/toolCalls,\s*\n\s*finishReason,\s*\n\s*\} satisfies ResultadoDoModeloDoSeam/);
  });
});

describe("shift: detection, limited retry and visible terminal failure", () => {
  it("detect truncation by finishReason === 'length' with distinct log", () => {
    expect(shift).toContain("const saidaTruncada = turn.result.finishReason === 'length';");
    expect(shift).toMatch(/runLog\.warn\('output_truncated — resposta do modelo cortada no teto de tokens'/);
  });

  it("terminal failure requires truncation WITHOUT any message dispatched", () => {
    const i = shift.indexOf("output_truncated_recovered_failed");
    expect(i).toBeGreaterThan(-1);
    const block = shift.slice(i - 700, i);
    expect(block).toContain("saidaTruncada");
    expect(block).toContain("outcomes.length === 0");
    expect(block).toContain("seq === 0");
    expect(block).toContain("!vetoIrrevogavel");
  });

  it("exempts every LEGITIMATE reason for silence — only the trickery remains", () => {
    const i = shift.indexOf("output_truncated_recovered_failed");
    const block = shift.slice(i - 900, i);
    expect(block).toContain("!turnoDescartado");
    expect(block).toContain("!passouParaAEquipe");
    expect(block).toContain("!capDeEnvioAtingido()");


    expect(block).toContain("!vetoIrrevogavel");

    expect(block).toContain("!preview");
  });

  it("the terminal outcome opens a visible human case with its own cause", () => {

    expect(shift).toContain(
      "if (silencioSemRazaoLegitima && (saidaTruncada || correcaoTruncou || correcaoTentouEnviar || tetoNaCorrecao)) {",
    );
    const i = shift.indexOf("output_truncated_recovered_failed");


    const end = shift.indexOf("ROTEIRO: a pergunta pendente", i);
    expect(end).toBeGreaterThan(i);
    const block = shift.slice(i, end);
    expect(block).toContain("openCase(");

    expect(block).toContain("kind: 'problema'");


    expect(block).not.toContain("saida_truncada");
    expect(block).not.toContain("finish_reason=length");
    expect(block).toContain("source: 'guardrail_autofallback'");

    expect(shift).toContain("`${desfechoTerminal} — openCase lançou`");
  });

  it("retry is the ONE fix for the mute shift — there is no second recovery loop", () => {


    const i = shift.indexOf("output_truncated_recovered_failed");
    const block = shift.slice(i, i + 1600);
    expect(block).not.toContain("runModelCall");
    expect(block).not.toContain("runBeforeSend");
  });
});

describe("never partial: the schema cuts body/argument before executing", () => {
  it("send_message requires non-empty body (min(1)) — tool arg cut off does not execute", async () => {
    const { AGENT_TOOL_DEFS } = await import("@/lib/agent-engine/agent/inbound-turn");
    const body = AGENT_TOOL_DEFS.send_message.inputSchema.safeParse({ body: "" });
    expect(body.success).toBe(false);
    const ok = AGENT_TOOL_DEFS.send_message.inputSchema.safeParse({ body: "oi" });
    expect(ok.success).toBe(true);


  }, 120000);
});
