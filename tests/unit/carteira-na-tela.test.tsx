import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  carteira: vi.fn(),
  definir: vi.fn(),
  membros: vi.fn(),
  mutate: vi.fn(),
}));

vi.mock("@/hooks/contacts/useCarteiraDoContato", () => ({
  useCarteiraDoContato: deps.carteira,
  useDefinirCarteira: deps.definir,
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: deps.membros }));

import { CartaoDaCarteira } from "@/components/contacts/CartaoDaCarteira";
import { FaixaDaCarteira } from "@/components/inbox/FaixaDaCarteira";
import { estadoDaCarteira, faixaDaCarteiraAparece } from "@/lib/carteira/tela";

const ANA = { user_id: "u-a", role: "agent", full_name: "Ana Vendas" };
const BRUNO = { user_id: "u-b", role: "agent", full_name: "Bruno Vendas" };
const WITHOUT_OWNER = { contact_id: "c1", dono_user_id: null, qualificado: false, pode_alterar: true };
const WITH_ANA = { contact_id: "c1", dono_user_id: "u-a", qualificado: true, pode_alterar: true };

const WITHOUT_POWER = { contact_id: "c1", dono_user_id: "u-a", qualificado: true, pode_alterar: false };

beforeEach(() => {
  vi.clearAllMocks();
  deps.membros.mockReturnValue({ data: [ANA, BRUNO], isLoading: false });
  deps.definir.mockReturnValue({ mutate: deps.mutate, isPending: false });
});
afterEach(cleanup);

describe("(a) the card shows the wallet with the correct owner", () => {
  it("shows the NAME of the wallet owner", async () => {
    deps.carteira.mockReturnValue({ isLoading: false, data: WITH_ANA });
    render(<CartaoDaCarteira contactId="c1" />);
    const block = screen.getByTestId("carteira-dono");
    expect(block.textContent).toContain("Ana Vendas");
  });

  it("owner who doesn't count (left the team or just reads) gets the warning", () => {
    deps.carteira.mockReturnValue({
      isLoading: false,
      data: { contact_id: "c1", dono_user_id: "u-a", qualificado: false },
    });
    render(<CartaoDaCarteira contactId="c1" />);
    expect(screen.getByTestId("carteira-dono-inativo")).toBeTruthy();
  });

  it("anyone who the SERVER does not authorize does not see the exchange selector (`pode_alterar: false`)", () => {
    deps.carteira.mockReturnValue({ isLoading: false, data: WITHOUT_POWER });
    render(<CartaoDaCarteira contactId="c1" />);
    expect(screen.queryByTestId("carteira-seletor")).toBeNull();
    expect(screen.queryByTestId("carteira-salvar")).toBeNull();
  });

  it("#3746 — `agent` client owner sees the selector (the server said it can)", async () => {
    deps.carteira.mockReturnValue({ isLoading: false, data: WITH_ANA });
    const u = userEvent.setup();
    render(<CartaoDaCarteira contactId="c1" />);

    const selector = screen.getByTestId("carteira-seletor");
    await waitFor(() => expect((selector as HTMLSelectElement).value).toBe("u-a"));
    await u.selectOptions(selector, "u-b");
    await waitFor(() =>
      expect((screen.getByTestId("carteira-salvar") as HTMLButtonElement).disabled).toBe(false),
    );
    await u.click(screen.getByTestId("carteira-salvar"));

    expect(deps.mutate).toHaveBeenCalledWith("u-b");
  });
});

it("#3824 — two instances: each selector has OWN accessible name", () => {
  deps.carteira.mockReturnValue({ isLoading: false, data: WITH_ANA });
  render(
    <>
      <div data-testid="instancia-1">
        <CartaoDaCarteira contactId="c1" />
      </div>
      <div data-testid="instancia-2">
        <CartaoDaCarteira contactId="c1" />
      </div>
    </>,
  );
  for (const id of ["instancia-1", "instancia-2"]) {
    const instancia = within(screen.getByTestId(id));
    expect(instancia.getByRole("combobox", { name: "Choose the owning salesperson" })).toBe(
      instancia.getByTestId("carteira-seletor"),
    );
  }
});

