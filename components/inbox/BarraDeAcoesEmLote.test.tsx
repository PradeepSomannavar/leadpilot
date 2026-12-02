import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { contrasteNoTema, tokenDaClasse } from "@/tests/setup/contraste-do-utilitario";

import { BarraDeAcoesEmLote } from "./BarraDeAcoesEmLote";

vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({
    data: [{ user_id: "user-destino-1", role: "agent", full_name: "Bruno" }],
    isLoading: false,
  }),
}));

const DESTINATION = "user-destino-1";

function hand() {
  return {
    onFechar: vi.fn(),
    onArquivar: vi.fn(),
    onMarcarComoLida: vi.fn(),
    onPausarIa: vi.fn(),
    onDevolverAoAutomatico: vi.fn(),
    onTransferir: vi.fn(),
    onLimpar: vi.fn(),
  };
}

describe("Conversation batch action bar", () => {
  it("Without a selection, the bar does not exist", () => {
    render(
      <BarraDeAcoesEmLote
        quantidade={0}
        pendente={false}
        {...hand()}
      />,
    );
    expect(screen.queryByTestId("barra-de-acoes-em-lote")).toBeNull();
  });

  it("With 3 selected, the bar appears and closing delegates", async () => {
    const user = userEvent.setup();
    const h = hand();
    render(<BarraDeAcoesEmLote quantidade={3} pendente={false} {...h} />);

    expect(screen.getByTestId("barra-de-acoes-em-lote")).toBeInTheDocument();
    expect(screen.getByText("3 conversations selected")).toBeInTheDocument();

    await user.click(screen.getByTestId("lote-fechar"));
    expect(h.onFechar).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("lote-marcar-como-lida"));
    expect(h.onMarcarComoLida).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("lote-limpar"));
    expect(h.onLimpar).toHaveBeenCalledTimes(1);
  });

  it("With 1 selected, the text is singular", () => {
    render(<BarraDeAcoesEmLote quantidade={1} pendente={false} {...hand()} />);
    expect(screen.getByText("1 conversation selected")).toBeInTheDocument();
  });

  it("The count exceeds 4.5:1 against the bar background in both themes", () => {
    render(<BarraDeAcoesEmLote quantidade={3} pendente={false} {...hand()} />);
    const bar = screen.getByTestId("barra-de-acoes-em-lote");
    const background = tokenDaClasse(bar.className, "bg");
    const front = tokenDaClasse(screen.getByText("3 conversations selected").className, "text");
    for (const theme of ["claro", "escuro"] as const) {
      expect(
        contrasteNoTema(front, background, theme),
        `${front} sobre ${background} no ${theme}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("Secondary actions appear under more actions and delegate", async () => {
    const user = userEvent.setup();
    const h = hand();
    render(<BarraDeAcoesEmLote quantidade={2} pendente={false} {...h} />);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByTestId("lote-arquivar"));
    expect(h.onArquivar).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByTestId("lote-pausar-ia"));
    expect(h.onPausarIa).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByTestId("lote-devolver-ao-automatico"));
    expect(h.onDevolverAoAutomatico).toHaveBeenCalledTimes(1);
  });

  it("Batch transfer chooses a destination and returns (to_user_id, reason)", async () => {
    const user = userEvent.setup();
    const h = hand();
    render(<BarraDeAcoesEmLote quantidade={2} pendente={false} {...h} />);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByTestId("lote-transferir"));

    const confirm = screen.getByTestId("lote-transferir-confirmar");
    expect(confirm).toBeDisabled();

    const trigger = screen.getByRole("combobox");
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(screen.getByRole("option", { name: "Bruno" }));
    expect(confirm).toBeEnabled();

    await user.type(screen.getByLabelText("Reason (optional)"), "plantão");
    await user.click(confirm);

    expect(h.onTransferir).toHaveBeenCalledWith(DESTINATION, "plantão");
  });
});
