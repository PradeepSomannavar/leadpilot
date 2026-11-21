/**
 * TETO DE ITENS de uma execução de receita — usado pela ferramenta do agente
 * (`crm_consultar_receita`) e pela pré-visualização da rota, para as duas …
 */
export function limiteDaReceita(params: {
  buscaLimite: number | undefined;
  tetoDeItens: number;
  maxRows: number | undefined;
  termos: unknown[] | undefined;
}): { limiteItens: number; limiteMax: number } {
  const limiteItens = Math.min(params.buscaLimite ?? params.tetoDeItens, params.tetoDeItens);
  const limiteMax = Math.min(
    params.maxRows ?? 200,
    limiteItens * (Array.isArray(params.termos) ? params.termos.length : 1),
  );
  return { limiteItens, limiteMax };
}
