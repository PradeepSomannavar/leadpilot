import {
  PROVEDORES_DE_COBRANCA,
  type ErroDeLeitura,
  type Intervalo,
  type Moeda,
  type Modo,
  type ProvedorDeCobranca,
} from "@/lib/cobranca/vocabulario";

export { PROVEDORES_DE_COBRANCA };
export type { Modo, ProvedorDeCobranca };

export interface PlanoParaProvedor {
  readonly id: string;
  readonly nome: string;
  readonly precoCents: number;
  readonly moeda: Moeda;
  readonly intervalo: Intervalo;
}

export interface SinalDoWebhook {
  readonly eventoId: string;
  readonly tipo: string;
  readonly clienteRef: string | null;
}

export interface Situacao {
  readonly assinaturaRef: string | null;
  readonly existe: boolean;
  readonly assinaturasVivas: number;
  readonly cancelada: boolean;
  readonly cancelaNoFim: boolean;
  readonly emAtraso: boolean;
  readonly vencidaDesde: Date | null;
  readonly proximoVencimento: Date | null;
  readonly periodoPagoDesde?: Date | null;
  readonly jaPagou: boolean;
  readonly emTesteNoProvedorAte: Date | null;
  readonly pagamentoSemAssinaturaViva: boolean;
  readonly linkDePagamento: string | null;
  readonly precoCents: number | null;
  readonly statusBruto: string;
}

export class ErroDoProvedor extends Error {
  override readonly name = "ErroDoProvedor";

  constructor(
    readonly status: number | null,
    readonly codigo: string,
    readonly transitorio: boolean,
    readonly credencialInvalida = false,
  ) {
    super(`provedor ${status ?? "sem_resposta"} ${codigo}`);
  }
}

export function paraErroDeLeitura(error: unknown): ErroDeLeitura {
  if (!(error instanceof ErroDoProvedor)) return "leitura_invalida";
  if (error.credencialInvalida) return "credencial_invalida";
  return error.transitorio ? "provedor_fora" : "leitura_invalida";
}

export type ResultadoDoTesteDaChave =
  | { ok: true; modo: Modo }
  | { ok: false; motivo: "chave_invalida" | "sem_permissao" | "provedor_fora" }
  | { ok: false; motivo: "modo_divergente"; modo: Modo };

export interface WebhookPreparado {
  readonly segredo: string;
  confirmar(): Promise<void>;
  desfazer(): Promise<void>;
}

export interface AdaptadorDeCobranca {
  readonly id: ProvedorDeCobranca;
  testarChave(options?: { modoExigido?: Modo }): Promise<ResultadoDoTesteDaChave>;
  prepararWebhook(
    url: string,
    emailOfOwner: string,
  ): Promise<WebhookPreparado | { manual: { url: string; segredo: string; eventos: string[] } }>;
  removerWebhooks(url: string, except?: string): Promise<number>;
  clienteExiste(customerRef: string): Promise<boolean>;
  verificarWebhook(bodyRaw: string, headers: Headers, secret: string, now: Date): SinalDoWebhook | null;
  garantirCliente(org: { id: string; nome: string; email: string; documento: string | null }): Promise<string>;
  iniciarAssinatura(p: {
    clienteRef: string;
    orgId: string;
    plano: PlanoParaProvedor;
    trialAte: Date | null;
    urlDeVolta: string;
    chaveIdempotencia: string;
  }): Promise<{ url: string; expiraEm: Date | null; assinaturaRef: string | null; sessaoId: string | null }>;
  iniciarAjusteProporcional(p: { clienteRef: string; orgId: string; plano: PlanoParaProvedor; valorCents: number; chaveIdempotencia: string; urlDeVolta: string }): Promise<{ pagamentoRef: string; url: string }>;
  lerPagamentoProporcional(paymentRef: string): Promise<"pendente" | "pago" | "encerrado">;
  lerSituacao(p: { clienteRef: string }): Promise<Situacao>;
  trocarPlano(p: { assinaturaRef: string; plano: PlanoParaProvedor }): Promise<void>;
  expirarSessao(sessionId: string): Promise<void>;
  cancelarNoFim(subscriptionRef: string): Promise<void>;
  urlDeGerenciar(p: { clienteRef: string; urlDeVolta: string }): Promise<string | null>;
}
