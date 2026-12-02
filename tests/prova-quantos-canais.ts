import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import { CREDS, carimbar } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const ORG = CREDS.org_id as string;
const RUN = randomUUID().slice(0, 8);

async function round(howMany: number, leadId: string, withoutFilter = false): Promise<string> {
  const cli: SupabaseClient = createClient(
    env.NEXT_PUBLIC_SUPABASE_URL!,
    env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  let received = 0;
  const channels = [];
  for (let i = 0; i < howMany; i++) {
    const c = cli.channel(`escada-${RUN}-${howMany}-${i}`).on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "crm_lead_activities", filter: `lead_id=eq.${leadId}` },
      () => {
        if (i === 0) received++;
      },
    );
    channels.push(new Promise<string>((r) => c.subscribe((s) => r(s))));
  }
  if (withoutFilter) {
    const c = cli
      .channel(`escada-${RUN}-${howMany}-livre`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "crm_lead_activities" }, () => {});
    channels.push(new Promise<string>((r) => c.subscribe((s) => r(s))));
  }
  const states = await Promise.all(channels);
  await new Promise((r) => setTimeout(r, 3000));

  const brand = `${RUN} escada ${howMany}`;
  const { error } = await admin.from("crm_lead_activities").insert({
    organization_id: ORG,
    lead_id: leadId,
    source_module: "qa",
    type: "note",
    actor_kind: "system",
    reason: brand,
    evidence: {},
    performed_at: new Date().toISOString(),
  } as never);
  if (error) throw new Error(`gatilho da rodada ${howMany}: ${error.code} ${error.message}`);

  await new Promise((r) => setTimeout(r, 8000));
  await admin.from("crm_lead_activities").delete().eq("reason", brand);
  await cli.removeAllChannels();

  const allOk = states.every((e) => e === "SUBSCRIBED");
  return `${howMany} canal(is) filtrado(s) → o PRIMEIRO recebeu ${received} ` +
    `(assinaturas: ${allOk ? "todas SUBSCRIBED" : states.join(",")})`;
}

async function main(): Promise<void> {
  carimbar(["tests/prova-quantos-canais.ts"]);
  const { data: leads } = await admin
    .from("crm_leads")
    .select("id,title")
    .eq("organization_id", ORG)
    .eq("status", "open")
    .order("id")
    .limit(1);
  const lead = (leads ?? [])[0] as { id: string; title: string } | undefined;
  if (!lead) throw new Error("sem lead");
  console.info(`[alvo] lead ${lead.id.slice(0, 8)} — o MESMO nas três rodadas`);

  const rows: string[] = [];
  for (const [n, free] of [[1, false], [2, false], [3, false], [1, true], [2, true]] as const) {
    const row = `${free ? "COM um canal sem filtro junto: " : ""}${await round(n, lead.id, free)}`;
    console.info(`  ${row}`);
    rows.push(row);
  }

  console.info(`\n=== escada de assinaturas, mesmo lead, mesmo gatilho ===\n  ${rows.join("\n  ")}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
