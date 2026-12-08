import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const state = {
  role: "admin" as string | null,
  caminho: "/app/inbox",
};

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { is_platform_admin: false, support: null },
    activeOrg: {
      orgId: "org-1",
      role: state.role,
      interface_settings: undefined,
      modulos_ligados: [],
      capacidades_ligadas: [],
    },
  }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ usePathname: () => state.caminho, useRouter: () => ({ prefetch: vi.fn() }) }));
vi.mock("@/components/shell/ContadorDaFila", () => ({
  QueueCounter: ({ compacto: compact }: { compacto: boolean }) => (
    <span data-testid="contador-fila" data-compacto={String(compact)} />
  ),
}));
vi.mock("@/components/shell/ContadorDeCasos", () => ({
  CaseCounter: () => <span data-testid="contador-casos" />,
}));
vi.mock("@/components/shell/MobileSidebar", () => ({
  NavigationDrawer: ({ comoAba: asTab }: { comoAba?: boolean }) => (
    <button type="button" data-testid="mais" data-como-aba={String(!!asTab)}>
      Mais
    </button>
  ),
}));

import { BOTTOM_BAR, BottomBar } from "./BarraInferior";

function mount() {
  return render(<BottomBar />);
}

describe("Mobile tab bar", () => {
  it("Exists only below `md` — above it the sidebar handles navigation", () => {
    state.role = "admin";
    mount();
    const bar = screen.getByRole("navigation", { name: "Quick navigation" });
    expect(bar.className).toContain("md:hidden");
  });

  it("Fits four tabs plus more, and no additional tabs", () => {
    state.role = "admin";
    mount();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByTestId("mais").getAttribute("data-como-aba")).toBe("true");
  });

  it("The conversation tab stays active within `/app/inbox/[id]`", () => {
    state.role = "admin";
    state.caminho = "/app/inbox/abc-123";
    mount();
    const inbox = screen.getByRole("link", { name: /Inbox/ });
    expect(inbox.getAttribute("aria-current")).toBe("page");
    state.caminho = "/app/inbox";
  });

  it("Inbox count is a DOT, not a number beside the label", () => {
    state.role = "admin";
    mount();
    expect(screen.getByTestId("contador-fila").getAttribute("data-compacto")).toBe("true");
  });

  it("Declares footer occupation against the edge, not its own `bottom`", () => {
    expect(BOTTOM_BAR.distancia).toBe(0);
    expect(BOTTOM_BAR.dono).toBe("components/shell/BarraInferior.tsx");
    mount();
    const barLocal = screen.getByRole("navigation", { name: "Quick navigation" });
    expect(barLocal.style.bottom).toBe("0px");
  });

  it("Declares NO minimum height — otherwise desktop reserves footer for an invisible bar", () => {
    expect(BOTTOM_BAR.altura).toBe(0);
  });

  it("Without visible tabs, the bar renders nothing", () => {
    state.role = null;
    const { container } = mount();
    expect(container.firstChild).toBeNull();
    state.role = "admin";
  });
});
