import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
const bodySend = (() => {
  const i = SOURCE.indexOf("send_message: tool({");
  const j = SOURCE.indexOf("update_lead_state: tool({", i);
  expect(i).toBeGreaterThan(-1);
  expect(j).toBeGreaterThan(i);
  return SOURCE.slice(i, j);
})();

describe("send_message never sends a blank bubble", () => {
  it("execute refuses empty body, with error that teaches the model", () => {
    expect(bodySend).toMatch(/if \(hasNoVisibleContent\(body\)\) \{\s*return \{\s*ok: false,/);
    expect(bodySend).toContain("code: 'corpo_vazio'");
  });

  it("the lock uses the visible content function, not just trim(): U+200E does not exit as a bubble", () => {

    expect(bodySend).not.toMatch(/body\.trim\(\) === ''/);
    expect(SOURCE).toContain("import { hasNoVisibleContent } from './conteudo-visivel';");
    expect("‎".trim()).toBe("‎");
  });

  it("the refusal comes before the sending limit — empty body does not use up the shift quota", () => {


    const refusal = bodySend.indexOf("'corpo_vazio'");
    const ceiling = bodySend.indexOf("'max_sends_per_turn'");
    expect(refusal).toBeGreaterThan(-1);
    expect(ceiling).toBeGreaterThan(-1);
    expect(refusal).toBeLessThan(ceiling);
  });
});
