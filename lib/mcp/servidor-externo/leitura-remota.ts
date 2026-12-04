
const reads = new WeakSet<object>();

export function marcarLeituraRemota<T extends object>(tool: T): T {
  reads.add(tool);
  return tool;
}

export function ehLeituraRemota(tool: unknown): boolean {
  return typeof tool === "object" && tool !== null && reads.has(tool);
}
