
const BATCH_SUFFIX = ":batch";

export function isBatchVariant(modelId: string | null | undefined): boolean {
  return typeof modelId === "string" && modelId.trim().toLowerCase().endsWith(BATCH_SUFFIX);
}
