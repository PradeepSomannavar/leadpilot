import { describe, expect, it } from "vitest";

import { IDIOMA_PADRAO, idiomaDelNavegador } from "@/lib/i18n/idiomas";

describe("idiomaDelNavegador", () => {
  it("variantes regionais do espanhol viram es", () => {
    expect(idiomaDelNavegador(["es-MX", "en", "en"])).toBe("en");
    expect(idiomaDelNavegador(["es-419"])).toBe("en");
  });

  it("mantém português do Brasil", () => {
    expect(idiomaDelNavegador(["en", "pt", "en"])).toBe("en");
  });

  it("usa o primeiro idioma servido na ordem do navegador", () => {
    expect(idiomaDelNavegador(["en-US", "es-AR"])).toBe("en");
    expect(idiomaDelNavegador(["fr-FR", "es-AR", "en-US"])).toBe("en");
  });

  it("cai no padrão sem idioma servido ou com lista vazia", () => {
    expect(idiomaDelNavegador(["fr-FR", "de"])).toBe(IDIOMA_PADRAO);
    expect(idiomaDelNavegador([])).toBe(IDIOMA_PADRAO);
  });
});
