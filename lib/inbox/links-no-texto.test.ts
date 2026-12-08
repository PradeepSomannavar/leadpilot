import { describe, expect, it } from "vitest";

import { hrefFromAddress, partsWithLinks } from "./links-no-texto";


function rebuild(parts: ReturnType<typeof partsWithLinks>): string {
  return parts.map((p) => p.texto).join("");
}

describe("partesComLinks", () => {
  it("1. https within a sentence becomes a link and preserves surrounding text", () => {
    const text = "Segue o orçamento: https://www.domtravel.com.br/orcamento?viagem=recife Amanhã.";
    const parts = partsWithLinks(text);

    expect(parts).toEqual([
      { texto: "Segue o orçamento: " },
      {
        texto: "https://www.domtravel.com.br/orcamento?viagem=recife",
        href: "https://www.domtravel.com.br/orcamento?viagem=recife",
      },
      { texto: " Amanhã." },
    ]);
    expect(rebuild(parts)).toBe(text);
  });

  it("2. www. without protocol becomes an https link", () => {
    const parts = partsWithLinks("O site é www.domtravel.com.br hoje");
    expect(parts[1]).toEqual({
      texto: "www.domtravel.com.br",
      href: "https://www.domtravel.com.br",
    });
    expect(rebuild(parts)).toBe("O site é www.domtravel.com.br hoje");
  });

  it("3. javascript: never becomes a link, alone or with a path", () => {
    for (const text of [
      "clique javascript:alert(1) agora",
      "javascript:alert(document.cookie)",
      "data:text/html,<b>oi</b>",
      "file:///etc/passwd",
      "vbscript:msgbox(1)",
    ]) {
      const parts = partsWithLinks(text);
      expect(parts.every((p) => p.href === undefined)).toBe(true);
      expect(rebuild(parts)).toBe(text);
    }
    expect(hrefFromAddress("javascript:alert(1)")).toBeNull();
    expect(hrefFromAddress("data:text/html,oi")).toBeNull();
  });

  it("4. text without an address stays one unchanged piece", () => {
    const text = "Bom dia,\n  volto às 14h.\n\nObrigado!";
    expect(partsWithLinks(text)).toEqual([{ texto: text }]);
  });

  it("5a. sentence punctuation stays outside the link", () => {
    const parts = partsWithLinks("Veja https://x.com/a, depois (https://y.com/b).");
    expect(parts.filter((p) => p.href).map((p) => p.texto)).toEqual([
      "https://x.com/a",
      "https://y.com/b",
    ]);
    expect(rebuild(parts)).toBe("Veja https://x.com/a, depois (https://y.com/b).");
  });

  it("5b. opening parenthesis within an address is preserved", () => {
    const url = "https://pt.wikipedia.org/wiki/Foo_(bar)";
    expect(partsWithLinks(url)).toEqual([{ texto: url, href: url }]);
  });

  it("5c. email, file extensions and addresses attached to words remain text", () => {
    for (const text of [
      "manda para contato@empresa.com.br",
      "o anexo contrato.pdf está na pasta",
      "versão v1.2.3 publicada",
      "xhttps://x.com/a",
    ]) {
      expect(partsWithLinks(text).every((p) => p.href === undefined)).toBe(true);
    }
  });

  it("5d. known bare domain becomes a link; href never changes the text", () => {
    const parts = partsWithLinks("painel em loja.exemplo.com.br/pedido");
    expect(parts[1]).toEqual({
      texto: "loja.exemplo.com.br/pedido",
      href: "https://loja.exemplo.com.br/pedido",
    });
  });

  it("5e. http:// is accepted unchanged: the fix does not replace the written scheme", () => {
    expect(partsWithLinks("http://intranet.local/x")).toEqual([
      { texto: "http://intranet.local/x", href: "http://intranet.local/x" },
    ]);
  });
});
