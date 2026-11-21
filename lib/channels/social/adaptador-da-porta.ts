/** O ADAPTER DE UMA PORTA SOCIAL — issue #1320. */
import type { ChannelAdapter, ChannelProvider, OutboundEnvelope, RecipientInput } from "../types";
import { redeSocial, type PortaSocialId } from "./catalog";
import {
  exigenciasEmFalta,
  portaDaRede,
  type CredencialDaPorta,
  type ExigenciaDaPorta,
  type PortaSocial,
} from "./porta";

/** Como cada exigência é DITA para quem lê. */
const FRASES_DA_EXIGENCIA: Record<ExigenciaDaPorta, string> = {
  conta_autorizada: "the account authorized on the platform",
  credencial_da_conta: "the account's credential (access token)",
};

/** `a` · `a e b` · `a, b e c` — a lista sempre fecha com "e", nunca com vírgula solta. */
function emLista(itens: readonly string[]): string {
  if (itens.length === 1) return itens[0]!;
  return `${itens.slice(0, -1).join(", ")} e ${itens.at(-1)!}`;
}

/** O nome da rede como a tela o escreve — o catálogo é a única fonte. */
function rotuloDaRede(plataforma: string): string {
  return redeSocial(plataforma)?.label ?? plataforma;
}

/**
 * A porta existe no modelo, mas não tem como ser persistida: falta um valor em
 * `channel_sessions.provider` para ela.
 */
export class PortaSemTransporteError extends Error {
  readonly plataforma: string;
  readonly porta: PortaSocialId;
  readonly motivo: "sem_provider_no_banco" | "sem_transporte_ligado";

  constructor(
    plataforma: string,
    porta: PortaSocial,
    motivo: "sem_provider_no_banco" | "sem_transporte_ligado",
  ) {
    super(
      motivo === "sem_provider_no_banco"
        ? `${rotuloDaRede(plataforma)}: the ${porta.rotulo} doesn't have a value in channel_sessions.provider yet, so there's no adapter to build on this port.`
        : `${rotuloDaRede(plataforma)}: the ${porta.rotulo} has no transport connected at this point in the code.`,
    );
    this.name = "PortaSemTransporteError";
    this.plataforma = plataforma;
    this.porta = porta.id;
    this.motivo = motivo;
  }
}

/** A porta está de pé, mas a conexão não tem o que ela exige. */
export class PortaSemCredencialError extends Error {
  readonly plataforma: string;
  readonly porta: PortaSocialId;
  readonly falta: readonly ExigenciaDaPorta[];

  constructor(plataforma: string, porta: PortaSocial, falta: readonly ExigenciaDaPorta[]) {
    const oQue = emLista(falta.map((exigencia) => FRASES_DA_EXIGENCIA[exigencia]));
    super(
      `${rotuloDaRede(plataforma)}: ${oQue} is missing to send through ${porta.rotulo}. Reconnect the account in Social networks.`,
    );
    this.name = "PortaSemCredencialError";
    this.plataforma = plataforma;
    this.porta = porta.id;
    this.falta = [...falta];
  }
}

export interface OpcoesDoAdaptadorDaPorta {
  /** A rede, na identidade do catálogo (`./catalog.ts`). */
  plataforma: string;
  /** A porta. Ausente = a preferida declarada no catálogo. */
  porta?: PortaSocialId;
  /** O retrato da credencial, lido por QUEM MONTA. `null` = nada conectado. */
  credencial: CredencialDaPorta | null;
  /**
   * O transporte que atende esta porta, quando existe. `null` = nenhum ligado
   * neste ponto do código, e o envio recusa dizendo isso.
   */
  transporte?: ChannelAdapter | null;
}

/** Monta o `ChannelAdapter` de UMA rede em UMA porta. */
export function adaptadorDaPorta({
  plataforma,
  porta,
  credencial,
  transporte = null,
}: OpcoesDoAdaptadorDaPorta): ChannelAdapter {
  const escolhida = portaDaRede(plataforma, porta);
  const provider: ChannelProvider | null = escolhida.providerNoBanco;
  if (!provider) {
    throw new PortaSemTransporteError(plataforma, escolhida, "sem_provider_no_banco");
  }

  return {
    provider,

    /**
     * Códigos NEUTROS, de propósito: `codes` vive no adapter justamente porque
     * carrega nome de fornecedor nos canais existentes (`zernio_error` …
     */
    codes: {
      notConfigured: "porta_sem_credencial",
      sendFailed: "porta_falhou",
      unknownError: "porta_desconhecida",
    },

    /**
     * Sem transporte não há endereço a resolver: `null` é a resposta do contrato
     * ("não há endereço possível").
     */
    resolveRecipient(input: RecipientInput): string | null {
      if (input.isGroup) return null;
      return transporte ? transporte.resolveRecipient(input) : null;
    },

    /**
     * SEMPRE `true`, e não é descuido: é a mesma decisão — e o mesmo defeito
     * medido — que `../adapters/zernio.ts` documenta.
     */
    isConfigured(): boolean {
      return true;
    },

    async send(envelope: OutboundEnvelope): Promise<{ externalId: string | null }> {
      // A credencial é conferida NO ENVIO porque é o único ponto que pode
      // recusar com a informação completa (rede + porta + o que falta).
      const falta = exigenciasEmFalta(escolhida, credencial);
      if (falta.length > 0) throw new PortaSemCredencialError(plataforma, escolhida, falta);
      if (!transporte) {
        throw new PortaSemTransporteError(plataforma, escolhida, "sem_transporte_ligado");
      }
      return transporte.send(envelope);
    },
  };
}
