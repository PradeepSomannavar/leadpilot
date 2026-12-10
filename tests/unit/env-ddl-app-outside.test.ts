import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

const RAIZES = ["app", "components", "lib", "workers", "hooks"];

const DECLARATION = "lib/env.ts";

function filesVarridos(dir: string): string[] {
  const alvos: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) alvos.push(...filesVarridos(rel));
    else if (rel.endsWith(".ts") || rel.endsWith(".tsx")) alvos.push(rel);
  }
  return alvos;
}

describe("the DDL connection does not leak into the app code", () => {
  const byRoot = new Map(RAIZES.map((r) => [r, filesVarridos(r)]));
  const alvos = [...byRoot.values()].flat();
  const citam = alvos.filter((f) =>
    fs.readFileSync(path.join(ROOT, f), "utf8").includes("SUPABASE_DB_ADMIN_URL"),
  );

  it("the scan reaches the five roots and sees the key where it is", () => {
    for (const [root, files] of byRoot) {
      expect(files.length, `${root}/ não devolveu arquivo nenhum`).toBeGreaterThan(0);
    }
    expect(citam).toContain(DECLARATION);
  });

  it("no file other than declaration names SUPABASE_DB_ADMIN_URL", () => {
    expect(citam.filter((f) => f !== DECLARATION)).toEqual([]);
  });
});

function readServices(yaml: string): Map<string, string[]> {
  const services = new Map<string, string[]>();
  let insideOfServices = false;
  let current: string | null = null;
  for (const row of yaml.split("\n")) {
    if (/^\s*#/.test(row)) continue;
    if (/^services:\s*$/.test(row)) {
      insideOfServices = true;
      continue;
    }
    if (!insideOfServices) continue;
    if (/^\S/.test(row)) {
      insideOfServices = false;
      continue;
    }
    const header = row.match(/^ {2}([a-z0-9_-]+):\s*$/i);
    if (header) {
      current = header[1] ?? null;
      if (current) services.set(current, []);
      continue;
    }
    if (current) services.get(current)?.push(row);
  }
  return services;
}


function rowsEnvironment(block: string[]): string[] {
  const start = block.findIndex((l) => /^ {4}environment:\s*$/.test(l));
  if (start < 0) return [];
  const rows: string[] = [];
  for (const row of block.slice(start + 1)) {
    if (row.trim() === "") continue;
    if (!/^ {6}/.test(row)) break;
    rows.push(row);
  }
  return rows;
}

describe("every service that receives the .env neutralizes the owner's connection", () => {
  const services = readServices(fs.readFileSync(path.join(ROOT, "docker-compose.prod.yml"), "utf8"));
  const receiveEnv = [...services].filter(([, block]) => block.some((l) => /^ {4}env_file:/.test(l)));

  it("the probe sees the services that receive the .env", () => {


    expect(receiveEnv.map(([name]) => name)).toEqual(expect.arrayContaining(["app", "worker"]));
  });

  it("each one overwrites SUPABASE_DB_ADMIN_URL with empty in the environment", () => {
    const withoutNeutralizar = receiveEnv
      .filter(([, block]) => !rowsEnvironment(block).some((l) => /^ {6}SUPABASE_DB_ADMIN_URL: ""\s*$/.test(l)))
      .map(([name]) => name);
    expect(withoutNeutralizar, 'serviço com env_file: .env sem `SUPABASE_DB_ADMIN_URL: ""` no environment').toEqual([]);
  });
});
