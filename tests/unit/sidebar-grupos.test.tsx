import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { Sidebar } from "@/components/shell/Sidebar";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { validarCssPersonalizado } from "@/lib/branding/css-personalizado";
import { NAV_GROUPS } from "@/lib/navigation/catalogo";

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
  ContadorDeCasos: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="marcador-casos" data-compacto={String(compacto)} />
  ),
}));
vi.mock("@/components/shell/ContadorDaFila", () => ({
  ContadorDaFila: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="marcador-fila" data-compacto={String(compacto)} />
  ),
}));
vi.mock("@/components/shell/ContadorDeTarefas", () => ({
  ContadorDeTarefas: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="marcador-tarefas" data-compacto={String(compacto)} />
  ),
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

afterEach(cleanup);

describe("Sidebar agrupado", () => {
  it("renders group titles in order of use", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    const titles = screen
      .getAllByRole("heading")
      .map((el) => el.textContent?.trim())
      .filter(Boolean);


    expect(titles).toEqual(["Support", "CRM", "AI agent", "Channels", "Analytics"]);
  });

  it("leads to Funnel Stages via CRM, not Settings", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    const hub = screen.getByRole("link", { name: /See all in CRM/ });
    expect(hub).toHaveAttribute("href", "/app/crm");
    expect(screen.queryByRole("link", { name: "Pipeline stages" })).toBeNull();
  });

  it("the number of Cases lives in the Cases item, the Queue in the Inbox and the Tasks in the Tasks item", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    const cases = screen.getAllByTestId("marcador-casos");
    const queue = screen.getAllByTestId("marcador-fila");
    const tasks = screen.getAllByTestId("marcador-tarefas");
    expect(cases).toHaveLength(1);
    expect(queue).toHaveLength(1);
    expect(tasks).toHaveLength(1);
    expect(cases[0]!.closest("a")).toHaveAttribute("href", "/app/ai/cases");
    expect(queue[0]!.closest("a")).toHaveAttribute("href", "/app/inbox");


    expect(tasks[0]!.closest("a")).toHaveAttribute("href", "/app/tasks");

    expect(screen.queryByRole("link", { name: "Routers" })).toBeNull();
    cleanup();

    render(<Sidebar collapsed />);
    expect(screen.getByTestId("marcador-casos")).toHaveAttribute("data-compacto", "true");
    expect(screen.getByTestId("marcador-tarefas")).toHaveAttribute("data-compacto", "true");
  });

  it("and the two funnel items do not compete for the same name", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    expect(screen.getByRole("link", { name: "Pipelines" })).toHaveAttribute("href", "/app/kanban");
  });

  it("unearths Audit Log — and Nuvemshop was left out, by choice", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    const hubAnalyze = screen.getByRole("link", { name: /See all in Analytics/ });
    expect(hubAnalyze).toHaveAttribute("href", "/app/analise");
    expect(screen.queryByRole("link", { name: /Audit Log/ })).toBeNull();

    expect(screen.queryByRole("link", { name: /Nuvemshop/ })).toBeNull();
  });

  it("Settings are in the footer, never depending on scrolling", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    const config = screen.getByRole("link", { name: /Settings/ });
    expect(config).toHaveAttribute("href", "/app/settings");

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(nav.contains(config)).toBe(false);
  });

  it("does not leave orphaned header when permission empties the group", () => {

    howRole("agent");
    render(<Sidebar collapsed={false} />);
    const titles = screen.getAllByRole("heading").map((el) => el.textContent?.trim());
    expect(titles).not.toContain("Channels");
    expect(titles).toContain("Support");
  });

  it("offers the hub of groups that have a", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    expect(screen.getByRole("link", { name: /See all in AI/ })).toHaveAttribute("href", "/app/ai");
  });

  it("collapsed hides the titles but keeps the links", () => {
    howRole("admin");
    render(<Sidebar collapsed />);
    expect(screen.queryAllByRole("heading")).toHaveLength(0);
    expect(screen.getByRole("link", { name: /Inbox/ })).toBeTruthy();
  });

  it("mark the current route with aria-current", () => {
    howRole("admin");
    render(<Sidebar collapsed={false} />);
    expect(screen.getByRole("link", { name: /Inbox/ })).toHaveAttribute("aria-current", "page");

    expect(screen.getByRole("link", { name: "Pipelines" })).not.toHaveAttribute("aria-current");
  });

  it("each group takes a stable class that custom CSS achieves", () => {
    howRole("admin");
    const { container, unmount } = render(<Sidebar collapsed={false} />);
    const groups = Array.from(container.querySelectorAll(".nav-grupo"));


    const ids = ["atendimento", "crm", "ia", "canais", "analise", "organizacao"];
    expect(groups).toHaveLength(ids.length);
    groups.forEach((group, i) => {
      expect(group).toHaveClass(`nav-grupo-${ids[i]}`);
      if (ids[i] !== "organizacao") {
        expect(group.querySelector(`h2#nav-grupo-${ids[i]}`)).not.toBeNull();
      }
    });
    expect(
      container.querySelector(".nav-grupo-crm")?.querySelector('a[href="/app/kanban"]'),
    ).not.toBeNull();
    expect(container.querySelector('.nav-grupo [aria-current="page"]')).not.toBeNull();
    expect(container.querySelector('[aria-current="page"].text-muted-foreground')).toBeNull();
    unmount();

    const recolhido = render(<Sidebar collapsed />);
    expect(recolhido.container.querySelectorAll(".nav-grupo")).toHaveLength(ids.length);
    expect(recolhido.container.querySelector(".nav-grupo-atendimento")).not.toBeNull();

    for (const { id } of NAV_GROUPS) {
      const sheet = validarCssPersonalizado(
        `.nav-grupo-${id} .rounded-md:hover { color: var(--color-accent); }`,
      );
      expect(sheet.erro, id).toBeNull();
      expect(sheet.css).toContain(`:root:root .nav-grupo-${id} .rounded-md:hover`);
    }
  });
});
