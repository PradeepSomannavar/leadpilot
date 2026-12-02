import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

import { observaTravessias } from "@/lib/leads/risk-worker";
import { apagaExatamenteUm } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const e = carregarEnvLocal();
const admin = createClient(e.NEXT_PUBLIC_SUPABASE_URL!, e.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

const ORG = "6e567068-fd1c-4f94-ae1f-40e0334be190";

async function hashOfLeads(): Promise<string> {
  const { data } = await admin
    .from("crm_leads")
    .select("id, updated_at")
    .eq("organization_id", ORG)
    .order("id");
  return JSON.stringify(data);
}


let leadCreated: string | null = null;

async function main(): Promise<void> {

  const { data: base } = await admin
    .from("crm_leads")
    .select("pipeline_id, stage_id")
    .eq("organization_id", ORG)
    .limit(1)
    .maybeSingle();
  const b = base as { pipeline_id: string; stage_id: string };

  const leadId = randomUUID();
  leadCreated = leadId;
  await admin.from("crm_leads").insert({
    id: leadId,
    organization_id: ORG,
    pipeline_id: b.pipeline_id,
    stage_id: b.stage_id,
    title: `sonda travessia ${new Date().toISOString().slice(11, 19)}`,
    last_activity_at: new Date().toISOString(),
    position_in_stage: 1,
  });

  const state = async (): Promise<string> => {
    const { data } = await admin
      .from("crm_lead_risk_states")
      .select("bucket")
      .eq("lead_id", leadId)
      .maybeSingle();
    return (data as { bucket: string } | null)?.bucket ?? "(sem estado)";
  };
  const rows = async (): Promise<string[]> => {
    const { data } = await admin
      .from("crm_lead_activities")
      .select("type, reason")
      .eq("lead_id", leadId)
      .order("performed_at");
    return ((data ?? []) as Array<{ type: string; reason: string | null }>).map(
      (a) => `${a.type}${a.reason ? ` — ${a.reason}` : ""}`,
    );
  };

  const r1 = await observaTravessias(admin, ORG);
  console.info(`1. negócio novo · estado=${await state()} · linhas=${(await rows()).length}`);
  console.info(`   worker: ${r1.travessias} travessias, ${r1.esfriaram} esfriaram`);

  await admin
    .from("crm_leads")
    .update({ last_activity_at: new Date(Date.now() - 100 * 3_600_000).toISOString() })
    .eq("id", leadId);

  const hashBefore = await hashOfLeads();
  const r2 = await observaTravessias(admin, ORG);
  const hashAfter = await hashOfLeads();

  console.info(`2. depois de 100h de silêncio · estado=${await state()}`);
  console.info(`   worker: ${r2.travessias} travessias, ${r2.esfriaram} esfriaram, ${r2.falhasDeAtividade} falhas`);
  console.info(`   timeline: ${JSON.stringify(await rows())}`);
  console.info(`   o worker tocou algum lead? ${hashBefore === hashAfter ? "NÃO (hash idêntico)" : "SIM ← defeito"}`);


  const r3 = await observaTravessias(admin, ORG);
  console.info(`3. segunda passada · ${r3.travessias} travessias (tem que ser 0) · linhas=${(await rows()).length}`);

  await admin.from("crm_lead_activities").insert({
    organization_id: ORG,
    lead_id: leadId,
    type: "note",
    source_module: "crm",
    source_id: leadId,
    actor_kind: "system",
    reason: "alguém trabalhou no negócio",
  });
  const r4 = await observaTravessias(admin, ORG);
  console.info(`4. após interação real · estado=${await state()} · ${r4.reativaram} reativações`);
  console.info(`   timeline: ${JSON.stringify(await rows())}`);

}

void main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (!leadCreated) return;


    await apagaExatamenteUm(admin, "crm_leads", leadCreated)
      .then(() => console.info("· cobaia removida"))
      .catch((e: unknown) =>
        console.error(`[limpeza] a cobaia ${leadCreated} ficou no banco: ${String(e)}`),
      );
  });
