/** OS DOIS ENDEREÇOS DA PÁGINA DO NEGÓCIO (#4151). */

/** O prefixo da tela do quadro — a ÚNICA origem aceita para o "voltar". */
const PREFIXO_DO_QUADRO = "/app/pipelines/";

/** O endereço da página inteira do negócio, com o quadro de origem guardado. */
export function hrefDaPaginaDoNegocio(
  leadId: string,
  pathname: string,
  busca: string | URLSearchParams,
): string {
  const params = new URLSearchParams(
    typeof busca === "string" ? busca : busca.toString(),
  );
  params.delete("lead");
  const qs = params.toString();
  const origem = qs ? `${pathname}?${qs}` : pathname;
  // `/pagina`, e não `/app/leads/<id>` puro: o endereço puro é o link estável
  // que tarefas, agenda, captação e avisos já usam, e ele continua abrindo o …
  return `/app/leads/${encodeURIComponent(leadId)}/pagina?voltar=${encodeURIComponent(origem)}`;
}

/**
 * O endereço do "Voltar": a origem quando ela é a tela do quadro, e o quadro
 * DESTE negócio quando não é.
 */
export function hrefDeVoltar(
  voltar: string | null | undefined,
  pipelineId: string,
): string {
  if (
    voltar &&
    voltar.startsWith(PREFIXO_DO_QUADRO) &&
    !voltar.startsWith("//") &&
    !voltar.includes("..")
  ) {
    return voltar;
  }
  return `/app/pipelines/${pipelineId}`;
}
