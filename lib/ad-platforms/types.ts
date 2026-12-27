import type { GoogleIdentifiers } from "./google/identifiers";


export type GoogleConversionApi = "google_ads" | "data_manager";

export type AdPlatform = "meta_ads" | "google_ads";

export type EventName =
  "Purchase" | "LeadSubmitted" | "QualifiedLead" | `stage:${string}` | `meta_stage:${string}`;

export interface OfflineConversion {
  organizationId: string;
  leadId: string | null;
  evento: EventName;
  eventoId: string;
  ocorridoEm: Date;
  cliqueDeOrigem: string;
  identidadeDoNavegador?: { fbc: string | null; fbp: string | null };
  identificadoresGoogle?: GoogleIdentifiers;
  telefone: string | null;
  valorCentavos: number | null;
  moeda: string;
  eventoNaPlataforma?: string | null;
}

export type SendResult =
  | { tipo: "ok"; detalhe?: string }
  | { tipo: "processando"; protocolo: string; detalhe: string }
  | { tipo: "transitorio"; detalhe: string; tentarEmMs?: number }
  | { tipo: "permanente"; detalhe: string; rejeicaoConfirmada?: boolean };

export interface ConversionCredential {
  datasetId: string;
  accessToken: string;
  testEventCode: string | null;
  meta?: {
    pageId: string | null;
    whatsappBusinessAccountId: string | null;
  };
  google?: {
    api?: GoogleConversionApi;
    refreshToken: string;
    customerId: string;
    loginCustomerId: string | null;
    conversionActionId: string;
    modoDeValorDaVenda?: "obrigatorio" | "quando_houver" | "nunca";
    enviarTelefone?: boolean;
  };
}

export interface ConversionTransport {
  plataforma: AdPlatform;
  consultar?(credential: ConversionCredential, protocol: string): Promise<SendResult>;
  enviar(credential: ConversionCredential, conversion: OfflineConversion): Promise<SendResult>;
}


export interface ReadCredential {
  accessToken: string;
  contaPadrao: string | null;
}

export interface AdAccount {
  id: string;
  nome: string;
  moeda: string;
  status: number;
}

export type ReadFailure =
  | "token_invalido"
  | "permissao_insuficiente"
  | "limite_de_chamadas"
  | "campo_invalido"
  | "transitorio";

export type ReadResult<T> =
  | {
      ok: true;
      dados: T;
      aviso?: string;
    }
  | { ok: false; falha: ReadFailure; detalhe: string };

export interface CampaignResult {
  valor: number | null;
  custoPorResultado: number | null;
  indicador: string | null;
}

export interface CampaignRow {
  campanhaId: string;
  nome: string;
  status: string | null;
  veiculacao: string | null;
  objetivo: string | null;
  criadaEm: string | null;
  iniciadaEm: string | null;
  resultado: CampaignResult;
  gasto: number | null;
  impressoes: number | null;
  alcance: number | null;
  cpm: number | null;
  ctr: number | null;
  connectRate: number | null;
  frequencia: number | null;
  cpc: number | null;
  hookRate: number | null;
  thruPlays: number | null;
}
