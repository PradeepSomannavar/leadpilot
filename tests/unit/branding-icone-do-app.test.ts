// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_SUPABASE_URL: "https://storage.example" } }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));
vi.mock("@/lib/branding", () => ({ marcaEhADoProduto: () => false }));
vi.mock("@/lib/branding/saida", () => ({ NEUTROS_DE_SAIDA: { fundo: "#ffffff" } }));

import { gerarIconeDoApp, lerArquivoDoIcone } from "@/lib/branding/icone-do-app";
import { logger } from "@/lib/logger";
import { TAMANHO_MAXIMO_DO_LOGO } from "@/lib/branding/logo";
import { lerPng } from "../helpers/png-sintetico";

const path = "platform/00000000-0000-4000-8000-000000000001.png";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  "base64",
);
const brand = {
  nome: "Central",
  logoUrl: null,
  accent: "#0000ff",
  accentFg: "#ffffff",
  origens: { nome: "instalacao", cor: "instalacao" },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://storage.example");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("installation public icon file", () => {
  it.each([
    null,
    "https://externo.example/icon.png",
    "platform/../../outro.png",
    "orgs/00000000-0000-4000-8000-000000000001.png",
  ])("does not search for free address, traversal or tenant file: %s", async (entry) => {
    const search = vi.fn();
    vi.stubGlobal("fetch", search);
    expect(await lerArquivoDoIcone(entry)).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });
  it("searches only the configured Storage, without redirecting and with a time limit", async () => {
    const search = vi.fn().mockResolvedValue(new Response(png));
    vi.stubGlobal("fetch", search);
    expect(await lerArquivoDoIcone(path)).toBe(
      `data:image/png;base64,${png.toString("base64")}`,
    );
    expect(search).toHaveBeenCalledWith(
      `https://storage.example/storage/v1/object/public/brand-logos/${path}`,
      expect.objectContaining({
        redirect: "error",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      }),
    );
  });
  it("does not transform SVG into application image", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<svg><script/></svg>")));
    expect(await lerArquivoDoIcone(path)).toBeNull();
  });
  it("also limits the streaming response, without relying on Content-Length", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(new Uint8Array(TAMANHO_MAXIMO_DO_LOGO + 1))),
    );
    expect(await lerArquivoDoIcone(path)).toBeNull();
  });
  it("network error keeps fallback and leaves a warning with no path or token", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("secret must not reach log")));
    expect(await lerArquivoDoIcone(path)).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(
      "marca: arquivo do ícone indisponível; usando o desenho da instalação",
    );
  });
});

describe("Actual PNG of the application", () => {
  it.each([192, 512] as const)("render own image in %i×%i", async (side) => {
    const body = Buffer.from(
      await gerarIconeDoApp(side, brand, `data:image/png;base64,${png.toString("base64")}`),
    );
    expect(body.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(body.readUInt32BE(16)).toBe(side);
    expect(body.readUInt32BE(20)).toBe(side);
    expect(logger.warn).not.toHaveBeenCalled();
  });
  it.each([
    [180, 0.8],
    [512, 0.56],
  ] as const)("the drawing shrinks to the safe zone (%i, content %f) and the background takes up the entire side", async (side, content) => {
    const body = Buffer.from(
      await gerarIconeDoApp(side, brand, `data:image/png;base64,${png.toString("base64")}`, content),
    );
    expect(body.readUInt32BE(16)).toBe(side);
    expect(body.readUInt32BE(20)).toBe(side);
    const { rgba } = lerPng(body);
    const pixel = (x: number, y: number) => [...rgba.subarray(4 * (y * side + x), 4 * (y * side + x) + 3)];
    const medium = Math.floor(side / 2);

    expect(pixel(Math.floor((side * (1 - content)) / 4), medium)).toEqual([255, 255, 255]);
    expect(pixel(medium, medium)).toEqual([255, 0, 0]);
  });
  it("without shrinking (192 and 512 as usual), the drawing goes to the edge", async () => {
    const body = Buffer.from(
      await gerarIconeDoApp(192, brand, `data:image/png;base64,${png.toString("base64")}`),
    );
    const { rgba } = lerPng(body);
    const i = 4 * (96 * 192 + 4);
    expect([...rgba.subarray(i, i + 3)]).toEqual([255, 0, 0]);
  });
  it("file with PNG signature but truncated does not drop the application icon", async () => {
    const body = Buffer.from(
      await gerarIconeDoApp(192, brand, "data:image/png;base64,iVBORw0KGgo="),
    );
    expect(body.readUInt32BE(16)).toBe(192);
    expect(logger.warn).toHaveBeenCalledWith(
      "marca: não foi possível desenhar o arquivo do ícone; usando a inicial",
    );
  });
});
