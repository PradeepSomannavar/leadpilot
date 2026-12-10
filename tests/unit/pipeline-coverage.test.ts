import { describe, expect, it } from "vitest";

import { pipelineCoverage, STEPS_REQUIRING_STAGE } from "@/lib/leads/agent-mapping";

const stage = (name: string, hint: string | null, extra: Partial<{ is_won: boolean; is_lost: boolean }> = {}) => ({
  id: `id-${name}`,
  name,
  is_won: extra.is_won ?? false,
  is_lost: extra.is_lost ?? false,
  agent_stage_hint: hint,
});

describe("cobertura", () => {
  it("funnel without any translation is MUTE", () => {
    const c = pipelineCoverage([stage("Income", null), stage("Closed", null, { is_won: true })]);
    expect(c.mudo).toBe(true);
    expect(c.traduzidos).toBe(0);
    expect(c.faltando.length).toBe(c.total);
  });

  it("partially translated funnel is NOT dumb — the difference matters", () => {
    const c = pipelineCoverage([
      stage("New", "new"),
      stage("Contatado", "contacted"),
      stage("Qualificando", "qualifying"),
    ]);
    expect(c.mudo).toBe(false);
    expect(c.traduzidos).toBe(3);
    expect(c.faltando.length).toBe(2);
  });

  it("complete funnel leaves nothing missing", () => {
    const c = pipelineCoverage(STEPS_REQUIRING_STAGE.map((p) => stage(p, p)));
    expect(c.traduzidos).toBe(c.total);
    expect(c.faltando).toEqual([]);
    expect(c.mudo).toBe(false);
  });

  it("gain and loss do NOT enter the account", () => {
    expect([...STEPS_REQUIRING_STAGE]).not.toContain("won");
    expect([...STEPS_REQUIRING_STAGE]).not.toContain("lost");

    const c = pipelineCoverage([
      ...STEPS_REQUIRING_STAGE.map((p) => stage(p, p)),
      stage("Won", "won", { is_won: true }),
      stage("Lost", "lost", { is_lost: true }),
    ]);
    expect(c.traduzidos).toBe(c.total);
  });

  it("empty hint counts as ABSENT, not as translated", () => {


    const c = pipelineCoverage([stage("New", ""), stage("Contatado", "contacted")]);
    expect(c.traduzidos).toBe(1);
  });

  it("the missing steps are in PORTUGUESE, so the screen can name them", () => {
    const c = pipelineCoverage([]);

    expect(c.faltando.some((f) => /[çãéêáí]/i.test(f) || f !== f.toLowerCase())).toBe(true);
  });

  it("funnel without any step is silent, not error", () => {
    const c = pipelineCoverage([]);
    expect(c.mudo).toBe(true);
  });
});
