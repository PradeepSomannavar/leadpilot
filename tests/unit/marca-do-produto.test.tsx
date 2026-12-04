import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { Sidebar } from "@/components/shell/Sidebar";
import { CLASSES_DE_COR, LogotipoDoProduto, SimboloDoProduto } from "@/components/branding/MarcaDoProduto";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { DEFAULT_APP_NAME, marcaEhADoProduto, type Branding } from "@/lib/branding";
import { MarcaDaInstalacaoProvider } from "@/lib/branding/contexto";
import { CORES_DA_MARCA } from "@/lib/branding/desenho";

vi.mock("next/navigation", () => ({ usePathname: () => "/app/inbox", useRouter: () => ({ prefetch: vi.fn() }) }));
vi.mock("@/app/actions/shell/toggleSidebar", () => ({ toggleSidebar: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/components/connections/ConnectionHealthDot", () => ({
  ConnectionHealthDot: () => null,
}));


vi.mock("@/components/shell/ContadorDeCasos", () => ({ ContadorDeCasos: () => null }));
vi.mock("@/components/shell/ContadorDaFila", () => ({ ContadorDaFila: () => null }));


vi.mock("@/components/shell/ContadorDeTarefas", () => ({ ContadorDeTarefas: () => null }));
vi.mock("@/components/shell/VersionFooter", () => ({ VersionFooter: () => null }));

const user = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "admin@exemplo.test",
  is_platform_admin: false,
  organizations: [],
} as unknown as AuthUser;
const org = {
  orgId: "00000000-0000-4000-8000-0000000000aa",
  name: "Loja da Ana",
  role: "admin",
} as ActiveOrg;
let context: { user: AuthUser; activeOrg: ActiveOrg | null } = { user: user, activeOrg: org };
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => context }));

const PATTERN: Branding = { name: DEFAULT_APP_NAME, logoUrl: null, initial: "D" };

function renderSidebar(brand: Branding, collapsed: boolean) {
  return render(
    <MarcaDaInstalacaoProvider marca={brand}>
      <Sidebar collapsed={collapsed} />
    </MarcaDaInstalacaoProvider>,
  );
}

afterEach(() => {
  cleanup();
  context = { user: user, activeOrg: org };
});

describe("marcaEhADoProduto", () => {
  it("It's true only without the logo AND with the default name", () => {
    expect(marcaEhADoProduto(PATTERN)).toBe(true);
  });

  it("Those who changed their name DO NOT receive a logo that spells out another name", () => {
    expect(marcaEhADoProduto({ name: "Acme CRM", logoUrl: null })).toBe(false);
  });

  it("whoever went up soon already has theirs", () => {
    expect(marcaEhADoProduto({ name: DEFAULT_APP_NAME, logoUrl: "https://cdn.x/logo.png" })).toBe(
      false,
    );
  });
});

describe("the drawing in the sidebar", () => {
  it("open and without its own brand, shows the product logo (SVG, not <img>)", () => {
    renderSidebar(PATTERN, false);
    const logotipo = screen.getByRole("img", { name: DEFAULT_APP_NAME });
    expect(logotipo.tagName.toLowerCase()).toBe("svg");


    expect(document.querySelector("img")).toBeNull();

    expect(screen.queryByText(DEFAULT_APP_NAME)).toBeNull();
  });

  it("collapsed, it only shows the symbol — not the initial in text", () => {
    renderSidebar(PATTERN, true);
    expect(screen.getByRole("img", { name: DEFAULT_APP_NAME }).tagName.toLowerCase()).toBe("svg");
    expect(screen.queryByText("D")).toBeNull();
  });

  it("with the name of the installation, follows in text — the product design does not leak", () => {
    renderSidebar({ name: "Sistema do Revendedor", logoUrl: null, initial: "S" }, false);
    expect(screen.getByText("Sistema do Revendedor")).toBeTruthy();
    expect(document.querySelector("svg[role=img]")).toBeNull();
  });

  it("with the name of the ORGANIZATION on the standard installation, its name wins over the drawing", () => {
    context = { user: user, activeOrg: { ...org, marca: { nome: "Loja da Ana" } } };
    renderSidebar(PATTERN, false);
    expect(screen.getByText("Loja da Ana")).toBeTruthy();
    expect(document.querySelector("svg[role=img]")).toBeNull();
  });

  it("with the installation logo, the image wins over the design", () => {
    renderSidebar({ ...PATTERN, logoUrl: "https://cdn.exemplo.test/logo.png" }, false);
    expect(screen.getByRole("img").tagName.toLowerCase()).toBe("img");
  });
});

describe("the colors of the drawing", () => {
  it("component classes cover exactly the declared palette, in both themes", () => {


    const inClasses = Object.values(CLASSES_DE_COR).join(" ").match(/#[0-9a-f]{6}/g) ?? [];
    const inPalette = [...Object.values(CORES_DA_MARCA.claro), ...Object.values(CORES_DA_MARCA.escuro)];
    expect([...inClasses].sort()).toEqual([...inPalette].sort());
  });

  it("each theme has its own class: `dark:` in the dark, nothing in the light", () => {
    for (const [role, classes] of Object.entries(CLASSES_DE_COR)) {
      const key = role as keyof typeof CORES_DA_MARCA.claro;
      expect(classes).toContain(`fill-[${CORES_DA_MARCA.claro[key]}]`);
      expect(classes).toContain(`dark:fill-[${CORES_DA_MARCA.escuro[key]}]`);
    }
  });

  it("decorative hides from screen reader; without that, name the brand", () => {
    render(<SimboloDoProduto nome="Marca X" decorativo />);
    expect(document.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    cleanup();
    render(<LogotipoDoProduto nome="Marca X" />);
    expect(screen.getByRole("img", { name: "Marca X" })).toBeTruthy();
  });
});

describe("the favicon follows the same rule", () => {
  const icon = fs.readFileSync(path.join(process.cwd(), "app/icon.tsx"), "utf8");

  it("draws the symbol when the brand is that of the product, and the initial when it is not", () => {
    expect(icon).toMatch(/marcaEhADoProduto\(\{ name: marca\.nome, logoUrl: marca\.logoUrl \}\)/);
    expect(icon).toMatch(/<path d=\{SIMBOLO\.d\}/);
    expect(icon).toMatch(/letraDoIcone\(marca\.nome\)/);
  });
});

describe("the onboarding header follows the same rule as the favicon", () => {
  const layout = fs.readFileSync(path.join(process.cwd(), "app/onboarding/layout.tsx"), "utf8");

  it("the default brand follows the SVG that accompanies the theme, and the <img> is only valid for your own brand", () => {
    expect(layout).toMatch(
      /iconeUrl === ICONE_DESENHADO &&\s*marcaEhADoProduto\(\{ name: marcaDoIcone\.nome, logoUrl: marcaDoIcone\.logoUrl \}\)/,
    );
    expect(layout).toMatch(/simboloDoProduto \? \(\s*<SimboloDoProduto[^>]*decorativo/);
  });

  it("the icon is decorative: the name is already written next to it", () => {
    const img = layout.slice(layout.indexOf("<img"), layout.indexOf("/>", layout.indexOf("<img")));
    expect(img).toMatch(/alt=""/);
  });
});
