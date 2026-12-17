import { randomInt, randomUUID } from "node:crypto";

import { expect, test } from "./helpers/test";
import { openConversation, admin, capture, creds, insertQaRecord, login, recordQaEvidence, type Creds } from "./qa-l12-common";

const SUFFIX = `${Date.now()}`.slice(-7);

let c: Creds;
let conversationId = "";
let pipelineId = "";
let leadId = "";
let stageDate = "";
let stageConfirmed = "";

test.describe("Business step by conversation", () => {
  test.describe.configure({ timeout: 300_000 });

  test.beforeAll(async () => {
    c = creds();
    const contactId = await insertQaRecord("contacts", {
      organization_id: c.org_id,
      name: `Cliente Etapa ${SUFFIX}`,
      phone_number: `+5511${randomInt(100000000, 1000000000)}`,
    });
    const channel = await insertQaRecord("channel_sessions", {
      organization_id: c.org_id,
      waha_session_name: `qa-etapa-${randomUUID()}`,
      display_name: "Canal QA etapa",
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
    });
    conversationId = await insertQaRecord("conversations", {
      organization_id: c.org_id,
      contact_id: contactId,
      channel_session_id: channel,
      status: "open",
    });
    await insertQaRecord("messages", {
      organization_id: c.org_id,
      contact_id: contactId,
      conversation_id: conversationId,
      channel_session_id: channel,
      direction: "inbound",
      type: "text",
      status: "received",
      sent_via: "ai",
      body: "Sí, confirmado",
      sent_at: new Date().toISOString(),
    });

    pipelineId = await insertQaRecord("crm_pipelines", {
      organization_id: c.org_id,
      name: `Pedidos ${SUFFIX}`,
      slug: `qa-etapa-${SUFFIX}`,
    });
    stageDate = await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: pipelineId,
      name: "Datos incompletos",
      slug: `datos-${SUFFIX}`,
      position: 1000,
    });
    stageConfirmed = await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: pipelineId,
      name: "Pedido confirmado",
      slug: `confirmado-${SUFFIX}`,
      position: 2000,
    });
    await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: pipelineId,
      name: "Canceled",
      slug: `cancelado-${SUFFIX}`,
      position: 3000,
      is_lost: true,
    });
    leadId = await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: pipelineId,
      stage_id: stageDate,
      contact_id: contactId,
      title: `Pedido ${SUFFIX}`,
      position_in_stage: 1000,
      source: "manual",
    });
  });

  test.afterAll(async () => {
    if (pipelineId) {
      await admin.from("crm_lead_activities").delete().eq("pipeline_id", pipelineId);
      await admin.from("crm_leads").delete().eq("pipeline_id", pipelineId);
      await admin.from("crm_stages").delete().eq("pipeline_id", pipelineId);
      await admin.from("crm_pipelines").delete().eq("id", pipelineId);
    }
    await admin.from("contacts").delete().like("name", `%${SUFFIX}%`);
  });

  test("the customer confirms in the conversation and the business goes to «Order confirmed» on the panel", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await openConversation(page, conversationId);
    await expect(page.getByText(`Cliente Etapa ${SUFFIX}`).first()).toBeVisible({ timeout: 60_000 });

    const block = page.locator('[data-testid="inbox-etapa-do-negocio"]');
    await expect(block).toBeVisible({ timeout: 30_000 });
    const selector = block.getByTestId("inbox-etapa-select");
    await expect(selector).toContainText("Datos incompletos");
    await capture(page, "etapa-01-seletor-na-conversa");

    await selector.click();
    const options = page.getByRole("option");
    await expect(options.filter({ hasText: "Pedido confirmado" })).toBeVisible();
    await expect(options.filter({ hasText: "Canceled" })).toHaveCount(1);
    recordQaEvidence(`etapa · opções = ${JSON.stringify(await options.allInnerTexts())}`);
    await capture(page, "etapa-02-opcoes");

    const response = page.waitForResponse((r) => r.url().includes("/api/v1/leads/bulk") && r.request().method() === "POST");
    await options.filter({ hasText: "Pedido confirmado" }).click();
    const r = await response;
    recordQaEvidence(`etapa · POST /api/v1/leads/bulk = ${r.status()}`);
    expect(r.status()).toBe(200);

    await expect
      .poll(async () => {
        const { data: date } = await admin.from("crm_leads").select("stage_id").eq("id", leadId).single();
        return (date as { stage_id: string }).stage_id;
      })
      .toBe(stageConfirmed);
    const { data: activities } = await admin
      .from("crm_lead_activities")
      .select("type, payload")
      .eq("lead_id", leadId)
      .eq("type", "stage_changed");
    recordQaEvidence(`etapa · atividades stage_changed = ${JSON.stringify(activities)}`);
    expect((activities ?? []).length).toBeGreaterThan(0);

    await expect(selector).toContainText("Pedido confirmado", { timeout: 30_000 });
    await expect(page.locator('[data-testid="inbox-campos-lead"]')).toContainText(`Pedidos ${SUFFIX} · Pedido confirmado`);
    await capture(page, "etapa-03-movido");
  });
});
