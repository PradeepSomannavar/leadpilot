import { describe, expect, it } from "vitest";

import { NOME_DE_ARQUIVO_MAX } from "@/lib/messaging/media/nome-de-arquivo";
import {
  nomeDeArquivoSeguro,
  nomeDeReserva,
  nomeDoDocumentoParaEnvio,
  temExtensao,
  ultimoSegmentoDoCaminho,
} from "@/lib/messaging/media/nome-para-envio";

const URL_OF_EXAMPLE = "https://armazenamento.exemplo/whatsapp-media/9f2c1a7b3d.pdf";

describe("nomeDoDocumentoParaEnvio — of where leaves the name", () => {
  it("the field novo `media_filename` vence the outros dois candidatos", () => {
    expect(
      nomeDoDocumentoParaEnvio({
        nomeExplicito: "Contrato assinado.pdf",
        metadata: { media_filename: "Da metadata.pdf" },
        url: "https://armazenamento.exemplo/Da-url.pdf",
        mime: "application/pdf",
      }),
    ).toBe("Contrato assinado.pdf");
  });

  it("case of the ISSUE: só `metadata.media_filename` já chega with the name original", () => {

    expect(
      nomeDoDocumentoParaEnvio({
        metadata: { media_filename: "Diagnostico-Clinica-Exemplo.pdf" },
        url: URL_OF_EXAMPLE,
        mime: "application/pdf",
      }),
    ).toBe("Diagnostico-Clinica-Exemplo.pdf");
  });

  it("without name none, the último segmento of the URL with extensãthe serve", () => {
    expect(nomeDoDocumentoParaEnvio({ url: URL_OF_EXAMPLE, mime: "application/pdf" })).toBe(
      "9f2c1a7b3d.pdf",
    );
  });

  it("URL with name of verdade and espaçthe escapado: decodifica in vez of mostrar `%20`", () => {
    expect(
      nomeDoDocumentoParaEnvio({
        url: "https://armazenamento.exemplo/Laudo%20Final%20v2.pdf",
        mime: "application/pdf",
      }),
    ).toBe("Laudo Final v2.pdf");
  });

  it("último segmento without extensãthe nãthe vira name: cai in the reserva of the MIME", () => {
    expect(
      nomeDoDocumentoParaEnvio({
        url: "https://armazenamento.exemplo/9f2c1a7b3d",
        mime: "application/pdf",
      }),
    ).toBe("documento.pdf");
  });

  it("without MIME conhecido the reserva still é legível — NEVER the literal `file`", () => {
    const name = nomeDoDocumentoParaEnvio({ url: "https://armazenamento.exemplo/x" });
    expect(name).toBe("documento");
    expect(name.toLowerCase()).not.toBe("file");
  });

  it("URL terminando in `file` (the defeito) nãthe returns `file`", () => {
    expect(
      nomeDoDocumentoParaEnvio({
        url: "https://armazenamento.exemplo/file",
        mime: "application/pdf",
      }),
    ).toBe("documento.pdf");
  });

  it("`media_filename` literal `file` explícito também nãthe passes — é the sintoma voltando", () => {
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: "file", mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
  });
});

describe("nomeDoDocumentoParaEnvio — bordas that nãthe podem virar 500", () => {
  it("name vazio cai for the próximo candidato, nãthe for the error", () => {
    expect(
      nomeDoDocumentoParaEnvio({
        nomeExplicito: "",
        metadata: { media_filename: "  " },
        url: URL_OF_EXAMPLE,
      }),
    ).toBe("9f2c1a7b3d.pdf");
  });

  it("name VAZIO in all the candidatos termina in the reserva legível", () => {
    expect(
      nomeDoDocumentoParaEnvio({
        nomeExplicito: "   ",
        metadata: { media_filename: "" },
        url: "https://armazenamento.exemplo/",
        mime: "image/png",
      }),
    ).toBe("imagem.png");
  });

  it("name só of barras é recusado and nãthe vira name of arquivo", () => {
    expect(nomeDeArquivoSeguro("///")).toBeNull();
    expect(nomeDeArquivoSeguro("\\\\\\")).toBeNull();
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: "///", mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
  });

  it("name gigante é cortado in the teto PRESERVANDO the extensãthe", () => {
    const huge = `${"a".repeat(600)}.pdf`;
    const name = nomeDoDocumentoParaEnvio({ nomeExplicito: huge });
    expect(Array.from(name).length).toBeLessThanOrEqual(NOME_DE_ARQUIVO_MAX);
    expect(name.endsWith(".pdf")).toBe(true);
    expect(name.startsWith("aaa")).toBe(true);
  });

  it("name gigante and without extensãthe é cortado in the teto, without sobra", () => {
    const name = nomeDoDocumentoParaEnvio({ nomeExplicito: "b".repeat(600) });
    expect(Array.from(name).length).toBe(NOME_DE_ARQUIVO_MAX);
    expect(name).toBe("b".repeat(NOME_DE_ARQUIVO_MAX));
  });

  it("name that nãthe é string (metadata of fora) é ignored", () => {
    expect(nomeDeArquivoSeguro(42)).toBeNull();
    expect(nomeDeArquivoSeguro(null)).toBeNull();
    expect(nomeDeArquivoSeguro({ nome: "x.pdf" })).toBeNull();
    expect(nomeDoDocumentoParaEnvio({ metadata: { media_filename: 42 }, mime: "text/csv" })).toBe(
      "documento.csv",
    );
  });

  it("metadata that nãthe é objeto (array, string) nãthe derruba the envio", () => {
    expect(nomeDoDocumentoParaEnvio({ metadata: ["x"], mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
    expect(nomeDoDocumentoParaEnvio({ metadata: "x", mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
  });
});

describe("nomeDoDocumentoParaEnvio — acento, espaçthe and extensãthe", () => {
  it("acento and espaçthe atravessam intactos", () => {
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: "Orçamento Ação 2026.pdf" })).toBe(
      "Orçamento Ação 2026.pdf",
    );
  });

  it("extensãthe preservada when the name tem ponto in the meio", () => {
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: "Laudo v1.2 revisado.pdf" })).toBe(
      "Laudo v1.2 revisado.pdf",
    );
  });

  it("name without extensãthe é aceito how veio — the teto é what decide, nãthe the forma", () => {
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: "relatorio-final" })).toBe("relatorio-final");
  });

  it("caractere that sistema of arquivos rejection leaves of the name", () => {
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: 'a<b>c:d"e|f?g*h.pdf' })).toBe("abcdefgh.pdf");
  });

  it("caractere invisível/controle leaves of the name", () => {
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: "no\u0007me\u200f.pdf" })).toBe("nome.pdf");
  });
});

