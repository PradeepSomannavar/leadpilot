import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DocumentCard } from "@/components/inbox/media/DocumentCard";
import {
  extensaoDoDocumento,
  mediaDownloadSrc,
  mediaFileLabel,
  nomeOriginalDoDocumento,
} from "@/components/inbox/media/media-utils";

describe("mediaFileLabel with original name", () => {
  it("prefers payload name to extension", () => {
    expect(
      mediaFileLabel(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "org/conv/m1.xlsx",
        "Relatorio_Vendas_Outubro.xlsx",
      ),
    ).toBe("Relatorio_Vendas_Outubro.xlsx");
    expect(mediaFileLabel("application/pdf", "org/conv/m2.pdf", "Orcamento.pdf")).toBe(
      "Orcamento.pdf",
    );
  });

  it("unnamed, returns the raw extension (the helper is pure; the card is the one who composes it)", () => {
    expect(mediaFileLabel("application/pdf", "org/conv/m1.pdf")).toBe("PDF");
    expect(
      mediaFileLabel(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "org/conv/m1.xlsx",
        null,
      ),
    ).toBe("XLSX");
    expect(mediaFileLabel("application/pdf", "org/conv/m1.pdf", "   ")).toBe("PDF");
  });
});

describe("extensaoDoDocumento", () => {
  it.each([
    ["application/vnd.ms-excel", "XLS"],
    ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "XLSX"],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "DOCX"],
    ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "PPTX"],
    ["application/pdf", "PDF"],
    ["APPLICATION/VND.OPENXMLFORMATS-OFFICEDOCUMENT.SPREADSHEETML.SHEET; charset=utf-8", "XLSX"],
  ])("before Storage, %s is recognized as %s", (mime, extension) => {
    expect(extensaoDoDocumento(mime, null)).toBe(extension);
    expect(extensaoDoDocumento(mime, "org/conv/m.bin")).toBe(extension);
  });

  it("Unknown MIME does not become invented extension", () => {
    expect(extensaoDoDocumento("application/x-formato-desconhecido", null)).toBeNull();
    expect(mediaFileLabel("application/x-formato-desconhecido", null)).toBe("File");
  });

  it("persisted path remains the source before MIME", () => {
    expect(extensaoDoDocumento("application/octet-stream", "org/conv/m.xlsx")).toBe("XLSX");
    expect(extensaoDoDocumento("application/pdf", "org/conv/m.xls")).toBe("XLS");
  });

  it("tells the extension of the three of the report, the path and the mime", () => {
    expect(extensaoDoDocumento("application/vnd.ms-excel", "org/conv/m.xls")).toBe("XLS");
    expect(
      extensaoDoDocumento(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "org/conv/m.xlsx",
      ),
    ).toBe("XLSX");
    expect(extensaoDoDocumento("application/pdf", "org/conv/m.pdf")).toBe("PDF");
  });

  it("without recognizable extension, does not invent a", () => {
    expect(extensaoDoDocumento(null, null)).toBeNull();
    expect(extensaoDoDocumento("application/octet-stream", "org/conv/m.bin")).toBeNull();
  });
});

describe("nomeOriginalDoDocumento", () => {
  it("reads metadata.media_filename when it is the real name", () => {
    expect(nomeOriginalDoDocumento({ media_filename: "Relatorio.xlsx" })).toBe(
      "Relatorio.xlsx",
    );
    expect(nomeOriginalDoDocumento({ media_filename: "  a.xls  " })).toBe("a.xls");
  });

  it("discard missing, empty and wrong type", () => {
    expect(nomeOriginalDoDocumento(null)).toBeNull();
    expect(nomeOriginalDoDocumento(undefined)).toBeNull();
    expect(nomeOriginalDoDocumento({})).toBeNull();
    expect(nomeOriginalDoDocumento({ media_filename: "" })).toBeNull();
    expect(nomeOriginalDoDocumento({ media_filename: "   " })).toBeNull();
    expect(nomeOriginalDoDocumento({ media_filename: 42 })).toBeNull();
  });
});

