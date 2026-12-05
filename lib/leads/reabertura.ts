
import { translate } from "@/lib/i18n/dicionario";
import { CAMPOS_COPIAVEIS_NA_RETOMADA, pipelineConfigPatchSchema } from "@/lib/schemas/settings";


export type ModoReabertura = "mesmo_registro" | "novo_negocio";


export const MODO_REABERTURA_PADRAO: ModoReabertura = "mesmo_registro";


export const REOPEN_CREATES_NEW_CODE = "reabertura_cria_novo";


export const REOPEN_CREATES_NEW_REJECTION =
  "This pipeline resumes as a new deal: moving a closed deal to an open stage doesn't reopen it. Use POST /api/v1/leads/{id}/retomar to create the new attempt.";


export const RESUME_OPEN_LEAD_REJECTION =
  "This deal is already open: resuming creates a NEW deal from a closed one. To change stages, move the deal that already exists.";


export const RESUME_STAGE_UNAVAILABLE_REJECTION =
  "The chosen stage isn't available for resuming: choose an open stage in this pipeline.";


export const RESUME_NO_STAGE_REJECTION =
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


export const COPYABLE_FIELDS = CAMPOS_COPIAVEIS_NA_RETOMADA;

export type CopyableField = (typeof COPYABLE_FIELDS)[number];


export const DEFAULT_RESUME_FIELDS: readonly CopyableField[] = ["custom_fields", "tags"];


export function fieldsCopiedOnResume(settings: unknown): CopyableField[] {
  const raw = (settings as { reabertura_campos?: unknown } | null | undefined)?.reabertura_campos;
  if (!Array.isArray(raw)) return [...DEFAULT_RESUME_FIELDS];
  return raw.filter((c): c is CopyableField =>
    (COPYABLE_FIELDS as readonly string[]).includes(c as string),
  );
}


export function recusaReabertura(p: {
  modo: ModoReabertura;
  statusAtual: string | null | undefined;
  etapaDestino: { is_won?: boolean | null; is_lost?: boolean | null };
  idioma?: Parameters<typeof translate>[1];
}): RecusaDeReabertura | null {
  if (p.modo !== "novo_negocio") return null;
  if ((p.statusAtual ?? "open") === "open") return null;
  if (p.etapaDestino.is_won || p.etapaDestino.is_lost) return null;
  return {
    codigo: REOPEN_CREATES_NEW_CODE,
    mensagem: translate(REOPEN_CREATES_NEW_REJECTION, p.idioma ?? "en"),
  };
}
