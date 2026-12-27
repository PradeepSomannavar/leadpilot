import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const COMPOSES = ["docker-compose.yml", "docker-compose.local.yml"] as const;

function rowsOfPortWorker(yaml: string): string[] {
  const start = yaml.search(/^ {2}worker:\s*$/m);
  if (start < 0) return [];
  const rest = yaml.slice(start + 1);
  const end = rest.search(/^ {2}[a-z0-9_-]+:\s*$/m);
  const block = end < 0 ? rest : rest.slice(0, end);
  return block
    .split("\n")
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter((l) => /^-\s*"?[\d.:]+"?$/.test(l) && l.includes("8787"));
}

describe("worker metrics stay on the machine of the person who runs it", () => {
  for (const file of COMPOSES) {
    it(`${file}: port 8787 is only published on 127.0.0.1`, () => {
      const yaml = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      const rows = rowsOfPortWorker(yaml);


      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row).toMatch(/^-\s*"?127\.0\.0\.1:8787:8787"?$/);
      }
    });
  }
});
