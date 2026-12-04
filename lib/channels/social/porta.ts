import type { ProviderDeMensagem } from "../types";
import { redeSocial, SOCIAL_PROVIDER, type PortaSocialId } from "./catalog";

export type ExigenciaDaPorta = "conta_autorizada" | "credencial_da_conta";

export interface PortaSocial {
  id: PortaSocialId;
  rotulo: string;
  providerNoBanco: ProviderDeMensagem | null;
  exige: readonly ExigenciaDaPorta[];
  implementada: boolean;
}

export const PORTAS_SOCIAIS: Record<PortaSocialId, PortaSocial> = {
  direta: {
    id: "direta",
    rotulo: "direct connection",
    providerNoBanco: null,
    exige: ["conta_autorizada", "credencial_da_conta"],
    implementada: false,
  },
  intermediada: {
    id: "intermediada",
    rotulo: "partner connection",
    providerNoBanco: SOCIAL_PROVIDER,
    exige: ["credencial_da_conta"],
    implementada: true,
  },
};

export interface CredencialDaPorta {
  conta: string | null;
  token: string | null;
}

export function portasDaRede(platform: string): readonly PortaSocial[] {
  const network = redeSocial(platform);
  if (!network) throw new Error(`rede_social_desconhecida: ${platform}`);
  const ids: readonly PortaSocialId[] = network.portas;
  return ids.map((id) => PORTAS_SOCIAIS[id]);
}

export function portaDaRede(platformLocal: string, entry?: PortaSocialId): PortaSocial {
  const entryPoints = portasDaRede(platformLocal);
  if (!entry) return entryPoints[0]!;
  const found = entryPoints.find((p) => p.id === entry);
  if (!found) throw new Error(`porta_nao_declarada: ${platformLocal}/${entry}`);
  return found;
}

export function portaDisponivel(platformLocal2: string): PortaSocial | null {
  return portasDaRede(platformLocal2).find((p) => p.implementada) ?? null;
}

export function exigenciasEmFalta(
  entryLocal: PortaSocial,
  credential: CredencialDaPorta | null,
): readonly ExigenciaDaPorta[] {
  const has: Record<ExigenciaDaPorta, boolean> = {
    conta_autorizada: Boolean(credential?.conta?.trim()),
    credencial_da_conta: Boolean(credential?.token?.trim()),
  };
  return entryLocal.exige.filter((requirement) => !has[requirement]);
}
