import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  browserBarColors,
  type BarColor,
} from "@/lib/branding/barra-do-navegador";
import type { Scale, ScaleTheme } from "@/lib/branding/contraste";
import { PRODUCT_SCALE } from "@/lib/branding/regua-do-produto";

const ROOT = process.cwd();

describe("browser bar color", () => {
  const bg = (theme: ScaleTheme) =>
    theme.base.find((t) => t.chave === "--color-bg")?.hex;

  it("the two entries come from the ruler, not from a typed literal", () => {
    const colors = browserBarColors(PRODUCT_SCALE);
    expect(colors).toEqual<BarColor[]>([
      {
        media: "(prefers-color-scheme: light)",


        color: bg(PRODUCT_SCALE.claro) as string,
      },
      {
        media: "(prefers-color-scheme: dark)",
        color: bg(PRODUCT_SCALE.escuro) as string,
      },
    ]);
  });

  it("today's ruler has both bottoms — otherwise the case above would be empty", () => {


    expect(bg(PRODUCT_SCALE.claro)).toMatch(/^#[0-9a-f]{6}$/);
    expect(bg(PRODUCT_SCALE.escuro)).toMatch(/^#[0-9a-f]{6}$/);
    expect(bg(PRODUCT_SCALE.claro)).not.toBe(bg(PRODUCT_SCALE.escuro));
  });

  it("theme without `--color-bg` disappears from the list instead of bringing down the entire screen", () => {
    const withoutBackground: Scale = {
      ...PRODUCT_SCALE,
      escuro: { ...PRODUCT_SCALE.escuro, base: [] },
    };
    const colors = browserBarColors(withoutBackground);
    expect(colors).toHaveLength(1);
    expect(colors[0]?.media).toBe("(prefers-color-scheme: light)");
  });

  it("layout doesn't retype background hexes — fourth copy fails here", () => {
    const layout = fs.readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8");
    for (const theme of [PRODUCT_SCALE.claro, PRODUCT_SCALE.escuro]) {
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
