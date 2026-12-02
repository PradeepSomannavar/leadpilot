import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import { CREDS, carimbar } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const ORG = CREDS.org_id as string;
const PIPELINE = (CREDS.crm_vivo as { pipeline_id: string }).pipeline_id;
const STAGE = Object.values((CREDS.crm_vivo as { stage_ids: Record<string, string> }).stage_ids)[0]!;
const OWNER = (CREDS.users as Record<string, { id: string }>).manager!.id;
const RUN = randomUUID().slice(0, 8);

async function main(): Promise<void> {
  carimbar(["tests/prova-dois-leads-um-canal.ts"]);

  const { data: leads } = await admin
    .from("crm_leads")
    .select("id,title,created_at,pipeline_id,stage_id,owner_user_id")
    .eq("organization_id", ORG)
    .eq("status", "open")
    .order("id")
    .limit(1);
  const old = (leads ?? [])[0] as
    | { id: string; title: string; created_at: string; pipeline_id: string; stage_id: string }
    | undefined;
  if (!old) throw new Error("sem lead antigo");

  const { data: created, error: errorCreate } = await admin
    .from("crm_leads")
    .insert({
      organization_id: ORG,
      pipeline_id: process.env.MESMO_PIPELINE === "1" ? old.pipeline_id : PIPELINE,
      stage_id: process.env.MESMO_PIPELINE === "1" ? old.stage_id : STAGE,
      title: `QA-DOIS ${RUN}`,
      owner_user_id: OWNER,
      status: "open",
      position_in_stage: 1000,
    } as never)
    .select("id,pipeline_id,stage_id")
    .single();
  if (errorCreate || !created) throw new Error(`criar lead: ${errorCreate?.message}`);
  const newValue = created as { id: string; pipeline_id: string; stage_id: string };

  console.info(`[antigo] ${old.id.slice(0, 8)} pipeline=${old.pipeline_id.slice(0, 8)} stage=${old.stage_id.slice(0, 8)}`);
  console.info(`[novo]   ${newValue.id.slice(0, 8)} pipeline=${newValue.pipeline_id.slice(0, 8)} stage=${newValue.stage_id.slice(0, 8)}`);

  const arrived: string[] = [];
  const cli = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const channel = cli
    .channel(`dois-${RUN}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "crm_lead_activities" },
      (p: { new?: Record<string, unknown> }) => {
        const id = String(p.new?.lead_id ?? "?").slice(0, 8);
        arrived.push(id);
      },
    );
  const state = await new Promise<string>((r) => channel.subscribe((s) => r(s)));
  console.info(`[canal] uma assinatura SEM filtro: ${state}`);
  await new Promise((r) => setTimeout(r, 2500));

  for (const [label, leadId] of [
    ["antigo", old.id],
    ["novo", newValue.id],
  ] as const) {
    const { error } = await admin.from("crm_lead_activities").insert({
      organization_id: ORG,
      lead_id: leadId,
      source_module: "qa",
      type: "note",
      actor_kind: "system",
      reason: `${RUN} dois-leads ${label}`,
      evidence: {},
      performed_at: new Date().toISOString(),
    } as never);
    if (error) throw new Error(`insert ${label}: ${error.code} ${error.message}`);
  }
  console.info("[gatilho] um INSERT em cada lead");

  await new Promise((r) => setTimeout(r, 9000));

  const { data: gravadas } = await admin
    .from("crm_lead_activities")
    .select("lead_id")
    .like("reason", `${RUN} dois-leads%`);
  const writes = ((gravadas ?? []) as { lead_id: string }[]).map((r) => r.lead_id.slice(0, 8));
  console.info(`[leitura de volta] linhas realmente gravadas: ${writes.join(", ") || "(nenhuma)"}`);

  const cameOld = arrived.includes(old.id.slice(0, 8));
  const cameNew = arrived.includes(newValue.id.slice(0, 8));
  console.info(
    `\n=== um observador, uma janela ===\n` +
      `  quadros recebidos: ${arrived.length === 0 ? "(nenhum)" : arrived.join(", ")}\n` +
      `  lead ANTIGO chegou: ${cameOld}\n` +
      `  lead NOVO   chegou: ${cameNew}`,
  );
  console.info(
    cameOld && !cameNew
      ? "==> a MESMA assinatura recebe a linha de um lead e não recebe a do outro. A diferença\n" +
        "    é a LINHA — e não sobrou hipótese de conexão, filtro, RLS, cliente ou tempo."
      : cameOld && cameNew
        ? "==> os dois chegam. O zero do lead novo era das execuções separadas, não do lead."
        : "==> nem o lead antigo chegou nesta janela. Este observador não está medindo entrega\n" +
          "    nenhuma, e nada aqui julga o lead novo.",
  );

  await admin.from("crm_lead_activities").delete().like("reason", `${RUN} dois-leads%`);
  await admin.from("crm_leads").delete().eq("id", newValue.id);
  await cli.removeAllChannels();
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
