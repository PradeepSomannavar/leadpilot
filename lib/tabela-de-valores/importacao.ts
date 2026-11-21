import { createHash } from "node:crypto";

import type {
  LeituraDaTabelaDeValores,
  LinhaRecusada,
  PreviaDaTabela,
} from "@/lib/tabela-de-valores/tipos";
import { TEXTO_DO_MOTIVO, motivosDe } from "@/lib/tabela-de-valores/tipos";

/** A PRÉVIA DA IMPORTAÇÃO — o que entra, o que não entra e por quê. */

/** SHA-256 em hexadecimal, a chave estável do arquivo. */
export function chaveDoArquivo(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export interface OpcoesDaPrevia {
  chave_do_arquivo: string;
  /** Códigos que já existem na tabela. Vazio quando a tabela ainda vai nascer. */
  codigos_na_tabela?: ReadonlySet<string>;
}

/** Classifica o que a planilha leu contra o que a tabela já tem. */
export function montarPrevia(
  leitura: LeituraDaTabelaDeValores,
  opcoes: OpcoesDaPrevia,
): PreviaDaTabela {
  const existentes = opcoes.codigos_na_tabela ?? new Set<string>();
  const entram: PreviaDaTabela["entram"] = [];
  const fora: LinhaRecusada[] = [...leitura.fora];

  for (const linha of leitura.itens) {
    if (existentes.has(linha.item.codigo)) {
      fora.push({
        linha: linha.linha,
        codigo: "ja_existe_na_tabela",
        motivo: TEXTO_DO_MOTIVO.ja_existe_na_tabela,
        codigo_do_procedimento: linha.item.codigo,
      });
      continue;
    }
    entram.push(linha);
  }

  // A prévia é lida de cima para baixo, na ordem do arquivo: as duas listas se
  // intercalam, e a tela mostra a linha 2 antes da 7.
  fora.sort((a, b) => a.linha - b.linha);

  return {
    entram,
    fora,
    resumo: motivosDe(fora),
    total_linhas: entram.length + fora.length,
    chave_do_arquivo: opcoes.chave_do_arquivo,
  };
}