describe("(b) change the owner for the recorded screen", () => {
  it("choose another seller and save calls the route with the chosen id", async () => {
    deps.carteira.mockReturnValue({ isLoading: false, data: WITH_ANA });
    const u = userEvent.setup();
    render(<CartaoDaCarteira contactId="c1" />);

    const selector = screen.getByTestId("carteira-seletor");

    await waitFor(() => expect((selector as HTMLSelectElement).value).toBe("u-a"));

    await u.selectOptions(selector, "u-b");
    const save = screen.getByTestId("carteira-salvar");
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    await u.click(save);

    expect(deps.mutate).toHaveBeenCalledWith("u-b");
  });

  it("remove from wallet (without seller owner) records null", async () => {
    deps.carteira.mockReturnValue({ isLoading: false, data: WITH_ANA });
    const u = userEvent.setup();
    render(<CartaoDaCarteira contactId="c1" />);
    const selector = screen.getByTestId("carteira-seletor");
    await waitFor(() => expect((selector as HTMLSelectElement).value).toBe("u-a"));

    await u.selectOptions(selector, "__sem_dono__");
    await waitFor(() =>
      expect((screen.getByTestId("carteira-salvar") as HTMLButtonElement).disabled).toBe(false),
    );
    await u.click(screen.getByTestId("carteira-salvar"));

    expect(deps.mutate).toHaveBeenCalledWith(null);
  });
});

describe("(c) contact without owner does not break the screen", () => {
  it("the plug shows empty status WITH text, not blank", () => {
    deps.carteira.mockReturnValue({ isLoading: false, data: WITHOUT_OWNER });
    render(<CartaoDaCarteira contactId="c1" />);
    const empty = screen.getByTestId("carteira-vazio");
    expect(empty.textContent?.trim().length).toBeGreaterThan(0);
    expect(screen.queryByTestId("carteira-dono")).toBeNull();
  });

  it("error when reading the wallet does not become \"unowned\"", () => {
    deps.carteira.mockReturnValue({ isLoading: false, isError: true, data: undefined });
    render(<CartaoDaCarteira contactId="c1" />);
    expect(screen.queryByTestId("carteira-vazio")).toBeNull();
    expect(screen.queryByTestId("carteira-dono")).toBeNull();
  });

  it("the chat track does not appear without a wallet (nothing to promise)", () => {
    deps.carteira.mockReturnValue({ isLoading: false, data: WITHOUT_OWNER });
    const { container } = render(<FaixaDaCarteira contactId="c1" quemAtendeId="u-b" />);
    expect(container.innerHTML).toBe("");
  });

  it("the banner appears when the owner is ANOTHER person, with their name", () => {
    deps.carteira.mockReturnValue({ isLoading: false, data: WITH_ANA });
    render(<FaixaDaCarteira contactId="c1" quemAtendeId="u-b" />);
    const range = screen.getByTestId("faixa-da-carteira");
    expect(range.textContent).toContain("Ana Vendas");
  });

  it("the banner does not appear when the person answering is the owner himself", () => {
    deps.carteira.mockReturnValue({ isLoading: false, data: WITH_ANA });
    const { container } = render(<FaixaDaCarteira contactId="c1" quemAtendeId="u-a" />);
    expect(container.innerHTML).toBe("");
  });
});

describe("the states ruler (pure function) is not rewritten on the screen", () => {
  it("classifies the four states", () => {
    expect(estadoDaCarteira({ dono_user_id: null, qualificado: false }, "u-b")).toBe("sem_carteira");
    expect(estadoDaCarteira({ dono_user_id: "u-a", qualificado: false }, "u-b")).toBe("dono_inativo");
    expect(estadoDaCarteira({ dono_user_id: "u-a", qualificado: true }, "u-a")).toBe("mesmo_dono");
    expect(estadoDaCarteira({ dono_user_id: "u-a", qualificado: true }, "u-b")).toBe("outro_dono");


    expect(estadoDaCarteira({ dono_user_id: "u-a", qualificado: true }, null)).toBe("outro_dono");
  });

  it("only 'other_owner' becomes a banner above the chat", () => {
    expect(faixaDaCarteiraAparece("outro_dono")).toBe(true);
    expect(faixaDaCarteiraAparece("mesmo_dono")).toBe(false);
    expect(faixaDaCarteiraAparece("sem_carteira")).toBe(false);
    expect(faixaDaCarteiraAparece("dono_inativo")).toBe(false);
  });
});
