import { randomUUID } from "node:crypto";

import { chromium, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { mirrorLeadStageToCrm } from "@/lib/agent-engine/edge/crm/move-lead-stage";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});


const APP = process.env.PROVA_APP ?? "http://localhost:3000";
const EVID = "evidence";
const PASSWORD = "Clinica!Prova1234";


const SEMEADO = [
  "Carrinho abandonado",
  "Aguardando pagamento",
  "Pago",
  "Em separacao",
  "Sent",
  "Delivered",
  "Pos-venda",
  "Canceled",
];


const CLINIC = [
  "First contact",
  "Avaliação",
  "Orçamento enviado",
  "Agendado",
  "Em tratamento",
  "Tratamento concluído",
  "Follow-up",
  "Desistiu",
];


const CLOSING = "Tratamento concluído";

const DESTINATION_QUALIFIED = "Avaliação";

interface Stage {
  id: string;
  name: string;
  slug: string;
  position: number;
  is_won: boolean;
  is_lost: boolean;
  is_archived: boolean;
  agent_stage_hint: string | null;
}

let steps = 0;
let failures = 0;
function ok(label: string, condition: boolean, detail = ""): void {
  steps++;
  if (!condition) failures++;
  console.info(`${condition ? "  OK  " : " FALHA"} ${label}${detail ? ` — ${detail}` : ""}`);
}

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of ["organizations", "crm_pipelines", "crm_stages", "crm_leads", "contacts"]) {
    const { count } = await admin.from(t).select("id", { count: "exact", head: true });
    out[t] = count ?? -1;
  }
  return out;
}

