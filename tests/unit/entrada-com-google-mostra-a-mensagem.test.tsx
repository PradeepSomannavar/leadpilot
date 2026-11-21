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

const signInWithOAuth = vi.fn();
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
  signInWithOAuth.mockReset().mockResolvedValue({
    data: { url: URL_GOOGLE },
    error: null,
  });
  vi.mocked(redirect).mockClear();
  vi.mocked(audit).mockClear();
  assign.mockReset();
  // `window.location.assign` não é substituível direto no jsdom.
  Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
  vi.mocked(createClientDeEntradaComGoogle).mockResolvedValue({
    auth: { signInWithOAuth },
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: original });
});

async function clicar() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Sign in with Google/i }));
}

describe("Entrar com Google com o provedor desligado", () => {
  it("⭐ a pessoa fica na tela e vê a mensagem da issue, sem sair para o JSON cru", async () => {
    stubSettings(false);

    render(<EntrarComGoogle />);

    await clicar();

    const aviso = await screen.findByText(/Google isn't enabled on this installation\./i);
    expect(aviso).toBeInTheDocument();
    // Nada de navegador para fora: nem o /authorize montado, nem a navegação.
    expect(redirect).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(signInWithOAuth).not.toHaveBeenCalled();
    // E a frase genérica de "não foi possível falar com o Google" não pode
    // roubar o lugar da mensagem que diz ONDE está o conserto.
    expect(screen.queryByText(/Não foi possível falar com o Google agora/i)).toBeNull();
  });

  it("⭐ provedor LIGADO: a tela sai para o Google por carga completa, sem redirect() do roteador", async () => {
    stubSettings(true);

    render(<EntrarComGoogle />);

    await clicar();

    await waitFor(() => expect(assign).toHaveBeenCalledWith(URL_GOOGLE));
    expect(assign).toHaveBeenCalledTimes(1);
    expect(redirect).not.toHaveBeenCalled();
    expect(signInWithOAuth).toHaveBeenCalledTimes(1);
    // Enquanto o navegador troca de página, o botão não volta a ficar clicável.
    expect(screen.getByRole("button", { name: /Opening Google/i })).toBeDisabled();
    expect(screen.queryByText(/O Google não está habilitado/i)).toBeNull();
  });

  it("CONTROLE — leitura falha: o clique continua tentando o fluxo de sempre", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    );

    render(<EntrarComGoogle />);

    await clicar();

    await waitFor(() => expect(assign).toHaveBeenCalledWith(URL_GOOGLE));
    expect(screen.queryByText(/O Google não está habilitado/i)).toBeNull();
  });
});
