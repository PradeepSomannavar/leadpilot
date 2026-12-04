import * as fs from "node:fs";

import { createClient } from "@supabase/supabase-js";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const creds = JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8"));
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const PIPES: Record<string, string> = {
  "CRM Vivo": "35bf4ac9-c5e0-4f7d-846a-99b1bcc92d69",
  Pedidos: "48c02b4a-0ca1-4bca-8ef0-206b6d240d23",
};

async function main(): Promise<void> {
  const user = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const { data: session } = await user.auth.signInWithPassword({
    email: creds.users.manager.email,
    password: creds.password,
  });
  await user.realtime.setAuth(session!.session!.access_token);
  user.realtime.connect();
  await new Promise((r) => setTimeout(r, 2500));
  await user.realtime.setAuth(session!.session!.access_token);

  const arrived = new Set<string>();
  const channel = user
    .channel("caca-linha")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "crm_lead_activities" }, (p) => {
      const id = (p as { new?: { lead_id?: string } }).new?.lead_id;
      if (id) arrived.add(id);
    });
  await new Promise<void>((response, rej) =>
    channel.subscribe((s) => (s === "SUBSCRIBED" ? response() : s === "CHANNEL_ERROR" ? rej(new Error(s)) : undefined)),
  );
  await new Promise((r) => setTimeout(r, 6000));



  const alvos: Array<{ id: string; rotulo: string; owner: string }> = [];
  for (const [name, pipe] of Object.entries(PIPES)) {
    const { data } = await admin
      .from("crm_leads")
      .select("id, owner_kind, title")
      .eq("pipeline_id", pipe)
      .order("id");
    for (const l of (data ?? []) as Array<{ id: string; owner_kind: string | null; title: string }>) {
      alvos.push({ id: l.id, rotulo: name, owner: l.owner_kind ?? "null" });
    }
  }

  const org = "6e567068-fd1c-4f94-ae1f-40e0334be190";
  for (const a of alvos) {
    await admin.from("crm_lead_activities").insert({
      organization_id: org,
      lead_id: a.id,
      type: "note",
      source_module: "crm",
      source_id: a.id,
      actor_kind: "system",
      reason: "caça à linha envenenada",
    });
    await new Promise((r) => setTimeout(r, 1200));
  }
  await new Promise((r) => setTimeout(r, 8000));

  const lost = alvos.filter((a) => !arrived.has(a.id));
  console.info(`\nenviados ${alvos.length} · chegaram ${arrived.size} · PERDIDOS ${lost.length}`);
  for (const [name] of Object.entries(PIPES)) {
    const doPipe = alvos.filter((a) => a.rotulo === name);
    const p = doPipe.filter((a) => !arrived.has(a.id));
    console.info(`  ${name}: ${doPipe.length - p.length}/${doPipe.length} chegaram`);
  }
  if (lost.length > 0) {
    console.info("\nLINHAS QUE NÃO CHEGARAM:");
    for (const p of lost) console.info(`  ${p.id.slice(0, 8)} · ${p.rotulo} · owner_kind=${p.owner}`);
  }
  await user.removeAllChannels();
  process.exit(0);
}
void main();
