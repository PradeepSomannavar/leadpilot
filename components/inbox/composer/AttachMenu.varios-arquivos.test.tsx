import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AttachMenu } from "@/components/inbox/composer/AttachMenu";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

const arquivo = (nome: string, tipo = "application/pdf") =>
  new File(["conteudo"], nome, { type: tipo });

/** O input de documento, pelo `accept` — os dois vivem fora do popover. */
const inputDeDocumento = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[type="file"][accept*=".pdf"]')!;
const inputDeMidia = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[type="file"][accept*="image"]')!;

const nomesPorChamada = (calls: unknown[][]) =>
  calls.map(([recebido]) =>
    (Array.isArray(recebido) ? recebido : [recebido])
      .filter((f): f is File => f instanceof File)
      .map((f) => f.name),
  );

describe("o botão + aceita vários anexos (#4364)", () => {
  it("os dois inputs do menu são `multiple`", async () => {
    const { container } = render(<AttachMenu onPick={vi.fn()} />);

    expect(inputDeMidia(container)).toHaveAttribute("multiple");
    expect(inputDeDocumento(container)).toHaveAttribute("multiple");
  });

  it("⭐ dois arquivos escolhidos chegam ao onPick na MESMA chamada", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn<(files: File[]) => void>();
    const { container } = render(<AttachMenu onPick={onPick} />);

    await user.click(screen.getByRole("button", { name: /Attach/i }));
    await user.click(await screen.findByRole("button", { name: "Document" }));
    fireEvent.change(inputDeDocumento(container), {
      target: { files: [arquivo("contrato.pdf"), arquivo("proposta.pdf")] },
    });

    // Uma chamada com os DOIS na ordem da seleção: o `[0]` de antes devolveria
    // só o contrato, e a proposta sumiria sem aviso.
    expect(nomesPorChamada(onPick.mock.calls)).toEqual([["contrato.pdf", "proposta.pdf"]]);
  });

  it("controle: UM arquivo continua chegando sozinho, numa chamada", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn<(files: File[]) => void>();
    const { container } = render(<AttachMenu onPick={onPick} />);

    await user.click(screen.getByRole("button", { name: /Attach/i }));
    await user.click(await screen.findByRole("button", { name: "Document" }));
    fireEvent.change(inputDeDocumento(container), {
      target: { files: [arquivo("unico.pdf")] },
    });

    expect(nomesPorChamada(onPick.mock.calls)).toEqual([["unico.pdf"]]);
  });
});
