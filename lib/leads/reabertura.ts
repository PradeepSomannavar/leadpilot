
import { traduzir } from "@/lib/i18n/dicionario";
import { CAMPOS_COPIAVEIS_NA_RETOMADA, pipelineConfigPatchSchema } from "@/lib/schemas/settings";


export type ModoReabertura = "mesmo_registro" | "novo_negocio";


export const MODO_REABERTURA_PADRAO: ModoReabertura = "mesmo_registro";


export const CODIGO_REABERTURA_CRIA_NOVO = "reabertura_cria_novo";


export const RECUSA_REABERTURA_CRIA_NOVO =
  "This pipeline resumes as a new deal: moving a closed deal to an open stage doesn't reopen it. Use POST /api/v1/leads/{id}/retomar to create the new attempt.";


export const RECUSA_RETOMADA_LEAD_ABERTO =
  "This deal is already open: resuming creates a NEW deal from a closed one. To change stages, move the deal that already exists.";


export const RECUSA_RETOMADA_ETAPA_INDISPONIVEL =
  "The chosen stage isn't available for resuming: choose an open stage in this pipeline.";


export const RECUSA_RETOMADA_SEM_ETAPA =
  "This pipeline has no open stage to receive the new attempt.";


export interface RecusaDeReabertura {
  codigo: string;
  mensagem: string;
}


export function modoDeReabertura(settings: unknown): ModoReabertura {
  const raw = (settings as { reabertura?: unknown } | null | undefined)?.reabertura;
  const read = pipelineConfigPatchSchema.shape.reabertura.safeParse(raw);
  return read.success && read.data ? read.data : MODO_REABERTURA_PADRAO;
}


export const CAMPOS_COPIAVEIS = CAMPOS_COPIAVEIS_NA_RETOMADA;

export type CampoCopiavel = (typeof CAMPOS_COPIAVEIS)[number];


export const CAMPOS_PADRAO_DA_RETOMADA: readonly CampoCopiavel[] = ["custom_fields", "tags"];


export function camposCopiadosNaRetomada(settings: unknown): CampoCopiavel[] {
  const raw = (settings as { reabertura_campos?: unknown } | null | undefined)?.reabertura_campos;
  if (!Array.isArray(raw)) return [...CAMPOS_PADRAO_DA_RETOMADA];
  return raw.filter((c): c is CampoCopiavel =>
    (CAMPOS_COPIAVEIS as readonly string[]).includes(c as string),
  );
}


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
