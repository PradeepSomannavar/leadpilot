import { act, fireEvent, render, screen } from "@testing-library/react";
import { startTransition, use, useEffect, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LoginForm } from "./LoginForm";
import { TETO_DA_ESPERA_MS } from "./teto-da-espera";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (value: string) => value }));
vi.mock("@/app/actions/auth/signInWithPassword", () => ({ signInWithPassword: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const { signInWithPassword } = await import("@/app/actions/auth/signInWithPassword");

const NOTICE = "We didn't receive the server's response. Reload the page to try again.";

function fillESend() {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "pessoa@exemplo.com" },
  });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "SenhaQueServe#1" } });
  fireEvent.click(screen.getByRole("button", { name: "Log in" }));
}

let attachORouter: () => void = () => {};

function Attached({ promessa: promise }: { promessa: Promise<void> }) {
  use(promise);
  return null;
}

function RouterMocked({ children }: { children: ReactNode }) {
  const [promiseLocal, setPromise] = useState<Promise<void> | null>(null);
  useEffect(() => {
    attachORouter = () => startTransition(() => setPromise(new Promise<void>(() => {})));
  }, []);
  return (
    <>
      {promiseLocal && <Attached promessa={promiseLocal} />}
      {children}
    </>
  );
}

describe("LoginForm — waiting has a timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(signInWithPassword).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("Explains instead of getting stuck when the action does not respond", async () => {
    vi.mocked(signInWithPassword).mockImplementation(() => new Promise(() => {}));

    render(<LoginForm />);
    await act(async () => {
      fillESend();
      await vi.advanceTimersByTimeAsync(TETO_DA_ESPERA_MS + 500);
    });

    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log in" })).toBeEnabled();
  });

  it("Restores the button even while the router transition is suspended, as in Next", async () => {
    vi.mocked(signInWithPassword).mockImplementation(() => {
      attachORouter();
      return new Promise(() => {});
    });

    render(
      <RouterMocked>
        <LoginForm />
      </RouterMocked>,
    );
    await act(async () => {
      fillESend();
      await vi.advanceTimersByTimeAsync(TETO_DA_ESPERA_MS + 500);
    });

    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log in" })).toBeEnabled();
  });

  it("A server redirect does not become a notice: sign-in continues", async () => {
    vi.mocked(signInWithPassword).mockRejectedValue(
      Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/app;307;" }),
    );

    render(<LoginForm />);
    await act(async () => {
      fillESend();
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Signing in..." })).toBeDisabled();
  });

  it("An incorrect password still reports an incorrect password, not a timeout", async () => {
    vi.mocked(signInWithPassword).mockResolvedValue({
      ok: false,
      error: "invalid_credentials",
    });

    render(<LoginForm />);
    await act(async () => {
      fillESend();
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(screen.getByText("Incorrect email or password.")).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });
});
