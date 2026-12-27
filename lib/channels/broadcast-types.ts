import type { MetaSendComponent } from "./meta/build-components";

export type BroadcastState = "draft" | "scheduled" | "sending" | "completed" | "failed" | "cancelled";

export const FINAL_BROADCAST_STATES: ReadonlySet<BroadcastState> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

export interface BroadcastRecipient {
  telefone: string;
  status: "pending" | "sent" | "delivered" | "read" | "failed";
  idDaMensagem: string | null;
  codigoDoErro: string | null;
  erro: string | null;
  enviadoEm: string | null;
  entregueEm: string | null;
  lidoEm: string | null;
}

export interface BroadcastTemplate {
  name: string;
  language: string;
  components: MetaSendComponent[];
  valoresDoCorpo: string[];
}

export interface BroadcastScope {
  organizationId: string;
  channelSessionId: string;
}

export interface BroadcastOps {
  criar(entry: { nome: string; modelo: BroadcastTemplate }): Promise<{ id: string }>;
  adicionar(id: string, phones: string[]): Promise<{ adicionados: number; pulados: number }>;
  enviar(id: string): Promise<{ estado: BroadcastState }>;
  ler(id: string): Promise<{ estado: BroadcastState }>;
  destinatarios(
    id: string,
    page: { pular: number; quantos: number },
  ): Promise<{
    itens: BroadcastRecipient[];
    temMais: boolean;
    lidos: number;
    total: number | null;
  }>;
  cancelar(id: string): Promise<void>;
  descartar(id: string): Promise<boolean>;
}

export class BroadcastError extends Error {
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

export function phoneDigits(phone: string | null | undefined): string {
  return (phone ?? "").replace(/\D/g, "");
}
