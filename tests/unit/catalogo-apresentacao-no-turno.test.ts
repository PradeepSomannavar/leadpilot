import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const shift = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");

describe("present_catalog_items in turn", () => {
  it("is only registered after asking for capacity and active presentation", () => {
    const record = shift.indexOf("rawTools.present_catalog_items = tool({");
    expect(record).toBeGreaterThan(-1);
    const stores = shift.slice(shift.lastIndexOf("if (", record), record);
    expect(stores).toContain("await apresentacaoOferecidaNoTurno(deps.crmCfg.supabase, pool, tenantId, runLog)");
  });

  it("the presentation made in the correction of the silent shift ends before the silent shift outcome", () => {
    const correction = shift.indexOf("const correcao = await runModelCall(");
    const measurement = shift.indexOf("correcaoTruncou = correcao.result.finishReason === 'length';");
    expect(correction).toBeGreaterThan(-1);
    expect(measurement).toBeGreaterThan(correction);
    expect(shift.slice(correction, measurement)).toContain("if (apresentacaoEncerrouOTurno()) return;");
  });

  it("gate veto does not launch: returns it to the model, and its sending starts in the vetoed sequence", () => {
    const veto = shift.indexOf("if (resumed.disposition === 'vetoed') {");
    const layout = shift.indexOf("disposicaoDaApresentacao = resumed.disposition;");
    expect(veto).toBeGreaterThan(-1);
    expect(layout).toBeGreaterThan(veto);
    const branch = shift.slice(veto, layout);
    expect(branch).toContain("seq = Math.max(seq, resumed.nextSeq - 1);");
    expect(branch).toContain("vetoDaApresentacao = { code: resumed.code, message: resumed.message };");
    expect(branch).toContain("return respostaAoVetoDaApresentacao(resumed.sent, vetoDaApresentacao);");
    expect(branch).not.toContain("throw");
  });

  it("the main call and correction use the same stop, compounded with the final send", () => {
    expect(shift.split("...paradaDoLaco,").length - 1).toBe(2);
    expect(shift).toContain("apresentacaoAcionada || (paradaAposEnvio?.(estado) ?? false)");
  });
});
