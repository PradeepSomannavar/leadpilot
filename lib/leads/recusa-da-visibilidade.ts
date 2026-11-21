/** O banco recusou a escrita em `crm_leads` pela visibilidade do funil. */
export function ehRecusaDaVisibilidadeDoFunil(
  erro: { code?: string; message?: string } | null | undefined,
): boolean {
  return erro?.code === "42501" && (erro.message?.includes('"crm_leads"') ?? false);
}
