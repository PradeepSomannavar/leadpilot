import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

import { mirrorLeadStageToCrm } from "@/lib/agent-engine/edge/crm/move-lead-stage";
import { sincronizaEstagioDoAgente } from "@/lib/leads/agent-stage-sync";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const ORG = "6e567068-fd1c-4f94-ae1f-40e0334be190";
const CLINIC = "35bf4ac9-c5e0-4f7d-846a-99b1bcc92d69";
const ORDERS = "48c02b4a-0ca1-4bca-8ef0-206b6d240d23";

async function main(): Promise<void> {
  const stages = async (pipe: string) => {
    const { data } = await admin
      .from("crm_stages").select("id, name, slug, agent_stage_hint").eq("pipeline_id", pipe).order("position");
    return (data ?? []) as Array<{ id: string; name: string; slug: string; agent_stage_hint: string | null }>;
  };


  const map = async (pipe: string, pairs: Array<[string, string]>) => {
    for (const [slug, hint] of pairs) {
      await admin.from("crm_stages").update({ agent_stage_hint: hint }).eq("pipeline_id", pipe).eq("slug", slug);
    }
  };
  await map(CLINIC, [["primeiro_contato", "contacted"], ["avaliacao", "qualifying"], ["proposta", "negotiating"]]);
  await map(ORDERS, [["aguardando_pagamento", "negotiating"]]);

  const run = async (pipe: string, name: string, step: string) => {
    const st = await stages(pipe);
    const first = st[0]!;
    const contactId = randomUUID();
    await admin.from("contacts").insert({
      id: contactId, organization_id: ORG, name: `sonda 25 ${name}`, phone_number: null,
    });
    const leadId = randomUUID();
    await admin.from("crm_leads").insert({
      id: leadId, organization_id: ORG, pipeline_id: pipe, stage_id: first.id,
      contact_id: contactId, title: `sonda 25 — ${name}`, position_in_stage: 1,
    });

    const before = st.find((s) => s.id === first.id)!.name;
    const r = await sincronizaEstagioDoAgente(admin, { organizationId: ORG, contactId, passo: step });
    const { data: after } = await admin
      .from("crm_leads").select("stage_id").eq("id", leadId).maybeSingle();
    const nameAfter = st.find((s) => s.id === (after as { stage_id: string }).stage_id)?.name;
    const { data: ativ } = await admin
      .from("crm_lead_activities").select("type, reason, actor_kind").eq("lead_id", leadId).maybeSingle();

    console.info(`${name} · agente vai para "${step}"`);
    console.info(`   card: ${before} → ${nameAfter} ${r.moveu ? "" : `(NÃO moveu: ${r.motivo})`}`);
    if (ativ) {
      const a = ativ as { type: string; reason: string; actor_kind: string };
      console.info(`   timeline: ${a.type} · ${a.reason} · ator=${a.actor_kind}`);
    }
    await admin.from("crm_leads").delete().eq("id", leadId);
    await admin.from("contacts").delete().eq("id", contactId);
  };

  console.info("=== 26: o MESMO passo, dois nichos ===");
  await run(CLINIC, "clínica", "negotiating");
  await run(ORDERS, "e-commerce", "negotiating");

  console.info("\n=== 25: passo sem mapeamento no pipeline ===");
  await run(ORDERS, "e-commerce", "qualifying");

  await byBridge();
}

async function byBridge(): Promise<void> {
  console.info("\n=== a PONTE (mirrorLeadStageToCrm), como o turno chama ===");
  const { data } = await admin
    .from("crm_stages").select("id, name").eq("pipeline_id", CLINIC).order("position");
  const st = (data ?? []) as Array<{ id: string; name: string }>;
  const first = st[0]!;

  const contactId = randomUUID();
  await admin.from("contacts").insert({ id: contactId, organization_id: ORG, name: "sonda ponte" });
  const leadId = randomUUID();
  await admin.from("crm_leads").insert({
    id: leadId, organization_id: ORG, pipeline_id: CLINIC, stage_id: first.id,
    contact_id: contactId, title: "sonda ponte", position_in_stage: 1,
  });

  const nameOf = async () => {
    const { data: l } = await admin.from("crm_leads").select("stage_id").eq("id", leadId).maybeSingle();
    return st.find((s) => s.id === (l as { stage_id: string }).stage_id)?.name;
  };

  const move = async (step: "negotiating" | "qualified") => {
    const before = await nameOf();
    const r = await mirrorLeadStageToCrm({} as never, { supabase: admin }, {
      tenantId: ORG, leadId: contactId, toStage: step,
    });
    console.info(`   passo "${step}" → ${JSON.stringify(r)}`);
    console.info(`   card: ${before} → ${await nameOf()}`);
  };
  await move("negotiating");
  await move("qualified");

  await admin.from("crm_lead_activities").delete().eq("lead_id", leadId);
  await admin.from("crm_leads").delete().eq("id", leadId);
  await admin.from("contacts").delete().eq("id", contactId);
}
void main();
