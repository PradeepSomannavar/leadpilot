import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = process.cwd();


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

function versionInstalled(pkg: Record<string, Record<string, string>>, name: string): string {
  const bruto = pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];
  if (!bruto) throw new Error(`${name} não está no package.json`);
  return bruto.replace(/^[\^~>=<\s]+/, "");
}

describe("AGENTS.md × package.json", () => {
  const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
    string,
    Record<string, string>
  >;

  for (const { rotulo: label, pacote: packageValue } of BIBLIOTECAS) {
    it(`declare the right version of ${packageValue}`, () => {
      const find = agents.match(new RegExp(`${label}\\s+(\\d+(?:\\.\\d+)*)`));
      expect(find, `AGENTS.md não declara a versão de ${packageValue}`).toBeTruthy();

      const declarada = find![1]!;
      const installed = versionInstalled(pkg, packageValue);

      expect(
        /^\d+$/.test(declarada),
        `AGENTS.md declara ${packageValue} ${declarada}: escreva só a MAJOR. A minor não é ` +
          `coberta por este gate (issue #235), e declarar o que ninguém verifica é como ` +
          `o "Zod 3" da #66 entrou.`,
      ).toBe(true);

      expect(
        installed.split(".")[0] === declarada,
        `AGENTS.md diz ${packageValue} ${declarada}, package.json tem ${installed}`,
      ).toBe(true);
    });
  }
});
