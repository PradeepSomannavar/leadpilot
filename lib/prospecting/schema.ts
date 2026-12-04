import { z } from "zod";

import type { SiteEnrichment } from "@/lib/prospecting/site-classify";
import type { PreviaSalva } from "@/lib/prospecting/previa";
import {
  problemaNaMidiaDaAbordagem,
} from "@/lib/prospecting/midia-da-abordagem";
import {
  problemaNoTextoDaSaida,
  TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA,
} from "@/lib/prospecting/rodape-de-saida";
import { normalizarTags, TAMANHO_MAXIMO_DA_TAG } from "@/lib/contacts/tag-normalizada";

const LIMIT_DAILY = z.number().int().min(1).max(50);
const INTERVAL_MINUTES = z.number().int().min(5).max(1440);

export const TAMANHO_MINIMO_DO_BRIEFING = 10;
export const TAMANHO_MAXIMO_DO_BRIEFING = 2000;

export const OFERTAS_DA_CAMPANHA = ["site", "automacao_crm", "automacao_n8n"] as const;
export const ofertasDaCampanhaSchema = z
  .array(z.enum(OFERTAS_DA_CAMPANHA))
  .min(1)
  .max(3)
  .default(["site"]);

export const briefingDaCampanhaSchema = z
  .object({
    instruction: z
      .string()
      .trim()
      .min(TAMANHO_MINIMO_DO_BRIEFING)
      .max(TAMANHO_MAXIMO_DO_BRIEFING),
    qualification: z
      .string()
      .trim()
      .min(TAMANHO_MINIMO_DO_BRIEFING)
      .max(TAMANHO_MAXIMO_DO_BRIEFING),
    ofertas: z.array(z.enum(OFERTAS_DA_CAMPANHA)).min(1).max(3),
  })
  .strict();
export type OfertaDaCampanha = (typeof OFERTAS_DA_CAMPANHA)[number];

export const ROTULOS_DAS_OFERTAS = {
  site: "Professional website",
  automacao_crm: "Support automation (CRM)",
  automacao_n8n: "Automations and integrations (N8N)",
} as const satisfies Record<OfertaDaCampanha, string>;

export const CONTACT_TAGS_MAXIMO = 5;
const contactTagsSchema = z
  .array(z.string().max(TAMANHO_MAXIMO_DA_TAG))
  .max(CONTACT_TAGS_MAXIMO)
  .transform((tags) => normalizarTags(tags));

export function problemaNasEtiquetas(text: string): "demais" | "longa" | null {
  const parts = text.split(",").map((part) => part.trim());
  if (parts.some((partLocal) => partLocal.length > TAMANHO_MAXIMO_DA_TAG)) return "longa";
  return normalizarTags(parts).length > CONTACT_TAGS_MAXIMO ? "demais" : null;
}

export function etiquetasDoNicho(nicheLocal: string): string[] {
  return problemaNasEtiquetas(nicheLocal) === null ? normalizarTags(nicheLocal.split(",")) : [];
}

export const campaignConfigSchema = z
  .object({
    agent_id: z.string().uuid(),
    channel_session_id: z.string().uuid(),
    pipeline_id: z.string().uuid(),
    stage_id: z.string().uuid(),
    qualified_stage_id: z.string().uuid(),
    instruction: z
      .string()
      .trim()
      .min(TAMANHO_MINIMO_DO_BRIEFING)
      .max(TAMANHO_MAXIMO_DO_BRIEFING),
    qualification: z
      .string()
      .trim()
      .min(TAMANHO_MINIMO_DO_BRIEFING)
      .max(TAMANHO_MAXIMO_DO_BRIEFING),
    ofertas: ofertasDaCampanhaSchema,
    daily_limit: LIMIT_DAILY.default(10),
    interval_minutes: INTERVAL_MINUTES.default(15),
    legal_basis_ref: z.string().trim().min(3).max(500),
    funnel_entry: z.enum(["on_start", "on_send"]).default("on_start"),
    exit_offer: z.enum(["first_message", "second_message"]).default("first_message"),
    texto_da_saida: z
      .string()
      .trim()
      .max(
        TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA,
        `The stop option's text has up to ${TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA} characters.`,
      )
      .refine((textLocal) => problemaNoTextoDaSaida(textLocal) === null, {
        message:
          "The stop option's text must contain the word the person replies with to opt out (PARAR, BAJA or STOP) and can't have a link.",
      })
      .optional(),
    contact_tags: contactTagsSchema.optional(),
    arquivada_em: z.string().datetime().optional(),
    midia_da_abordagem: z
      .object({
        storage_path: z.string().trim().min(1).max(500),
        media_mime: z.string().trim().min(3).max(120),
        media_size_bytes: z.number().int().positive(),
      })
      .strict()
      .superRefine((media, ctx) => {
        const reason = problemaNaMidiaDaAbordagem(media);
        if (reason) ctx.addIssue({ code: z.ZodIssueCode.custom, message: reason });
      })
      .optional(),
    briefing_editado_em: z.string().datetime().optional(),
  })
  .strict();
