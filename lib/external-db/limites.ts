/** Os LIMITES DE LEITURA do banco externo — configuráveis por conexão. */

export const LIMITE_LINHAS = { minimo: 1, maximo: 5000, padrao: 200 } as const;
export const LIMITE_FILTROS = { minimo: 0, maximo: 100, padrao: 20 } as const;
export const LIMITE_RESPOSTA_BYTES = { minimo: 4_096, maximo: 1_048_576, padrao: 30_000 } as const;

/** Página padrão da grade (o teto efetivo é o `max_rows` da conexão). */
export const LIMITE_PADRAO_DA_GRADE = 50;
