import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const FONTE = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");

describe("janela do matcher de skill", () => {
  it("o matcher lê a janela", () => {
    expect(FONTE).toMatch(/const sinalDoMatcher = recentInboundSignal\(effectiveContext\.messages\);/);
    // `skillsDesteAgente`: as skills que a versão escolheu (9107) — o filtro vem antes do matcher.
    expect(FONTE).toMatch(/matchSkills\(skillsDesteAgente, sinalDoMatcher, etiquetasDoTurno\)/);
  });

  it("o resto do turno segue lendo a ÚLTIMA inbound", () => {
    expect(FONTE).toMatch(/const skillSignal = latestInboundSignal\(effectiveContext\.messages\);/);
    const jailbreak = FONTE.slice(FONTE.indexOf("classifyJailbreak("));
    expect(jailbreak).toMatch(/^[\s\S]{0,400}?message: skillSignal,/);
  });
});
