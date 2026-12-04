import { describe, expect, it } from "vitest";

import {
  aplicarLinks,
  aplicarLinksAlterados,
  chaveDoLink,
  lerLinks,
  linksParaExibir,
  normalizarLink,
  TAMANHO_MAXIMO_DO_LINK,
  tiposInvalidos,
} from "./links-de-contato";

describe("normalizarLink — what becomes href", () => {
  it("adds https to address without scheme", () => {
    expect(normalizarLink("exemplo.com.br/loja")).toBe("https://exemplo.com.br/loja");
  });

  it("preserves full URL with query string", () => {
    expect(normalizarLink("https://maps.app.goo.gl/abc?g_st=ic")).toBe(
      "https://maps.app.goo.gl/abc?g_st=ic",
    );
  });

  it("also accepts http", () => {
    expect(normalizarLink("http://exemplo.com.br")).toBe("http://exemplo.com.br/");
  });

  it("⭐ rejects @usuario; @loja.exemplo does NOT become domain loja.exemplo", () => {
    expect(normalizarLink("@loja")).toBeNull();
    expect(normalizarLink("@loja.exemplo")).toBeNull();
    expect(normalizarLink("@")).toBeNull();
    expect(normalizarLink("@com espaço")).toBeNull();
  });

  it("⭐ rejects dangerous schemes: value becomes <a href>", () => {
    expect(normalizarLink("javascript:alert(1)")).toBeNull();
    expect(normalizarLink("JAVASCRIPT:alert(1)")).toBeNull();
    expect(normalizarLink("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(normalizarLink("ftp://exemplo.com/arquivo")).toBeNull();
    expect(normalizarLink("vbscript:msgbox(1)")).toBeNull();
    expect(normalizarLink("file:///etc/passwd")).toBeNull();
  });

  it("rejects non-address", () => {
    expect(normalizarLink("loja")).toBeNull();
    expect(normalizarLink("   ")).toBeNull();
    expect(normalizarLink(null)).toBeNull();
    expect(normalizarLink(undefined)).toBeNull();
  });

  it("rejects text above cap", () => {
    expect(normalizarLink(`https://exemplo.com/${"a".repeat(TAMANHO_MAXIMO_DO_LINK)}`)).toBeNull();
  });
});

describe("lerLinks / linksParaExibir", () => {
  it("reads only filled string values from catalog keys", () => {
    const links = lerLinks({
      link_instagram: "  instagram.com/loja  ",
      link_site: "",
      link_youtube: 42,
      link_desconhecido: "https://x.com",
      cor_favorita: "azul",
    });
    expect(links).toEqual({ instagram: "instagram.com/loja" });
  });

  it("⭐ displays only valid values in catalog order", () => {
    const items = linksParaExibir({
      link_site: "exemplo.com.br",
      link_instagram: "instagram.com/loja",
      link_facebook: "javascript:alert(1)",
      link_tiktok: "@loja",
    });
    expect(items).toEqual([
      { tipo: "instagram", href: "https://instagram.com/loja" },
      { tipo: "site", href: "https://exemplo.com.br/" },
    ]);
  });

  it("⭐ bio link is its own type (link_bio), immediately after Instagram", () => {
    expect(chaveDoLink("bio")).toBe("link_bio");
    expect(
      linksParaExibir({
        link_site: "exemplo.com.br",
        link_bio: "paginadelinks.exemplo.com/loja",
        link_instagram: "instagram.com/loja",
      }),
    ).toEqual([
      { tipo: "instagram", href: "https://instagram.com/loja" },
      { tipo: "bio", href: "https://paginadelinks.exemplo.com/loja" },
      { tipo: "site", href: "https://exemplo.com.br/" },
    ]);

    expect(aplicarLinks({ link_bio: "antigo.exemplo.com" }, { bio: "" })).toEqual({});
  });

  it("accepts missing custom_fields", () => {
    expect(lerLinks(null)).toEqual({});
    expect(linksParaExibir(undefined)).toEqual([]);
  });
});

describe("aplicarLinks — full object replaced by PATCH", () => {
  it("⭐ preserves non-link fields: PATCH replaces entire object", () => {
    const newValue = aplicarLinks(
      { cor_favorita: "azul", numero_de_filiais: 3, link_instagram: "antigo.exemplo.com" },
      { instagram: "novo.exemplo.com", site: "exemplo.com.br" },
    );
    expect(newValue).toEqual({
      cor_favorita: "azul",
      numero_de_filiais: 3,
      link_instagram: "novo.exemplo.com",
      link_site: "exemplo.com.br",
    });
  });

  it("empty value deletes key instead of storing empty string", () => {
    const newValue = aplicarLinks(
      { link_instagram: "antigo.exemplo.com", link_site: "exemplo.com.br" },
      { instagram: "   ", site: "exemplo.com.br" },
    );
    expect(newValue).toEqual({ link_site: "exemplo.com.br" });
    expect(chaveDoLink("instagram") in newValue).toBe(false);
  });

  it("does not touch custom fields resembling links outside catalog", () => {
    const newValue = aplicarLinks({ link_do_fornecedor: "X-1" }, { site: "exemplo.com.br" });
    expect(newValue).toEqual({ link_do_fornecedor: "X-1", link_site: "exemplo.com.br" });
  });

  it("accepts missing custom_fields", () => {
    expect(aplicarLinks(null, { site: "exemplo.com.br" })).toEqual({ link_site: "exemplo.com.br" });
  });
});

describe("aplicarLinksAlterados — only the link the person changed", () => {
  it("⭐ editing one link does not delete link_* unreadable by screen", () => {
    const before = { link_site: 42, link_youtube: { de: "integração" }, convenio: "Unimed" };
    const newValue = aplicarLinksAlterados(before, {}, { bio: "paginadelinks.exemplo.com/loja" });
    expect(newValue).toEqual({ ...before, link_bio: "paginadelinks.exemplo.com/loja" });
  });

  it("⭐ link stored by another person after read survives", () => {

    const reread = { link_site: "exemplo.com.br" };
    const newValue = aplicarLinksAlterados(reread, {}, { instagram: "instagram.com/loja" });
    expect(newValue).toEqual({ link_site: "exemplo.com.br", link_instagram: "instagram.com/loja" });
  });

  it("clearing text deletes key", () => {
    const newValue = aplicarLinksAlterados(
      { link_bio: "antigo.exemplo.com", convenio: "Unimed" },
      { bio: "antigo.exemplo.com" },
      { bio: "  " },
    );
    expect(newValue).toEqual({ convenio: "Unimed" });
  });

  it("nothing changed: returns unchanged object", () => {
    const before = { link_site: "exemplo.com.br", link_bio: 7 };
    expect(aplicarLinksAlterados(before, { site: "exemplo.com.br" }, { site: " exemplo.com.br " })).toEqual(
      before,
    );
  });
});

describe("tiposInvalidos", () => {
  it("identifies populated values that do not become links", () => {
    expect(
      tiposInvalidos({
        instagram: "@loja",
        site: "loja",
        facebook: "javascript:x",
        youtube: "",
        outro: "exemplo.com.br",
      }),
    ).toEqual(["instagram", "site", "facebook"]);
  });

  it("empty is not invalid", () => {
    expect(tiposInvalidos({})).toEqual([]);
    expect(tiposInvalidos({ site: "  " })).toEqual([]);
  });
});
