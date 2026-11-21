import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminCommandPalette } from "@/components/admin/AdminCommandPalette";
import { BuscaDoAdmin } from "@/components/admin/BuscaDoAdmin";
import { AdminShell } from "@/components/admin/AdminShell";
import { destinosDoAdmin } from "@/lib/admin/navegacao";
import { ThemeProvider } from "@/lib/theme";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/admin/inbox",
}));

// O `ThemeProvider` lê `matchMedia`, que o jsdom não implementa — mesmo stub de
// `tests/unit/admin-shell-tooltip.test.tsx`.
window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
})) as unknown as typeof window.matchMedia;

afterEach(() => {
  cleanup();
  push.mockClear();
});

function abrir(modulosLigados: readonly ("cobranca")[] = []) {
  return render(
    <AdminCommandPalette open onOpenChange={() => {}} modulosLigados={modulosLigados} />,
  );
}

describe("busca do painel do administrador", () => {
  it("sem digitar nada, mostra o catálogo inteiro (as telas do menu)", () => {
    abrir();
    expect(screen.getAllByRole("option").length).toBe(destinosDoAdmin([]).length);
    expect(screen.getByRole("option", { name: /Dashboard/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Modules/ })).toBeTruthy();
  });

  it("acha por intenção: 'smtp' leva a E-mail", async () => {
    const user = userEvent.setup();
    abrir();
    await user.type(screen.getByRole("combobox"), "smtp");
    expect(screen.getByRole("option", { name: /Email/ })).toBeTruthy();
  });

  it("ignora acento, porque ninguém digita acento com pressa", async () => {
    const user = userEvent.setup();
    abrir();
    await user.type(screen.getByRole("combobox"), "modulos");
    expect(screen.getByRole("option", { name: /Modules/ })).toBeTruthy();
  });

  it("acha pelo nome que a pessoa conhece, não pelo rótulo interno", async () => {
    const user = userEvent.setup();
    abrir();
    await user.type(screen.getByRole("combobox"), "chave");
    expect(screen.getByRole("option", { name: /Credentials/ })).toBeTruthy();
  });

  it("acha tenant pelo nome da tela", async () => {
    const user = userEvent.setup();
    abrir();
    await user.type(screen.getByRole("combobox"), "tenant");
    expect(screen.getByRole("option", { name: /Tenants/ })).toBeTruthy();
  });

  it("não mostra Cobrança com o módulo desligado", async () => {
    const user = userEvent.setup();
    abrir();
    await user.type(screen.getByRole("combobox"), "cobranca");
    expect(screen.queryByRole("option", { name: /Billing/ })).toBeNull();
  });

  it("mostra Cobrança com o módulo ligado", async () => {
    const user = userEvent.setup();
    abrir(["cobranca"]);
    await user.type(screen.getByRole("combobox"), "cobranca");
    expect(screen.getByRole("option", { name: /Billing/ })).toBeTruthy();
  });

  it("Enter navega para o destino destacado", async () => {
    const user = userEvent.setup();
    abrir();
    await user.type(screen.getByRole("combobox"), "credenciais");
    await user.keyboard("{Enter}");
    expect(push).toHaveBeenCalledWith("/admin/configuracao");
  });

  it("diz quando não achou, em vez de sumir sem explicação", async () => {
    const user = userEvent.setup();
    abrir();
    await user.type(screen.getByRole("combobox"), "zzzzzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText(/Nothing found/i)).toBeTruthy();
  });

  it("o gatilho anuncia o nome acessível mesmo com o rótulo escondido no celular", () => {
    render(<BuscaDoAdmin />);
    expect(
      screen.getByRole("button", { name: /Search installation screens/i }),
    ).toBeTruthy();
  });
});

describe("a casca do painel monta a busca", () => {
  it("o botão de busca existe na barra do topo do painel", () => {
    render(
      <ThemeProvider>
        <AdminShell userEmail="dono@exemplo.com">
          <p>conteúdo</p>
        </AdminShell>
      </ThemeProvider>,
    );
    expect(screen.getByRole("button", { name: /Search installation screens/i })).toBeTruthy();
  });
});
