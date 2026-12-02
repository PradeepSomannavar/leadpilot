import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

export interface LigacaoBuscavel {
  titulo: string;
  telefone: string | null;
}

export function filtrarLigacoes<T extends LigacaoBuscavel>(calls: T[], search: string): T[] {
  const term = termoSemAcento(search.trim());
  if (!term) return calls;
  return calls.filter(
    (call) =>
      termoSemAcento(call.titulo).includes(term) || (call.telefone ?? "").includes(term),
  );
}
