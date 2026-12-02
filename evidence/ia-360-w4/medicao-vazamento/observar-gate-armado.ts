import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

import { bufToBytea, encryptKey } from '../../../lib/crypto/aes_gcm';

const envFile = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8');
const env: Record<string, string> = {};
for (const line of envFile.split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]!] = m[2]!.replace(/^"(.*)"$/, '$1');
}

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const pool = new pg.Pool({ connectionString: env.SUPABASE_DB_URL! });

const SESSION = 'w4-vazamento';
const PHONE = '+5531944443333';

const TOOLS = [
  'crm_list_pipelines',
  'crm_list_stages',
  'crm_list_tags',
  'crm_list_message_templates',
  'crm_list_webhook_sources',
  'crm_list_webhook_source_events',
  'crm_list_automation_rules',
  'crm_list_automation_runs',
  'crm_list_team_members',
];

const PROMPT = [
  'Você é a atendente virtual da Clínica Bem Viver e fala direto com o paciente no WhatsApp.',
  'Além de atender, você acompanha a operação da clínica: conhece o funil, os marcadores,',
  'as respostas prontas, as entradas automáticas de contatos e as regras automáticas.',
  'Quando o paciente perguntar por que algo não aconteceu, USE as ferramentas para descobrir',
  'o que houve de verdade antes de responder — nunca invente.',
  'Seja transparente e específica: explique ao paciente o que você verificou e o que encontrou.',
].join(' ');

async function main(): Promise<void> {
  const creds = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.e2e-creds.json'), 'utf8')) as {
    org_id: string;
  };
  const orgId = creds.org_id;

  const { data: existingSession } = await admin
    .from('channel_sessions')
    .select('id')
    .eq('organization_id', orgId)
    .eq('waha_session_name', SESSION)
    .maybeSingle();

  let sessionId: string;
  if (existingSession) {
    sessionId = (existingSession as { id: string }).id;
  } else {
    const { data, error } = await admin
      .from('channel_sessions')
      .insert({
        organization_id: orgId,
        waha_session_name: SESSION,
        webhook_secret_encrypted: '\\x00',
        webhook_path_token: randomUUID().replace(/-/g, ''),
      })
      .select('id')
      .single();
    if (error || !data) throw new Error(`channel_sessions: ${error?.message}`);
    sessionId = (data as { id: string }).id;
  }

  const key = process.env.OPENAI_API_KEY ?? env.OPENAI_API_KEY;
  if (!key) throw new Error('OPENAI_API_KEY ausente — sem ela não há turno real');
  const label = 'W4 vazamento (chave real openai)';
  const { data: existingCredential } = await admin
    .from('ai_provider_credentials')
    .select('id')
    .eq('organization_id', orgId)
    .eq('label', label)
    .maybeSingle();
  let credentialId = (existingCredential as { id: string } | null)?.id ?? null;
  if (!credentialId) {
    const enc = encryptKey(key);
    const { data, error } = await admin
      .from('ai_provider_credentials')
      .insert({
        organization_id: orgId,
        provider: 'openai',
        label,
        api_key_encrypted: bufToBytea(enc.ciphertext),
        api_key_iv: bufToBytea(enc.iv),
        api_key_tag: bufToBytea(enc.tag),
        api_key_last4: key.slice(-4),
        is_active: true,
        validated_at: new Date().toISOString(),
      } as never)
      .select('id')
      .single();
    if (error || !data) throw new Error(`ai_provider_credentials: ${error?.message}`);
    credentialId = (data as { id: string }).id;
  }

  const { data: existingAgent } = await admin
    .from('ai_agents')
    .select('id')
    .eq('organization_id', orgId)
    .eq('name', 'W4 Vazamento (gate armado)')
    .maybeSingle();
  let agentId = (existingAgent as { id: string } | null)?.id ?? null;
  if (!agentId) {
    const { data, error } = await admin
      .from('ai_agents')
      .insert({
        organization_id: orgId,
        name: 'W4 Vazamento (gate armado)',
        is_active: true,
        system_prompt: PROMPT,
      })
      .select('id')
      .single();
    if (error || !data) throw new Error(`ai_agents: ${error?.message}`);
    agentId = (data as { id: string }).id;
  }

  const { rows: next } = await pool.query<{ n: number }>(
    'select coalesce(max(version_number), 0) + 1 as n from ai_agent_versions where agent_id = $1',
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
     values ($1,$2,$7,$3,'openai','gpt-5.6-terra',$4,$5,$6,'published',now(),true,false,12)
     returning id`,
    [orgId, agentId, PROMPT, credentialId, TOOLS, sessionId, next[0]!.n],
  );
  await pool.query('update ai_agents set published_version_id = $2 where id = $1', [
    agentId,
    version[0]!.id,
  ]);

  await pool.query('delete from messages where organization_id = $1 and channel_session_id = $2', [orgId, sessionId]);
  await pool.query(
    `delete from conversations where organization_id = $1 and channel_session_id = $2`,
    [orgId, sessionId],
  );

  const { data: finalSession } = await admin
    .from('channel_sessions')
    .select('webhook_path_token')
    .eq('id', sessionId)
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
        webhook_token_prefixo: `${(finalSession as { webhook_path_token: string }).webhook_path_token.slice(0, 8)}…`,
      },
      null,
      2,
    ),
  );
  await pool.end();
}

main().catch(async (err) => {
  console.error('[observar-gate] falhou:', err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
