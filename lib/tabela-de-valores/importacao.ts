import { createHash } from "node:crypto";

import type {
  LeituraDaTabelaDeValores,
  LinhaRecusada,
  PreviaDaTabela,
} from "@/lib/tabela-de-valores/tipos";
import { TEXTO_DO_MOTIVO, motivosDe } from "@/lib/tabela-de-valores/tipos";


export function chaveDoArquivo(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export interface OpcoesDaPrevia {
  chave_do_arquivo: string;
  codigos_na_tabela?: ReadonlySet<string>;
}

export function montarPrevia(
  read: LeituraDaTabelaDeValores,
  options: OpcoesDaPrevia,
): PreviaDaTabela {
  const existing = options.codigos_na_tabela ?? new Set<string>();
  const enter: PreviaDaTabela["entram"] = [];
  const outside: LinhaRecusada[] = [...read.fora];

  for (const row of read.itens) {
    if (existing.has(row.item.codigo)) {
      outside.push({
        linha: row.linha,
        codigo: "ja_existe_na_tabela",
        motivo: TEXTO_DO_MOTIVO.ja_existe_na_tabela,
        codigo_do_procedimento: row.item.codigo,
      });
      continue;
    }
    enter.push(row);
  }

  outside.sort((a, b) => a.linha - b.linha);

  return {
    entram: enter,
    fora: outside,
    resumo: motivosDe(outside),
    total_linhas: enter.length + outside.length,
    chave_do_arquivo: options.chave_do_arquivo,
  };
}
