import { test } from "./helpers/test";
import { randomInt } from "node:crypto";

import {
  admin,
  capture,
  insertQaRecord,
  creds,
  expect,
  login,
  recordQaEvidence,
  pageOverflow,
  type Creds,
} from "./qa-l12-common";

const SUFFIX = `${Date.now()}`.slice(-7);
const TAG = `obra${SUFFIX}`;
const TAG_B = `reforma${SUFFIX}`;
const TAG_C = `orcamento${SUFFIX}`;

let c: Creds;
let ruleId = "";
const contacts: string[] = [];

test.describe("Lot 12 — #955 the tag vocabulary", () => {
  test.describe.configure({ timeout: 420_000 });

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    c = creds();
    for (const [name, tags] of [
      [`Tagueado ${SUFFIX} 1`, [TAG]],
      [`Tagueado ${SUFFIX} 2`, [TAG, TAG_C]],
      [`Tagueado ${SUFFIX} 3`, [TAG_B]],
    ] as [string, string[]][]) {
      contacts.push(
        await insertQaRecord("contacts", {
          organization_id: c.org_id,
          name: name,
          phone_number: `+5511${randomInt(100000000, 1000000000)}`,
          tags,
        }),
      );
    }
    const { data: date, error } = await admin
      .from("automation_rules")
      .insert({
        organization_id: c.org_id,
        name: `Regra QA L12 ${SUFFIX}`,
        trigger_event: "contact.tag_added",
        conditions: [],
        actions: [{ type: "add_tag", config: { tags: [TAG] } }],
        is_active: false,
      })
      .select("id")
      .single();
    if (error) throw new Error(`regra: ${error.message}`);
    ruleId = (date as { id: string }).id;
  });

  test.afterAll(async () => {
    test.setTimeout(420_000);
    if (ruleId) await admin.from("automation_rules").delete().eq("id", ruleId);
    if (contacts.length) await admin.from("contacts").delete().in("id", contacts);
  });

  test("the list loads with the counts and the three actions (J24.3)", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);

    await page.goto("/app/settings");
    const link = page.locator('a[href="/app/settings/tags"]');
    await expect(link, "Configurações tem de ter a porta para Tags").toBeVisible({ timeout: 30_000 });
    recordQaEvidence(`#955 J24.3 · porta em /app/settings = "${(await link.innerText()).replace(/\n/g, " | ")}"`);
    await capture(page, "955-01-porta-em-configuracoes");
    await link.click();
    await page.waitForURL(/\/app\/settings\/tags/);

    await expect(page.getByRole("heading", { name: "Tags", level: 1 })).toBeVisible({ timeout: 30_000 });
    const row = page.getByRole("row", { name: new RegExp(TAG) });
    await expect(row).toBeVisible({ timeout: 30_000 });
    const celulas = await row.locator("td").allInnerTexts();
    recordQaEvidence(`#955 J24.3 · linha de ${TAG} = ${JSON.stringify(celulas)}`);
    expect(celulas[1]!.trim()).toBe("2");
    expect(celulas[4]!.trim()).toBe("1");
    await capture(page, "955-02-lista-com-contagens");

    for (const action of ["Rename", "Merge", "Delete"]) {
      await expect(row.getByRole("button", { name: action })).toBeVisible();
    }
  });

  test("renaming changes contacts AND the automation rule, in the same operation", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await page.goto("/app/settings/tags");
    const row = page.getByRole("row", { name: new RegExp(TAG) });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole("button", { name: "Rename" }).click();

    await expect(page.getByText(`Renomear ${TAG} para:`)).toBeVisible();
    const newValue = `${TAG}-renomeada`;
    await page.getByLabel("New name").fill(newValue);
    await capture(page, "955-03-renomear-formulario");
    const response = page.waitForResponse(
      (r) => r.url().includes("/api/v1/tags/vocabulario") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Confirm" }).click();
    const r = await response;
    recordQaEvidence(`#955 renomear · POST = ${r.status()} · ${await r.text()}`);
    expect(r.status()).toBe(200);

    const { data: cts } = await admin.from("contacts").select("id, tags").in("id", contacts);
    const { data: rule } = await admin
      .from("automation_rules")
      .select("actions")
      .eq("id", ruleId)
      .single();
    recordQaEvidence(`#955 renomear · contatos = ${JSON.stringify(cts)}`);
    recordQaEvidence(`#955 renomear · regra = ${JSON.stringify(rule)}`);
    expect(JSON.stringify(rule)).toContain(newValue);
    expect((rule as { actions: unknown[] }).actions).toHaveLength(1);
    await expect(page.getByRole("row", { name: new RegExp(newValue) })).toBeVisible({ timeout: 30_000 });
    await capture(page, "955-04-renomeada-na-tela");

    const startOfCheckOfBox = performance.now();
    await test.step("renaming only in the box keeps the contacts in the real filter", async () => {
      const nameTyped = newValue.toUpperCase();
      await page.getByRole("row", { name: new RegExp(newValue) }).getByRole("button", { name: "Rename" }).click();
      await expect(page.getByText("Renomear " + newValue + " para:")).toBeVisible();
      await page.getByLabel("New name").fill(nameTyped);
      const [renome] = await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url());
          return url.pathname === "/api/v1/tags/vocabulario" && response.request().method() === "POST";
        }),
        page.getByRole("button", { name: "Confirm" }).click(),
      ]);
      expect(renome.status()).toBe(200);
      await expect(page.getByRole("row", { name: new RegExp(nameTyped) })).toBeVisible();
      await capture(page, "3507-01-nome-de-exibicao-com-caixa");

      await page.goto("/app/contacts");
      await page.getByPlaceholder("Search by name, email, or phone…").fill("Tagueado " + SUFFIX);
      const contact = (number: number) => page.getByRole("row", { name: new RegExp("Tagueado " + SUFFIX + " " + number + "\\b") });
      for (const number of [1, 2, 3]) await expect(contact(number)).toBeVisible();
      await page.getByRole("button", { name: "Tag: all", exact: true }).click();
      const [filter] = await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url());
          return url.pathname === "/api/v1/contacts" && url.searchParams.getAll("tag").includes(newValue) && response.request().method() === "GET";
        }),
        page.getByRole("menuitemcheckbox", { name: newValue, exact: true }).click(),
      ]);
      expect(filter.status()).toBe(200);
      await page.keyboard.press("Escape");
      await expect(contact(1)).toBeVisible();
      await expect(contact(2)).toBeVisible();
      await expect(contact(3)).toHaveCount(0);
      await capture(page, "3507-02-filtro-real-preserva-os-contatos");

      const restoration = await page.request.post("/api/v1/tags/vocabulario", {
        data: { acao: "renomear", tag: nameTyped, destino: newValue },
        timeout: 5_000,
      });
      expect(restoration.status()).toBe(200);
      const deadlineOfSnapshot = AbortSignal.timeout(5_000);
      const [afterContacts, afterRule] = await Promise.all([
        admin.from("contacts").select("id, tags").eq("organization_id", c.org_id)
          .in("id", contacts).abortSignal(deadlineOfSnapshot),
        admin.from("automation_rules").select("actions").eq("organization_id", c.org_id)
          .eq("id", ruleId).abortSignal(deadlineOfSnapshot).single(),
      ]);
      expect(afterContacts.error).toBeNull();
      expect(afterRule.error).toBeNull();
      expect(afterContacts.data?.sort((a, b) => a.id.localeCompare(b.id)))
        .toEqual([...(cts ?? [])].sort((a, b) => a.id.localeCompare(b.id)));
      expect(afterRule.data?.actions).toEqual(rule?.actions);
    }, { timeout: 30_000 });
    recordQaEvidence("#3507 etapa adicional ms=" + Math.ceil(performance.now() - startOfCheckOfBox));
  });

  test("joining two labels does not cause the label to be repeated (J24.2)", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await page.goto("/app/settings/tags");
    const row = page.getByRole("row", { name: new RegExp(TAG_C) });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole("button", { name: "Merge" }).click();
    await expect(page.getByText(`Juntar ${TAG_C} em outra etiqueta existente:`)).toBeVisible();

    const destination = page.getByLabel("Target tag");
    const options = await page.locator("#destinos-da-juncao option").evaluateAll((os) =>
      os.map((o) => (o as HTMLOptionElement).value),
    );
    recordQaEvidence(`#955 juntar · sugestões de destino = ${JSON.stringify(options)}`);
    const target = `${TAG}-renomeada`;
    await destination.fill(target);
    await capture(page, "955-05-juntar-formulario");
    const response = page.waitForResponse(
      (r) => r.url().includes("/api/v1/tags/vocabulario") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Confirm" }).click();
    const r = await response;
    recordQaEvidence(`#955 juntar · POST = ${r.status()} · ${await r.text()}`);
    expect(r.status()).toBe(200);

    const { data: cts } = await admin.from("contacts").select("id, tags").in("id", contacts);
    recordQaEvidence(`#955 juntar · contatos = ${JSON.stringify(cts)}`);
    for (const ct of (cts ?? []) as { tags: string[] }[]) {
      const repeated = ct.tags.filter((t) => t === target);
      expect(repeated.length, `a etiqueta ${target} não pode aparecer 2x na mesma linha`).toBeLessThanOrEqual(1);
    }
    await capture(page, "955-06-juntadas");
  });

  test("delete warns how many rules continue to quote the tag (J24.4)", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await page.goto("/app/settings/tags");
    const target = `${TAG}-renomeada`;
    const row = page.getByRole("row", { name: new RegExp(target) });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByRole("button", { name: "Delete" }).click();

    const panel = page.locator("form").filter({ hasText: "Delete" }).first();
    const text = await page.locator("body").innerText();
    recordQaEvidence(`#955 excluir · aviso na tela = ${JSON.stringify(text.slice(text.indexOf("Excluir " + target), text.indexOf("Excluir " + target) + 400))}`);
    await expect(page.getByText("Attention:")).toBeVisible();
    await expect(page.getByText(/regra\(s\) de agente continuam citando esta etiqueta/)).toBeVisible();
    await capture(page, "955-07-excluir-aviso-de-regras");

    const response = page.waitForResponse(
      (r) => r.url().includes("/api/v1/tags/vocabulario") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Confirm" }).click();
    const r = await response;
    recordQaEvidence(`#955 excluir · POST = ${r.status()}`);
    expect(r.status()).toBe(200);
    const { data: rule } = await admin
      .from("automation_rules")
      .select("id, actions")
      .eq("id", ruleId)
      .single();
    recordQaEvidence(`#955 excluir · a REGRA continua = ${JSON.stringify(rule)}`);
    expect(rule, "excluir a etiqueta NÃO apaga a regra").toBeTruthy();
    await capture(page, "955-08-excluida");
  });

  test("who is a viewer and who is an agent DOES NOT reach the screen", async ({ page }) => {
    for (const role of ["viewer", "agent"] as const) {
      await page.context().clearCookies();
      await login(page, c.users[role]!.email, c.password);
      await page.goto("/app/settings/tags");
      await page.waitForLoadState("networkidle").catch(() => {});
      const url = page.url();
      recordQaEvidence(`#955 J24.5 · ${role} em /app/settings/tags → ${url}`);
      expect(url, `${role} não pode ficar na tela de Tags`).toContain("/403");
      await capture(page, `955-09-${role}-recusado`);
      await page.goto("/app/settings");
      const link = page.locator('a[href="/app/settings/tags"]');
      recordQaEvidence(`#955 J24.5 · ${role} vê a porta em Configurações = ${await link.count()}`);
    }
  });
});

