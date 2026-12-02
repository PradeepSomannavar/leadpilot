import { describe, expect, it, vi } from "vitest";

import {
  corpoDaLocalizacao,
  lerLocalizacao,
  linkDoMapa,
  localizacaoDaMensagem,
} from "@/lib/messaging/localizacao";
import { buscarLocalizacaoZernio, ehMarcadorDeLocalizacao } from "@/lib/channels/zernio/localizacao";

const CREDS = { accountId: "acc_1", apiKey: "k", baseUrl: "https://z.test/api", source: "session" as const };
const listing = (messages: unknown[]) =>
  new Response(JSON.stringify({ status: "success", messages: messages }), { status: 200 });

describe("reading of coordinates", () => {
  it("accepts latitude/longitude and short forms", () => {
    expect(lerLocalizacao({ latitude: -25.3, longitude: -57.5 })).toEqual({ latitude: -25.3, longitude: -57.5 });
    expect(lerLocalizacao({ lat: "-25.3", lng: "-57.5" })).toEqual({ latitude: -25.3, longitude: -57.5 });
  });

  it("takes name and address when the customer chose a place with a name", () => {
    const loc = lerLocalizacao({ latitude: -25.3, longitude: -57.5, name: "Shopping del Sol", address: "Av. Aviadores del Chaco" });
    expect(corpoDaLocalizacao(loc!)).toBe(
      "📍 Shopping del Sol — Av. Aviadores del Chaco — https://maps.google.com/?q=-25.3,-57.5",
    );
  });

  it("refuses what is not a point on Earth: out of range, (0,0) and garbage", () => {
    for (const bruto of [
      { latitude: 91, longitude: 0 },
      { latitude: 0, longitude: 181 },
      { latitude: 0, longitude: 0 },
      { latitude: "abc", longitude: 1 },
      { latitude: -25.3 },
      null,
      "📍 Location",
    ]) {
      expect(lerLocalizacao(bruto)).toBeNull();
    }
  });

  it("the recorded message is only pin when the TYPE says", () => {
    const metadata = { location: { latitude: -25.3, longitude: -57.5 } };
    expect(localizacaoDaMensagem({ type: "location", metadata })).not.toBeNull();
    expect(localizacaoDaMensagem({ type: "text", metadata })).toBeNull();
    expect(linkDoMapa({ latitude: -25.3, longitude: -57.5 })).toBe("https://maps.google.com/?q=-25.3,-57.5");
  });
});

describe("the marker that the channel puts in place of the pin", () => {
  it("recognizes the marker and only it", () => {
    expect(ehMarcadorDeLocalizacao("📍 Location")).toBe(true);
    expect(ehMarcadorDeLocalizacao(" 📍 location ")).toBe(true);
    expect(ehMarcadorDeLocalizacao("te mando la location mañana")).toBe(false);
    expect(ehMarcadorDeLocalizacao("minha localização 📍")).toBe(false);
    expect(ehMarcadorDeLocalizacao(null)).toBe(false);
  });

  it("recognizes the place with a name — the provider puts the name in place of 'Location'", () => {

    expect(ehMarcadorDeLocalizacao("📍 Praça da Matriz")).toBe(true);
    expect(ehMarcadorDeLocalizacao("📍 Supermercado Central — Centro")).toBe(true);
  });
});

describe("search for coordinates in the channel API", () => {
  it("finds the message through wamid and sends the key in the header, never in the URL", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      listing([{ id: "wamid.X", metadata: { location: { latitude: -25.33, longitude: -57.54 } } }]),
    );
    expect(await buscarLocalizacaoZernio(CREDS, "conv", "wamid.X")).toEqual({ latitude: -25.33, longitude: -57.54 });
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).not.toContain("k&");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer k");
    f.mockRestore();
  });

  it("message not yet listed: try again once and give up without launching", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => listing([]));
    const esperas: number[] = [];
    const r = await buscarLocalizacaoZernio(CREDS, "conv", "wamid.X", async (ms) => {
      esperas.push(ms);
    });
    expect(r).toBeNull();
    expect(f).toHaveBeenCalledTimes(2);
    expect(esperas).toHaveLength(1);
    f.mockRestore();
  });

  it("appears on the second attempt: it is the webhook that arrived before the listing", async () => {
    const f = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(listing([]))
      .mockResolvedValueOnce(listing([{ id: "wamid.X", metadata: { location: { latitude: 1, longitude: 2 } } }]));
    expect(await buscarLocalizacaoZernio(CREDS, "conv", "wamid.X", async () => {})).toEqual({ latitude: 1, longitude: 2 });
    f.mockRestore();
  });

  it("Error HTTP throws — caller decides (and ingestion continues with the marker)", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 401 }));
    await expect(buscarLocalizacaoZernio(CREDS, "conv", "wamid.X")).rejects.toThrow("zernio_401");
    f.mockRestore();
  });
});
