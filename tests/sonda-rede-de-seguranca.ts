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
  const browser = await chromium.launch();
  browserOpen = browser;
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, "manager");

  const MATAR = process.env.ENTREGA !== "viva";
  console.info(MATAR ? "modo: ENTREGA MORTA" : "modo: ENTREGA VIVA (controle)");
  if (MATAR) {
    await page.routeWebSocket(/realtime/, (ws) => {

      void ws;
    });
  }
  console.info(MATAR ? "modo: ENTREGA MORTA" : "modo: ENTREGA VIVA (controle)");

  await page.goto(`${BASE}/app/pipelines/${PIPE}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(4000);

  const board = page.locator("[data-refetch-divergencias]").first();
  const before = {
    divergencias: await board.getAttribute("data-refetch-divergencias"),
    cards: await page.locator(`[${CARD_ATTR}]`).count(),
  };
  console.info(`ANTES · cards=${before.cards} · divergências=${before.divergencias}`);


  const { data: st } = await admin
    .from("crm_stages").select("id").eq("pipeline_id", PIPE).order("position").limit(1).maybeSingle();
  const leadId = randomUUID();
  leadCreated = leadId;
  await admin.from("crm_leads").insert({
    id: leadId, organization_id: ORG, pipeline_id: PIPE,
    stage_id: (st as { id: string }).id,
    title: `rede de seguranca ${new Date().toISOString().slice(11, 19)}`,
    position_in_stage: 1,
  });
  console.info(
    MATAR
      ? "· lead criado com a ENTREGA MORTA (websocket bloqueado)"
      : "· lead criado com a ENTREGA VIVA (websocket passando)",
  );


  await page.waitForTimeout(8000);
  const withoutNetwork = await page.locator(`[${CARD_ATTR}="${leadId}"]`).count();
  console.info(`1. o canal trouxe? ${withoutNetwork ? "SIM" : "NÃO"} ${MATAR ? (withoutNetwork ? "← o bloqueio falhou" : "— morta, como planejado") : (withoutNetwork ? "— viva, como esperado" : "← o canal deveria ter trazido")}`);


  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(6000);

  const after = {
    divergencias: await board.getAttribute("data-refetch-divergencias"),
    apareceu: await page.locator(`[${CARD_ATTR}="${leadId}"]`).count(),
  };
  console.info(`2. a rede CUROU? ${after.apareceu ? "SIM — o card apareceu sem reload" : "NÃO ← a tela segue congelada"}`);
  console.info(`3. a rede DENUNCIOU? divergências ${before.divergencias} → ${after.divergencias}`);
  await page.screenshot({ path: "evidence/wave7-rede-de-seguranca.png" });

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
