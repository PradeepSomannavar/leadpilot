import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const DIRS = ["lib", "app", "workers", "scripts"];

function mandatoryInEnvTs(): Set<string> {
  const src = fs.readFileSync(path.join(ROOT, "lib/env.ts"), "utf8");
  const obrig = new Set<string>();
  for (const m of src.matchAll(/([A-Z][A-Z0-9_]*)\s*:\s*required(?:Always)?\(/g)) obrig.add(m[1]!);
  return obrig;
}


function varsEmptyInExemplo(): Set<string> {
  const src = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
  const empty = new Set<string>();
  for (const row of src.split("\n")) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(row.trim());
    if (m && m[2]!.trim() === "") empty.add(m[1]!);
  }
  return empty;
}


function coalescenciasWithDefaultReal(): Array<{ arquivo: string; linha: number; var: string }> {
  const achados: Array<{ arquivo: string; linha: number; var: string }> = [];
  const scan = (dir: string) => {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const p = path.join(abs, e.name);
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name === ".next") continue;
        scan(path.relative(ROOT, p));
        continue;
      }
      if (!/\.(ts|tsx)$/.test(e.name)) continue;
      const src = fs.readFileSync(p, "utf8");
      src.split("\n").forEach((row, i) => {
        const m = /process\.env\.([A-Z][A-Z0-9_]*)\s*\?\?\s*"([^"]*)"/.exec(row);
        if (m && m[2] !== "") {
          achados.push({ arquivo: path.relative(ROOT, p), linha: i + 1, var: m[1]! });
        }
      });
    }
  };
  for (const d of DIRS) scan(d);
  return achados;
}

describe("empty env in .env.example does not default to `??`", () => {
  it("CONTROL: the scan sees the env reads that exist", () => {


    expect(
      coalescenciasWithDefaultReal().length,
      "a varredura não achou NENHUM `process.env.X ?? \"...\"` no repositório — " +
        "o regex parou de casar, e o resultado abaixo não vale nada",
    ).toBeGreaterThanOrEqual(3);
  });

  it("CONTROL: the mandatory list does not swallow everything", () => {
    const obrig = mandatoryInEnvTs();
    expect(obrig.size, "nenhuma obrigatória reconhecida — o regex de lib/env.ts parou de casar").toBeGreaterThan(3);
    expect(obrig.size, "obrigatórias demais — a exclusão está engolindo o cruzamento").toBeLessThan(60);
  });

  it("CONTROL: .env.example has empty variables to cross", () => {
    expect(varsEmptyInExemplo().size, "nenhuma var vazia no .env.example — cruzamento vazio").toBeGreaterThan(5);
  });

  it("no empty variables in the example use `??` with real default", () => {
    const empty = varsEmptyInExemplo();
    const mandatory = mandatoryInEnvTs();
    const ruins = coalescenciasWithDefaultReal()
      .filter((a) => empty.has(a.var) && !mandatory.has(a.var))
      .map((a) => `${a.arquivo}:${a.linha} — ${a.var}`);

    expect(
      ruins,
      "Estas leem uma variável que o `.env.example` entrega VAZIA e usam `??`, que só cai no " +
        "default em null/undefined. Quem copia o exemplo recebe string vazia no lugar do padrão " +
        "— foi assim que todo envio pelo canal Zernio quebrou (PR #432, de @jmschmitzco). " +
        "Use `process.env.X?.trim() || \"default\"`.",
    ).toEqual([]);
  });
});
