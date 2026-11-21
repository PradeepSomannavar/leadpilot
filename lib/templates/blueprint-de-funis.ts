/**
 * O BLUEPRINT DE FUNIS — o segundo TIPO que atravessa o MESMO envelope de
 * `lib/templates/blueprint.ts` (issue #1995, fatia 2).
 */
import { z } from "zod";

import { chaveDeNome } from "@/lib/leads/stage-editing";
import {
  FORMATO_DO_BLUEPRINT,
  TETO_DE_ITENS_DO_BLUEPRINT,
  VERSAO_DO_BLUEPRINT,
  type MotivoDeRecusa,
} from "@/lib/templates/blueprint";

/** O tipo que este arquivo carrega. Um tipo por arquivo (ver o envelope). */
export const TIPO_FUNIS = "funis";

/** Os mesmos tetos do POST de funil (`app/api/v1/pipelines/route.ts`). */
export const LIMITE_DO_NOME_DO_FUNIL = 80;
export const LIMITE_DA_DESCRICAO_DO_FUNIL = 280;
/** O mesmo teto do POST de etapa (`app/api/v1/pipelines/[id]/stages/route.ts`). */
export const LIMITE_DO_NOME_DA_ETAPA = 80;

/**
 * O passo de `position` das etapas, o mesmo do POST de funil: 1000 entre
 * colunas deixa espaço para o arrasto fracionário sem renumerar o quadro.
 */
export const PASSO_DA_POSICAO_DA_ETAPA = 1000;

/** O que a rota de export lê de `crm_pipelines`. */
export interface FunilExportavel {
  id: string;
  name: string;
  description: string | null;
}

/** O que a rota de export lê de `crm_stages`. */
export interface EtapaExportavel {
  pipeline_id: string;
  name: string;
  color: string | null;
  is_won: boolean;
  is_lost: boolean;
}

/** Uma etapa dentro do arquivo. Sem id, sem slug, sem posição numérica. */
export interface EtapaDoBlueprintDeFunil {
  nome: string;
  cor: string | null;
  is_won: boolean;
  is_lost: boolean;
}

/** Um funil dentro do arquivo: nome, descrição e as etapas NA ORDEM. */
export interface ItemDeFunil {
  nome: string;
  descricao: string | null;
  etapas: EtapaDoBlueprintDeFunil[];
}

export interface BlueprintDeFunis {
  formato: typeof FORMATO_DO_BLUEPRINT;
  versao: typeof VERSAO_DO_BLUEPRINT;
  tipo: typeof TIPO_FUNIS;
  /** ISO de quando o arquivo foi gerado. Informativo: o import não confia nele. */
  gerado_em: string;
  itens: ItemDeFunil[];
}

export type LeituraDoBlueprintDeFunis =
  | { ok: true; itens: ItemDeFunil[] }
  | { ok: false; motivo: MotivoDeRecusa; detalhes?: unknown };

/** Serializa os funis (já na ordem da tela) com as etapas agrupadas por funil. */
export function blueprintDeFunis(
  funis: readonly FunilExportavel[],
  etapas: readonly EtapaExportavel[],
  agora: Date = new Date(),
): BlueprintDeFunis {
  const porFunil = new Map<string, EtapaDoBlueprintDeFunil[]>();
  for (const etapa of etapas) {
    const lista = porFunil.get(etapa.pipeline_id) ?? [];
    lista.push({
      nome: etapa.name,
      cor: etapa.color ?? null,
      is_won: etapa.is_won,
      is_lost: etapa.is_lost,
    });
    porFunil.set(etapa.pipeline_id, lista);
  }

  return {
    formato: FORMATO_DO_BLUEPRINT,
    versao: VERSAO_DO_BLUEPRINT,
    tipo: TIPO_FUNIS,
    gerado_em: agora.toISOString(),
    itens: funis.map((funil) => ({
      nome: funil.name,
      descricao: funil.description ?? null,
      etapas: porFunil.get(funil.id) ?? [],
    })),
  };
}

/** `funis-AAAA-MM-DD.json`, o mesmo desenho do export de respostas rápidas. */
export function nomeDoArquivoDeFunis(agora: Date = new Date()): string {
  return `funis-${agora.toISOString().slice(0, 10)}.json`;
}

/**
 * O cabeçalho do envelope, validado ANTES dos itens — a mesma ordem (e o mesmo
 * motivo) do leitor de respostas rápidas:
 */
const cabecalhoSchema = z.object({
  formato: z.string(),
  versao: z.number(),
  tipo: z.string(),
  itens: z.unknown(),
});

const corSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .nullish()
  .transform((valor) => (valor === undefined ? null : valor));

const etapaSchema = z
  .object({
    nome: z.string().trim().min(1).max(LIMITE_DO_NOME_DA_ETAPA),
    cor: corSchema,
    /** Ausente = a mesma leitura do default da coluna (`false`). */
    is_won: z.boolean().default(false),
    is_lost: z.boolean().default(false),
  })
  // O CHECK `crm_stages_won_lost_mutex` do banco — recusar aqui é dizer o
  // motivo em português antes de o Postgres devolver um 23514 cru.
  .refine((etapa) => !(etapa.is_won && etapa.is_lost), {
    message: "The stage can't be both won and lost at the same time.",
  });

