import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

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

type Result = "chegou" | "sumiu" | "descartada";

async function attempt(
  id: string,
  gapMs: number,
  good: string,
  bad: string,
): Promise<Result> {
  const cli = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const seen = new Set<string>();
  const channel = cli
    .channel(`largura-${id}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "crm_lead_activities" },
      (p: { new?: Record<string, unknown> }) => seen.add(String(p.new?.reason ?? "")),
    );
  const st = await new Promise<string>((r) => channel.subscribe((s) => r(s)));
  if (st !== "SUBSCRIBED") return "descartada";
  await new Promise((r) => setTimeout(r, 2500));

  const write = async (leadId: string, stage: string): Promise<void> => {
    const { data, error } = await admin
      .from("crm_lead_activities")
      .insert({
        organization_id: ORG,
        lead_id: leadId,
        source_module: "qa",
        type: "note",
        actor_kind: "system",
        reason: `${RUN}-${id}-${stage}`,
        evidence: {},
        performed_at: new Date().toISOString(),
      } as never)
      .select("id");
    if (error || (data ?? []).length === 0) throw new Error(`escrita ${stage}: ${error?.message}`);
  };

  await write(good, "controle");
  await new Promise((r) => setTimeout(r, 6000));
  await write(bad, "veneno");
  await new Promise((r) => setTimeout(r, gapMs));
  await write(good, "alvo");
  await new Promise((r) => setTimeout(r, 9000));

  await admin.from("crm_lead_activities").delete().like("reason", `${RUN}-${id}-%`);
  await cli.removeAllChannels();



  if (!seen.has(`${RUN}-${id}-controle`)) return "descartada";
  return seen.has(`${RUN}-${id}-alvo`) ? "chegou" : "sumiu";
}

async function main(): Promise<void> {
  carimbar(["tests/prova-largura-do-lote.ts"]);
  const { data: goodLocal } = await admin.from("crm_leads").select("id").eq("pipeline_id", SAUDAVEL).order("id").limit(1);
  const { data: ruins } = await admin
    .from("crm_leads")
    .select("id")
    .eq("pipeline_id", DOENTE)
    .order("created_at")
    .limit(1);
  const good = (goodLocal ?? [])[0] as { id: string };
  const bad = (ruins ?? [])[0] as { id: string };

  const GAPS = [0, 200, 500, 1000, 3000];
  console.info(`[alvos] saudável ${good.id.slice(0, 8)} · doente ${bad.id.slice(0, 8)}`);
  console.info(`[desenho] veneno, depois Δ, depois a escrita saudável que se quer ver chegar\n`);

  const table: string[] = [];
  for (const gap of GAPS) {
    const rs: Result[] = [];
    for (let k = 1; k <= 2; k++) rs.push(await attempt(`${gap}-${k}`, gap, good.id, bad.id));
    const row = `Δ=${String(gap).padStart(4)}ms → ${rs.join(", ")}`;
    console.info(`  ${row}`);
    table.push(row);
  }

  console.info(`\n=== largura da explosão ===\n  ${table.join("\n  ")}`);
  console.info(
    "\n  A leitura é a VIRADA, não uma linha isolada: o menor Δ em que as duas tentativas\n" +
      "  chegam é o piso da distância segura; o maior Δ em que alguma some é o teto da\n" +
      "  largura. Se não houver virada, a largura é maior que o maior Δ testado — e o\n" +
      "  resultado é 'não sei ainda', não 'não existe'.",
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
