
export function limiteDaReceita(params: {
  buscaLimite: number | undefined;
  tetoDeItens: number;
  maxRows: number | undefined;
  termos: unknown[] | undefined;
}): { limiteItens: number; limiteMax: number } {
  const limitItems = Math.min(params.buscaLimite ?? params.tetoDeItens, params.tetoDeItens);
  const limitMax = Math.min(
    params.maxRows ?? 200,
    limitItems * (Array.isArray(params.termos) ? params.termos.length : 1),
  );
  return { limiteItens: limitItems, limiteMax: limitMax };
}
