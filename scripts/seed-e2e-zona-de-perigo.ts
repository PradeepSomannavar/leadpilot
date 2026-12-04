



import * as fs from "node:fs";
import * as path from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-zona-de-perigo", credentials);

const admin: SupabaseClient = createClient(credentials.url, credentials.serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Side {
  readonly slug: string;
  readonly nome: string;
  readonly contato: string;
  readonly lead: string;
  readonly mensagem: string;
  readonly telefone: string;
  readonly sessao: string;
}

const A: Side = {
  slug: "e2e-zona-perigo-a",
  nome: "E2E Zona De Perigo A",
  contato: "Contato Zona A Descartavel",
  lead: "Negocio Zona A Descartavel",
  mensagem: "mensagem da zona A que tem de sumir",
  telefone: "+5511970000001",
  sessao: "e2e-zona-a",
};
const B: Side = {
  slug: "e2e-zona-perigo-b",
  nome: "E2E Zona De Perigo B",
  contato: "Contato Zona B Intocavel",
  lead: "Negocio Zona B Intocavel",
  mensagem: "mensagem da zona B que NAO pode sumir",
  telefone: "+5511970000002",
  sessao: "e2e-zona-b",
};

async function ensureOrg(side: Side): Promise<string> {
  const { data: existing, error } = await admin
    .from("organizations")
    .select("id")
    .eq("slug", side.slug)
    .maybeSingle();
  if (error) throw new Error(`buscar org ${side.slug}: ${error.message}`);
  if (existing) {


    const { error: updErr } = await admin
      .from("organizations")
      .update({ display_name: side.nome, onboarded_at: new Date().toISOString() } as never)
      .eq("id", (existing as { id: string }).id);
    if (updErr) throw new Error(`reafirmar org ${side.slug}: ${updErr.message}`);
    return (existing as { id: string }).id;
  }
  const { data, error: insErr } = await admin
    .from("organizations")
    .insert({
      slug: side.slug,
      display_name: side.nome,
      legal_name: side.nome,
      timezone: "America/Sao_Paulo",
      locale: "pt-BR",
      onboarded_at: new Date().toISOString(),
    } as never)
    .select("id")
    .single();
  if (insErr || !data) throw new Error(`criar org ${side.slug}: ${insErr?.message}`);
  return (data as { id: string }).id;
}

async function ensureMemberAdmin(userId: string, orgId: string): Promise<void> {
  const { data: existingLocal, error } = await admin
    .from("user_organizations")
    .select("user_id")
    .eq("user_id", userId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(`buscar membership: ${error.message}`);
  if (existingLocal) {
    const { error: updErr } = await admin
      .from("user_organizations")
      .update({ role: "admin", revoked_at: null } as never)
      .eq("user_id", userId)
      .eq("organization_id", orgId);
    if (updErr) throw new Error(`atualizar membership: ${updErr.message}`);
    return;
  }
  const { error: insErr } = await admin.from("user_organizations").insert({
    user_id: userId,
    organization_id: orgId,
    role: "admin",
    accepted_at: new Date().toISOString(),
  } as never);
  if (insErr) throw new Error(`inserir membership: ${insErr.message}`);
}

async function ensureChannel(orgId: string, sideLocal: Side): Promise<string> {
  const { data: existingLocal2 } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("organization_id", orgId)
    .eq("waha_session_name", sideLocal.sessao)
    .maybeSingle();
  if (existingLocal2) return (existingLocal2 as { id: string }).id;
  const { data, error } = await admin
    .from("channel_sessions")
    .insert({
      organization_id: orgId,
      waha_session_name: sideLocal.sessao,
      display_name: `Canal ${sideLocal.nome}`,
      phone_number: sideLocal.telefone,
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
    } as never)
    .select("id")
    .single();
  if (error || !data) throw new Error(`criar canal ${sideLocal.sessao}: ${error?.message}`);
  return (data as { id: string }).id;
}





async function seedDataOperational(orgId: string, sideLocal2: Side, channelId: string) {
  for (const table of [
    "messages",
    "conversations",
    "calendar_appointments",
    "orders",
    "crm_leads",
    "contacts",
  ]) {
    const { error } = await admin.from(table).delete().eq("organization_id", orgId);
    if (error) throw new Error(`limpar ${table} de ${sideLocal2.slug}: ${error.message}`);
  }

  const { data: contato, error: cErr } = await admin
    .from("contacts")
    .insert({
      organization_id: orgId,
      name: sideLocal2.contato,
      display_name: sideLocal2.contato,
      phone_number: sideLocal2.telefone,
    } as never)
    .select("id")
    .single();
  if (cErr || !contato) throw new Error(`criar contato de ${sideLocal2.slug}: ${cErr?.message}`);
  const contactId = (contato as { id: string }).id;

  const { data: conversation, error: convErr } = await admin
    .from("conversations")
    .insert({
      organization_id: orgId,
      contact_id: contactId,
      channel_session_id: channelId,
      status: "open",
    } as never)
    .select("id")
    .single();
  if (convErr || !conversation) throw new Error(`criar conversa de ${sideLocal2.slug}: ${convErr?.message}`);
  const conversationId = (conversation as { id: string }).id;

  const { error: mErr } = await admin.from("messages").insert([
    {
      organization_id: orgId,
      conversation_id: conversationId,
      channel_session_id: channelId,
      contact_id: contactId,
      type: "text",
      direction: "inbound",
      status: "received",
      body: sideLocal2.mensagem,
      external_id: `${sideLocal2.slug}-msg-1`,
    },
    {
      organization_id: orgId,
      conversation_id: conversationId,
      channel_session_id: channelId,
      contact_id: contactId,
      type: "text",
      direction: "outbound",
      status: "sent",
      body: `resposta — ${sideLocal2.mensagem}`,
      external_id: `${sideLocal2.slug}-msg-2`,
    },
  ] as never);
  if (mErr) throw new Error(`criar mensagens de ${sideLocal2.slug}: ${mErr.message}`);

  const { data: pipeline, error: fErr } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .maybeSingle();
  if (fErr) throw new Error(`buscar funil de ${sideLocal2.slug}: ${fErr.message}`);
  if (!pipeline) throw new Error(`org ${sideLocal2.slug} sem funil padrão provisionado`);
  const pipelineId = (pipeline as { id: string }).id;

  const { data: stage, error: eErr } = await admin
    .from("crm_stages")
    .select("id, name")
    .eq("pipeline_id", pipelineId)
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (eErr || !stage) throw new Error(`buscar etapa de ${sideLocal2.slug}: ${eErr?.message}`);

  const { error: lErr } = await admin.from("crm_leads").insert({
    organization_id: orgId,
    pipeline_id: pipelineId,
    stage_id: (stage as { id: string }).id,
    title: sideLocal2.lead,
    contact_id: contactId,
  } as never);
  if (lErr) throw new Error(`criar lead de ${sideLocal2.slug}: ${lErr.message}`);

  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const { error: aErr } = await admin.from("calendar_appointments").insert({
    organization_id: orgId,
    contact_id: contactId,
    title: `Consulta — ${sideLocal2.contato}`,
    starts_at: tomorrow.toISOString(),
    ends_at: new Date(tomorrow.getTime() + 30 * 60 * 1000).toISOString(),
  } as never);
  if (aErr) throw new Error(`criar agendamento de ${sideLocal2.slug}: ${aErr.message}`);

  const { error: oErr } = await admin.from("orders").insert({
    organization_id: orgId,
    contact_id: contactId,
    external_id: `${sideLocal2.slug}-pedido-1`,
    external_provider: "nuvemshop",
    status: "paid",
    total_cents: 12345,
    ordered_at: new Date().toISOString(),
  } as never);
  if (oErr) throw new Error(`criar pedido de ${sideLocal2.slug}: ${oErr.message}`);

  return { contactId, conversationId, pipelineId, etapa: (stage as { name: string }).name };
}

async function main() {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts` antes");
  }
  const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as {
    users: Record<string, { id: string; email: string } | undefined>;
    zona_de_perigo?: unknown;
  };
  const user = creds.users.manager;
  if (!user) throw new Error("`.e2e-creds.json` sem o usuário `manager`");

  const orgA = await ensureOrg(A);
  const orgB = await ensureOrg(B);
  await ensureMemberAdmin(user.id, orgA);
  await ensureMemberAdmin(user.id, orgB);

  const channelA = await ensureChannel(orgA, A);
  const channelB = await ensureChannel(orgB, B);
  const dataA = await seedDataOperational(orgA, A, channelA);
  await seedDataOperational(orgB, B, channelB);

  creds.zona_de_perigo = {
    org_a_id: orgA,
    org_a_nome: A.nome,
    org_a_contato: A.contato,
    org_a_lead: A.lead,
    org_a_funil_id: dataA.pipelineId,
    org_a_etapa: dataA.etapa,
    org_b_id: orgB,
    org_b_nome: B.nome,
    org_b_contato: B.contato,
    org_b_lead: B.lead,
    usuario_email: user.email,
  };
  fs.writeFileSync(CREDS_PATH, JSON.stringify(creds, null, 2));
  console.info(`[seed-zona] A=${orgA} B=${orgB} — dono ${user.email} é admin nas duas`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
