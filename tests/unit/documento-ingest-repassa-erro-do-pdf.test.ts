// @vitest-environment node





























import { afterEach, describe, expect, it, vi } from "vitest";

import type * as PdfExtractorModule from "@/lib/ai/rag/extractors/pdf";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        download: async () => ({
          data: new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])]),
          error: null,
        }),
      }),
    },
  }),
}));

function withFailureOfPdf(message: string, reason: PdfExtractorModule.MotivoDaFalhaDePdf = "falha") {
  vi.doMock("@/lib/ai/rag/extractors/pdf", async () => {
    const real = await vi.importActual<typeof PdfExtractorModule>("@/lib/ai/rag/extractors/pdf");
    return {
      ...real,
      extractPdfText: async () => {
        throw new real.PdfExtractError(message, undefined, reason);
      },
    };
  });
}

const WITHOUT_TEXT = "pdfjs-dist extracted no text (possibly image-only PDF)";

afterEach(() => {
  vi.doUnmock("@/lib/ai/rag/extractors/pdf");
  vi.resetModules();
  vi.restoreAllMocks();
});

describe("extractTextFromFile — where the cause of PDF failure ends up", () => {
  it("INFRASTRUCTURE failure: the person sees the single phrase, and the cause goes to the log", async () => {
    withFailureOfPdf(
      "Extração de PDF indisponível nesta instalação: falta o binário nativo @napi-rs/canvas, " +
        "que o leitor de PDF usa.",
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const { extrairTextoDoArquivo: extractTextDoFile } = await import("@/lib/ai/rag/ingest/documento");


    await expect(extractTextDoFile("org/material.pdf")).rejects.toThrow(/only scanned images/i);
    await expect(extractTextDoFile("org/material.pdf")).rejects.not.toThrow(
      /@napi-rs\/canvas/,
    );



    const rows = log.mock.calls.map((c) => c.join(" "));
    expect(rows.some((l) => /@napi-rs\/canvas/.test(l))).toBe(true);
    expect(rows.some((l) => /falha de infraestrutura/.test(l))).toBe(true);
  });

  it("CONTENT failure (PDF only image): same sentence for the person, and NOTHING in the log", async () => {
    withFailureOfPdf(WITHOUT_TEXT, "sem_texto");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const { extrairTextoDoArquivo: extractTextDoFile } = await import("@/lib/ai/rag/ingest/documento");

    await expect(extractTextDoFile("org/material.pdf")).rejects.toThrow(/only scanned images/i);
    expect(log.mock.calls.filter((c) => /extracao-pdf/.test(c.join(" ")))).toHaveLength(0);
  });
});
