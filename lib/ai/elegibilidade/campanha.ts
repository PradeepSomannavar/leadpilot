
import { z } from "zod";

export const CAMPANHA_MATCH_TIPOS = ["contains", "starts_with"] as const;

export const campanhaWhatsappSchema = z.object({

  id: z.string().min(1).max(64),

  label: z.string().min(1).max(120).optional(),
  match: z.object({
    tipo: z.enum(CAMPANHA_MATCH_TIPOS),

    valor: z.string().min(3).max(400),
  }),

  agent_id: z.string().uuid().optional(),

  segmento: z.string().min(1).max(64).optional(),

  channel_session_id: z.string().uuid().optional(),
});
export type CampanhaWhatsapp = z.infer<typeof campanhaWhatsappSchema>;


export function parseCampanhas(raw: unknown): CampanhaWhatsapp[] {
  if (!Array.isArray(raw)) return [];
  const out: CampanhaWhatsapp[] = [];
  for (const item of raw.slice(0, 100)) {
    const parsed = campanhaWhatsappSchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}


export function normalizarParaMatch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}


export function casarCampanha(
  text: string | null,
  campaigns: CampanhaWhatsapp[],
  channelSessionId: string,
): CampanhaWhatsapp | null {
  if (!text || text.trim() === "") return null;
  const target = normalizarParaMatch(text);
  if (target === "") return null;

  for (const c of campaigns) {
    if (c.channel_session_id !== undefined && c.channel_session_id !== channelSessionId) continue;
    const value = normalizarParaMatch(c.match.valor);
    if (value === "") continue;
    const matches = c.match.tipo === "starts_with" ? target.startsWith(value) : target.includes(value);
    if (matches) return c;
  }
  return null;
}


export function lerCampanhas(settings: unknown): CampanhaWhatsapp[] {
  const raw =
    settings !== null && typeof settings === "object"
      ? (settings as Record<string, unknown>).campanhas_whatsapp
      : undefined;
  return parseCampanhas(raw);
}
