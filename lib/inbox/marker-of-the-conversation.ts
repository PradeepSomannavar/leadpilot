


export function singleValueArrayForOr(value: string): string {
  const escape = (t: string) => t.replace(/[\\"]/g, (c) => `\\${c}`);
  return `"${escape(`{"${escape(value)}"}`)}"`;
}


export function valueListForOr(values: readonly string[]): string {
  const escape = (t: string) => t.replace(/[\\"]/g, (c) => `\\${c}`);
  const items = values.map((v) => `"${escape(v)}"`).join(",");
  return `"${escape(`{${items}}`)}"`;
}


export function markerPredicate(marker: string): string {
  const value = singleValueArrayForOr(marker);
  return `tags.cs.${value},tags_do_contato.cs.${value}`;
}


export function applyMarker<C extends { or: (filter: string) => C }>(
  query: C,
  marker: string | null | undefined,
): C {
  if (!marker) return query;
  return query.or(markerPredicate(marker));
}




export const LABEL_MODES = ["e", "ou"] as const;

export type LabelMode = (typeof LABEL_MODES)[number];


export const MAX_FILTER_LABELS = 20;


export function labelMode(raw: string | null | undefined): LabelMode | undefined {
  if (raw == null) return undefined;
  return (LABEL_MODES as readonly string[]).includes(raw)
    ? (raw as LabelMode)
    : undefined;
}


export function selectedMarkers(raw: readonly (string | null | undefined)[]): string[] {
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


export function singleMarkerPredicate(marker: string): string {
  return markerPredicate(marker);
}


export function multipleLabelPredicate(
  markers: readonly string[],
  mode: LabelMode = "e",
): string {
  if (markers.length === 0) return "";
  if (markers.length === 1) return singleMarkerPredicate(markers[0]!);
  const operator = mode === "ou" ? "ov" : "cs";
  const value = valueListForOr(markers);
  return `tags.${operator}.${value},tags_do_contato.${operator}.${value}`;
}


export function applyMarkers<C extends { or: (filter: string) => C }>(
  query: C,
  markers: readonly string[] | string | null | undefined,
  mode: LabelMode = "e",
): C {


  const list = selectedMarkers(
    typeof markers === "string" ? [markers] : (markers ?? []),
  );
  if (list.length === 0) return query;
  if (list.length === 1) return applyMarker(query, list[0]);
  return query.or(multipleLabelPredicate(list, mode));
}
