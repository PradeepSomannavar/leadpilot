


export function arrayDeUmValorParaOr(value: string): string {
  const escape = (t: string) => t.replace(/[\\"]/g, (c) => `\\${c}`);
  return `"${escape(`{"${escape(value)}"}`)}"`;
}


export function listaDeValoresParaOr(values: readonly string[]): string {
  const escape = (t: string) => t.replace(/[\\"]/g, (c) => `\\${c}`);
  const items = values.map((v) => `"${escape(v)}"`).join(",");
  return `"${escape(`{${items}}`)}"`;
}


export function predicadoDoMarcador(marker: string): string {
  const value = arrayDeUmValorParaOr(marker);
  return `tags.cs.${value},tags_do_contato.cs.${value}`;
}


export function aplicarMarcador<C extends { or: (filter: string) => C }>(
  query: C,
  marker: string | null | undefined,
): C {
  if (!marker) return query;
  return query.or(predicadoDoMarcador(marker));
}




export const MODOS_DE_ETIQUETA = ["e", "ou"] as const;

export type ModoDeEtiqueta = (typeof MODOS_DE_ETIQUETA)[number];


export const MAXIMO_DE_ETIQUETAS_NO_FILTRO = 20;


export function modoDeEtiqueta(raw: string | null | undefined): ModoDeEtiqueta | undefined {
  if (raw == null) return undefined;
  return (MODOS_DE_ETIQUETA as readonly string[]).includes(raw)
    ? (raw as ModoDeEtiqueta)
    : undefined;
}


export function marcadoresEscolhidos(raw: readonly (string | null | undefined)[]): string[] {
  const seenItems = new Set<string>();
  const output: string[] = [];
  for (const rawLocal of raw) {
    const marker = rawLocal?.trim();
    if (!marker || seenItems.has(marker)) continue;
    seenItems.add(marker);
    output.push(marker);
  }
  return output;
}


export function predicadoDeUmMarcador(marker: string): string {
  return predicadoDoMarcador(marker);
}


export function predicadoDeVariasEtiquetas(
  markers: readonly string[],
  mode: ModoDeEtiqueta = "e",
): string {
  if (markers.length === 0) return "";
  if (markers.length === 1) return predicadoDeUmMarcador(markers[0]!);
  const operator = mode === "ou" ? "ov" : "cs";
  const value = listaDeValoresParaOr(markers);
  return `tags.${operator}.${value},tags_do_contato.${operator}.${value}`;
}


export function aplicarMarcadores<C extends { or: (filter: string) => C }>(
  query: C,
  markers: readonly string[] | string | null | undefined,
  mode: ModoDeEtiqueta = "e",
): C {


  const list = marcadoresEscolhidos(
    typeof markers === "string" ? [markers] : (markers ?? []),
  );
  if (list.length === 0) return query;
  if (list.length === 1) return aplicarMarcador(query, list[0]);
  return query.or(predicadoDeVariasEtiquetas(list, mode));
}
