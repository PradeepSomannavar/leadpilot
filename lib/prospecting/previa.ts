import { z } from "zod";

import { ehAgregador, ehSemSite, type SiteEnrichment } from "./site-classify";
import { siteEfetivo } from "./site-efetivo";

export const previaSalvaSchema = z.object({
  texto: z.string().min(1).max(4000),
  baseada_em: z.string().min(1).max(160),
  gerada_em: z.string().min(1).max(40),
  agente_id: z.string().uuid(),
  briefing_editado_em: z.string().max(40).optional(),
});
export type PreviaSalva = z.infer<typeof previaSalvaSchema>;

export interface DadosDaPrevia {
  website: string | null;
  site?: SiteEnrichment | null;
  previa?: PreviaSalva | null;
}

export function chaveDaAuditoria(data: Pick<DadosDaPrevia, "website" | "site">): string | null {
  const stored = data.site;
  if (stored) return `${stored.classe}@${stored.verificado_em}`;
  if (ehSemSite(data.website)) return "sem-site@derivado";
  if (ehAgregador(data.website)) return "agregador@derivado";
  return null;
}

export function previaValida(data: DadosDaPrevia): PreviaSalva | null {
  if (!data.previa) return null;
  const parsed = previaSalvaSchema.safeParse(data.previa);
  if (!parsed.success) return null;
  const key = chaveDaAuditoria(data);
  if (!key || parsed.data.baseada_em !== key) return null;
  return parsed.data;
}

export function previaDoAgente(
  data: DadosDaPrevia,
  agentId: string,
  briefingEditedIn?: string,
): PreviaSalva | null {
  const preview = previaValida(data);
  if (!preview || preview.agente_id !== agentId) return null;
  return preview.briefing_editado_em === briefingEditedIn ? preview : null;
}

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

export function previaPorGerar(
  c: {
    data: DadosDaPrevia;
    status?: string | null;
    selected?: boolean | null;
  },
  nowIso: string,
): boolean {
  if (c.selected === false) return false;
  if (c.status !== "new" && c.status !== "queued") return false;
  if (c.data.previa) return false;
  const site = siteEfetivo(c.data, nowIso);
  return !!site && !(site.provisorio ?? false);
}
