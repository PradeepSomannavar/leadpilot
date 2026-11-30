import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  definir: vi.fn(),
  refresh: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/app/actions/settings/definirLeadSubmittedCausal", () => ({
  definirLeadSubmittedCausal: deps.definir,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: deps.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: deps.success, error: deps.error } }));

import { LeadSubmittedCausal } from "./_leadSubmittedCausal";

beforeEach(() => {
  vi.clearAllMocks();
  deps.definir.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("causal switch on the Conversões screen", () => {

  it("starts disabled and sends the administrator's decision", async () => {
    render(<LeadSubmittedCausal ligado={false} idioma="en" />);
    const chave = screen.getByRole("switch", {
      name: "Send LeadSubmitted to Meta for each CTWA click",
    });
    expect(chave.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(chave);
    await waitFor(() => expect(deps.definir).toHaveBeenCalledWith(true));
    await waitFor(() => expect(deps.refresh).toHaveBeenCalledOnce());
    expect(chave.getAttribute("aria-checked")).toBe("true");
  });

  it("reverts the switch if the database rejects saving", async () => {
    deps.definir.mockResolvedValue({ ok: false, error: "erro_ao_gravar" });
    render(<LeadSubmittedCausal ligado={false} idioma="en" />);
    const chave = screen.getByRole("switch", {
      name: "Send LeadSubmitted to Meta for each CTWA click",
    });
    fireEvent.click(chave);
    await waitFor(() => expect(deps.error).toHaveBeenCalledOnce());
    expect(chave.getAttribute("aria-checked")).toBe("false");
    expect(deps.refresh).not.toHaveBeenCalled();
  });

  it("updates the switch when the active organization changes", () => {
    const tela = render(<LeadSubmittedCausal key="org-a" ligado={true} idioma="en" />);
    const chave = screen.getByRole("switch", {
      name: "Send LeadSubmitted to Meta for each CTWA click",
    });
    expect(chave.getAttribute("aria-checked")).toBe("true");
    tela.rerender(<LeadSubmittedCausal key="org-b" ligado={false} idioma="en" />);
    expect(
      screen
        .getByRole("switch", { name: "Send LeadSubmitted to Meta for each CTWA click" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    expect(deps.definir).not.toHaveBeenCalled();
  });
});
