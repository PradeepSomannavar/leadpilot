import { randomUUID } from "node:crypto";
import type pg from "pg";
import { agentMcpCreateSchema, type FollowupConfig, type TriggerConfig, type VersionInput } from "./validation";

const VOICE_REPLY_MODE_DB: Record<VersionInput["voz_quando"], string> = {
  nunca: "never",
  espelhar: "mirror",
  sempre: "always",
  quando_pede: "on_request",
};

const FOLLOWUP_ACTION_DB: Record<NonNullable<FollowupConfig["quando_ha_compromisso"]>, string> = {
  adiar: "defer",
  enviar: "send",
  nao_enviar: "do_not_send",
};

const BUSINESS_HOURS_KEYS_DB: Record<string, string> = {
  notice_feriado: "holiday_notice",
  fechado_em_feriado_nacional: "closed_on_national_holiday",
};

function translateKeys(value: Record<string, unknown>, keys: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [keys[key] ?? key, item]),
  );
}

/** The outward schema keeps Portuguese JSON keys; the DB stores English keys. */
export function triggerConfigToDb(config: TriggerConfig) {
  const businessHours = config.filters?.business_hours;
  if (!businessHours) return config;
  return {
    ...config,
    filters: {
      ...config.filters,
      business_hours: translateKeys(
        businessHours as unknown as Record<string, unknown>,
        BUSINESS_HOURS_KEYS_DB,
      ),
    },
  };
}

/** The outward schema keeps the Portuguese action key/values; the DB stores English. */
export function followupToDb(config: FollowupConfig) {
  if (config.quando_ha_compromisso === undefined) return config;
  const { quando_ha_compromisso, ...rest } = config;
  return {
    ...rest,
    when_appointment_exists: FOLLOWUP_ACTION_DB[quando_ha_compromisso],
  };
}

function versionInputToDbColumns(v: VersionInput) {
  const { voz_enabled, voz_quando, trigger_config, followup, ...rest } = v;
  return {
    ...rest,
    ...(trigger_config === undefined ? {} : { trigger_config: triggerConfigToDb(trigger_config) }),
    followup: followupToDb(followup),
    voice_enabled: voz_enabled,
    voice_reply_mode: VOICE_REPLY_MODE_DB[voz_quando],
  };
}

/** One record recipe for the REST/Supabase adapter and transactional setup. */
export function mcpAgentDraftRecords(
  context: { orgId: string; userId: string },
  raw: unknown,
  ids: { agentId?: string; versionId?: string } = {},
) {
  const input = agentMcpCreateSchema.parse(raw);
  const agentId = ids.agentId ?? randomUUID();
  const versionId = ids.versionId ?? randomUUID();
  return {
    agent: {
      id: agentId,
      organization_id: context.orgId,
      name: input.name,
      description: input.description ?? null,
      model: `${input.version.provider}/${input.version.model}`,
      system_prompt: input.version.system_prompt,
      kind: "mcp_agent" as const,
      priority: input.priority,
      is_active: true,
      is_default: false,
      created_by: context.userId,
    },
    version: {
      ...versionInputToDbColumns(input.version),
      id: versionId,
      organization_id: context.orgId,
      agent_id: agentId,
      version_number: 1,
      status: "draft" as const,
      created_by: context.userId,
    },
  };
}

/** Canonical MCP creation, within the caller's transaction. No publication or routing. */
export async function createMcpAgentDraft(
  db: pg.PoolClient,
  context: { orgId: string; userId: string },
  raw: unknown,
  options: {
    agentId?: string;
    versionId?: string;
    pausedAt?: Date;
    config?: Record<string, unknown>;
  } = {},
) {
  const input = agentMcpCreateSchema.parse(raw);
  const v = input.version;
  const records = mcpAgentDraftRecords(context, input, options);
  const pipelines = await db.query(
    "select id from crm_pipelines where organization_id=$1 and id=any($2::uuid[]) and not is_archived",
    [context.orgId, v.pipeline_ids],
  );
  if (new Set(pipelines.rows.map((r) => r.id)).size !== new Set(v.pipeline_ids).size)
    throw new Error("pipeline_scope_invalid");
  const sources = await db.query(
    "select id from ai_knowledge_sources where organization_id=$1 and id=any($2::uuid[]) and is_active",
    [context.orgId, v.knowledge_source_ids],
  );
  if (new Set(sources.rows.map((r) => r.id)).size !== new Set(v.knowledge_source_ids).size)
    throw new Error("knowledge_scope_invalid");
  // Skills por agente (9107): `null` = todas e `[]` = nenhuma não têm nome a
  // conferir. A de plataforma (`organization_id is null`) vale sem instalar.
  if (v.skill_names !== null && v.skill_names.length > 0) {
    const skills = await db.query(
      "select distinct name from skill_pointers where (organization_id=$1 or organization_id is null) and name=any($2::text[])",
      [context.orgId, v.skill_names],
    );
    if (skills.rows.length !== new Set(v.skill_names).size) throw new Error("skill_scope_invalid");
  }
  const agentId = records.agent.id;
  const versionId = records.version.id;
  const { rows: agents } = await db.query(
    `insert into ai_agents(id,organization_id,name,description,model,system_prompt,kind,priority,is_active,is_default,created_by,paused_at)
     values($1,$2,$3,$4,$5,$6,'mcp_agent',$7,true,false,$8,$9) returning *`,
    [
      agentId,
      context.orgId,
      records.agent.name,
      records.agent.description,
      records.agent.model,
      records.agent.system_prompt,
      records.agent.priority,
      context.userId,
      options.pausedAt ?? null,
    ],
  );
  // Preserve the database's normal agent defaults; setup metadata is additive.
  let agent = agents[0];
  if (options.config) {
    const updated = await db.query(
      "update ai_agents set config=config || $3::jsonb where organization_id=$1 and id=$2 returning *",
      [context.orgId, agentId, JSON.stringify(options.config)],
    );
    agent = updated.rows[0];
  }
  // Keys come only from the strict canonical schema, never from raw user input.
  const entries = Object.entries(versionInputToDbColumns(v)).filter(
    ([, value]) => value !== undefined,
  );
  const columns = entries.map(([key]) => key);
  const values = entries.map(([key, value]) =>
    ["followup", "trigger_config"].includes(key) ? JSON.stringify(value) : value,
  );
  const { rows: versions } = await db.query(
    `insert into ai_agent_versions(id,organization_id,agent_id,version_number,status,created_by,${columns.join(",")})
     values($1,$2,$3,1,'draft',$4,${entries.map((_, i) => `$${i + 5}`).join(",")}) returning *`,
    [versionId, context.orgId, agentId, context.userId, ...values],
  );
  return { agent, version: versions[0] };
}
