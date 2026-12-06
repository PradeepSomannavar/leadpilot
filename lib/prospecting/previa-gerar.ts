import type pg from "pg";

import { generateFormOutreach } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { env } from "@/lib/env";
import {
  candidateStrategy,
  coldOutreachInstruction,
  buildOutreachData,
  scoreCandidate,
  type LeadStrategy,
  type CampaignOffer,
  type Score,
} from "./estrategia-site";
import {
  salespersonVoiceBlock,
  organizationPersonalization,
  type ProspectingPersonalization,
} from "./personalizar";
import { auditKey, type SavedPreview } from "./previa";
import { campaignConfigSchema, type Prospect } from "./schema";
import { effectiveSite } from "./site-efetivo";

export interface PreviewRow {
  id: string;
  data: Prospect;
  status: string;
  contact_id: string | null;
  config: unknown;
  search: { niche?: string } | null;
}

/** Why no preview was produced — the route translates to 409/422; preparation only records it. */
export type NoPreviewReason = "auditoria_pendente" | "sem_agente" | "ia_falhou";

export type PreviewResult =
  | {
      ok: true;
      texto: string;
      previa: SavedPreview;
      estrategia: LeadStrategy;
      score: Score;
    }
  | { ok: false; motivo: NoPreviewReason; detalhe?: string };

export async function generateCandidatePreview(
  pool: pg.Pool,
  org: string,
  row: PreviewRow,
  options: {
    personalizacao?: ProspectingPersonalization;
  } = {},
): Promise<PreviewResult> {
  const site = effectiveSite(row.data, new Date().toISOString());
  if (!site) return { ok: false, motivo: "auditoria_pendente" };
  const cfg = row.config ? campaignConfigSchema.safeParse(row.config) : null;
  if (!cfg?.success || !cfg.data.agent_id) return { ok: false, motivo: "sem_agente" };

  const offers = (cfg.data.ofertas ?? ["site"]) as CampaignOffer[];
  const customization = options.personalizacao ?? (await organizationPersonalization(pool, org));
  const strategy = candidateStrategy(row.data, site, {
    ofertas: offers,
    nicho: row.search?.niche ?? row.data.category ?? "",
    sobrescritaVocabulario: customization.vocabulario ?? null,
    status: row.status,
  });
  const generated = await generateFormOutreach(pool, llmEdgeConfigFromEnv(env), {
    tenantId: org,
    agentId: cfg.data.agent_id,
    leadId: row.contact_id ?? null,
    instrucao: coldOutreachInstruction(
      cfg.data.instruction,
      cfg.data.qualification,
      salespersonVoiceBlock(customization) || undefined,
      strategy,
      cfg.data.exit_offer !== "first_message",
    ),
    origem: "Company search",
    origemDaAbordagem: "prospeccao_fria",
    dados: buildOutreachData(row.data, cfg.data.exit_offer !== "first_message" ? null : site),
  });
  if (!generated.ok) return { ok: false, motivo: "ia_falhou", detalhe: generated.reason };

  const score = scoreCandidate(
    row.data.rating,
    row.data.reviews,
    site.classe,
    offers[0] ?? "site",
    site.provisorio ?? false,
  );
  const preview: SavedPreview = {
    texto: generated.texto,
    baseada_em: auditKey(row.data) ?? `${site.classe}@derivado`,
    gerada_em: new Date().toISOString(),
    agente_id: cfg.data.agent_id,
    ...(cfg.data.briefing_editado_em ? { briefing_editado_em: cfg.data.briefing_editado_em } : {}),
  };
  return { ok: true, texto: generated.texto, previa: preview, estrategia: strategy, score };
}
