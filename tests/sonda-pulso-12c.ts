import * as fs from "node:fs";

import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { BASE, CARD_ATTR, carimbar, login } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function main(): Promise<void> {


  carimbar([
    "lib/kanban/local-echo.ts",
    "hooks/kanban/useBoard.ts",
    "hooks/kanban/useMoveCard.ts",
    "app/api/v1/leads/[id]/move/route.ts",
  ]);

  const creds = JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8")) as {
    crm_vivo: { pipeline_id: string };
  };
  const pipelineId = creds.crm_vivo.pipeline_id;

  const { data: stages } = await admin
    .from("crm_stages")
    .select("id, name, position")
    .eq("pipeline_id", pipelineId)
    .order("position", { ascending: true });
  if (!stages || stages.length < 2) throw new Error("pipeline sem estágios suficientes");

  const { data: candidates } = await admin
    .from("crm_leads")
    .select("id, title, stage_id, updated_at")
    .eq("pipeline_id", pipelineId)
    .in("stage_id", stages.slice(0, -1).map((s) => s.id));
  const positionStage = new Map(stages.map((s) => [s.id, s.position]));
  const lead = (candidates ?? []).sort(
    (a, b) =>
      (positionStage.get(a.stage_id) ?? 0) - (positionStage.get(b.stage_id) ?? 0),
  )[0];
  if (!lead) throw new Error("nenhum lead com estágio à direita");
  console.info(`alvo: "${lead.title}"`);

  const browser = await chromium.launch();
  const page = await browser
    .newContext({ viewport: { width: 1900, height: 900 } })
    .then((c) => c.newPage());


  await login(page, "manager");
  await page.goto(`${BASE}/app/pipelines/${pipelineId}`, { waitUntil: "networkidle" });

  const card = page.locator(`[${CARD_ATTR}="${lead.id}"]`).first();
  await card.waitFor({ state: "visible", timeout: 20_000 });
  await card.scrollIntoViewIfNeeded();



  await page.evaluate(() => {
    (window as unknown as { __pulsos: number }).__pulsos = 0;
    document.addEventListener(
      "animationstart",
      (e) => {
        if ((e.target as HTMLElement)?.hasAttribute?.("data-pulse")) {
          (window as unknown as { __pulsos: number }).__pulsos += 1;
        }
      },
      true,
    );
  });
  await page.waitForTimeout(1_500);


  await card.focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(600);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(600);
  await page.keyboard.press("Space");

  const answer = await page.waitForResponse(
    (r) => r.url().includes("/move") && r.request().method() === "POST",
    { timeout: 20_000 },
  );
  const body = (await answer.json()) as { data?: { updated_at?: string } };
  const updatedAtOfRoute = body.data?.updated_at ?? null;

  await page.waitForTimeout(4_000);

  const { data: after } = await admin
    .from("crm_leads")
    .select("stage_id, updated_at")
    .eq("id", lead.id)
    .maybeSingle();

  const { data: activity } = await admin
    .from("crm_lead_activities")
    .select("created_at")
    .eq("lead_id", lead.id)
    .eq("type", "stage_changed")
    .gt("created_at", lead.updated_at)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const changed = after?.stage_id !== lead.stage_id;
  const twoWrites =
    !!after?.updated_at &&
    !!activity?.created_at &&
    Date.parse(after.updated_at) > Date.parse(activity.created_at);
  const pulsos = await page.evaluate(
    () => (window as unknown as { __pulsos: number }).__pulsos,
  );

  console.info(`1. card mudou de coluna:            ${changed ? "SIM" : "NÃO"}`);
  console.info(`2. pulsos na própria aba:           ${pulsos}`);
  console.info(
    `3. a ação produziu 2 escritas:      ${twoWrites ? "SIM" : "NÃO"} (banco ${after?.updated_at} / atividade ${activity?.created_at ?? "nenhuma"} / rota ${updatedAtOfRoute})`,
  );

  if (!changed) {
    console.info("INCONCLUSIVO — o arrasto não moveu o card");
    process.exitCode = 1;
  } else if (!twoWrites) {
    console.info("INCONCLUSIVO — só uma escrita; o defeito do 12.c não foi exercitado");
    process.exitCode = 1;
  } else if (pulsos > 0) {
    console.info(`FALHA  a aba que agiu pulsou (${pulsos}) — ruído com cara de novidade`);
    process.exitCode = 1;
  } else {
    console.info("PASS   duas escritas, e a aba que agiu não pulsou em nenhuma delas");
  }

  await browser.close();
}

void main();
