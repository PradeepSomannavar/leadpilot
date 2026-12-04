// @vitest-environment node
















import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";
import { ErroDeExtracao, extrairTextoDoArquivo } from "@/lib/ai/rag/ingest/documento";
import { extractPdfText, PdfExtractError } from "@/lib/ai/rag/extractors/pdf";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

vi.mock("@/lib/ai/rag/extractors/pdf", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/ai/rag/extractors/pdf")>();
  return { ...original, extractPdfText: vi.fn(original.extractPdfText) };
});

const fixture = (name: string) => readFileSync(join(process.cwd(), "tests/fixtures", name));

function servindo(bytes: Buffer): void {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const download = vi.fn(async () => ({ data: new Blob([copy]), error: null }));
  vi.mocked(createAdminClient).mockReturnValue({
    storage: { from: () => ({ download }) },
  } as unknown as ReturnType<typeof createAdminClient>);
}

const LOG_OF_INFRASTRUCTURE = "[extracao-pdf] falha de infraestrutura, não de conteúdo:";

function loggedInInfrastructure(spy: ReturnType<typeof vi.spyOn>): boolean {
  return spy.mock.calls.some((args: unknown[]) => args[0] === LOG_OF_INFRASTRUCTURE);
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  const original = await vi.importActual<typeof import("@/lib/ai/rag/extractors/pdf")>(
    "@/lib/ai/rag/extractors/pdf",
  );
  vi.mocked(extractPdfText).mockImplementation(original.extractPdfText);
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
});

describe("PDF without text x infrastructure failure in extraction", () => {
  it("PDF without text does not log infrastructure failure, whatever the error phrase", async () => {
    servindo(fixture("sample-sem-texto.pdf"));
    vi.mocked(extractPdfText).mockRejectedValue(
      new PdfExtractError("o PDF não tem texto selecionável (talvez só imagens)", undefined, "sem_texto"),
    );

    await expect(extrairTextoDoArquivo("org/escaneado.pdf", "pdf")).rejects.toBeInstanceOf(ErroDeExtracao);
    expect(loggedInInfrastructure(consoleError)).toBe(false);
  });

  it("the real image-only PDF is marked as without text and does not log into the infrastructure", async () => {
    servindo(fixture("sample-sem-texto.pdf"));

    const original = await vi.importActual<typeof import("@/lib/ai/rag/extractors/pdf")>(
      "@/lib/ai/rag/extractors/pdf",
    );
    await expect(original.extractPdfText(fixture("sample-sem-texto.pdf"))).rejects.toMatchObject({
      motivo: "sem_texto",
    });

    await expect(extrairTextoDoArquivo("org/escaneado.pdf", "pdf")).rejects.toBeInstanceOf(ErroDeExtracao);
    expect(loggedInInfrastructure(consoleError)).toBe(false);
  });

  it("infrastructure failure continues to be logged with the extractor message", async () => {
    servindo(fixture("sample-text.pdf"));
    vi.mocked(extractPdfText).mockRejectedValue(
      new PdfExtractError(
        "pdfjs-dist failed to extract text from the PDF",
        new Error("Cannot find package 'pdfjs-dist'"),
      ),
    );

    await expect(extrairTextoDoArquivo("org/material.pdf", "pdf")).rejects.toBeInstanceOf(ErroDeExtracao);
    expect(consoleError).toHaveBeenCalledWith(
      LOG_OF_INFRASTRUCTURE,
      "pdfjs-dist failed to extract text from the PDF",
    );
  });
});
