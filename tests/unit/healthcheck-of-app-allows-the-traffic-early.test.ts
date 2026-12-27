import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const COMPOSE = readFileSync(join(process.cwd(), "docker-compose.prod.yml"), "utf8").split("\n");


function blockDoApp(): string[] {
  const start = COMPOSE.findIndex((l) => l === "  app:");
  if (start < 0) throw new Error("serviço app não encontrado em docker-compose.prod.yml");
  const end = COMPOSE.findIndex((l, i) => i > start && /^ {2}[a-z][\w-]*:\s*$/.test(l));
  return COMPOSE.slice(start, end < 0 ? undefined : end);
}


function healthcheckDoApp(): string[] {
  const app = blockDoApp();
  const i = app.findIndex((l) => /^ {4}healthcheck:\s*$/.test(l));
  if (i < 0) throw new Error("o app não tem healthcheck");
  const rest = app.slice(i + 1);
  const end = rest.findIndex((l) => l.trim() !== "" && !/^ {6}/.test(l));
  return rest.slice(0, end < 0 ? undefined : end).filter((l) => !l.trim().startsWith("#"));
}

function seconds(key: string): number {
  const row = healthcheckDoApp().find((l) => l.trim().startsWith(`${key}:`));
  if (!row) throw new Error(`healthcheck do app sem ${key}`);
  const m = /:\s*(\d+)(s|m)?\s*$/.exec(row);
  if (!m) throw new Error(`${key} ilegível: ${row.trim()}`);
  return Number(m[1]) * (m[2] === "m" ? 60 : 1);
}

function number(key: string): number {
  const row = healthcheckDoApp().find((l) => l.trim().startsWith(`${key}:`));
  if (!row) throw new Error(`healthcheck do app sem ${key}`);
  return Number(row.split(":")[1]?.trim());
}

describe("app healthcheck: traffic returns early after an update", () => {
  it("asks every 10 s at most — it's the 404 window after up -d", () => {
    expect(seconds("interval")).toBeLessThanOrEqual(10);
  });

  it("the tolerance for declaring the app sick remains at least 150 s", () => {
    expect(seconds("interval") * number("retries")).toBeGreaterThanOrEqual(150);
  });

  it("doesn't use start_interval: Compose 2.17 refuses entire file with that key", () => {
    expect(healthcheckDoApp().some((l) => l.trim().startsWith("start_interval:"))).toBe(false);
  });
});
