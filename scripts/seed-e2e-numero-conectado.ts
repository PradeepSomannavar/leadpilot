



import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const SESSION_NAME = "e2e-numero-conectado";

interface Creds {
  org_id: string;
  numero_conectado?: { channel_session_id: string };
}

async function main(): Promise<void> {


  const credentials = credenciaisSupabaseDeTeste();
  anunciarDestino("seed-e2e-numero-conectado", credentials);
  const admin = createClient(credentials.url, credentials.serviceRole, {
    auth: { persistSession: false },
  });

  const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  const orgId = creds.org_id;

  const { data: existing } = await admin
    .from("channel_sessions")
    .select("id, status")
    .eq("organization_id", orgId)
    .eq("waha_session_name", SESSION_NAME)
    .maybeSingle();

  let id: string;
  if (existing) {
    id = (existing as { id: string }).id;


    await admin.from("channel_sessions").update({ status: "WORKING" }).eq("id", id);
  } else {
    const { data, error } = await admin
      .from("channel_sessions")
      .insert({
        organization_id: orgId,
        waha_session_name: SESSION_NAME,
        display_name: "Número conectado (E2E)",
        phone_number: "+5511999990000",
        status: "WORKING",
        webhook_secret_encrypted: "\\x00",
      } as never)
      .select("id")
      .single();
    if (error || !data) throw new Error(`insert channel_sessions: ${error?.message}`);
    id = (data as { id: string }).id;
  }

  creds.numero_conectado = { channel_session_id: id };
  fs.writeFileSync(CREDS_PATH, JSON.stringify(creds, null, 2));
  console.log(`[seed] número conectado (WORKING): ${id}`);

  await garantirJanelaSempreAberta(admin, orgId);
}


export async function garantirJanelaSempreAberta(
  admin: ReturnType<typeof createClient>,
  orgId: string,
): Promise<void> {
  const { data: sessions, error: errorSessions } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("organization_id", orgId);
  if (errorSessions) throw new Error(`select channel_sessions: ${errorSessions.message}`);

  const rows = (sessions ?? []).map((s) => ({
    organization_id: orgId,
    channel_session_id: (s as { id: string }).id,


    window_start_hour: 0,
    window_end_hour: 24,


    allow_sunday: true,
  }));
  if (rows.length === 0) return;

  const { error } = await admin
    .from("channel_knobs")
    .upsert(rows as never, { onConflict: "organization_id,channel_session_id" });


  if (error) throw new Error(`upsert channel_knobs: ${error.message}`);
  console.log(`[seed] janela de envio fixada em 0h-24h (domingo liberado) em ${rows.length} canal(is)`);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
