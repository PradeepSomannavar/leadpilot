import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("PDF de propostas não leva marca da instalação/revendedor", () => {
  it("pdf.tsx não importa branding/saida nem branding/instalacao", () => {
    const src = readFileSync("lib/propostas/pdf.tsx", "utf-8");
    expect(src).not.toMatch(/branding\/saida/);
    expect(src).not.toMatch(/branding\/instalacao/);
  });

  it("marca-da-organizacao-para-pdf.ts não importa branding/saida nem branding/instalacao", () => {
    const src = readFileSync("lib/propostas/marca-da-organizacao-para-pdf.ts", "utf-8");
    expect(src).not.toMatch(/branding\/saida/);
    expect(src).not.toMatch(/branding\/instalacao/);
  });

  it("pdf-da-proposta.ts monta a marca do PDF via marcaDaOrganizacaoParaPdf, não via outputBranding", () => {
    const src = readFileSync("lib/propostas/pdf-da-proposta.ts", "utf-8");
    expect(src).toMatch(/marcaDaOrganizacaoParaPdf/);
    expect(src).not.toMatch(/outputBranding/);
    expect(src).not.toMatch(/branding\/saida/);
    expect(src).not.toMatch(/branding\/instalacao/);
  });

  it("send/route.ts não importa outputBranding: a marca do PDF vem da função compartilhada", () => {
    const src = readFileSync("app/api/v1/proposals/[id]/send/route.ts", "utf-8");
    expect(src).not.toMatch(/outputBranding/);
    expect(src).not.toMatch(/branding\/saida/);
  });
});
