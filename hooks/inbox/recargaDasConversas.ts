import type { QueryClient } from "@tanstack/react-query";

const WINDOW_MS = 150;
const scheduled = new WeakMap<QueryClient, ReturnType<typeof setTimeout>>();

export function agendarRecargaDasConversas(qc: QueryClient): void {
  if (scheduled.has(qc)) return;
  scheduled.set(qc, setTimeout(() => unload(qc), WINDOW_MS));
}

function unload(qc: QueryClient): void {
  if (qc.isFetching({ queryKey: ["conversations"] }) > 0) {
    scheduled.set(qc, setTimeout(() => unload(qc), WINDOW_MS));
    return;
  }
  scheduled.delete(qc);
  void qc.invalidateQueries({ queryKey: ["conversations"] });
  void qc.invalidateQueries({ queryKey: ["conversation"] });
}