export const searchSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    niche: z.string().trim().min(2).max(120),
    location: z.string().trim().min(2).max(160),
    limit: z.number().int().min(1).max(100).default(20),
    budget_usd: z.number().min(0.5).max(10).default(1),
    enrich: z.boolean().default(true),
    avaliar_site: z.boolean().default(true),
    gerar_previa: z.boolean().default(true),
  })
  .strict();
export const prospectingInputSchema = z.discriminatedUnion("action", [
  z
    .object({ action: z.literal("configure"), api_key: z.string().trim().min(10).max(500) })
    .strict(),
  z
    .object({ action: z.literal("search"), search: searchSchema, request_id: z.string().uuid() })
    .strict(),
  z
    .object({ action: z.literal("start"), id: z.string().uuid(), config: campaignConfigSchema })
    .strict(),
  z.object({ action: z.literal("pause"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("resume"), id: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal("adjust_pace"),
      id: z.string().uuid(),
      daily_limit: LIMIT_DAILY,
      interval_minutes: INTERVAL_MINUTES,
    })
    .strict(),
  z
    .object({
      action: z.literal("select"),
      id: z.string().uuid(),
      candidate_ids: z.array(z.string().uuid()).min(1).max(5000),
      selected: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal("select_in_queue"),
      id: z.string().uuid(),
      candidate_ids: z.array(z.string().uuid()).min(1).max(5000),
      selected: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal("adjust_tags"),
      id: z.string().uuid(),
      contact_tags: contactTagsSchema,
    })
    .strict(),
  z.object({ action: z.literal("discard_unselected"), id: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal("edit_briefing"),
      id: z.string().uuid(),
      instruction: briefingDaCampanhaSchema.shape.instruction,
      qualification: briefingDaCampanhaSchema.shape.qualification,
      ofertas: briefingDaCampanhaSchema.shape.ofertas,
    })
    .strict(),
  z
    .object({
      action: z.literal("reanalisar_site"),
      id: z.string().uuid(),
      candidate_ids: z.array(z.string().uuid()).min(1).max(50),
    })
    .strict(),
// Outreach preview (spec 24): generates copy WITHOUT sending. Read-only —
// no audit (no mutation); the cost appears in `llm_calls`. Outside the allowlist.
  z
    .object({
      action: z.literal("prever_abordagem"),
      id: z.string().uuid(),
      candidate_id: z.string().uuid(),
    })
    .strict(),
  z.object({ action: z.literal("verificar_sites"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("completar_fichas"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("arquivar"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("desarquivar"), id: z.string().uuid() }).strict(),
]);
export type CampaignConfig = z.infer<typeof campaignConfigSchema>;
export type CampaignPace = Pick<CampaignConfig, "daily_limit" | "interval_minutes">;
export type CampaignBriefing = Pick<CampaignConfig, "instruction" | "qualification" | "ofertas">;
export type SearchInput = z.infer<typeof searchSchema>;
export interface BuscaDaPlanilha {
  origem: "importacao";
  name: string;
  niche: string;
  arquivo_bytes: number;
  linhas: number;
  origem_da_lista: string;
  avaliar_site: boolean;
  gerar_previa: boolean;
}
const BOX_OF_FORM = z
  .enum(["true", "false"])
  .default("true")
  .transform((v) => v === "true");
export const importarPlanilhaCamposSchema = z
  .object({
    request_id: z.string().uuid(),
    name: z.string().trim().min(2).max(120),
    niche: z.string().trim().min(2).max(120),
    origem_da_lista: z.string().trim().min(3).max(500),
    avaliar_site: BOX_OF_FORM,
    gerar_previa: BOX_OF_FORM,
    previa: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
  })
  .strict()
  .transform((c) => ({ ...c, gerar_previa: c.avaliar_site && c.gerar_previa }));
export type ImportarPlanilhaCampos = z.output<typeof importarPlanilhaCamposSchema>;
export const RAZAO_NAO_SELECIONADA = "Not selected by the operator.";
export function razaoDeAbordarSelecionado(selected: boolean): string | null {
  return selected ? null : RAZAO_NAO_SELECIONADA;
}
export interface VereditoWhatsapp {
  existe: boolean;
  verificado_em: string;
}
export interface Prospect {
  key: string;
  name: string;
  phone: string | null;
  website: string | null;
  category: string | null;
  address: string | null;
  maps_url: string | null;
  rating: number | null;
  reviews: number | null;
  emails: string[];
  socials: string[];
  site?: SiteEnrichment | null;
  previa?: PreviaSalva | null;
  whatsapp?: VereditoWhatsapp | null;
  briefing?: Partial<CampaignBriefing> | null;
}

export function normalizeProspectPhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, "");
  if (!raw.startsWith("+") && [10, 11].includes(digits.length)) digits = `55${digits}`;
  if (/^55\d{10,11}$/.test(digits)) return `+${digits}`;
  if (raw.startsWith("+") && /^\d{8,15}$/.test(digits) && !digits.startsWith("55")) {
    return `+${digits}`;
  }
  return null;
}

export function normalizeProspect(item: Record<string, unknown>): Prospect | null {
  const str = (key: string, limit = 500) =>
    typeof item[key] === "string" ? (item[key] as string).trim().slice(0, limit) : null;
  const name = str("title", 200);
  const place = str("placeId", 200);
  if (!name || !place || item.permanentlyClosed === true || item.temporarilyClosed === true)
    return null;
  const raw = str("phoneUnformatted") || str("phone") || "";
  const phone = normalizeProspectPhone(raw);
  const urls = (key: string) =>
    Array.isArray(item[key])
      ? (item[key] as unknown[])
          .filter((v): v is string => typeof v === "string" && v.length < 500)
          .slice(0, 5)
      : [];
  return {
    key: place,
    name,
    phone,
    website: str("website"),
    category: str("categoryName"),
    address: str("address"),
    maps_url: str("url"),
    rating: typeof item.totalScore === "number" ? item.totalScore : null,
    reviews: typeof item.reviewsCount === "number" ? item.reviewsCount : null,
    emails: urls("emails"),
    socials: ["instagrams", "facebooks", "linkedIns"].flatMap(urls),
  };
}

export function safePublicLink(value: string | null): string | undefined {
  try {
    const u = new URL(value ?? "");
    return ["http:", "https:"].includes(u.protocol) ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** Public business context shared by prospecting and the Inbox; no raw provider payload. */
export const siteEnrichmentSchema = z.object({
  ver: z.literal(1),
  classe: z.enum(["agregador", "sem-site", "site-ok", "site-ruim", "ssl-invalido", "fora-do-ar", "nao-medido"]),
  problemas: z.array(z.string().max(60)).max(20),
  checklist: z.object({
    tem: z.array(z.string().max(30)).max(12),
    falta: z.array(z.string().max(30)).max(12),
    inconclusivo: z.boolean().optional(),
  }),
  final_url: z.string().max(500).nullable(),
  http_status: z.number().int().min(100).max(599).nullable(),
  tempo_ms: z.number().int().min(0).max(60000),
  conteudo_resumo: z.string().max(1500).nullable(),
  pagespeed: z
    .object({
      nota: z.number().int().min(0).max(100),
      lcp: z.string().max(30).nullable(),
      medida_em: z.string().max(40),
    })
    .nullable(),
  verificado_em: z.string().max(40),
  provisorio: z.boolean().default(false),
  tentativas: z.number().int().min(0).max(99).default(0),
});
export type SiteEnrichmentValidado = z.infer<typeof siteEnrichmentSchema>;
export const prospectEnrichmentSchema = z.object({
  name: z.string().max(200),
  category: z.string().max(500).nullable(),
  address: z.string().max(500).nullable(),
  website: z.string().max(500).nullable(),
  maps_url: z.string().max(500).nullable(),
  rating: z.number().min(0).max(5).nullable(),
  reviews: z.number().int().nonnegative().nullable(),
  emails: z.array(z.string().max(500)).max(5),
  socials: z.array(z.string().max(500)).max(15),
  site: siteEnrichmentSchema.optional(),
});
export type ProspectEnrichment = z.infer<typeof prospectEnrichmentSchema>;
