import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const PASTAS = ["app", "components", "hooks", "lib"];
const SEM_FALLBACK = /hsl\(var\(--[a-z0-9-]+\)\)/g;

function fontes(): string[] {
  return PASTAS.flatMap((pasta) =>
    (fs.readdirSync(path.join(RAIZ, pasta), { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => path.join(pasta, f)),
  );
}

describe("cor de gráfico aponta para token que pinta", () => {
  it("nenhum `hsl(var(--token))` sem fallback no código de produção", () => {
    const achados = fontes().flatMap((arquivo) => {
      const texto = fs.readFileSync(path.join(RAIZ, arquivo), "utf8");
      return [...texto.matchAll(SEM_FALLBACK)].map((m) => `${arquivo}: ${m[0]}`);
    });
    expect(achados).toEqual([]);
  });

  it("a sonda enxerga o padrão que ela proíbe (controle positivo)", () => {
    expect('stroke="hsl(var(--accent))"'.match(SEM_FALLBACK)).toHaveLength(1);
    expect('stopColor="hsl(var(--chart-2,142 76% 36%))"'.match(SEM_FALLBACK)).toBeNull();
  });
});
