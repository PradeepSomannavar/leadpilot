import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { BLOCOS_DE_AJUDA, blocosVisiveis } from "@/lib/ajuda/hub";
import { GRUPO_NO_RODAPE, NAV_CATALOG } from "@/lib/navigation/catalogo";
import { destinosDaInterface } from "@/lib/navigation/interface";

const ROOT = process.cwd();
const BASE = path.join(ROOT, "app", "app");

function screenThere(href: string): boolean {
  const relativo = href.replace(/^\/app\/?/, "");
  return fs.existsSync(path.join(BASE, relativo, "page.tsx"));
}

const allTexts = BLOCOS_DE_AJUDA.flatMap((block) => [
  block.titulo,
  ...block.itens.flatMap((item) => [item.texto, item.detalhe]),
]);

describe("in-product help", () => {
  it("there is a door in the catalogue, in the menu footer and lastly", () => {
    const item = NAV_CATALOG.find((d) => d.href === "/app/ajuda");
    if (!item) throw new Error("o item /app/ajuda não existe em NAV_CATALOG");

    expect(item.group, "Ajuda tem de viver no rodapé fixo").toBe(GRUPO_NO_RODAPE);
    expect("sidebar" in item && item.sidebar, "sem `sidebar: true` o rodapé não a desenha").toBe(
      true,
    );
    expect(
      NAV_CATALOG.indexOf(item),
      "Ajuda é o ÚLTIMO item: é o que se procura quando o resto falhou",
    ).toBe(NAV_CATALOG.length - 1);
  });

  it("every screen pointed to by the hub exists on disk", () => {
    const mortos = BLOCOS_DE_AJUDA.flatMap((block) => block.itens)
      .map((item) => item.href)
      .filter((href) => !screenThere(href));

    expect(mortos, `Ajuda apontando para tela que não existe:\n  ${mortos.join("\n  ")}`).toEqual(
      [],
    );
  });


  it("the installer block only appears for the server owner", () => {
    const destinations = destinosDaInterface(undefined, false, "admin", [], []);
    const toWhoUses = blocosVisiveis(false, destinations).map((b) => b.titulo);
    const toWhoInstalls = blocosVisiveis(true, destinations).map((b) => b.titulo);

    expect(toWhoUses).not.toContain("For whoever installs and maintains");
    expect(toWhoInstalls).toContain("For whoever installs and maintains");

    expect(toWhoInstalls).toEqual(expect.arrayContaining(toWhoUses));
  });

  it("tenant admin with full interface maintains product journeys", () => {


    const destinations = destinosDaInterface(undefined, false, "admin", [], []);
    expect(blocosVisiveis(false, destinations).flatMap((b) => b.itens).length).toBe(9);
  });
});
