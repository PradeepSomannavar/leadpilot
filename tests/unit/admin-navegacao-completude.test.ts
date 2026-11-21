import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ADMIN_DESTINATIONS } from "@/lib/admin/navegacao";

const RAIZ = join(process.cwd(), "app", "admin", "(protected)");

function telasDoPrimeiroNivel(): string[] {
  return readdirSync(RAIZ, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("[") && !d.name.startsWith("("))
    .filter((d) => existsSync(join(RAIZ, d.name, "page.tsx")))
    .map((d) => `/admin/${d.name}`)
    .sort();
}

const HREFS = ADMIN_DESTINATIONS.map((d) => d.href);

describe("menu do administrador da instalação", () => {
  it("o instrumento enxerga as telas (controle: /admin/dashboard existe e tem porta)", () => {
    expect(telasDoPrimeiroNivel()).toContain("/admin/dashboard");
    expect(HREFS).toContain("/admin/dashboard");
  });

  it("toda tela de primeiro nível tem uma entrada no menu", () => {
    const semPorta = telasDoPrimeiroNivel().filter((href) => !HREFS.includes(href));
    expect(
      semPorta,
      "tela do administrador sem porta no menu: acrescente-a a ADMIN_DESTINATIONS em lib/admin/navegacao.ts",
    ).toEqual([]);
  });

  it("a busca do painel bebe da MESMA lista do menu (não monta a dela)", () => {
    const paleta = readFileSync(
      join(process.cwd(), "components", "admin", "AdminCommandPalette.tsx"),
      "utf8",
    );
    expect(paleta).toContain('from "@/lib/admin/navegacao"');
    expect(paleta).toContain("destinosDoAdmin");
    expect(paleta, "lista de destinos copiada dentro da paleta").not.toContain('href: "/admin');
  });
});
