import { describe, expect, it, vi } from "vitest";

import {
  ajustarLogo,
  LARGURA_MAXIMA_DO_LOGO,
  LARGURA_MINIMA_DO_LOGO,
  type Caixa,
} from "@/lib/branding/ajuste-de-logo";
import { lonaDoNavegador } from "@/lib/branding/lona-do-navegador";
import { TAMANHO_MAXIMO_DO_LOGO } from "@/lib/branding/logo";
import {
  lerPng,
  montarPng,
  motorDePngSintetico,
  ruidoPuro,
  ruidoQuantizado,
} from "../helpers/png-sintetico";

const LIMIT = TAMANHO_MAXIMO_DO_LOGO;




function fileOf(name: string, bytes: Uint8Array<ArrayBuffer>, type = "image/png"): File {
  return new File([bytes], name, { type: type });
}

function opaco(rgba: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  return rgba;
}


const BOX_EXPECTED: Caixa = { x: 416, y: 369, largura: 704, altura: 286 };
const ROW_SEMITRANSPARENTE = 12;
const FURO = { x: 100, y: 60, lado: 24 };

function pngWithMargemTransparent(): Uint8Array<ArrayBuffer> {
  const { largura: width, altura: height } = { largura: 1536, altura: 1024 };
  const rgba = ruidoQuantizado(width, height, 0x1655);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside =
        x >= BOX_EXPECTED.x &&
        x < BOX_EXPECTED.x + BOX_EXPECTED.largura &&
        y >= BOX_EXPECTED.y &&
        y < BOX_EXPECTED.y + BOX_EXPECTED.altura;
      const i = (y * width + x) * 4;
      const relX = x - BOX_EXPECTED.x;
      const relY = y - BOX_EXPECTED.y;
      if (!inside) {
        rgba[i + 3] = 0;
      } else if (relY >= ROW_SEMITRANSPARENTE && relY < ROW_SEMITRANSPARENTE + 8) {
        rgba[i + 3] = 128;
      } else if (
        relX >= FURO.x &&
        relX < FURO.x + FURO.lado &&
        relY >= FURO.y &&
        relY < FURO.y + FURO.lado
      ) {
        rgba[i + 3] = 0;
      } else {
        rgba[i + 3] = 255;
      }
    }
  }
  return montarPng(width, height, rgba);
}

describe("adjustLogo — crop and minify BEFORE letting the 512 KB ceiling decide", () => {
  it("file inside the ceiling goes straight: the SAME File, without waking up the engine", async () => {
    const engine = {
      inspecionar: vi.fn(motorDePngSintetico.inspecionar),
      reencodar: vi.fn(motorDePngSintetico.reencodar),
    };
    const inside = fileOf("mini.png", montarPng(64, 64, ruidoQuantizado(64, 64, 7)));
    expect(inside.size).toBeLessThan(LIMIT);

    const result = await ajustarLogo(inside, engine);

    expect(result.arquivo).toBe(inside);
    expect(result.ajustado).toBe(false);
    expect(result.recusar).toBe(false);
    expect(engine.inspecionar).not.toHaveBeenCalled();
    expect(engine.reencodar).not.toHaveBeenCalled();
  });

  it("1536×1024 PNG with the logo only in the middle → crops in the useful box, fits on the ceiling and preserves the alpha", async () => {
    const original = fileOf("logo-do-designer.png", pngWithMargemTransparent());
    expect(original.size, "o caso da issue: passa do teto ANTES do ajuste").toBeGreaterThan(LIMIT);

    const result = await ajustarLogo(original, motorDePngSintetico);

    expect(result.recusar).toBe(false);
    expect(result.ajustado).toBe(true);
    expect(result.arquivo).not.toBe(original);
    expect(result.arquivo.size).toBeLessThanOrEqual(LIMIT);

    const cut = lerPng(new Uint8Array(await result.arquivo.arrayBuffer()));
    expect({ largura: cut.largura, altura: cut.altura }).toEqual({
      largura: BOX_EXPECTED.largura,
      altura: BOX_EXPECTED.altura,
    });


    const alfa = (x: number, y: number) => cut.rgba[(y * cut.largura + x) * 4 + 3];
    expect(alfa(FURO.x + 4, FURO.y + 4), "o buraco dentro do logo continua transparente").toBe(0);
    expect(alfa(4, ROW_SEMITRANSPARENTE + 4), "a meia-tinta continua 128").toBe(128);
    expect(alfa(4, 0), "a borda do logo continua opaca").toBe(255);
  });

  it("when the cutout is not enough, it reduces the width until it fits — and stops on the floor", async () => {
    const original = fileOf(
      "tela-cheia.png",
      montarPng(1536, 1024, opaco(ruidoQuantizado(1536, 1024, 0x1656))),
    );
    expect(original.size).toBeGreaterThan(LIMIT);

    const result = await ajustarLogo(original, motorDePngSintetico);

    expect(result.recusar).toBe(false);
    expect(result.ajustado).toBe(true);
    expect(result.arquivo.size).toBeLessThanOrEqual(LIMIT);

    const reduzido = lerPng(new Uint8Array(await result.arquivo.arrayBuffer()));
    expect({ largura: reduzido.largura, altura: reduzido.altura }).toEqual({
      largura: 512,
      altura: Math.round((1024 * 512) / 1536),
    });
    expect(reduzido.largura).toBeLessThanOrEqual(LARGURA_MAXIMA_DO_LOGO);
    expect(reduzido.largura).toBeGreaterThanOrEqual(LARGURA_MINIMA_DO_LOGO);

    expect(Math.abs(reduzido.largura / reduzido.altura - 1536 / 1024)).toBeLessThan(0.02);
  });

  it("when it doesn't even fit on the floor, it refuses instead of going up: the ceiling is still standing", async () => {
    const original = fileOf(
      "ruido-puro.png",
      montarPng(700, 700, opaco(ruidoPuro(700, 700, 0x1657))),
    );
    expect(original.size).toBeGreaterThan(LIMIT);

    const result = await ajustarLogo(original, motorDePngSintetico);

    expect(
      result.recusar,
      "sem isso o cliente submete um arquivo que o servidor vai rejeitar",
    ).toBe(true);
    expect(result.ajustado).toBe(false);

    expect(result.arquivo).toBe(original);
    expect(result.arquivo.size).toBeGreaterThan(LIMIT);
  });

  it("without a decoder in the environment, send the original and let the server decide", async () => {


    const original = fileOf("nao-decodificavel.png", ruidoPuro(1536, 1024, 0x1658));
    expect(original.size).toBeGreaterThan(LIMIT);

    const result = await ajustarLogo(original, lonaDoNavegador);

    expect(result.arquivo).toBe(original);
    expect(result.ajustado).toBe(false);
    expect(result.recusar, "ambiente sem canvas não é motivo de recusar na tela").toBe(false);
  });
});
