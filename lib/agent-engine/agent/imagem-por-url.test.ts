import { describe, expect, it } from "vitest";

import { criarProcedenciaDeImagens, descreverSemQuery, formatoDeImagemPorUrl } from "./imagem-por-url";

describe("formatoDeImagemPorUrl — format only, without network", () => {
  it.each([
    ["jpg", "https://exemplo.test/a/b.jpg", "image/jpeg"],
    ["jpeg", "https://exemplo.test/a/b.JPEG", "image/jpeg"],
    ["png", "https://exemplo.test/a/b.png", "image/png"],
    ["webp", "https://exemplo.test/a/b.webp", "image/webp"],
  ])("accepts %s and sets MIME", (_name, url, mime) => {
    const r = formatoDeImagemPorUrl(url);
    expect(r.ok).toBe(true);
    expect(r.ok && r.mime).toBe(mime);
  });

  it("extension uses the PATH, ignoring query strings", () => {
    expect(formatoDeImagemPorUrl("https://exemplo.test/x.jpg?ext=.gif&token=t").ok).toBe(true);
    expect(formatoDeImagemPorUrl("https://exemplo.test/x.gif?ext=.jpg")).toEqual({
      ok: false,
      motivo: "extensao_nao_aceita",
    });
  });

  it.each([
    ["gif (fora da lista desta fatia)", "https://exemplo.test/x.gif"],
    ["php", "https://exemplo.test/x.php"],
    ["sem extensão", "https://exemplo.test/foto"],
    ["extensão que é nome de propriedade de objeto", "https://exemplo.test/x.constructor"],
  ])("rejects %s", (_nameLocal, url) => {
    expect(formatoDeImagemPorUrl(url)).toEqual({ ok: false, motivo: "extensao_nao_aceita" });
  });

  it("unparseable URLs return url_invalida", () => {
    expect(formatoDeImagemPorUrl("não é url")).toEqual({ ok: false, motivo: "url_invalida" });
  });
});

describe("descreverSemQuery — logged text omits queries, which may contain tokens", () => {
  it("retains host and path", () => {
    expect(descreverSemQuery("https://exemplo.test/a/x.jpg?token=segredo")).toBe("exemplo.test/a/x.jpg");
  });
  it("invalid URLs become markers, never raw text", () => {
    expect(descreverSemQuery("não é url token=segredo")).toBe("(invalid url)");
  });
});

describe("criarProcedenciaDeImagens — only addresses returned by a tool this turn count", () => {
  const URL_FROM_PHOTO = "https://exemplo.test/casas/1.jpg";

  it("accepts fields containing the entire address at any depth", () => {
    const provenance = criarProcedenciaDeImagens();
    provenance.registrar({ linhas: [{ foto: URL_FROM_PHOTO }] }, {});
    provenance.registrar({ linhas: [{ dados: { galeria: ["https://exemplo.test/casas/2.jpg?v=1"] } }] }, {});
    expect(provenance.viu(URL_FROM_PHOTO)).toBe(true);
    expect(provenance.viu("https://exemplo.test/casas/2.jpg?v=1")).toBe(true);
  });

  it("rejects addresses no tool returned, including similar ones", () => {
    const provenanceLocal = criarProcedenciaDeImagens();
    expect(provenanceLocal.viu(URL_FROM_PHOTO)).toBe(false);
    provenanceLocal.registrar({ foto: URL_FROM_PHOTO }, {});
    expect(provenanceLocal.viu("https://exemplo.test/casas/1.png")).toBe(false);
    expect(provenanceLocal.viu("https://exemplo.test/casas/1.jpg?x=1")).toBe(false);
  });

  it("addresses embedded in text do not count", () => {
    const provenanceLocal2 = criarProcedenciaDeImagens();
    provenanceLocal2.registrar({ linhas: [{ descricao: `A foto está em ${URL_FROM_PHOTO}.` }] }, {});
    provenanceLocal2.registrar({ linhas: [{ descricao: `A foto está em ${URL_FROM_PHOTO}` }] }, {});
    expect(provenanceLocal2.viu(URL_FROM_PHOTO)).toBe(false);
  });

  it("cells with multiple addresses authorize none of them", () => {
    const provenanceLocal3 = criarProcedenciaDeImagens();
    provenanceLocal3.registrar({ linhas: [{ fotos: `${URL_FROM_PHOTO},https://exemplo.test/casas/2.jpg` }] }, {});
    provenanceLocal3.registrar({ linhas: [{ fotos: `${URL_FROM_PHOTO}|https://exemplo.test/casas/2.jpg` }] }, {});
    expect(provenanceLocal3.viu(URL_FROM_PHOTO)).toBe(false);
    expect(provenanceLocal3.viu("https://exemplo.test/casas/2.jpg")).toBe(false);
  });

  it("addresses in call arguments do not count as tool-returned", () => {
    const provenanceLocal4 = criarProcedenciaDeImagens();
    provenanceLocal4.registrar({ filtros: [{ valor: URL_FROM_PHOTO }], linhas: [] }, { filtros: [{ valor: URL_FROM_PHOTO }] });
    expect(provenanceLocal4.viu(URL_FROM_PHOTO)).toBe(false);
  });

  it("each turn starts empty", () => {
    criarProcedenciaDeImagens().registrar({ foto: URL_FROM_PHOTO }, {});
    expect(criarProcedenciaDeImagens().viu(URL_FROM_PHOTO)).toBe(false);
  });
});
