import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AttachMenu } from "@/components/inbox/composer/AttachMenu";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

const file = (nameLocal: string, typeLocal = "application/pdf") =>
  new File(["conteudo"], nameLocal, { type: typeLocal });

const inputOfDocument = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[type="file"][accept*=".pdf"]')!;
const inputOfMedia = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[type="file"][accept*="image"]')!;

const namesByCall = (calls: unknown[][]) =>
  calls.map(([received]) =>
    (Array.isArray(received) ? received : [received])
      .filter((f): f is File => f instanceof File)
      .map((f) => f.name),
  );

describe("The + button accepts multiple attachments (#4364)", () => {
  it("Both menu inputs are `multiple`", async () => {
    const { container } = render(<AttachMenu onPick={vi.fn()} />);

    expect(inputOfMedia(container)).toHaveAttribute("multiple");
    expect(inputOfDocument(container)).toHaveAttribute("multiple");
  });

  it("⭐ Two chosen files reach onPick in the SAME call", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn<(files: File[]) => void>();
    const { container } = render(<AttachMenu onPick={onPick} />);

    await user.click(screen.getByRole("button", { name: /Attach/i }));
    await user.click(await screen.findByRole("button", { name: "Document" }));
    fireEvent.change(inputOfDocument(container), {
      target: { files: [file("contrato.pdf"), file("proposta.pdf")] },
    });

    expect(namesByCall(onPick.mock.calls)).toEqual([["contrato.pdf", "proposta.pdf"]]);
  });

  it("Control: ONE file still arrives alone in a single call", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn<(files: File[]) => void>();
    const { container } = render(<AttachMenu onPick={onPick} />);

    await user.click(screen.getByRole("button", { name: /Attach/i }));
    await user.click(await screen.findByRole("button", { name: "Document" }));
    fireEvent.change(inputOfDocument(container), {
      target: { files: [file("unico.pdf")] },
    });

    expect(namesByCall(onPick.mock.calls)).toEqual([["unico.pdf"]]);
  });
});
