import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { REGISTRO_DE_IDIOMAS } from "@/lib/i18n/registro";

const PATH = join(__dirname, "..", "..", "lib", "i18n", "traducoes", "en.json");
const CATALOG = JSON.parse(readFileSync(PATH, "utf8")) as Record<string, string>;

const LETTER_DO_PORTUGUESE = /[ãõçáéíóúâêôà]/i;
const words = (text: string) => text.split(/[^\p{L}]+/u).filter(Boolean);

const NAMES_OWN_WITH_ACCENT = new Set([
  "São",
  "Belém",
  "Pará",
  "Cuiabá",
  "Brasília",
  "Bogotá",
  "Asunción",
  "María",
]);

const WORDS_DO_PORTUGUESE = new Set(
  (
    "para uma pelo pela seu sua seus suas isso este esta quando ainda agora aqui quem pode mais muito " +
    "nenhum nenhuma salvar enviar editar excluir mensagem mensagens contato contatos conversa conversas " +
    "cliente clientes equipe empresa empresas tela funil etapa"
  ).split(" "),
);

const DATA_RECORDED_IN_PORTUGUESE = ["Cliente Anonimizado #N", 'de: "nós"'];

const MARCADOR = /\{\{[^{}]*\}\}|\{[A-Za-z_][A-Za-z0-9_.]*\}/g;


function surplusOfPortuguese(value: string): string[] {
  const withoutData = DATA_RECORDED_IN_PORTUGUESE.reduce((text, data) => text.split(data).join(" "), value).replace(
    MARCADOR,
    " ",
  );
  return words(withoutData).filter(
    (word) =>
      (LETTER_DO_PORTUGUESE.test(word) && !NAMES_OWN_WITH_ACCENT.has(word)) ||
      WORDS_DO_PORTUGUESE.has(word.toLowerCase()),
  );
}

describe("the catalog in English", () => {
  it("is from a registered language", () => {
    expect(REGISTRO_DE_IDIOMAS.map((idioma) => idioma.codigo)).toContain("en");
  });

  it("the ruler sees — the green below is not emptiness", () => {
    expect(Object.keys(CATALOG).length).toBeGreaterThan(0);

    expect(surplusOfPortuguese("Save alterações")).toEqual(["alterações"]);

    expect(surplusOfPortuguese("Configurações da organização")).toEqual(["Configurações", "organização"]);

    expect(surplusOfPortuguese("Salvar assinatura")).toEqual(["Salvar"]);

    expect(surplusOfPortuguese("São Paulo (Brazil)")).toEqual([]);
    expect(surplusOfPortuguese('The name becomes "Cliente Anonimizado #N".')).toEqual([]);
  });

  it("no translation carries the word in Portuguese", () => {
    const sobras = Object.entries(CATALOG)
      .map(([key, value]) => ({ chave: key, sobra: surplusOfPortuguese(value) }))
      .filter(({ sobra: surplus }) => surplus.length > 0)
      .map(({ chave: key, sobra: surplus }) => `${JSON.stringify(key)} → ${surplus.join(", ")}`);
    expect(
      sobras,
      `${sobras.length} tradução(ões) com palavra em português. Traduza; se for nome próprio, ` +
        "acrescente-o a NOMES_PROPRIOS_COM_ACENTO neste arquivo.",
    ).toEqual([]);
  });

  it("'há {tempo}' puts the marker after the duration, as English requires", () => {

    expect(CATALOG["há {tempo}"]?.replace("{tempo}", "3 days")).toBe("3 days ago");
  });
});
