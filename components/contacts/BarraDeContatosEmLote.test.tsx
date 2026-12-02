import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { contrasteNoTema, tokenDaClasse } from "@/tests/setup/contraste-do-utilitario";

import { BarraDeContatosEmLote } from "./BarraDeContatosEmLote";

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({
    data: [{ user_id: "user-dono-1", role: "agent", full_name: "Bruno" }],
    isLoading: false,
  }),
}));

function hand() {
  return {
    onAdicionarEtiqueta: vi.fn(),
    onRemoverEtiqueta: vi.fn(),
    onMudarResponsavel: vi.fn(),
    onPreencherCampo: vi.fn(),
    onLimpar: vi.fn(),
  };
}

describe("Contact batch action bar", () => {
  it("Without a selection, the bar does not exist", () => {
    render(<BarraDeContatosEmLote quantidade={0} pendente={false} {...hand()} />);
    expect(screen.queryByTestId("barra-de-contatos-em-lote")).toBeNull();
  });

  it("With 3 selected, the bar appears with the count", () => {
    render(<BarraDeContatosEmLote quantidade={3} pendente={false} {...hand()} />);
    expect(screen.getByTestId("barra-de-contatos-em-lote")).toBeInTheDocument();
    expect(screen.getByText("3 contacts selected")).toBeInTheDocument();
  });

  it("The count exceeds 4.5:1 against the bar background in both themes", () => {
    render(<BarraDeContatosEmLote quantidade={3} pendente={false} {...hand()} />);
    const bar = screen.getByTestId("barra-de-contatos-em-lote");
    const background = tokenDaClasse(bar.className, "bg");
    const front = tokenDaClasse(screen.getByText("3 contacts selected").className, "text");
    for (const theme of ["claro", "escuro"] as const) {
      expect(contrasteNoTema(front, background, theme), `${front} sobre ${background} no ${theme}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("Add tag: types, confirms and delegates the trimmed tag", async () => {
    const user = userEvent.setup();
    const h = hand();
    render(<BarraDeContatosEmLote quantidade={2} pendente={false} {...h} />);

    await user.click(screen.getByTestId("lote-mais-acoes"));
    await user.click(screen.getByTestId("lote-adicionar-etiqueta"));
    await user.type(screen.getByTestId("lote-tag-input"), "  atraso  ");
    await user.click(screen.getByTestId("lote-tag-confirmar"));

    expect(h.onAdicionarEtiqueta).toHaveBeenCalledWith("atraso");
    expect(screen.queryByTestId("lote-tag-confirmar")).toBeNull();
  });

  it("Remove tag delegates through removal, not addition", async () => {
    const user = userEvent.setup();
    const h = hand();
    render(<BarraDeContatosEmLote quantidade={1} pendente={false} {...h} />);

    await user.click(screen.getByTestId("lote-mais-acoes"));
    await user.click(screen.getByTestId("lote-remover-etiqueta"));
    await user.type(screen.getByTestId("lote-tag-input"), "vip");
    await user.click(screen.getByTestId("lote-tag-confirmar"));

    expect(h.onRemoverEtiqueta).toHaveBeenCalledWith("vip");
    expect(h.onAdicionarEtiqueta).not.toHaveBeenCalled();
  });

  it("Change owner: confirmation stays disabled without a destination; selection returns user_id", async () => {
    const user = userEvent.setup();
    const h = hand();
    render(<BarraDeContatosEmLote quantidade={2} pendente={false} {...h} />);

    await user.click(screen.getByTestId("lote-mais-acoes"));
    await user.click(screen.getByTestId("lote-mudar-responsavel"));
    expect(screen.getByTestId("lote-responsavel-confirmar")).toBeDisabled();

    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Bruno" }));
    await user.click(screen.getByTestId("lote-responsavel-confirmar"));

    expect(h.onMudarResponsavel).toHaveBeenCalledWith("user-dono-1");
  });

  it("Without onMudarResponsavel for a role below manager, the item does not appear", async () => {
    const user = userEvent.setup();
    const h = { ...hand(), onMudarResponsavel: undefined };
    render(<BarraDeContatosEmLote quantidade={2} pendente={false} {...h} />);

    await user.click(screen.getByTestId("lote-mais-acoes"));
    expect(screen.getByTestId("lote-adicionar-etiqueta")).toBeInTheDocument();
    expect(screen.queryByTestId("lote-mudar-responsavel")).toBeNull();
  });

  it("Fill custom field: key and value together; disabled without a key", async () => {
    const user = userEvent.setup();
    const h = hand();
    render(<BarraDeContatosEmLote quantidade={1} pendente={false} {...h} />);

    await user.click(screen.getByTestId("lote-mais-acoes"));
    await user.click(screen.getByTestId("lote-preencher-campo"));
    expect(screen.getByTestId("lote-campo-confirmar")).toBeDisabled();

    await user.type(screen.getByTestId("lote-campo-chave"), "Andamento");
    await user.type(screen.getByTestId("lote-campo-valor"), "contrato enviado");
    await user.click(screen.getByTestId("lote-campo-confirmar"));

    expect(h.onPreencherCampo).toHaveBeenCalledWith("Andamento", "contrato enviado");
  });

  it("Clearing selection delegates without opening any dialog", async () => {
    const user = userEvent.setup();
    const h = hand();
    render(<BarraDeContatosEmLote quantidade={4} pendente={false} {...h} />);

    await user.click(screen.getByTestId("lote-limpar"));

    expect(h.onLimpar).toHaveBeenCalledTimes(1);
    expect(h.onAdicionarEtiqueta).not.toHaveBeenCalled();
  });

  it("While the batch is pending, actions stay disabled", () => {
    render(<BarraDeContatosEmLote quantidade={2} pendente {...hand()} />);
    expect(screen.getByTestId("lote-mais-acoes")).toBeDisabled();
  });
});
