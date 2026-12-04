import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { CREDS, carimbar } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const ORG = CREDS.org_id as string;
const SAUDAVEL = "48c02b4a-0ca1-4bca-8ef0-206b6d240d23";
const DOENTE = "35bf4ac9-c5e0-4f7d-846a-99b1bcc92d69";
const RUN = randomUUID().slice(0, 6);
const LOG = path.join(process.cwd(), "evidence", "vigia-entrega.log");

async function cycle(good: string, doente: string): Promise<{ canario: boolean; doente: boolean }> {
  const cli = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const seen = new Set<string>();
  const channel = cli
    .channel(`vigia-${RUN}-${Date.now() % 1000000}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "crm_lead_activities" },
      (p: { new?: Record<string, unknown> }) => seen.add(String(p.new?.reason ?? "")),
    );
  const st = await new Promise<string>((r) => channel.subscribe((s) => r(s)));
  if (st !== "SUBSCRIBED") {
    await cli.removeAllChannels();
    return { canario: false, doente: false };
  }
  await new Promise((r) => setTimeout(r, 2000));

  const relogios = new Map<string, string | null>();
  for (const id of [good, doente]) {
    const { data } = await admin.from("crm_leads").select("last_activity_at").eq("id", id).single();
    relogios.set(id, (data as { last_activity_at: string | null } | null)?.last_activity_at ?? null);
  }

  const brands = { canario: `${RUN}-canario-${Date.now() % 1000000}`, doente: `${RUN}-doente-${Date.now() % 1000000}` };
  const write = async (leadId: string, brand: string): Promise<void> => {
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
    if (error) throw new Error(`vigia: ${error.message}`);
  };

  await write(good, brands.canario);


  await new Promise((r) => setTimeout(r, 1500));
  await write(doente, brands.doente);
  await new Promise((r) => setTimeout(r, 7000));

  await admin.from("crm_lead_activities").delete().in("reason", [brands.canario, brands.doente]);


  for (const [id, when] of relogios) {
    await admin.from("crm_leads").update({ last_activity_at: when } as never).eq("id", id);
  }
  await cli.removeAllChannels();
  return { canario: seen.has(brands.canario), doente: seen.has(brands.doente) };
}

async function main(): Promise<void> {
  carimbar(["tests/vigia-entrega-realtime.ts"]);
  const CICLOS = Number(process.env.CICLOS ?? "12");
  const INTERVAL = Number(process.env.INTERVALO_MIN ?? "5") * 60_000;
  const { data: b } = await admin.from("crm_leads").select("id").eq("pipeline_id", SAUDAVEL).order("id").limit(1);
  const { data: d } = await admin
    .from("crm_leads")
    .select("id")
    .eq("pipeline_id", DOENTE)
    .order("created_at")
    .limit(1);
  const good = (b ?? [])[0] as { id: string };
  const doente = (d ?? [])[0] as { id: string };
  console.info(`[vigia] ${CICLOS} ciclos a cada ${INTERVAL / 60000}min · log em ${LOG}`);

  let indecidiveis = 0;
  for (let i = 1; i <= CICLOS; i++) {
    const { canario: okGood, doente: okDoente } = await cycle(good.id, doente.id);
    const hour = new Date().toTimeString().slice(0, 8);
    const reading = !okGood
      ? "INDECIDÍVEL (o canário não chegou NESTA assinatura)"
      : okDoente
        ? "os dois entregam"
        : "*** O DEFEITO VOLTOU: controle entrega, doente não ***";
    if (!okGood) indecidiveis++;
    const row =
      `${hour} ciclo ${String(i).padStart(2)} · canário=${okGood ? "ok" : "FALHOU"} · ` +
      `doente=${okDoente ? "ok" : "FALHOU"} · indecidíveis acumulados=${indecidiveis}/${i} · ${reading}`;
    console.info(`  ${row}`);
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${row}\n`);
    if (i < CICLOS) await new Promise((r) => setTimeout(r, INTERVAL));
  }
  const fecho =
    indecidiveis === 0
      ? `vigia encerrado: ${CICLOS} ciclos, NENHUM indecidível — a série é legível inteira`
      : `vigia encerrado: ${indecidiveis} de ${CICLOS} ciclos INDECIDÍVEIS — o aparato deixou de ` +
        `medir em ${Math.round((indecidiveis / CICLOS) * 100)}% da série, e ela não sustenta veredito`;
  console.info(`\n${fecho}`);
  fs.appendFileSync(LOG, `${new Date().toISOString()} ${fecho}\n`);
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ vigia falhou:", err);
  process.exit(1);
});
