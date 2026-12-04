import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const UNIT = join(ROOT, "tests", "unit");
const IMPORT_SHARED = '@/tests/helpers/duble-do-handler';

const DUBLES_LEGADOS = new Set<string>();

function filesUnitarios(): string[] {
  return readdirSync(UNIT)
    .filter((name) => name.endsWith(".test.ts") || name.endsWith(".test.tsx"))
    .sort();
}

function hasDoubleLocal(src: string): boolean {
  return /function\s+makeSupabase\s*\(/.test(src) || /const\s+makeSupabase\s*=/.test(src);
}

describe("sendMessageHandler uses a shared double", () => {
  it("no new tests create another local makeSupabase", () => {
    const newValue: string[] = [];

    for (const name of filesUnitarios()) {
      const src = readFileSync(join(UNIT, name), "utf8");
      if (!src.includes("sendMessageHandler") || !hasDoubleLocal(src)) continue;
      if (!DUBLES_LEGADOS.has(name)) newValue.push(name);
    }

    expect(
      newValue,
      `Novo dublê local de sendMessageHandler: ${newValue.join(", ")}. ` +
        "Use tests/helpers/duble-do-handler.ts; a lista de legados só encolhe.",
    ).toEqual([]);
  });

  it("every legacy exception still exists — when migrating, also remove from the allowlist", () => {
    const quitados = [...DUBLES_LEGADOS].filter((name) => {
      const src = readFileSync(join(UNIT, name), "utf8");
      return !src.includes("sendMessageHandler") || !hasDoubleLocal(src);
    });

    expect(
      quitados,
      `Dívida já quitada mas ainda permitida: ${quitados.join(", ")}. Remova da allowlist.`,
    ).toEqual([]);
  });

  it("the first migration uses the real helper", () => {
    const src = readFileSync(join(UNIT, "inbox-unread-send.test.ts"), "utf8");
    expect(src).toContain(IMPORT_SHARED);
    expect(hasDoubleLocal(src)).toBe(false);
  });
});
