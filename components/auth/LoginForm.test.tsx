import { act, fireEvent, render, screen } from "@testing-library/react";
import { startTransition, use, useEffect, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LoginForm } from "./LoginForm";
import { TETO_DA_ESPERA_MS } from "./teto-da-espera";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (value: string) => value }));
vi.mock("@/app/actions/auth/signInWithPassword", () => ({ signInWithPassword: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const { signInWithPassword } = await import("@/app/actions/auth/signInWithPassword");

const AVISO = "We didn't receive the server's response. Reload the page to try again.";

function preencherEEnviar() {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "pessoa@exemplo.com" },
  });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "SenhaQueServe#1" } });
  fireEvent.click(screen.getByRole("button", { name: "Log in" }));
}

let pendurarORoteador: () => void = () => {};

function Pendurado({ promessa }: { promessa: Promise<void> }) {
  use(promessa);
  return null;
}

function RoteadorImitado({ children }: { children: ReactNode }) {
  const [promessa, setPromessa] = useState<Promise<void> | null>(null);
  useEffect(() => {
    pendurarORoteador = () => startTransition(() => setPromessa(new Promise<void>(() => {})));
  }, []);
  return (
    <>
      {promessa && <Pendurado promessa={promessa} />}
      {children}
    </>
  );
}

describe("LoginForm — a espera tem teto", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(signInWithPassword).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("explica, em vez de ficar preso, quando a ação não responde", async () => {
    // A ação que NUNCA assenta — o estado que deixava o botão travado.
    vi.mocked(signInWithPassword).mockImplementation(() => new Promise(() => {}));

    render(<LoginForm />);
    await act(async () => {
      preencherEEnviar();
      await vi.advanceTimersByTimeAsync(TETO_DA_ESPERA_MS + 500);
    });

    expect(screen.getByText(AVISO)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log in" })).toBeEnabled();
  });

  it("o botão volta mesmo com a transição do roteador suspensa, como no Next", async () => {
    vi.mocked(signInWithPassword).mockImplementation(() => {
      pendurarORoteador();
      return new Promise(() => {});
    });

    render(
      <RoteadorImitado>
        <LoginForm />
      </RoteadorImitado>,
    );
    await act(async () => {
      preencherEEnviar();
      await vi.advanceTimersByTimeAsync(TETO_DA_ESPERA_MS + 500);
    });

    expect(screen.getByText(AVISO)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log in" })).toBeEnabled();
  });

  it("o redirecionamento do servidor não vira aviso: a tela segue entrando", async () => {
    // O roteador do Next 16 rejeita a chamada com o sinal e navega sozinho.
    vi.mocked(signInWithPassword).mockRejectedValue(
      Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/app;307;" }),
    );

    render(<LoginForm />);
    await act(async () => {
      preencherEEnviar();
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(screen.queryByText(AVISO)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Signing in..." })).toBeDisabled();
  });

  it("senha errada continua dizendo que é senha errada, e não o texto do teto", async () => {
    // Controle de que o teto não sequestrou o caminho normal de recusa.
    vi.mocked(signInWithPassword).mockResolvedValue({
      ok: false,
      error: "invalid_credentials",
    });

    render(<LoginForm />);
    await act(async () => {
      preencherEEnviar();
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(screen.getByText("Incorrect email or password.")).toBeInTheDocument();
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument();
  });
});
