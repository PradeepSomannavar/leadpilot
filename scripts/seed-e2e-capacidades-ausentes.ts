
import * as fs from "node:fs";
import * as path from "node:path";

import pg from "pg";

import { avisarCapacidadesAusentes } from "../lib/agent-engine/agent/inbound-turn";
import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

// `process.env` VENCE o `.env.local` (ver scripts/lib/env-de-teste.ts).
const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-capacidades-ausentes", credentials);
const env = {
  NEXT_PUBLIC_SUPABASE_URL: credentials.url,
  SUPABASE_SERVICE_ROLE_KEY: credentials.serviceRole,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: credentials.anonKey,
  NEXT_PUBLIC_APP_URL: credentials.appUrl,
  SUPABASE_DB_URL: credentials.dbUrl,
} as Record<string, string>;

const pool = new pg.Pool({ connectionString: env.SUPABASE_DB_URL! });


const REASON_REAL =
  'ephemeral_token_insert_failed: duplicate key value violates unique constraint "api_tokens_organization_id_prefix_key"';

const logSilent = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as Parameters<typeof avisarCapacidadesAusentes>[4];

async function main(): Promise<void> {
  const creds = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8"),
  ) as { org_id: string; escalacao?: { conversation_id: string } };
  const orgId = creds.org_id;



  await pool.query(
    `delete from agent_inbox_items where organization_id = $1 and kind = 'capabilities_missing'`,
    [orgId],
  );

  const { rows: conv } = await pool.query<{ id: string }>(
    `select id from conversations where organization_id = $1 order by created_at desc limit 1`,
    [orgId],
  );
  const conversationId = creds.escalacao?.conversation_id ?? conv[0]?.id;
  if (!conversationId) throw new Error("nenhuma conversa na org para referenciar o aviso");

  await avisarCapacidadesAusentes(pool, orgId, conversationId, REASON_REAL, logSilent);

  const { rows } = await pool.query<{ kind: string; severity: string; title: string }>(
    `select kind, severity, title from agent_inbox_items
      where organization_id = $1 and kind = 'capabilities_missing' and status = 'open'`,
    [orgId],
  );
  if (rows.length !== 1) {
    throw new Error(`esperava 1 aviso aberto, achei ${rows.length}`);
  }
  console.info(
    `[seed-capacidades] aviso criado pelo emissor real: ${rows[0]!.kind} · ${rows[0]!.severity} · "${rows[0]!.title}"`,
  );
  await pool.end();
}

main().catch(async (err) => {
  console.error("[seed-capacidades] falhou:", err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