async function stages(pipelineId: string): Promise<Stage[]> {
  const { data } = await admin
    .from("crm_stages")
    .select("id, name, slug, position, is_won, is_lost, is_archived, agent_stage_hint")
    .eq("pipeline_id", pipelineId)
    .order("position");
  return (data ?? []) as Stage[];
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto(`${APP}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
}

async function main(): Promise<void> {
  const before = await counts();
  console.info(`contagens antes: ${JSON.stringify(before)}\n`);

  const orgId = randomUUID();
  const suffix = orgId.slice(0, 8);
  const email = `clinica-prova-${suffix}@deskcomm.test`;
  let userId: string | null = null;
  const browser = await chromium.launch();

  try {

    const { error: andOrg } = await admin.from("organizations").insert({
      id: orgId,
      slug: `clinica-prova-${suffix}`,
      display_name: "Clínica Prova (org fresca)",
      legal_name: "Clínica Prova (org fresca)",
      timezone: "America/Sao_Paulo",
      locale: "pt-BR",


      onboarded_at: new Date().toISOString(),
    } as never);
    if (andOrg) throw new Error(`criar org: ${andOrg.message}`);

    const { data: pipes } = await admin
      .from("crm_pipelines")
      .select("id, name")
      .eq("organization_id", orgId);
    ok("o gatilho criou exatamente 1 funil", (pipes ?? []).length === 1, JSON.stringify(pipes));
    const pipelineId = (pipes as { id: string; name: string }[])[0]!.id;
    ok("e ele se chama «Pedidos»", (pipes as { name: string }[])[0]!.name === "Orders");

    const semeadas = await stages(pipelineId);
    ok(
      "as 8 etapas semeadas têm vocabulário de E-COMMERCE",
      JSON.stringify(semeadas.map((e) => e.name)) === JSON.stringify(SEMEADO),
      semeadas.map((e) => e.name).join(" · "),
    );
    ok(
      "a etapa de fechamento que veio de fábrica é «Pago»",
      semeadas.filter((e) => e.is_won).map((e) => e.name).join() === "Pago",
    );
    ok(
      "NENHUMA etapa semeada tem passo do assistente (agent_stage_hint)",
      semeadas.every((e) => e.agent_stage_hint === null),
    );


    const { data: u, error: andU } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: "Dona da Clínica" },
    });
    if (andU || !u?.user) throw new Error(`criar usuário: ${andU?.message}`);
    userId = u.user.id;
    const { error: andM } = await admin.from("user_organizations").insert({
      user_id: userId,
      organization_id: orgId,
      role: "manager",
      accepted_at: new Date().toISOString(),
    } as never);
    if (andM) throw new Error(`membership: ${andM.message}`);

    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await login(page, email);
    await page.goto(`${APP}/app/settings/tenant/pipelines`);
    const sectionStages = page.locator(`[data-testid="etapas-${pipelineId}"]`);
    await sectionStages.waitFor({ state: "visible", timeout: 30_000 });
    await page.screenshot({ path: `${EVID}/org-fresca-1-ecommerce.png`, fullPage: true });

    for (let i = 0; i < semeadas.length; i++) {
      const field = page.getByTestId(`nome-${semeadas[i]!.id}`);
      await field.fill(CLINIC[i]!);
      await field.blur();
      const limit = Date.now() + 15_000;
      let recorded = false;
      while (Date.now() < limit && !recorded) {
        const { data } = await admin
          .from("crm_stages")
          .select("name")
          .eq("id", semeadas[i]!.id)
          .maybeSingle();
        recorded = (data as { name: string } | null)?.name === CLINIC[i]!;
        if (!recorded) await page.waitForTimeout(300);
      }
      if (!recorded) {
        const errorLocal = page.getByTestId(`etapa-erro-${semeadas[i]!.id}`);
        const text = (await errorLocal.isVisible().catch(() => false))
          ? await errorLocal.innerText()
          : "(a tela não mostrou erro)";
        console.info(`  ...«${semeadas[i]!.name}» → «${CLINIC[i]!}» não gravou: ${text}`);
      }
    }
    const renomeadas = await stages(pipelineId);
    ok(
      "as 8 etapas foram renomeadas para o vocabulário da clínica PELA TELA",
      JSON.stringify(renomeadas.map((e) => e.name)) === JSON.stringify(CLINIC),
      renomeadas.map((e) => e.name).join(" · "),
    );
    ok(
      "renomear NÃO mexeu no slug (a identidade da coluna é estável)",
      JSON.stringify(renomeadas.map((e) => e.slug)) ===
        JSON.stringify(semeadas.map((e) => e.slug)),
    );


    const newClosing = renomeadas.find((e) => e.name === CLOSING)!;
    const closingOfFactory = renomeadas.find((e) => e.is_won)!;
    ok(
      "antes do clique, o fechamento ainda é a etapa que nasceu marcada",
      closingOfFactory.slug === "pago" && newClosing.is_won === false,
      `«${closingOfFactory.name}» (slug ${closingOfFactory.slug})`,
    );
    await page.getByTestId(`papel-${newClosing.id}`).click();
    await page.getByRole("option", { name: "This is where the client closes" }).click();
    const confirmation = page.getByTestId(`confirmar-papel-${newClosing.id}`);
    if (await confirmation.isVisible().catch(() => false)) {
      await page.getByTestId(`confirmar-papel-sim-${newClosing.id}`).click();
    }
    await page.waitForTimeout(1500);
    const withClosing = await stages(pipelineId);
    const gain = withClosing.filter((e) => e.is_won);
    ok(
      `o fechamento passou a ser «${CLOSING}», e só ele`,
      gain.length === 1 && gain[0]!.id === newClosing.id,
      gain.map((e) => e.name).join() || "nenhuma",
    );
    await page.screenshot({ path: `${EVID}/org-fresca-2-clinica.png`, fullPage: true });


    const contactId = randomUUID();
    await admin
      .from("contacts")
      .insert({ id: contactId, organization_id: orgId, name: "Paciente da prova" } as never);
    const leadId = randomUUID();
    const first = withClosing[0]!;
    await admin.from("crm_leads").insert({
      id: leadId,
      organization_id: orgId,
      pipeline_id: pipelineId,
      stage_id: first.id,
      contact_id: contactId,
      title: "Consulta da prova",
      position_in_stage: 1,
    } as never);


    const bridge = (step: "qualified" | "won") =>
      mirrorLeadStageToCrm({} as never, { supabase: admin } as never, {

        tenantId: orgId,
        leadId: contactId,
        toStage: step,
      });
    const whereIsCard = async (list: Stage[]) => {
      const { data } = await admin
        .from("crm_leads")
        .select("stage_id")
        .eq("id", leadId)
        .maybeSingle();
      return list.find((e) => e.id === (data as { stage_id: string }).stage_id)!;
    };


    const cWhich = await bridge("qualified");
    const cWon = await bridge("won");
    const cardInControl = await whereIsCard(withClosing);
    ok(
      "CONTROLE «Qualificado»: a ponte recusa por falta de mapeamento",
      !cWhich.ok && cWhich.reason === "not_configured",
      JSON.stringify(cWhich),
    );
    ok(
      "CONTROLE «Ganho»: a ponte recusa por falta de mapeamento",
      !cWon.ok && cWon.reason === "not_configured",
      JSON.stringify(cWon),
    );
    ok(
      "CONTROLE: o card não saiu do lugar",
      cardInControl.id === first.id,
      `«${cardInControl.name}»`,
    );


    const sectionMap = page.locator(`[data-testid="mapeamento-${pipelineId}"]`);
    await sectionMap.locator('[data-testid="etapa-qualified"]').waitFor({ state: "visible" });
    await sectionMap.locator('[data-testid="etapa-qualified"]').click();
    await page.getByRole("option", { name: DESTINATION_QUALIFIED, exact: true }).click();
    await sectionMap.locator('[data-testid="etapa-won"]').click();
    await page.getByRole("option", { name: CLOSING, exact: true }).click();
    await sectionMap.locator('[data-testid="salvar-mapeamento"]').click();
    await page.getByText("Choices saved.").waitFor({ state: "visible", timeout: 20_000 });
    await page.screenshot({ path: `${EVID}/org-fresca-3-mapeado.png`, fullPage: true });

    const mapeadas = await stages(pipelineId);
    const byHint = (h: string) => mapeadas.find((e) => e.agent_stage_hint === h);
    ok(
      `«Qualificado» ficou gravado em «${DESTINATION_QUALIFIED}»`,
      byHint("qualified")?.name === DESTINATION_QUALIFIED,
      byHint("qualified")?.name ?? "nenhuma",
    );
    ok(
      `«Ganho» ficou gravado em «${CLOSING}»`,
      byHint("won")?.name === CLOSING,
      byHint("won")?.name ?? "nenhuma",
    );


    const rWhich = await bridge("qualified");
    const afterWhich = await whereIsCard(mapeadas);
    ok(
      `a ponte move o card para «${DESTINATION_QUALIFIED}» — nome digitado na tela`,
      rWhich.ok && afterWhich.name === DESTINATION_QUALIFIED,
      `${JSON.stringify(rWhich)} · card em «${afterWhich.name}»`,
    );

    const rWon = await bridge("won");
    const afterWon = await whereIsCard(mapeadas);
    ok(
      `a ponte move o card para «${CLOSING}» — etapa marcada na tela`,
      rWon.ok && afterWon.name === CLOSING,
      `${JSON.stringify(rWon)} · card em «${afterWon.name}»`,
    );
    ok(
      "nenhuma dessas etapas existia no funil de e-commerce que veio de fábrica",
      !SEMEADO.includes(DESTINATION_QUALIFIED) && !SEMEADO.includes(CLOSING),
    );

    const { data: ativs } = await admin
      .from("crm_lead_activities")
      .select("type, reason, actor_kind, payload")
      .eq("lead_id", leadId)
      .order("created_at");
    const rows = (ativs ?? []) as {
      type: string;
      reason: string;
      actor_kind: string;
      payload: { passo_do_agente?: string } | null;
    }[];
    console.info(`\nTIMELINE do negócio (${rows.length} linhas):`);
    for (const a of rows)
      console.info(
        `  · ${a.type} · ator=${a.actor_kind} · ${a.reason} · passo=${a.payload?.passo_do_agente}`,
      );
    ok(
      "as duas mudanças deixaram rastro nomeando as etapas do TENANT e o passo do agente",
      rows.length === 2 &&
        rows.every((a) => a.type === "stage_changed") &&
        rows[0]!.reason.includes(DESTINATION_QUALIFIED) &&
        rows[0]!.payload?.passo_do_agente === "qualified" &&
        rows[1]!.reason.includes(CLOSING) &&
        rows[1]!.payload?.passo_do_agente === "won",
      rows.map((a) => `${a.reason} [${a.payload?.passo_do_agente}]`).join(" | "),
    );

    await page.goto(`${APP}/app/settings/tenant/pipelines`);
    await sectionStages.waitFor({ state: "visible", timeout: 30_000 });
    await page.screenshot({ path: `${EVID}/org-fresca-4-final.png`, fullPage: true });
  } finally {
    await browser.close();

    await admin.from("organizations").delete().eq("id", orgId);
    if (userId) await admin.auth.admin.deleteUser(userId);
    const after = await counts();
    console.info(`\ncontagens depois: ${JSON.stringify(after)}`);
    ok(
      "a organização de teste foi apagada e TODAS as contagens voltaram ao valor de antes",
      JSON.stringify(before) === JSON.stringify(after),
      `antes ${JSON.stringify(before)} · depois ${JSON.stringify(after)}`,
    );
  }

  console.info(`\n${failures === 0 ? "✅" : "❌"} ${steps - failures}/${steps}`);
  if (failures > 0) process.exitCode = 1;
}

void main();
