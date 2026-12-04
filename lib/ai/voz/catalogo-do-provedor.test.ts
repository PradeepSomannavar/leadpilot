import { describe, expect, it, vi } from "vitest";

import {
  lerVozesDaResposta,
  listarVozesDoProvedor,
  montarCatalogoDeVozes,
  URL_DAS_VOZES_DA_ELEVENLABS,
} from "./catalogo-do-provedor";

describe("lerVozesDaResposta", () => {
  it("includes name and language when declared by the provider", () => {
    const catalog = lerVozesDaResposta({
      voices: [
        { voice_id: "abc12345", name: "Ana", labels: { language: "pt" } },
        {
          voice_id: "def67890",
          name: "Beto",
          labels: {},
          verified_languages: [{ language: "es" }],
        },
      ],
    });
    expect(catalog).toEqual([
      { id: "abc12345", nome: "Ana", idioma: "pt" },
      { id: "def67890", nome: "Beto", idioma: "es" },
    ]);
  });

  it("without a declared language, returns null rather than guessing; missing name uses id", () => {
    const catalog = lerVozesDaResposta({
      voices: [{ voice_id: "abc12345", name: "  " }],
    });
    expect(catalog).toEqual([{ id: "abc12345", nome: "abc12345", idioma: null }]);
  });

  it("discards entries without ids and duplicates without losing the rest", () => {
    const catalog = lerVozesDaResposta({
      voices: [{ name: "sem id" }, { voice_id: "abc12345", name: "Ana" }, { voice_id: "abc12345", name: "Ana 2" }],
    });
    expect(catalog).toHaveLength(1);
    expect(catalog[0]?.id).toBe("abc12345");
  });

  it("a malformed response returns an empty list without throwing", () => {
    expect(lerVozesDaResposta(null)).toEqual([]);
    expect(lerVozesDaResposta({ voices: "nada" })).toEqual([]);
    expect(lerVozesDaResposta({})).toEqual([]);
  });
});

describe("listarVozesDoProvedor", () => {
  it("calls the ElevenLabs endpoint with the organization key", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ voices: [{ voice_id: "abc12345", name: "Ana" }] }), {
        status: 200,
      }),
    );
    const catalog = await listarVozesDoProvedor("sk-1", fetchImpl as unknown as typeof fetch);
    expect(catalog).toEqual([{ id: "abc12345", nome: "Ana", idioma: null }]);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(URL_DAS_VOZES_DA_ELEVENLABS);
    expect((init as RequestInit).headers).toEqual({ "xi-api-key": "sk-1" });
  });

  it("HTTP errors throw: the caller decides fallback", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 401 }));
    await expect(
      listarVozesDoProvedor("sk-1", fetchImpl as unknown as typeof fetch),
    ).rejects.toThrow("voices_401");
  });
});

describe("montarCatalogoDeVozes — existing list as the fallback floor", () => {
  it("uses the provider catalog when it responds", async () => {
    const assembled = await montarCatalogoDeVozes({
      idsDaCredencial: ["velho12345"],
      buscar: async () => [{ id: "novo12345", nome: "Ana", idioma: "pt" }],
    });
    expect(assembled).toEqual({
      catalogo: [{ id: "novo12345", nome: "Ana", idioma: "pt" }],
      veioDoProvedor: true,
    });
  });

  it("provider failure falls back to credential list with name = id, no fatal error", async () => {
    const assembled = await montarCatalogoDeVozes({
      idsDaCredencial: ["abc12345", "def67890"],
      buscar: async () => {
        throw new Error("voices_503");
      },
    });
    expect(assembled).toEqual({
      catalogo: [
        { id: "abc12345", nome: "abc12345", idioma: null },
        { id: "def67890", nome: "def67890", idioma: null },
      ],
      veioDoProvedor: false,
    });
  });

  it("an empty provider response also falls back to credential list without duplication", async () => {
    const assembled = await montarCatalogoDeVozes({
      idsDaCredencial: ["abc12345", "abc12345", ""],
      buscar: async () => [],
    });
    expect(assembled).toEqual({
      catalogo: [{ id: "abc12345", nome: "abc12345", idioma: null }],
      veioDoProvedor: false,
    });
  });
});
