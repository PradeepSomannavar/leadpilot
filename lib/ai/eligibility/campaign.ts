
import { z } from "zod";

export const CAMPAIGN_MATCH_TYPES = ["contains", "starts_with"] as const;

export const whatsappCampaignSchema = z.object({

  id: z.string().min(1).max(64),

  label: z.string().min(1).max(120).optional(),
  match: z.object({
    tipo: z.enum(CAMPAIGN_MATCH_TYPES),

    valor: z.string().min(3).max(400),
  }),

  agent_id: z.string().uuid().optional(),

  segmento: z.string().min(1).max(64).optional(),

  channel_session_id: z.string().uuid().optional(),
});
export type WhatsappCampaign = z.infer<typeof whatsappCampaignSchema>;


export function parseCampaigns(raw: unknown): WhatsappCampaign[] {
  if (!Array.isArray(raw)) return [];
  const out: WhatsappCampaign[] = [];
  for (const item of raw.slice(0, 100)) {
    const parsed = whatsappCampaignSchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}


export function normalizeForMatching(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}


export function matchCampaign(
  text: string | null,
  campaigns: WhatsappCampaign[],
  channelSessionId: string,
): WhatsappCampaign | null {
  if (!text || text.trim() === "") return null;
  const target = normalizeForMatching(text);
  if (target === "") return null;

  for (const c of campaigns) {
    if (c.channel_session_id !== undefined && c.channel_session_id !== channelSessionId) continue;
    const value = normalizeForMatching(c.match.valor);
    if (value === "") continue;
    const matches = c.match.tipo === "starts_with" ? target.startsWith(value) : target.includes(value);
    if (matches) return c;
  }
  return null;
}


export function readCampaigns(settings: unknown): WhatsappCampaign[] {
  const raw =
    settings !== null && typeof settings === "object"
      ? (settings as Record<string, unknown>).campanhas_whatsapp
      : undefined;
  return parseCampaigns(raw);
}
