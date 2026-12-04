import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function pagesServerOutOfApp(): string[] {
  const achados: string[] = [];

  function scan(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const complete = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;

        if (path.relative(ROOT, complete).replace(/\\/g, "/") === "app/app") continue;
        scan(complete);
      } else if (entry.name === "page.tsx" || entry.name === "layout.tsx") {
        achados.push(complete);
      }
    }
  }

  scan(path.join(ROOT, "app"));
  return achados.sort();
}


const RESOLVE = "outputBranding";

const PAGES = pagesServerOutOfApp();

function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((row) => !row.trimStart().startsWith("//"))
    .join("\n");
}

const code = (relativo: string) =>
  withoutComments(fs.readFileSync(path.join(ROOT, relativo), "utf8"));

describe("the text name of public pages comes from the BANK", () => {
  it("the scan finds the real pages — and the /legal ones are on them", () => {
    const relativos = PAGES.map((p) => path.relative(ROOT, p).replace(/\\/g, "/"));
    expect(relativos.length).toBeGreaterThan(50);
    expect(relativos).toContain("app/legal/layout.tsx");
    expect(relativos).toContain("app/legal/privacy/page.tsx");
    expect(relativos).toContain("app/legal/terms/page.tsx");
    expect(relativos).toContain("app/page.tsx");

    expect(relativos.filter((r) => r.startsWith("app/app/"))).toEqual([]);
  });

  it("none of them write the brand name as `branding()` (only `.env`)", () => {
    const infratoras = PAGES.map((p) => path.relative(ROOT, p).replace(/\\/g, "/")).filter(
      (relativo) => /\bbranding\(\)/.test(code(relativo)),
    );
    expect(
      infratoras,
      "página server fora de /app voltou a ler o nome de `branding()`, que só lê o\n" +
        ".env — a marca gravada pela tela não chega a ela. Use `outputBranding(null)`\n" +
        "(lib/branding/saida): banco acima do .env e nunca lança.",
    ).toEqual([]);
  });

  it("those that resolve the brand do so through the bank's resolver, in the right place", () => {
    const withResolve = PAGES.filter((p) =>
      code(path.relative(ROOT, p).replace(/\\/g, "/")).includes(RESOLVE),
    ).map((p) => path.relative(ROOT, p).replace(/\\/g, "/"));

    expect(withResolve.length).toBeGreaterThanOrEqual(7);
    expect(withResolve).toContain("app/legal/layout.tsx");
    expect(withResolve).toContain("app/page.tsx");

    for (const relativo of withResolve) {
      expect(
        code(relativo).includes(`import { ${RESOLVE} } from "@/lib/branding/saida"`),
        `${relativo} deve importar ${RESOLVE} de lib/branding/saida para o nome em texto`,
      ).toBe(true);
    }
  });

  it("/legal's body (`sistema` of `lib/legal/operador.ts`) also comes from the bank", () => {
    const source = code("lib/legal/operador.ts");
    expect(source).not.toMatch(/\bbranding\(\)/);
    expect(source).toContain(`import { ${RESOLVE} } from "@/lib/branding/saida"`);
  });

  it("onboarding (connect-nuvemshop), which is a client, reads from the bank's CONTEXT", () => {
    const source = fs.readFileSync(
      path.join(ROOT, "app/onboarding/connect-nuvemshop/_client.tsx"),
      "utf8",
    );
    expect(source).toContain("useInstallationBranding()");
    expect(withoutComments(source)).not.toContain("branding()");
  });

  it("🔴 the LGPD PDF remains UNbranded — it names the controller", () => {
    const source = code("lib/lgpd/pdf-renderer.tsx");
    expect(source).not.toMatch(/\bbranding\(\)/);
    expect(source).not.toContain(RESOLVE);
  });
});
