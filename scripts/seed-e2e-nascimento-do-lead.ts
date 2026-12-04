
import { createClient } from "@supabase/supabase-js";
import * as fs from "node:fs";
import * as path from "node:path";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-nascimento-do-lead", credentials);

const admin = createClient(credentials.url, credentials.serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const SESSION_NAME = "e2e-nascimento-session";
/** Fixo e idempotente: o spec precisa saber a URL antes de chamar. */
const WEBHOOK_TOKEN = "e2e-nascimento-token-fixo-0001";

interface Creds {
  org_id: string;
  nascimento?: { webhook_token: string; session_name: string; pipeline_default_id: string };
}

function readCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error(".e2e-creds.json ausente — rode scripts/seed-e2e-credentials.ts primeiro");
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

async function ensureSession(orgId: string): Promise<void> {
  const { data: existing } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("organization_id", orgId)
    .eq("waha_session_name", SESSION_NAME)
    .maybeSingle();

  if (existing) {

    const { error } = await admin
      .from("channel_sessions")
      .update({ webhook_path_token: WEBHOOK_TOKEN } as never)
      .eq("id", (existing as { id: string }).id);
    if (error) throw new Error(`update channel_session: ${error.message}`);
    return;
  }

  const { error } = await admin.from("channel_sessions").insert({
    organization_id: orgId,
    waha_session_name: SESSION_NAME,
    display_name: "Número Nascimento E2E",


    webhook_secret_encrypted: "\\x00",
    webhook_path_token: WEBHOOK_TOKEN,
  } as never);
  if (error) throw new Error(`insert channel_session: ${error.message}`);
}

async function pipelineDefault(orgId: string): Promise<string> {
  const { data, error } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();
  if (error) throw new Error(`select pipeline default: ${error.message}`);
  if (!data) {
    throw new Error(
      "a organização de e2e não tem funil is_default — sem ele o lead não nasce, e o spec mediria o produto errado",
    );
  }
  return (data as { id: string }).id;
}

async function main(): Promise<void> {
  const creds = readCreds();
  await ensureSession(creds.org_id);
  const pipelineDefaultId = await pipelineDefault(creds.org_id);

  creds.nascimento = {
    webhook_token: WEBHOOK_TOKEN,
    session_name: SESSION_NAME,
    pipeline_default_id: pipelineDefaultId,
  };
  fs.writeFileSync(CREDS_PATH, `${JSON.stringify(creds, null, 2)}\n`);
  console.info(`seed-e2e-nascimento-do-lead: ok (funil de entrada ${pipelineDefaultId})`);
}

void main();
