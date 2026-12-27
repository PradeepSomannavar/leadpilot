import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const AND_2_AND = path.resolve(__dirname, "../../.github/workflows/e2e.yml");

function scriptDoStep(): string {
  const rows = readFileSync(AND_2_AND, "utf-8").split("\n");
  const start = rows.findIndex((l) => l.includes("- name: Subir Supabase local"));
  expect(start, "o passo 'Subir Supabase local' sumiu do e2e.yml").toBeGreaterThan(-1);
  const run = rows.findIndex((l, i) => i > start && /^\s+run: \|\s*$/.test(l));
  const body: string[] = [];
  for (const l of rows.slice(run + 1)) {
    if (l.trim() !== "" && !l.startsWith(" ".repeat(10))) break;
    body.push(l.slice(10));
  }
  return body.join("\n");
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});


function runLocal(
  exits: Array<{ texto: string; falha: boolean }>,
  { nativoDisponivel: nativeAvailable = false }: { nativoDisponivel?: boolean } = {},
) {
  const root = mkdtempSync(path.join(tmpdir(), "sb-start-"));
  dirs.push(root);
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  mkdirSync(path.join(root, "repo/supabase/migrations"), { recursive: true });
  writeFileSync(path.join(root, "saidas.json"), JSON.stringify(exits));

  const supabase = path.join(bin, "supabase");
  writeFileSync(
    supabase,
    `#!/usr/bin/env node
const fs = require("fs");
const raiz = ${JSON.stringify(root)};
const registro = process.argv[2] === "start" ? "@" + process.env.SUPABASE_INTERNAL_IMAGE_REGISTRY + " " : "";
fs.appendFileSync(raiz + "/chamadas.log", registro + process.argv.slice(2).join(" ") + "\\n");
if (process.argv[2] !== "start") process.exit(0);
if (${nativeAvailable} && process.env.SUPABASE_INTERNAL_IMAGE_REGISTRY === "") {
  process.stderr.write("Started supabase local development setup.\\n");
  process.exit(0);
}
const n = fs.readFileSync(raiz + "/chamadas.log", "utf-8").split("\\n").filter((l) => l.startsWith("@")).length;
const saidas = JSON.parse(fs.readFileSync(raiz + "/saidas.json", "utf-8"));
const s = saidas[Math.min(n, saidas.length) - 1];
process.stderr.write(s.texto + "\\n");
process.exit(s.falha ? 1 : 0);
`,
  );
  const sleep = path.join(bin, "sleep");
  writeFileSync(sleep, `#!/bin/sh\necho "sleep $1" >> "${root}/chamadas.log"\n`);
  chmodSync(supabase, 0o755);
  chmodSync(sleep, 0o755);


  const script = scriptDoStep().replaceAll("/tmp/", `${root}/`);

  const r = spawnSync("bash", ["-e", "-c", script], {
    cwd: path.join(root, "repo"),
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,

      SUPABASE_INTERNAL_IMAGE_REGISTRY: "ghcr.io",
    },
    encoding: "utf-8",
  });
  const calls = readFileSync(path.join(root, "chamadas.log"), "utf-8").trim().split("\n");
  return { status: r.status, saida: r.stdout + r.stderr, chamadas: calls };
}

const LIMIT = {
  texto: "Error response from daemon: toomanyrequests: retry-after: 913.381µs, allowed: 44000/minute",
  falha: true,
};
const LIMIT_ECR = {
  texto: "Error response from daemon: toomanyrequests: Data limit exceeded",
  falha: true,
};

describe("e2e.yml — supabase start resists registry limit", () => {
  it("tries again, alternating the record, with stop and increasing wait, and turns green when the pull passes", () => {
    const r = runLocal([LIMIT, LIMIT, { texto: "Started supabase local development setup.", falha: false }]);
    expect(r.status, r.saida).toBe(0);
    expect(r.chamadas).toEqual([
      "@ start -x studio,postgres-meta",
      "stop --no-backup",
      "sleep 20",
      "@public.ecr.aws start -x studio,postgres-meta",
      "stop --no-backup",
      "sleep 60",
      "@ghcr.io start -x studio,postgres-meta",
    ]);
    expect(r.saida).toContain("::warning");
  });

  it("the available native is used first, without waiting for three forced registrations before it", () => {
    const r = runLocal([LIMIT, LIMIT_ECR, LIMIT, LIMIT_ECR], { nativoDisponivel: true });
    expect(r.status, r.saida).toBe(0);
    expect(r.chamadas).toEqual(["@ start -x studio,postgres-meta"]);
  });

  it("the fourth attempt may still recover a transient failure from the first three", () => {
    const r = runLocal([LIMIT, LIMIT_ECR, LIMIT, {
      texto: "Started supabase local development setup.",
      falha: false,
    }]);
    expect(r.status, r.saida).toBe(0);
    expect(r.chamadas.filter((c) => c.startsWith("@")).map((c) => c.split(" ")[0])).toEqual([
      "@", "@public.ecr.aws", "@ghcr.io", "@",
    ]);
    expect(r.chamadas.filter((c) => c.startsWith("sleep"))).toEqual(["sleep 20", "sleep 60", "sleep 120"]);
  });

  it("non-registration error turns red immediately, without waiting", () => {
    const r = runLocal([
      { texto: "failed to bind host port for 0.0.0.0:54322: address already in use", falha: true },
    ]);
    expect(r.status, r.saida).toBe(1);
    expect(r.chamadas).toEqual(["@ start -x studio,postgres-meta"]);
    expect(r.saida).toContain("::error");
  });

  it("record always refusing: red after the 4th attempt, with ::error::", () => {
    const r = runLocal([LIMIT, LIMIT_ECR, LIMIT, {
      texto: "failed to pull docker image from all registries: toomanyrequests",
      falha: true,
    }]);
    expect(r.status, r.saida).toBe(1);
    expect(r.chamadas.filter((c) => c.startsWith("@")).map((c) => c.split(" ")[0])).toEqual([
      "@",
      "@public.ecr.aws",
      "@ghcr.io",
      "@",
    ]);
    expect(r.chamadas.filter((c) => c.startsWith("sleep"))).toEqual(["sleep 20", "sleep 60", "sleep 120"]);
    expect(r.saida).toContain("::error title=supabase start falhou 4 vezes");
  });
});
