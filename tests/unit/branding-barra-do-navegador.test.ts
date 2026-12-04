import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  coresDaBarraDoNavegador,
  type CorDaBarra,
} from "@/lib/branding/barra-do-navegador";
import type { Regua, TemaDaRegua } from "@/lib/branding/contraste";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";

const ROOT = process.cwd();

describe("browser bar color", () => {
  const bg = (theme: TemaDaRegua) =>
    theme.base.find((t) => t.chave === "--color-bg")?.hex;

  it("the two entries come from the ruler, not from a typed literal", () => {
    const colors = coresDaBarraDoNavegador(REGUA_DO_PRODUTO);
    expect(colors).toEqual<CorDaBarra[]>([
      {
        media: "(prefers-color-scheme: light)",


        color: bg(REGUA_DO_PRODUTO.claro) as string,
      },
      {
        media: "(prefers-color-scheme: dark)",
        color: bg(REGUA_DO_PRODUTO.escuro) as string,
      },
    ]);
  });

  it("today's ruler has both bottoms — otherwise the case above would be empty", () => {


    expect(bg(REGUA_DO_PRODUTO.claro)).toMatch(/^#[0-9a-f]{6}$/);
    expect(bg(REGUA_DO_PRODUTO.escuro)).toMatch(/^#[0-9a-f]{6}$/);
    expect(bg(REGUA_DO_PRODUTO.claro)).not.toBe(bg(REGUA_DO_PRODUTO.escuro));
  });

  it("theme without `--color-bg` disappears from the list instead of bringing down the entire screen", () => {
    const withoutBackground: Regua = {
      ...REGUA_DO_PRODUTO,
      escuro: { ...REGUA_DO_PRODUTO.escuro, base: [] },
    };
    const colors = coresDaBarraDoNavegador(withoutBackground);
    expect(colors).toHaveLength(1);
    expect(colors[0]?.media).toBe("(prefers-color-scheme: light)");
  });

  it("layout doesn't retype background hexes — fourth copy fails here", () => {
    const layout = fs.readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8");
    for (const theme of [REGUA_DO_PRODUTO.claro, REGUA_DO_PRODUTO.escuro]) {
      const hex = bg(theme);
      expect(hex).toBeTruthy();
      expect(
        layout.includes(hex as string),
        `app/layout.tsx voltou a escrever ${hex} à mão. A cor da barra tem UMA ` +
          `fonte: REGUA_DO_PRODUTO, via coresDaBarraDoNavegador().`,
      ).toBe(false);
    }
  });
});
