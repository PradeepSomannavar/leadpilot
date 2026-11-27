import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { updateSignupMode } = vi.hoisted(() => ({ updateSignupMode: vi.fn() }));
vi.mock("@/app/actions/settings/updateSignupMode", () => ({ updateSignupMode }));

import { FormularioDeCadastro } from "./_form";

describe("FormularioDeCadastro — rejects admin writes", () => {
  it.each([
    ["forbidden_scope", "Your access to platform administration is read-only."],
    ["mfa_required", "Confirm two-step verification in this session."],
  ])("%s → shows the reason and flips the switch back", async (errorCode, message) => {
    updateSignupMode.mockResolvedValue({ ok: false, error: errorCode });
    render(<FormularioDeCadastro modoInicial="aberto" />);
    const toggle = screen.getByRole("switch", { name: "Sign-up by invite only" });
    fireEvent.click(toggle);
    expect(await screen.findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
  });

  it("a common failure keeps the generic message", async () => {
    updateSignupMode.mockResolvedValue({ ok: false, error: "write_failed" });
    render(<FormularioDeCadastro modoInicial="aberto" />);
    fireEvent.click(screen.getByRole("switch", { name: "Sign-up by invite only" }));
    expect(await screen.findByText("Couldn't save. Try again in a moment.")).toBeInTheDocument();
  });
});
