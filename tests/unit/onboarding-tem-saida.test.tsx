import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, describe, expect, it, vi, beforeEach } from "vitest";

const setActiveOrg = vi.fn(async () => ({ ok: true }));
const replace = vi.fn();

vi.mock("@/app/actions/shell/setActiveOrg", () => ({
  setActiveOrg: (...args: unknown[]) => setActiveOrg(...(args as [])),
}));
vi.mock("@/components/shell/OrganizationTransitionProvider", () => ({
  useOrganizationTransition: () => ({ begin: vi.fn(), cancel: vi.fn() }),
}));
const realWindow = window;
vi.stubGlobal("window", new Proxy(realWindow, {
  get(target, property) {
    if (property === "location") return { ...target.location, assign: replace };
    return Reflect.get(target, property, target);
  },
}));

import { OutrasOrganizacoes } from "@/app/onboarding/_components/OutrasOrganizacoes";

afterEach(cleanup);
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  setActiveOrg.mockClear();
  replace.mockClear();
});

describe("a saída do wizard", () => {
  it("não existe para quem só tem esta organização", () => {
    render(<OutrasOrganizacoes outras={[]} />);
    expect(screen.queryByTestId("sair-do-onboarding")).toBeNull();
  });

  it("com uma organização, o rótulo diz PARA ONDE se vai", () => {
    // "Trocar de organização" faria a pessoa abrir um menu para descobrir a
    // única resposta. Quem está preso aqui quer o nome do lugar de onde veio.
    render(<OutrasOrganizacoes outras={[{ id: "o1", nome: "Clínica Vida" }]} />);
    expect(screen.getByTestId("sair-do-onboarding")).toHaveTextContent("Back to Clínica Vida");
  });

  it("clicar troca a organização E NAVEGA — as duas coisas", async () => {
    // ⚠️ A navegação é metade do conserto. `setActiveOrg` muda o cookie; sem a navegação completa o wizard continua na tela,
    // idêntico. O clique pareceria não ter feito nada.
    render(<OutrasOrganizacoes outras={[{ id: "o1", nome: "Clínica Vida" }]} />);
    fireEvent.click(screen.getByTestId("sair-do-onboarding"));

    await waitFor(() => expect(setActiveOrg).toHaveBeenCalledWith("o1"));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/app/inbox"));
  });

  it("com várias, vira menu — e cada organização é um destino", async () => {
    const user = userEvent.setup();
    render(
      <OutrasOrganizacoes
        outras={[
          { id: "o1", nome: "Clínica Vida" },
          { id: "o2", nome: "Studio Norte" },
        ]}
      />,
    );
    const gatilho = screen.getByTestId("sair-do-onboarding");
    expect(gatilho).toHaveTextContent("Go to another organization");
    await user.click(gatilho);
    // O menu do Radix monta ao abrir; os dois destinos têm testid próprio para a
    // spec em tela poder escolher um deles sem depender da ordem.
    expect(await screen.findByTestId("sair-do-onboarding-item-o1")).toBeInTheDocument();
    expect(screen.getByTestId("sair-do-onboarding-item-o2")).toBeInTheDocument();
  });
});
