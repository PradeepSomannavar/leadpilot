import { randomUUID } from "node:crypto";

import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { apagaExatamenteUm, BASE, CARD_ATTR, login } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const ORG = "6e567068-fd1c-4f94-ae1f-40e0334be190";
const PIPE = "35bf4ac9-c5e0-4f7d-846a-99b1bcc92d69";


let leadCreated: string | null = null;
let browserOpen: import("@playwright/test").Browser | null = null;

async function main(): Promise<void> {
  const MATAR = process.env.ENTREGA !== "viva";
  const { data: st } = await admin
    .from("crm_stages").select("id").eq("pipeline_id", PIPE).order("position").limit(1).maybeSingle();
  const leadId = randomUUID();
  leadCreated = leadId;
  await admin.from("crm_leads").insert({
    id: leadId, organization_id: ORG, pipeline_id: PIPE,
    stage_id: (st as { id: string }).id,
    title: `rede dossie ${new Date().toISOString().slice(11, 19)}`,
    position_in_stage: 1,
  });
  await admin.from("crm_lead_activities").insert({
    organization_id: ORG, lead_id: leadId, type: "note",
    source_module: "crm", source_id: leadId, actor_kind: "system",
    reason: "linha inicial da sonda",
  });

  const browser = await chromium.launch();
  browserOpen = browser;
  const page = await browser.newContext({ viewport: { width: 1400, height: 900 } }).then((c) => c.newPage());
  await login(page, "manager");
  if (MATAR) {
  if (MATAR) {
    await page.routeWebSocket(/realtime/, (ws) => {

      void ws;
    });
  }
  }
  console.info(MATAR ? "modo: ENTREGA MORTA" : "modo: ENTREGA VIVA (controle)");

  await page.goto(`${BASE}/app/pipelines/${PIPE}`, { waitUntil: "networkidle" });


  await page.locator(`[${CARD_ATTR}="${leadId}"]`).locator("button").first().click();
  const sheet = page.locator('[role="dialog"]');
  await page.waitForTimeout(2000);
  console.info(`   diagnóstico: cards=${await page.locator(`[${CARD_ATTR}]`).count()} · o meu existe=${await page.locator(`[${CARD_ATTR}="${leadId}"]`).count()} · dialogs=${await sheet.count()}`);
  await sheet.waitFor({ timeout: 15000 });
  await page.waitForTimeout(4000);

  const actionsRepresentadas = async (): Promise<number> => {
    const soltas = await sheet.locator("li").count();
    const blocks = await sheet.getByText(/\d+ ações/).allTextContents();
    const inside = blocks.reduce((a, t) => a + Number(t.match(/(\d+) ações/)?.[1] ?? 0), 0);
    return soltas - blocks.length + inside;
  };

  const before = {
    linhas: await actionsRepresentadas(),
    div: await sheet.getAttribute("data-refetch-divergencias"),
  };
  console.info(`ANTES · linhas=${before.linhas} · divergências=${before.div} · canal=${await sheet.getAttribute("data-realtime-status")}`);


  await admin.from("crm_lead_activities").insert({
    organization_id: ORG, lead_id: leadId, type: "note",
    source_module: "crm", source_id: leadId, actor_kind: "system",
    reason: "chegou com a entrega morta",
  });
  await page.waitForTimeout(8000);
  const withoutNetwork = await actionsRepresentadas();
  console.info(`1. o canal trouxe? ${withoutNetwork > before.linhas ? "SIM" : "NÃO"} ${MATAR ? (withoutNetwork > before.linhas ? "← o bloqueio falhou" : "— morta, como planejado") : "— viva, como esperado"}`);

  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(6000);
  const after = {
    linhas: await actionsRepresentadas(),
    div: await sheet.getAttribute("data-refetch-divergencias"),
  };
  console.info(`2. a rede CUROU? ${after.linhas > before.linhas ? "SIM — a linha entrou sem reload" : "NÃO ← timeline congelada"}`);
  console.info(`3. a rede DENUNCIOU? divergências ${before.div} → ${after.div}`);
  await page.screenshot({ path: "evidence/wave7-rede-dossie.png" });

  await browser.close();
}
void main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (!leadCreated) return;


    await apagaExatamenteUm(admin, "crm_leads", leadCreated).catch((e: unknown) =>
      console.error(`[limpeza] o lead ${leadCreated} ficou no banco: ${String(e)}`),
    );
  })
  .finally(async () => {
    await browserOpen?.close().catch(() => null);
  });
