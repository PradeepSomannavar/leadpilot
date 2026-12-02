import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");

describe("skill matcher window", () => {
  it("the matcher reads the window", () => {
    expect(SOURCE).toMatch(/const sinalDoMatcher = recentInboundSignal\(effectiveContext\.messages\);/);

    expect(SOURCE).toMatch(/matchSkills\(skillsDesteAgente, sinalDoMatcher, etiquetasDoTurno\)/);
  });

  it("the rest of the shift continues reading the LAST inbound", () => {
    expect(SOURCE).toMatch(/const skillSignal = latestInboundSignal\(effectiveContext\.messages\);/);
    const jailbreak = SOURCE.slice(SOURCE.indexOf("classifyJailbreak("));
    expect(jailbreak).toMatch(/^[\s\S]{0,400}?message: skillSignal,/);
  });
});
