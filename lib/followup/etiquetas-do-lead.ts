/** AS ETIQUETAS DE UM LEAD PARA AS CONDIÇÕES DO FLUXO — as DUAS caixas, numa lista só. */
export function etiquetasDoLead(
  tagsDoNegocio: readonly string[] | null | undefined,
  tagsDoContato: readonly string[] | null | undefined,
): string[] {
  const vistas = new Set<string>();
  const etiquetas: string[] = [];
  for (const etiqueta of [...(tagsDoNegocio ?? []), ...(tagsDoContato ?? [])]) {
    // Linha de `text[]` chega bem formada do banco; a guarda é para o clone que
    // já viu `null` dentro do vetor e para o card sem contato (`undefined`).
    if (typeof etiqueta !== "string" || etiqueta === "") continue;
    if (vistas.has(etiqueta)) continue;
    vistas.add(etiqueta);
    etiquetas.push(etiqueta);
  }
  return etiquetas;
}
