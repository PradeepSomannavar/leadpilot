
import { createClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";



const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-capacidades", credentials);
const SUPABASE_URL = credentials.url;
const SERVICE_ROLE = credentials.serviceRole;

const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const NAME_OF_AGENT = "E2E Capacidades";

interface Creds {
  org_id: string;
  followup_agent_fixtures?: { credential_id: string; channel_session_id: string };
  capacidades?: { agent_id: string; version_id: string };
}

function readCreds(): Creds {
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

async function main(): Promise<void> {
  const creds = readCreds();
  const orgId = creds.org_id;
  let fixtures = creds.followup_agent_fixtures;
  if (!fixtures) {


    execFileSync("npx", ["tsx", "scripts/seed-e2e-followup-agent.ts"], { stdio: "inherit" });
    fixtures = readCreds().followup_agent_fixtures;
  }
  if (!fixtures) {
    throw new Error(
      "`followup_agent_fixtures` continua ausente mesmo depois de rodar " +
        "seed-e2e-followup-agent.ts — o problema não é a ordem dos seeds.",
    );
  }

  // 1) Agente + versão rascunho, idempotentes pelo nome.
  const { data: existing } = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", orgId)
    .eq("name", NAME_OF_AGENT)
    .maybeSingle();

  let agentId = existing?.id as string | undefined;
  if (!agentId) {
    const { data, error } = await admin
      .from("ai_agents")
      .insert({
        organization_id: orgId,
        name: NAME_OF_AGENT,
        description: "Agente do E2E do painel de capacidades",
        kind: "mcp_agent",
        system_prompt: "Você atende clientes da clínica com educação e objetividade.",
        model: "claude-sonnet-4-6",
      })
      .select("id")
      .single();
    if (error) throw error;
    agentId = data.id as string;
  }

  const { data: versionExisting } = await admin
    .from("ai_agent_versions")
    .select("id")
    .eq("organization_id", orgId)
    .eq("agent_id", agentId)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  const TOOLS_ENABLED = [


    "crm_get_lead",
    "crm_move_lead_stage",
    "crm_list_leads",

    "crm_find_free_slots",
    "crm_list_appointments",
    "crm_book_appointment",
    "crm_reschedule_appointment",
    "crm_list_pipelines",
    "crm_list_event_types",
    "crm_list_human_cases",
    "crm_list_knowledge_sources",
  ];


  {
    const { error } = await admin
      .from("ai_agent_versions")
      .update({
        tool_ids: TOOLS_ENABLED,


        pipeline_ids: [],
        created_at: new Date(Date.now() - 60 * 86_400_000).toISOString(),
      })
      .eq("organization_id", orgId)
      .eq("agent_id", agentId)
      .eq("status", "draft");
    if (error) throw error;
  }

  let versionId = versionExisting?.id as string | undefined;
  if (versionId) {


    const { error } = await admin
      .from("ai_agent_versions")
      .update({
        tool_ids: TOOLS_ENABLED,
        pipeline_ids: [],


        created_at: new Date(Date.now() - 60 * 86_400_000).toISOString(),
      })
      .eq("id", versionId);
    if (error) throw error;
  }
  if (!versionId) {
    const { data, error } = await admin
      .from("ai_agent_versions")
      .insert({
        organization_id: orgId,
        agent_id: agentId,
        version_number: 1,
        system_prompt: "Você atende clientes da clínica com educação e objetividade.",
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        credential_id: fixtures.credential_id,
        channel_session_id: fixtures.channel_session_id,
        status: "draft",


        tool_ids: TOOLS_ENABLED,
      })
      .select("id")
      .single();
    if (error) throw error;
    versionId = data.id as string;
  }


  const { data: runsOld } = await admin
    .from("ai_agent_runs")
    .select("id")
    .eq("organization_id", orgId)
    .eq("agent_id", agentId);
  const idsOld = (runsOld ?? []).map((r) => r.id as string);
  // Only the runs are removed. `api_audit_log` does not accept DELETE by service_role (migration
  // 0258), e não precisa:
  if (idsOld.length > 0) {
    await admin.from("ai_agent_runs").delete().in("id", idsOld);
  }

  const HISTORY: Array<{ dryRun: boolean; chamadas: Array<[string, boolean]> }> = [
    { dryRun: false, chamadas: [["crm_get_lead", true], ["crm_get_lead", true], ["crm_move_lead_stage", false]] },
    { dryRun: false, chamadas: [["crm_get_lead", true], ["crm_move_lead_stage", false]] },
    { dryRun: true, chamadas: [["crm_search_contacts", true]] },
  ];



  const { auditMcpToolCall } = await import("../lib/mcp/audit");

  for (const execution of HISTORY) {
    const { data: run, error } = await admin
      .from("ai_agent_runs")
      .insert({
        organization_id: orgId,
        agent_id: agentId,
        agent_version_id: versionId,
        status: "completed",
        is_dry_run: execution.dryRun,
      })
      .select("id")
      .single();
    if (error) throw error;

    for (const [tool, ok] of execution.chamadas) {
      await auditMcpToolCall({
        ctx: {
          organizationId: orgId,
          role: "agent",
          actor: { type: "ai_agent", id: run.id as string, role: "agent" },
          apiTokenId: null,


          requestId: run.id as string,
        } as never,
        toolName: tool,
        args: {},
        durationMs: 42,
        success: ok,
        errorMessage: ok ? undefined : "stage_not_found",
      });
    }
  }

  const updated = { ...readCreds(), capacidades: { agent_id: agentId, version_id: versionId } };
  fs.writeFileSync(CREDS_PATH, `${JSON.stringify(updated, null, 2)}\n`);

  const { count } = await admin
    .from("api_audit_log")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("action", "mcp.tool_called");

  console.info(
    `\n✅ Seed de capacidades completo. agent=${agentId} version=${versionId} ` +
      `chamadas auditadas na org=${count ?? "?"}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
