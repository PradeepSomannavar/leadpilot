import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const PORT = "/api/internal/agents/run";

const REMOVED = [
  "app/api/internal/agents/run/route.ts",
  "lib/ai/dispatcher/index.ts",
  "lib/ai/dispatcher/triggers.ts",
];

const RAIZES = ["app", "lib", "workers", "components", "hooks", "scripts", "docker"] as const;
const FILES_OF_PROXY = ["Caddyfile", "Caddyfile.single-server", "docker-compose.prod.yml"];

function files(dir: string): string[] {
  if (!existsSync(join(ROOT, dir))) return [];
  const output: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = posix.join(dir, entry.name);
    if (entry.isDirectory()) output.push(...files(rel));
    else if (/\.(ts|tsx|mjs|js|sh)$/.test(rel) && !/\.test\.(ts|tsx)$/.test(rel)) output.push(rel);
  }
  return output;
}

describe("legacy runner has no HTTP gateway", () => {
  it("the internal route and the dispatcher that called it do not exist", () => {
    for (const path of REMOVED) {
      expect(existsSync(join(ROOT, path)), `${path} voltou`).toBe(false);
    }
  });

  it("no code or proxy file points to the route", () => {
    const varridos = [...RAIZES.flatMap((r) => files(r)), ...FILES_OF_PROXY];

    expect(varridos.length).toBeGreaterThan(500);
    const citam = varridos.filter(
      (f) => existsSync(join(ROOT, f)) && readFileSync(join(ROOT, f), "utf8").includes(PORT),
    );
    expect(citam).toEqual([]);
  });
});
