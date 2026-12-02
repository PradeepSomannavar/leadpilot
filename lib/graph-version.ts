
export const VERSAO_PADRAO_DA_GRAPH = "v22.0";

export function graphVersion(): string {
  const ofVariable = process.env.META_GRAPH_VERSION?.trim();
  return ofVariable ? ofVariable : VERSAO_PADRAO_DA_GRAPH;
}
