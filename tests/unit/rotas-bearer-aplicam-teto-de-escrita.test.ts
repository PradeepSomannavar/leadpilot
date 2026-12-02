import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const BASE = path.join(ROOT, "app/api/v1");

const CEILING_BY_OTHER_PATH: Record<string, string> = {


  "app/api/v1/messages/route.ts": "checkRateLimit",
};

const CALL_WITH_RETURN =
  /const (\w+) = await tetoDeEscritaDoToken\(\w+, "[^"]+", [^;]+\);\s*if \(\1\) return \1;/;

const routesBearer = (readdirSync(BASE, { recursive: true }) as string[])
  .filter((rel) => path.basename(rel) === "route.ts")
  .map((rel) => path.posix.join("app/api/v1", rel.split(path.sep).join("/")))
  .filter((rel) => readFileSync(path.join(ROOT, rel), "utf8").includes("resolveAuthDual("))
  .sort();

describe("routes with resolveAuthDual apply write ceiling", () => {
  it("the scan finds the routes (vacuity control)", () => {


    expect(routesBearer.length).toBeGreaterThanOrEqual(8);
  });

  it.each(routesBearer.filter((rel) => !(rel in CEILING_BY_OTHER_PATH)))(
    "%s calls ceilingDeWritingDoToken and returns its response",
    (rel) => {
      const source = readFileSync(path.join(ROOT, rel), "utf8");
      expect(source, `${rel}: falta \`const x = await tetoDeEscritaDoToken(...); if (x) return x;\``).toMatch(
        CALL_WITH_RETURN,
      );
    },
  );

  it.each(Object.entries(CEILING_BY_OTHER_PATH))(
    "%s is on the allowlist and still uses %s",
    (rel, brand) => {
      expect(routesBearer, `${rel} saiu da varredura: tire-o da allowlist`).toContain(rel);
      expect(readFileSync(path.join(ROOT, rel), "utf8")).toContain(`await ${brand}(`);
    },
  );
});
