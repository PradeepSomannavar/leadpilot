import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { REGISTRO_DE_IDIOMAS } from "@/lib/i18n/registro";

const CAMINHO = join(__dirname, "..", "..", "lib", "i18n", "traducoes", "en.json");
const CATALOGO = JSON.parse(readFileSync(CAMINHO, "utf8")) as Record<string, string>;

const LETRA_DO_PORTUGUES = /[ãõçáéíóúâêôà]/i;
const palavras = (texto: string) => texto.split(/[^\p{L}]+/u).filter(Boolean);

const NOMES_PROPRIOS_COM_ACENTO = new Set([
  "São", // São Paulo
  "Belém",
  "Pará",
  "Cuiabá",
  "Brasília",
  "Bogotá",
  "Asunción", // capital do Paraguai: o inglês usa a grafia espanhola
  "María", // nome de exemplo num placeholder
]);

const PALAVRAS_DO_PORTUGUES = new Set(
  (
    "para uma pelo pela seu sua seus suas isso este esta quando ainda agora aqui quem pode mais muito " +
    "nenhum nenhuma salvar enviar editar excluir mensagem mensagens contato contatos conversa conversas " +
    "cliente clientes equipe empresa empresas tela funil etapa"
  ).split(" "),
);

const DADO_GRAVADO_EM_PORTUGUES = ["Cliente Anonimizado #N", 'de: "nós"'];

const MARCADOR = /\{\{[^{}]*\}\}|\{[A-Za-z_][A-Za-z0-9_.]*\}/g;

/** As palavras em português que a tradução carrega sem serem nome próprio nem dado citado. */
function sobraDePortugues(valor: string): string[] {
  const semDado = DADO_GRAVADO_EM_PORTUGUES.reduce((texto, dado) => texto.split(dado).join(" "), valor).replace(
    MARCADOR,
    " ",
  );
  return palavras(semDado).filter(
    (palavra) =>
      (LETRA_DO_PORTUGUES.test(palavra) && !NOMES_PROPRIOS_COM_ACENTO.has(palavra)) ||
      PALAVRAS_DO_PORTUGUES.has(palavra.toLowerCase()),
  );
}

describe("o catálogo em inglês", () => {
  it("é de um idioma registrado", () => {
    expect(REGISTRO_DE_IDIOMAS.map((idioma) => idioma.codigo)).toContain("en");
  });

  it("a régua enxerga — o verde abaixo não é vacuidade", () => {
    expect(Object.keys(CATALOGO).length).toBeGreaterThan(0);
    // Palavra portuguesa esquecida no meio da frase, mesmo copiada da chave.
    expect(sobraDePortugues("Save alterações")).toEqual(["alterações"]);
    // Frase colada sem tradução, começando por maiúscula.
    expect(sobraDePortugues("Configurações da organização")).toEqual(["Configurações", "organização"]);
    // Português sem acento.
    expect(sobraDePortugues("Salvar assinatura")).toEqual(["Salvar"]);
    // Nome próprio e dado citado passam.
    expect(sobraDePortugues("São Paulo (Brazil)")).toEqual([]);
    expect(sobraDePortugues('The name becomes "Cliente Anonimizado #N".')).toEqual([]);
  });

  it("nenhuma tradução carrega palavra em português", () => {
    const sobras = Object.entries(CATALOGO)
      .map(([chave, valor]) => ({ chave, sobra: sobraDePortugues(valor) }))
      .filter(({ sobra }) => sobra.length > 0)
      .map(({ chave, sobra }) => `${JSON.stringify(chave)} → ${sobra.join(", ")}`);
    expect(
      sobras,
      `${sobras.length} tradução(ões) com palavra em português. Traduza; se for nome próprio, ` +
        "acrescente-o a NOMES_PROPRIOS_COM_ACENTO neste arquivo.",
    ).toEqual([]);
  });

  it("'há {tempo}' põe o marcador depois da duração, como o inglês pede", () => {
    // É a razão de a frase ter virado uma chave com lacuna: "3 days ago", nunca "ago 3 days".
    expect(CATALOGO["há {tempo}"]?.replace("{tempo}", "3 days")).toBe("3 days ago");
  });
});
