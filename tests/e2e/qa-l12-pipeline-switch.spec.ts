import { test } from "./helpers/test";

import {
  admin,
  capture,
  creds,
  expect,
  insertQaRecord,
  login,
  recordQaEvidence,
  type Creds,
} from "./qa-l12-common";

const S = `${Date.now()}`.slice(-6);

let c: Creds;
let origemId = "";
let destinationId = "";
let stageOrigem = "";
let stageDestination = "";
let leadId = "";

test.describe("Lot 12 — #936 changing the funnel", () => {
  test.describe.configure({ timeout: 420_000 });

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    c = creds();
    const fields = [
      { key: "orcamento", label: "Budget", type: "text" },
      { key: "bairro", label: "Neighborhood", type: "text" },
    ];
    origemId = await insertQaRecord("crm_pipelines", {
      organization_id: c.org_id,
      name: `Troca Origem ${S}`,
      slug: `troca-origem-${S}`,
      settings: { fields: fields, lost_reasons: [] },
    });
    destinationId = await insertQaRecord("crm_pipelines", {
      organization_id: c.org_id,
      name: `Troca Destino ${S}`,
      slug: `troca-destino-${S}`,
      settings: { fields: fields, lost_reasons: [] },
    });
    stageOrigem = await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: origemId,
      name: "Open",
      slug: `aberto-o-${S}`,
      position: 1000,
    });
    await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: origemId,
      name: "Lost",
      slug: `perdido-o-${S}`,
      position: 2000,
      is_lost: true,
    });
    stageDestination = await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: destinationId,
      name: "Income",
      slug: `entrada-d-${S}`,
      position: 1000,
    });
    await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: destinationId,
      name: "Lost",
      slug: `perdido-d-${S}`,
      position: 2000,
      is_lost: true,
    });
    leadId = await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: origemId,
      stage_id: stageOrigem,
      title: `Negócio ${S}`,
      position_in_stage: 1000,
      source: "manual",
      custom_fields: { orcamento: "R$ 42.000", bairro: "Savassi" },
    });
  });

  test.afterAll(async () => {
    test.setTimeout(420_000);
    for (const p of [origemId, destinationId]) {
      if (!p) continue;
      await admin.from("crm_lead_activities").delete().eq("pipeline_id", p);
      await admin.from("crm_leads").delete().eq("pipeline_id", p);
      await admin.from("crm_stages").delete().eq("pipeline_id", p);
      await admin.from("crm_pipelines").delete().eq("id", p);
    }
  });

  test("the deal reaches the other funnel with the custom fields, and BOTH timelines count", async ({
    page,
  }) => {
    await login(page, c.users.manager!.email, c.password);

    await page.goto(`/app/pipelines/${origemId}`);
    await expect(page.getByRole("group", { name: `Negócio: Negócio ${S}` })).toBeVisible({
      timeout: 60_000,
    });
    await capture(page, "936-01-origem-antes");

    const response = await page.request.post(`/api/v1/leads/${leadId}/clone`, {
      data: { pipeline_id: destinationId },
    });
    const body = await response.text();
    recordQaEvidence(`#936 · POST /leads/${leadId}/clone = ${response.status()} · ${body.slice(0, 500)}`);
    expect(response.status(), "a troca de funil devolve 201").toBe(201);
    const clone = JSON.parse(body).data.lead as { id: string; custom_fields: Record<string, string> };

    await page.goto(`/app/pipelines/${destinationId}`);
    const cardNew = page.getByRole("group", { name: `Negócio: Negócio ${S}` });
    await expect(cardNew).toBeVisible({ timeout: 60_000 });
    await capture(page, "936-02-destino-com-o-card");

    recordQaEvidence(`#936 · custom_fields do clone = ${JSON.stringify(clone.custom_fields)}`);
    expect(clone.custom_fields).toEqual({ orcamento: "R$ 42.000", bairro: "Savassi" });

    await cardNew.click();
    const dossier = page.getByRole("dialog");
    await expect(dossier).toBeVisible({ timeout: 30_000 });
    await expect(dossier, "o clone precisa dizer de onde veio").toContainText("Veio", {
      timeout: 30_000,
    });
    await expect(dossier).toContainText(`Troca Origem ${S}`);
    const textClone = await dossier.innerText();
    recordQaEvidence(`#936 · dossiê do CLONE = ${JSON.stringify(textClone.slice(0, 900))}`);

    const fields = await dossier.locator("input").evaluateAll((els) =>
      els.map((e) => ({
        nome: (e as HTMLInputElement).name || (e as HTMLInputElement).id,
        valor: (e as HTMLInputElement).value,
      })),
    );
    recordQaEvidence(`#936 · campos do dossiê do CLONE = ${JSON.stringify(fields)}`);
    const values = fields.map((c) => c.valor);
    expect(values, "o orçamento copiado tem de aparecer na tela do destino").toContain("R$ 42.000");
    expect(values, "e o bairro também").toContain("Savassi");
    await capture(page, "936-03-linha-do-tempo-do-clone");
    await page.keyboard.press("Escape");

    await page.goto(`/app/pipelines/${origemId}?status=all`);
    await page.waitForLoadState("networkidle").catch(() => {});
    const { data: activities } = await admin
      .from("crm_lead_activities")
      .select("type, reason")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false });
    recordQaEvidence(`#936 · atividades da ORIGEM = ${JSON.stringify(activities)}`);
    expect(JSON.stringify(activities)).toContain(`Troca Destino ${S}`);

    const { data: origem } = await admin
      .from("crm_leads")
      .select("status, lost_reason, source_metadata")
      .eq("id", leadId)
      .single();
    recordQaEvidence(`#936 · lead de ORIGEM depois = ${JSON.stringify(origem)}`);
    expect((origem as { status: string }).status).toBe("lost");
    expect(JSON.stringify(origem)).toContain(destinationId);

    const cardOld = page.getByRole("group", { name: `Negócio: Negócio ${S}` }).first();
    if (await cardOld.count()) {
      await cardOld.click();
      const dossierOrigem = page.getByRole("dialog");
      await expect(dossierOrigem).toContainText(`Troca Destino ${S}`, { timeout: 30_000 });
      const textOrigem = await dossierOrigem.innerText();
      recordQaEvidence(`#936 · dossiê da ORIGEM = ${JSON.stringify(textOrigem.slice(0, 900))}`);
    }
    await capture(page, "936-04-linha-do-tempo-da-origem");
  });

  test("dragging a card to the step of ANOTHER funnel is declined, and the refusal points the way", async ({
    page,
  }) => {
    await login(page, c.users.manager!.email, c.password);
    const other = await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: origemId,
      stage_id: stageOrigem,
      title: `Fronteira ${S}`,
      position_in_stage: 5000,
      source: "manual",
    });
    const { data: read } = await admin
      .from("crm_leads")
      .select("updated_at")
      .eq("id", other)
      .single();
    const r = await page.request.post(`/api/v1/leads/${other}/move`, {
      data: {
        stage_id: stageDestination,
        position_in_stage: 1000,
        expected_updated_at: (read as { updated_at: string }).updated_at,
      },
    });
    const body = await r.text();
    recordQaEvidence(`#936 fronteira · POST /move para etapa de OUTRO funil = ${r.status()} · ${body}`);
    expect(r.status()).toBe(422);
    expect(body).toMatch(/pipeline_immutable_use_clone|stage_pipeline_mismatch/);
    await admin.from("crm_leads").delete().eq("id", other);
  });

  test("by BUTTON: the attendant takes the business through the card menu, and it leaves this funnel", async ({
    page,
  }) => {
    const titulo = `Pelo botão ${S}`;
    const byScreen = await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: origemId,
      stage_id: stageOrigem,
      title: titulo,
      position_in_stage: 3000,
      source: "manual",
    });

    await login(page, c.users.agent!.email, c.password);
    await page.goto(`/app/pipelines/${origemId}`);
    const card = page.getByRole("group", { name: `Negócio: ${titulo}` });
    await expect(card).toBeVisible({ timeout: 60_000 });

    await card.getByRole("button", { name: "Deal actions" }).click();
    await page.getByRole("menuitem", { name: "Move to another pipeline" }).click();
    const window = page.getByRole("dialog", { name: "Move to another pipeline" });
    await expect(window).toBeVisible();

    await window.getByRole("combobox", { name: "Destination pipeline" }).click();
    await expect(page.getByRole("option", { name: `Troca Origem ${S}` })).toHaveCount(0);
    await page.getByRole("option", { name: `Troca Destino ${S}` }).click();
    await capture(page, "1578-01-destino-escolhido");
    await window.getByRole("button", { name: "Confirm" }).click();
    await expect(window).toBeHidden({ timeout: 30_000 });

    await expect
      .poll(
        async () => {
          const { data: date } = await admin
            .from("crm_leads")
            .select("status")
            .eq("id", byScreen)
            .single();
          return (date as { status: string } | null)?.status;
        },
        { timeout: 30_000 },
      )
      .toBe("lost");
    const { data: clones } = await admin
      .from("crm_leads")
      .select("id, stage_id")
      .eq("pipeline_id", destinationId)
      .eq("title", titulo);
    recordQaEvidence(`#1578 · clone pelo botão = ${JSON.stringify(clones)}`);
    expect(clones, "exatamente UM negócio novo no destino").toHaveLength(1);
    expect((clones as { stage_id: string }[])[0]!.stage_id).toBe(stageDestination);

    await page.goto(`/app/pipelines/${destinationId}`);
    await expect(page.getByRole("group", { name: `Negócio: ${titulo}` })).toBeVisible({
      timeout: 60_000,
    });
    await capture(page, "1578-02-card-no-destino");
  });
});
