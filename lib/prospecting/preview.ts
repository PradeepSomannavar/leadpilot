import { z } from "zod";

import { isAggregator, isMissingSite, type SiteEnrichment } from "./site-classify";
import { effectiveSite } from "./site-effective";

export const savedPreviewSchema = z.object({
  texto: z.string().min(1).max(4000),
  baseada_em: z.string().min(1).max(160),
  gerada_em: z.string().min(1).max(40),
  agente_id: z.string().uuid(),
  briefing_editado_em: z.string().max(40).optional(),
});
export type SavedPreview = z.infer<typeof savedPreviewSchema>;

export interface PreviewData {
  website: string | null;
  site?: SiteEnrichment | null;
  previa?: SavedPreview | null;
}

export function auditKey(data: Pick<PreviewData, "website" | "site">): string | null {
  const stored = data.site;
  if (stored) return `${stored.classe}@${stored.verificado_em}`;
  if (isMissingSite(data.website)) return "sem-site@derivado";
  if (isAggregator(data.website)) return "agregador@derivado";
  return null;
}

export function validPreview(data: PreviewData): SavedPreview | null {
  if (!data.previa) return null;
  const parsed = savedPreviewSchema.safeParse(data.previa);
  if (!parsed.success) return null;
  const key = auditKey(data);
  if (!key || parsed.data.baseada_em !== key) return null;
  return parsed.data;
}

export function agentPreview(
  data: PreviewData,
  agentId: string,
  briefingEditedIn?: string,
): SavedPreview | null {
  const preview = validPreview(data);
  if (!preview || preview.agente_id !== agentId) return null;
  return preview.briefing_editado_em === briefingEditedIn ? preview : null;
}

export async function savePreview(
  db: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  args: {
    organizationId: string;
    campaignId: string;
    candidateId: string;
    previa: SavedPreview;
  },
): Promise<void> {
  await db.query(
    "update prospecting_candidates set data = coalesce(data,'{}'::jsonb) || jsonb_build_object('previa',$4::jsonb), updated_at=now() where organization_id=$1 and campaign_id=$2 and id=$3",
    [args.organizationId, args.campaignId, args.candidateId, JSON.stringify(args.previa)],
  );
}

export function pendingPreview(
  c: {
    data: PreviewData;
    status?: string | null;
    selected?: boolean | null;
  },
  nowIso: string,
): boolean {
  if (c.selected === false) return false;
  if (c.status !== "new" && c.status !== "queued") return false;
  if (c.data.previa) return false;
  const site = effectiveSite(c.data, nowIso);
  return !!site && !(site.provisorio ?? false);
}
