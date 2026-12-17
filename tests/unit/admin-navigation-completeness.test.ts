import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ADMIN_DESTINATIONS } from "@/lib/admin/navigation";

const ROOT = join(process.cwd(), "app", "admin", "(protected)");

function screensOfFirstLevel(): string[] {
  return readdirSync(ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("[") && !d.name.startsWith("("))
    .filter((d) => existsSync(join(ROOT, d.name, "page.tsx")))
    .map((d) => `/admin/${d.name}`)
    .sort();
}

const HREFS = ADMIN_DESTINATIONS.map((d) => d.href);

describe("installation administrator menu", () => {
  it("the instrument sees the screens (control: /admin/dashboard exists and has a port)", () => {
    expect(screensOfFirstLevel()).toContain("/admin/dashboard");
    expect(HREFS).toContain("/admin/dashboard");
  });

  it("Every first level screen has a menu entry", () => {
    const withoutPort = screensOfFirstLevel().filter((href) => !HREFS.includes(href));
    expect(
      withoutPort,
      "tela do administrador sem porta no menu: acrescente-a a ADMIN_DESTINATIONS em lib/admin/navigation.ts",
    ).toEqual([]);
  });

  it("the panel search draws from the SAME menu list (does not mount its own)", () => {
    const palette = readFileSync(
      join(process.cwd(), "components", "admin", "AdminCommandPalette.tsx"),
      "utf8",
    );
    expect(palette).toContain('from "@/lib/admin/navigation"');
    expect(palette).toContain("destinosDoAdmin");
    expect(palette, "lista de destinos copiada dentro da paleta").not.toContain('href: "/admin');
  });
});
