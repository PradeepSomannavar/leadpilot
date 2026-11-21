/**
 * O ARQUIVO DE BLUEPRINT — a configuração de uma organização que vira arquivo
 * e pode ser aplicada em outra (issue #1995).
 */
import { z } from "zod";

/** O que o envelope diz de si mesmo: quem lê pode recusar antes de entender. */
export const FORMATO_DO_BLUEPRINT = "respostas-rapidas.blueprint";
/** A versão do FORMATO. Arquivo de outra versão é recusado com o número na mão. */
export const VERSAO_DO_BLUEPRINT = 1;
/** O tipo de configuração que este envelope carrega. Um tipo por arquivo. */
export const TIPO_RESPOSTAS_RAPIDAS = "respostas_rapidas";

/** Teto de itens. 200 é o que cabe num insert só (uma transação no PostgREST): */
export const TETO_DE_ITENS_DO_BLUEPRINT = 200;

/** Os mesmos tetos de `createTemplateSchema` — o arquivo não aceita mais que o POST. */
export const LIMITE_DO_TITULO = 80;
export const LIMITE_DO_CORPO = 4096;
export const LIMITE_DO_ATALHO = 40;

/**
 * O que a rota de export lê do banco. `midias` entra só para CONTAR o que não
 * viaja; `owner_user_id` já foi filtrado no `where` (só `null` sai daqui).
 */
export interface LinhaExportavel {
  title: string;
  body: string;
  shortcut: string | null;
  mostrar_na_barra?: boolean | null;
  midias?: unknown;
}

/** Uma resposta rápida dentro do arquivo. Sem id, sem dono, sem caminho de mídia. */
export interface ItemDoBlueprint {
  titulo: string;
  corpo: string;
  atalho: string | null;
  mostrar_na_barra: boolean;
}

export interface BlueprintDeRespostasRapidas {
  formato: typeof FORMATO_DO_BLUEPRINT;
  versao: typeof VERSAO_DO_BLUEPRINT;
  tipo: typeof TIPO_RESPOSTAS_RAPIDAS;
  /** ISO de quando o arquivo foi gerado. Informativo: o import não confia nele. */
  gerado_em: string;
  itens: ItemDoBlueprint[];
}

/** Por que um arquivo foi recusado — cada motivo tem mensagem e status próprios. */
export type MotivoDeRecusa = "formato" | "versao" | "tipo" | "itens";

export type LeituraDoBlueprint =
  | { ok: true; itens: ItemDoBlueprint[] }
  | { ok: false; motivo: MotivoDeRecusa; detalhes?: unknown };

/**
 * O cabeçalho, validado ANTES dos itens de propósito: um arquivo da versão 2
 * não pode ser recusado por "item inválido" — o motivo que interessa é a …
 */
const cabecalhoSchema = z.object({
  formato: z.string(),
  versao: z.number(),
  tipo: z.string(),
  itens: z.unknown(),
});

const itemSchema = z.object({
  titulo: z.string().trim().min(1).max(LIMITE_DO_TITULO),
  corpo: z.string().trim().max(LIMITE_DO_CORPO).default(""),
  atalho: z
    .string()
    .trim()
    .min(1)
    .max(LIMITE_DO_ATALHO)
    .nullish()
    .transform((valor) => valor ?? null),
  /** Ausente = ligado, a mesma leitura da coluna (default `true`). */
  mostrar_na_barra: z.boolean().default(true),
});

const itensSchema = z.array(itemSchema).min(1).max(TETO_DE_ITENS_DO_BLUEPRINT);

/** Quantas mídias a linha tem — o que NÃO viaja no arquivo, contado para o audit. */
export function contarMidias(linha: LinhaExportavel): number {
  return Array.isArray(linha.midias) ? linha.midias.length : 0;
}

/** Serializa as linhas (já na ordem da tela) no envelope. */
export function blueprintDasRespostasRapidas(
  linhas: readonly LinhaExportavel[],
  agora: Date = new Date(),
): { blueprint: BlueprintDeRespostasRapidas; midiasNaoExportadas: number } {
  const itens: ItemDoBlueprint[] = linhas.map((linha) => ({
    titulo: linha.title,
    corpo: linha.body,
    atalho: linha.shortcut,
    // Ausente/nulo na linha = ligado, como o default da coluna e o do contrato.
    mostrar_na_barra: linha.mostrar_na_barra ?? true,
  }));

  return {
    blueprint: {
      formato: FORMATO_DO_BLUEPRINT,
      versao: VERSAO_DO_BLUEPRINT,
      tipo: TIPO_RESPOSTAS_RAPIDAS,
      gerado_em: agora.toISOString(),
      itens,
    },
    midiasNaoExportadas: linhas.reduce((total, linha) => total + contarMidias(linha), 0),
  };
}

/** `respostas-rapidas-AAAA-MM-DD.json`, o mesmo desenho do export de contatos. */
export function nomeDoArquivo(agora: Date = new Date()): string {
  return `respostas-rapidas-${agora.toISOString().slice(0, 10)}.json`;
}

/**
 * Lê um blueprint de fora. Nada do corpo é confiado: o cabeçalho diz o que o
 * arquivo é, e só depois os itens passam pelo schema.
 */
export function lerBlueprintDeRespostasRapidas(bruto: unknown): LeituraDoBlueprint {
  const cabecalho = cabecalhoSchema.safeParse(bruto);
  if (!cabecalho.success) return { ok: false, motivo: "formato" };
  if (cabecalho.data.formato !== FORMATO_DO_BLUEPRINT) return { ok: false, motivo: "formato" };
  if (cabecalho.data.versao !== VERSAO_DO_BLUEPRINT) return { ok: false, motivo: "versao" };
  if (cabecalho.data.tipo !== TIPO_RESPOSTAS_RAPIDAS) return { ok: false, motivo: "tipo" };

  const itens = itensSchema.safeParse(cabecalho.data.itens);
  if (!itens.success) {
    return {
      ok: false,
      motivo: "itens",
      // Caminho + motivo, um por item recusado (teto de 20 para o corpo do erro
      // não repetir o arquivo inteiro quando todos os itens estão errados).
      detalhes: {
        itens: itens.error.issues.slice(0, 20).map((problema) => ({
          caminho: problema.path.join("."),
          mensagem: problema.message,
        })),
      },
    };
  }
  return { ok: true, itens: itens.data };
}
