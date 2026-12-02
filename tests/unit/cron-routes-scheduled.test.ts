import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const DIR_CRON = join(ROOT, "app", "api", "v1", "cron");
const CRONTAB = join(ROOT, "docker", "scheduler", "entrypoint.sh");


function routesInCode(): string[] {
  return readdirSync(DIR_CRON, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}


function routesScheduled(): string[] {
  const sh = readFileSync(CRONTAB, "utf8");
  const achadas = sh.matchAll(/api\/v1\/cron\/([a-z0-9-]+)/g);
  return [...new Set([...achadas].map((m) => m[1]!))].sort();
}

describe("cron routes × scheduling on self-host", () => {
  it("the apparatus can see both lists (positive control)", () => {
    expect(routesInCode().length).toBeGreaterThan(0);
    expect(routesScheduled().length).toBeGreaterThan(0);
  });

  it("all code cron routes are scheduled in the scheduler", () => {
    const notScheduled = routesInCode().filter((r) => !routesScheduled().includes(r));
    expect(
      notScheduled,
      `Rota(s) de cron sem linha no crontab de docker/scheduler/entrypoint.sh: ` +
        `${notScheduled.join(", ")}. Num self-host elas NUNCA rodam, e a feature não dá erro — ` +
        `só não acontece. Adicione a linha (ou apague a rota, se ela morreu).`,
    ).toEqual([]);
  });

  it("every schedule points to a route that exists", () => {
    const orfas = routesScheduled().filter((r) => !routesInCode().includes(r));
    expect(
      orfas,
      `Crontab agenda rota(s) que não existem mais: ${orfas.join(", ")}. ` +
        `O scheduler logaria o erro toda rodada, mas ninguém teria o que ler sem esta cerca.`,
    ).toEqual([]);
  });
});

describe("the secret that an external scheduler sends", () => {
  it("lib/env.ts copies CRON_SECRET to INTERNAL_CRON_SECRET", () => {
    const source = readFileSync(join(ROOT, "lib", "env.ts"), "utf8");
    expect(source).toContain("process.env.CRON_SECRET");
    expect(source).toContain("env.INTERNAL_CRON_SECRET = vercelCron");
  });
});
