/** Filtra as opções de um popover de multiseleção do painel de auditoria. */
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

/** Devolve as opções cujo rótulo contém o termo, preservando a ordem recebida. */
export function filtrarOpcoes<T extends { label: string }>(
  opcoes: T[],
  busca: string,
): T[] {
  const termo = termoSemAcento(busca.trim());
  if (!termo) return opcoes;
  return opcoes.filter((opcao) => termoSemAcento(opcao.label).includes(termo));
}
