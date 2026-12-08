import { describe, expect, it } from "vitest";

import { MAX_FILENAME_LENGTH } from "@/lib/messaging/media/nome-de-arquivo";
import {
  safeFilename,
  fallbackName,
  outboundDocumentName,
  hasExtension,
  lastPathSegment,
} from "@/lib/messaging/media/nome-para-envio";

const URL_OF_EXAMPLE = "https://armazenamento.exemplo/whatsapp-media/9f2c1a7b3d.pdf";

describe("nomeDoDocumentoParaEnvio — of where leaves the name", () => {
  it("the field novo `media_filename` vence the outros dois candidatos", () => {
    expect(
      outboundDocumentName({
        nomeExplicito: "Contrato assinado.pdf",
        metadata: { media_filename: "Da metadata.pdf" },
        url: "https://armazenamento.exemplo/Da-url.pdf",
        mime: "application/pdf",
      }),
    ).toBe("Contrato assinado.pdf");
  });

  it("case of the ISSUE: só `metadata.media_filename` já chega with the name original", () => {

    expect(
      outboundDocumentName({
        metadata: { media_filename: "Diagnostico-Clinica-Exemplo.pdf" },
        url: URL_OF_EXAMPLE,
        mime: "application/pdf",
      }),
    ).toBe("Diagnostico-Clinica-Exemplo.pdf");
  });

  it("without name none, the último segmento of the URL with extensãthe serve", () => {
    expect(outboundDocumentName({ url: URL_OF_EXAMPLE, mime: "application/pdf" })).toBe(
      "9f2c1a7b3d.pdf",
    );
  });

  it("URL with name of verdade and espaçthe escapado: decodifica in vez of mostrar `%20`", () => {
    expect(
      outboundDocumentName({
        url: "https://armazenamento.exemplo/Laudo%20Final%20v2.pdf",
        mime: "application/pdf",
      }),
    ).toBe("Laudo Final v2.pdf");
  });

  it("último segmento without extensãthe nãthe vira name: cai in the reserva of the MIME", () => {
    expect(
      outboundDocumentName({
        url: "https://armazenamento.exemplo/9f2c1a7b3d",
        mime: "application/pdf",
      }),
    ).toBe("documento.pdf");
  });

  it("without MIME conhecido the reserva still é legível — NEVER the literal `file`", () => {
    const name = outboundDocumentName({ url: "https://armazenamento.exemplo/x" });
    expect(name).toBe("documento");
    expect(name.toLowerCase()).not.toBe("file");
  });

  it("URL terminando in `file` (the defeito) nãthe returns `file`", () => {
    expect(
      outboundDocumentName({
        url: "https://armazenamento.exemplo/file",
        mime: "application/pdf",
      }),
    ).toBe("documento.pdf");
  });

  it("`media_filename` literal `file` explícito também nãthe passes — é the sintoma voltando", () => {
    expect(outboundDocumentName({ nomeExplicito: "file", mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
  });
});

describe("nomeDoDocumentoParaEnvio — bordas that nãthe podem virar 500", () => {
  it("name vazio cai for the próximo candidato, nãthe for the error", () => {
    expect(
      outboundDocumentName({
        nomeExplicito: "",
        metadata: { media_filename: "  " },
        url: URL_OF_EXAMPLE,
      }),
    ).toBe("9f2c1a7b3d.pdf");
  });

  it("name VAZIO in all the candidatos termina in the reserva legível", () => {
    expect(
      outboundDocumentName({
        nomeExplicito: "   ",
        metadata: { media_filename: "" },
        url: "https://armazenamento.exemplo/",
        mime: "image/png",
      }),
    ).toBe("imagem.png");
  });

  it("name só of barras é recusado and nãthe vira name of arquivo", () => {
    expect(safeFilename("///")).toBeNull();
    expect(safeFilename("\\\\\\")).toBeNull();
    expect(outboundDocumentName({ nomeExplicito: "///", mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
  });

  it("name gigante é cortado in the teto PRESERVANDO the extensãthe", () => {
    const huge = `${"a".repeat(600)}.pdf`;
    const name = outboundDocumentName({ nomeExplicito: huge });
    expect(Array.from(name).length).toBeLessThanOrEqual(MAX_FILENAME_LENGTH);
    expect(name.endsWith(".pdf")).toBe(true);
    expect(name.startsWith("aaa")).toBe(true);
  });

  it("name gigante and without extensãthe é cortado in the teto, without sobra", () => {
    const name = outboundDocumentName({ nomeExplicito: "b".repeat(600) });
    expect(Array.from(name).length).toBe(MAX_FILENAME_LENGTH);
    expect(name).toBe("b".repeat(MAX_FILENAME_LENGTH));
  });

  it("name that nãthe é string (metadata of fora) é ignored", () => {
    expect(safeFilename(42)).toBeNull();
    expect(safeFilename(null)).toBeNull();
    expect(safeFilename({ nome: "x.pdf" })).toBeNull();
    expect(outboundDocumentName({ metadata: { media_filename: 42 }, mime: "text/csv" })).toBe(
      "documento.csv",
    );
  });

  it("metadata that nãthe é objeto (array, string) nãthe derruba the envio", () => {
    expect(outboundDocumentName({ metadata: ["x"], mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
    expect(outboundDocumentName({ metadata: "x", mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
  });
});

describe("nomeDoDocumentoParaEnvio — acento, espaçthe and extensãthe", () => {
  it("acento and espaçthe atravessam intactos", () => {
    expect(outboundDocumentName({ nomeExplicito: "Orçamento Ação 2026.pdf" })).toBe(
      "Orçamento Ação 2026.pdf",
    );
  });

  it("extensãthe preservada when the name tem ponto in the meio", () => {
    expect(outboundDocumentName({ nomeExplicito: "Laudo v1.2 revisado.pdf" })).toBe(
      "Laudo v1.2 revisado.pdf",
    );
  });

  it("name without extensãthe é aceito how veio — the teto é what decide, nãthe the forma", () => {
    expect(outboundDocumentName({ nomeExplicito: "relatorio-final" })).toBe("relatorio-final");
  });

  it("caractere that sistema of arquivos rejection leaves of the name", () => {
    expect(outboundDocumentName({ nomeExplicito: 'a<b>c:d"e|f?g*h.pdf' })).toBe("abcdefgh.pdf");
  });

  it("caractere invisível/controle leaves of the name", () => {
    expect(outboundDocumentName({ nomeExplicito: "no\u0007me\u200f.pdf" })).toBe("nome.pdf");
  });
});

describe("nomeDoDocumentoParaEnvio — travessia of caminho", () => {
  it("`../../etc/passwd.pdf` nãthe atravessa: sobra the último segmento", () => {
    const name = outboundDocumentName({ nomeExplicito: "../../etc/passwd.pdf" });
    expect(name).toBe("passwd.pdf");
    expect(name).not.toContain("..");
    expect(name).not.toContain("/");
  });

  it("travessia with barra invertida (Windows) também nãthe passes", () => {
    const name = outboundDocumentName({ nomeExplicito: "..\\..\\Windows\\nota.pdf" });
    expect(name).toBe("nota.pdf");
    expect(name).not.toContain("\\");
  });

  it("caminho absoluto: the diretório stays for trás", () => {
    expect(outboundDocumentName({ nomeExplicito: "/etc/shadow.pdf" })).toBe("shadow.pdf");
    expect(outboundDocumentName({ nomeExplicito: "C:\\temp\\laudo.pdf" })).toBe("laudo.pdf");
  });

  it("travessia escapada in URL (%2F) é decodificada and neutralizada", () => {
    const name = outboundDocumentName({ nomeExplicito: "..%2F..%2Fetc%2Fpasswd.pdf" });
    expect(name).toBe("passwd.pdf");
    expect(name).not.toContain("..");
  });

  it("`..` that sobrou without barra nãthe stays in the name", () => {
    expect(safeFilename("..")).toBeNull();
    expect(safeFilename("..pdf")).toBe("pdf");
    expect(outboundDocumentName({ nomeExplicito: "..", mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
  });

  it("the URL of origem nãthe contribui with diretório for the name", () => {
    expect(
      outboundDocumentName({ url: "https://armazenamento.exemplo/a/b/../../c/x.pdf" }),
    ).toBe("x.pdf");
  });
});

describe("peçthe soltas", () => {
  it("ultimoSegmentoDoCaminho ignora query and fragmento", () => {
    expect(lastPathSegment("https://x.exemplo/a/b.pdf?token=1#p2")).toBe("b.pdf");
    expect(lastPathSegment("https://x.exemplo/a/")).toBe("a");
    expect(lastPathSegment("/")).toBeNull();
  });

  it("temExtensao nãthe confunde ponto solto nem extensãthe gigante", () => {
    expect(hasExtension("a.pdf")).toBe(true);
    expect(hasExtension("a.PDF")).toBe(true);
    expect(hasExtension("a.")).toBe(false);
    expect(hasExtension(".pdf")).toBe(false);
    expect(hasExtension("a.arquivomuitolongo")).toBe(false);
  });

  it("nomeDeReserva continues the família of the MIME and tira the charset", () => {
    expect(fallbackName("application/pdf")).toBe("documento.pdf");
    expect(fallbackName("text/plain; charset=utf-8")).toBe("documento.txt");
    expect(fallbackName("image/jpeg")).toBe("imagem.jpg");
    expect(fallbackName("video/mp4")).toBe("video.mp4");
    expect(fallbackName("audio/ogg")).toBe("audio.ogg");
    expect(fallbackName("application/octet-stream")).toBe("documento");
    expect(fallbackName(null)).toBe("documento");
  });
});
