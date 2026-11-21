import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";


import { RAIZ_DO_REPO, arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const COMPONENTE = path.join(RAIZ_DO_REPO, "components", "settings", "CabecalhoDaSubTela.tsx");
/** O índice — a tela que recebe as subtelas. Ela não se aponta para si. */
const INDICE = "app/app/settings/page.tsx";

const REDIRECIONAMENTOS: Record<string, string> = {
  "app/app/settings/canal-oficial/page.tsx": "conectar canal vive em Conexões",
  "app/app/settings/templates/page.tsx": "template é sub-aba do canal oficial",
  "app/app/settings/tenant/whatsapp/page.tsx": "gestão de conexões vive em Conexões",
};

/** Todos os `page.tsx` sob as Configurações, em caminho relativo à raiz. */
function paginas(): string[] {
  return arquivosDeCodigo(["app/app/settings"])
    .filter((arquivo) => path.basename(arquivo) === "page.tsx")
    .map(caminhoRelativo)
    .sort();
}

describe("volta das subtelas de Configurações", () => {
  it("a varredura acha as subtelas (controle positivo)", () => {
    const encontradas = paginas();
    // Zero arquivo é indistinguível de "está tudo em ordem": o controle
    // positivo é o que separa cerca quebrada de cerca verde.
    expect(encontradas.length).toBeGreaterThanOrEqual(20);
    expect(encontradas).toContain(INDICE);
    expect(encontradas).toContain("app/app/settings/tags/page.tsx");
    expect(fs.existsSync(path.join(RAIZ_DO_REPO, "components", "settings", "CabecalhoDaSubTela.tsx"))).toBe(
      true,
    );
  });

  it("nenhuma subtela ficou sem o cabeçalho de volta", () => {
    const semCabecalho = paginas().filter((arquivo) => {
      if (arquivo === INDICE) return false;
      if (arquivo in REDIRECIONAMENTOS) return false;
      const fonte = fs.readFileSync(path.join(RAIZ_DO_REPO, arquivo), "utf8");
      // Import sem uso não basta: o nome tem de aparecer no JSX também.
      return !/import\s*\{[^}]*CabecalhoDaSubTela[^}]*\}/.test(fonte) || !/<CabecalhoDaSubTela[\s>]/.test(fonte);
    });
    expect(
      semCabecalho,
      `Subtela de Configurações sem caminho de volta ao índice. Use <CabecalhoDaSubTela/> ` +
        `(components/settings/CabecalhoDaSubTela.tsx) no topo da tela:\n  ${semCabecalho.join("\n  ")}`,
    ).toEqual([]);
  });

  it("o índice não ganhou o cabeçalho — ele não se aponta para si", () => {
    const fonte = fs.readFileSync(path.join(RAIZ_DO_REPO, INDICE), "utf8");
    expect(fonte).not.toMatch(/<CabecalhoDaSubTela[\s>]/);
  });

  it("os redirecionamentos continuam sendo redirecionamento", () => {
    for (const [arquivo, motivo] of Object.entries(REDIRECIONAMENTOS)) {
      expect(fs.existsSync(path.join(RAIZ_DO_REPO, arquivo)), `${arquivo} sumiu (${motivo})`).toBe(true);
      const fonte = fs.readFileSync(path.join(RAIZ_DO_REPO, arquivo), "utf8");
      expect(fonte, `${arquivo} deixou de redirecionar (${motivo})`).toMatch(/\bredirect\(/);
      // Tela de verdade renderiza JSX; redirecionamento puro não tem o que mostrar.
      expect(fonte, `${arquivo} virou tela: então ela precisa do cabeçalho`).not.toMatch(/<CabecalhoDaSubTela/);
    }
  });

  it("o cabeçalho aponta para o índice e o rótulo sai do dicionário", () => {
    const fonte = fs.readFileSync(COMPONENTE, "utf8");
    expect(fonte).toContain('href="/app/settings"');
    expect(fonte).toContain('traduzir("Back to Settings", idioma)');
    // Texto solto no JSX continuaria sem passar pelo dicionário.
    expect(fonte).not.toMatch(/>\s*Back to Settings\s*</);
  });

});
