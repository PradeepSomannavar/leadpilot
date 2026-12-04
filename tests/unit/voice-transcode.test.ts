import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { extFromMime } from "@/lib/messaging/media/types";
import { validateOutboundMedia } from "@/lib/messaging/media/upload-validation";
import {
  CONVERSOES_POR_ORGANIZACAO,
  ENTRADA_ACEITA,
  CONVERSOES_SIMULTANEAS,
  ConversorOcupado,
  VOICE_MIME,
  TETO_REPRODUCAO_BYTES,
  paraReproducaoAac,
  precisaTranscodificar,
  transcodificarNotaDeVoz,
} from "@/lib/messaging/media/voice-transcode";

const webm = { buffer: Buffer.from("webm-bytes"), mime: "audio/webm;codecs=opus" };

describe("when you need to convert", () => {
  it("browser webm needs — that's what Chrome records", () => {
    expect(precisaTranscodificar("audio/webm;codecs=opus")).toBe(true);
    expect(precisaTranscodificar("audio/webm")).toBe(true);
  });

  it("ogg is NOT necessary — it is already the target format", () => {
    expect(precisaTranscodificar("audio/ogg;codecs=opus")).toBe(false);
    expect(precisaTranscodificar("audio/ogg")).toBe(false);
  });

  it("mp3, aac and amr go through intact — the platform accepts them", () => {
    for (const m of ["audio/mpeg", "audio/aac", "audio/amr"]) {
      expect(precisaTranscodificar(m)).toBe(false);
    }
  });

  it("image and document are not the subject here", () => {
    expect(precisaTranscodificar("image/jpeg")).toBe(false);
    expect(precisaTranscodificar("application/pdf")).toBe(false);
  });
});

describe("the conversion", () => {
  it("return ogg when it works", async () => {

    const run = vi.fn(async (argsLocal: string[], cwd: string) => {});
    await transcodificarNotaDeVoz(webm, { run });
    expect(run).toHaveBeenCalled();
    const args = run.mock.calls[0]?.[0] ?? [];


    expect(args).toContain("copy");
    expect(args).toContain("ogg");
  });

  it("DON’T call ffmpeg when you don’t need it — pointless conversion is pure cost", async () => {
    const run = vi.fn(async () => {});
    const r = await transcodificarNotaDeVoz(
      { buffer: Buffer.from("ogg"), mime: "audio/ogg" },
      { run },
    );
    expect(run).not.toHaveBeenCalled();
    expect(r.convertido).toBe(false);
    expect(r.mime).toBe("audio/ogg");
  });

  it("ffmpeg failing returns the ORIGINAL, not error", async () => {


    const run = vi.fn(async () => {
      throw new Error("ffmpeg_exit_1");
    });
    const r = await transcodificarNotaDeVoz(webm, { run });
    expect(r.convertido).toBe(false);
    expect(r.buffer).toBe(webm.buffer);
    expect(r.mime).toBe(webm.mime);
  });

  it("file that is too large goes through intact instead of blocking the upload", async () => {
    const run = vi.fn(async () => {});
    const large = { buffer: Buffer.alloc(17 * 1024 * 1024), mime: "audio/webm" };
    const r = await transcodificarNotaDeVoz(large, { run });
    expect(run).not.toHaveBeenCalled();
    expect(r.convertido).toBe(false);
  });

  it("the target is the mime that the platform accepts — WITH the codec", () => {
    expect(VOICE_MIME).toBe("audio/ogg;codecs=opus");
  });

  it("target mime keeps yielding the right extension and category", () => {
    expect(extFromMime(VOICE_MIME)).toBe("ogg");
    expect(validateOutboundMedia(VOICE_MIME, 1024)).toEqual({ ok: true, kind: "audio" });
  });
});

