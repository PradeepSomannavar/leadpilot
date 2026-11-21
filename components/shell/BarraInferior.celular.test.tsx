import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const estado = {
  role: "admin" as string | null,
  caminho: "/app/inbox",
};

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { is_platform_admin: false, support: null },
    activeOrg: {
      orgId: "org-1",
      role: estado.role,
      interface_settings: undefined,
      modulos_ligados: [],
      capacidades_ligadas: [],
    },
  }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ usePathname: () => estado.caminho, useRouter: () => ({ prefetch: vi.fn() }) }));
// Os contadores leem React Query; a presença deles tem teste próprio. Aqui
// interessa que a barra os POSICIONE, então viram marcas visíveis.
vi.mock("@/components/shell/ContadorDaFila", () => ({
  ContadorDaFila: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="contador-fila" data-compacto={String(compacto)} />
  ),
}));
vi.mock("@/components/shell/ContadorDeCasos", () => ({
  ContadorDeCasos: () => <span data-testid="contador-casos" />,
}));
// A gaveta arrasta o `SidebarContent` inteiro atrás de si. O que se prova dela
// aqui é que a quinta vaga existe e pede a aparência de aba.
vi.mock("@/components/shell/MobileSidebar", () => ({
  GavetaDeNavegacao: ({ comoAba }: { comoAba?: boolean }) => (
    <button type="button" data-testid="mais" data-como-aba={String(!!comoAba)}>
      Mais
    </button>
  ),
}));

import { BARRA_INFERIOR, BarraInferior } from "./BarraInferior";

function montar() {
  return render(<BarraInferior />);
}

describe("a barra de abas do celular", () => {
  it("existe só abaixo de `md` — acima dela quem navega é a barra lateral", () => {
    estado.role = "admin";
    montar();
    const barra = screen.getByRole("navigation", { name: "Quick navigation" });
    expect(barra.className).toContain("md:hidden");
  });

  it("cabem quatro abas mais o `Mais`, e não mais que isso", () => {
    estado.role = "admin";
    montar();
    // Cinco vagas: quatro destinos e a gaveta. Numa tela de 360px cada vaga tem
    // ~72px — a sexta aba não teria onde escrever o rótulo.
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByTestId("mais").getAttribute("data-como-aba")).toBe("true");
  });

  it("a aba da conversa continua acesa dentro de `/app/inbox/[id]`", () => {
    estado.role = "admin";
    estado.caminho = "/app/inbox/abc-123";
    montar();
    const inbox = screen.getByRole("link", { name: /Inbox/ });
    // Igualdade de caminho apagaria a barra inteira justamente na tela de
    // conversa, que é onde se passa mais tempo no celular.
    expect(inbox.getAttribute("aria-current")).toBe("page");
    estado.caminho = "/app/inbox";
  });

  it("o contador do Inbox é um PONTO, não um número ao lado do rótulo", () => {
    estado.role = "admin";
    montar();
    // `compacto` é o que troca o número por um ponto de 8px. Numa aba de ~72px o
    // número não caberia junto do texto.
    expect(screen.getByTestId("contador-fila").getAttribute("data-compacto")).toBe("true");
  });

  it("declara a ocupação do rodapé encostada na borda, e não um `bottom` próprio", () => {
    expect(BARRA_INFERIOR.distancia).toBe(0);
    expect(BARRA_INFERIOR.dono).toBe("components/shell/BarraInferior.tsx");
    montar();
    const barra = screen.getByRole("navigation", { name: "Quick navigation" });
    expect(barra.style.bottom).toBe("0px");
  });

  it("NÃO declara piso de altura — senão o desktop reserva rodapé para uma barra invisível", () => {
    expect(BARRA_INFERIOR.altura).toBe(0);
  });

  it("sem nenhuma aba visível, a barra não desenha nada", () => {
    // Papel nulo: ninguém resolveu a organização ainda. Uma barra só com o
    // "Mais" tomaria altura da tela para repetir o hambúrguer da barra de cima.
    estado.role = null;
    const { container } = montar();
    expect(container.firstChild).toBeNull();
    estado.role = "admin";
  });
});
