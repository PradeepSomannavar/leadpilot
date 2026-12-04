import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Sidebar } from "@/components/shell/Sidebar";
import { InstallationBrandingProvider } from "@/lib/branding/contexto";
import { toggleSidebar } from "@/app/actions/shell/toggleSidebar";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";

const authRef: { user: Pick<AuthUser, "is_platform_admin">; activeOrg: ActiveOrg | null } = {
  user: { is_platform_admin: false },
  activeOrg: null,
};

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => authRef,
  usePermission: () => false,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn() }),
  usePathname: () => "/app/inbox",
}));
vi.mock("@/components/connections/ConnectionHealthDot", () => ({
  ConnectionHealthDot: () => null,
}));
vi.mock("@/components/shell/ContadorDeCasos", () => ({
  ContadorDeCasos: () => null,
}));
vi.mock("@/components/shell/ContadorDaFila", () => ({
  ContadorDaFila: () => null,
}));
vi.mock("@/components/shell/ContadorDeTarefas", () => ({
  ContadorDeTarefas: () => null,
}));
vi.mock("@/app/actions/shell/toggleSidebar", () => ({
  toggleSidebar: vi.fn(),
}));
vi.mock("@/components/shell/VersionFooter", () => ({
  VersionFooter: () => null,
}));

function howRole(role: ActiveOrg["role"]) {
  authRef.user = { is_platform_admin: false };
  authRef.activeOrg = { orgId: "org-1", name: "Org", role };
}

function rowOfLogo(): Element | null {
  return document.querySelector(".h-14");
}

function footer(): Element | null {
  return document.querySelector(".border-t");
}

afterEach(cleanup);

describe("Sidebar — top collapse control (#2722)", () => {
  it("open: the button lives in the logo row, and the footer does not contain it", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    const button = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(rowOfLogo()?.contains(button)).toBe(true);
    expect(footer()?.contains(button)).toBe(false);
  });

  it("open: clicking saves the preference with the current state (false)", async () => {
    howRole("admin");
    const user = userEvent.setup();
    render(<Sidebar collapsed={false} />);
    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(vi.mocked(toggleSidebar)).toHaveBeenCalledWith(false);
  });

  it("collapsed: the «» exists outside the logo line, before the menu", () => {
    howRole("admin");
    render(<Sidebar collapsed={true} />);
    const button = screen.getByRole("button", { name: "Expand sidebar" });
    expect(rowOfLogo()?.contains(button)).toBe(false);
    expect(footer()?.contains(button)).toBe(false);

    const menu = document.querySelector("nav")!;
    expect(
      menu.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
  });
});

describe("Sidebar — the brand does not compete for the bar with the button (#2722 / review #2723)", () => {
  it("open: the button is just the icon, but it keeps the aria-label and gains title", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    const button = screen.getByRole("button", { name: "Collapse sidebar" });


    expect(screen.queryByText("Collapse")).toBeNull();

    expect(button.getAttribute("aria-label")).toBe("Collapse sidebar");
    expect(button).toHaveAttribute("title", "Collapse sidebar");
  });

  it("collapsed: the tooltip tells what the click does — Expand, not Collapse", () => {
    howRole("admin");
    render(<Sidebar collapsed={true} />);
    const button = screen.getByRole("button", { name: "Expand sidebar" });
    expect(button).toHaveAttribute("title", "Expand sidebar");
  });

  it("open: the button wrapper is shrink-0, so as not to be the first squeezed", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    const button = screen.getByRole("button", { name: "Collapse sidebar" });

    expect(button.parentElement?.className).toContain("shrink-0");
  });

  it("with private label: the image has a shrinking roof, and the wrapper is min-w-0", () => {
    authRef.user = { is_platform_admin: false };
    authRef.activeOrg = {
      orgId: "org-1",
      name: "Org",
      role: "admin",
      marca: { nome: "Clínica Sorriso Feliz", logoUrl: "https://marca/logo.png" },
    };
    render(<Sidebar collapsed={false} />);
    const img = document.querySelector("img")!;


    expect(img.className).toContain("max-w-[min(10rem,100%)]");
    expect(img.className).not.toContain("max-w-[10rem]");

    expect(img.parentElement?.className).toContain("min-w-0");
  });

  it("without logo: the long name truncates, with the full name in the title", () => {
    authRef.user = { is_platform_admin: false };
    authRef.activeOrg = {
      orgId: "org-1",
      name: "Org",
      role: "admin",
      marca: { nome: "Clínica Odontológica Sorriso Feliz", logoUrl: null },
    };
    render(
      <InstallationBrandingProvider
        marca={{ name: "Sistema do Revendedor", logoUrl: null, initial: "S" }}
      >
        <Sidebar collapsed={false} />
      </InstallationBrandingProvider>,
    );

    const name = screen.getByText("Clínica Odontológica Sorriso Feliz");
    expect(name.className).toContain("truncate");
    expect(name).toHaveAttribute("title", "Clínica Odontológica Sorriso Feliz");
  });

  it("only with dark art: light theme name also truncates (it's block)", () => {
    authRef.user = { is_platform_admin: false };
    authRef.activeOrg = {
      orgId: "org-1",
      name: "Org",
      role: "admin",
      marca: {
        nome: "Clínica Odontológica Sorriso Feliz",
        logoUrl: null,
        logoDarkUrl: "https://marca/logo-escuro.png",
      },
    };
    render(
      <InstallationBrandingProvider
        marca={{ name: "Sistema do Revendedor", logoUrl: null, initial: "S" }}
      >
        <Sidebar collapsed={false} />
      </InstallationBrandingProvider>,
    );
    const name = screen.getByText("Clínica Odontológica Sorriso Feliz");
    expect(name.className).toContain("truncate");
    expect(name.className.split(/\s+/)).toContain("block");
  });
});
