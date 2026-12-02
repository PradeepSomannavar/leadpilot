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

async function round(i: number, good: string, bad: string): Promise<string[]> {
  const cli = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const seen: string[] = [];
  const channel = cli
    .channel(`lote-${RUN}-${i}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "crm_lead_activities" },
      (p: { new?: Record<string, unknown> }) => seen.push(String(p.new?.reason ?? "?")),
    );
  const st = await new Promise<string>((r) => channel.subscribe((s) => r(s)));
  if (st !== "SUBSCRIBED") throw new Error(`assinatura: ${st}`);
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
        reason: `${RUN}-${i}-${stage}`,
        evidence: {},
        performed_at: new Date().toISOString(),
      } as never)
      .select("id");
    if (error || (data ?? []).length === 0) throw new Error(`escrita ${stage}: ${error?.message}`);
  };

  await write(good, "antes");
  await new Promise((r) => setTimeout(r, 6000));
  await write(bad, "veneno");
  await new Promise((r) => setTimeout(r, 6000));
  await write(good, "depois");
  await new Promise((r) => setTimeout(r, 8000));

  await admin.from("crm_lead_activities").delete().like("reason", `${RUN}-${i}-%`);
  await cli.removeAllChannels();
  return seen;
}

async function main(): Promise<void> {
  carimbar(["tests/prova-lote-ou-assinatura.ts"]);
  const { data: goodLocal } = await admin.from("crm_leads").select("id").eq("pipeline_id", SAUDAVEL).order("id").limit(1);
  const { data: ruins } = await admin
    .from("crm_leads")
    .select("id")
    .eq("pipeline_id", DOENTE)
    .order("created_at")
    .limit(1);
  const good = (goodLocal ?? [])[0] as { id: string };
  const bad = (ruins ?? [])[0] as { id: string };
  console.info(`[alvos] saudável ${good.id.slice(0, 8)} · doente ${bad.id.slice(0, 8)} · escritas separadas por 6s`);

  const summary: string[] = [];
  for (let i = 1; i <= 2; i++) {
    const seen = await round(i, good.id, bad.id);
    const has = (e: string): string => (seen.some((v) => v.endsWith(e)) ? "CHEGOU" : "sumiu");
    const row = `antes=${has("antes")} · veneno=${has("veneno")} · DEPOIS=${has("depois")}`;
    console.info(`  rodada ${i} · ${row}`);
    summary.push(row);
  }

  const afterArrived = summary.filter((l) => l.includes("DEPOIS=CHEGOU")).length;
  const beforeArrived = summary.filter((l) => l.includes("antes=CHEGOU")).length;
  console.info(
    `\n=== ${beforeArrived}/2 antes · ${afterArrived}/2 DEPOIS ===\n` +
      (beforeArrived === 0
        ? "==> nem a escrita ANTES do veneno chegou. Sem essa, a rodada não julga nada: o canal\n" +
          "    já não entregava, e o que veio depois não prova consequência de nada."
        : afterArrived === 2
          ? "==> dano de LOTE. A linha ruim derruba quem viaja junto, e a assinatura sobrevive —\n" +
            "    quem escreve longe do CRM Vivo no tempo continua recebendo."
          : afterArrived === 0
            ? "==> a ASSINATURA MORRE. Depois da primeira linha do CRM Vivo, o canal não entrega\n" +
              "    mais nada — e o board de QUALQUER pipeline para assim que alguém mexer num lead\n" +
              "    de lá. O raio é muito maior que o defeito de ontem."
            : "==> misto em 2 rodadas: não decide, e comportamento intermitente exige mais."),
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
