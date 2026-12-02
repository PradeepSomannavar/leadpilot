
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const AGENT_NAME = "W2 Prova do Modelo Real";





const CAPABILITIES = (
  process.env.CAPACIDADES ??
  [
    "crm_list_leads",
    "crm_get_lead",
    "crm_schedule_followup",
    "crm_cancel_followup",
    "crm_list_followups",
    "crm_list_at_risk_leads",
    "crm_close_demand",
    "crm_propose_reactivation",
  ].join(",")
).split(",");

const SYSTEM_PROMPT = `Você é a assistente da Clínica Vida, que atende pelo WhatsApp.

Sua responsabilidade é não deixar nenhum interessado morrer sem resposta: quando um
cliente pede para ser procurado depois, você garante que isso vá acontecer.

Use as ferramentas disponíveis para registrar o que precisa ficar registrado. Depois
de agir, encerre o turno com uma frase curta para a equipe.`;





const MESSAGE =
  process.env.MENSAGEM ??
  `Acabei de falar por telefone com o cliente do negócio "Demanda E2E do retorno".
Ele disse que só consegue decidir sobre a proposta daqui a três dias e pediu para a gente
procurar ele de novo nesse dia. Até lá ele não quer mais contato.`;

interface Creds {
  org_id: string;
}

async function reference(orgId: string): Promise<{
  provider: string;
  model: string;
  credentialId: string;
  channelSessionId: string;
}> {
  // Copia provider/modelo/credencial/canal de uma version que JÁ roda nesta
  // organização — inventar valores aqui testaria a minha configuração, não o …
  let query = admin
    .from("ai_agent_versions")
    .select("provider, model, credential_id, channel_session_id")
    .eq("organization_id", orgId)
    .not("credential_id", "is", null)
    .not("channel_session_id", "is", null);

  if (process.env.PROVIDER) query = query.eq("provider", process.env.PROVIDER);


  const { data } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) throw new Error("a organização não tem version com credencial e canal");
  const r = data as {
    provider: string;
    model: string;
    credential_id: string;
    channel_session_id: string;
  };
  return {
    provider: r.provider,
    // MODELO e CREDENCIAL podem ser fixados: sem isso, "a version mais recente"
    // muda debaixo do teste numa organização compartilhada.
    model: process.env.MODELO ?? r.model,
    credentialId: process.env.CREDENCIAL ?? r.credential_id,
    channelSessionId: r.channel_session_id,
  };
}

async function main(): Promise<void> {
  const { runAgent } = await import("../lib/ai/runtime/agent");
  const creds = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8"),
  ) as Creds;
  const orgId = creds.org_id;
  const ref = await reference(orgId);

  const { data: existing } = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", orgId)
    .eq("name", AGENT_NAME)
    .maybeSingle();

  const agentId =
    (existing as { id: string } | null)?.id ??
    ((
      await admin
        .from("ai_agents")
        .insert({
          organization_id: orgId,
          name: AGENT_NAME,
          kind: "mcp_agent",
          system_prompt: SYSTEM_PROMPT,
        } as never)
        .select("id")
        .single()
    ).data as { id: string }).id;

  const { data: versionRow, error: vErr } = await admin
    .from("ai_agent_versions")
    .insert({
      organization_id: orgId,
      agent_id: agentId,
      status: "draft",
      version_number: Date.now() % 100_000,
      system_prompt: SYSTEM_PROMPT,
      provider: ref.provider,
      model: ref.model,
      credential_id: ref.credentialId,
      channel_session_id: ref.channelSessionId,
      tool_ids: CAPABILITIES,
      max_steps: 8,
    } as never)
    .select("id")
    .single();
  if (vErr || !versionRow) throw new Error(`insert version: ${vErr?.message}`);
  const versionId = (versionRow as { id: string }).id;

  const { data: runRow, error: rErr } = await admin
    .from("ai_agent_runs")
    .insert({
      organization_id: orgId,
      agent_id: agentId,
      agent_version_id: versionId,
      channel_session_id: ref.channelSessionId,
      status: "running",
      is_dry_run: true,
      started_at: new Date().toISOString(),
    } as never)
    .select("id")
    .single();
  if (rErr || !runRow) throw new Error(`insert run: ${rErr?.message}`);
  const runId = (runRow as { id: string }).id;

  const result = await runAgent({
    runId,
    override: { sampleMessage: MESSAGE, sampleContact: { name: "Recepção da Clínica Vida" } },
  });



  const calls = (result.tool_calls ?? []) as Array<Record<string, unknown>>;
  console.info(
    `PROVA_DO_MODELO=${JSON.stringify(
      {
        modelo: ref.model,
        status: result.status,
        passos: result.steps_count,
        capacidades_ligadas: CAPABILITIES,
        chamadas: calls,
        texto_final: result.final_text ?? null,
        erro: result.error_message ?? null,
        run_id: runId,
      },
      null,
      2,
    )}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
