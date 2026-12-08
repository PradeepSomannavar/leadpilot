import { describe, expect, it } from "vitest";

import { isOggContainer, formatExtension, voiceFormatForChannel, mimeFromVoicePath } from "./formato";

describe("formato da nota de voz do agente", () => {
  it("o canal que converte recebe mp3; o oficial (opus-only), ogg/opus", () => {
    expect(voiceFormatForChannel("server-convert")).toBe("mp3");
    expect(voiceFormatForChannel("opus-only")).toBe("ogg_opus");
    expect(formatExtension("ogg_opus")).toBe("ogg");
    expect(formatExtension("mp3")).toBe("mp3");
  });

  it("o retry lê o formato do caminho", () => {
    expect(mimeFromVoicePath("org/conv/voz-agente-j-1.ogg")).toBe("audio/ogg;codecs=opus");
    expect(mimeFromVoicePath("org/conv/voz-agente-j-1.OGG")).toBe("audio/ogg;codecs=opus");
    expect(mimeFromVoicePath("org/conv/voz-agente-j-1.mp3")).toBe("audio/mpeg");
  });

  it("reconhece o contêiner OGG pelos bytes, não pelo cabeçalho", () => {
    expect(isOggContainer(Buffer.from("OggS\u0000\u0002"))).toBe(true);
    expect(isOggContainer(Buffer.from([0xff, 0xfb, 0x90, 0x00]))).toBe(false);
    expect(isOggContainer(Buffer.from("Ogg"))).toBe(false);
  });
});
