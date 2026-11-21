/** RETOMAR UM NEGÓCIO PERDIDO — a escolha POR FUNIL (issue #1538). */
import { traduzir } from "@/lib/i18n/dicionario";
import { CAMPOS_COPIAVEIS_NA_RETOMADA, pipelineConfigPatchSchema } from "@/lib/schemas/settings";

/** Os dois modos aceitos em `settings.reabertura`. */
export type ModoReabertura = "mesmo_registro" | "novo_negocio";

/** O modo de quem não declarou nada: o comportamento de antes desta issue. */
export const MODO_REABERTURA_PADRAO: ModoReabertura = "mesmo_registro";

/**
 * O código de wire que TODOS os caminhos devolvem quando a escrita reabriria
 * um negócio encerrado num funil `novo_negocio` — arrasto, lote, IA, automação …
 */
export const CODIGO_REABERTURA_CRIA_NOVO = "reabertura_cria_novo";

/**
 * A recusa, UMA string para todos os call sites — mesma doutrina de
 * `RECUSA_DE_TROCA_DE_FUNIL`:
 */
export const RECUSA_REABERTURA_CRIA_NOVO =
  "This pipeline resumes as a new deal: moving a closed deal to an open stage doesn't reopen it. Use POST /api/v1/leads/{id}/retomar to create the new attempt.";

/** A retomada recusa quem aponta para um negócio que NÃO está encerrado. */
export const RECUSA_RETOMADA_LEAD_ABERTO =
  "This deal is already open: resuming creates a NEW deal from a closed one. To change stages, move the deal that already exists.";

/** Etapa de fechamento ou arquivada não recebe a nova tentativa. */
export const RECUSA_RETOMADA_ETAPA_INDISPONIVEL =
  "The chosen stage isn't available for resuming: choose an open stage in this pipeline.";

/** Sem `stage_id`, a retomada cai aqui quando o funil não tem etapa aberta. */
export const RECUSA_RETOMADA_SEM_ETAPA =
  "This pipeline has no open stage to receive the new attempt.";

/** A resposta de quem recusou: o mesmo par em rota (`fail`) e em handler (`ApiError`). */
export interface RecusaDeReabertura {
  codigo: string;
  mensagem: string;
}

/**
 * A escolha do funil. Qualquer coisa que não seja `"novo_negocio"` — ausente,
 * `null`, número, objeto, o modo antigo — cai no padrão de antes da issue …
 */
export function modoDeReabertura(settings: unknown): ModoReabertura {
  const bruto = (settings as { reabertura?: unknown } | null | undefined)?.reabertura;
  const lido = pipelineConfigPatchSchema.shape.reabertura.safeParse(bruto);
  return lido.success && lido.data ? lido.data : MODO_REABERTURA_PADRAO;
}

/**
 * Os campos que a retomada copia da origem — a parte configurável do pedido
 * ("quais campos copiar é configurável").
 */
export const CAMPOS_COPIAVEIS = CAMPOS_COPIAVEIS_NA_RETOMADA;

export type CampoCopiavel = (typeof CAMPOS_COPIAVEIS)[number];

/** O piso da issue: `custom_fields` e tags, que a proposta nomeia. */
export const CAMPOS_PADRAO_DA_RETOMADA: readonly CampoCopiavel[] = ["custom_fields", "tags"];

/** Lê `settings.reabertura_campos`. Sem a chave, o piso da proposta; */
export function camposCopiadosNaRetomada(settings: unknown): CampoCopiavel[] {
  const bruto = (settings as { reabertura_campos?: unknown } | null | undefined)?.reabertura_campos;
  if (!Array.isArray(bruto)) return [...CAMPOS_PADRAO_DA_RETOMADA];
  return bruto.filter((c): c is CampoCopiavel =>
    (CAMPOS_COPIAVEIS as readonly string[]).includes(c as string),
  );
}

/** O veredito dos caminhos que escrevem etapa. */
export function recusaReabertura(p: {
  modo: ModoReabertura;
  statusAtual: string | null | undefined;
  etapaDestino: { is_won?: boolean | null; is_lost?: boolean | null };
  idioma?: Parameters<typeof traduzir>[1];
}): RecusaDeReabertura | null {
  if (p.modo !== "novo_negocio") return null;
  if ((p.statusAtual ?? "open") === "open") return null;
  if (p.etapaDestino.is_won || p.etapaDestino.is_lost) return null;
  return {
    codigo: CODIGO_REABERTURA_CRIA_NOVO,
    mensagem: traduzir(RECUSA_REABERTURA_CRIA_NOVO, p.idioma ?? "en"),
  };
}
