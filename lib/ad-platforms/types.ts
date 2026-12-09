import type { GoogleIdentifiers } from "./google/identificadores";

/** O vocabulário AGNÓSTICO do eixo de plataformas de anúncio. */

/** A plataforma que hospeda o anúncio. */
export type GoogleConversionApi = "google_ads" | "data_manager";

export type AdPlatform = "meta_ads" | "google_ads";

/**
 * Venda, qualificação e cada etapa configurada são resultados distintos e
 * deduplicados separadamente.
 */
export type EventName =
  "Purchase" | "LeadSubmitted" | "QualifiedLead" | `Etapa:${string}` | `MetaEtapa:${string}`;

/** Uma conversão pronta para sair — no formato da CASA, não no da plataforma. */
export interface OfflineConversion {
  organizationId: string;
  /** Nulo apenas no LeadSubmitted por clique quando nenhum card foi criado. */
  leadId: string | null;
  evento: EventName;
  /**
   * Deduplicação determinística: por lead nos eventos antigos, por clique no
   * LeadSubmitted causal. O transporte nunca deriva esta identidade.
   */
  eventoId: string;
  /**
   * QUANDO a venda aconteceu (o `closed_at` do lead), nunca quando o worker
   * acordou.
   */
  ocorridoEm: Date;
  /**
   * O clique que originou a conversa — `ad_source_id` do contato (0164).
   * Vazio quando a pessoa chegou pela página com UTM da Meta:
   */
  cliqueDeOrigem: string;
  /**
   * A identidade do NAVEGADOR, quando o clique foi capturado na PÁGINA
   * (formulário, #2317): o `fbc`/`fbp` que a landing page mandou.
   */
  identidadeDoNavegador?: { fbc: string | null; fbp: string | null };
  identificadoresGoogle?: GoogleIdentifiers;
  /** E.164 sem `+`, ainda EM CLARO: o hash é responsabilidade do transporte. */
  telefone: string | null;
  valorCentavos: number | null;
  moeda: string;
  /**
   * O nome do evento NO FIO, quando ele não é o `evento` do livro-razão — o
   * evento padrão de uma regra de etapa da Meta (`InitiateCheckout` …
   */
  eventoNaPlataforma?: string | null;
}

/** O resultado, com a FÍSICA da falha declarada — não um booleano. */
export type SendResult =
  | { tipo: "ok"; detalhe?: string }
  | { tipo: "processando"; protocolo: string; detalhe: string }
  | { tipo: "transitorio"; detalhe: string; tentarEmMs?: number }
  | { tipo: "permanente"; detalhe: string; rejeicaoConfirmada?: boolean };

/** As credenciais que o transporte precisa, já decifradas. */
export interface ConversionCredential {
  datasetId: string;
  accessToken: string;
  /** Preenchido = envio marcado como teste, não conta para otimização. */
  testEventCode: string | null;
  /**
   * Os ids que a Meta exige em `user_data` quando o evento é
   * `business_messaging`/`whatsapp` (#2098):
   */
  meta?: {
    pageId: string | null;
    whatsappBusinessAccountId: string | null;
  };
  google?: {
    api?: GoogleConversionApi;
    /** Decifrado; NUNCA o access token — esse é derivado a cada envio. */
    refreshToken: string;
    customerId: string;
    /** `null` = acesso direto, sem conta de gerente (MCC). */
    loginCustomerId: string | null;
    conversionActionId: string;
    /** Negócio ganho sem valor (0436). Ausente = `obrigatorio`, o comportamento de sempre. */
    modoDeValorDaVenda?: "obrigatorio" | "quando_houver" | "nunca";
    /** Envia o telefone em SHA-256 (E.164) junto da conversão (0436). */
    enviarTelefone?: boolean;
  };
}

/** O contrato que todo transporte de conversão cumpre. */
export interface ConversionTransport {
  plataforma: AdPlatform;
  consultar?(credential: ConversionCredential, protocol: string): Promise<SendResult>;
  enviar(credential: ConversionCredential, conversion: OfflineConversion): Promise<SendResult>;
}

// O EIXO DE LEITURA (0214) — métricas da conta de anúncios, para a tela

/** As credenciais de leitura, já decifradas. */
export interface ReadCredential {
  accessToken: string;
  /** `act_<id>` que a tela abre por padrão. Nulo = ninguém escolheu ainda. */
  contaPadrao: string | null;
}

/** Uma conta de anúncios alcançável pelo token. */
export interface AdAccount {
  id: string;
  nome: string;
  moeda: string;
  /**
   * O `account_status` cru da plataforma (1 = ativa, 2 = desativada,
   * 3 = pendência de cobrança, …).
   */
  status: number;
}

/** O resultado de uma leitura, com a FÍSICA da falha declarada — não um `null`. */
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
      /** Ressalva da leitura que quem olha a TELA precisa saber, mesmo tendo dado. */
      aviso?: string;
    }
  | { ok: false; falha: ReadFailure; detalhe: string };

/** O que a tela mostra de "Resultado", já resolvido. */
export interface CampaignResult {
  /** Nulo quando a campanha não veiculou: a plataforma manda o indicador sem valor. */
  valor: number | null;
  custoPorResultado: number | null;
  /** O `indicator` cru, para o rótulo e para depuração. Nulo se nem ele veio. */
  indicador: string | null;
}

/** Uma linha da tabela de campanhas — o formato da CASA, não o do fio. */
export interface CampaignRow {
  campanhaId: string;
  nome: string;
  /** `status` da campanha (ACTIVE/PAUSED/…). Nulo se ela sumiu entre as duas chamadas. */
  status: string | null;
  /** `effective_status` — a veiculação real, que difere do status quando o pai está pausado. */
  veiculacao: string | null;
  objetivo: string | null;
  /** `created_time` da campanha, como a plataforma manda (`…+0000`). */
  criadaEm: string | null;
  /** `start_time` da campanha. Desempata `criadaEm` igual, e serve de data quando ela falta. */
  iniciadaEm: string | null;
  resultado: CampaignResult;
  gasto: number | null;
  impressoes: number | null;
  alcance: number | null;
  cpm: number | null;
  ctr: number | null;
  /**
   * Percentual já calculado (visualizações da página ÷ cliques no link × 100).
   * Nulo em campanha sem clique no link ou cujo objetivo não leva a uma página.
   */
  connectRate: number | null;
  frequencia: number | null;
  cpc: number | null;
  /** Percentual já calculado (reproduções ÷ impressões × 100). Nulo em campanha sem vídeo. */
  hookRate: number | null;
  thruPlays: number | null;
}
