import { campaignConfigSchema, type CampaignConfig } from "./schema";

export interface QueryReader {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
}

export const NEUTRAL_INSTRUCTION = "Introduce yourself and talk about what the company offers, without making anything up.";
export const NEUTRAL_QUALIFICATION = "Understand whether the person is interested in talking about the offer.";

export interface DefaultConfig {
  config: Omit<CampaignConfig, "ofertas">;
  agenteId: string;
}

const CAMPAIGNS_EXAMINED = 5;

const SQL_CONFIG_DEFAULT =
  "select pc.config from prospecting_campaigns pc " +
  "join ai_agents a on a.organization_id = pc.organization_id and a.id::text = pc.config->>'agent_id' " +
  "where pc.organization_id = $1 and pc.config->>'agent_id' is not null " +
  "and a.published_version_id is not null and a.archived_at is null " +
  "and a.paused_at is null and a.operation_mode = 'automatic' " +
  "order by pc.updated_at desc limit $2";

export async function defaultOrganizationConfig(
  db: QueryReader,
  org: string,
): Promise<DefaultConfig | null> {
  const { rows } = await db.query(SQL_CONFIG_DEFAULT, [org, CAMPAIGNS_EXAMINED]);
  for (const row of rows) {
    const cfg = campaignConfigSchema.safeParse(row.config);
    if (cfg.success && cfg.data.agent_id) {
      const {
        ofertas: _offersOfCampaignOld,
        briefing_editado_em: _timestampOfCampaignOld,
        ...rest
      } = cfg.data;
      void _offersOfCampaignOld;
      void _timestampOfCampaignOld;
      return {
        config: { ...rest, instruction: NEUTRAL_INSTRUCTION, qualification: NEUTRAL_QUALIFICATION },
        agenteId: cfg.data.agent_id,
      };
    }
  }
  return null;
}
