
import type pg from "pg";

import { consultar } from "./conexao";
import {
  LeituraInvalidaError,
  LIMITE_PADRAO,
  SINTAXE_POSTGRES,
  montarConsultaCom,
  serializarLinha,
  type ConsultaMontada,
} from "./montagem";
import type { PedidoDeLeitura } from "./types";

export { LeituraInvalidaError, LIMITE_PADRAO };
export type { ConsultaMontada };


export function quotarIdentificador(nome: string): string {
  return SINTAXE_POSTGRES.quotar(nome);
}

export function montarConsulta(
  pedido: PedidoDeLeitura,
  allowed: ReadonlySet<string>,
  options: { limiteMax?: number } = {},
): ConsultaMontada {
  return montarConsultaCom(SINTAXE_POSTGRES, pedido, allowed, options);
}

export interface ResultadoDeLeitura {
  colunas: string[];
  linhas: Record<string, unknown>[];
  limite: number;
  offset: number;
}

export async function lerTabela(
  pool: pg.Pool,
  pedido: PedidoDeLeitura,
  allowedLocal: ReadonlySet<string>,
  optionsLocal: { limiteMax?: number } = {},
): Promise<ResultadoDeLeitura> {
  const { text, values, limite: limit, offset } = montarConsulta(pedido, allowedLocal, optionsLocal);
  const resultado = await consultar<Record<string, unknown>>(pool, text, values);
  return {
    colunas: resultado.fields.map((f) => f.name),
    linhas: resultado.rows.map((l) => serializarLinha(l, "\\x")),
    limite: limit,
    offset,
  };
}
