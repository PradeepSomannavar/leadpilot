import type { MetaSendComponent } from "./meta/build-components";

export type EstadoDaTransmissao = "draft" | "scheduled" | "sending" | "completed" | "failed" | "cancelled";

export const ESTADOS_FINAIS_DA_TRANSMISSAO: ReadonlySet<EstadoDaTransmissao> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

export interface DestinatarioDaTransmissao {
  telefone: string;
  status: "pending" | "sent" | "delivered" | "read" | "failed";
  idDaMensagem: string | null;
  codigoDoErro: string | null;
  erro: string | null;
  enviadoEm: string | null;
  entregueEm: string | null;
  lidoEm: string | null;
}

export interface ModeloDaTransmissao {
  name: string;
  language: string;
  components: MetaSendComponent[];
  valoresDoCorpo: string[];
}

export interface EscopoDaTransmissao {
  organizationId: string;
  channelSessionId: string;
}

export interface OpsDeTransmissao {
  criar(entry: { nome: string; modelo: ModeloDaTransmissao }): Promise<{ id: string }>;
  adicionar(id: string, phones: string[]): Promise<{ adicionados: number; pulados: number }>;
  enviar(id: string): Promise<{ estado: EstadoDaTransmissao }>;
  ler(id: string): Promise<{ estado: EstadoDaTransmissao }>;
  destinatarios(
    id: string,
    page: { pular: number; quantos: number },
  ): Promise<{
    itens: DestinatarioDaTransmissao[];
    temMais: boolean;
    lidos: number;
    total: number | null;
  }>;
  cancelar(id: string): Promise<void>;
  descartar(id: string): Promise<boolean>;
}

export class ErroDaTransmissao extends Error {
  constructor(
    readonly status: number,
    readonly codigo: string,
    message: string,
  ) {
    super(message);
    this.name = "ErroDaTransmissao";
  }

  get ehLimiteDeVelocidade(): boolean {
    return this.status === 429;
  }
}

export function digitosDoTelefone(phone: string | null | undefined): string {
  return (phone ?? "").replace(/\D/g, "");
}
