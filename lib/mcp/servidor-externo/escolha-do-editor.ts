
import {
  type RemoteChoice,
  type RemoteMark,
  remoteChoices,
  readRemoteToolId,
  remoteToolId,
} from "./ids";


export function remoteToolMark(
  toolIds: readonly string[],
  name: string,
  serverId?: string,
): RemoteMark | null {
  for (const id of toolIds) {
    const choice = readRemoteToolId(id);
    if (choice && choice.nome === name && choice.servidorId === serverId) {
      return choice.leitura ? "leitura" : "escrita";
    }
  }
  return null;
}


export function selectRemoteTool(
  toolIds: readonly string[],
  name: string,
  brand: RemoteMark,
  serverId?: string,
): string[] {
  return [...deselectRemoteTool(toolIds, name, serverId), remoteToolId(name, brand, serverId)];
}


export function deselectRemoteTool(
  toolIds: readonly string[],
  name: string,
  serverId?: string,
): string[] {
  // `servidorId` ausente = o servidor da organização: as escolhas de servidores

  return toolIds.filter((id) => {
    const choice = readRemoteToolId(id);
    return choice === null || choice.nome !== name || choice.servidorId !== serverId;
  });
}


export function deselectServer(toolIds: readonly string[], serverId: string): string[] {
  return toolIds.filter((id) => readRemoteToolId(id)?.servidorId !== serverId);
}


export function orphanedRemoteTools(
  toolIds: readonly string[],
  advertised: readonly string[],
): RemoteChoice[] {
  const names = new Set(advertised);
  return remoteChoices(toolIds).filter((choice) => !names.has(choice.nome));
}


export function removeOrphanedRemoteTools(
  toolIds: readonly string[],
  advertised: readonly string[],
): string[] {
  const names = new Set(advertised);
  return toolIds.filter((id) => {
    const choice = readRemoteToolId(id);
    // Só o servidor da organização: a órfã de um servidor do agente é medida

    return choice === null || choice.servidorId !== undefined || names.has(choice.nome);
  });
}
