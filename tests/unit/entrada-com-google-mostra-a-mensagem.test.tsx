import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { redirect } from "next/navigation";
import { EntrarComGoogle } from "@/components/auth/EntrarComGoogle";
import { audit } from "@/lib/audit";
import { createClientDeEntradaComGoogle } from "@/lib/supabase/server";

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => ({ get: () => null })),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/server", () => ({ createClientDeEntradaComGoogle: vi.fn() }));

const signInWithAuth = vi.fn();
const URL_GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x";
const assign = vi.fn();
const original = window.location;

function stubSettings(google: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ external: { google } }),
    })) as unknown as typeof fetch,
  );
}

beforeEach(() => {
  signInWithAuth.mockReset().mockResolvedValue({
    data: { url: URL_GOOGLE },
    error: null,
  });
  vi.mocked(redirect).mockClear();
  vi.mocked(audit).mockClear();
  assign.mockReset();

  Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
  vi.mocked(createClientDeEntradaComGoogle).mockResolvedValue({
    auth: { signInWithOAuth: signInWithAuth },
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: original });
});

async function click() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Sign in with Google/i }));
}

describe("Sign in with Google with the provider turned off", () => {
  it("⭐ the person stays on the screen and sees the issue message, without going to raw JSON", async () => {
    stubSettings(false);

    render(<EntrarComGoogle />);

    await click();

    const notice = await screen.findByText(/Google isn't enabled on this installation\./i);
    expect(notice).toBeInTheDocument();

    expect(redirect).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(signInWithAuth).not.toHaveBeenCalled();


    expect(screen.queryByText(/Não foi possível falar com o Google agora/i)).toBeNull();
  });

  it("⭐ provider ON: the screen goes to Google on full load, without redirect() from the router", async () => {
    stubSettings(true);

    render(<EntrarComGoogle />);

    await click();

    await waitFor(() => expect(assign).toHaveBeenCalledWith(URL_GOOGLE));
    expect(assign).toHaveBeenCalledTimes(1);
    expect(redirect).not.toHaveBeenCalled();
    expect(signInWithAuth).toHaveBeenCalledTimes(1);

    expect(screen.getByRole("button", { name: /Opening Google/i })).toBeDisabled();
    expect(screen.queryByText(/O Google não está habilitado/i)).toBeNull();
  });

  it("CONTROL — reading fails: the click continues to try the usual flow", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    );

    render(<EntrarComGoogle />);

    await click();

    await waitFor(() => expect(assign).toHaveBeenCalledWith(URL_GOOGLE));
    expect(screen.queryByText(/O Google não está habilitado/i)).toBeNull();
  });
});
