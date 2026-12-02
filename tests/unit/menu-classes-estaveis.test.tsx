import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Sidebar } from "@/components/shell/Sidebar";
import { validarCssPersonalizado } from "@/lib/branding/css-personalizado";
import { GRUPO_NO_RODAPE, NAV_GROUPS, NAV_CATALOG } from "@/lib/navigation/catalogo";
import {
  CLASSES_DE_GRUPO,
  CLASSES_DE_ITEM,
  classeDoGrupo,
  classeDoItem,
} from "@/lib/navigation/classes-estaveis";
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
vi.mock("@/components/shell/ContadorDeCasos", () => ({ ContadorDeCasos: () => null }));
vi.mock("@/components/shell/ContadorDaFila", () => ({ ContadorDaFila: () => null }));
vi.mock("@/components/shell/ContadorDeTarefas", () => ({ ContadorDeTarefas: () => null }));
vi.mock("@/app/actions/shell/toggleSidebar", () => ({ toggleSidebar: vi.fn() }));
vi.mock("@/components/shell/VersionFooter", () => ({ VersionFooter: () => null }));

function howAdmin() {
  authRef.user = { is_platform_admin: false };
  authRef.activeOrg = { orgId: "org-1", name: "Org", role: "admin" };
}

afterEach(cleanup);

describe("the menu class contract is closed and declared", () => {
  it("Every group in the catalog has ONE class, kebab-case and no collision", () => {
    for (const group of NAV_GROUPS) {
      expect(CLASSES_DE_GRUPO[group.id], group.id).toMatch(/^nav-grupo-[a-z0-9-]+$/);
      expect(classeDoGrupo(group.id)).toBe(CLASSES_DE_GRUPO[group.id]);
    }
    const classes = Object.values(CLASSES_DE_GRUPO);
    expect(new Set(classes).size).toBe(classes.length);
  });

  it("group classes have the names that the issue agreed", () => {


    expect(CLASSES_DE_GRUPO).toEqual({
      atendimento: "nav-grupo-atendimento",
      crm: "nav-grupo-crm",
      ia: "nav-grupo-ia",
      canais: "nav-grupo-canais",
      analise: "nav-grupo-analise",
      organizacao: "nav-grupo-organizacao",
    });
  });

  it("every target has an item class, unique and derived from the href", () => {
    for (const destination of NAV_CATALOG) {
      const classValue = CLASSES_DE_ITEM[destination.href];
      expect(classValue, destination.href).toMatch(/^nav-item-[a-z0-9-]+$/);
      expect(classValue).toBe(classeDoItem(destination.href));
    }
    const classes = Object.values(CLASSES_DE_ITEM);
    expect(new Set(classes).size).toBe(classes.length);

    expect(CLASSES_DE_ITEM["/app/inbox"]).toBe("nav-item-inbox");
    expect(CLASSES_DE_ITEM["/app/kanban"]).toBe("nav-item-kanban");
    expect(CLASSES_DE_ITEM["/app/ai/cases"]).toBe("nav-item-ai-cases");
  });

  it("/admin/brand validator accepts the rule that the contract makes possible", () => {
    const rule = validarCssPersonalizado(".nav-grupo-crm .rounded-md:hover { color: #52645a; }");
    expect(rule.erro).toBeNull();
    expect(rule.css).toContain(":root:root .nav-grupo-crm .rounded-md:hover");
  });
});

describe("the menu draws the contract classes", () => {
  it("each group carries its class, in the container that involves title and items", () => {
    howAdmin();
    render(<Sidebar collapsed={false} />);

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    for (const group of NAV_GROUPS) {
      if (group.id === GRUPO_NO_RODAPE) continue;
      expect(nav.querySelector(`.${classeDoGrupo(group.id)}`), group.id).not.toBeNull();
    }

    const crm = nav.querySelector(".nav-grupo-crm");
    if (!crm) throw new Error("esperava o grupo CRM no menu");


    expect(within(crm as HTMLElement).getByRole("heading", { name: "CRM" })).toBeTruthy();
    expect(within(crm as HTMLElement).getByRole("link", { name: "Pipelines" })).toBeTruthy();
  });

  it("each item carries the class of its target", () => {
    howAdmin();
    render(<Sidebar collapsed={false} />);

    const inbox = screen.getByRole("link", { name: /Inbox/ });
    expect(inbox.className).toContain("nav-item-inbox");

    const pipelines = screen.getByRole("link", { name: "Pipelines" });
    expect(pipelines.className).toContain("nav-item-kanban");
    expect(pipelines.className).not.toContain("nav-item-inbox");
  });

  it("the fixed footer group also carries its class, and its links to the destination", () => {
    howAdmin();
    const { container } = render(<Sidebar collapsed={false} />);

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const footer = container.querySelector(`.${classeDoGrupo(GRUPO_NO_RODAPE)}`);
    if (!footer) throw new Error("esperava a classe do grupo no rodapé fixo");
    expect(nav.contains(footer), "o rodapé fica fora da nav principal").toBe(false);

    const configurations = within(footer as HTMLElement).getByRole("link", { name: "Settings" });
    expect(configurations.className).toContain("nav-item-settings");
    const help = within(footer as HTMLElement).getByRole("link", { name: "Help" });
    expect(help.className).toContain("nav-item-ajuda");
  });

  it("the group class also exists collapsed (CSS cannot depend on mode)", () => {
    howAdmin();
    render(<Sidebar collapsed />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(nav.querySelector(".nav-grupo-atendimento")).not.toBeNull();
  });
});
