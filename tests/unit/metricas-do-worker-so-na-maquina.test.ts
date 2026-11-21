import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const COMPOSES = ["docker-compose.yml", "docker-compose.local.yml"] as const;

function linhasDePortaDoWorker(yaml: string): string[] {
  const inicio = yaml.search(/^ {2}worker:\s*$/m);
  if (inicio < 0) return [];
  const resto = yaml.slice(inicio + 1);
  const fim = resto.search(/^ {2}[a-z0-9_-]+:\s*$/m);
  const bloco = fim < 0 ? resto : resto.slice(0, fim);
  return bloco
    .split("\n")
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter((l) => /^-\s*"?[\d.:]+"?$/.test(l) && l.includes("8787"));
}

describe("métricas do worker ficam na máquina de quem roda", () => {
  for (const arquivo of COMPOSES) {
    it(`${arquivo}: a porta 8787 só é publicada em 127.0.0.1`, () => {
      const yaml = fs.readFileSync(path.join(process.cwd(), arquivo), "utf8");
      const linhas = linhasDePortaDoWorker(yaml);
      // Controle positivo: se o parser não achar a linha, o teste não pode
      // passar por "não havia nada para reprovar".
      expect(linhas.length).toBeGreaterThan(0);
      for (const linha of linhas) {
        expect(linha).toMatch(/^-\s*"?127\.0\.0\.1:8787:8787"?$/);
      }
    });
  }
});
