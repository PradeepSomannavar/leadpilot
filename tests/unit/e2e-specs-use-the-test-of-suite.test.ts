import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT_AND_2_AND = join(__dirname, "../e2e");
const IMPORT_OF_VALUE = /^import\s+(?!type\b)[^;]*?from\s+["']@playwright\/test["']/m;

function specs(): string[] {
  return readdirSync(ROOT_AND_2_AND, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".spec.ts"));
}

describe("e2e specs use the suite test (issue #1374)", () => {
  it("the probe sees the prohibited import and lets the type pass through", () => {
    expect(IMPORT_OF_VALUE.test('import { test, expect } from "@playwright/test";')).toBe(true);
    expect(IMPORT_OF_VALUE.test('import {\n  test,\n  expect,\n} from "@playwright/test";')).toBe(true);
    expect(IMPORT_OF_VALUE.test('import type { Page } from "@playwright/test";')).toBe(false);
    expect(IMPORT_OF_VALUE.test('import { test, expect } from "./helpers/test";')).toBe(false);
  });

  it("no spec matters value from @playwright/test", () => {
    const list = specs();
    expect(list.length).toBeGreaterThan(0);
    const out = list.filter((f) => IMPORT_OF_VALUE.test(readFileSync(join(ROOT_AND_2_AND, f), "utf8")));
    expect(out, "importe de './helpers/test' — ele espera a revelação do streaming SSR").toEqual([]);
  });
});
