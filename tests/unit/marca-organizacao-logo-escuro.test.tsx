import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/actions/settings/updateMarcaDaOrganizacao", () => ({
  updateMarcaDaOrganizacao: vi.fn(),
}));

import { FormularioDaMarcaDaOrganizacao } from "@/app/app/settings/marca/_form";
import { urlPublicaDoLogo } from "@/lib/branding/logo";

const BASE = "https://proj.supabase.co";
const LIGHT = "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.png";
const DARK = "11111111-1111-4111-8111-111111111111/33333333-3333-4333-8333-333333333333.png";

const urlLight = urlPublicaDoLogo(LIGHT, BASE);
const urlDark = urlPublicaDoLogo(DARK, BASE);

function image(theme: "claro" | "escuro"): HTMLImageElement | null {
  return document.querySelector<HTMLImageElement>(`[data-previa-do-logo='${theme}'] img`);
}

function pintar(recorded: { logo_path: string | null; logo_dark_path: string | null }) {
  return render(
    <FormularioDaMarcaDaOrganizacao
      gravada={{
        app_name: null,
        accent_hex: null,
        accent_dark_hex: null,
        email_from_name: null,
        email_reply_to: null,
        ...recorded,
      }}
      contaResend={{ from_email: null, last4: null }}
      instalacao={{
        app_name: null,
        logo_url: null,
        logo_path: null,
        accent_hex: null,
        accent_dark_hex: null,
      }}
      ambiente={{}}
      vocabulario={{ lei: "LGPD", rotuloNomeLegal: "Legal name" }}
    />,
  );
}

describe("organization branding: dark preview uses engraved dark logo", () => {
  beforeEach(() => {
    (window as unknown as { __PUBLIC_ENV__?: Record<string, string> }).__PUBLIC_ENV__ = {
      NEXT_PUBLIC_SUPABASE_URL: BASE,
    };
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    delete (window as unknown as { __PUBLIC_ENV__?: Record<string, string> }).__PUBLIC_ENV__;
  });

  it("the dark preview shows the dark logo, not the light one", () => {
    pintar({ logo_path: LIGHT, logo_dark_path: DARK });
    expect(image("claro")!.getAttribute("src")).toBe(urlLight);
    expect(image("escuro")!.getAttribute("src")).toBe(urlDark);

    expect(image("escuro")!.parentElement?.className ?? "").not.toContain("bg-white");
  });

  it("offers 'Remove dark logo' when there is dark logo engraved", () => {
    pintar({ logo_path: LIGHT, logo_dark_path: DARK });
    expect(screen.getByText("Remove dark logo")).toBeInTheDocument();
  });

  it("with no dark logo of its own, the dark preview follows the light logo and there is no remove", () => {
    pintar({ logo_path: LIGHT, logo_dark_path: null });
    expect(image("escuro")!.getAttribute("src")).toBe(urlLight);
    expect(screen.queryByText("Remove dark logo")).toBeNull();

    expect(image("escuro")!.parentElement?.className ?? "").toContain("bg-white");
  });

  it("the remove button actually erases: it disappears, and the dark preview returns to the light logo", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ data: { logo_url: null } }) });
    vi.stubGlobal("fetch", fetchMock);

    pintar({ logo_path: LIGHT, logo_dark_path: DARK });
    fireEvent.click(screen.getByRole("button", { name: "Remove dark logo" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/marca/logo?escopo=organizacao&tema=escuro",
        { method: "DELETE" },
      ),
    );
    await waitFor(() => expect(screen.queryByText("Remove dark logo")).toBeNull());
    expect(image("escuro")!.getAttribute("src")).toBe(urlLight);
  });
});
