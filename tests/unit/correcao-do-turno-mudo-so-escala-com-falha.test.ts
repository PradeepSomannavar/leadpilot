import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { PASSOS_DA_CORRECAO } from "@/lib/agent-engine/agent/turno-mudo";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const shift = read("lib/agent-engine/agent/inbound-turn.ts");


const idxCorrectionConst = shift.indexOf("const correcaoDoTurnoMudoPedida =");
const idxCorrectionTruncou = shift.indexOf(
  "correcaoTruncou = correcao.result.finishReason === 'length';",
);
const idxCorrectionIf = shift.indexOf("if (correcaoDoTurnoMudoPedida) {");
const idxCorrectionExec = shift.indexOf(
  "mensagensDoTurno = [...mensagensDoTurno, pedidoDeCorrecao, ...correcao.result.responseMessages];",
);
const idxSilence = shift.indexOf("const silencioSemRazaoLegitima =");
const idxScript = shift.indexOf("ROTEIRO: a pergunta pendente");


const blockTerminal = () => {
  expect(idxSilence).toBeGreaterThan(-1);
  expect(idxScript).toBeGreaterThan(idxSilence);
  return shift.slice(idxSilence, idxScript);
};
const blockOfKeys = (text: string, idx: number): string => {
  const opens = text.indexOf("{", idx);
  expect(opens).toBeGreaterThan(idx);
  let background = 0;
  for (let i = opens; i < text.length; i += 1) {
    const c = text[i];
    if (c === "'" || c === '"' || c === "`") {
      for (i += 1; i < text.length && text[i] !== c; i += 1) {
        if (text[i] === "\\") i += 1;
      }
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (c === "{") background += 1;
    else if (c === "}") {
      background -= 1;
      if (background === 0) return text.slice(idx, i + 1);
    }
  }
  throw new Error(`bloco aberto em ${idx} sem chave de fechamento`);
};


const blockCorrection = () => {
  expect(idxCorrectionIf).toBeGreaterThan(-1);
  expect(idxSilence).toBeGreaterThan(idxCorrectionIf);
  const block = blockOfKeys(shift, idxCorrectionIf);


  expect(idxCorrectionIf + block.length).toBeLessThanOrEqual(idxSilence);
  return block;
};

describe("limited recovery from mute shift (preserved)", () => {
  it("the correction is requested under the request conditions and the value is captured BEFORE running", () => {
    expect(idxCorrectionConst).toBeGreaterThan(-1);
    expect(idxCorrectionConst).toBeLessThan(idxCorrectionIf);


    const head = shift.slice(idxCorrectionConst, idxCorrectionIf);
    expect(head).toContain("turnoMudoPedeCorrecao({");
    expect(head).toContain("enviadas: outcomes.length,");
    expect(head).toContain("liveJob().kind === 'inbound_turn'");


    const idxCorrectionTruncouDecl = shift.indexOf("let correcaoTruncou = false;");
    expect(idxCorrectionTruncouDecl).toBeGreaterThan(-1);
    expect(idxCorrectionTruncouDecl).toBeLessThan(idxCorrectionConst);
  });

  it("the fix remains ONE — a single runModelCall, limited steps", () => {
    const block = blockCorrection();
    expect(block.split("await runModelCall(").length - 1).toBe(1);
    expect(PASSOS_DA_CORRECAO).toBe(6);


    expect(block.split("Math.min(maxSteps, PASSOS_DA_CORRECAO)").length - 1).toBe(2);
    expect(block).not.toMatch(/Math\.min\(maxSteps, \d+\)/);

    expect(block).toContain("CORRECAO_DO_TURNO_MUDO");

    expect(block).not.toContain("output_truncated_recovered_failed");
    expect(block).not.toContain("openCase(");
  });
});

describe("the human request (#3281) takes the place of correction — it is not an additional step", () => {
  it("correction→decision region ceiling: ONE model call, never two", () => {
    const region = shift.slice(idxCorrectionIf, idxSilence);
    expect(region.split("await runModelCall(").length - 1).toBe(1);
    expect(blockCorrection()).toContain("INSTRUCAO_DO_PEDIDO_HUMANO");
  });
});

describe("terminal decision: AFTER the correction, with the flags re-evaluated", () => {
  it("the order is: ask for correction → execute → measure the failure → decide the outcome", () => {
    expect(idxCorrectionConst).toBeLessThan(idxCorrectionIf);
    expect(idxCorrectionIf).toBeLessThan(idxCorrectionTruncou);
    expect(idxCorrectionTruncou).toBeLessThan(idxCorrectionExec);


    expect(idxCorrectionExec).toBeLessThan(idxSilence);
  });

  it("correction failure signs: truncated (length), tried to send, steps ceiling", () => {
    const block = blockCorrection();
    expect(block).toContain("correcaoTruncou = correcao.result.finishReason === 'length';");


    const before = block.indexOf("const tentativasAntesDaCorrecao = tentativasDeEnvio;");
    const call = block.indexOf("await runModelCall(");
    const after = block.indexOf("correcaoTentouEnviar = tentativasDeEnvio > tentativasAntesDaCorrecao;");
    expect(before).toBeGreaterThan(-1);
    expect(before).toBeLessThan(call);
    expect(after).toBeGreaterThan(call);
    expect(block).toContain("tetoNaCorrecao = tetoDePassosAtingido({");
  });

  it("silence without legitimate reason: nothing dispatched, first pass, no irrevocable veto", () => {
    const block = blockTerminal();
    expect(block).toContain("outcomes.length === 0");
    expect(block).toContain("seq === 0");
    expect(block).toContain("!preview");
    expect(block).toContain("!vetoIrrevogavel");
    expect(block).not.toContain("tentativasDeEnvio === 0");
  });

  it("exempts legitimate silence: discarded, team handoff and pacing cap", () => {
    const block = blockTerminal();
    expect(block).toContain("!turnoDescartado");
    expect(block).toContain("!passouParaAEquipe");
    expect(block).toContain("!capDeEnvioAtingido()");
  });

  it("only scales with a FAIL signal — never because it has been corrected", () => {
    const block = blockTerminal();
    expect(block).toContain(
      "if (silencioSemRazaoLegitima && (saidaTruncada || correcaoTruncou || correcaoTentouEnviar || tetoNaCorrecao)) {",
    );


    expect(block).not.toMatch(
      /silencioSemRazaoLegitima && \(saidaTruncada \|\| correcaoDoTurnoMudoPedida\)/,
    );
  });
});

describe("distinct outcome, unique human case, never duplicates", () => {
  it("cause becomes its own code: truncated ≠ truncated correction (truncation preserved)", () => {
    const block = blockTerminal();
    expect(block).toContain("const desfechoTerminal = saidaTruncada");
    expect(block).toContain("? 'output_truncated_recovered_failed'");
    expect(block).toContain("? 'correction_truncated_failed'");
    expect(block).toContain("? 'correction_send_blocked_failed'");
    expect(block).toContain(": 'correction_step_cap_failed';");

    for (const c of ["output_truncated_recovered_failed", "correction_truncated_failed", "correction_send_blocked_failed", "correction_step_cap_failed"]) {
      expect(block).toContain(`${c}:\n`);
    }

    expect(block).toContain("openCase(");
    expect(block).toContain("source: 'guardrail_autofallback'");
    expect(block).toContain("correcao_limitada_rodou: correcaoDoTurnoMudoPedida");
    expect(block).toContain("correcao_truncou: correcaoTruncou");
    expect(block).toContain("correcao_tentou_enviar: correcaoTentouEnviar");
  });

  it("case with `kind` of TIPOS_DE_CASO and copy in plain Portuguese (without machine code)", () => {
    const block = blockTerminal();


    expect(block).toContain("kind: 'problema'");


    expect(block).not.toContain("saida_truncada");
    expect(block).not.toContain("finish_reason=length");
  });

  it("casesEnabled gates the case — same rule as clinical and promise fail-safes", () => {
    const block = blockTerminal();
    expect(block).toContain("agentConfig?.casesEnabled === true");
    expect(block).toContain("!openedCaseThisTurn");
    expect(block).toContain("hasOpenCaseForContact(pool, tenantId, input.conversationId)");

    expect(block).toContain("runLog.error(`${desfechoTerminal} — with no message delivered`");
  });

  it("one case per turn: `caso.ok` gates the funnel move and the failure becomes visible", () => {
    const block = blockTerminal();
    expect(block).toContain("if (caso.ok) {");
    expect(block).toContain("openedCaseThisTurn = true;");
    expect(block).toContain("moverParaHandoffBestEffort(desfechoTerminal);");


    expect(block).toContain("— human case didn't open (one already exists)");
    expect(block).toContain("— openCase threw");
  });

  it("the terminal block does not dispatch anything — it never duplicates the message or re-attempts sending", () => {
    const block = blockTerminal();
    expect(block).not.toContain("await runModelCall(");
    expect(block).not.toContain("runBeforeSend");
    expect(block).not.toContain("sendTurnMessage");
  });
});
