import type { QueryClient } from "@tanstack/react-query";

/** A RECARGA QUE O REALTIME PEDE, AGRUPADA — e sem cancelar a busca em voo. */
const JANELA_MS = 150;
const agendadas = new WeakMap<QueryClient, ReturnType<typeof setTimeout>>();

export function agendarRecargaDasConversas(qc: QueryClient): void {
  if (agendadas.has(qc)) return;
  agendadas.set(qc, setTimeout(() => descarregar(qc), JANELA_MS));
}

function descarregar(qc: QueryClient): void {
  // ponytail: espera por polling na janela; sem teto — uma busca que nunca
  // termina adia a recarga até ela falhar, que é o que o cancelamento fazia pior.
  if (qc.isFetching({ queryKey: ["conversations"] }) > 0) {
    agendadas.set(qc, setTimeout(() => descarregar(qc), JANELA_MS));
    return;
  }
  agendadas.delete(qc);
  void qc.invalidateQueries({ queryKey: ["conversations"] });
  void qc.invalidateQueries({ queryKey: ["conversation"] });
}
