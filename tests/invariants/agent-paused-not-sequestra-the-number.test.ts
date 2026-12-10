import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { loadPublishedAgentConfig } from "@/lib/agent-engine/agent/agent-config";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "eeeeeeee-7a05-4000-8000-000000000001";
const SESSIONMISTA = "eeeeeeee-7a05-4000-8000-000000000002";
const SESSIONTODOSPAUSADOS = "eeeeeeee-7a05-4000-8000-000000000003";

const PAUSED_PRIORITY = "eeeeeeee-7a05-4000-8000-000000000011";
const IN_AR = "eeeeeeee-7a05-4000-8000-000000000012";
const ONLY_PAUSED = "eeeeeeee-7a05-4000-8000-000000000013";

async function agentPublished(
  agentId: string,
  session: string,
  name: string,
  priority: number,
  paused: boolean,
): Promise<void> {
  const version = agentId.replace(/1(\d)$/, "2$1");
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, priority, paused_at)
     values ($1, $2, $3, 'system', $4, case when $5 then now() end) on conflict (id) do nothing`,
    [agentId, ORG, name, priority, paused],
  );
  await pool.query(
    `insert into ai_agent_versions
       (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
     values ($1, $2, $3, 1, 'system', 'anthropic', 'claude-sonnet-4-6', $4, 'published')
     on conflict (id) do nothing`,
    [version, ORG, agentId, session],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agentId]);
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'pausado-nao-sequestra', 'Org de Prova', 'Org de Prova') on conflict (id) do nothing`,
    [ORG],
  );
  for (const [id, name] of [
    [SESSIONMISTA, "pausado-sequestra-mista"],
    [SESSIONTODOSPAUSADOS, "pausado-sequestra-todos"],
  ]) {
    await pool.query(
      `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
       values ($1, $2, $3, 'WORKING', '\\x00'::bytea) on conflict (id) do nothing`,
      [id, ORG, name],
    );
  }
  await agentPublished(PAUSED_PRIORITY, SESSIONMISTA, "Pausado prioritário", 1000, true);
  await agentPublished(IN_AR, SESSIONMISTA, "No ar", 1, false);
  await agentPublished(ONLY_PAUSED, SESSIONTODOSPAUSADOS, "Único, pausado", 1000, true);
});

afterAll(async () => {
  await pool.end();
});

describe("agent choice by number with agent paused", () => {
  it("the agent on the air responds, even with a higher priority paused on the same number", async () => {
    const config = await loadPublishedAgentConfig(pool, ORG, SESSIONMISTA);
    expect(config?.agentId).toBe(IN_AR);
    expect(config?.pausedAt ?? null).toBeNull();
  });

  it("all paused: the paused continues to come, so the shift becomes silent and does not fall into the generic mode", async () => {
    const config = await loadPublishedAgentConfig(pool, ORG, SESSIONTODOSPAUSADOS);
    expect(config?.agentId).toBe(ONLY_PAUSED);
    expect(config?.pausedAt).not.toBeNull();
  });
});