describe("nomeDoDocumentoParaEnvio — travessia of caminho", () => {
  it("`../../etc/passwd.pdf` nãthe atravessa: sobra the último segmento", () => {
    const name = nomeDoDocumentoParaEnvio({ nomeExplicito: "../../etc/passwd.pdf" });
    expect(name).toBe("passwd.pdf");
    expect(name).not.toContain("..");
    expect(name).not.toContain("/");
  });

  it("travessia with barra invertida (Windows) também nãthe passes", () => {
    const name = nomeDoDocumentoParaEnvio({ nomeExplicito: "..\\..\\Windows\\nota.pdf" });
    expect(name).toBe("nota.pdf");
    expect(name).not.toContain("\\");
  });

  it("caminho absoluto: the diretório stays for trás", () => {
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: "/etc/shadow.pdf" })).toBe("shadow.pdf");
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: "C:\\temp\\laudo.pdf" })).toBe("laudo.pdf");
  });

  it("travessia escapada in URL (%2F) é decodificada and neutralizada", () => {
    const name = nomeDoDocumentoParaEnvio({ nomeExplicito: "..%2F..%2Fetc%2Fpasswd.pdf" });
    expect(name).toBe("passwd.pdf");
    expect(name).not.toContain("..");
  });

  it("`..` that sobrou without barra nãthe stays in the name", () => {
    expect(nomeDeArquivoSeguro("..")).toBeNull();
    expect(nomeDeArquivoSeguro("..pdf")).toBe("pdf");
    expect(nomeDoDocumentoParaEnvio({ nomeExplicito: "..", mime: "application/pdf" })).toBe(
      "documento.pdf",
    );
  });

  it("the URL of origem nãthe contribui with diretório for the name", () => {
    expect(
      nomeDoDocumentoParaEnvio({ url: "https://armazenamento.exemplo/a/b/../../c/x.pdf" }),
    ).toBe("x.pdf");
  });
});

describe("peçthe soltas", () => {
  it("ultimoSegmentoDoCaminho ignora query and fragmento", () => {
    expect(ultimoSegmentoDoCaminho("https://x.exemplo/a/b.pdf?token=1#p2")).toBe("b.pdf");
    expect(ultimoSegmentoDoCaminho("https://x.exemplo/a/")).toBe("a");
    expect(ultimoSegmentoDoCaminho("/")).toBeNull();
  });

  it("temExtensao nãthe confunde ponto solto nem extensãthe gigante", () => {
    expect(temExtensao("a.pdf")).toBe(true);
    expect(temExtensao("a.PDF")).toBe(true);
    expect(temExtensao("a.")).toBe(false);
    expect(temExtensao(".pdf")).toBe(false);
    expect(temExtensao("a.arquivomuitolongo")).toBe(false);
  });

  it("nomeDeReserva continues the família of the MIME and tira the charset", () => {
    expect(nomeDeReserva("application/pdf")).toBe("documento.pdf");
    expect(nomeDeReserva("text/plain; charset=utf-8")).toBe("documento.txt");
    expect(nomeDeReserva("image/jpeg")).toBe("imagem.jpg");
    expect(nomeDeReserva("video/mp4")).toBe("video.mp4");
    expect(nomeDeReserva("audio/ogg")).toBe("audio.ogg");
    expect(nomeDeReserva("application/octet-stream")).toBe("documento");
    expect(nomeDeReserva(null)).toBe("documento");
  });
});