test.describe("Lot 12 — #941 archived radar without funnel and #907 the chosen name", () => {
  test.describe.configure({ timeout: 420_000 });

  const S = `${Date.now()}`.slice(-6);
  let cc: Creds;
  let activeId = "";
  let archivedId = "";
  let contactEditedId = "";

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    cc = creds();
    const old = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();

    contactEditedId = await insertQaRecord("contacts", {
      organization_id: cc.org_id,
      display_name: `Ze do Pix ${S}`,
      name: `Maria Escolhida ${S}`,
      phone_number: "+5511966554433",
    });

    for (const [label, archived] of [
      ["Active", false],
      ["Archived", true],
    ] as [string, boolean][]) {
      const pid = await insertQaRecord("crm_pipelines", {
        organization_id: cc.org_id,
        name: `Radar ${label} ${S}`,
        slug: `radar-${label.toLowerCase()}-${S}`,
        is_archived: archived,
      });
      if (archived) archivedId = pid;
      else activeId = pid;
      const eid = await insertQaRecord("crm_stages", {
        organization_id: cc.org_id,
        pipeline_id: pid,
        name: "Open",
        slug: `aberto-${label.toLowerCase()}-${S}`,
        position: 1000,
      });
      await insertQaRecord("crm_leads", {
        organization_id: cc.org_id,
        pipeline_id: pid,
        stage_id: eid,
        contact_id: contactEditedId,
        title: `Risco ${label} ${S}`,
        position_in_stage: 1000,
        source: "manual",
        last_activity_at: old,
      });
    }
  });

  test.afterAll(async () => {
    test.setTimeout(420_000);
    for (const p of [activeId, archivedId]) {
      if (!p) continue;
      await admin.from("crm_lead_activities").delete().eq("pipeline_id", p);
      await admin.from("crm_leads").delete().eq("pipeline_id", p);
      await admin.from("crm_stages").delete().eq("pipeline_id", p);
      await admin.from("crm_pipelines").delete().eq("id", p);
    }
    if (contactEditedId) await admin.from("contacts").delete().eq("id", contactEditedId);
  });

  test("the radar shows the lead from the active funnel and NOT the one from the archived one, with the chosen name", async ({
    page,
  }) => {
    await login(page, cc.users.manager!.email, cc.password);
    await page.goto("/app/radar");
    await expect(page.getByRole("heading", { name: "Risk radar" })).toBeVisible({ timeout: 60_000 });
    await page.waitForLoadState("networkidle").catch(() => {});

    const body = await page.locator("main").innerText();
    recordQaEvidence(`#941 · radar contém "Risco Ativo ${S}" = ${body.includes(`Risco Ativo ${S}`)}`);
    recordQaEvidence(`#941 · radar contém "Risco Arquivado ${S}" = ${body.includes(`Risco Arquivado ${S}`)}`);
    expect(body).toContain(`Risco Ativo ${S}`);
    expect(body, "lead de funil ARQUIVADO não entra no radar").not.toContain(`Risco Arquivado ${S}`);

    recordQaEvidence(`#907 radar · "Maria Escolhida" presente = ${body.includes(`Maria Escolhida ${S}`)} · "Ze do Pix" presente = ${body.includes(`Ze do Pix ${S}`)}`);
    expect(body).toContain(`Maria Escolhida ${S}`);
    expect(body, "o nome do perfil do WhatsApp não pode vencer o escolhido").not.toContain(`Ze do Pix ${S}`);
    await capture(page, "941-10-radar-sem-funil-arquivado");

    const pageLocal = await pageOverflow(page);
    recordQaEvidence(`#941 · radar 1440px: scrollWidth=${pageLocal.scrollWidth} clientWidth=${pageLocal.clientWidth}`);
  });
});
