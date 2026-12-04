


const PREFIX_OF_BOARD = "/app/pipelines/";


export function hrefDaPaginaDoNegocio(
  leadId: string,
  pathname: string,
  search: string | URLSearchParams,
): string {
  const params = new URLSearchParams(
    typeof search === "string" ? search : search.toString(),
  );
  params.delete("lead");
  const qs = params.toString();
  const source = qs ? `${pathname}?${qs}` : pathname;


  return `/app/leads/${encodeURIComponent(leadId)}/pagina?voltar=${encodeURIComponent(source)}`;
}


export function hrefDeVoltar(
  returnLocal: string | null | undefined,
  pipelineId: string,
): string {
  if (
    returnLocal &&
    returnLocal.startsWith(PREFIX_OF_BOARD) &&
    !returnLocal.startsWith("//") &&
    !returnLocal.includes("..")
  ) {
    return returnLocal;
  }
  return `/app/pipelines/${pipelineId}`;
}
