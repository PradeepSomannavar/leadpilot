/**
 * LIGAR A VERIFICAÇÃO EM DUAS ETAPAS NÃO PODE PARAR EM "GERANDO QR CODE".
 *
 * Sem resposta de `enrollMfa`, o passo do QR ficava em "Gerando QR code..."
 * sem nenhum botão: a pessoa não tinha como sair. Estourado o teto, o modal
 * volta ao passo inicial, como no ramo `!res.ok`, e diz o que aconteceu.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MfaEnrollModal } from "./MfaEnrollModal";
import { TETO_DA_ESPERA_MS } from "./teto-da-espera";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (value: string) => value }));
vi.mock("@/app/actions/auth/enrollMfa", () => ({ enrollMfa: vi.fn() }));
vi.mock("@/app/actions/auth/confirmMfaEnroll", () => ({ confirmMfaEnroll: vi.fn() }));

const { enrollMfa } = await import("@/app/actions/auth/enrollMfa");

describe("MfaEnrollModal — a espera tem teto", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(enrollMfa).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("volta ao passo inicial e explica, quando o início da configuração não responde", async () => {
    vi.mocked(enrollMfa).mockImplementation(() => new Promise(() => {}));

    render(<MfaEnrollModal motivo="escolha" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Start setup" }));
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByText("Generating QR code...")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_DA_ESPERA_MS + 500);
    });

    expect(screen.queryByText("Generating QR code...")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "We didn't receive the server's response. Reload the page to try again.",
    );
    expect(screen.getByRole("button", { name: "Start setup" })).toBeEnabled();
  });
});
