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

async function ciclo(bom: string, doente: string): Promise<{ canario: boolean; doente: boolean }> {
  const cli = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const vistos = new Set<string>();
  const canal = cli
    .channel(`vigia-${RUN}-${Date.now() % 1000000}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "crm_lead_activities" },
      (p: { new?: Record<string, unknown> }) => vistos.add(String(p.new?.reason ?? "")),
    );
  const st = await new Promise<string>((r) => canal.subscribe((s) => r(s)));
  if (st !== "SUBSCRIBED") {
    await cli.removeAllChannels();
    return { canario: false, doente: false };
  }
  await new Promise((r) => setTimeout(r, 2000));

  const relogios = new Map<string, string | null>();
  for (const id of [bom, doente]) {
    const { data } = await admin.from("crm_leads").select("last_activity_at").eq("id", id).single();
    relogios.set(id, (data as { last_activity_at: string | null } | null)?.last_activity_at ?? null);
  }

  const marcas = { canario: `${RUN}-canario-${Date.now() % 1000000}`, doente: `${RUN}-doente-${Date.now() % 1000000}` };
  const escrever = async (leadId: string, marca: string): Promise<void> => {
    const { error } = await admin.from("crm_lead_activities").insert({
      organization_id: ORG,
      lead_id: leadId,
      source_module: "qa",
      type: "note",
      actor_kind: "system",
      reason: marca,
      evidence: {},
      performed_at: new Date().toISOString(),
    } as never);
    if (error) throw new Error(`vigia: ${error.message}`);
  };

  await escrever(bom, marcas.canario);
  // Folga entre as duas: se caíssem no mesmo instante eu não saberia distinguir
  // "as duas chegaram" de "chegou uma e eu contei duas".
  await new Promise((r) => setTimeout(r, 1500));
  await escrever(doente, marcas.doente);
  await new Promise((r) => setTimeout(r, 7000));

  await admin.from("crm_lead_activities").delete().in("reason", [marcas.canario, marcas.doente]);
  // E O RELÓGIO VOLTA. Por UPDATE direto: desfazer contaminação minha não é
  // operação do produto, e não existe caminho de produto que ande para trás.
  for (const [id, quando] of relogios) {
    await admin.from("crm_leads").update({ last_activity_at: quando } as never).eq("id", id);
  }
  await cli.removeAllChannels();
  return { canario: vistos.has(marcas.canario), doente: vistos.has(marcas.doente) };
}

async function main(): Promise<void> {
  carimbar(["tests/vigia-entrega-realtime.ts"]);
  const CICLOS = Number(process.env.CICLOS ?? "12");
  const INTERVALO = Number(process.env.INTERVALO_MIN ?? "5") * 60_000;
  const { data: b } = await admin.from("crm_leads").select("id").eq("pipeline_id", SAUDAVEL).order("id").limit(1);
  const { data: d } = await admin
    .from("crm_leads")
    .select("id")
    .eq("pipeline_id", DOENTE)
    .order("created_at")
    .limit(1);
  const bom = (b ?? [])[0] as { id: string };
  const doente = (d ?? [])[0] as { id: string };
  console.info(`[vigia] ${CICLOS} ciclos a cada ${INTERVALO / 60000}min · log em ${LOG}`);

  let indecidiveis = 0;
  for (let i = 1; i <= CICLOS; i++) {
    const { canario: okBom, doente: okDoente } = await ciclo(bom.id, doente.id);
    const hora = new Date().toTimeString().slice(0, 8);
    const leitura = !okBom
      ? "INDECIDÍVEL (o canário não chegou NESTA assinatura)"
      : okDoente
        ? "os dois entregam"
        : "*** O DEFEITO VOLTOU: controle entrega, doente não ***";
    if (!okBom) indecidiveis++;
    const linha =
      `${hora} ciclo ${String(i).padStart(2)} · canário=${okBom ? "ok" : "FALHOU"} · ` +
      `doente=${okDoente ? "ok" : "FALHOU"} · indecidíveis acumulados=${indecidiveis}/${i} · ${leitura}`;
    console.info(`  ${linha}`);
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${linha}\n`);
    if (i < CICLOS) await new Promise((r) => setTimeout(r, INTERVALO));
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
