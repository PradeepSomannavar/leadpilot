/** A PORTA DE UMA ROTA QUE ACEITA TOKEN, MONTADA DO CAMINHO DA PASTA. */

/** Forma de UUID: o único segmento dinâmico que uma porta de token aceita sem declaração. */
export const FORMA_DE_UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * O caminho da pasta da rota, ou o mesmo caminho com a classe de cada segmento
 * que não é id e uma amostra válida dele (a amostra é o que a cerca usa para …
 */
export type ModeloDePorta =
  | string
  | { caminho: string; segmentos: Record<string, string>; amostras: Record<string, string> };

export function caminhoDoModelo(modelo: ModeloDePorta): string {
  return typeof modelo === "string" ? modelo : modelo.caminho;
}

const CLASSE_LARGA = /[/.*]|^\[\^\/\]\+$/;

function escapar(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
}

export function portaDeToken(modelo: ModeloDePorta): RegExp {
  const caminho = caminhoDoModelo(modelo);
  const segmentos = typeof modelo === "string" ? {} : modelo.segmentos;
  const amostras = typeof modelo === "string" ? {} : modelo.amostras;
  if (!caminho.startsWith("/api/v1/")) throw new Error(`port outside /api/v1: ${caminho}`);

  const nomes = new Set<string>();
  const partes = caminho
    .slice(1)
    .split("/")
    .map((parte) => {
      const dinamico = /^\[(.+)\]$/.exec(parte);
      if (!dinamico) return escapar(parte);
      const nome = dinamico[1] ?? "";
      if (nome.startsWith("...") || nome.startsWith("[")) throw new Error(`catch-all doesn't get an entry: ${caminho}`);
      nomes.add(nome);
      // Entre parênteses: uma classe com `|` não pode levar a âncora junto.
      return `(?:${segmentos[nome] ?? FORMA_DE_UUID})`;
    });

  for (const [nome, classe] of Object.entries(segmentos)) {
    if (!nomes.has(nome)) throw new Error(`segment ${nome} doesn't exist in ${caminho}`);
    if (CLASSE_LARGA.test(classe)) throw new Error(`class too broad: ${nome}`);
    const amostra = amostras[nome];
    if (amostra === undefined) throw new Error(`the sample for ${nome} is missing`);
    if (!new RegExp(`^(?:${classe})$`, "i").test(amostra)) {
      throw new Error(`sample ${amostra} doesn't fit the class of ${nome}`);
    }
  }
  for (const nome of Object.keys(amostras)) {
    if (!nomes.has(nome)) throw new Error(`segment ${nome} doesn't exist in ${caminho}`);
  }

  return new RegExp(`^\\/${partes.join("\\/")}$`, "i");
}
