import { mkdir } from "node:fs/promises";

import { esperarARevelacaoNasCargas, expect as expectBase, test, type BrowserContext, type Page } from "./helpers/test";

import {
  criarAtoresDasExtensoes,
  criarCatalogoDeVersoes,
  type AtoresDasExtensoes,
  type CatalogoDeVersoes,
} from "./fixtures/catalogo-extensoes";

const expect = expectBase.configure({ timeout: 20_000 });

const EVIDENCE = "evidence/extensoes/versao";

test.use({ trace: "on" });
test.describe.configure({ timeout: 480_000 });

let atores: AtoresDasExtensoes | undefined;
let catalog: CatalogoDeVersoes | undefined;
const contextsExtras: BrowserContext[] = [];

async function recordNotices(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.defineProperty(window, "__avisosVistos", { value: seen });
    new MutationObserver(() => {
      for (const notice of document.querySelectorAll("[data-sonner-toast]")) {
        const text = notice.textContent ?? "";
        if (text && !seen.includes(text)) seen.push(text);
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
}

async function waitNotice(page: Page, text: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (window as unknown as { __avisosVistos?: string[] }).__avisosVistos?.join("\n") ?? "",
        ),
      { timeout: 30_000 },
    )
    .toContain(text);
}

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

async function switchOrganization(page: Page, organizationId: string): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByTestId("tenant-switcher").click();
  const item = page.getByTestId(`tenant-switcher-item-${organizationId}`);
  if ((await item.getByText("✓", { exact: true }).count()) > 0) {
    await page.keyboard.press("Escape");
    return;
  }
  const newDocument = page.waitForEvent("load", { timeout: 60_000 });
  await item.click({ noWaitAfter: true });
  await newDocument;
}

async function waitManagement(page: Page): Promise<void> {
  const tabs = page.getByRole("tablist", { name: "Extension sections" });
  const indisponivel = page.getByTestId("extensions-unavailable");
  for (let attempt = 0; attempt <= 3; attempt += 1) {
    await expect(tabs.or(indisponivel)).toBeVisible({ timeout: 60_000 });
    if (await tabs.isVisible()) return;
    if (attempt === 3) break;
    test.info().annotations.push({
      type: "recarga-pela-tela",
      description: `a gestão não carregou (tentativa ${attempt + 1}): ${await indisponivel.innerText()}`,
    });
    await indisponivel.getByRole("button", { name: "Try again" }).click();
  }
  throw new Error("A gestão de extensões não carregou depois de três tentativas pela tela.");
}

async function management(page: Page, tab: "Installed" | "Catalog"): Promise<void> {
  await page.goto("/app/extensions");
  await expect(page.getByTestId("extensions-manager")).toBeVisible({ timeout: 30_000 });
  await waitManagement(page);
  await page.getByRole("tab", { name: tab }).click();
}

async function installation(): Promise<{
  id: string;
  version: string;
  revision: number;
  previous_artifact_id: string | null;
  removed_at: string | null;
}> {
  const { data: date, error } = await atores!.db
    .from("extension_installations")
    .select("id,version,revision,previous_artifact_id,removed_at")
    .eq("publisher", catalog!.publisher)
    .eq("name", catalog!.name)
    .single();
  if (error) throw new Error(error.message);
  return date as Awaited<ReturnType<typeof installation>>;
}

async function bond(organizationId: string, installationId: string) {
  const { data: date, error } = await atores!.db
    .from("organization_extensions")
    .select("enabled,revision,configuration,deactivated_by_removal_at")
    .eq("organization_id", organizationId)
    .eq("installation_id", installationId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return date;
}

function buttonOfCatalog(page: Page, version: string) {
  return page.getByTestId(`extension-install-${catalog!.publisher}-${catalog!.name}-${version}`);
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  await mkdir(EVIDENCE, { recursive: true });
  atores = await criarAtoresDasExtensoes();
  catalog = await criarCatalogoDeVersoes(atores.db, EVIDENCE);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  for (const context of contextsExtras) await context.close();
  await catalog?.limpar();
  await atores?.limpar();
});

