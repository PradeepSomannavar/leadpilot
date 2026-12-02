import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MfaForm } from "./MfaForm";
import { TETO_DA_ESPERA_MS, ehRedirecionamentoDoServidor } from "./teto-da-espera";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (value: string) => value }));
vi.mock("@/app/actions/auth/verifyMfa", () => ({ verifyMfa: vi.fn() }));

const { verifyMfa } = await import("@/app/actions/auth/verifyMfa");

function typeCode(valueLocal = "123456") {
  for (let i = 0; i < valueLocal.length; i++) {
    const field = screen.getByLabelText(`Digit ${i + 1}`);
    act(() => {
      fireEvent.change(field, { target: { value: valueLocal[i]! } });
    });
  }
}

describe("MfaForm — waiting has a timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(verifyMfa).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("Leaves the verifying state and explains when verification does not respond", async () => {
    vi.mocked(verifyMfa).mockImplementation(() => new Promise(() => {}));

    render(<MfaForm />);
    typeCode();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TETO_DA_ESPERA_MS + 500);
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "We didn't receive the server's response. Reload the page to try again.",
    );
    expect(screen.getByRole("button", { name: "Verify" })).toBeInTheDocument();
    expect(screen.getByLabelText("Digit 1")).toBeEnabled();
  });

  it("An invalid code still reports an invalid code, not a timeout", async () => {
    vi.mocked(verifyMfa).mockResolvedValue({ ok: false, error: "mfa_invalid" });

    render(<MfaForm />);
    typeCode();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid code. Try again.");
  });
});

describe("Server redirect guard", () => {
  it("Recognizes the redirect signal and ignores ordinary errors", () => {
    expect(
      ehRedirecionamentoDoServidor(
        Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/app;307;" }),
      ),
    ).toBe(true);
    expect(ehRedirecionamentoDoServidor(new Error("tempo_esgotado"))).toBe(false);
    expect(ehRedirecionamentoDoServidor(null)).toBe(false);
    expect(ehRedirecionamentoDoServidor({ digest: 123 })).toBe(false);
  });
});
