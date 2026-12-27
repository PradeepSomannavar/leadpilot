// @vitest-environment node
















import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const root = process.cwd();
const fixture = (name: string) => readFileSync(join(root, "tests/fixtures", name));

afterEach(() => {
  vi.resetModules();
});

describe("extractPdfText", () => {
  it("extract text from a real PDF", async () => {
    const { extractPdfText } = await import("@/lib/ai/rag/extractors/pdf");
    expect(await extractPdfText(fixture("sample-text.pdf"))).toBe("DeskcommCRM RAG fixture");
  });

  it("preserves Portuguese accentuation", async () => {


    const { extractPdfText } = await import("@/lib/ai/rag/extractors/pdf");
    expect(await extractPdfText(fixture("sample-acentos.pdf"))).toBe(
      "Ação de vendas: café, órgão, três.",
    );
  });

  it("preserves line breaks within the page and separates pages by blank line", async () => {


    const { extractPdfText } = await import("@/lib/ai/rag/extractors/pdf");
    expect(await extractPdfText(fixture("sample-multipagina.pdf"))).toBe(
      "Pagina um linha um\nPagina um linha dois\n\nPagina dois linha um\nPagina dois linha dois",
    );
  });

  it("throws PdfExtractError when the PDF is valid but has no text", async () => {
    const { extractPdfText, PdfExtractError } = await import("@/lib/ai/rag/extractors/pdf");
    await expect(extractPdfText(fixture("sample-without-text.pdf"))).rejects.toBeInstanceOf(
      PdfExtractError,
    );
    await expect(extractPdfText(fixture("sample-without-text.pdf"))).rejects.toThrow(/image-only/);
  });

  it("throws PdfExtractError when buffer is not PDF", async () => {
    const { extractPdfText, PdfExtractError } = await import("@/lib/ai/rag/extractors/pdf");
    await expect(extractPdfText(Buffer.from("isto não é um pdf"))).rejects.toBeInstanceOf(
      PdfExtractError,
    );
  });

  it("throws PdfExtractError when PDF has valid header but corrupt body", async () => {


    const { extractPdfText, PdfExtractError } = await import("@/lib/ai/rag/extractors/pdf");
    await expect(extractPdfText(fixture("sample-corrupted.pdf"))).rejects.toBeInstanceOf(
      PdfExtractError,
    );
  });

  it("tells what to do when native canvas binary is missing", async () => {
    vi.doMock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
      GlobalWorkerOptions: {},
      getDocument: () => {
        throw new Error("DOMMatrix is not defined");
      },
    }));
    vi.resetModules();

    const { extractPdfText, PdfExtractError } = await import("@/lib/ai/rag/extractors/pdf");
    await expect(extractPdfText(fixture("sample-text.pdf"))).rejects.toThrow(PdfExtractError);
    await expect(extractPdfText(fixture("sample-text.pdf"))).rejects.toThrow(/@napi-rs\/canvas/);
    vi.doUnmock("pdfjs-dist/legacy/build/pdf.mjs");
  });

  it("There is only one engine: pdf-parse does not return as a dependency", async () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(Object.keys(all)).not.toContain("pdf-parse");
    expect(Object.keys(all)).not.toContain("@types/pdf-parse");
  });
});

