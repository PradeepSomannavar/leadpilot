
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-duas-organizacoes", credentials);

const admin = createClient(credentials.url, credentials.serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");


const ORG_B_SLUG = "e2e-org-b";
const ORG_B_NAME = "E2E Segunda Organização";


const TYPE_A = { slug: "so-da-org-a", nome: "Atendimento Só Da Org A" };
const TYPE_B = { slug: "so-da-org-b", nome: "Atendimento Só Da Org B" };

interface Creds {
  org_id: string;
  password: string;
  users?: Record<string, { id: string; email: string; role: string }>;
  duas_orgs?: unknown;
}

async function orgB(): Promise<string> {
  const { data: existing, error } = await admin
    .from("organizations")
    .select("id")
    .eq("slug", ORG_B_SLUG)
    .maybeSingle();
  if (error) throw new Error(`buscar org B: ${error.message}`);
  if (existing) {
    const id = (existing as { id: string }).id;




    const { error: fixErr } = await admin
      .from("organizations")
      .update({ onboarded_at: new Date().toISOString() } as never)
      .eq("id", id)
      .is("onboarded_at", null);
    if (fixErr) throw new Error(`garantir onboarding da org B: ${fixErr.message}`);
    return id;
  }

  const { data, error: insErr } = await admin
    .from("organizations")
    .insert({
      slug: ORG_B_SLUG,
      display_name: ORG_B_NAME,
      legal_name: ORG_B_NAME,
      timezone: "America/Sao_Paulo",
      locale: "pt-BR",
      onboarded_at: new Date().toISOString(),
    } as never)
    .select("id")
    .single();
  if (insErr || !data) throw new Error(`criar org B: ${insErr?.message}`);
  return (data as { id: string }).id;
}

async function memberOf(userId: string, orgId: string): Promise<void> {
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

async function typeExclusive(orgId: string, t: { slug: string; nome: string }, ownerId: string): Promise<string> {
  const { data: existingLocal2 } = await admin
    .from("calendar_event_types")
    .select("id")
    .eq("organization_id", orgId)
    .eq("slug", t.slug)
    .maybeSingle();
  if (existingLocal2) return (existingLocal2 as { id: string }).id;

  const { data, error } = await admin
    .from("calendar_event_types")
    .insert({
      organization_id: orgId,
      name: t.nome,
      slug: t.slug,
      description: "Tipo exclusivo desta organização — usado pela spec de escopo.",
      duration_minutes: 30,
      minimum_notice_minutes: 60,
      booking_window_days: 60,
      is_active: true,
      default_owner_user_id: ownerId,
    } as never)
    .select("id")
    .single();
  if (error) throw new Error(`calendar_event_types (${t.slug}): ${error.message}`);
  return (data as { id: string }).id;
}

async function main(): Promise<void> {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error(`${CREDS_PATH} não existe — rode scripts/seed-e2e-credentials.ts antes.`);
  }
  const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!creds.org_id) throw new Error(".e2e-creds.json sem org_id");



  const user = creds.users?.manager;
  if (!user) throw new Error(".e2e-creds.json sem `users.manager` — rode seed-e2e-credentials.ts");

  const orgBId = await orgB();
  if (orgBId === creds.org_id) throw new Error("org B saiu igual à org A — o cenário não existiria");
  await memberOf(user.id, orgBId);

  const typeAId = await typeExclusive(creds.org_id, TYPE_A, user.id);
  const typeBId = await typeExclusive(orgBId, TYPE_B, user.id);

  const block = {
    org_a_id: creds.org_id,
    org_b_id: orgBId,
    org_b_nome: ORG_B_NAME,
    usuario_email: user.email,
    tipo_a: { ...TYPE_A, id: typeAId },
    tipo_b: { ...TYPE_B, id: typeBId },
  };
  fs.writeFileSync(CREDS_PATH, JSON.stringify({ ...creds, duas_orgs: block }, null, 2));
  console.info(`[seed-e2e-duas-organizacoes] ${JSON.stringify(block)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
