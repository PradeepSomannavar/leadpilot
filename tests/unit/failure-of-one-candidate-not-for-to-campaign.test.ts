import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { ProspectingError } from "@/lib/prospecting/provider";

const WORKER = path.resolve(__dirname, "../../lib/prospecting/worker.ts");

describe("scope travels on the error, not the message", () => {
  it("default is `campanha` — unknown failure CLOSED", () => {
    expect(new ProspectingError("qualquer coisa").escopo).toBe("campanha");
    expect(new ProspectingError("com status", 409).escopo).toBe("campanha");
  });

  it("and `candidato` is always declared on purpose", () => {
    expect(new ProspectingError("só este", 422, "candidato").escopo).toBe("candidato");
  });
});

describe("the worker treats the two cases differently", () => {
  const source = fs.readFileSync(WORKER, "utf8");

  it("decides by the SCOPE, not by the text of the message", () => {
    expect(source).toMatch(/error instanceof ProspectingError && error\.escopo === "candidato"/);
  });

  it("candidate's failure marks the CANDIDATE, not the campaign", () => {
    const i = source.indexOf("if (doCandidato) {");
    expect(i, "o ramo do candidato sumiu").toBeGreaterThan(-1);
    const branch = source.slice(i, source.indexOf("} else {", i));
    expect(branch).toMatch(/update prospecting_candidates set status='failed'/);
    expect(
      /update prospecting_campaigns set status='paused'/.test(branch),
      "o ramo do candidato voltou a pausar a campanha",
    ).toBe(false);
  });

  it("Campaign glitch keeps pausing — the fix couldn't have removed that", () => {


    const i = source.indexOf("} else {", source.indexOf("if (doCandidato) {"));
    const branch = source.slice(i, source.indexOf("}", source.indexOf("prospecting_campaigns set status='paused'", i)));
    expect(branch).toMatch(/update prospecting_campaigns set status='paused'/);
  });

  it("the candidate's failure leaves a trace, with the campaign and the cause", () => {


    const i = source.indexOf('logger.warn("[prospecting] candidato falhou');
    expect(i, "a falha do candidato não loga nada").toBeGreaterThan(-1);
    const block = source.slice(i, source.indexOf("});", i) + 3);
    expect(block).toMatch(/organization_id:/);
    expect(block).toMatch(/campaign_id:/);
    expect(block).toMatch(/error:/);
  });
});

describe("which flaws were classified as the candidate's", () => {
  const source = fs.readFileSync(WORKER, "utf8");

  it("incomplete destiny belongs to the candidate — the next one may have a destiny", () => {
    const i = source.indexOf("Outreach destination incomplete for this candidate.");
    expect(i).toBeGreaterThan(-1);
    expect(source.slice(i, i + 200)).toMatch(/"candidato"/);
  });

  it("the AI not producing text is up to the candidate — it’s about THIS data", () => {
    const i = source.indexOf("The AI didn't produce an approach:");
    expect(i).toBeGreaterThan(-1);
    expect(source.slice(i, i + 200)).toMatch(/"candidato"/);
  });

  it("channel unavailable and agent without version continue from the CAMPAIGN", () => {

    for (const phrase of ["Outgoing connection unavailable", "Agent paused or without a published version"]) {
      const i = source.indexOf(phrase);
      expect(i, `não achei "${phrase}"`).toBeGreaterThan(-1);
      expect(
        /"candidato"/.test(source.slice(i, i + 200)),
        `"${phrase}" foi classificada como falha do candidato, e ela vale para todos`,
      ).toBe(false);
    }
  });
});