describe("extractPdfText — strategy `processo-a-parte`", () => {
  const PART = { estrategia: "processo-a-parte" as const };

  it.each(["sample-text.pdf", "sample-acentos.pdf", "sample-multipagina.pdf"])(
    "returns the SAME text as the extraction in process: %s",
    async (name) => {
      const { extractPdfText } = await import("@/lib/ai/rag/extractors/pdf");
      const inProcess = await extractPdfText(fixture(name), { estrategia: "em-processo" });
      const part = await extractPdfText(fixture(name), PART);
      expect(part).toBe(inProcess);
    },
  );

  it("PDF without text and corrupted PDF fail with PdfExtractError, as in process", async () => {
    const { extractPdfText, PdfExtractError } = await import("@/lib/ai/rag/extractors/pdf");
    await expect(extractPdfText(fixture("sample-without-text.pdf"), PART)).rejects.toThrow(
      /image-only/,
    );
    await expect(extractPdfText(fixture("sample-corrupted.pdf"), PART)).rejects.toBeInstanceOf(
      PdfExtractError,
    );
    await expect(extractPdfText(Buffer.from("isto não é um pdf"), PART)).rejects.toBeInstanceOf(
      PdfExtractError,
    );
  });

  it("the child that overflows the heap becomes a common error, and the parent survives", async () => {
    const { extractPdfText, PdfExtractError } = await import("@/lib/ai/rag/extractors/pdf");
    const error = await extractPdfText(fixture("sample-multipagina.pdf"), {
      ...PART,
      heapMb: 4,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PdfExtractError);


    expect((error as Error).message).toMatch(/ended without responding/);
    expect((error as Error).message).toMatch(/heap cap 4 MB/);

    expect(await extractPdfText(fixture("sample-text.pdf"), PART)).toBe("DeskcommCRM RAG fixture");
  });

  it("the son who doesn't respond in time is killed and becomes PdfExtractError", async () => {
    const { extractPdfText } = await import("@/lib/ai/rag/extractors/pdf");
    await expect(
      extractPdfText(fixture("sample-multipagina.pdf"), { ...PART, timeoutMs: 1 }),
    ).rejects.toThrow(/exceeded 1 ms/);
  });

  it("the default strategy is the child ONLY under tsx", async () => {
    const { defaultStrategy: strategyPattern } = await import("@/lib/ai/rag/extractors/pdf");

    expect(
      strategyPattern([
        "--require",
        "/app/node_modules/.pnpm/tsx@4.23.13/node_modules/tsx/dist/preflight.cjs",
        "--import",
        "file:///app/node_modules/.pnpm/tsx@4.23.13/node_modules/tsx/dist/loader.mjs",
      ]),
    ).toBe("processo-a-parte");

    expect(strategyPattern(["--import", "tsx"])).toBe("processo-a-parte");
    expect(strategyPattern(["--import=tsx"])).toBe("processo-a-parte");
    expect(strategyPattern(["--import", "tsx/esm"])).toBe("processo-a-parte");

    expect(strategyPattern([])).toBe("em-processo");
    expect(strategyPattern(["--max-old-space-size=256"])).toBe("em-processo");
    expect(strategyPattern(["--import", "./tsx-config.mjs"])).toBe("em-processo");
  });

  it("Dockerfile.worker CMD flags choose child", async () => {
    const dockerfile = readFileSync(join(root, "Dockerfile.worker"), "utf8");
    const row = dockerfile.split("\n").find((l) => /^CMD\s*\[/.test(l));
    expect(row, "Dockerfile.worker sem CMD em forma exec").toBeTruthy();
    const cmd = JSON.parse(row!.replace(/^CMD\s*/, "")) as string[];
    expect(cmd[0], `o CMD não começa por node: ${JSON.stringify(cmd)}`).toBe("node");

    const execArgv = cmd.slice(1, -1);
    const { defaultStrategy: strategyPattern } = await import("@/lib/ai/rag/extractors/pdf");
    expect(strategyPattern(execArgv), `execArgv do CMD: ${JSON.stringify(execArgv)}`).toBe(
      "processo-a-parte",
    );
  });

  it.each([
    ["pela CLI do tsx", ["node_modules/tsx/dist/cli.mjs", "--eval"]],
    ["por node --import tsx", ["--import", "tsx", "--eval"]],
  ])(
    "under REAL tsx (%s), the parent extracts without loading pdfjs into the heap itself",
    (shape, lancador) => {
      const script = `
        const fs = require("node:fs");
        import("@/lib/ai/rag/extractors/pdf").then(async (m) => {
          const texto = await m.extractPdfText(fs.readFileSync("tests/fixtures/sample-multipagina.pdf"));
          process.stdout.write(JSON.stringify({
            estrategia: m.defaultStrategy(),
            texto,
            heapMb: Math.round(process.memoryUsage().heapUsed / 1048576),
          }));
        }).catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
      `;
      const output = execFileSync(process.execPath, [...lancador, script], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60_000,
        env: { ...process.env, NODE_NO_WARNINGS: "1" },
      });
      const r = JSON.parse(output) as { estrategia: string; texto: string; heapMb: number };
      expect(r.estrategia).toBe("processo-a-parte");
      expect(r.texto).toBe(
        "Pagina um linha um\nPagina um linha dois\n\nPagina dois linha um\nPagina dois linha dois",
      );
      expect(r.heapMb, `heap do pai sob tsx: ${r.heapMb} MB`).toBeLessThan(60);
    },
  );
});
