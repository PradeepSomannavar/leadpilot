import { afterEach, describe, expect, it, vi } from "vitest";

import { ENTRADA_DE_VIDEO, deriveVideoText } from "@/lib/messaging/media/video-derive";



const { files, fsMock } = vi.hoisted(() => {
  const files: Record<string, Buffer> = {};
  const fsMock = {
    mkdtemp: vi.fn(async () => "/tmp/vid-derive-test"),
    writeFile: vi.fn(async () => undefined),
    readFile: vi.fn(async (p: string) => files[p.split("/").pop()!] ?? Buffer.from([0])),
    readdir: vi.fn(async () => Object.keys(files).filter((f) => f.startsWith("frame-"))),
    rm: vi.fn(async () => undefined),
  };
  return { files, fsMock };
});
vi.mock("node:fs/promises", () => ({ ...fsMock, default: fsMock }));

function deps(over: Partial<Parameters<typeof deriveVideoText>[1]> = {}) {
  return {
    transcriber: { transcribe: vi.fn(async () => "olá quero comprar o produto") },
    describeImage: vi.fn(async () => "pessoa segurando um tênis vermelho"),

    runFfmpeg: vi.fn(async (args: string[]) => {
      if (args.includes("audio.ogg")) files["audio.ogg"] = Buffer.from([1, 2, 3]);
      else {
        files["frame-01.jpg"] = Buffer.from([1]);
        files["frame-02.jpg"] = Buffer.from([2]);
      }
    }),
    ...over,
  };
}

afterEach(() => {
  for (const k of Object.keys(files)) delete files[k];
});

describe("deriveVideoText", () => {
  it("both ffmpeg calls pass the entire format list before the -i", async () => {
    const runFfmpeg = vi.fn(async (argsLocal: string[], cwd: string) => undefined);
    await deriveVideoText(Buffer.from([9]), deps({ runFfmpeg }));
    expect(runFfmpeg).toHaveBeenCalledTimes(2);
    for (const [args] of runFfmpeg.mock.calls) {
      const before = args.slice(0, args.indexOf("-i"));
      expect(args.indexOf("-i")).toBeGreaterThan(0);
      for (let k = 0; k < ENTRADA_DE_VIDEO.length; k += 2) {
        const flag = ENTRADA_DE_VIDEO[k]!;
        expect(before, `${flag} antes do -i`).toContain(flag);
        expect(before[before.indexOf(flag) + 1]).toBe(ENTRADA_DE_VIDEO[k + 1]);
      }
    }
  });

  it("combines audio transcription + frame description", async () => {
    const out = await deriveVideoText(Buffer.from([9]), deps());
    expect(out).toContain("Transcription of the video's audio: olá quero comprar o produto");
    expect(out).toContain("Video scenes:");
    expect(out).toContain("Quadro 1: pessoa segurando um tênis vermelho");
  });

  it("video WITHOUT audio → only the scenes (empty transcription does not break)", async () => {
    const d = deps({
      runFfmpeg: vi.fn(async (args: string[]) => {
        if (args.includes("audio.ogg")) throw new Error("no audio stream");
        files["frame-01.jpg"] = Buffer.from([1]);
      }),
    });
    const out = await deriveVideoText(Buffer.from([9]), d);
    expect(out).not.toContain("Transcript");
    expect(out).toContain("Video scenes:");
  });

  it("clears temp directory even if view fails", async () => {
    const d = deps({ describeImage: vi.fn(async () => { throw new Error("vision down"); }) });
    const out = await deriveVideoText(Buffer.from([9]), d);

    expect(out).toContain("Transcription of the video's audio:");
    expect(fsMock.rm).toHaveBeenCalled();
  });
});
