import { randomUUID } from "node:crypto";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";

import { seedGov } from "./gov-helpers";
import { replyFixture } from "../support/autonomia-fixture";
import { loadAgentVersionConfig } from "@/lib/agent-engine/agent/agent-config";
import { generateReplyDraft } from "@/lib/agent-engine/agent/reply-drafts";
import { createFakeRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { createLogger } from "@/lib/agent-engine/obs/logger";
import { loadEnv } from "@/lib/agent-engine/env";
import { turnKnobsFromEnv } from "@/lib/agent-engine/agent/turn-knobs";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 6,
});

const ALFA = "skill-alfa-sentinela";
const BETA = "skill-beta-sentinela";

beforeAll(async () => {
  await seedGov();
  await pool.query(
    `with v as(insert into playbook_versions(organization_id,layer,content) select null,'platform','## Identidade: Assistente de teste.' where not exists(select 1 from playbook_pointers where organization_id is null and layer='platform') returning id) insert into playbook_pointers(organization_id,layer,version_id) select null,'platform',id from v`,
  );
});
afterAll(() => pool.end());

function deps(prompts: string[]) {
  const knobs = turnKnobsFromEnv(
    loadEnv({
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://postgres:postgres@localhost/postgres",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
      SUPABASE_SERVICE_ROLE_KEY: "test-key",
    }),
  );
  delete knobs.stageClassifier;
  delete knobs.jailbreak;
  delete knobs.promiseSemantic;
  delete knobs.compaction;
  const use = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };
  return {
    crmCfg: { supabase: createClient("http://127.0.0.1:1", "test-key") },
    llmCfg: { anthropicApiKey: "fake-local" },
    knobs,
    log: createLogger(),
    clock: () => new Date("2026-09-07T15:00:00Z"),
    embed: async () => ({
      embedding: Array(1536).fill(0.1),
      promptTokens: 0,
      model: "text-embedding-3-small",
    }),
    registry: createFakeRegistry(async (options) => {
      prompts.push(JSON.stringify(options.prompt));
      if (!options.tools?.length)
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ rolling_summary: "x", commitments: [], objections: [], next_action: null }),
            },
          ],
          finishReason: { unified: "stop" as const, raw: undefined },
          usage: use,
          warnings: [],
        };
      const sent = options.prompt.some(
        (m) => m.role === "tool" && JSON.stringify(m.content).includes('"toolName":"send_message"'),
      );
      return {
        content: sent
          ? [{ type: "text" as const, text: "Concluído." }]
          : [
              {
                type: "tool-call" as const,
                toolCallId: randomUUID(),
                toolName: "send_message",
                input: JSON.stringify({ body: "Claro, vamos ver isso." }),
              },
            ],
        finishReason: { unified: sent ? ("stop" as const) : ("tool-calls" as const), raw: undefined },
        usage: use,
        warnings: [],
      };
    }),
  };
}


async function shift(skillNames: string[] | null) {
  const f = await replyFixture(pool);
  for (const [name, word] of [
    [ALFA, "palavraalfa"],
    [BETA, "palavrabeta"],
  ] as const) {
    const version = randomUUID();
    await pool.query(
      "insert into skill_versions(id,organization_id,name,description,body,matcher) values($1,$2,$3,$4,$5,$6)",
      [version, f.org, name, `descrição de ${name}`, `corpo de ${name}`, { any_keywords: [word] }],
    );
    await pool.query("insert into skill_pointers(organization_id,name,version_id) values($1,$2,$3)", [
      f.org,
      name,
      version,
    ]);
  }
  await pool.query(
    "insert into messages(organization_id,contact_id,conversation_id,channel_session_id,direction,type,status,body,sent_at) values($1,$2,$3,$4,'inbound','text','received','oi, palavraalfa e palavrabeta','2026-09-07T14:00:00Z')",
    [f.org, f.contact, f.conversation, f.channel],
  );
  const config = await loadAgentVersionConfig(pool, f.org, f.agent, f.version);
  expect(config, "a versão da fixture precisa carregar").not.toBeNull();
  const prompts: string[] = [];
  await generateReplyDraft(pool, deps(prompts) as never, {
    organizationId: f.org,
    conversationId: f.conversation,
    contactId: f.contact,
    channelId: f.channel,


    agent: { ...config!, skillNames },
  });
  const shiftOfAgent = prompts.find((p) => p.includes("Memória do lead"));
  expect(shiftOfAgent, "o turno do agente não chegou ao modelo").toBeDefined();
  return shiftOfAgent!;
}

it("CONTROL: skillNames null (all) — index and body of the two skills, as before", async () => {
  const prompt = await shift(null);
  expect(prompt).toContain(`- ${ALFA}:`);
  expect(prompt).toContain(`- ${BETA}:`);
  expect(prompt).toContain(`### ${ALFA}`);
  expect(prompt).toContain(`### ${BETA}`);
});

it("own list: the index and matcher only see the chosen skill", async () => {
  const prompt = await shift([ALFA]);
  expect(prompt).toContain(`- ${ALFA}:`);
  expect(prompt).toContain(`### ${ALFA}`);
  expect(prompt, "o índice listou skill de fora da lista").not.toContain(`- ${BETA}:`);
  expect(prompt, "o matcher injetou o corpo de skill de fora da lista").not.toContain(`### ${BETA}`);
});

it("empty list: no skills — no index, no body", async () => {
  const prompt = await shift([]);
  expect(prompt).not.toContain(`- ${ALFA}:`);
  expect(prompt).not.toContain(`### ${BETA}`);
  expect(prompt).not.toContain("=== skills (índice");
});
