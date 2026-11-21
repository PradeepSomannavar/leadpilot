import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const DIRS = ["lib", "app", "workers", "scripts"];

function obrigatoriasNoEnvTs(): Set<string> {
  const src = fs.readFileSync(path.join(RAIZ, "lib/env.ts"), "utf8");
  const obrig = new Set<string>();
  for (const m of src.matchAll(/([A-Z][A-Z0-9_]*)\s*:\s*required(?:Always)?\(/g)) obrig.add(m[1]!);
  return obrig;
}

/** Variáveis que o `.env.example` entrega presentes e VAZIAS. */
function varsVaziasNoExemplo(): Set<string> {
  const src = fs.readFileSync(path.join(RAIZ, ".env.example"), "utf8");
  const vazias = new Set<string>();
  for (const linha of src.split("\n")) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(linha.trim());
    if (m && m[2]!.trim() === "") vazias.add(m[1]!);
  }
  return vazias;
}

/** `process.env.X ?? "algo"` — com `algo` NÃO vazio. */
function coalescenciasComDefaultReal(): Array<{ arquivo: string; linha: number; var: string }> {
  const achados: Array<{ arquivo: string; linha: number; var: string }> = [];
  const varrer = (dir: string) => {
    const abs = path.join(RAIZ, dir);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const p = path.join(abs, e.name);
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name === ".next") continue;
        varrer(path.relative(RAIZ, p));
        continue;
      }
      if (!/\.(ts|tsx)$/.test(e.name)) continue;
      const src = fs.readFileSync(p, "utf8");
      src.split("\n").forEach((linha, i) => {
        const m = /process\.env\.([A-Z][A-Z0-9_]*)\s*\?\?\s*"([^"]*)"/.exec(linha);
        if (m && m[2] !== "") {
          achados.push({ arquivo: path.relative(RAIZ, p), linha: i + 1, var: m[1]! });
        }
      });
    }
  };
  for (const d of DIRS) varrer(d);
  return achados;
}

describe("env vazia no .env.example não cai no default com `??`", () => {
  it("CONTROLE: a varredura enxerga as leituras de env que existem", () => {
    // Sem isto, um regex que deixasse de casar devolveria "nenhum problema" e
    // leria como aprovação — a sonda morta que devolve zero.
    expect(
      coalescenciasComDefaultReal().length,
      "a varredura não achou NENHUM `process.env.X ?? \"...\"` no repositório — " +
        "o regex parou de casar, e o resultado abaixo não vale nada",
    ).toBeGreaterThanOrEqual(3);
  });

  it("CONTROLE: a lista de obrigatórias não engole tudo", () => {
    const obrig = obrigatoriasNoEnvTs();
    expect(obrig.size, "nenhuma obrigatória reconhecida — o regex de lib/env.ts parou de casar").toBeGreaterThan(3);
    expect(obrig.size, "obrigatórias demais — a exclusão está engolindo o cruzamento").toBeLessThan(60);
  });

  it("CONTROLE: o .env.example tem variáveis vazias para cruzar", () => {
    expect(varsVaziasNoExemplo().size, "nenhuma var vazia no .env.example — cruzamento vazio").toBeGreaterThan(5);
  });

  it("nenhuma variável vazia no exemplo usa `??` com default real", () => {
    const vazias = varsVaziasNoExemplo();
    const obrigatorias = obrigatoriasNoEnvTs();
    const ruins = coalescenciasComDefaultReal()
      .filter((a) => vazias.has(a.var) && !obrigatorias.has(a.var))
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
