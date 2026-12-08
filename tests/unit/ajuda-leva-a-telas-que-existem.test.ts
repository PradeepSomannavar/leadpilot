import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { HELP_BLOCKS, visibleBlocks } from "@/lib/ajuda/hub";
import { FOOTER_GROUP, NAV_CATALOG } from "@/lib/navigation/catalogo";
import { interfaceDestinations } from "@/lib/navigation/interface";

const ROOT = process.cwd();
const BASE = path.join(ROOT, "app", "app");

function screenThere(href: string): boolean {
  const relativo = href.replace(/^\/app\/?/, "");
  return fs.existsSync(path.join(BASE, relativo, "page.tsx"));
}

const allTexts = HELP_BLOCKS.flatMap((block) => [
  block.titulo,
  ...block.itens.flatMap((item) => [item.texto, item.detalhe]),
]);

describe("in-product help", () => {
  it("there is a door in the catalogue, in the menu footer and lastly", () => {
    const item = NAV_CATALOG.find((d) => d.href === "/app/ajuda");
    if (!item) throw new Error("o item /app/ajuda não existe em NAV_CATALOG");

    expect(item.group, "Ajuda tem de viver no rodapé fixo").toBe(FOOTER_GROUP);
    expect("sidebar" in item && item.sidebar, "sem `sidebar: true` o rodapé não a desenha").toBe(
      true,
    );
    expect(
      NAV_CATALOG.indexOf(item),
      "Ajuda é o ÚLTIMO item: é o que se procura quando o resto falhou",
    ).toBe(NAV_CATALOG.length - 1);
  });

  it("every screen pointed to by the hub exists on disk", () => {
    const mortos = HELP_BLOCKS.flatMap((block) => block.itens)
      .map((item) => item.href)
      .filter((href) => !screenThere(href));

    expect(mortos, `Ajuda apontando para tela que não existe:\n  ${mortos.join("\n  ")}`).toEqual(
      [],
    );
  });


  it("the installer block only appears for the server owner", () => {
    const destinations = interfaceDestinations(undefined, false, "admin", [], []);
    const toWhoUses = visibleBlocks(false, destinations).map((b) => b.titulo);
    const toWhoInstalls = visibleBlocks(true, destinations).map((b) => b.titulo);

    expect(toWhoUses).not.toContain("For whoever installs and maintains");
    expect(toWhoInstalls).toContain("For whoever installs and maintains");

    expect(toWhoInstalls).toEqual(expect.arrayContaining(toWhoUses));
  });

  it("tenant admin with full interface maintains product journeys", () => {


    const destinations = interfaceDestinations(undefined, false, "admin", [], []);
    expect(visibleBlocks(false, destinations).flatMap((b) => b.itens).length).toBe(9);
  });
});
