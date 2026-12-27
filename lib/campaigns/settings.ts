
import { z } from "zod";


export const DEFAULT_ATTRIBUTION_HOURS = 72;

export const campaignConfigSchema = z.object({

  atribuicao_horas: z.number().int().min(1).max(720).default(DEFAULT_ATTRIBUTION_HOURS),

  intervalo_segundos: z.number().int().min(1).max(86_400).nullable().default(null),
  janela_inicio_hora: z.number().int().min(0).max(23).nullable().default(null),
  janela_fim_hora: z.number().int().min(1).max(24).nullable().default(null),
  teto_diario: z.number().int().min(1).max(10_000).nullable().default(null),
  teto_horario: z.number().int().min(1).max(10_000).nullable().default(null),
});

export type CampaignConfig = z.infer<typeof campaignConfigSchema>;

export const DEFAULT_CONFIG: CampaignConfig = {
  atribuicao_horas: DEFAULT_ATTRIBUTION_HOURS,
  intervalo_segundos: null,
  janela_inicio_hora: null,
  janela_fim_hora: null,
  teto_diario: null,
  teto_horario: null,
};


export function readConfig(settings: unknown): CampaignConfig {
  if (!settings || typeof settings !== "object") return DEFAULT_CONFIG;
  const raw = (settings as Record<string, unknown>).campanhas;
  if (!raw || typeof raw !== "object") return DEFAULT_CONFIG;
  const r = campaignConfigSchema.safeParse(raw);
  return r.success ? r.data : DEFAULT_CONFIG;
}


export function attributionWindowMs(config: CampaignConfig): number {
  return config.atribuicao_horas * 60 * 60 * 1000;
}
