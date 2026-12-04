import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { Sidebar } from "@/components/shell/Sidebar";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import type { Branding } from "@/lib/branding";
import { InstallationBrandingProvider } from "@/lib/branding/contexto";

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

let brandOfInstallation: Branding = {
  name: "Sistema do Revendedor",
  logoUrl: null,
  initial: "S",
};


function renderSidebar(props: { collapsed: boolean }) {
  return render(
    <InstallationBrandingProvider marca={brandOfInstallation}>
      <Sidebar collapsed={props.collapsed} />
    </InstallationBrandingProvider>,
  );
}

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
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => context,
}));

describe("the brand name in the sidebar", () => {
  it("no organization branding, shows facility name", () => {
    context = { user: user, activeOrg: org };
    renderSidebar({ collapsed: false });
    expect(screen.getByText("Sistema do Revendedor")).toBeTruthy();
  });

  it("branded by the organization, its name REPLACES that of the facility", () => {
    context = { user: user, activeOrg: { ...org, marca: { nome: "Loja da Ana" } } };
    renderSidebar({ collapsed: false });
    expect(screen.getByText("Loja da Ana")).toBeTruthy();


    expect(screen.queryByText("Sistema do Revendedor")).toBeNull();
  });

  it("collected, the initial accompanies the name that the bar shows", () => {


    context = { user: user, activeOrg: { ...org, marca: { nome: "Loja da Ana" } } };
    renderSidebar({ collapsed: true });
    expect(screen.getByText("L")).toBeTruthy();
    expect(screen.queryByText("S")).toBeNull();
  });
});

describe("the logo in the sidebar", () => {
  const LOGO_OF_INSTALLATION = "https://cdn.exemplo.test/revendedor.png";
  const LOGO_OF_ORG = "https://cdn.exemplo.test/loja-da-ana.png";

  afterEach(() => {
    brandOfInstallation = { name: "Sistema do Revendedor", logoUrl: null, initial: "S" };
  });

  const image = () => screen.getByRole("img");

  it("with the installation logo, the bar draws the image in place of the name", () => {
    brandOfInstallation = { ...brandOfInstallation, logoUrl: LOGO_OF_INSTALLATION };
    context = { user: user, activeOrg: org };
    renderSidebar({ collapsed: false });

    expect(image().getAttribute("src")).toBe(LOGO_OF_INSTALLATION);


    expect(screen.queryByText("Sistema do Revendedor")).toBeNull();
  });

  it("the organization's logo REPLACES that of the installation", () => {
    brandOfInstallation = { ...brandOfInstallation, logoUrl: LOGO_OF_INSTALLATION };
    context = {
      user: user,
      activeOrg: { ...org, marca: { nome: "Loja da Ana", logoUrl: LOGO_OF_ORG } },
    };
    renderSidebar({ collapsed: false });

    expect(image().getAttribute("src")).toBe(LOGO_OF_ORG);


    expect(image().getAttribute("alt")).toBe("Loja da Ana");
  });

  it("EMPTY logo on the organization falls to that of the installation, does not erase the mark", () => {
    brandOfInstallation = { ...brandOfInstallation, logoUrl: LOGO_OF_INSTALLATION };
    context = { user: user, activeOrg: { ...org, marca: { logoUrl: "" } } };
    renderSidebar({ collapsed: false });

    expect(image().getAttribute("src")).toBe(LOGO_OF_INSTALLATION);
  });

  it("without any logo, it remains the name — not a broken image", () => {
    context = { user: user, activeOrg: org };
    renderSidebar({ collapsed: false });

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Sistema do Revendedor")).toBeTruthy();
  });
});
