import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..");
const COMPOSE = fs.readFileSync(path.join(ROOT, "docker-compose.prod.yml"), "utf8");
const TEMPLATE_ENV = fs.readFileSync(path.join(ROOT, ".env.hostgator.example"), "utf8");


function blockDoService(yaml: string, name: string): string {
  const rows = yaml.split("\n");
  const start = rows.findIndex((l) => l === `  ${name}:`);
  if (start < 0) return "";
  const body: string[] = [];
  for (const row of rows.slice(start + 1)) {
    if (/^ {0,2}\S/.test(row)) break;
    if (!/^\s*#/.test(row)) body.push(row);
  }
  return body.join("\n");
}

const CEILINGS = [
  { servico: "app", variavel: "APP_MEM_LIMIT", padrao: "768m" },
  { servico: "worker", variavel: "WORKER_MEM_LIMIT", padrao: "512m" },
  { servico: "waha", variavel: "WAHA_MEM_LIMIT", padrao: "1280m" },
] as const;

describe("memory ceiling configurable by .env", () => {
  it("the reader sees the three services (instrument guard)", () => {
    for (const { servico: service } of CEILINGS) {
      expect(blockDoService(COMPOSE, service), service).toMatch(/\bimage:/);
    }
  });

  for (const { servico: service, variavel: variable, padrao: pattern } of CEILINGS) {
    it(`${service}: mem_limit reads ${variable} and falls on ${pattern}`, () => {
      const ceilings = blockDoService(COMPOSE, service).match(/^\s*mem_limit:.*$/gm) ?? [];
      expect(ceilings.map((l) => l.trim())).toEqual([`mem_limit: \${${variable}:-${pattern}}`]);
    });

    it(`${variable} is documented in the .env template`, () => {
      expect(TEMPLATE_ENV).toMatch(new RegExp(`^# ${variable}=\\d+m$`, "m"));
    });
  }
});
