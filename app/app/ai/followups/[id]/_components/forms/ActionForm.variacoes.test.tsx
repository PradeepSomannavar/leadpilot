import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ConfigOf } from "./shared";
import { ActionForm } from "./ActionForm";

vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: [], isLoading: false, isError: false, isSuccess: true }),
}));
vi.mock("@/hooks/followup/useModelosAprovadosDoFluxo", () => ({
  useModelosAprovadosDoFluxo: () => ({ data: [], isLoading: false, isError: false, isSuccess: true }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

const BODY = "Hi {{primeiro_nome}}, how are you?";

function renderizar(config: ConfigOf<"action">, onChange = vi.fn()) {
  render(<ActionForm config={config} onChange={onChange} />);
  return onChange;
}

describe("ActionForm — message step copy variants (#4429)", () => {
  it("shows the variants the step already has, each in its own field", () => {
    renderizar({ mode: "text", body: BODY, variacoes: ["Primeira alternativa", "Segunda alternativa"] });

    expect((screen.getByLabelText("Wording 2") as HTMLTextAreaElement).value).toBe("Primeira alternativa");
    expect((screen.getByLabelText("Wording 3") as HTMLTextAreaElement).value).toBe("Segunda alternativa");
  });

  it("a single-text step keeps no variant boxes", () => {
    renderizar({ mode: "text", body: BODY });

    expect(screen.queryByLabelText("Wording 2")).toBeNull();
    expect((screen.getByLabelText("Text sent to the contact") as HTMLTextAreaElement).value).toBe(BODY);
  });

  it("⭐ the button opens the box and the typed text becomes `variacoes` in the config", () => {
    const onChange = renderizar({ mode: "text", body: BODY });

    fireEvent.click(screen.getByRole("button", { name: "Wording" }));
    const newItem = screen.getByLabelText("Wording 2") as HTMLTextAreaElement;
    expect(newItem.value).toBe("");

    fireEvent.change(newItem, { target: { value: "  Outra forma de dizer  " } });

    expect(onChange).toHaveBeenLastCalledWith({
      mode: "text",
      body: BODY,
      variacoes: ["Outra forma de dizer"],
    });
  });

  it("an empty box is not added to the config — and the main text still saves", () => {
    const onChange = renderizar({ mode: "text", body: BODY });

    fireEvent.click(screen.getByRole("button", { name: "Wording" }));
    fireEvent.change(screen.getByLabelText("Text sent to the contact"), { target: { value: "Oi, tudo bem?" } });

    expect(onChange).toHaveBeenLastCalledWith({ mode: "text", body: "Oi, tudo bem?" });
  });

  it("removing a variant removes it from the config", () => {
    const onChange = renderizar({ mode: "text", body: BODY, variacoes: ["Fica", "Sai"] });

    fireEvent.click(screen.getAllByRole("button", { name: "Remove wording" })[1]!);

    expect(onChange).toHaveBeenLastCalledWith({ mode: "text", body: BODY, variacoes: ["Fica"] });
  });

  it("disables the button at the variant limit", () => {
    renderizar({
      mode: "text",
      body: BODY,
      variacoes: ["1", "2", "3", "4", "5"],
    });

    expect((screen.getByRole("button", { name: "Wording" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
