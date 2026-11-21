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

/** A resposta que a rota real devolve — copiada do corpo gravado no trace. */
function respostaOk(corpo: unknown): Response {
  return {
    ok: true,
    json: async () => corpo,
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

/** O `<img>` da prévia clara — o mesmo seletor que a spec e2e mede. */
function previaClara(): HTMLImageElement | null {
  return document.querySelector<HTMLImageElement>("[data-previa-do-logo='claro'] img");
}

function escolherArquivo() {
  const entrada = document.querySelector<HTMLInputElement>("#logo-instalacao")!;
  const arquivo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "logo.png", {
    type: "image/png",
  });
  fireEvent.change(entrada, { target: { files: [arquivo] } });
}

describe("a prévia do logo não espera o router.refresh()", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    refreshMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("(1) mostra o logo subido mesmo quando o refresh nunca repõe as props", async () => {
    fetchMock.mockResolvedValue(
      respostaOk({ data: { logo_path: "platform/4f9c10de.png", logo_url: URL_SUBIDA } }),
    );
    pintar({ logoDaCamada: { url: null }, logoHerdado: null });

    // Estado de partida: sem logo em camada nenhuma, a prévia é o nome em texto.
    expect(previaClara()).toBeNull();

    escolherArquivo();

    await waitFor(() => expect(previaClara()).not.toBeNull());
    expect(previaClara()!.getAttribute("src")).toBe(URL_SUBIDA);
    // O botão só existe quando ESTA camada tem logo próprio — e agora ela tem.
    expect(screen.getByRole("button", { name: /^Remove$/i })).toBeInTheDocument();
    // E o texto acima da prévia não pode dizer "sem logo próprio" com o logo à vista.
    expect(screen.queryByText(/Sem logo próprio/i)).toBeNull();
  });

  it("(2) remover devolve a prévia ao herdado sem esperar o refresh", async () => {
    fetchMock.mockResolvedValue(respostaOk({ data: { logo_path: null, logo_url: null } }));
    pintar({ logoDaCamada: { url: URL_SUBIDA }, logoHerdado: URL_HERDADA });

    expect(previaClara()!.getAttribute("src")).toBe(URL_SUBIDA);

    fireEvent.click(screen.getByRole("button", { name: /^Remove$/i }));

    await waitFor(() => expect(previaClara()!.getAttribute("src")).toBe(URL_HERDADA));
    expect(screen.queryByRole("button", { name: /^Remove$/i })).toBeNull();
  });

  it("(3) o servidor volta ao comando quando um render novo traz outra coisa", async () => {
    fetchMock.mockResolvedValue(
      respostaOk({ data: { logo_path: "platform/4f9c10de.png", logo_url: URL_SUBIDA } }),
    );
    const { rerender } = pintar({ logoDaCamada: { url: null }, logoHerdado: null });

    escolherArquivo();
    await waitFor(() => expect(previaClara()?.getAttribute("src")).toBe(URL_SUBIDA));

    // O refresh chegou (ou a pessoa navegou, ou outra aba trocou o logo) e o
    // servidor diz outra coisa. Quem manda é ele, não a memória do clique.
    rerender(
      <CampoDeLogo
        escopo="instalacao"
        logoDaCamada={{ url: null }}
        logoHerdado={URL_HERDADA}
        origemDoHerdado="from the server's install file"
        nomeEmVigor="DeskcommCRM"
      />,
    );

    expect(previaClara()!.getAttribute("src")).toBe(URL_HERDADA);
    expect(screen.queryByRole("button", { name: /^Remove$/i })).toBeNull();
  });

  it("(4) o refresh continua sendo disparado — o resto da página ainda depende dele", async () => {
    fetchMock.mockResolvedValue(
      respostaOk({ data: { logo_path: "platform/4f9c10de.png", logo_url: URL_SUBIDA } }),
    );
    pintar({ logoDaCamada: { url: null }, logoHerdado: null });

    escolherArquivo();

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
  });
});