test("updates, undoes with the catalog offline, removes and reinstalls without deciding on the organization", async ({
  page,
  browser,
}) => {
  test.setTimeout(480_000);
  let installationId = "";

  await recordNotices(page);

  await test.step("supports the catalog with both versions and installs 1.0.0", async () => {
    await login(page, atores!.usuarios.owner.email, atores!.senha);
    await page.goto("/app/extensions");
    await switchOrganization(page, atores!.organizacaoA);
    await page.goto("/app/extensions");
    await waitManagement(page);
    await expect(page.getByTestId("extension-catalog-admission")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("extension-catalog-file").setInputFiles(catalog!.catalogo);
    await page.getByTestId("extension-catalog-submit").click();
    await waitNotice(page, "Catalog admitted and available for installation.");
    await page.getByRole("tab", { name: "Catalog" }).click();

    await expect(buttonOfCatalog(page, "1.0.0")).toHaveText("Install reviewed version");
    await buttonOfCatalog(page, "1.0.0").click();
    await waitNotice(page, "Extension installed. Now an organization administrator can activate it.");
    const row = await installation();
    installationId = row.id;
    expect(row).toMatchObject({ version: "1.0.0", revision: 1, previous_artifact_id: null });
    await expect(buttonOfCatalog(page, "1.1.0")).toHaveText("Atualizar para 1.1.0");
  });

  await test.step("active in A; B does not activate", async () => {
    await page.getByRole("tab", { name: "Installed" }).click();
    const card = page.getByTestId(`extension-installed-${installationId}`);
    await card.getByRole("switch", { name: "Active in the CRM" }).click();
    await page.getByTestId(`extension-save-${installationId}`).click();
    await expect(card.getByText("Configuration saved.")).toBeVisible();
    expect(await bond(atores!.organizacaoA, installationId)).toMatchObject({
      enabled: true,
      revision: 1,
    });
    expect(await bond(atores!.organizacaoB, installationId)).toBeNull();
    await expect(page.getByTestId(`extension-active-count-${installationId}`)).toHaveText(
      "1 organization has this extension active.",
    );
  });

  await test.step("updates to 1.1.0: A remains active and sees the new card", async () => {
    await management(page, "Catalog");
    await buttonOfCatalog(page, "1.1.0").click();
    const dialog = page.getByTestId(
      `extension-install-dialog-${catalog!.publisher}-${catalog!.name}-1.1.0`,
    );
    await expect(dialog).toContainText(
      "1 organization has this extension active and will keep it active, with today's configuration.",
    );
    await page.screenshot({ path: `${EVIDENCE}/1-confirmar-atualizacao.png` });
    await page
      .getByTestId(`extension-install-confirm-${catalog!.publisher}-${catalog!.name}-1.1.0`)
      .click();
    await waitNotice(page, "Extension updated. The organizations that were using it keep it active.");

    const row = await installation();
    expect(row).toMatchObject({ id: installationId, version: "1.1.0", revision: 2 });
    expect(row.previous_artifact_id).not.toBeNull();
    expect(await bond(atores!.organizacaoA, installationId)).toMatchObject({
      enabled: true,
      revision: 1,
    });
    expect(await bond(atores!.organizacaoB, installationId)).toBeNull();
    await expect(
      page
        .locator('[data-testid^="extension-operation-"]')
        .filter({ hasText: `${catalog!.publisher}/${catalog!.name} 1.0.0 → 1.1.0` })
        .first(),
    ).toContainText("Update");

    await page.goto(`/app/extensions/${installationId}`);
    await expect(page.getByTestId(`extension-guide-card-${catalog!.cardNovo.id}`)).toContainText(
      catalog!.cardNovo.titulo,
    );
    await expect(page.getByTestId(`extension-guide-card-${catalog!.cardEstavel.id}`)).toBeVisible();
    await expect(page.getByText("v1.1.0")).toBeVisible();
    await page.screenshot({ path: `${EVIDENCE}/2-guia-na-1.1.0.png`, fullPage: true });
  });

  await test.step("undo with the catalog turned off; an old tab receives the warning and does not change again", async () => {
    const context = await browser.newContext();
    context.on("page", esperarARevelacaoNasCargas);
    contextsExtras.push(context);
    const old = await context.newPage();
    await recordNotices(old);
    await login(old, atores!.usuarios.owner.email, atores!.senha);
    await management(old, "Installed");
    await expect(old.getByTestId(`extension-revert-${installationId}`)).toHaveText(
      "Desfazer a última troca (volta para 1.0.0)",
    );

    await catalog!.desligar();
    expect(catalog!.estaLigado()).toBe(false);

    await management(page, "Installed");
    await page.getByTestId(`extension-revert-${installationId}`).click();
    const dialog = page.getByTestId(`extension-revert-dialog-${installationId}`);
    await expect(dialog).toContainText(`Voltar ${catalog!.title} para a versão 1.0.0?`);
    await expect(dialog).toContainText("1 organization has this extension active.");
    await page.getByTestId(`extension-revert-confirm-${installationId}`).click();
    await waitNotice(page, "Troca desfeita: a versão 1.0.0 voltou a valer em todas as organizações.");
    expect(await installation()).toMatchObject({ version: "1.0.0", revision: 3 });

    await expect(old.getByTestId(`extension-revert-${installationId}`)).toHaveText(
      "Desfazer a última troca (volta para 1.0.0)",
    );
    await old.getByTestId(`extension-revert-${installationId}`).click();
    await old.getByTestId(`extension-revert-confirm-${installationId}`).click();
    await waitNotice(old, "The extension changed in another session. We reloaded the current state; review it before repeating.");
    await expect(old.getByTestId(`extension-revert-${installationId}`)).toHaveText(
      "Desfazer a última troca (volta para 1.1.0)",
    );
    await old.screenshot({ path: `${EVIDENCE}/3-aba-antiga-recusada.png`, fullPage: true });
    contextsExtras.splice(contextsExtras.indexOf(context), 1);
    await context.close();
    await page.bringToFront();
    expect(await installation()).toMatchObject({ version: "1.0.0", revision: 3 });
  });

  await test.step("remove: guide opened on A says it was removed, and A's audit records", async () => {
    const guideOpen = await page.context().newPage();
    await guideOpen.goto(`/app/extensions/${installationId}`);
    await expect(guideOpen.getByTestId("extension-guide")).toBeVisible({ timeout: 30_000 });

    await page.bringToFront();
    await management(page, "Installed");
    await page.getByTestId(`extension-remove-${installationId}`).click();
    await expect(page.getByTestId(`extension-remove-dialog-${installationId}`)).toContainText(
      "1 organization with it active stops seeing the guides now; its configuration stays saved.",
    );
    await page.screenshot({ path: `${EVIDENCE}/4-confirmar-remocao.png` });
    await page.getByTestId(`extension-remove-confirm-${installationId}`).click();
    await waitNotice(page, "Extension removed from all organizations.");

    expect((await installation()).removed_at).not.toBeNull();
    const disabled = await bond(atores!.organizacaoA, installationId);
    expect(disabled).toMatchObject({ enabled: false, revision: 2 });
    expect(disabled?.deactivated_by_removal_at).not.toBeNull();

    await guideOpen.bringToFront();
    await guideOpen.reload();
    await expect(
      guideOpen.getByText(
        "The installation owner removed this extension from all organizations.",
      ),
    ).toBeVisible();
    await expect(guideOpen.getByText(/desativada nesta organização/)).toHaveCount(0);
    await expect(guideOpen.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await guideOpen.screenshot({ path: `${EVIDENCE}/5-guia-removido.png`, fullPage: true });
    await guideOpen.close();
    await page.bringToFront();

    await management(page, "Installed");
    await expect(page.getByTestId(`extension-removed-${installationId}`)).toContainText(
      "O responsável pela instalação removeu esta extensão em",
    );

    const { data: rows, error } = await atores!.db
      .from("api_audit_log")
      .select("action,metadata")
      .eq("organization_id", atores!.organizacaoA)
      .eq("action", "extension.deactivated_by_removal");
    if (error) throw new Error(error.message);
    expect(rows).toEqual([
      expect.objectContaining({
        metadata: expect.objectContaining({ reason: "installation_removed" }),
      }),
    ]);
    await page.goto("/app/audit");
    await expect(page.getByText("extension.deactivated_by_removal").first()).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: `${EVIDENCE}/6-auditoria-da-organizacao.png`, fullPage: true });
  });

  await test.step("reconnect the catalog and reinstall: A needs to activate again", async () => {
    await catalog!.religar();
    await management(page, "Catalog");
    await expect(buttonOfCatalog(page, "1.0.0")).toHaveText("Reinstalar versão 1.0.0");
    await buttonOfCatalog(page, "1.0.0").click();
    await expect(
      page.getByTestId(`extension-install-dialog-${catalog!.publisher}-${catalog!.name}-1.0.0`),
    ).toContainText(
      "1 organization was using it and won't see it again on its own: its administrator needs to activate it again.",
    );
    await page
      .getByTestId(`extension-install-confirm-${catalog!.publisher}-${catalog!.name}-1.0.0`)
      .click();
    await waitNotice(page, "Extension reinstalled. Each organization needs to activate it again.");
    expect(await installation()).toMatchObject({
      id: installationId,
      version: "1.0.0",
      revision: 5,
      removed_at: null,
      previous_artifact_id: null,
    });

    await page.getByRole("tab", { name: "Installed" }).click();
    const notice = page.getByTestId(`extension-reactivate-${installationId}`);
    await expect(notice).toContainText("Estava ativa até ser removida da instalação em");
    await expect(notice).toContainText("Ative de novo para voltar a mostrar os guias.");
    await page.screenshot({ path: `${EVIDENCE}/7-reinstalada-por-ativar.png`, fullPage: true });

    const card = page.getByTestId(`extension-installed-${installationId}`);
    await card.getByRole("switch", { name: "Active in the CRM" }).click();
    await page.getByTestId(`extension-save-${installationId}`).click();
    await expect(page.getByText("Configuration saved.")).toBeVisible();
    const reactivated = await bond(atores!.organizacaoA, installationId);
    expect(reactivated).toMatchObject({ enabled: true, deactivated_by_removal_at: null });
    await expect(page.getByTestId(`extension-reactivate-${installationId}`)).toHaveCount(0);
  });

  await test.step("an update that fails to download leaves a failed receipt and does not lock the system", async () => {
    await catalog!.desligar();
    await management(page, "Catalog");
    await buttonOfCatalog(page, "1.1.0").click();
    await page
      .getByTestId(`extension-install-confirm-${catalog!.publisher}-${catalog!.name}-1.1.0`)
      .click();

    const receipt = page
      .locator('[data-testid^="extension-operation-"]')
      .filter({ hasText: `${catalog!.publisher}/${catalog!.name}` })
      .filter({ hasText: "Update" })
      .filter({ hasText: "Failed" })
      .first();
    await expect(receipt).toBeVisible();
    await expect(receipt).toContainText(
      "The installed version stays the same. Check the admitted catalog and request the switch again.",
    );
    await page.screenshot({ path: `${EVIDENCE}/8-atualizacao-falhou.png`, fullPage: true });

    const { data: failures, error } = await atores!.db
      .from("extension_operations")
      .select("status,error_code")
      .eq("kind", "update")
      .eq("name", catalog!.name)
      .eq("status", "failed");
    if (error) throw new Error(error.message);
    expect(failures).toEqual([{ status: "failed", error_code: "extension_download_failed" }]);
    expect(await installation()).toMatchObject({ version: "1.0.0", revision: 5 });

    const { data: run, error: runError } = await atores!.db
      .from("system_update_runs")
      .insert({ requested_by: atores!.usuarios.owner.id })
      .select("id")
      .single();
    if (runError) throw new Error(runError.message);
    const { error: endError } = await atores!.db
      .from("system_update_runs")
      .update({ status: "failed", finished_at: new Date().toISOString() })
      .eq("id", run.id);
    if (endError) throw new Error(endError.message);
  });
});
