import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = process.cwd();

/** Como o nome aparece no AGENTS.md → nome do pacote no package.json. */
const BIBLIOTECAS: Array<{ rotulo: string; pacote: string }> = [
  { rotulo: "Next\\.js", pacote: "next" },
  { rotulo: "React", pacote: "react" },
  { rotulo: "TypeScript", pacote: "typescript" },
  { rotulo: "Tailwind", pacote: "tailwindcss" },
  { rotulo: "Zod", pacote: "zod" },
  { rotulo: "Vitest", pacote: "vitest" },
  { rotulo: "Playwright", pacote: "@playwright/test" },
  { rotulo: "Sentry", pacote: "@sentry/nextjs" },
  { rotulo: "ESLint", pacote: "eslint" },
];

function versaoInstalada(pkg: Record<string, Record<string, string>>, nome: string): string {
  const bruto = pkg.dependencies?.[nome] ?? pkg.devDependencies?.[nome];
  if (!bruto) throw new Error(`${nome} não está no package.json`);
  return bruto.replace(/^[\^~>=<\s]+/, "");
}

describe("AGENTS.md × package.json", () => {
  const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
    string,
    Record<string, string>
  >;

  for (const { rotulo, pacote } of BIBLIOTECAS) {
    it(`declara a versão certa de ${pacote}`, () => {
      const achado = agents.match(new RegExp(`${rotulo}\\s+(\\d+(?:\\.\\d+)*)`));
      expect(achado, `AGENTS.md não declara a versão de ${pacote}`).toBeTruthy();

      const declarada = achado![1]!;
      const instalada = versaoInstalada(pkg, pacote);

      expect(
        /^\d+$/.test(declarada),
        `AGENTS.md declara ${pacote} ${declarada}: escreva só a MAJOR. A minor não é ` +
          `coberta por este gate (issue #235), e declarar o que ninguém verifica é como ` +
          `o "Zod 3" da #66 entrou.`,
      ).toBe(true);

      expect(
        instalada.split(".")[0] === declarada,
        `AGENTS.md diz ${pacote} ${declarada}, package.json tem ${instalada}`,
      ).toBe(true);
    });
  }
});
