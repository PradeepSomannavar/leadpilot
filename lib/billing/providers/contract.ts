import {
  BILLING_PROVIDERS,
  type ReadError,
  type Interval,
  type Currency,
  type Mode,
  type BillingProvider,
} from "@/lib/billing/vocabulary";

export { BILLING_PROVIDERS };
export type { Mode, BillingProvider };

export interface PlanForProvider {
  readonly id: string;
  readonly nome: string;
  readonly precoCents: number;
  readonly moeda: Currency;
  readonly intervalo: Interval;
}

export interface WebhookSignal {
  readonly eventoId: string;
  readonly tipo: string;
  readonly clienteRef: string | null;
}

export interface Status {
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

export class ProviderError extends Error {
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

export function toReadError(error: unknown): ReadError {
  if (!(error instanceof ProviderError)) return "leitura_invalida";
  if (error.credencialInvalida) return "invalid_provider_credential";
  return error.transitorio ? "provedor_fora" : "leitura_invalida";
}

export type KeyTestResult =
  | { ok: true; modo: Mode }
  | { ok: false; motivo: "chave_invalida" | "sem_permissao" | "provedor_fora" }
  | { ok: false; motivo: "modo_divergente"; modo: Mode };

export interface PreparedWebhook {
  readonly segredo: string;
  confirmar(): Promise<void>;
  desfazer(): Promise<void>;
}

export interface BillingAdapter {
  readonly id: BillingProvider;
  testarChave(options?: { modoExigido?: Mode }): Promise<KeyTestResult>;
  prepararWebhook(
    url: string,
    emailOfOwner: string,
  ): Promise<PreparedWebhook | { manual: { url: string; segredo: string; eventos: string[] } }>;
  removerWebhooks(url: string, except?: string): Promise<number>;
  clienteExiste(customerRef: string): Promise<boolean>;
  verificarWebhook(bodyRaw: string, headers: Headers, secret: string, now: Date): WebhookSignal | null;
  garantirCliente(org: { id: string; nome: string; email: string; documento: string | null }): Promise<string>;
  iniciarAssinatura(p: {
    clienteRef: string;
    orgId: string;
    plano: PlanForProvider;
    trialAte: Date | null;
    urlDeVolta: string;
    chaveIdempotencia: string;
  }): Promise<{ url: string; expiraEm: Date | null; assinaturaRef: string | null; sessaoId: string | null }>;
  iniciarAjusteProporcional(p: { clienteRef: string; orgId: string; plano: PlanForProvider; valorCents: number; chaveIdempotencia: string; urlDeVolta: string }): Promise<{ pagamentoRef: string; url: string }>;
  lerPagamentoProporcional(paymentRef: string): Promise<"pendente" | "pago" | "encerrado">;
  lerSituacao(p: { clienteRef: string }): Promise<Status>;
  trocarPlano(p: { assinaturaRef: string; plano: PlanForProvider }): Promise<void>;
  expirarSessao(sessionId: string): Promise<void>;
  cancelarNoFim(subscriptionRef: string): Promise<void>;
  urlDeGerenciar(p: { clienteRef: string; urlDeVolta: string }): Promise<string | null>;
}
