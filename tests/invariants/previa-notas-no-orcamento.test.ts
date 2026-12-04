import { randomUUID } from "node:crypto";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";

import { seedGov } from "./gov-helpers";
import { replyFixture } from "../support/autonomia-fixture";
import { generateReplyDraft } from "@/lib/agent-engine/agent/reply-drafts";
import { createFakeRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { createLogger } from "@/lib/agent-engine/obs/logger";
import { loadEnv } from "@/lib/agent-engine/env";
import { turnKnobsFromEnv } from "@/lib/agent-engine/agent/turn-knobs";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 6,
});

beforeAll(async () => {
  await seedGov();
  await pool.query(
    `with v as(insert into playbook_versions(organization_id,layer,content) select null,'platform','## Identidade: Assistente de teste.' where not exists(select 1 from playbook_pointers where organization_id is null and layer='platform') returning id) insert into playbook_pointers(organization_id,layer,version_id) select null,'platform',id from v`,
  );
});
afterAll(() => pool.end());

function deps(prompts: string[], noteId: string, envExtra: Record<string, string> = {}) {
  const knobs = turnKnobsFromEnv(
    loadEnv({
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://postgres:postgres@localhost/postgres",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
      SUPABASE_SERVICE_ROLE_KEY: "test-key",
      ...envExtra,
    }),
  );
  delete knobs.stageClassifier;
  delete knobs.jailbreak;
  delete knobs.promiseSemantic;
  delete knobs.compaction;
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
      const use = {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      };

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
      const results = options.prompt.filter((m) => m.role === "tool").flatMap((m) => m.content);
      const saw = (n: string) => results.some((r) => "toolName" in r && r.toolName === n);
      const has = (n: string) => options.tools?.some((t) => t.type === "function" && t.name === n);
      const name =
        has("get_lead_note") && !saw("get_lead_note")
          ? "get_lead_note"
          : !saw("send_message")
            ? "send_message"
            : null;
      const content = name
        ? [
            {
              type: "tool-call" as const,
              toolCallId: randomUUID(),
              toolName: name,
              input: JSON.stringify(
                name === "get_lead_note" ? { note_id: noteId } : { body: "Anotado, obrigado!" },
              ),
            },
          ]
        : [{ type: "text" as const, text: "Concluído." }];
      return {
        content,
        finishReason: { unified: name ? ("tool-calls" as const) : ("stop" as const), raw: undefined },
        usage: use,
        warnings: [],
      };
    }),
  };
}

async function draft(
  notas: Array<{ headline: string; body: string }>,
  envExtra: Record<string, string> = {},
) {
  const f = await replyFixture(pool);
  await pool.query(
    "insert into messages(organization_id,contact_id,conversation_id,channel_session_id,direction,type,status,body,sent_at) values($1,$2,$3,$4,'inbound','text','received','Bom dia, tudo bem?','2026-09-07T14:00:00Z')",
    [f.org, f.contact, f.conversation, f.channel],
  );
  const ids: string[] = [];
  for (const n of notas) {
    ids.push(
      (
        await pool.query<{ id: string }>(
          "insert into lead_notes(organization_id,contact_id,headline,body) values($1,$2,$3,$4) returning id::text as id",
          [f.org, f.contact, n.headline, n.body],
        )
      ).rows[0]!.id,
    );
  }
  const prompts: string[] = [];
  await generateReplyDraft(pool, deps(prompts, ids[0] ?? "", envExtra) as never, {
    organizationId: f.org,
    conversationId: f.conversation,
    contactId: f.contact,
    channelId: f.channel,
  });
  return { prompts, ids };
}


function opening(prompts: string[]): string {
  const p = prompts.find((x) => x.includes("Memória do lead"));
  expect(p, "nenhum prompt levou a abertura do turno").toBeDefined();
  return p!;
}

function resultOfGetLeadNote(prompts: string[]): string {
  for (const p of prompts) {
    const messages = JSON.parse(p) as Array<{ role: string; content: unknown }>;
    for (const m of messages) {
      if (m.role !== "tool" || !Array.isArray(m.content)) continue;
      const item = (m.content as Array<{ toolName?: string; output?: unknown }>).find(
        (c) => c.toolName === "get_lead_note",
      );
      if (item) return JSON.stringify(item.output);
    }
  }
  throw new Error("o get_lead_note não chegou a responder");
}

it("CONTROL: small notes go whole in the prompt, and get_lead_note returns them all, as before", async () => {
  const { prompts } = await draft([
    { headline: "Prefere manhã", body: "CORPO-SENTINELA-91" },
    { headline: "Tem filho", body: "CORPO-SENTINELA-92" },
  ]);
  expect(opening(prompts)).toContain("Prefere manhã: CORPO-SENTINELA-91");
  expect(opening(prompts)).toContain("Tem filho: CORPO-SENTINELA-92");
  const response = resultOfGetLeadNote(prompts);
  expect(response).toContain('"notes":[{"headline":"Prefere manhã","body":"CORPO-SENTINELA-91"}');
  expect(response).not.toContain('"note_id"');
});

it("above the inline ceiling, the prompt takes the index without a body, and get_lead_note searches ONE body by id", async () => {
  const { prompts, ids } = await draft(
    [0, 1, 2, 3].map((i) => ({ headline: `Nota ${i}`, body: `CORPO-LONGO-${i} ` + "x".repeat(3_980) })),
  );
  const start = opening(prompts);
  expect(start).toContain(`- [${ids[0]}] Nota 0`);
  expect(start).toContain(`- [${ids[3]}] Nota 3`);
  expect(start).not.toContain("CORPO-LONGO-");
  const response = resultOfGetLeadNote(prompts);
  expect(response).toContain(`"note_id":"${ids[0]}"`);
  expect(response).toContain("CORPO-LONGO-0");
  expect(response).not.toContain("CORPO-LONGO-1");
});

it("LEAD_CONTEXT_HISTORY_FORMAT: missing = history in JSON; lines = one line per message", async () => {
  const howAlways = opening((await draft([])).prompts);
  expect(howAlways).toContain('\\"de\\":\\"cliente\\"');
  expect(howAlways).not.toContain("Mensagens (da mais antiga para a mais recente):");

  const inRows = opening((await draft([], { LEAD_CONTEXT_HISTORY_FORMAT: "linhas" })).prompts);
  expect(inRows).toContain("Mensagens (da mais antiga para a mais recente):");
  expect(inRows).toContain('] cliente: \\"Bom dia, tudo bem?\\"');
  expect(inRows).not.toContain('\\"de\\":\\"cliente\\"');
});
