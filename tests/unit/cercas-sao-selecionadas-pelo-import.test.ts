import { describe, expect, it } from "vitest";

import { ehCerca, selecionarCercas } from "../../vitest.cercas";

const REPROVARAM_NO_FIM_DA_SUITE = [
  "tests/unit/apendice-do-baseline-nao-diverge-da-cadeia.test.ts",
  "tests/unit/documentacao-aponta-para-o-que-existe.test.ts",
  "tests/unit/varredura-anon-e-o-ultimo-bloco.test.ts",
  // 24/09/2026: o teste de idioma que ainda é relevante importa módulo puro
  // (fragmento de release) e entra pela regra transitiva de vitest.cercas.ts.
  "tests/unit/fragmentos-de-release.test.ts",
];

describe("pnpm cercas — quem entra", () => {
  const selecionadas = selecionarCercas(process.cwd());

  it("as guardas que reprovaram no fim da suíte longa estão na seleção", () => {
    expect(REPROVARAM_NO_FIM_DA_SUITE.filter((f) => !selecionadas.includes(f))).toEqual([]);
  });

  it("nenhuma suíte de outro runner entra", () => {
    expect(
      selecionadas.filter((f) => /^tests\/(e2e|invariants|journeys)\//.test(f)),
    ).toEqual([]);
  });

  // Controle negativo: sem ele, um classificador que aceitasse tudo passaria
  // nos dois casos acima e rodaria a suíte inteira sem jsdom.
  it("arquivo que importa código do produto NÃO é cerca", () => {
    expect(ehCerca(`import { x } from "@/lib/x";\nimport { it } from "vitest";`)).toBe(false);
    expect(ehCerca(`import { y } from "./y";`)).toBe(false);
    expect(ehCerca(`const m = await import("@/lib/m");`)).toBe(false);
    expect(ehCerca(`import { render } from "@testing-library/react";`)).toBe(false);
  });

  it("teste cuja cadeia usa global do browser NÃO é cerca", () => {
    expect(selecionadas).not.toContain("lib/clipboard.test.ts");
  });

  it("import escrito em comentário não conta como import", () => {
    expect(
      ehCerca(`// por \`import { x } from "@/lib/x"\`\nimport { it } from "vitest";`),
    ).toBe(true);
  });

  it("arquivo que só lê o repositório é cerca", () => {
    expect(
      ehCerca(
        `import { readFileSync } from "node:fs";\nimport path from "node:path";\nimport { it } from "vitest";`,
      ),
    ).toBe(true);
  });
});
