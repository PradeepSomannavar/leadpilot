/** O vocabulário dos recibos de extensão — a ÚNICA lista. */
export const EXTENSION_OPERATION_KINDS = [
  "catalog_admission",
  "install",
  "update",
  "revert",
  "removal",
  "configure",
  // Módulo opcional instalado na instância (ADR-0002, D3 — migration 0340). Recibo de plataforma.
  "module_install",
] as const;
export type ExtensionOperationKind = (typeof EXTENSION_OPERATION_KINDS)[number];

export const EXTENSION_OPERATION_STATUSES = [
  "preparing",
  "completed",
  "failed",
  "cancelled",
] as const;
export type ExtensionOperationStatus = (typeof EXTENSION_OPERATION_STATUSES)[number];

export function ehTipoDeOperacao(valor: unknown): valor is ExtensionOperationKind {
  return (EXTENSION_OPERATION_KINDS as readonly unknown[]).includes(valor);
}

export function ehEstadoDeOperacao(valor: unknown): valor is ExtensionOperationStatus {
  return (EXTENSION_OPERATION_STATUSES as readonly unknown[]).includes(valor);
}

/**
 * Espelho de `extension_operations_scope`: todo recibo é da plataforma (sem organização),
 * menos `configure`, que é da organização.
 */
export function ehOperacaoDaPlataforma(kind: ExtensionOperationKind): boolean {
  return kind !== "configure";
}
