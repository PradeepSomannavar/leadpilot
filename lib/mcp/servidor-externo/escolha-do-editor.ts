/**
 * A ESCOLHA das ferramentas do servidor MCP externo no EDITOR do agente
 * (#2147, item 6 — a metade de cima;
 */
import {
  type EscolhaRemota,
  type MarcaRemota,
  escolhasRemotas,
  lerToolIdRemoto,
  toolIdRemoto,
} from "./ids";

/**
 * A escolha que já está gravada para esta ferramenta, ou `null` se ela não está
 * marcada.
 */
export function marcaDaRemota(
  toolIds: readonly string[],
  nome: string,
  servidorId?: string,
): MarcaRemota | null {
  for (const id of toolIds) {
    const escolha = lerToolIdRemoto(id);
    if (escolha && escolha.nome === nome && escolha.servidorId === servidorId) {
      return escolha.leitura ? "leitura" : "escrita";
    }
  }
  return null;
}

/**
 * Marca a ferramenta com a marca dada — marcando pela primeira vez ou TROCANDO
 * a marca de uma já marcada.
 */
export function marcarRemota(
  toolIds: readonly string[],
  nome: string,
  marca: MarcaRemota,
  servidorId?: string,
): string[] {
  return [...desmarcarRemota(toolIds, nome, servidorId), toolIdRemoto(nome, marca, servidorId)];
}

/** Desmarca UMA ferramenta remota — e só ela. */
export function desmarcarRemota(
  toolIds: readonly string[],
  nome: string,
  servidorId?: string,
): string[] {
  // `servidorId` ausente = o servidor da organização: as escolhas de servidores
  // do agente com o mesmo nome são de OUTRO servidor e ficam.
  return toolIds.filter((id) => {
    const escolha = lerToolIdRemoto(id);
    return escolha === null || escolha.nome !== nome || escolha.servidorId !== servidorId;
  });
}

/** Tira TODAS as escolhas de um servidor do agente (o servidor foi removido). */
export function desmarcarServidor(toolIds: readonly string[], servidorId: string): string[] {
  return toolIds.filter((id) => lerToolIdRemoto(id)?.servidorId !== servidorId);
}

/** As escolhas SALVAS que o servidor não anuncia mais. */
export function remotasOrfas(
  toolIds: readonly string[],
  anunciadas: readonly string[],
): EscolhaRemota[] {
  const nomes = new Set(anunciadas);
  return escolhasRemotas(toolIds).filter((escolha) => !nomes.has(escolha.nome));
}

/** Remove as órfãs — as demais escolhas e o catálogo compilado ficam. */
export function removerRemotasOrfas(
  toolIds: readonly string[],
  anunciadas: readonly string[],
): string[] {
  const nomes = new Set(anunciadas);
  return toolIds.filter((id) => {
    const escolha = lerToolIdRemoto(id);
    // Só o servidor da organização: a órfã de um servidor do agente é medida
    // contra o que AQUELE servidor anuncia, e não contra este.
    return escolha === null || escolha.servidorId !== undefined || nomes.has(escolha.nome);
  });
}
