import { describe, expect, it } from "vitest";

import { fonteDoFeedNaTela, urlMascarada } from "@/lib/catalogo/fonte-do-feed";

const ROW = {
  url: "https://usuario:senha@loja.com.br:8443/api/estoque.json?token=SEGREDO123",
  formato: "json",
  ultima_leitura_em: null,
  ultimo_resumo: null,
  falhas_seguidas: 0,
  ultimo_erro: null,
};
const formatDate = (iso: string) => iso;

describe("feed URL on screen", () => {
  it("below manager: host only, without token, path or credentials", () => {
    const screen = fonteDoFeedNaTela(ROW, { podeVerUrl: false, formatarData: formatDate });

    expect(screen.url).toBe("loja.com.br:8443/…");
    expect(screen.url).not.toContain("SEGREDO123");
    expect(screen.url).not.toContain("senha");
    expect(screen.url).not.toContain("estoque");
  });

  it("control: manager+ sees the complete URL because they edit it", () => {
    expect(fonteDoFeedNaTela(ROW, { podeVerUrl: true, formatarData: formatDate }).url).toBe(ROW.url);
  });

  it("unreadable URLs become ellipses, never raw text", () => {
    expect(urlMascarada("não é url ?token=x")).toBe("…");
  });
});
