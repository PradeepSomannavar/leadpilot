
export const MOTIVOS_DE_RECUSA = [
  "sem_codigo",
  "sem_descricao",
  "sem_valor",
  "valor_invalido",
  "faixa_incompleta",
  "limite_menor_que_partida",
  "repetido_na_planilha",
  "ja_existe_na_tabela",
] as const;

export type MotivoDeRecusa = (typeof MOTIVOS_DE_RECUSA)[number];

/**
 * O motivo em português — é a CHAVE do dicionário (`lib/i18n/tabela-de-valores`),
 * não um `catch` no meio do caminho: a tela traduz esta frase.
 */
export const TEXTO_DO_MOTIVO: Record<MotivoDeRecusa, string> = {
  sem_codigo: "Missing the procedure code.",
  sem_descricao: "Missing the procedure description.",
  sem_valor: "No starting value in US or in reais.",
  valor_invalido: "The value is not a valid number.",
  faixa_incompleta: "Has a starting value without a limit value (or the other way around).",
  limite_menor_que_partida: "The limit value is lower than the starting value.",
  repetido_na_planilha: "The procedure code is repeated in the spreadsheet.",
  ja_existe_na_tabela: "This procedure is already in the table.",
};

export interface ItemDaTabela {
  codigo: string;
  descricao: string;
  valor_us_partida_cents: number | null;
  valor_us_limite_cents: number | null;
  valor_brl_partida_cents: number | null;
  valor_brl_limite_cents: number | null;
  unidade: string | null;
  observacao: string | null;
}

export interface LinhaDaTabela {
  linha: number;
  item: ItemDaTabela;
}

export interface LinhaRecusada {
  linha: number;
  codigo: MotivoDeRecusa;
  motivo: string;
  codigo_do_procedimento?: string;
  detalhe?: string;
}

export interface LeituraDaTabelaDeValores {
  itens: LinhaDaTabela[];
  fora: LinhaRecusada[];
  colunasIgnoradas: string[];
}

export interface PreviaDaTabela {
  entram: LinhaDaTabela[];
  fora: LinhaRecusada[];
  resumo: Record<MotivoDeRecusa, number>;
  total_linhas: number;
  chave_do_arquivo: string;
}

export function resumoVazio(): Record<MotivoDeRecusa, number> {
  return MOTIVOS_DE_RECUSA.reduce(
    (acc, m) => ({ ...acc, [m]: 0 }),
    {} as Record<MotivoDeRecusa, number>,
  );
}

export function motivosDe(rows: readonly LinhaRecusada[]): Record<MotivoDeRecusa, number> {
  const summary = resumoVazio();
  for (const l of rows) summary[l.codigo] += 1;
  return summary;
}

export const TABELA_MAX_LINHAS = 2_000;
