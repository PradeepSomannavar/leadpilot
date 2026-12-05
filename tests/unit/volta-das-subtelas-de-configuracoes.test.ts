import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";


import { RAIZ_DO_REPO, arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const COMPONENT = path.join(RAIZ_DO_REPO, "components", "settings", "CabecalhoDaSubTela.tsx");

const INDEX = "app/app/settings/page.tsx";

const REDIRECIONAMENTOS: Record<string, string> = {
  "app/app/settings/canal-oficial/page.tsx": "conectar canal vive em Conexões",
  "app/app/settings/templates/page.tsx": "template é sub-aba do canal oficial",
  "app/app/settings/tenant/whatsapp/page.tsx": "gestão de conexões vive em Conexões",
};


function pages(): string[] {
  return arquivosDeCodigo(["app/app/settings"])
    .filter((file) => path.basename(file) === "page.tsx")
    .map(caminhoRelativo)
    .sort();
}

describe("back to the Settings subscreens", () => {
  it("the scan finds the subscreens (positive control)", () => {
    const found = pages();


    expect(found.length).toBeGreaterThanOrEqual(20);
    expect(found).toContain(INDEX);
    expect(found).toContain("app/app/settings/tags/page.tsx");
    expect(fs.existsSync(path.join(RAIZ_DO_REPO, "components", "settings", "CabecalhoDaSubTela.tsx"))).toBe(
      true,
    );
  });

  it("no subscreen was left without the header back", () => {
    const withoutHeader = pages().filter((file) => {
      if (file === INDEX) return false;
      if (file in REDIRECIONAMENTOS) return false;
      const source = fs.readFileSync(path.join(RAIZ_DO_REPO, file), "utf8");

      return !/import\s*\{[^}]*CabecalhoDaSubTela[^}]*\}/.test(source) || !/<CabecalhoDaSubTela[\s>]/.test(source);
    });
    expect(
      withoutHeader,
      `Subtela de Configurações sem caminho de volta ao índice. Use <CabecalhoDaSubTela/> ` +
        `(components/settings/CabecalhoDaSubTela.tsx) no topo da tela:\n  ${withoutHeader.join("\n  ")}`,
    ).toEqual([]);
  });

  it("the index didn't get the header — it doesn't point to you", () => {
    const source = fs.readFileSync(path.join(RAIZ_DO_REPO, INDEX), "utf8");
    expect(source).not.toMatch(/<CabecalhoDaSubTela[\s>]/);
  });

  it("redirects remain redirects", () => {
    for (const [file, reason] of Object.entries(REDIRECIONAMENTOS)) {
      expect(fs.existsSync(path.join(RAIZ_DO_REPO, file)), `${file} sumiu (${reason})`).toBe(true);
      const source = fs.readFileSync(path.join(RAIZ_DO_REPO, file), "utf8");
      expect(source, `${file} deixou de redirecionar (${reason})`).toMatch(/\bredirect\(/);

      expect(source, `${file} virou tela: então ela precisa do cabeçalho`).not.toMatch(/<CabecalhoDaSubTela/);
    }
  });

  it("the header points to the index and the label leaves the dictionary", () => {
    const source = fs.readFileSync(COMPONENT, "utf8");
    expect(source).toContain('href="/app/settings"');
    expect(source).toContain('translate("Back to Settings", idioma)');

    expect(source).not.toMatch(/>\s*Back to Settings\s*</);
  });

});
