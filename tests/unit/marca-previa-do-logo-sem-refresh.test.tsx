import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { CampoDeLogo } from "@/components/branding/CampoDeLogo";

const URL_SUBIDA =
  "http://127.0.0.1:54321/storage/v1/object/public/brand-logos/platform/4f9c10de.png";
const URL_HERDADA = "http://127.0.0.1:54321/storage/v1/object/public/brand-logos/padrao.png";

const fetchMock = vi.fn();


function answerOk(body: unknown): Response {
  return {
    ok: true,
    json: async () => body,
  } as unknown as Response;
}

function pintar(props: Partial<Parameters<typeof CampoDeLogo>[0]> = {}) {
  return render(
    <CampoDeLogo
      escopo="instalacao"
      logoDaCamada={{ url: null }}
      logoHerdado={null}
      origemDoHerdado="from the server's install file"
      nomeEmVigor="DeskcommCRM"
      {...props}
    />,
  );
}


function previewLight(): HTMLImageElement | null {
  return document.querySelector<HTMLImageElement>("[data-previa-do-logo='claro'] img");
}

function chooseFile() {
  const entry = document.querySelector<HTMLInputElement>("#logo-instalacao")!;
  const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "logo.png", {
    type: "image/png",
  });
  fireEvent.change(entry, { target: { files: [file] } });
}

describe("logo preview does not wait for router.refresh()", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    refreshMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("(1) shows the logo raised even when the refresh never resets the props", async () => {
    fetchMock.mockResolvedValue(
      answerOk({ data: { logo_path: "platform/4f9c10de.png", logo_url: URL_SUBIDA } }),
    );
    pintar({ logoDaCamada: { url: null }, logoHerdado: null });


    expect(previewLight()).toBeNull();

    chooseFile();

    await waitFor(() => expect(previewLight()).not.toBeNull());
    expect(previewLight()!.getAttribute("src")).toBe(URL_SUBIDA);

    expect(screen.getByRole("button", { name: /^Remove$/i })).toBeInTheDocument();

    expect(screen.queryByText(/Sem logo próprio/i)).toBeNull();
  });

  it("(2) remove returns the preview to the inherited one without waiting for the refresh", async () => {
    fetchMock.mockResolvedValue(answerOk({ data: { logo_path: null, logo_url: null } }));
    pintar({ logoDaCamada: { url: URL_SUBIDA }, logoHerdado: URL_HERDADA });

    expect(previewLight()!.getAttribute("src")).toBe(URL_SUBIDA);

    fireEvent.click(screen.getByRole("button", { name: /^Remove$/i }));

    await waitFor(() => expect(previewLight()!.getAttribute("src")).toBe(URL_HERDADA));
    expect(screen.queryByRole("button", { name: /^Remove$/i })).toBeNull();
  });

  it("(3) the server returns to command when a new render brings something else", async () => {
    fetchMock.mockResolvedValue(
      answerOk({ data: { logo_path: "platform/4f9c10de.png", logo_url: URL_SUBIDA } }),
    );
    const { rerender } = pintar({ logoDaCamada: { url: null }, logoHerdado: null });

    chooseFile();
    await waitFor(() => expect(previewLight()?.getAttribute("src")).toBe(URL_SUBIDA));



    rerender(
      <CampoDeLogo
        escopo="instalacao"
        logoDaCamada={{ url: null }}
        logoHerdado={URL_HERDADA}
        origemDoHerdado="from the server's install file"
        nomeEmVigor="DeskcommCRM"
      />,
    );

    expect(previewLight()!.getAttribute("src")).toBe(URL_HERDADA);
    expect(screen.queryByRole("button", { name: /^Remove$/i })).toBeNull();
  });

  it("(4) the refresh continues to fire — the rest of the page still depends on it", async () => {
    fetchMock.mockResolvedValue(
      answerOk({ data: { logo_path: "platform/4f9c10de.png", logo_url: URL_SUBIDA } }),
    );
    pintar({ logoDaCamada: { url: null }, logoHerdado: null });

    chooseFile();

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
  });
});
