import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");

function source(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("configurable output connected to automatic sends", () => {
  it("inbound-turn uses sendWithConfigurableSaida before sendingWithPhotos, with preview? null", () => {
    const src = source("lib/agent-engine/agent/inbound-turn.ts");
    const start = src.indexOf("send_message: tool({");
    const end = src.indexOf("update_lead_state: tool({");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const excerpt = src.slice(start, end);
    expect(excerpt).toContain("enviarComSaidaConfiguravel(");
    expect(excerpt).toContain("return sendWithPhotos(");
    expect(excerpt.indexOf("enviarComSaidaConfiguravel(")).toBeLessThan(
      excerpt.indexOf("return sendWithPhotos("),
    );
    expect(excerpt).toContain("preview ? null");


    expect(excerpt).toContain("mensagem: { jobId: preview ? \"\" : liveJob().id, seq: seq + 1 }");
  });

  it("followup-turn uses sendWithSaidaConfigurable with template === undefined", () => {
    const src = source("lib/agent-engine/agent/followup-turn.ts");
    const idx = src.indexOf("enviarComSaidaConfiguravel(");
    expect(idx).toBeGreaterThan(-1);
    const excerpt = src.slice(idx, idx + 900);
    expect(excerpt).toContain("modelo === undefined ? conversationId : null");

    expect(excerpt).toContain("mensagem: { jobId: job.id, seq: 1 }");
    expect(excerpt).toContain("jobId: job.id, jobClaim: claimOfJob(job), seq: 1,");
  });

  it("saida-configuravel.ts: enviarComSaidaConfiguravel chama contarEnvioAutomatico, comSaida, desfazerContagem e audita", () => {
    const src = source("lib/prospecting/saida-configuravel.ts");
    const start = src.indexOf("export async function enviarComSaidaConfiguravel(");
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start);
    expect(body).toContain("contarEnvioAutomatico(");
    expect(body).toContain("comSaida(");
    expect(body).toContain("desfazerContagem(");
    expect(body).toContain('"prospecting.exit_offered"');
  });
});
