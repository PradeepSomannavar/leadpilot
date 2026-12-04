import { chromium, type Browser } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import { BASE, CREDS, carimbar, login } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const ORG = CREDS.org_id as string;
const RUN = randomUUID().slice(0, 8);
const SLUG = `qa-assinatura-${RUN}`;

async function measure(leadId: string, n: number): Promise<string> {
  const results: (number | null)[] = [];
  for (let i = 0; i < n; i++) {
    const cli = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    let arrived: number | null = null;
    let t0 = 0;
    const channel = cli.channel(`assinado-${RUN}-${i}-${Date.now() % 100000}`).on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "crm_lead_activities", filter: `lead_id=eq.${leadId}` },
      () => {
        if (arrived === null) arrived = Date.now() - t0;
      },
    );
    await new Promise<string>((r) => channel.subscribe((s) => r(s)));
    await new Promise((r) => setTimeout(r, 2500));
    const brand = `${RUN} assinado ${i}`;
    t0 = Date.now();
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
    if (error) throw new Error(`gatilho: ${error.code} ${error.message}`);
    await new Promise((r) => setTimeout(r, 7000));
    await admin.from("crm_lead_activities").delete().eq("reason", brand);
    await cli.removeAllChannels();
    results.push(arrived);
  }
  const ok = results.filter((r) => r !== null).length;
  return `${ok}/${n}${ok > 0 ? ` (${results.filter((r): r is number => r !== null).join("ms, ")}ms)` : ""}`;
}

async function main(): Promise<void> {
  carimbar(["tests/prova-assinado-vs-nao.ts", "hooks/kanban/useBoard.ts"]);


  const { data: pipe, error: and1 } = await admin
    .from("crm_pipelines")
    .insert({ organization_id: ORG, name: `QA Assinatura ${RUN}`, slug: SLUG, position: 98 } as never)
    .select("id")
    .single();
  if (and1 || !pipe) throw new Error(`criar pipeline: ${and1?.message}`);
  const pipelineId = (pipe as { id: string }).id;
  const { data: st, error: and2 } = await admin
    .from("crm_stages")
    .insert({
      organization_id: ORG,
      pipeline_id: pipelineId,
      name: "New",
      slug: `qa-novo-${RUN}`,
      position: 1,
    } as never)
    .select("id")
    .single();
  if (and2 || !st) throw new Error(`criar estágio: ${and2?.message}`);
  const { data: ld, error: and3 } = await admin
    .from("crm_leads")
    .insert({
      organization_id: ORG,
      pipeline_id: pipelineId,
      stage_id: (st as { id: string }).id,
      title: `QA-ASSINATURA ${RUN}`,
      status: "open",
      position_in_stage: 1000,
    } as never)
    .select("id")
    .single();
  if (and3 || !ld) throw new Error(`criar lead: ${and3?.message}`);
  const leadId = (ld as { id: string }).id;
  console.info(`[fabricado] pipeline ${pipelineId.slice(0, 8)} · lead ${leadId.slice(0, 8)}`);

  let browser: Browser | null = null;
  try {
    const a = await measure(leadId, 3);
    console.info(`  A · pipeline NUNCA assinado ................. ${a}`);

    browser = await chromium.launch();
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.setDefaultTimeout(60_000);
    await login(page, "manager");
    await page.goto(`${BASE}/app/pipelines/${pipelineId}`);
    await page.waitForTimeout(6000);
    const signed = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .some((r) => r.name.includes("realtime")),
    );
    const board = await page.locator("[data-rfd-droppable-id], [data-realtime-status]").count();
    console.info(`     (board carregado: ${board} elemento(s) · tráfego de realtime na página: ${signed})`);

    const b = await measure(leadId, 3);
    console.info(`  B · board ABERTO, assinatura viva ........... ${b}`);

    await browser.close();
    browser = null;
    const c = await measure(leadId, 3);
    console.info(`  C · navegador MORTO, sem despedida .......... ${c}`);

    const browserD = await chromium.launch();
    const ctxD = await browserD.newContext({ viewport: { width: 1440, height: 900 } });
    const p0 = await ctxD.newPage();
    p0.setDefaultTimeout(60_000);
    await login(p0, "manager");
    const tabs = [p0];
    for (let i = 0; i < 7; i++) tabs.push(await ctxD.newPage());
    for (const ab of tabs) {
      await ab.goto(`${BASE}/app/pipelines/${pipelineId}`);
      await ab.waitForTimeout(1200);
    }
    await p0.waitForTimeout(4000);
    await browserD.close();
    const d = await measure(leadId, 3);
    console.info(`  D · OITO assinaturas órfãs de uma vez ....... ${d}`);

    const only = (s: string): number => Number(s.split("/")[0]);
    console.info(
      `\n=== três leituras do MESMO lead, só o estado da assinatura muda ===\n` +
        (only(a) > 0 && only(b) === 0
          ? "==> ASSINAR QUEBRA. O pipeline 35bf4ac9 está inocente: ele é só o que vive assinado.\n" +
            "    A raiz é o que o Realtime faz com uma assinatura registrada, e o conserto muda."
          : only(a) > 0 && only(b) > 0 && only(c) === 0
            ? "==> assinatura VIVA não quebra; assinante MORTO sem se despedir quebra. A raiz é a\n" +
              "    assinatura órfã, e o pipeline é só quem acumula órfãs."
            : only(a) > 0 && only(b) > 0 && only(c) > 0
              ? "==> assinar NÃO quebra, nem vivo nem órfão. A hipótese cai e 35bf4ac9 continua\n" +
                "    sendo o alvo — com uma suspeita a menos, que é ganho."
              : "==> o pipeline fabricado já não entregava na fase A. Este aparato não mede nada\n" +
                "    hoje: sem A verde, B e C não têm com o que ser comparados."),
    );
  } finally {
    if (browser) await browser.close();
    await admin.from("crm_lead_activities").delete().eq("lead_id", leadId);
    await admin.from("crm_leads").delete().eq("id", leadId);
    await admin.from("crm_stages").delete().eq("pipeline_id", pipelineId);
    await admin.from("crm_pipelines").delete().eq("id", pipelineId);
    console.info("[limpeza] pipeline, estágio e lead fabricados removidos");
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
