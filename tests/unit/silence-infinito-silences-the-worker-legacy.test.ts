import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { currentSilence } from "@/lib/inbox/command-of-the-conversation";

const SOURCE_BRUTA_DO_WORKER = readFileSync(
  join(process.cwd(), "workers/ai-response-worker.ts"),
  "utf8",
);

const SOURCE_DO_WORKER = SOURCE_BRUTA_DO_WORKER.replace(/\/\*[\s\S]*?\*\//g, "").replace(
  /\/\/.*$/gm,
  "",
);

describe("post-handoff silence: 'infinity' shuts both engines", () => {
  it("the arithmetic that produced the defect — why, so that no one 'simplifies' it back", () => {

    expect(Number.isNaN(new Date("infinity").getTime())).toBe(true);
    expect(new Date("infinity").getTime() > Date.now()).toBe(false);
  });

  it("the canonical rule treats 'infinity' as current and durable silence", () => {
    const r = currentSilence("infinity", new Date());
    expect(r.vigente).toBe(true);
    expect(r.duravel).toBe(true);
  });

  it("illegible date also silent - closed failure in the action", () => {
    expect(currentSilence("banana", new Date()).vigente).toBe(true);
  });

  it("but silence WITH a deadline that has already passed does not keep quiet — otherwise the guard becomes permanent", () => {


    const now = new Date("2026-08-30T21:00:00Z");
    expect(currentSilence("2026-08-30T20:00:00Z", now).vigente).toBe(false);
    expect(currentSilence("2026-08-30T22:00:00Z", now).vigente).toBe(true);
    expect(currentSilence(null, now).vigente).toBe(false);
  });


  it("the probe without comments still sees the code — otherwise it approves everything", () => {


    expect(SOURCE_DO_WORKER).toContain("silenced_post_handoff");
    expect(SOURCE_DO_WORKER.length).toBeGreaterThan(1000);
  });

  it("WORKER USES the canonical rule — the right, uncalled function leaves the defect standing", () => {
    expect(
      /currentSilence\s*\(/.test(SOURCE_DO_WORKER),
      "o worker legado não chama currentSilence — a guarda voltou a ser cópia local",
    ).toBe(true);
  });

  it("and did not compare the raw date again — the exact expression that failed", () => {
    const raw = /new Date\(\s*c\.bot_silenced_until\s*\)/.test(SOURCE_DO_WORKER);
    expect(
      raw,
      "o worker voltou a fazer new Date(c.bot_silenced_until) — para 'infinity' isso é NaN e a guarda não dispara",
    ).toBe(false);
  });
});
