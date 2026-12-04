import type { MessageProvider } from "../types";
import { socialNetwork, SOCIAL_PROVIDER, type SocialPortId } from "./catalog";

export type PortRequirement = "conta_autorizada" | "credencial_da_conta";

export interface SocialPort {
  id: SocialPortId;
  rotulo: string;
  providerNoBanco: MessageProvider | null;
  exige: readonly PortRequirement[];
  implementada: boolean;
}

export const SOCIAL_PORTS: Record<SocialPortId, SocialPort> = {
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

export interface PortCredential {
  conta: string | null;
  token: string | null;
}

export function networkPorts(platform: string): readonly SocialPort[] {
  const network = socialNetwork(platform);
  if (!network) throw new Error(`rede_social_desconhecida: ${platform}`);
  const ids: readonly SocialPortId[] = network.portas;
  return ids.map((id) => SOCIAL_PORTS[id]);
}

export function networkPort(platformLocal: string, entry?: SocialPortId): SocialPort {
  const entryPoints = networkPorts(platformLocal);
  if (!entry) return entryPoints[0]!;
  const found = entryPoints.find((p) => p.id === entry);
  if (!found) throw new Error(`porta_nao_declarada: ${platformLocal}/${entry}`);
  return found;
}

export function portAvailable(platformLocal2: string): SocialPort | null {
  return networkPorts(platformLocal2).find((p) => p.implementada) ?? null;
}

export function missingRequirements(
  entryLocal: SocialPort,
  credential: PortCredential | null,
): readonly PortRequirement[] {
  const has: Record<PortRequirement, boolean> = {
    conta_autorizada: Boolean(credential?.conta?.trim()),
    credencial_da_conta: Boolean(credential?.token?.trim()),
  };
  return entryLocal.exige.filter((requirement) => !has[requirement]);
}
