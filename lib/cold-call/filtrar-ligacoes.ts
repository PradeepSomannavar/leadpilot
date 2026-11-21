/** A BUSCA DA LISTA DO COLD CALL — função pura, fora do componente (#4167). */
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

/** O mínimo que a busca enxerga do lead: o título do negócio e o telefone. */
export interface LigacaoBuscavel {
  titulo: string;
  telefone: string | null;
}

/** Filtra os leads pelo termo digitado, preservando a ordem recebida. */
export function filtrarLigacoes<T extends LigacaoBuscavel>(ligacoes: T[], busca: string): T[] {
  const termo = termoSemAcento(busca.trim());
  if (!termo) return ligacoes;
  return ligacoes.filter(
    (ligacao) =>
      termoSemAcento(ligacao.titulo).includes(termo) || (ligacao.telefone ?? "").includes(termo),
  );
}
