import { describe, expect, it } from "vitest";

import {
  applyLinks,
  applyChangedLinks,
  linkKey,
  readLinks,
  linksToDisplay,
  normalizeLink,
  MAX_LINK_LENGTH,
  invalidTypes,
} from "./links-de-contato";

describe("normalizarLink — what becomes href", () => {
  it("adds https to address without scheme", () => {
    expect(normalizeLink("exemplo.com.br/loja")).toBe("https://exemplo.com.br/loja");
  });

  it("preserves full URL with query string", () => {
    expect(normalizeLink("https://maps.app.goo.gl/abc?g_st=ic")).toBe(
      "https://maps.app.goo.gl/abc?g_st=ic",
    );
  });

  it("also accepts http", () => {
    expect(normalizeLink("http://exemplo.com.br")).toBe("http://exemplo.com.br/");
  });

  it("⭐ rejects @usuario; @loja.exemplo does NOT become domain loja.exemplo", () => {
    expect(normalizeLink("@loja")).toBeNull();
    expect(normalizeLink("@loja.exemplo")).toBeNull();
    expect(normalizeLink("@")).toBeNull();
    expect(normalizeLink("@com espaço")).toBeNull();
  });

  it("⭐ rejects dangerous schemes: value becomes <a href>", () => {
    expect(normalizeLink("javascript:alert(1)")).toBeNull();
    expect(normalizeLink("JAVASCRIPT:alert(1)")).toBeNull();
    expect(normalizeLink("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(normalizeLink("ftp://exemplo.com/arquivo")).toBeNull();
    expect(normalizeLink("vbscript:msgbox(1)")).toBeNull();
    expect(normalizeLink("file:///etc/passwd")).toBeNull();
  });

  it("rejects non-address", () => {
    expect(normalizeLink("loja")).toBeNull();
    expect(normalizeLink("   ")).toBeNull();
    expect(normalizeLink(null)).toBeNull();
    expect(normalizeLink(undefined)).toBeNull();
  });

  it("rejects text above cap", () => {
    expect(normalizeLink(`https://exemplo.com/${"a".repeat(MAX_LINK_LENGTH)}`)).toBeNull();
  });
});

describe("lerLinks / linksParaExibir", () => {
  it("reads only filled string values from catalog keys", () => {
    const links = readLinks({
      link_instagram: "  instagram.com/loja  ",
      link_site: "",
      link_youtube: 42,
      link_desconhecido: "https://x.com",
      cor_favorita: "azul",
    });
    expect(links).toEqual({ instagram: "instagram.com/loja" });
  });

  it("⭐ displays only valid values in catalog order", () => {
    const items = linksToDisplay({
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
    expect(linkKey("bio")).toBe("link_bio");
    expect(
      linksToDisplay({
        link_site: "exemplo.com.br",
        link_bio: "paginadelinks.exemplo.com/loja",
        link_instagram: "instagram.com/loja",
      }),
    ).toEqual([
      { tipo: "instagram", href: "https://instagram.com/loja" },
      { tipo: "bio", href: "https://paginadelinks.exemplo.com/loja" },
      { tipo: "site", href: "https://exemplo.com.br/" },
    ]);

    expect(applyLinks({ link_bio: "antigo.exemplo.com" }, { bio: "" })).toEqual({});
  });

  it("accepts missing custom_fields", () => {
    expect(readLinks(null)).toEqual({});
    expect(linksToDisplay(undefined)).toEqual([]);
  });
});

describe("aplicarLinks — full object replaced by PATCH", () => {
  it("⭐ preserves non-link fields: PATCH replaces entire object", () => {
    const newValue = applyLinks(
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
    const newValue = applyLinks(
      { link_instagram: "antigo.exemplo.com", link_site: "exemplo.com.br" },
      { instagram: "   ", site: "exemplo.com.br" },
    );
    expect(newValue).toEqual({ link_site: "exemplo.com.br" });
    expect(linkKey("instagram") in newValue).toBe(false);
  });

  it("does not touch custom fields resembling links outside catalog", () => {
    const newValue = applyLinks({ link_do_fornecedor: "X-1" }, { site: "exemplo.com.br" });
    expect(newValue).toEqual({ link_do_fornecedor: "X-1", link_site: "exemplo.com.br" });
  });

  it("accepts missing custom_fields", () => {
    expect(applyLinks(null, { site: "exemplo.com.br" })).toEqual({ link_site: "exemplo.com.br" });
  });
});

describe("aplicarLinksAlterados — only the link the person changed", () => {
  it("⭐ editing one link does not delete link_* unreadable by screen", () => {
    const before = { link_site: 42, link_youtube: { de: "integração" }, convenio: "Unimed" };
    const newValue = applyChangedLinks(before, {}, { bio: "paginadelinks.exemplo.com/loja" });
    expect(newValue).toEqual({ ...before, link_bio: "paginadelinks.exemplo.com/loja" });
  });

  it("⭐ link stored by another person after read survives", () => {

    const reread = { link_site: "exemplo.com.br" };
    const newValue = applyChangedLinks(reread, {}, { instagram: "instagram.com/loja" });
    expect(newValue).toEqual({ link_site: "exemplo.com.br", link_instagram: "instagram.com/loja" });
  });

  it("clearing text deletes key", () => {
    const newValue = applyChangedLinks(
      { link_bio: "antigo.exemplo.com", convenio: "Unimed" },
      { bio: "antigo.exemplo.com" },
      { bio: "  " },
    );
    expect(newValue).toEqual({ convenio: "Unimed" });
  });

  it("nothing changed: returns unchanged object", () => {
    const before = { link_site: "exemplo.com.br", link_bio: 7 };
    expect(applyChangedLinks(before, { site: "exemplo.com.br" }, { site: " exemplo.com.br " })).toEqual(
      before,
    );
  });
});

describe("tiposInvalidos", () => {
  it("identifies populated values that do not become links", () => {
    expect(
      invalidTypes({
        instagram: "@loja",
        site: "loja",
        facebook: "javascript:x",
        youtube: "",
        outro: "exemplo.com.br",
      }),
    ).toEqual(["instagram", "site", "facebook"]);
  });

  it("empty is not invalid", () => {
    expect(invalidTypes({})).toEqual([]);
    expect(invalidTypes({ site: "  " })).toEqual([]);
  });
});
