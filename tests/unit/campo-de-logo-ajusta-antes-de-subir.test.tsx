import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

vi.mock("@/lib/branding/lona-do-navegador", async () => {
  const { motorDePngSintetico: engineOfPngSintetico } = await import("../helpers/png-sintetico");
  return { lonaDoNavegador: engineOfPngSintetico };
});

import { toast } from "sonner";

import { CampoDeLogo } from "@/components/branding/CampoDeLogo";
import { TAMANHO_MAXIMO_DO_LOGO } from "@/lib/branding/logo";
import { lerPng, montarPng, ruidoPuro, ruidoQuantizado } from "../helpers/png-sintetico";

const LIMIT = TAMANHO_MAXIMO_DO_LOGO;


const REASON_OF_ROUTE =
  "The logo needs to be up to 512 KB. A larger file goes entirely to the browser on every page.";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ data: { logo_url: "https://exemplo.invalido/storage/logo.png" } }),
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

function renderLocal() {
  return render(
    <CampoDeLogo
      escopo="instalacao"
      logoDaCamada={{ url: null }}
      logoHerdado={null}
      origemDoHerdado="do sistema"
      nomeEmVigor="DeskcommCRM"
    />,
  );
}

function inputOfLogo(): HTMLInputElement {
  return document.querySelector("#logo-instalacao") as HTMLInputElement;
}


async function fileSent(): Promise<File> {
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const call = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(call[0], "o ajuste não muda a rota").toBe("/api/v1/marca/logo");
  return (call[1].body as FormData).get("file") as File;
}


const BOX_OF_LOGO = { x: 300, y: 400, largura: 600, altura: 250 };

function pngWithMargemTransparent(): Uint8Array<ArrayBuffer> {
  const { largura: width, altura: height } = { largura: 1024, altura: 1024 };
  const rgba = ruidoQuantizado(width, height, 0x1655);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside =
        x >= BOX_OF_LOGO.x &&
        x < BOX_OF_LOGO.x + BOX_OF_LOGO.largura &&
        y >= BOX_OF_LOGO.y &&
        y < BOX_OF_LOGO.y + BOX_OF_LOGO.altura;
      if (!inside) rgba[(y * width + x) * 4 + 3] = 0;
      else rgba[(y * width + x) * 4 + 3] = 255;
    }
  }
  return montarPng(width, height, rgba);
}

describe("the logo field adjusts the image before uploading", () => {
  it("Large PNG with the logo only in the middle goes up CROPPED and inside the ceiling", async () => {
    const chosen = new File([pngWithMargemTransparent()], "logo-do-designer.png", {
      type: "image/png",
    });
    expect(chosen.size, "o caso da issue: passa do teto ANTES do ajuste").toBeGreaterThan(
      LIMIT,
    );

    renderLocal();
    fireEvent.change(inputOfLogo(), { target: { files: [chosen] } });

    const sent = await fileSent();
    expect(sent.size, "o que sobe respeita o teto de 512 KB").toBeLessThanOrEqual(LIMIT);
    expect(sent.size, "e é menor que o arquivo escolhido").toBeLessThan(chosen.size);

    const recortado = lerPng(new Uint8Array(await sent.arrayBuffer()));


    expect({ largura: recortado.largura, altura: recortado.altura }).toEqual({
      largura: BOX_OF_LOGO.largura,
      altura: BOX_OF_LOGO.altura,
    });

    expect(recortado.rgba[3], "a borda opaca do logo virou a borda do arquivo").toBe(255);
    expect(toast.success, "e o servidor recebeu o arquivo, não uma recusa").toHaveBeenCalled();
  });

  it("file inside the ceiling goes up INTACT — byte by byte, without reencode", async () => {
    const chosen = new File([montarPng(64, 64, ruidoQuantizado(64, 64, 7))], "mini.png", {
      type: "image/png",
    });
    expect(chosen.size).toBeLessThan(LIMIT);

    renderLocal();
    fireEvent.change(inputOfLogo(), { target: { files: [chosen] } });

    const sent = await fileSent();
    expect(new Uint8Array(await sent.arrayBuffer())).toEqual(
      new Uint8Array(await chosen.arrayBuffer()),
    );
    expect(sent.type).toBe("image/png");
  });

  it("nor reduced until the floor fits → refusal on the screen and ZERO request", async () => {


    const chosen = new File(
      [montarPng(700, 700, ruidoPuro(700, 700, 0x1657))],
      "ruido-puro.png",
      {
        type: "image/png",
      },
    );

    renderLocal();
    fireEvent.change(inputOfLogo(), { target: { files: [chosen] } });

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(vi.mocked(toast.error).mock.calls[0]?.[0], "a frase é a MESMA da rota").toBe(
      REASON_OF_ROUTE,
    );
    expect(fetchMock, "não se sobe megabyte para ouvir 'não' do servidor").not.toHaveBeenCalled();
  });
});