const funilSchema = z.object({
  nome: z.string().trim().min(1).max(LIMITE_DO_NOME_DO_FUNIL),
  descricao: z
    .string()
    .trim()
    .max(LIMITE_DA_DESCRICAO_DO_FUNIL)
    .nullish()
    .transform((valor) => (valor === undefined ? null : valor)),
  /** Funil sem etapa é quadro morto — o arquivo não pode gerar um. */
  etapas: z.array(etapaSchema).min(1).max(TETO_DE_ITENS_DO_BLUEPRINT),
});

/**
 * As duas marcas de fechamento são EXCLUSIVAS por funil no banco
 * (`uniq_crm_stages_pipeline_won` / `_lost`, parciais em `is_archived = false`). …
 */
const itensSchema = z
  .array(funilSchema)
  .min(1)
  .max(TETO_DE_ITENS_DO_BLUEPRINT)
  .superRefine((funis, ctx) => {
    funis.forEach((funil, indice) => {
      if (funil.etapas.filter((etapa) => etapa.is_won).length > 1) {
        ctx.addIssue({
          code: "custom",
          path: [indice, "etapas"],
          message: "The pipeline has more than one won stage.",
        });
      }
      if (funil.etapas.filter((etapa) => etapa.is_lost).length > 1) {
        ctx.addIssue({
          code: "custom",
          path: [indice, "etapas"],
          message: "The pipeline has more than one loss stage.",
        });
      }
    });
  });

/**
 * Lê um blueprint de fora. Nada do corpo é confiado: o cabeçalho diz o que o
 * arquivo é, e só depois os itens passam pelo schema.
 */
export function lerBlueprintDeFunis(bruto: unknown): LeituraDoBlueprintDeFunis {
  const cabecalho = cabecalhoSchema.safeParse(bruto);
  if (!cabecalho.success) return { ok: false, motivo: "formato" };
  if (cabecalho.data.formato !== FORMATO_DO_BLUEPRINT) return { ok: false, motivo: "formato" };
  if (cabecalho.data.versao !== VERSAO_DO_BLUEPRINT) return { ok: false, motivo: "versao" };
  if (cabecalho.data.tipo !== TIPO_FUNIS) return { ok: false, motivo: "tipo" };

  const itens = itensSchema.safeParse(cabecalho.data.itens);
  if (!itens.success) {
    return {
      ok: false,
      motivo: "itens",
      // Caminho + motivo, um por problema (teto de 20 para o corpo do erro não
      // repetir o arquivo inteiro quando todos os funis estão errados).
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

/** O sufixo da cópia: `Nome (importado)`, `Nome (importado 2)`, … */
const SUFIXO_DA_COPIA = " (importado)";

/** O nome com que o funil do arquivo nasce no destino. */
export function nomeDeCopia(nome: string, nomesExistentes: readonly string[]): string {
  const ocupados = new Set(nomesExistentes.map((existente) => chaveDeNome(existente)));
  for (const candidato of nomesDaCadeia(nome)) {
    if (!ocupados.has(chaveDeNome(candidato))) return candidato;
  }
  throw new Error("unreachable: the chain of names is infinite");
}

/** `Nome`, `Nome (importado)`, `Nome (importado 2)`, … — cortados no teto de 80. */
function* nomesDaCadeia(nome: string): Generator<string> {
  const limpo = nome.trim();
  yield limpo;
  for (let n = 1; ; n++) {
    const sufixo = n === 1 ? SUFIXO_DA_COPIA : ` (importado ${n})`;
    yield `${limpo.slice(0, LIMITE_DO_NOME_DO_FUNIL - sufixo.length).trimEnd()}${sufixo}`;
  }
}

/** Um funil que já está no destino, com as etapas VIVAS na ordem do quadro. */
export interface FunilDoDestino {
  name: string;
  is_archived: boolean;
  etapas: readonly EtapaDoBlueprintDeFunil[];
}

/** O que o arquivo leva de uma etapa, numa forma comparável (nome na régua da tela). */
function assinaturaDasEtapas(etapas: readonly EtapaDoBlueprintDeFunil[]): string {
  return JSON.stringify(
    etapas.map((etapa) => [
      chaveDeNome(etapa.nome),
      etapa.cor?.toLowerCase() ?? null,
      etapa.is_won,
      etapa.is_lost,
    ]),
  );
}

/** ⚠️ APLICAR O MESMO ARQUIVO DUAS VEZES NÃO DUPLICA. */
export function funilJaAplicado(
  item: ItemDeFunil,
  existentes: readonly FunilDoDestino[],
): boolean {
  const assinatura = assinaturaDasEtapas(item.etapas);
  for (const candidato of nomesDaCadeia(item.nome)) {
    const chave = chaveDeNome(candidato);
    const ocupantes = existentes.filter((funil) => chaveDeNome(funil.name) === chave);
    if (ocupantes.length === 0) return false;
    if (
      ocupantes.some(
        (funil) => !funil.is_archived && assinaturaDasEtapas(funil.etapas) === assinatura,
      )
    ) {
      return true;
    }
  }
  return false;
}
