import { describe, expect, it } from "vitest";

import {
  MOTIVO_RESPOSTA_RAPIDA_AUDIOS_DEMAIS,
  MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO,
  TIPOS_DE_RESPOSTA_RAPIDA,
  conteudoDaRespostaRapida,
  lerRespostaRapida,
  lerRespostaRapidaGravada,
} from "@/lib/inbox/resposta-rapida";

const ORG = "11111111-1111-4111-8111-111111111111";
const TPL = "22222222-2222-4222-8222-222222222222";
const path = (file: string) => `${ORG}/templates/${TPL}/${file}`;
const image = (n: number) => ({
  storage_path: path(`aaaaaaa${n}-0000-4000-8000-000000000000.jpg`),
  media_mime: "image/jpeg",
  media_size_bytes: 10,
});
const audio = (n: number) => ({
  storage_path: path(`bbbbbbb${n}-0000-4000-8000-000000000000.ogg`),
  media_mime: "audio/ogg",
  media_size_bytes: 10,
});

describe("the seven types of quick response (#3009)", () => {
  it.each([
    ["texto", { texto: "Oi", imagens: 0, audios: 0 }, ["texto"]],
    ["imagem", { texto: "", imagens: 1, audios: 0 }, ["imagem"]],
    ["audio", { texto: "", imagens: 0, audios: 1 }, ["audio"]],
    ["texto+imagem", { texto: "Oi", imagens: 2, audios: 0 }, ["texto", "imagem"]],
    ["texto+audio", { texto: "Oi", imagens: 0, audios: 1 }, ["texto", "audio"]],
    ["imagem+audio", { texto: "", imagens: 1, audios: 1 }, ["imagem", "audio"]],
    [
      "texto+imagem+audio",
      { texto: "Oi", imagens: 1, audios: 1 },
      ["texto", "imagem", "audio"],
    ],
  ] as const)("%s is accepted and becomes a discriminant", (type, content, contents) => {
    const reading = lerRespostaRapida(content);
    expect(reading.ok).toBe(true);
    if (!reading.ok) return;
    expect(reading.tipo).toBe(type);
    expect(reading.conteudos).toEqual(contents);


    expect(TIPOS_DE_RESPOSTA_RAPIDA).toContain(reading.tipo);
  });

  it("the name order is canonical: image+audio does not become 'audio+image'", () => {
    const reading = lerRespostaRapida({ texto: "", imagens: 3, audios: 1 });
    expect(reading.ok && reading.tipo).toBe("imagem+audio");
  });

  it("the counts return as they came — it is from them that the screen takes the icons", () => {
    const reading = lerRespostaRapida({ texto: "Oi", imagens: 3, audios: 1 });
    expect(reading).toMatchObject({ ok: true, texto: "Oi", imagens: 3, audios: 1 });
  });

  it("the text returns as the operator wrote, without ruler trimming", () => {


    const reading = lerRespostaRapida({ texto: "  Oi  ", imagens: 0, audios: 1 });
    expect(reading.ok && reading.texto).toBe("  Oi  ");
  });
});

describe("the two refusals of the ruler", () => {
  it("no content at all: reason, not an empty answer", () => {
    for (const content of [
      { texto: "", imagens: 0, audios: 0 },
      { texto: "   \n\t ", imagens: 0, audios: 0 },
      { texto: null, imagens: 0, audios: 0 },
    ]) {
      expect(lerRespostaRapida(content)).toEqual({
        ok: false,
        motivo: MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO,
      });
    }
  });

  it("blank text with media is still valid (white does not count, media does)", () => {
    expect(lerRespostaRapida({ texto: "   ", imagens: 1, audios: 0 })).toMatchObject({
      ok: true,
      tipo: "imagem",
    });
  });

  it("more than one audio: rejected, because two audios are a queue and not a type", () => {
    expect(lerRespostaRapida({ texto: "", imagens: 0, audios: 2 })).toEqual({
      ok: false,
      motivo: MOTIVO_RESPOSTA_RAPIDA_AUDIOS_DEMAIS,
    });


    expect(lerRespostaRapida({ texto: "Oi", imagens: 1, audios: 2 })).toEqual({
      ok: false,
      motivo: MOTIVO_RESPOSTA_RAPIDA_AUDIOS_DEMAIS,
    });
  });

  it("Counts cannot be negative (nor do they change type by accident)", () => {
    const reading = lerRespostaRapida({ texto: "", imagens: -1, audios: -1 });
    expect(reading).toEqual({ ok: false, motivo: MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO });
  });
});

describe("reading the recorded LINE", () => {
  it("`midias` missing or null is just text — the line before 0643 arrives like this", () => {
    expect(conteudoDaRespostaRapida({ body: "Oi" })).toEqual({
      texto: "Oi",
      imagens: 0,
      audios: 0,
    });
    expect(conteudoDaRespostaRapida({ body: "Oi", midias: null })).toEqual({
      texto: "Oi",
      imagens: 0,
      audios: 0,
    });
    expect(lerRespostaRapidaGravada({ body: "Oi" })).toMatchObject({ ok: true, tipo: "texto" });
  });

  it("the TYPE of each media moves out of the way, not from the `media_mime` of the column", () => {


    expect(
      conteudoDaRespostaRapida({
        body: "Oi",
        midias: [{ ...audio(1), media_mime: "image/jpeg" }],
      }),
    ).toEqual({ texto: "Oi", imagens: 0, audios: 1 });
    expect(
      conteudoDaRespostaRapida({
        body: "Oi",
        midias: [{ ...image(1), media_mime: "audio/ogg" }],
      }),
    ).toEqual({ texto: "Oi", imagens: 1, audios: 0 });
  });

  it("one line with image AND audio reads as text+image+audio", () => {
    const reading = lerRespostaRapidaGravada({
      body: "Olha o áudio e a tabela",
      midias: [image(1), audio(1)],
    });
    expect(reading).toMatchObject({
      ok: true,
      tipo: "texto+imagem+audio",
      imagens: 1,
      audios: 1,
    });
  });

  it("the audio response from #2833 (empty body + 1 audio) is still valid", () => {
    expect(lerRespostaRapidaGravada({ body: "", midias: [audio(1)] })).toMatchObject({
      ok: true,
      tipo: "audio",
      texto: "",
    });
  });
});
