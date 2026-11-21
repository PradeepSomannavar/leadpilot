import { describe, expect, it } from "vitest";

import { arquivoDeFluxoSchema, problemasDoArquivo, zodNoIdioma } from "@/lib/followup/portabilidade";
import { IDIOMAS } from "@/lib/i18n/idiomas";

const ARQUIVO_DE_OUTRO_FORMATO = { format: "outro", version: 1, flow: {} };

/** As palavras das mensagens genéricas do Zod sem locale (inglês). */
const PALAVRA_EM_INGLES = /\b(Invalid|expected|received)\b/;

describe("importar fluxo: os problemas saem no idioma de quem lê", () => {
  it.each(IDIOMAS)("%s tem locale do Zod, e nenhuma linha fica em inglês", (idioma) => {
    const r = arquivoDeFluxoSchema.safeParse(ARQUIVO_DE_OUTRO_FORMATO, zodNoIdioma(idioma));
    expect(r.success).toBe(false);
    if (!r.success) {
      const problemas = problemasDoArquivo(r.error);
      expect(problemas.length).toBeGreaterThan(0);
      // Em inglês, a mensagem genérica do Zod em inglês é a certa.
      if (idioma !== "en") expect(problemas.filter((linha) => PALAVRA_EM_INGLES.test(linha))).toEqual([]);
    }
  });
});
