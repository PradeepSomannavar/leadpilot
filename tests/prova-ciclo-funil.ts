import * as fs from "node:fs";
import { randomUUID } from "node:crypto";

import { chromium, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { mirrorLeadStageToCrm } from "@/lib/agent-engine/edge/crm/move-lead-stage";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const creds = JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8")) as {
  password: string;
  users: Record<string, { email: string }>;
};

const APP = "http://localhost:3000";
const ORG = "6e567068-fd1c-4f94-ae1f-40e0334be190";
const CLINIC = "35bf4ac9-c5e0-4f7d-846a-99b1bcc92d69";

const STEP = "qualified" as const;
const LABEL = "Qualified";

interface Stage {
  id: string;
  name: string;
  is_won: boolean;
  is_lost: boolean;
  agent_stage_hint: string | null;
}

async function stages(): Promise<Stage[]> {
  const { data } = await admin
    .from("crm_stages")
    .select("id, name, is_won, is_lost, agent_stage_hint")
    .eq("pipeline_id", CLINIC)
    .order("position");
  return (data ?? []) as Stage[];
}

async function counts(): Promise<Record<string, number>> {
  const account = async (table: string) => {
    const { count } = await admin
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("organization_id", ORG);
    return count ?? -1;
  };
  return {
    contacts: await account("contacts"),
    crm_leads: await account("crm_leads"),
    crm_lead_activities: await account("crm_lead_activities"),
  };
}


function mapReadable(list: Stage[]): Record<string, string> {
  return Object.fromEntries(
    list.filter((e) => e.agent_stage_hint).map((e) => [e.agent_stage_hint!, e.name]),
  );
}

async function login(page: Page): Promise<void> {
  await page.goto(`${APP}/login`);
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function chooseInScreen(page: Page, nameOfStage: string): Promise<void> {
  await page.goto(`${APP}/app/settings/tenant/pipelines`);
  const headerPipeline = page.getByTestId(`abrir-funil-${CLINIC}`);
  if ((await headerPipeline.getAttribute("aria-expanded")) === "false") {
    await headerPipeline.click();
  }
  const section = page.locator(`[data-testid="mapeamento-${CLINIC}"]`);
  await section.locator(`[data-testid="etapa-${STEP}"]`).waitFor({ state: "visible" });
  await section.locator(`[data-testid="etapa-${STEP}"]`).click();
  await page.getByRole("option", { name: nameOfStage, exact: true }).click();
  await section.locator('[data-testid="salvar-mapeamento"]').click();
  await page.getByText("Choices saved.").waitFor({ state: "visible", timeout: 15_000 });
}

async function main(): Promise<void> {
  const before = await stages();
  const countsBefore = await counts();
  const target = before.find((e) => !e.agent_stage_hint && !e.is_won && !e.is_lost);
  if (!target) throw new Error("o funil não tem etapa livre — a prova precisa de uma");
  if (before.some((e) => e.agent_stage_hint === STEP)) {
    throw new Error(`«${LABEL}» já tem etapa; a prova depende de partir de "não mover"`);
  }
  console.info("MAPA ANTES:", mapReadable(before));
  console.info(`ETAPA ESCOLHIDA NA TELA: «${target.name}» para o passo «${LABEL}»`);

  const contactId = randomUUID();
  await admin
    .from("contacts")
    .insert({ id: contactId, organization_id: ORG, name: "prova ciclo funil" });
  const leadId = randomUUID();
  const first = before[0]!;
  await admin.from("crm_leads").insert({
    id: leadId,
    organization_id: ORG,
    pipeline_id: CLINIC,
    stage_id: first.id,
    contact_id: contactId,
    title: "prova ciclo funil",
    position_in_stage: 1,
  });


  const bridge = () =>
    mirrorLeadStageToCrm({} as never, { supabase: admin }, {
      tenantId: ORG,
      leadId: contactId,
      toStage: STEP,
    });
  const whereIs = async (list: Stage[]) => {
    const { data } = await admin.from("crm_leads").select("stage_id").eq("id", leadId).maybeSingle();
    return list.find((e) => e.id === (data as { stage_id: string }).stage_id)!;
  };

  const control = await bridge();
  const postControl = await whereIs(before);
  console.info(`\nCONTROLE (antes de qualquer clique): ${JSON.stringify(control)}`);
  console.info(`CARD: continua em «${postControl.name}»`);

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await login(page);
  await chooseInScreen(page, target.name);
  await page.screenshot({ path: "evidence/ciclo-funil-tela.png", fullPage: true });

  const afterDoClick = await stages();
  const recorded = afterDoClick.find((e) => e.agent_stage_hint === STEP);
  console.info(
    `\nBANCO DEPOIS DO CLIQUE: «${LABEL}» → ${recorded ? `«${recorded.name}»` : "nenhuma etapa"}`,
  );
  if (recorded?.id !== target.id) throw new Error("a tela não gravou a etapa escolhida");

  const r = await bridge();
  const where = await whereIs(afterDoClick);
  console.info(`PONTE (mirrorLeadStageToCrm, passo "${STEP}"): ${JSON.stringify(r)}`);
  console.info(`CARD: «${first.name}» → «${where.name}»`);
  const { data: ativ } = await admin
    .from("crm_lead_activities")
    .select("type, reason, actor_kind")
    .eq("lead_id", leadId)
    .maybeSingle();
  if (ativ) {
    const a = ativ as { type: string; reason: string; actor_kind: string };
    console.info(`TIMELINE: ${a.type} · ${a.reason} · ator=${a.actor_kind}`);
  }



  const controlMudo =
    !control.ok && control.reason === "not_configured" && postControl.id === first.id;
  const closed = controlMudo && r.ok && where.id === target.id;
  console.info(
    closed
      ? `\n✅ CICLO FECHADO: mesma chamada, mesmo card — sem a escolha na tela o agente recusou (${control.ok ? "?" : control.reason}); com ela o card foi para «${where.name}», a etapa escolhida.`
      : `\n❌ CICLO ABERTO: controle=${JSON.stringify(control)} · card em «${where.name}», esperado «${target.name}».`,
  );


  await admin.from("crm_lead_activities").delete().eq("lead_id", leadId);
  await admin.from("crm_leads").delete().eq("id", leadId);
  await admin.from("contacts").delete().eq("id", contactId);
  await chooseInScreen(page, "Don't move the card");
  await browser.close();

  const after = await stages();
  const countsAfter = await counts();
  console.info("MAPA DEPOIS DA RESTAURAÇÃO:", mapReadable(after));
  console.info("CONTAGENS antes:", countsBefore, "depois:", countsAfter);
  const mapIgual = JSON.stringify(mapReadable(before)) === JSON.stringify(mapReadable(after));
  const countIgual = JSON.stringify(countsBefore) === JSON.stringify(countsAfter);
  console.info(`ESTADO RESTAURADO: mapa ${mapIgual ? "igual" : "DIFERENTE"} · contagens ${countIgual ? "iguais" : "DIFERENTES"}`);
  if (!closed || !mapIgual || !countIgual) process.exitCode = 1;
}

void main();
