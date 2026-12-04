
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-agenda", credentials);
for (const [k, v] of Object.entries({
  NEXT_PUBLIC_SUPABASE_URL: credentials.url,
  SUPABASE_SERVICE_ROLE_KEY: credentials.serviceRole,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: credentials.anonKey,
  NEXT_PUBLIC_APP_URL: credentials.appUrl,
})) process.env[k] ??= v as string;

const admin = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");


const TYPE_SLUG = "consulta-e2e";
const TYPE_NAME = "Consulta E2E";
const CONTACT_NAME = "Paciente Agenda E2E";
const CONTACT_PHONE = "+5511988887777";
const TIME_ZONE = "America/Sao_Paulo";

interface Creds {
  org_id: string;

  users?: Record<string, { id: string; email: string; role: string }>;
  agenda?: unknown;
}

async function typeOfCustomerService(orgId: string, ownerId: string | null): Promise<string> {
  const { data: existing } = await admin
    .from("calendar_event_types")
    .select("id")
    .eq("organization_id", orgId)
    .eq("slug", TYPE_SLUG)
    .maybeSingle();
  if (existing) return (existing as { id: string }).id;

  const { data, error } = await admin
    .from("calendar_event_types")
    .insert({
      organization_id: orgId,
      name: TYPE_NAME,
      slug: TYPE_SLUG,
      description: "Tipo semeado para as jornadas E2E de agenda.",
      duration_minutes: 30,
      minimum_notice_minutes: 60,
      booking_window_days: 60,
      is_active: true,
      ...(ownerId ? { default_owner_user_id: ownerId } : {}),
    } as never)
    .select("id")
    .single();
  if (error) throw new Error(`calendar_event_types: ${error.message}`);
  return (data as { id: string }).id;
}

async function journeyPublished(orgId: string, userId: string): Promise<void> {


  const schedule = {
    timezone: TIME_ZONE,
    windows: [1, 2, 3, 4, 5].map((dow) => ({ dow, start: "09:00", end: "18:00" })),
  };
  const { error } = await admin
    .from("attendant_availability")
    .upsert(
      { organization_id: orgId, user_id: userId, is_available: true, schedule } as never,
      { onConflict: "organization_id,user_id" },
    );
  if (error) throw new Error(`attendant_availability: ${error.message}`);
}

async function contact(orgId: string): Promise<string> {
  const { data: existingLocal } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .eq("phone_number", CONTACT_PHONE)
    .maybeSingle();
  if (existingLocal) return (existingLocal as { id: string }).id;

  const { data, error } = await admin
    .from("contacts")
    .insert({ organization_id: orgId, name: CONTACT_NAME, phone_number: CONTACT_PHONE } as never)
    .select("id")
    .single();
  if (error) throw new Error(`contacts: ${error.message}`);
  return (data as { id: string }).id;
}

async function main(): Promise<void> {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error(`${CREDS_PATH} não existe — rode scripts/seed-e2e-credentials.ts antes.`);
  }
  const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!creds.org_id) throw new Error(".e2e-creds.json sem org_id");


  const ownerIdLocal = creds.users?.agent?.id ?? null;
  if (!ownerIdLocal) {


    throw new Error(
      ".e2e-creds.json sem `users.agent.id` — a jornada precisa de um atendente dono, e " +
        "semear sem ele deixaria a agenda em `sem_responsavel`, que é o caminho de recusa. " +
        "Rode scripts/seed-e2e-credentials.ts antes.",
    );
  }

  await journeyPublished(creds.org_id, ownerIdLocal);
  const typeId = await typeOfCustomerService(creds.org_id, ownerIdLocal);
  const contactId = await contact(creds.org_id);

  const bloco = {
    tipo_id: typeId,
    tipo_slug: TYPE_SLUG,
    tipo_nome: TYPE_NAME,
    dono_user_id: ownerIdLocal,
    contato_id: contactId,
    contato_nome: CONTACT_NAME,
    fuso: TIME_ZONE,
  };
  fs.writeFileSync(CREDS_PATH, JSON.stringify({ ...creds, agenda: bloco }, null, 2));
  console.info(`[seed-e2e-agenda] ${JSON.stringify(bloco)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
