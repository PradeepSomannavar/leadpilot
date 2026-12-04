import type { ChannelAdapter, ChannelProvider, OutboundEnvelope, RecipientInput } from "../types";
import { redeSocial, type PortaSocialId } from "./catalog";
import {
  exigenciasEmFalta,
  portaDaRede,
  type CredencialDaPorta,
  type ExigenciaDaPorta,
  type PortaSocial,
} from "./porta";

const PHRASES_OF_REQUIREMENT: Record<ExigenciaDaPorta, string> = {
  conta_autorizada: "the account authorized on the platform",
  credencial_da_conta: "the account's credential (access token)",
};

function inList(items: readonly string[]): string {
  if (items.length === 1) return items[0]!;
  return `${items.slice(0, -1).join(", ")} e ${items.at(-1)!}`;
}

function labelOfNetwork(platform: string): string {
  return redeSocial(platform)?.label ?? platform;
}

export class PortaSemTransporteError extends Error {
  readonly plataforma: string;
  readonly porta: PortaSocialId;
  readonly motivo: "sem_provider_no_banco" | "sem_transporte_ligado";

  constructor(
    platformLocal: string,
    entry: PortaSocial,
    reason: "sem_provider_no_banco" | "sem_transporte_ligado",
  ) {
    super(
      reason === "sem_provider_no_banco"
        ? `${labelOfNetwork(platformLocal)}: the ${entry.rotulo} doesn't have a value in channel_sessions.provider yet, so there's no adapter to build on this port.`
        : `${labelOfNetwork(platformLocal)}: the ${entry.rotulo} has no transport connected at this point in the code.`,
    );
    this.name = "PortaSemTransporteError";
    this.plataforma = platformLocal;
    this.porta = entry.id;
    this.motivo = reason;
  }
}

export class PortaSemCredencialError extends Error {
  readonly plataforma: string;
  readonly porta: PortaSocialId;
  readonly falta: readonly ExigenciaDaPorta[];

  constructor(platformLocal2: string, entryLocal: PortaSocial, missing: readonly ExigenciaDaPorta[]) {
    const missingRequirement = inList(missing.map((requirement) => PHRASES_OF_REQUIREMENT[requirement]));
    super(
      `${labelOfNetwork(platformLocal2)}: ${missingRequirement} is missing to send through ${entryLocal.rotulo}. Reconnect the account in Social networks.`,
    );
    this.name = "PortaSemCredencialError";
    this.plataforma = platformLocal2;
    this.porta = entryLocal.id;
    this.falta = [...missing];
  }
}

export interface OpcoesDoAdaptadorDaPorta {
  plataforma: string;
  porta?: PortaSocialId;
  credencial: CredencialDaPorta | null;
  transporte?: ChannelAdapter | null;
}

export function adaptadorDaPorta({
  plataforma: platformLocal3,
  porta: entryLocal2,
  credencial: credential,
  transporte: transport = null,
}: OpcoesDoAdaptadorDaPorta): ChannelAdapter {
  const chosen = portaDaRede(platformLocal3, entryLocal2);
  const provider: ChannelProvider | null = chosen.providerNoBanco;
  if (!provider) {
    throw new PortaSemTransporteError(platformLocal3, chosen, "sem_provider_no_banco");
  }

  return {
    provider,

    codes: {
      notConfigured: "porta_sem_credencial",
      sendFailed: "porta_falhou",
      unknownError: "porta_desconhecida",
    },

    resolveRecipient(input: RecipientInput): string | null {
      if (input.isGroup) return null;
      return transport ? transport.resolveRecipient(input) : null;
    },

    isConfigured(): boolean {
      return true;
    },

    async send(envelope: OutboundEnvelope): Promise<{ externalId: string | null }> {
      const missingLocal = exigenciasEmFalta(chosen, credential);
      if (missingLocal.length > 0) throw new PortaSemCredencialError(platformLocal3, chosen, missingLocal);
      if (!transport) {
        throw new PortaSemTransporteError(platformLocal3, chosen, "sem_transporte_ligado");
      }
      return transport.send(envelope);
    },
  };
}
