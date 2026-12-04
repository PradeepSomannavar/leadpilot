import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { goToMfaChallenge } from "@/lib/auth/ir-ao-desafio-de-mfa";

import { SecurityClient } from "./_client";

const regenerar = vi.hoisted(() => vi.fn());
const sair = vi.hoisted(() => vi.fn());
const desligarMfa = vi.hoisted(() => vi.fn());

vi.mock("@/app/actions/settings/regenerateRecoveryCodes", () => ({
  regenerateRecoveryCodes: regenerar,
}));
vi.mock("@/app/actions/settings/signOutEverywhere", () => ({
  signOutEverywhere: sair,
}));
vi.mock("@/app/actions/settings/esquecerDispositivosConfiaveis", () => ({
  esquecerDispositivosConfiaveis: vi.fn(),
}));
vi.mock("@/app/actions/auth/politicaDeMfa", () => ({
  definirExigenciaDeMfa: vi.fn(),
  desativarMfaDaConta: desligarMfa,
}));
vi.mock("@/lib/auth/ir-ao-desafio-de-mfa", () => ({ goToMfaChallenge: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/auth/RecoveryCodesPanel", () => ({ RecoveryCodesPanel: () => null }));
vi.mock("@/components/auth/MfaEnrollModal", () => ({ MfaEnrollModal: () => null }));
vi.mock("@/components/voice/PainelDeChamadaDeVoz", () => ({ PainelDeChamadaDeVoz: () => null }));

const semReload = vi.fn();

beforeEach(() => {
  regenerar.mockReset().mockResolvedValue({ ok: true, recovery_codes: ["a", "b"] });
  sair.mockReset().mockResolvedValue(undefined);
  desligarMfa.mockReset().mockResolvedValue({ ok: true });
  semReload.mockReset();
  // `desativarMfaDaConta` recarrega a página no sucesso — jsdom não navega de
  // verdade, então só trocamos a implementação por um espião inofensivo.
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, reload: semReload },
  });
});

function renderTela(props: Partial<React.ComponentProps<typeof SecurityClient>> = {}) {
  return render(
    <SecurityClient
      mfaEnrolled={true}
      obrigatorio={false}
      podeExigirDaEquipe={false}
      papelMinimo="none"
      diasDeCarencia={0}
      dispositivos={[]}
      {...props}
    />,
  );
}

describe("Configurações › Segurança — confirmation through AlertDialog", () => {
  it("disabling MFA requests named confirmation and only disables on the inner click", async () => {
    const user = userEvent.setup();
    renderTela();

    await user.click(screen.getByRole("button", { name: "Turn off" }));

    const dialogo = await screen.findByRole("alertdialog");
    expect(within(dialogo).getByText("Turn off two-step verification?")).toBeTruthy();
    expect(desligarMfa).not.toHaveBeenCalled();

    await user.click(within(dialogo).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(desligarMfa).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Turn off" }));
    const dialogo2 = await screen.findByRole("alertdialog");
    await user.click(within(dialogo2).getByRole("button", { name: "Turn off" }));

    await waitFor(() => expect(desligarMfa).toHaveBeenCalledTimes(1));
  });

  it("regenerating codes invalidates current codes only after confirmation inside the dialog", async () => {
    const user = userEvent.setup();
    renderTela();

    await user.click(screen.getByRole("button", { name: "Regenerate recovery codes" }));
    const dialogo = await screen.findByRole("alertdialog");
    expect(within(dialogo).getByText("Generate new recovery codes?")).toBeTruthy();
    expect(regenerar).not.toHaveBeenCalled();

    await user.click(within(dialogo).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(regenerar).toHaveBeenCalledTimes(1));
  });

  it("signing out of all devices happens only after confirmation inside the dialog", async () => {
    const user = userEvent.setup();
    renderTela();

    await user.click(screen.getByRole("button", { name: "Sign out of all devices" }));
    const dialogo = await screen.findByRole("alertdialog");
    expect(within(dialogo).getByText("Sign out of all devices?")).toBeTruthy();
    expect(sair).not.toHaveBeenCalled();

    await user.click(within(dialogo).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(sair).toHaveBeenCalledTimes(1));
  });
});

describe("Configurações › Segurança — regenerating without this session's code leads to the challenge", () => {
  it("mfa_required when regenerating leads to the code (a trusted device does not issue new codes)", async () => {
    vi.mocked(goToMfaChallenge).mockReset();
    regenerar.mockResolvedValue({ ok: false, error: "mfa_required" });
    const user = userEvent.setup();
    renderTela();

    await user.click(screen.getByRole("button", { name: "Regenerate recovery codes" }));
    const dialogo = await screen.findByRole("alertdialog");
    await user.click(within(dialogo).getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(goToMfaChallenge).toHaveBeenCalledTimes(1));
  });
});

describe("Configurações › Segurança — Exigir da equipe on mobile (ADR-0006, F4)", () => {
  it("Nível mínimo and Dias de carência are 44px tall below md", () => {
    // Contrato de classe: o jsdom não aplica media query, e nenhuma spec mede esta tela.
    renderTela({ podeExigirDaEquipe: true });
    expect(screen.getByLabelText("Minimum level")).toHaveClass("max-md:min-h-11");
    expect(screen.getByLabelText("Grace days")).toHaveClass("max-md:min-h-11");
  });
});

describe("Configurações › Segurança — no valid recovery codes (doc 195)", () => {
  const AVISO = /You have no valid recovery codes:/;

  it("with verification enabled and zero codes, the screen requests new codes and the warning disappears after generation", async () => {
    const user = userEvent.setup();
    renderTela({ semCodigos: true });

    expect(screen.getByText(AVISO)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Regenerate recovery codes" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Generate new recovery codes" }));
    const dialogo = await screen.findByRole("alertdialog");
    await user.click(within(dialogo).getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(regenerar).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText(AVISO)).toBeNull());
  });

  it("users with codes or without verification enabled see no warning", () => {
    const { unmount } = renderTela({ semCodigos: false });
    expect(screen.queryByText(AVISO)).toBeNull();
    unmount();
    renderTela({ mfaEnrolled: false, semCodigos: true });
    expect(screen.queryByText(AVISO)).toBeNull();
  });
});
