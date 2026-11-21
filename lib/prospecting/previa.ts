/**
 * A PRÉVIA GUARDADA (B1): a copy que a tela gerou, o veredito em que ela se
 * apoiou e a hora.
 */
import { z } from "zod";

import { ehAgregador, ehSemSite, type SiteEnrichment } from "./site-classify";
import { siteEfetivo } from "./site-efetivo";

/** O que a tela guardou: a copy + a âncora da auditoria + quando + o agente que a escreveu. */
export const previaSalvaSchema = z.object({
  texto: z.string().min(1).max(4000),
  /** `chaveDaAuditoria` no momento da geração — nunca um instante solto. */
  baseada_em: z.string().min(1).max(160),
  gerada_em: z.string().min(1).max(40),
  agente_id: z.string().uuid(),
  /** `config.briefing_editado_em` da campanha com que a prévia foi escrita; ausente = texto nunca editado. */
  briefing_editado_em: z.string().max(40).optional(),
});
export type PreviaSalva = z.infer<typeof previaSalvaSchema>;

/** O que `chaveDaAuditoria` e `previaValida` precisam de um candidato. */
export interface DadosDaPrevia {
  website: string | null;
  site?: SiteEnrichment | null;
  previa?: PreviaSalva | null;
}

/**
 * A chave da auditoria de um candidato, ou `null` quando ele ainda depende de
 * rede (sem veredito gravado e com site na web).
 */
export function chaveDaAuditoria(data: Pick<DadosDaPrevia, "website" | "site">): string | null {
  const gravado = data.site;
  if (gravado) return `${gravado.classe}@${gravado.verificado_em}`;
  if (ehSemSite(data.website)) return "sem-site@derivado";
  if (ehAgregador(data.website)) return "agregador@derivado";
  return null;
}

/**
 * A prévia do candidato SE ela ainda vale: bem-formada e ancorada na auditoria
 * atual.
 */
export function previaValida(data: DadosDaPrevia): PreviaSalva | null {
  if (!data.previa) return null;
  const parsed = previaSalvaSchema.safeParse(data.previa);
  if (!parsed.success) return null;
  const chave = chaveDaAuditoria(data);
  if (!chave || parsed.data.baseada_em !== chave) return null;
  return parsed.data;
}

/**
 * A prévia que o ENVIO pode usar: válida (ancorada na auditoria atual) E escrita
 * pelo MESMO agente que vai enviar.
 */
export function previaDoAgente(
  data: DadosDaPrevia,
  agenteId: string,
  briefingEditadoEm?: string,
): PreviaSalva | null {
  const previa = previaValida(data);
  if (!previa || previa.agente_id !== agenteId) return null;
  return previa.briefing_editado_em === briefingEditadoEm ? previa : null;
}

/**
 * Grava a prévia no candidato: merge de UMA chave (`data || jsonb_build_object`)
 * — as outras chaves de `data` (site, endereço…) ficam intactas.
 */
export async function gravarPrevia(
  db: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  args: {
    organizationId: string;
    campaignId: string;
    candidateId: string;
    previa: PreviaSalva;
  },
): Promise<void> {
  await db.query(
    "update prospecting_candidates set data = coalesce(data,'{}'::jsonb) || jsonb_build_object('previa',$4::jsonb), updated_at=now() where organization_id=$1 and campaign_id=$2 and id=$3",
    [args.organizationId, args.campaignId, args.candidateId, JSON.stringify(args.previa)],
  );
}

/**
 * A prévia ainda está POR GERAR para este candidato? É a régua do preparo
 * automático (`preparo.ts`) E da tela (contador, "Gerando prévia…", recarga …
 */
export function previaPorGerar(
  c: {
    data: DadosDaPrevia;
    status?: string | null;
    selected?: boolean | null;
  },
  agoraIso: string,
): boolean {
  if (c.selected === false) return false;
  if (c.status !== "new" && c.status !== "queued") return false;
  if (c.data.previa) return false;
  const site = siteEfetivo(c.data, agoraIso);
  return !!site && !(site.provisorio ?? false);
}
