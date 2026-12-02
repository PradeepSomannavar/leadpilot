
export const ESTADOS_DA_ASSINATURA = ["trial", "ativa", "em_atraso", "cancelada"] as const;
export type EstadoDaAssinatura = (typeof ESTADOS_DA_ASSINATURA)[number];

export const PROVEDORES_DE_COBRANCA = ["stripe", "asaas"] as const;
export type ProvedorDeCobranca = (typeof PROVEDORES_DE_COBRANCA)[number];

export const MODOS = ["teste", "producao"] as const;
export type Modo = (typeof MODOS)[number];

export const INTERVALOS = ["mes", "ano"] as const;
export type Intervalo = (typeof INTERVALOS)[number];

export const MOEDAS = ["BRL", "USD", "EUR"] as const;
export const MOEDAS_DO_ASAAS: readonly Moeda[] = ["BRL"];
export type Moeda = (typeof MOEDAS)[number];

export const AVISOS_DA_REGUA = ["trial_acabando", "venceu", "suspende_em_breve", "suspensa"] as const;
export type AvisoDaRegua = (typeof AVISOS_DA_REGUA)[number];

export const ERROS_DE_LEITURA = [
  "credencial_invalida",
  "provedor_fora",
  "pagamento_de_assinatura_cancelada",
  "leitura_invalida",
] as const;
export type ErroDeLeitura = (typeof ERROS_DE_LEITURA)[number];

export interface DeclaracaoDeRecurso {
  readonly coluna: string;
  readonly minimo: number;
  readonly rotulo: string;
}

export const RECURSOS = {
  assentos: { coluna: "max_assentos", minimo: 1, rotulo: "People" },
  canais: { coluna: "max_canais", minimo: 1, rotulo: "Connected numbers" },
  ia_usd_cents: { coluna: "teto_ia_usd_cents", minimo: 100, rotulo: "AI" },
} as const satisfies Record<string, DeclaracaoDeRecurso>;

export type RecursoDoPlano = keyof typeof RECURSOS;

export const RECURSOS_DO_PLANO = Object.keys(RECURSOS) as readonly RecursoDoPlano[];
