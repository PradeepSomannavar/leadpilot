import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  TELAS_DA_DEMONSTRACAO,
  textoDoResumo,
  type EstadoDaDemonstracao,
} from "../../scripts/lib/resumo-do-seed-de-demonstracao";

const ROOT = process.cwd();

const SECOND_ROUND: EstadoDaDemonstracao = {
  regras: { existem: 3, ligadas: 3, criadasAgora: 0 },
  execucoes: { existem: 3, criadasAgora: 0 },
  fluxo: { nome: "Contact follow-up (demo)", ativo: true },
  inscricoes: { existem: 4, criadasAgora: 0 },
};


function tabsOfRoute(route: string): string[] {
  const dir = path.join(ROOT, "app", ...route.split("/").filter(Boolean));
  const files = [
    path.join(dir, "page.tsx"),
    ...readdirSync(path.join(dir, "_components"))
      .filter((n) => n.endsWith(".tsx"))
      .map((n) => path.join(dir, "_components", n)),
  ];
  const tabs: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/<TabsTrigger\b[^>]*>\s*(?:\{t\("([^"]+)"\)\}|([^<{]+?))\s*<\/TabsTrigger>/g)) {
      tabs.push((m[1] ?? m[2])!);
    }
  }
  return tabs;
}

function labelInMenu(route: string): string | undefined {
  const catalog = readFileSync(path.join(ROOT, "lib/navigation/catalogo.ts"), "utf8");
  return new RegExp(`href: "${route.replace(/\//g, "\\/")}",\\s*label: "([^"]+)"`).exec(catalog)?.[1];
}

describe("demo seed summary", () => {
  it("in a repeated round says what exists, and that nothing has been created now", () => {
    const text = textoDoResumo(SECOND_ROUND);
    expect(text).toContain("Automations: 3 demo rules, 3 enabled (0 rules created this run)");
    expect(text).toContain("Activity: 3 runs in history (0 runs created this run)");
    expect(text).toContain("4 enrollments (0 enrollments created this run)");
    expect(text).not.toContain("Activity: 0 runs in history");
    expect(text).not.toContain("0 enrollments (");
  });

  it("does not state active flow or linked rule that the bank does not have", () => {
    const text = textoDoResumo({
      ...SECOND_ROUND,
      regras: { existem: 3, ligadas: 1, criadasAgora: 0 },
      fluxo: { ...SECOND_ROUND.fluxo, ativo: false },
    });
    expect(text).toContain("3 demo rules, 1 enabled");
    expect(text).toContain('"Contact follow-up (demo)" NOT active');
  });

  it("the instrument reads the screen tabs (control)", () => {


    expect(tabsOfRoute("/app/webhooks")).toEqual(expect.arrayContaining(["Receive data", "Automations"]));
    expect(tabsOfRoute("/app/webhooks")).not.toContain("Rules");
  });

  it("every screen and every tab that the summary tells you to look at exists with that name", () => {
    const text = textoDoResumo(SECOND_ROUND);
    for (const { tela: screen, rota: route, abas: tabs } of TELAS_DA_DEMONSTRACAO) {
      expect(labelInMenu(route), `o menu não chama ${route} de "${screen}"`).toBe(screen);
      const reais = tabsOfRoute(route);
      for (const tab of tabs) {
        expect(reais, `${screen} não tem a aba "${tab}"`).toContain(tab);
      }
      expect(text).toContain(`${screen} › tabs ${tabs.join(" and ")} (${route})`);
    }
  });
});
