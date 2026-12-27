
export const DEFAULT_GRAPH_VERSION = "v22.0";

export function graphVersion(): string {
  const ofVariable = process.env.META_GRAPH_VERSION?.trim();
  return ofVariable ? ofVariable : DEFAULT_GRAPH_VERSION;
}
