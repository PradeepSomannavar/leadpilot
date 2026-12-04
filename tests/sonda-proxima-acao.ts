import * as fs from "node:fs";

import { chromium, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { BASE, CARD_ATTR, carimbar, login } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const OUT = "evidence";
const suffix = carimbar([
  "tests/sonda-proxima-acao.ts",
  "lib/leads/next-action.ts",
  "components/kanban/NextActionSlot.tsx",
  "hooks/kanban/useNextAction.ts",
  "app/api/v1/leads/[id]/next-action/route.ts",
  "app/api/v1/pipelines/[id]/board/route.ts",
]);

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function photo(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${OUT}/wave4-${name}${suffix}.png` });
}

async function main(): Promise<void> {
  const creds = JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8")) as {
    crm_vivo: { pipeline_id: string };
  };
  const pipelineId = creds.crm_vivo.pipeline_id;

  const { data: pipeline } = await admin
    .from("crm_pipelines")
    .select("organization_id")
    .eq("id", pipelineId)
    .maybeSingle();
  const org = (pipeline as { organization_id: string }).organization_id;


  const { data: states } = await admin
    .from("lead_state")
    .select("contact_id, next_action")
    .eq("organization_id", org)
    .not("next_action", "is", null);
  const contacts = (states ?? []).map((e) => (e as { contact_id: string }).contact_id);
  const { data: leads } = await admin
    .from("crm_leads")
    .select("id, title, contact_id")
    .eq("pipeline_id", pipelineId)
    .eq("status", "open")
    .in("contact_id", contacts);
  const target = (leads ?? [])[0] as { id: string; title: string; contact_id: string } | undefined;
  if (!target) throw new Error("nenhum negócio com próxima ação — nada a provar");
  const proposal = (states ?? []).find(
    (e) => (e as { contact_id: string }).contact_id === target.contact_id,
  ) as { next_action: string };



  const { data: withoutProposal } = await admin
    .from("crm_leads")
    .select("id, title")
    .eq("pipeline_id", pipelineId)
    .eq("status", "open")
    .not("contact_id", "in", `(${contacts.join(",")})`)
    .limit(1);
  const control = (withoutProposal ?? [])[0] as { id: string; title: string } | undefined;

  console.info(`alvo COM proposta: "${target.title}"`);
  console.info(`  proposta do agente: "${proposal.next_action}"`);
  console.info(`controle SEM proposta: "${control?.title ?? "(nenhum)"}"`);

  async function reescreveProposal(text: string): Promise<void> {
    const { data: current } = await admin
      .from("lead_state")
      .select("next_action_seq")
      .eq("organization_id", org)
      .eq("contact_id", target!.contact_id)
      .maybeSingle();
    await admin
      .from("lead_state")
      .update({
        next_action: text,
        next_action_seq: ((current as { next_action_seq: number } | null)?.next_action_seq ?? 0) + 1,
      })
      .eq("organization_id", org)
      .eq("contact_id", target!.contact_id);
  }

  const browser = await chromium.launch();
  const page = await browser
    .newContext({ viewport: { width: 1900, height: 950 } })
    .then((c) => c.newPage());
  await login(page, "manager");
  await page.goto(`${BASE}/app/pipelines/${pipelineId}`, { waitUntil: "networkidle" });

  const card = page.locator(`[${CARD_ATTR}="${target.id}"]`);
  await card.waitFor({ state: "visible", timeout: 20_000 });
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1_200);
  await photo(page, "13-antes");


  const textInScreen = (await card.textContent()) ?? "";
  const showsProposal = textInScreen.includes(proposal.next_action.slice(0, 30));
  const hasApprove = await card.getByRole("button", { name: /^Aprovar:/ }).isVisible();
  const hasDiscard = await card.getByRole("button", { name: /^Ignorar:/ }).isVisible();
  console.info(`13a. o card mostra o texto que o agente escreveu: ${showsProposal}`);
  console.info(`13b. botões de decisão visíveis: aprovar=${hasApprove} ignorar=${hasDiscard}`);


  let withoutSlotEmpty = true;
  if (control) {
    const cardCtrl = page.locator(`[${CARD_ATTR}="${control.id}"]`);
    await cardCtrl.waitFor({ state: "visible", timeout: 10_000 });
    const hasButton = await cardCtrl.getByRole("button", { name: /^(Aprovar|Ignorar):/ }).count();
    const text = (await cardCtrl.textContent()) ?? "";
    withoutSlotEmpty = hasButton === 0 && !text.includes("Proposes:");
    console.info(`14. card sem proposta fica no estado normal: ${withoutSlotEmpty}`);
  }


  const before = await admin
    .from("crm_lead_activities")
    .select("id", { count: "exact", head: true })
    .eq("lead_id", target.id);
  await card.getByRole("button", { name: /^Aprovar:/ }).click();
  await page.waitForTimeout(2_500);
  await photo(page, "13-depois-de-aprovar");
  const { data: activities } = await admin
    .from("crm_lead_activities")
    .select("type, reason, actor_kind")
    .eq("lead_id", target.id)
    .in("type", ["next_action_approved", "next_action_dismissed"]);
  const approved = (activities ?? []).some(
    (a) => (a as { type: string }).type === "next_action_approved",
  );
  console.info(`13c. aprovar gerou atividade: ${approved} (antes havia ${before.count ?? 0} no total)`);
  if (approved) {
    const a = (activities ?? []).find(
      (x) => (x as { type: string }).type === "next_action_approved",
    ) as { reason: string; actor_kind: string };
    console.info(`     motivo legível: "${a.reason}" · ator: ${a.actor_kind}`);
  }


  const stillAsk = await card.getByRole("button", { name: /^Aprovar:/ }).count();
  console.info(`13d. a proposta sai de cena depois de decidida: ${stillAsk === 0}`);

  await reescreveProposal(proposal.next_action);
  await page.reload({ waitUntil: "networkidle" });
  await card.getByRole("button", { name: /^Ignorar:/ }).click();
  await page.waitForTimeout(2_500);
  await photo(page, "13-depois-de-ignorar");
  const { data: apSIgnorar } = await admin
    .from("crm_lead_activities")
    .select("type, reason")
    .eq("lead_id", target.id)
    .eq("type", "next_action_dismissed");
  const ignorou = (apSIgnorar ?? []).length > 0;
  console.info(`13e. ignorar gerou atividade: ${ignorou}`);
  if (ignorou) {
    console.info(`     motivo: "${(apSIgnorar ?? [])[0]!.reason}"`);
  }



  await reescreveProposal(proposal.next_action);
  await page.reload({ waitUntil: "networkidle" });
  await card.getByRole("button", { name: /^Aprovar:/ }).waitFor({ timeout: 10_000 });
  await reescreveProposal(proposal.next_action);
  const beforeOfLock = (
    await admin
      .from("crm_lead_activities")
      .select("id", { count: "exact", head: true })
      .eq("lead_id", target.id)
  ).count ?? 0;
  const answer = page.waitForResponse((r) => r.url().includes("/next-action"), {
    timeout: 15_000,
  });
  await card.getByRole("button", { name: /^Aprovar:/ }).click();
  const status = (await answer).status();
  await page.waitForTimeout(1_500);
  const afterOfLock = (
    await admin
      .from("crm_lead_activities")
      .select("id", { count: "exact", head: true })
      .eq("lead_id", target.id)
  ).count ?? 0;
  const locked = status === 409 && afterOfLock === beforeOfLock;
  console.info(
    `13f. autorização vencida recusada: ${locked} (HTTP ${status}, atividades ${beforeOfLock} → ${afterOfLock})`,
  );
  await photo(page, "13-autorizacao-vencida");



  await reescreveProposal(proposal.next_action);

  const passou =
    showsProposal && hasApprove && hasDiscard && withoutSlotEmpty && approved && ignorou && locked;
  console.info(passou ? "PASS   cenários 13 e 14" : "FALHA  ver linhas acima");
  if (!passou) process.exitCode = 1;

  await browser.close();
}

void main();
