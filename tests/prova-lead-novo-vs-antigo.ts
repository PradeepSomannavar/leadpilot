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
const BRAND = `${RUN} novo-vs-antigo`;

async function main(): Promise<void> {
  carimbar(["tests/prova-lead-novo-vs-antigo.ts"]);

  const { data: ancient } = await admin
    .from("crm_leads")
    .select("id,title,created_at")
    .eq("organization_id", ORG)
    .eq("status", "open")



    .order("id")
    .limit(1);
  const old = (ancient ?? [])[0] as { id: string; title: string; created_at: string } | undefined;
  if (!old) throw new Error("sem lead antigo para comparar");

  const { data: created, error: errorCreate } = await admin
    .from("crm_leads")
    .insert({
      organization_id: ORG,
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: `QA-DELTA ${RUN}`,
      owner_user_id: OWNER,
      status: "open",
      position_in_stage: 1000,
    } as never)
    .select("id")
    .single();
  if (errorCreate || !created) throw new Error(`criar lead: ${errorCreate?.message}`);
  const newValue = created as { id: string };

  console.info(`[antigo] ${old.id.slice(0, 8)} — "${old.title.slice(0, 30)}" (${old.created_at.slice(0, 10)})`);
  console.info(`[novo]   ${newValue.id.slice(0, 8)} — criado agora`);

  const count = { antigo: 0, novo: 0, semFiltro: 0 };
  const sign = (name: string, filter: string | undefined, onda: () => void): Promise<string> => {
    const channel = admin.channel(`delta-${name}-${RUN}`).on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "crm_lead_activities",
        ...(filter ? { filter: filter } : {}),
      },
      onda,
    );
    return new Promise((r) => channel.subscribe((s) => r(s)));
  };

  const howMany = Number(process.env.CANAIS ?? "3");
  const st: Record<string, string> = {
    antigo: await sign("antigo", `lead_id=eq.${old.id}`, () => count.antigo++),
  };
  if (howMany >= 2) st.novo = await sign("novo", `lead_id=eq.${newValue.id}`, () => count.novo++);
  if (howMany >= 3) st.semFiltro = await sign("todos", undefined, () => count.semFiltro++);
  console.info(`[assinaturas] antigo=${st.antigo} novo=${st.novo} sem-filtro=${st.semFiltro}`);
  await new Promise((r) => setTimeout(r, 3000));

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
      reason: `${BRAND} ${label}`,
      evidence: {},
      performed_at: new Date().toISOString(),
    } as never);
    if (error) throw new Error(`insert no lead ${label}: ${error.code} ${error.message}`);
  }
  console.info("[gatilho] uma atividade em cada lead, no mesmo instante");

  await new Promise((r) => setTimeout(r, 9000));

  console.info(
    `\n=== assinante de SERVIÇO (ignora RLS), mesma janela ===\n` +
      `  lead ANTIGO (filtrado) ....... ${count.antigo}\n` +
      `  lead NOVO   (filtrado) ....... ${count.novo}\n` +
      `  SEM filtro (os dois) ......... ${count.semFiltro} (esperado 2 se ambos foram publicados)`,
  );
  console.info(
    count.semFiltro >= 2 && count.novo === 0
      ? "==> as DUAS linhas foram publicadas e o filtro do lead NOVO não casou. A publicação\n" +
        "    está inocente e o suspeito é o FILTRO — e como o filtro é o mesmo texto nos dois,\n" +
        "    a diferença está no que o Realtime enxerga do lead novo."
      : count.semFiltro < 2
        ? "==> nem sem filtro chegaram as duas. Alguma das linhas não foi publicada — e aí o\n" +
          "    zero do lead novo não é sobre filtro nenhum."
        : "==> os dois leads recebem. A diferença que eu procurava não é o lead, e o zero do\n" +
          "    aparato da wave 6 vem do que MUDA entre ele e este script.",
  );

  await admin.from("crm_lead_activities").delete().like("reason", `${BRAND}%`);
  await admin.from("crm_leads").delete().eq("id", newValue.id);
  await admin.removeAllChannels();
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
