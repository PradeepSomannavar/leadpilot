/**
 * Um número de WhatsApp CONECTADO (`status = 'WORKING'`) para as specs que
 * exercitam envio automatizado.
 */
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
  // `process.env` VENCE o `.env.local` (ver scripts/lib/env-de-teste.ts), e o
  // destino é ANUNCIADO:
  const credenciais = credenciaisSupabaseDeTeste();
  anunciarDestino("seed-e2e-numero-conectado", credenciais);
  const admin = createClient(credenciais.url, credenciais.serviceRole, {
    auth: { persistSession: false },
  });

  const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  const orgId = creds.org_id;

  const { data: existente } = await admin
    .from("channel_sessions")
    .select("id, status")
    .eq("organization_id", orgId)
    .eq("waha_session_name", SESSION_NAME)
    .maybeSingle();

  let id: string;
  if (existente) {
    id = (existente as { id: string }).id;
    // Uma spec anterior pode ter deixado o status em outro valor (o watchdog
    // reconcilia com o WAHA real, que aqui não existe). Reafirma WORKING.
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

/** A JANELA DE ENVIO É ENTRADA DO CENÁRIO, NÃO O RELÓGIO DE PAREDE. */
export async function garantirJanelaSempreAberta(
  admin: ReturnType<typeof createClient>,
  orgId: string,
): Promise<void> {
  const { data: sessoes, error: erroSessoes } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("organization_id", orgId);
  if (erroSessoes) throw new Error(`select channel_sessions: ${erroSessoes.message}`);

  const linhas = (sessoes ?? []).map((s) => ({
    organization_id: orgId,
    channel_session_id: (s as { id: string }).id,
    // 0..24 abre SEMPRE: `insideWindow` é `h >= start && h < end` sobre uma
    // hora normalizada em 0..23.
    window_start_hour: 0,
    window_end_hour: 24,
    // A guarda de domingo roda ANTES da faixa horária: sem ela, o buraco
    // voltaria um dia por semana, e voltaria pior — o dia inteiro.
    allow_sunday: true,
  }));
  if (linhas.length === 0) return;

  const { error } = await admin
    .from("channel_knobs")
    .upsert(linhas as never, { onConflict: "organization_id,channel_session_id" });
  // `throw`, nunca um aviso: um seed que falha calado devolve as specs ao
  // regime antigo, e o vermelho volta a depender da hora — que é exatamente o …
  if (error) throw new Error(`upsert channel_knobs: ${error.message}`);
  console.log(`[seed] janela de envio fixada em 0h-24h (domingo liberado) em ${linhas.length} canal(is)`);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