describe("the link that disappears without noise", () => {
  it("the upload route converts BEFORE saving", () => {


    const source = readFileSync("app/api/v1/conversations/[id]/media/route.ts", "utf8");
    expect(source).toContain("transcodificarNotaDeVoz");
    expect(source).toMatch(/upload\(storagePath,\s*buffer,\s*\{\s*contentType:\s*(?:mimeFinal|finalMime)/);
  });

  it("returns the mime from the SAVED file, not the one that arrived", () => {


    const source = readFileSync("app/api/v1/conversations/[id]/media/route.ts", "utf8");
    expect(source).toMatch(/media_mime:\s*(?:mimeFinal|finalMime)/);
    expect(source).toMatch(/media_size_bytes:\s*buffer\.length/);
  });
});

describe("voice note recorded on iPhone (F2)", () => {
  it("with voicenote, mp4/aac/m4a need to convert; without the brand, no", () => {
    for (const m of ["audio/mp4", "audio/aac", "audio/x-m4a", "audio/mp4;codecs=mp4a.40.2"]) {
      expect(precisaTranscodificar(m, true), m).toBe(true);
      expect(precisaTranscodificar(m), m).toBe(false);
    }
  });

  it("with NotaDeVoz, ogg continues without conversion — it’s already destiny", () => {
    expect(precisaTranscodificar("audio/ogg;codecs=opus", true)).toBe(false);
  });

  it("with voice note, what is not audio does not become ffmpeg for nothing", () => {
    expect(precisaTranscodificar("application/pdf", true)).toBe(false);
    expect(precisaTranscodificar("image/jpeg", true)).toBe(false);
  });

  it("AAC is REENCODED in 24k mono opus: copying the container is not useful for AAC", async () => {
    const run = vi.fn(async (args: string[], cwd: string) => {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(args[args.length - 1]!, Buffer.from("ogg-opus"));
    });
    const r = await transcodificarNotaDeVoz(
      { buffer: Buffer.from("m4a"), mime: "audio/mp4", notaDeVoz: true },
      { run },
    );
    const args = run.mock.calls[0]?.[0] ?? [];
    expect(args).toEqual(expect.arrayContaining(["-c:a", "libopus", "-b:a", "24k", "-ac", "1", "-ar", "48000"]));
    expect(args).not.toContain("copy");
    expect(r).toMatchObject({ convertido: true, mime: VOICE_MIME });
    expect(r.buffer.toString()).toBe("ogg-opus");
  });

  it("webm with NotaDeVoz keeps changing just the container", async () => {
    const run = vi.fn(async (argsLocal: string[], cwd: string) => {});
    await transcodificarNotaDeVoz({ ...webm, notaDeVoz: true }, { run });
    expect(run.mock.calls[0]?.[0]).toContain("copy");
  });

  it("ffmpeg failing AAC returns the original — WAHA continues converting alone", async () => {
    const run = vi.fn(async () => {
      throw new Error("ffmpeg_exit_1");
    });
    const entry = { buffer: Buffer.from("m4a"), mime: "audio/mp4", notaDeVoz: true };
    const r = await transcodificarNotaDeVoz(entry, { run });
    expect(r).toMatchObject({ convertido: false, mime: "audio/mp4" });
    expect(r.buffer).toBe(entry.buffer);
  });

  it("the upload route reads the tag with Zod and forwards it", () => {
    const source = readFileSync("app/api/v1/conversations/[id]/media/route.ts", "utf8");
    expect(source).toMatch(/z\.literal\("1"\)/);
    expect(source).toMatch(/transcodificarNotaDeVoz\(\{[^}]*notaDeVoz/);
  });
});


function listBeforeOfEntry(args: string[]): void {
  const i = args.indexOf("-i");
  expect(i).toBeGreaterThan(0);
  const before = args.slice(0, i);
  for (let k = 0; k < ENTRADA_ACEITA.length; k += 2) {
    const flag = ENTRADA_ACEITA[k]!;
    expect(before, `${flag} antes do -i`).toContain(flag);
    expect(before[before.indexOf(flag) + 1]).toBe(ENTRADA_ACEITA[k + 1]);
  }
}

describe("ffmpeg only reads expected audio formats", () => {
  it("voice note and conversion to play pass the list before the -i", async () => {
    const run = vi.fn(async (args: string[], cwd: string) => {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(args[args.length - 1]!, Buffer.from("x"));
    });
    await transcodificarNotaDeVoz({ buffer: Buffer.from("m4a"), mime: "audio/mp4", notaDeVoz: true }, { run });
    await paraReproducaoAac(Buffer.from("ogg"), "org-lista", { run });
    expect(run).toHaveBeenCalledTimes(2);
    for (const [args] of run.mock.calls) listBeforeOfEntry(args);
  });
});

describe("paraReproducaoAac", () => {
  it("converts to AAC in MP4 with faststart and returns the bytes", async () => {
    const run = vi.fn(async (args: string[], cwd: string) => {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(args[args.length - 1]!, Buffer.from("mp4-aac"));
    });
    const r = await paraReproducaoAac(Buffer.from("ogg"), "org-a", { run });
    const args = run.mock.calls[0]?.[0] ?? [];
    expect(args).toEqual(expect.arrayContaining(["-vn", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", "-f", "mp4"]));
    expect(r.toString()).toBe("mp4-aac");
  });

  it("refuses input above ceiling without calling ffmpeg", async () => {
    const run = vi.fn(async () => {});
    await expect(paraReproducaoAac(Buffer.alloc(TETO_REPRODUCAO_BYTES + 1), "org-a", { run })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });

  it("ffmpeg failing REJECT — caller responds 502, does not return untouchable ogg", async () => {
    const run = vi.fn(async () => {
      throw new Error("ffmpeg_exit_1");
    });
    await expect(paraReproducaoAac(Buffer.from("ogg"), "org-a", { run })).rejects.toThrow();
  });

  it("above CONVERSOES_IMULTANEAS in the process refuses with ConversorOcupado, and the vacancy returns when finished", async () => {
    const release: Array<() => void> = [];
    const run = vi.fn(
      (args: string[], cwd: string) =>
        new Promise<void>((resolve) => {
          release.push(async () => {
            const { writeFile } = await import("node:fs/promises");
            await writeFile(args[args.length - 1]!, Buffer.from("mp4"));
            resolve();
          });
        }),
    );
    const inCourse = Array.from({ length: CONVERSOES_SIMULTANEAS }, (_, i) => paraReproducaoAac(Buffer.from("ogg"), `org-${i}`, { run }));
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(CONVERSOES_SIMULTANEAS));

    await expect(paraReproducaoAac(Buffer.from("ogg"), "org-outra", { run })).rejects.toBeInstanceOf(ConversorOcupado);
    expect(run).toHaveBeenCalledTimes(CONVERSOES_SIMULTANEAS);

    for (const s of release) s();
    await Promise.all(inCourse);

    await expect(
      paraReproducaoAac(Buffer.from("ogg"), "org-0", { run: async () => { throw new Error("ffmpeg_exit_1"); } }),
    ).rejects.toThrow("ffmpeg_exit_1");
    const after = vi.fn(async (args: string[], cwd: string) => {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(args[args.length - 1]!, Buffer.from("mp4"));
    });
    await expect(paraReproducaoAac(Buffer.from("ogg"), "org-0", { run: after })).resolves.toBeInstanceOf(Buffer);
  });

  it("one organization does not fill vacancies alone: its second one waits and someone else's comes in", async () => {
    expect(CONVERSOES_POR_ORGANIZACAO).toBeLessThan(CONVERSOES_SIMULTANEAS);
    let release: () => void = () => {};
    const prey = vi.fn(
      (args: string[], cwd: string) =>
        new Promise<void>((resolve) => {
          release = async () => {
            const { writeFile } = await import("node:fs/promises");
            await writeFile(args[args.length - 1]!, Buffer.from("mp4"));
            resolve();
          };
        }),
    );
    const ofValue = paraReproducaoAac(Buffer.from("ogg"), "org-a", { run: prey });
    await vi.waitFor(() => expect(prey).toHaveBeenCalledTimes(1));

    const free = vi.fn(async (args: string[], cwd: string) => {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(args[args.length - 1]!, Buffer.from("mp4"));
    });
    await expect(paraReproducaoAac(Buffer.from("ogg"), "org-a", { run: free })).rejects.toBeInstanceOf(ConversorOcupado);
    await expect(paraReproducaoAac(Buffer.from("ogg"), "org-b", { run: free })).resolves.toBeInstanceOf(Buffer);

    release();
    await ofValue;

    await expect(paraReproducaoAac(Buffer.from("ogg"), "org-a", { run: free })).resolves.toBeInstanceOf(Buffer);
  });

  it("empty output also rejects", async () => {
    const run = vi.fn(async (args: string[], cwd: string) => {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(args[args.length - 1]!, Buffer.alloc(0));
    });
    await expect(paraReproducaoAac(Buffer.from("ogg"), "org-a", { run })).rejects.toThrow();
  });
});
