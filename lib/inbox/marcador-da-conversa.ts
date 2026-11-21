/** O MARCADOR DA CONVERSA — uma régua só, para quem LISTA e para quem CONTA. */

/** `{valor}` como operando de `cs`/`ov` DENTRO de um `or=` do PostgREST. */
export function arrayDeUmValorParaOr(valor: string): string {
  const escapa = (t: string) => t.replace(/[\\"]/g, (c) => `\\${c}`);
  return `"${escapa(`{"${escapa(valor)}"}`)}"`;
}

/**
 * `{"a","b"}` como operando de `cs`/`ov` DENTRO de um `or=` — a MESMA gramática
 * de duas camadas de `arrayDeUmValorParaOr`, com a lista inteira num literal só.
 */
export function listaDeValoresParaOr(valores: readonly string[]): string {
  const escapa = (t: string) => t.replace(/[\\"]/g, (c) => `\\${c}`);
  const itens = valores.map((v) => `"${escapa(v)}"`).join(",");
  return `"${escapa(`{${itens}}`)}"`;
}

/** O predicado do marcador: casa a caixa da CONVERSA **ou** a do CONTATO. */
export function predicadoDoMarcador(marcador: string): string {
  const valor = arrayDeUmValorParaOr(marcador);
  return `tags.cs.${valor},tags_do_contato.cs.${valor}`;
}

/** Aplica o marcador na consulta — a MESMA função para a lista e para a contagem. */
export function aplicarMarcador<C extends { or: (filtro: string) => C }>(
  consulta: C,
  marcador: string | null | undefined,
): C {
  if (!marcador) return consulta;
  return consulta.or(predicadoDoMarcador(marcador));
}

/** ═══ O FILTRO POR VÁRIAS ETIQUETAS, E COMO AS DUAS SEMÂNTICAS VIRARAM TEXTO ═══ */

/** Os dois modos, e só eles. `e` é o padrão: uma etiqueta só nunca muda de sentido. */
export const MODOS_DE_ETIQUETA = ["e", "ou"] as const;
/** Qual dos dois modos vale — `e` quando ninguém disse. */
export type ModoDeEtiqueta = (typeof MODOS_DE_ETIQUETA)[number];

/** Quantas etiquetas um filtro aceita. Teto GENEROSO de propósito: */
export const MAXIMO_DE_ETIQUETAS_NO_FILTRO = 20;

/**
 * Lê `modo` da URL sem explodir: valor FORA dos dois (`?modo=xou`) é `undefined`,
 * e quem chamou decide — no schema Zod, virar 422, porque uma resposta de 422 …
 */
export function modoDeEtiqueta(cru: string | null | undefined): ModoDeEtiqueta | undefined {
  if (cru == null) return undefined;
  return (MODOS_DE_ETIQUETA as readonly string[]).includes(cru)
    ? (cru as ModoDeEtiqueta)
    : undefined;
}

/** A lista de marcadores que o filtro escolheu, sem vazio e sem repetido. */
export function marcadoresEscolhidos(crus: readonly (string | null | undefined)[]): string[] {
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const cru of crus) {
    const marcador = cru?.trim();
    if (!marcador || vistos.has(marcador)) continue;
    vistos.add(marcador);
    saida.push(marcador);
  }
  return saida;
}

/**
 * O predicado de UMA etiqueta, no texto do `or=` — a MESMA forma que a função
 * singular acima produzia, e é por isso que o filtro de uma etiqueta não mudou …
 */
export function predicadoDeUmMarcador(marcador: string): string {
  return predicadoDoMarcador(marcador);
}

/** O predicado de VÁRIAS etiquetas nas DUAS caixas, no `or=` de sempre. */
export function predicadoDeVariasEtiquetas(
  marcadores: readonly string[],
  modo: ModoDeEtiqueta = "e",
): string {
  if (marcadores.length === 0) return "";
  if (marcadores.length === 1) return predicadoDeUmMarcador(marcadores[0]!);
  const operador = modo === "ou" ? "ov" : "cs";
  const valor = listaDeValoresParaOr(marcadores);
  return `tags.${operador}.${valor},tags_do_contato.${operador}.${valor}`;
}

/** Aplica o filtro de VÁRIAS etiquetas na consulta. */
export function aplicarMarcadores<C extends { or: (filtro: string) => C }>(
  consulta: C,
  marcadores: readonly string[] | string | null | undefined,
  modo: ModoDeEtiqueta = "e",
): C {
  // A string solitaria é embrulhada em LISTA de um — e é aqui que está o perigo
  // que o embrulho evita:
  const lista = marcadoresEscolhidos(
    typeof marcadores === "string" ? [marcadores] : (marcadores ?? []),
  );
  if (lista.length === 0) return consulta;
  if (lista.length === 1) return aplicarMarcador(consulta, lista[0]);
  return consulta.or(predicadoDeVariasEtiquetas(lista, modo));
}
