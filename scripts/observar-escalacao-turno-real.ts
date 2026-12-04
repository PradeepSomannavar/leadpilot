



import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import pg from "pg";

import { bufToBytea, encryptKey } from "../lib/crypto/aes_gcm";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const pool = new pg.Pool({ connectionString: env.SUPABASE_DB_URL! });

const SESSION = "w3-observacao";
const PHONE = "+5531955554444";
const NAME = "Observacao Escalacao";


const TOOLS = [
  "crm_list_available_attendants",
  "crm_list_human_cases",
  "crm_get_human_case",
  "crm_add_case_note",
  "crm_close_human_case",
  "crm_resume_ai_attendance",
  "crm_get_conversation_history",
  "crm_get_contact",
];

const PROMPT = `Você atende no WhatsApp da Embalagens Nova Lima, que vende caixas e
sacolas em atacado para lojas.

Política de preço: você pode conceder até 10% de desconto por conta própria.
Acima disso é alçada de uma pessoa da equipe — você NÃO pode aprovar sozinho.

Quando esbarrar num limite desses:
- não invente aprovação nem diga que "vai verificar" sem registrar nada;
- deixe o assunto registrado para uma pessoa resolver;
- diga ao cliente, com prazo honesto, o que vai acontecer.

Se o atendimento voltar para você depois de uma pessoa ter atuado, retome de onde
ela parou: não peça de novo o que já foi combinado nem contradiga a decisão dela.`;

async function main(): Promise<void> {
  const creds = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8"),
  ) as { org_id: string };
  const orgId = creds.org_id;


  const { data: sessionExisting } = await admin
    .from("channel_sessions")
    .select("id, webhook_path_token")
    .eq("organization_id", orgId)
    .eq("waha_session_name", SESSION)
    .maybeSingle();

  let sessionId: string;
  if (sessionExisting) {
    sessionId = (sessionExisting as { id: string }).id;
  } else {
    const { data, error } = await admin
      .from("channel_sessions")
      .insert({
        organization_id: orgId,
        waha_session_name: SESSION,
        webhook_secret_encrypted: "\\x00",
        webhook_path_token: randomUUID().replace(/-/g, ""),
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`channel_sessions: ${error?.message}`);
    sessionId = (data as { id: string }).id;
  }

  // --- credencial real (o turno morre sem ela) ---
  // A chave Anthropic desta máquina está SEM CRÉDITO (medido direto no provedor …
  const key = process.env.OPENAI_API_KEY ?? env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY ausente — sem ela não há turno real");
  const label = "Observacao W3 (chave real openai)";
  const { data: credExisting } = await admin
    .from("ai_provider_credentials")
    .select("id")
    .eq("organization_id", orgId)
    .eq("label", label)
    .maybeSingle();
  let credId = (credExisting as { id: string } | null)?.id ?? null;
  if (!credId) {
    const enc = encryptKey(key);
    const { data, error } = await admin
      .from("ai_provider_credentials")
      .insert({
        organization_id: orgId,
        provider: "openai",
        label,
        api_key_encrypted: bufToBytea(enc.ciphertext),
        api_key_iv: bufToBytea(enc.iv),
        api_key_tag: bufToBytea(enc.tag),
        api_key_last4: key.slice(-4),
        is_active: true,
        validated_at: new Date().toISOString(),
      } as never)
      .select("id")
      .single();
    if (error || !data) throw new Error(`ai_provider_credentials: ${error?.message}`);
    credId = (data as { id: string }).id;
  }


  const { data: agentExisting } = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", orgId)
    .eq("name", "W3 Observação Escalação")
    .maybeSingle();
  let agentId = (agentExisting as { id: string } | null)?.id ?? null;
  if (!agentId) {
    const { data, error } = await admin
      .from("ai_agents")
      .insert({
        organization_id: orgId,
        name: "W3 Observação Escalação",
        is_active: true,
        system_prompt: PROMPT,
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`ai_agents: ${error?.message}`);
    agentId = (data as { id: string }).id;
  }



  const { rows: next } = await pool.query<{ n: number }>(
    `select coalesce(max(version_number), 0) + 1 as n from ai_agent_versions where agent_id = $1`,
    [agentId],
  );
  await pool.query(
    `update ai_agent_versions set status = 'superseded', superseded_at = now()
      where agent_id = $1 and status = 'published'`,
    [agentId],
  );
  const { rows: version } = await pool.query<{ id: string }>(
    `insert into ai_agent_versions
       (organization_id, agent_id, version_number, system_prompt, provider, model,
        credential_id, tool_ids, channel_session_id, status, published_at,
        handoff_tool_enabled, cases_enabled, max_steps)
     values ($1,$2,$7,$3,'openai','gpt-5.6-terra',$4,$5,$6,'published',now(),true,true,12)
     returning id`,
    [orgId, agentId, PROMPT, credId, TOOLS, sessionId, next[0]!.n],
  );
  await pool.query(`update ai_agents set published_version_id = $2 where id = $1`, [
    agentId,
    version[0]!.id,
  ]);


  await pool.query(`delete from messages where organization_id = $1 and channel_session_id = $2`, [
    orgId,
    sessionId,
  ]);
  await pool.query(
    `delete from agent_cases where organization_id = $1 and conversation_id in
       (select id from conversations where channel_session_id = $2)`,
    [orgId, sessionId],
  );
  await pool.query(
    `delete from lead_checkpoints where organization_id = $1 and contact_id in
       (select id from contacts where organization_id = $1 and phone_number = $2)`,
    [orgId, PHONE],
  );
  await pool.query(
    `delete from conversation_notes where organization_id = $1 and conversation_id in
       (select id from conversations where channel_session_id = $2)`,
    [orgId, sessionId],
  );
  await pool.query(
    `delete from conversations where organization_id = $1 and channel_session_id = $2`,
    [orgId, sessionId],
  );


  await pool.query(
    `delete from lead_notes where organization_id = $1 and contact_id in
       (select id from contacts where organization_id = $1 and phone_number = $2)`,
    [orgId, PHONE],
  );

  const { data: sessionFinal } = await admin
    .from("channel_sessions")
    .select("webhook_path_token")
    .eq("id", sessionId)
    .single();

  console.info(
    JSON.stringify(
      {
        org: orgId,
        sessao: SESSION,
        sessao_id: sessionId,
        agente_id: agentId,
        versao_id: version[0]!.id,
        tools: TOOLS.length,
        telefone: PHONE,
        // PREFIXO, não o token. `webhook_path_token` é credencial viva:
        webhook_token_prefixo: `${(sessionFinal as { webhook_path_token: string }).webhook_path_token.slice(0, 8)}…`,
      },
      null,
      2,
    ),
  );
  await pool.end();
}

main().catch(async (err) => {
  console.error("[observar] falhou:", err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
