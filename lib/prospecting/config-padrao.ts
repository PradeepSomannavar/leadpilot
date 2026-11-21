/**
 * A CONFIGURAÇÃO PADRÃO DE PROSPECÇÃO da organização (B2, decisão do dono em
 * 16/10/2026):
 */
import { campaignConfigSchema, type CampaignConfig } from "./schema";

/** A leitura mínima que o módulo precisa — o pool, o cliente do preparo e o do bloqueio servem. */
export interface LeitorDeConsulta {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
}

/** Neutras de propósito: nenhum segmento, nenhuma oferta — o agente conduz com o prompt dele. */
export const INSTRUCAO_NEUTRA = "Introduce yourself and talk about what the company offers, without making anything up.";
export const QUALIFICACAO_NEUTRA = "Understand whether the person is interested in talking about the offer.";

export interface ConfigPadrao {
  config: Omit<CampaignConfig, "ofertas">;
  agenteId: string;
}

/** Quantas campanhas recentes olhar até achar uma com agente que ainda atende. */
const CAMPANHAS_OLHADAS = 5;

/**
 * Mesma régua do seletor de agentes da tela (`GET /prospecting`): publicado, não
 * arquivado, não pausado e em modo automático — o que o worker exige para enviar.
 */
const SQL_CONFIG_PADRAO =
  "select pc.config from prospecting_campaigns pc " +
  "join ai_agents a on a.organization_id = pc.organization_id and a.id::text = pc.config->>'agent_id' " +
  "where pc.organization_id = $1 and pc.config->>'agent_id' is not null " +
  "and a.published_version_id is not null and a.archived_at is null " +
  "and a.paused_at is null and a.operation_mode = 'automatic' " +
  "order by pc.updated_at desc limit $2";

export async function configPadraoDaOrganizacao(
  db: LeitorDeConsulta,
  org: string,
): Promise<ConfigPadrao | null> {
  const { rows } = await db.query(SQL_CONFIG_PADRAO, [org, CAMPANHAS_OLHADAS]);
  for (const linha of rows) {
    const cfg = campaignConfigSchema.safeParse(linha.config);
    if (cfg.success && cfg.data.agent_id) {
      // Só o agente da campanha antiga: instrução, qualificação e ofertas NÃO atravessam.
      // O carimbo de edição do texto também fica:
      const {
        ofertas: _ofertasDaCampanhaAntiga,
        briefing_editado_em: _carimboDaCampanhaAntiga,
        ...resto
      } = cfg.data;
      void _ofertasDaCampanhaAntiga;
      void _carimboDaCampanhaAntiga;
      return {
        config: { ...resto, instruction: INSTRUCAO_NEUTRA, qualification: QUALIFICACAO_NEUTRA },
        agenteId: cfg.data.agent_id,
      };
    }
  }
  return null;
}
