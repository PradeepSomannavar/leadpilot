/** Os PADRÕES de campanha da organização — `organizations.settings.campanhas`. */
import { z } from "zod";

/**
 * 72 horas: decisão do dono do produto em 2026-09-18. Três dias pegam quem
 * responde no fim de semana sem atribuir à campanha uma conversa que começou por …
 */
export const ATRIBUICAO_PADRAO_HORAS = 72;

export const configuracaoDeCampanhasSchema = z.object({
  /** Quanto tempo depois do envio uma resposta ainda conta como resposta. */
  atribuicao_horas: z.number().int().min(1).max(720).default(ATRIBUICAO_PADRAO_HORAS),
  /** Ritmo que toda campanha NOVA já nasce sugerindo. `null` = herda o número. */
  intervalo_segundos: z.number().int().min(1).max(86_400).nullable().default(null),
  janela_inicio_hora: z.number().int().min(0).max(23).nullable().default(null),
  janela_fim_hora: z.number().int().min(1).max(24).nullable().default(null),
  teto_diario: z.number().int().min(1).max(10_000).nullable().default(null),
  teto_horario: z.number().int().min(1).max(10_000).nullable().default(null),
});

export type ConfiguracaoDeCampanhas = z.infer<typeof configuracaoDeCampanhasSchema>;

export const CONFIGURACAO_PADRAO: ConfiguracaoDeCampanhas = {
  atribuicao_horas: ATRIBUICAO_PADRAO_HORAS,
  intervalo_segundos: null,
  janela_inicio_hora: null,
  janela_fim_hora: null,
  teto_diario: null,
  teto_horario: null,
};

/** Lê o que está guardado sem nunca lançar. */
export function lerConfiguracao(settings: unknown): ConfiguracaoDeCampanhas {
  if (!settings || typeof settings !== "object") return CONFIGURACAO_PADRAO;
  const bruto = (settings as Record<string, unknown>).campanhas;
  if (!bruto || typeof bruto !== "object") return CONFIGURACAO_PADRAO;
  const r = configuracaoDeCampanhasSchema.safeParse(bruto);
  return r.success ? r.data : CONFIGURACAO_PADRAO;
}

/** A janela de atribuição em milissegundos, que é como o handler a usa. */
export function janelaDeAtribuicaoMs(config: ConfiguracaoDeCampanhas): number {
  return config.atribuicao_horas * 60 * 60 * 1000;
}
