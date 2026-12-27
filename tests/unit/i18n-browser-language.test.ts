import { describe, expect, it } from "vitest";

import { IDIOMA_PADRAO, browserLanguage } from "@/lib/i18n/idiomas";

describe("idiomaDelNavegador", () => {
  it("variantes regionais do espanhol viram es", () => {
    expect(browserLanguage(["es-MX", "en", "en"])).toBe("en");
    expect(browserLanguage(["es-419"])).toBe("en");
  });

  it("mantém português do Brasil", () => {
    expect(browserLanguage(["en", "pt", "en"])).toBe("en");
  });

  it("usa o primeiro idioma servido na ordem do navegador", () => {
    expect(browserLanguage(["en-US", "es-AR"])).toBe("en");
    expect(browserLanguage(["fr-FR", "es-AR", "en-US"])).toBe("en");
  });

  it("cai no padrão sem idioma servido ou com lista vazia", () => {
    expect(browserLanguage(["fr-FR", "de"])).toBe(IDIOMA_PADRAO);
    expect(browserLanguage([])).toBe(IDIOMA_PADRAO);
  });
});
