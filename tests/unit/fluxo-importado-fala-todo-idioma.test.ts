import { describe, expect, it } from "vitest";

import { arquivoDeFluxoSchema, problemasDoArquivo, zodNoIdioma } from "@/lib/followup/portabilidade";
import { IDIOMAS } from "@/lib/i18n/idiomas";

const FILE_OF_OTHER_FORMATO = { format: "outro", version: 1, flow: {} };


const WORD_IN_ENGLISH = /\b(Invalid|expected|received)\b/;

describe("import flow: problems come out in the language of the reader", () => {
  it.each(IDIOMAS)("%s has Zod locale, and no lines are in English", (idioma) => {
    const r = arquivoDeFluxoSchema.safeParse(FILE_OF_OTHER_FORMATO, zodNoIdioma(idioma));
    expect(r.success).toBe(false);
    if (!r.success) {
      const problems = problemasDoArquivo(r.error);
      expect(problems.length).toBeGreaterThan(0);

      if (idioma !== "en") expect(problems.filter((row) => WORD_IN_ENGLISH.test(row))).toEqual([]);
    }
  });
});
