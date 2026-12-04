import * as fs from "node:fs";

import { createClient } from "@supabase/supabase-js";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const creds = JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8"));
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const ORG = "6e567068-fd1c-4f94-ae1f-40e0334be190";
const ALIVE = "35bf4ac9-c5e0-4f7d-846a-99b1bcc92d69";

async function main(): Promise<void> {
  const user = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const { data: s } = await user.auth.signInWithPassword({
    email: creds.users.manager.email,
    password: creds.password,
  });
  await user.realtime.setAuth(s!.session!.access_token);
  user.realtime.connect();
  await new Promise((r) => setTimeout(r, 2500));
  await user.realtime.setAuth(s!.session!.access_token);

  const arrived = new Set<string>();
  const channel = user
    .channel("owner-kind")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "crm_lead_activities" }, (p) => {
      const id = (p as { new?: { lead_id?: string } }).new?.lead_id;
      if (id) arrived.add(id);
    });
  await new Promise<void>((response, rej) =>
    channel.subscribe((st) => (st === "SUBSCRIBED" ? response() : st === "CHANNEL_ERROR" ? rej(new Error(st)) : undefined)),
  );
  await new Promise((r) => setTimeout(r, 6000));

  const byOwner = async (kind: string | null) => {
    const q = admin.from("crm_leads").select("id, title").eq("pipeline_id", ALIVE).order("id");
    const { data } = await (kind === null ? q.is("owner_kind", null) : q.eq("owner_kind", kind));
    return (data ?? []) as Array<{ id: string; title: string }>;
  };
  const ai = await byOwner("ai");
  const human = await byOwner("user");
  console.info(`no MESMO pipeline: ${ai.length} com dono agente · ${human.length} com dono humano`);



  const grid: Array<{ id: string; owner: string }> = [];
  for (let i = 0; i < Math.max(ai.length, human.length); i++) {
    if (ai[i]) grid.push({ id: ai[i]!.id, owner: "ai" });
    if (human[i]) grid.push({ id: human[i]!.id, owner: "user" });
  }

  for (const g of grid) {
    await admin.from("crm_lead_activities").insert({
      organization_id: ORG,
      lead_id: g.id,
      type: "note",
      source_module: "crm",
      source_id: g.id,
      actor_kind: "system",
      reason: `owner_kind=${g.owner}`,
    });
    await new Promise((r) => setTimeout(r, 2500));
  }
  await new Promise((r) => setTimeout(r, 8000));

  const row = (o: string) => {
    const doType = grid.filter((g) => g.owner === o);
    const ok = doType.filter((g) => arrived.has(g.id)).length;
    return `${ok}/${doType.length}`;
  };
  console.info(`\nchegaram · dono AGENTE: ${row("ai")} · dono HUMANO: ${row("user")}`);
  const lost = grid.filter((g) => !arrived.has(g.id));
  if (lost.length) {
    console.info("perdidos:");
    for (const p of lost) console.info(`  ${p.id.slice(0, 8)} owner=${p.owner}`);
  } else {
    console.info("nenhum perdido — owner_kind NÃO explica o defeito nesta janela");
  }
  await user.removeAllChannels();
  process.exit(0);
}
void main();
