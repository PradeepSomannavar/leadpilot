
export const EXTENSION_OPERATION_KINDS = [
  "catalog_admission",
  "install",
  "update",
  "revert",
  "removal",
  "configure",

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

export function isOperationType(valor: unknown): valor is ExtensionOperationKind {
  return (EXTENSION_OPERATION_KINDS as readonly unknown[]).includes(valor);
}

export function isOperationStatus(valor: unknown): valor is ExtensionOperationStatus {
  return (EXTENSION_OPERATION_STATUSES as readonly unknown[]).includes(valor);
}


export function isPlatformOperation(kind: ExtensionOperationKind): boolean {
  return kind !== "configure";
}
