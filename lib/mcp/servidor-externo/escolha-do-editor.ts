
import {
  type EscolhaRemota,
  type MarcaRemota,
  escolhasRemotas,
  lerToolIdRemoto,
  toolIdRemoto,
} from "./ids";


export function marcaDaRemota(
  toolIds: readonly string[],
  name: string,
  serverId?: string,
): MarcaRemota | null {
  for (const id of toolIds) {
    const choice = lerToolIdRemoto(id);
    if (choice && choice.nome === name && choice.servidorId === serverId) {
      return choice.leitura ? "leitura" : "escrita";
    }
  }
  return null;
}


export function marcarRemota(
  toolIds: readonly string[],
  name: string,
  brand: MarcaRemota,
  serverId?: string,
): string[] {
  return [...desmarcarRemota(toolIds, name, serverId), toolIdRemoto(name, brand, serverId)];
}


export function desmarcarRemota(
  toolIds: readonly string[],
  name: string,
  serverId?: string,
): string[] {
  // `servidorId` ausente = o servidor da organização: as escolhas de servidores

  return toolIds.filter((id) => {
    const choice = lerToolIdRemoto(id);
    return choice === null || choice.nome !== name || choice.servidorId !== serverId;
  });
}


export function desmarcarServidor(toolIds: readonly string[], serverId: string): string[] {
  return toolIds.filter((id) => lerToolIdRemoto(id)?.servidorId !== serverId);
}


export function remotasOrfas(
  toolIds: readonly string[],
  advertised: readonly string[],
): EscolhaRemota[] {
  const names = new Set(advertised);
  return escolhasRemotas(toolIds).filter((choice) => !names.has(choice.nome));
}


export function removerRemotasOrfas(
  toolIds: readonly string[],
  advertised: readonly string[],
): string[] {
  const names = new Set(advertised);
  return toolIds.filter((id) => {
    const choice = lerToolIdRemoto(id);
    // Só o servidor da organização: a órfã de um servidor do agente é medida

    return choice === null || choice.servidorId !== undefined || names.has(choice.nome);
  });
}
