
import { createClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-acervo", credentials);

const admin = createClient(credentials.url, credentials.serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

const AGENT_A = "E2E Acervo · Suporte";
const AGENT_B = "E2E Acervo · Vendas";

interface Creds {
  org_id: string;
  followup_agent_fixtures?: { credential_id: string; channel_session_id: string };
  acervo?: { agente_a: string; agente_b: string; versao_a: string; versao_b: string };
}

function readCreds(): Creds {
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}


async function ensureAgentPublished(
  orgId: string,
  nameLocal: string,
  fixtures: { credential_id: string; channel_session_id: string },
  priorityLocal: number,
): Promise<{ agentId: string; versionId: string }> {
  const { data: existing } = await admin
    .from("ai_agents")
    .select("id, published_version_id")
    .eq("organization_id", orgId)
    .eq("name", nameLocal)
    .maybeSingle();

  let agentId = existing?.id as string | undefined;
  if (!agentId) {
    const { data, error } = await admin
      .from("ai_agents")
      .insert({
        organization_id: orgId,
        name: nameLocal,
        description: "Fixture do E2E do acervo de conhecimento",
        kind: "mcp_agent",
        model: "claude-sonnet-4-6",
        system_prompt: "Você atende clientes com educação e objetividade.",
        is_active: true,


        is_default: false,
        priority: priorityLocal,
      })
      .select("id")
      .single();
    if (error) throw error;
    agentId = data.id as string;
  }

  let versionId = existing?.published_version_id as string | null | undefined;
  if (!versionId) {
    const { data, error } = await admin
      .from("ai_agent_versions")
      .insert({
        organization_id: orgId,
        agent_id: agentId,
        version_number: 1,
        system_prompt: "Você atende clientes com educação e objetividade.",
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        credential_id: fixtures.credential_id,
        channel_session_id: fixtures.channel_session_id,
        status: "published",
        published_at: new Date().toISOString(),
        knowledge_source_ids: [],
      })
      .select("id")
      .single();
    if (error) throw error;
    versionId = data.id as string;

    const { error: ptrErr } = await admin
      .from("ai_agents")
      .update({ published_version_id: versionId })
      .eq("id", agentId);
    if (ptrErr) throw ptrErr;
  }

  return { agentId, versionId };
}

async function main(): Promise<void> {
  const creds = readCreds();
  let fixtures = creds.followup_agent_fixtures;
  if (!fixtures) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-followup-agent.ts"], { stdio: "inherit" });
    fixtures = readCreds().followup_agent_fixtures;
  }
  if (!fixtures) {
    throw new Error("followup_agent_fixtures ausente — o problema não é a ordem dos seeds.");
  }

  const a = await ensureAgentPublished(creds.org_id, AGENT_A, fixtures, 10);
  const b = await ensureAgentPublished(creds.org_id, AGENT_B, fixtures, 5);



  await admin
    .from("ai_agent_versions")
    .update({ knowledge_source_ids: [] })
    .in("id", [a.versionId, b.versionId]);



  await admin
    .from("ai_knowledge_sources")
    .delete()
    .eq("organization_id", creds.org_id)
    .like("name", "E2E %");

  const updated: Creds = {
    ...creds,
    acervo: {
      agente_a: a.agentId,
      agente_b: b.agentId,
      versao_a: a.versionId,
      versao_b: b.versionId,
    },
  };
  fs.writeFileSync(CREDS_PATH, `${JSON.stringify(updated, null, 2)}\n`);

  console.log("[seed-acervo] agente A:", a.agentId, "| agente B:", b.agentId);
  console.log("✅ fixtures do acervo prontas");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
