/** O CONTRATO DE PROVEDOR DE COBRANÇA (spec cobrança do revendedor §6). */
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
  /** A moeda do plano (CHECK de `cobranca_planos.moeda`, migration 9332). */
  readonly moeda: Moeda;
  readonly intervalo: Intervalo;
}

/** O que o webhook AUTORIZA: acordar a leitura. Nunca é fonte de estado. */
export interface SinalDoWebhook {
  readonly eventoId: string;
  readonly tipo: string;
  readonly clienteRef: string | null;
}

/** A única verdade que o provedor nos dá — relida na API. Tradução: `lib/cobranca/estado.ts`. */
export interface Situacao {
  /** Principal: a mais recente NÃO terminal; senão a mais recente. */
  readonly assinaturaRef: string | null;
  /** Principal não terminal E com o 1º pagamento confirmado. */
  readonly existe: boolean;
  /** Não terminais, inclusive as à espera do 1º pagamento (>1 = cobrança dupla). */
  readonly assinaturasVivas: number;
  /** Nenhuma não terminal e a mais recente é terminal. */
  readonly cancelada: boolean;
  readonly cancelaNoFim: boolean;
  /** O provedor diz que a principal está devendo. */
  readonly emAtraso: boolean;
  /** Só quando o provedor sabe a data (Asaas); Stripe: null. */
  readonly vencidaDesde: Date | null;
  /** Fim do período pago. */
  readonly proximoVencimento: Date | null;
  /** Início do período efetivamente pago, usado para calcular um upgrade proporcional. */
  readonly periodoPagoDesde?: Date | null;
  /** Houve pagamento confirmado (> 0) em qualquer assinatura do cliente. */
  readonly jaPagou: boolean;
  /** Principal em teste no provedor (Stripe `trialing`): fim do teste lá. Asaas: sempre null. */
  readonly emTesteNoProvedorAte: Date | null;
  /** Pagou fatura de assinatura já terminal. */
  readonly pagamentoSemAssinaturaViva: boolean;
  /** Só de cobrança da principal NÃO terminal. */
  readonly linkDePagamento: string | null;
  /**
   * Preço da assinatura principal NO PROVEDOR, em centavos (`Situacao` é o que
   * a sincronização confere contra `cobranca_planos.preco_cents`, issue #2609). …
   */
  readonly precoCents: number | null;
  /** Diagnóstico: vai para o audit `cobranca.estado_mudou`. */
  readonly statusBruto: string;
}

/** Só status HTTP e código do provedor. Nunca URL, header ou corpo (vão para log/Sentry). */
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

/**
 * O `ultimo_erro` que uma leitura falha grava na assinatura. O estado fica
 * intacto em todos os casos.
 */
export function paraErroDeLeitura(erro: unknown): ErroDeLeitura {
  if (!(erro instanceof ErroDoProvedor)) return "leitura_invalida";
  if (erro.credencialInvalida) return "credencial_invalida";
  return erro.transitorio ? "provedor_fora" : "leitura_invalida";
}

/**
 * `modoExigido` recusa a chave do OUTRO modo antes de enviá-la ao provedor:
 * chave real nunca sai só para confirmar que é real.
 */
export type ResultadoDoTesteDaChave =
  | { ok: true; modo: Modo }
  | { ok: false; motivo: "chave_invalida" | "sem_permissao" | "provedor_fora" }
  | { ok: false; motivo: "modo_divergente"; modo: Modo };

/**
 * O endpoint novo já existe no provedor; os antigos só saem em `confirmar()`,
 * que quem chama roda DEPOIS de gravar o segredo.
 */
export interface WebhookPreparado {
  readonly segredo: string;
  confirmar(): Promise<void>;
  desfazer(): Promise<void>;
}

export interface AdaptadorDeCobranca {
  readonly id: ProvedorDeCobranca;
  testarChave(opcoes?: { modoExigido?: Modo }): Promise<ResultadoDoTesteDaChave>;
  prepararWebhook(
    url: string,
    emailDoDono: string,
  ): Promise<WebhookPreparado | { manual: { url: string; segredo: string; eventos: string[] } }>;
  /** Apaga os endpoints DESTA instalação (mesma URL ou mesma marca), menos `exceto`. Devolve quantos. */
  removerWebhooks(url: string, exceto?: string): Promise<number>;
  /**
   * O cliente existe na conta DESTA chave? 404 → false; o resto sobe como
   * `ErroDoProvedor`. É a guarda da troca de chave:
   */
  clienteExiste(clienteRef: string): Promise<boolean>;
  /** null = inválido. Corpo CRU. Tempo constante. Nunca lança. */
  verificarWebhook(corpoCru: string, headers: Headers, segredo: string, agora: Date): SinalDoWebhook | null;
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
  lerPagamentoProporcional(pagamentoRef: string): Promise<"pendente" | "pago" | "encerrado">;
  lerSituacao(p: { clienteRef: string }): Promise<Situacao>;
  /** Atualiza o preço recorrente sem mudar a data de renovação. Pode recusar com ErroDoProvedor não transitório. */
  trocarPlano(p: { assinaturaRef: string; plano: PlanoParaProvedor }): Promise<void>;
  /**
   * Mata NO PROVEDOR a sessão de pagamento aberta (issue #2609), para a troca de
   * plano acontecer na hora sem deixar um link vivo com o preço antigo.
   */
  expirarSessao(sessaoId: string): Promise<void>;
  cancelarNoFim(assinaturaRef: string): Promise<void>;
  urlDeGerenciar(p: { clienteRef: string; urlDeVolta: string }): Promise<string | null>;
}
