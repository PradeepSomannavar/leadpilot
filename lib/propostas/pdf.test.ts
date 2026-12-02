// @vitest-environment node





import { describe, expect, it } from "vitest";
import { renderPropostaPdf } from "./pdf";

describe("renderPropostaPdf", () => {
  it("returns the Buffer that começthe with the header of PDF (%PDF)", async () => {
    const buf = await renderPropostaPdf({
      titulo: "Site institucional", numero: 42, ano: 2026, versao: 1,
      condicoes: "50% na entrada", validUntil: "2026-10-01",
      itens: [{ descricao: "Website", quantidade: 1, precoUnitarioCents: 800000, descontoCents: 0 }],
      totalCents: 800000, moeda: "BRL",
      marca: { app_name: "Acme", accent_hex: "#0EA5E9", logoUrl: null },
      destinatario: { nome: "Cliente Teste", email: null, telefone: null },
    });
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("without imagem_url in the item, nãthe quebra (layout fecha without buraco)", async () => {
    const buf = await renderPropostaPdf({
      titulo: "x", numero: null, ano: null, versao: 1, condicoes: null, validUntil: null,
      itens: [{ descricao: "Service", quantidade: 1, precoUnitarioCents: 100, descontoCents: 0 }],
      totalCents: 100, moeda: "BRL",
      marca: { app_name: null, accent_hex: null, logoUrl: null },
      destinatario: { nome: "Client", email: null, telefone: null },
    });
    expect(buf.length).toBeGreaterThan(0);
  });

  it("with logoUrl: desenha the imagem in the cabeçalho without lançar", async () => {
    const PIXEL_TRANSPARENT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const buf = await renderPropostaPdf({
      titulo: "x", numero: 1, ano: 2026, versao: 1, condicoes: null, validUntil: null,
      itens: [{ descricao: "Item", quantidade: 1, precoUnitarioCents: 100, descontoCents: 0 }],
      totalCents: 100, moeda: "BRL",
      marca: { app_name: "Acme", accent_hex: "#0EA5E9", logoUrl: PIXEL_TRANSPARENT },
      destinatario: { nome: "Client", email: null, telefone: null },
    });
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("item with imagemUrl: desenha the imagem of the item without lançar", async () => {
    const PIXEL_TRANSPARENT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const buf = await renderPropostaPdf({
      titulo: "x", numero: 1, ano: 2026, versao: 1, condicoes: null, validUntil: null,
      itens: [{ descricao: "Item com foto", quantidade: 1, precoUnitarioCents: 100, descontoCents: 0, imagemUrl: PIXEL_TRANSPARENT }],
      totalCents: 100, moeda: "BRL",
      marca: { app_name: null, accent_hex: null, logoUrl: null },
      destinatario: { nome: "Client", email: null, telefone: null },
    });
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("without logoUrl nem accent_hex: continues fechando without buraco (regressãthe)", async () => {
    const buf = await renderPropostaPdf({
      titulo: "x", numero: null, ano: null, versao: 1, condicoes: null, validUntil: null,
      itens: [{ descricao: "Service", quantidade: 1, precoUnitarioCents: 100, descontoCents: 0 }],
      totalCents: 100, moeda: "BRL",
      marca: { app_name: null, accent_hex: null, logoUrl: null },
      destinatario: { nome: "Client", email: null, telefone: null },
    });
    expect(buf.length).toBeGreaterThan(0);
  });
});
