
const reads = new WeakSet<object>();

export function markRemoteRead<T extends object>(tool: T): T {
  reads.add(tool);
  return tool;
}

export function isRemoteRead(tool: unknown): boolean {
  return typeof tool === "object" && tool !== null && reads.has(tool);
}
