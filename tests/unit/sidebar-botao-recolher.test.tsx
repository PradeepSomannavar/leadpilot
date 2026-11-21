import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Sidebar } from "@/components/shell/Sidebar";
import { MarcaDaInstalacaoProvider } from "@/lib/branding/contexto";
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

function comoPapel(role: ActiveOrg["role"]) {
  authRef.user = { is_platform_admin: false };
  authRef.activeOrg = { orgId: "org-1", name: "Org", role };
}

function linhaDaLogo(): Element | null {
  return document.querySelector(".h-14");
}

function rodape(): Element | null {
  return document.querySelector(".border-t");
}

afterEach(cleanup);

describe("Sidebar — controle de recolher no alto (#2722)", () => {
  it("aberta: o botão vive na linha da logo, e o rodapé não o contém", () => {
    comoPapel("admin");
    render(<Sidebar collapsed={false} />);
    const botao = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(linhaDaLogo()?.contains(botao)).toBe(true);
    expect(rodape()?.contains(botao)).toBe(false);
  });

  it("aberta: clicar grava a preferência com o estado atual (false)", async () => {
    comoPapel("admin");
    const user = userEvent.setup();
    render(<Sidebar collapsed={false} />);
    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(vi.mocked(toggleSidebar)).toHaveBeenCalledWith(false);
  });

  it("recolhida: o «» existe fora da linha da logo, antes do menu", () => {
    comoPapel("admin");
    render(<Sidebar collapsed={true} />);
    const botao = screen.getByRole("button", { name: "Expand sidebar" });
    expect(linhaDaLogo()?.contains(botao)).toBe(false);
    expect(rodape()?.contains(botao)).toBe(false);
    // Antes do menu, não depois: o controle é o primeiro thing do alto.
    const menu = document.querySelector("nav")!;
    expect(
      menu.compareDocumentPosition(botao) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
  });
});

describe("Sidebar — a marca não disputa a barra com o botão (#2722 / review #2723)", () => {
  it("aberta: o botão é só o ícone, mas mantém aria-label e ganha title", () => {
    comoPapel("admin");
    render(<Sidebar collapsed={false} />);
    const botao = screen.getByRole("button", { name: "Collapse sidebar" });
    // O rótulo deixa de ser texto visível: no review ele custava ~54px de uma
    // linha com ~207px úteis, e uma logo-palavra 5:1 (140px) já estourava.
    expect(screen.queryByText("Collapse")).toBeNull();
    // Acessibilidade intacta: mesmo nome para leitor de tela, tooltip no hover.
    expect(botao.getAttribute("aria-label")).toBe("Collapse sidebar");
    expect(botao).toHaveAttribute("title", "Collapse sidebar");
  });

  it("recolhida: o tooltip diz o que o clique faz — Expandir, não Recolher", () => {
    comoPapel("admin");
    render(<Sidebar collapsed={true} />);
    const botao = screen.getByRole("button", { name: "Expand sidebar" });
    expect(botao).toHaveAttribute("title", "Expand sidebar");
  });

  it("aberta: o wrapper do botão é shrink-0, para não ser o primeiro espremido", () => {
    comoPapel("admin");
    render(<Sidebar collapsed={false} />);
    const botao = screen.getByRole("button", { name: "Collapse sidebar" });
    // O botão é o CONTROLE — se ele encolher, some o que o usuário clica.
    expect(botao.parentElement?.className).toContain("shrink-0");
  });

  it("com marca própria: a imagem tem teto que encolhe, e o wrapper é min-w-0", () => {
    authRef.user = { is_platform_admin: false };
    authRef.activeOrg = {
      orgId: "org-1",
      name: "Org",
      role: "admin",
      marca: { nome: "Clínica Sorriso Feliz", logoUrl: "https://marca/logo.png" },
    };
    render(<Sidebar collapsed={false} />);
    const img = document.querySelector("img")!;
    // O review provou a pegadinha: `max-w-full` + `max-w-[10rem]` disputam a
    // MESMA propriedade e só um vale. O teto tem de ser um único `min()`.
    expect(img.className).toContain("max-w-[min(10rem,100%)]");
    expect(img.className).not.toContain("max-w-[10rem]");
    // `min-w-0` porque item de flex não encolhe abaixo do `min-width: auto`.
    expect(img.parentElement?.className).toContain("min-w-0");
  });

  it("sem logo: o nome longo trunca, com o nome completo no title", () => {
    authRef.user = { is_platform_admin: false };
    authRef.activeOrg = {
      orgId: "org-1",
      name: "Org",
      role: "admin",
      marca: { nome: "Clínica Odontológica Sorriso Feliz", logoUrl: null },
    };
    render(
      <MarcaDaInstalacaoProvider
        marca={{ name: "Sistema do Revendedor", logoUrl: null, initial: "S" }}
      >
        <Sidebar collapsed={false} />
      </MarcaDaInstalacaoProvider>,
    );
    // Medido no review: 3 linhas (72px) dentro de uma linha de 56px.
    const nome = screen.getByText("Clínica Odontológica Sorriso Feliz");
    expect(nome.className).toContain("truncate");
    expect(nome).toHaveAttribute("title", "Clínica Odontológica Sorriso Feliz");
  });

  it("só com a arte do escuro: o nome do tema claro também trunca (é bloco)", () => {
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
      <MarcaDaInstalacaoProvider
        marca={{ name: "Sistema do Revendedor", logoUrl: null, initial: "S" }}
      >
        <Sidebar collapsed={false} />
      </MarcaDaInstalacaoProvider>,
    );
    const nome = screen.getByText("Clínica Odontológica Sorriso Feliz");
    expect(nome.className).toContain("truncate");
    expect(nome.className.split(/\s+/)).toContain("block");
  });
});
