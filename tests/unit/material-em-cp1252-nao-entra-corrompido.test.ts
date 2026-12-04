// @vitest-environment node





// `extractMarkdownText` (`lib/ai/rag/extractors/markdown.ts`) used to





































import { describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";
import { ErroDeExtracao, extrairTextoDoArquivo } from "@/lib/ai/rag/ingest/documento";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));


const cp1252 = (text: string) => Buffer.from(text, "latin1");


function bytesExatos(bytes: Buffer): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function servindo(bytes: Buffer): void {
  const download = vi.fn(async () => ({ data: new Blob([bytesExatos(bytes)]), error: null }));
  vi.mocked(createAdminClient).mockReturnValue({
    storage: { from: () => ({ download }) },
  } as unknown as ReturnType<typeof createAdminClient>);
}

describe("the collection material saved in cp1252", () => {
  it("the Notepad .txt comes with the entire accent, not with mojibake", async () => {
    const original =
      "Política de troca: devolução em até 7 dias corridos.\nAção, coração, cabeça e avô.\n";
    servindo(cp1252(original));

    const { texto: text } = await extrairTextoDoArquivo("org/material.txt", "txt");


    expect(text).toBe(original.trim());
    expect(text, "o U+FFFD sobrou no texto que o agente lê").not.toContain("\uFFFD");
    expect(text, "o acento entrou como mojibake").not.toContain("Ã");
  });

  it("the .md in cp1252 comes with the accented body and without the frontmatter", async () => {
    const original = "---\ntitulo: Política de devolução\n---\n\nAção de troca: até 7 dias.\n";
    servindo(cp1252(original));

    const { texto: text, extensao: extension } = await extrairTextoDoArquivo("org/material.md", "md");

    expect(extension).toBe("md");
    expect(text).toBe("Ação de troca: até 7 dias.");
    expect(text).not.toContain("Ã");
  });
});

describe("what was already working correctly continues to work the same way", () => {
  it("UTF-8 remains UTF-8", async () => {
    const original = "Política de troca: devolução em até 7 dias.\n";
    servindo(Buffer.from(original, "utf8"));

    const { texto: text } = await extrairTextoDoArquivo("org/material.txt", "txt");

    expect(text).toBe(original.trim());
  });

  it("a bad byte in the middle DOES NOT condemn the entire file (the density of #483 applies here too)", async () => {
    const cemRows = Array.from({ length: 100 }, (_, i) => `Ação Cônica nº ${i + 1}`).join("\n");
    const limpo = Buffer.from(cemRows, "utf8");
    const medium = Math.floor(limpo.length / 2);
    servindo(
      Buffer.concat([limpo.subarray(0, medium), Buffer.from([0x92]), limpo.subarray(medium)]),
    );

    const { texto: text } = await extrairTextoDoArquivo("org/material.txt", "txt");

    expect(
      (text.match(/Action/g) ?? []).length,
      "um byte solto derrubou o material inteiro para windows-1252",
    ).toBeGreaterThanOrEqual(99);
    expect((text.match(/AÃ§/g) ?? []).length, "mojibake em massa").toBe(0);
  });

  it("the UTF-8 BOM does not become a character at the beginning of the text", async () => {
    servindo(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Action", "utf8")]));

    const { texto: text } = await extrairTextoDoArquivo("org/material.md", "md");

    expect(text).toBe("Action");
  });
});

describe("what is not text is REFUSED, never indexed as junk", () => {
  it("the binary renamed to .md becomes an extraction error, not unreadable material", async () => {
    servindo(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0xe7, 0x9c, 0xff]));

    await expect(extrairTextoDoArquivo("org/planilha.md", "md")).rejects.toBeInstanceOf(
      ErroDeExtracao,
    );
    await expect(extrairTextoDoArquivo("org/planilha.md", "md")).rejects.toThrow(
      /couldn't read this file as text/i,
    );
  });

  it(".txt saved in UTF-16 by Notepad is also rejected", async () => {
    servindo(Buffer.from("\uFEFFPolítica de troca: ação em até 7 dias.\n", "utf16le"));

    await expect(extrairTextoDoArquivo("org/material.txt", "txt")).rejects.toBeInstanceOf(
      ErroDeExtracao,
    );
  });
});