describe("DocumentCard", () => {
  it("XLSX without name or path shows readable fallback before worker", () => {
    render(<DocumentCard messageId="mime-only" mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      sizeBytes={2048} storagePath={null} isOutbound={false} />);
    expect(screen.getByText("Document XLSX")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Document XLSX \(2,0 KB\)$/ })).toHaveAttribute("href", "/api/v1/messages/mime-only/media");
  });

  const NAME_LONG = "Relatorio_Vendas_Outubro_Consolidado_Por_Regiao_Versao_Final.xlsx";

  it("with name in the payload, shows the NAME (not just the extension)", () => {
    render(
      <DocumentCard
        messageId="m1"
        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        sizeBytes={12582912}
        storagePath="org/conv/m1.xlsx"
        isOutbound={false}
        fileName="Relatorio_Vendas_Outubro.xlsx"
      />,
    );
    expect(screen.getByText("Relatorio_Vendas_Outubro.xlsx")).toBeInTheDocument();
    expect(screen.queryByText("XLSX")).toBeNull();

    expect(
      screen.getByRole("link", {
        name: /Download Relatorio_Vendas_Outubro\.xlsx \(12,0 MB\)/i,
      }),
    ).toBeInTheDocument();
  });

  it("NO name, says `Documento XLSX` — the extension as an extension, never as a name", () => {
    const { rerender } = render(
      <DocumentCard
        messageId="m2"
        mime="application/pdf"
        sizeBytes={3179614}
        storagePath="org/conv/m2.pdf"
        isOutbound={false}
      />,
    );
    expect(screen.getByText("Document PDF")).toBeInTheDocument();
    expect(screen.queryByText("PDF")).toBeNull();

    rerender(
      <DocumentCard
        messageId="m2"
        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        sizeBytes={3179614}
        storagePath="org/conv/m2.xlsx"
        isOutbound={false}
        fileName={null}
      />,
    );
    expect(screen.getByText("Document XLSX")).toBeInTheDocument();

    rerender(
      <DocumentCard
        messageId="m2"
        mime="application/vnd.ms-excel"
        sizeBytes={3179614}
        storagePath="org/conv/m2.xls"
        isOutbound={false}
        fileName={"   "}
      />,
    );
    expect(screen.getByText("Document XLS")).toBeInTheDocument();
  });

  it("without any extension, the fallback is `Documento` and not a made-up extension", () => {
    render(
      <DocumentCard
        messageId="m5"
        mime="application/octet-stream"
        sizeBytes={10}
        storagePath="org/conv/m5.bin"
        isOutbound={false}
      />,
    );
    expect(screen.getByText("Document")).toBeInTheDocument();
  });

  it("long name is truncated with the entire name in title", () => {
    const { container } = render(
      <DocumentCard
        messageId="m3"
        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        sizeBytes={2048}
        storagePath="org/conv/m3.xlsx"
        isOutbound={false}
        fileName={NAME_LONG}
      />,
    );
    const label = container.querySelector(".truncate") as HTMLElement;
    expect(label).not.toBeNull();
    expect(label).toHaveTextContent(NAME_LONG);
    expect(label).toHaveAttribute("title", NAME_LONG);

    expect(
      screen.getAllByRole("link", { name: (name) => name.includes(NAME_LONG) }),
    ).toHaveLength(2);
  });
});

describe("DocumentCard — download with original name", () => {
  it("has a separate download link that asks for the file by name", () => {
    render(
      <DocumentCard
        messageId="m9"
        mime="application/pdf"
        sizeBytes={2048}
        storagePath="org/conv/m9.pdf"
        isOutbound={false}
        fileName="Orcamento Assinado.pdf"
      />,
    );
    expect(mediaDownloadSrc("m9")).toBe("/api/v1/messages/m9/media?baixar=1");
    const download = screen.getByRole("link", { name: /Download Orcamento Assinado\.pdf/i });
    expect(download).toHaveAttribute("href", "/api/v1/messages/m9/media?baixar=1");
  });

  it("the file link continues to open the media (preview does not become download)", () => {
    render(
      <DocumentCard
        messageId="m10"
        mime="application/pdf"
        sizeBytes={2048}
        storagePath="org/conv/m10.pdf"
        isOutbound={false}
        fileName="Orcamento.pdf"
      />,
    );
    const open = screen.getByRole("link", { name: /^Orcamento\.pdf \(2,0 KB\)$/i });
    expect(open).toHaveAttribute("href", "/api/v1/messages/m10/media");
  });
});
