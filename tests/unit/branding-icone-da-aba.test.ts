import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { isPublicPath, PUBLIC_PATHS } from "@/lib/auth/public-paths";
import { ICONE_DESENHADO, iconeDaAba, letraDoIcone } from "@/lib/branding/icone";

const ROOT = process.cwd();

describe("tab icon letter", () => {
  it("Use the first letter of the name, in capital letters", () => {
    expect(letraDoIcone("Vendas Turbo")).toBe("V");
    expect(letraDoIcone("  acme crm  ")).toBe("A");
  });

  it("accepts accent — restricting to ASCII would return the second letter", () => {


    expect(letraDoIcone("Ótimo CRM")).toBe("Ó");
    expect(letraDoIcone("Ácaro")).toBe("Á");
  });

  it("skip the emoji and get the real first letter", () => {
    expect(letraDoIcone("🚀 Foguete")).toBe("F");
    expect(letraDoIcone("★ Estrela")).toBe("E");
  });

  it("returns null when there is no letter — and NOT the initial of the product", () => {
    expect(letraDoIcone("🚀")).toBeNull();
    expect(letraDoIcone("   ")).toBeNull();
    expect(letraDoIcone("···")).toBeNull();
  });

  it("digit counts as a letter — mark that starts with a number has an icon", () => {
    expect(letraDoIcone("360 Vendas")).toBe("3");
  });
});

describe("the icon loads for those who have NOT entered", () => {
  it("/icon is public path", () => {
    expect(isPublicPath("/icon")).toBe(true);
  });

  it("/manifest.webmanifest is public path", () => {
    expect(isPublicPath("/manifest.webmanifest")).toBe(true);
  });

  it("the entry is anchored — does not open /icon-secreto or /admin/icon", () => {

    expect(isPublicPath("/iconografia")).toBe(false);
    expect(isPublicPath("/admin/icon")).toBe(false);
    expect(isPublicPath("/icon/../app")).toBe(false);
  });

  it("the route exists on disk with the name the regex expects", () => {
    expect(fs.existsSync(path.join(ROOT, "app/icon.tsx"))).toBe(true);
    expect(PUBLIC_PATHS.some((re) => re.source === String.raw`^\/icon$`)).toBe(true);
  });

  it("the icon is generated at runtime, never frozen at build", () => {
    const icon = fs.readFileSync(path.join(ROOT, "app/icon.tsx"), "utf8");
    expect(icon).toMatch(/export const dynamic\s*=\s*"force-dynamic"/);

    expect(icon).toMatch(/marcaDaSaida\(null\)/);
  });

  it("the layout declares the icon — this is what kills the request to /favicon.ico", () => {
    const layout = fs.readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8");
    expect(layout).toMatch(/icons:\s*\{\s*icon:\s*iconeDaAba\(/);
    expect(ICONE_DESENHADO).toBe("/icon");
  });
});

describe("tab icon added to /admin/marca (migration 0443)", () => {
  const BASE = "https://proj.supabase.co";
  const PATH = "platform/33333333-3333-4333-8333-333333333333.png";

  it("without a file, the tab continues with the icon drawn", () => {
    expect(iconeDaAba(null, BASE)).toBe("/icon");
    expect(iconeDaAba(undefined, BASE)).toBe("/icon");
    expect(iconeDaAba("   ", BASE)).toBe("/icon");
  });

  it("with file, points to its public URL in the brand's bucket", () => {
    expect(iconeDaAba(PATH, BASE)).toBe(
      `${BASE}/storage/v1/object/public/brand-logos/${PATH}`,
    );
  });

  it("without known storage base, does not mount relative URL — falls into design", () => {

    expect(iconeDaAba(PATH, "")).toBe("/icon");
  });
});
