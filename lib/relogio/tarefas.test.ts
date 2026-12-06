import { describe, expect, it } from "vitest";

import { TICK_PATH, clockCurlCommand, CLOCK_TASKS, clockTickUrl } from "@/lib/relogio/tarefas";

describe("tarefas do relógio", () => {
  it("inclui o worker de follow-up — sem ele o SIM não anda", () => {
    expect(CLOCK_TASKS.map((t) => t.id)).toContain("followup-flow-worker");
  });

  it("o curl aponta para o tick e não interpola o segredo", () => {
    const cmd = clockCurlCommand("https://crm.exemplo.com/");
    expect(cmd).toContain("https://crm.exemplo.com" + TICK_PATH);
    expect(cmd).toContain("$INTERNAL_SECRET");
    expect(cmd).not.toMatch(/Bearer [a-zA-Z0-9]{8,}/);
  });

  it("urlDoTickDoRelogio é o que o cron externo cola", () => {
    expect(clockTickUrl("https://crm.exemplo.com/")).toBe(`https://crm.exemplo.com${TICK_PATH}`);
  });
});
