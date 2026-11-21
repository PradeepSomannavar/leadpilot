import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MfaForm } from "./MfaForm";
import { TETO_DA_ESPERA_MS, ehRedirecionamentoDoServidor } from "./teto-da-espera";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (value: string) => value }));
vi.mock("@/app/actions/auth/verifyMfa", () => ({ verifyMfa: vi.fn() }));

const { verifyMfa } = await import("@/app/actions/auth/verifyMfa");

function digitarCodigo(valor = "123456") {
  for (let i = 0; i < valor.length; i++) {
    const campo = screen.getByLabelText(`Digit ${i + 1}`);
    act(() => {
      fireEvent.change(campo, { target: { value: valor[i]! } });
    });
  }
}

describe("MfaForm — a espera tem teto", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(verifyMfa).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sai de 'Verificando' e explica, quando a verificação não responde", async () => {
    // A ação que NUNCA assenta — é o estado que travava a tela.
    vi.mocked(verifyMfa).mockImplementation(() => new Promise(() => {}));

    render(<MfaForm />);
    digitarCodigo();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_DA_ESPERA_MS + 500);
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "We didn't receive the server's response. Reload the page to try again.",
    );
    // E, o que mais importa: o botão VOLTOU e o campo do código deixou de
    // estar `disabled`. Preso em "Verificando…", não havia o que fazer.
    expect(screen.getByRole("button", { name: "Verify" })).toBeInTheDocument();
    expect(screen.getByLabelText("Digit 1")).toBeEnabled();
  });

  it("o código inválido continua dizendo que é inválido, e não o texto do teto", async () => {
    // Controle de que o teto não sequestrou o caminho normal: quando a ação
    // RESPONDE recusando, a frase tem de ser a de sempre.
    vi.mocked(verifyMfa).mockResolvedValue({ ok: false, error: "mfa_invalid" });

    render(<MfaForm />);
    digitarCodigo();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid code. Try again.");
  });
});

describe("a guarda do redirecionamento do servidor", () => {
  it("reconhece o sinal de redirect e ignora erro comum", () => {
    expect(
      ehRedirecionamentoDoServidor(
        Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/app;307;" }),
      ),
    ).toBe(true);
    expect(ehRedirecionamentoDoServidor(new Error("tempo_esgotado"))).toBe(false);
    expect(ehRedirecionamentoDoServidor(null)).toBe(false);
    // `digest` que não é string não pode passar por acidente.
    expect(ehRedirecionamentoDoServidor({ digest: 123 })).toBe(false);
  });
});
