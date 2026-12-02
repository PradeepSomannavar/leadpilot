import * as fs from "node:fs";

import { createClient } from "@supabase/supabase-js";

import { escolherAlvo } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const creds = JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8"));
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const PIPE = "35bf4ac9-c5e0-4f7d-846a-99b1bcc92d69";
const ORDERS = "48c02b4a-0ca1-4bca-8ef0-206b6d240d23";

async function main(): Promise<void> {
  const user = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const m = creds.users.manager;
  const ROLE = process.env.PAPEL ?? "usuario";
  let token: string;
  if (ROLE === "service") {

    token = env.SUPABASE_SERVICE_ROLE_KEY!;
  } else {
    const { data: session, error: authErr } = await user.auth.signInWithPassword({
      email: m.email,
      password: creds.password,
    });
    if (authErr || !session.session) throw new Error(`login falhou: ${authErr?.message}`);
    token = session.session.access_token;
  }
  console.info(`papel do assinante: ${ROLE}`);
  await user.realtime.setAuth(token);


  user.realtime.connect();
  await new Promise((r) => setTimeout(r, 2500));
  await user.realtime.setAuth(token);
  console.info(`autenticado (${ROLE})`);

  const received: string[] = [];
  const channel = user
    .channel("prova-ri")
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "crm_leads" }, () =>
      received.push("UPDATE crm_leads"),
    )
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "crm_lead_activities" }, () =>
      received.push("INSERT crm_lead_activities"),
    );

  await new Promise<void>((resolve, reject) => {
    channel.subscribe((status) => {
      console.info(`canal: ${status}`);
      if (status === "SUBSCRIBED") resolve();
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(new Error(status));
    });
  });
  await new Promise((r) => setTimeout(r, 6000));

  const catches = async (pipe: string) => {
    const { data } = await admin
      .from("crm_leads").select("id, organization_id, title").eq("pipeline_id", pipe);
    const list = (data ?? []) as Array<{ id: string; organization_id: string; title: string }>;
    return escolherAlvo(list, (l) => l.id, `lead do pipeline ${pipe.slice(0, 8)}`);
  };
  const alive = await catches(PIPE);
  const orders = await catches(ORDERS);

  const activity = (l: { id: string; organization_id: string }, brand: string) =>
    admin.from("crm_lead_activities").insert({
      organization_id: l.organization_id,
      lead_id: l.id,
      type: "note",
      source_module: "crm",
      source_id: l.id,
      actor_kind: "system",
      reason: `sonda replica identity · ${brand}`,
    });

  await admin.from("crm_leads").update({ title: `${alive.title} ` }).eq("id", alive.id);
  const [n1, n2] = await Promise.all([activity(orders, "pedidos"), activity(alive, "crm vivo")]);
  if (n1.error || n2.error) throw new Error(`INSERT falhou: ${n1.error?.message ?? n2.error?.message}`);

  await new Promise((r) => setTimeout(r, 7000));
  const account = (t: string) => received.filter((x) => x === t).length;
  console.info(`recebidos (${received.length}): ${JSON.stringify(received)}`);
  console.info(`  UPDATE crm_leads ........................ ${account("UPDATE crm_leads") ? "CHEGOU" : "não chegou"}`);
  console.info(`  INSERTs de atividade ...................... ${account("INSERT crm_lead_activities")} de 2`);

  await admin.from("crm_leads").update({ title: alive.title }).eq("id", alive.id);
  await user.removeAllChannels();
  process.exit(0);
}
void main();
