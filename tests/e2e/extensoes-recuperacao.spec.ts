import { mkdir, rm, writeFile } from "node:fs/promises";

import { expect as expectBase, test, type Page, type TestInfo } from "./helpers/test";

import {
  criarAtoresDasExtensoes,
  criarCatalogoDeExtensoes,
  type AtoresDasExtensoes,
  type CatalogoDeExtensoes,
} from "./fixtures/catalogo-extensoes";
import {
  iniciarCatalogoInterrompido,
  type CatalogoInterrompido,
} from "./fixtures/catalogo-interrompido";

const expect = expectBase.configure({ timeout: 20_000 });

const EVIDENCE = "evidence/extensoes-integracao/e2e/recuperacao";
const CAPTURES = [
  "recuperacao-dark.png",
  "recuperacao-es-fallback.png",
  "recuperacao-cancelada.png",
  "recuperacao-interrompida.png",
] as const;

test.use({ trace: "on" });

let atores: AtoresDasExtensoes | undefined;
let catalog: CatalogoDeExtensoes | undefined;
let receiver: CatalogoInterrompido | undefined;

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
  await expect(page).toHaveURL(/\/app\/inbox(?:[?#]|$)/);
}

async function withoutOverflowHorizontal(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    ),
  ).toBe(true);
}

async function capturar(page: Page, testInfo: TestInfo, name: (typeof CAPTURES)[number]) {
  const path = `${EVIDENCE}/${name}`;
  await withoutOverflowHorizontal(page);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name.replace(/\.png$/, ""), { path, contentType: "image/png" });
}

async function countFacilities(name: string): Promise<number> {
  const { count, error } = await atores!.db
    .from("extension_installations")
    .select("id", { count: "exact", head: true })
    .eq("publisher", catalog!.pacote.publisher)
    .eq("name", name);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  await mkdir(EVIDENCE, { recursive: true });
  await Promise.all(CAPTURES.map((name) => rm(`${EVIDENCE}/${name}`, { force: true })));
  atores = await criarAtoresDasExtensoes();
  catalog = await criarCatalogoDeExtensoes(atores.db, EVIDENCE);
});

test.afterAll(async () => {
  await receiver?.encerrar();
  await catalog?.limpar();
  await atores?.limpar();
});

test("recovers real HTTP staging and keeps theme, language and fallback readable", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const observe = (target: Page, label: string) => {
    target.on("pageerror", (error) => pageErrors.push(`${label}: ${error.message}`));
    target.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(`${label}: ${message.text()}`);
    });
  };
  observe(page, "gestão principal");

  let catalogId = "";
  let receiptCancelado = "";
  let receiptInterrupted = "";

  await test.step("supports real catalog and registers dark theme and fallback in Spanish", async () => {
    await login(page, atores!.usuarios.owner.email, atores!.senha);
    await page.goto("/app/extensions");
    await switchOrganization(page, atores!.organizacaoA);
    await page.goto("/app/extensions");
    await expect(page.getByTestId("extension-catalog-admission")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("extension-catalog-file").setInputFiles(catalog!.catalogo);
    await page.getByTestId("extension-catalog-submit").click();
    await expect(page.getByText("Catalog admitted and available for installation.")).toBeVisible();
    await page.getByRole("tab", { name: "Catalog", exact: true }).click();
    await expect(
      page.getByTestId(
        `extension-install-${catalog!.pacote.publisher}-${catalog!.pacote.name}-${catalog!.pacote.version}`,
      ),
    ).toBeVisible();

    const { data: date, error } = await atores!.db
      .from("extension_catalogs")
      .select("id")
      .eq("origin", catalog!.origem)
      .single();
    if (error) throw new Error(error.message);
    catalogId = date.id as string;

    const theme = page.getByRole("button", { name: /^Tema:/ });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if ((await theme.getAttribute("aria-label"))?.includes("Tema: dark")) break;
      await theme.click();
    }
    await expect(theme).toHaveAttribute("aria-label", /Tema: dark/);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await capturar(page, testInfo, "recuperacao-dark.png");

    await page.getByTestId("seletor-de-idioma").click();
    const reloadEs = page.waitForEvent("load");
    await page.getByTestId("idioma-es").click();
    await reloadEs;
    await expect(page.getByTestId("seletor-de-idioma")).toHaveText("ES");
    await expect(page.getByRole("heading", { name: "Extensiones", exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Catalog", exact: true }).click();
    await expect(page.getByText("Texto disponible en portugués.").first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Instalar versión revisada", exact: true }).first(),
    ).toBeVisible();
    await capturar(page, testInfo, "recuperacao-es-fallback.png");

    await page.getByTestId("seletor-de-idioma").click();
    const reloadPt = page.waitForEvent("load");
    await page.getByTestId("idioma-pt-BR").click();
    await reloadPt;
    await expect(page.getByTestId("seletor-de-idioma")).toHaveText("PT");
    await expect(page.getByRole("heading", { name: "Extensions", exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Catalog", exact: true }).click();
  });

  await test.step("cancel in another tab while the download remains open", async () => {
    await catalog!.desligar();
    receiver = await iniciarCatalogoInterrompido(catalog!);

    const order = page.waitForRequest(
      (request) =>
        request.method() === "POST" && request.url().endsWith("/api/v1/extensions/install"),
    );
    const responseOfInstallation = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/api/v1/extensions/install"),
    );
    await page
      .getByTestId(
        `extension-install-${catalog!.pacote.publisher}-${catalog!.pacote.name}-${catalog!.pacote.version}`,
      )
      .click();
    receiptCancelado = (await order).headers()["idempotency-key"] ?? "";
    expect(receiptCancelado).toMatch(/^[0-9a-f-]{36}$/);
    await receiver!.esperarDownloadPausado();
    expect(receiver!.downloadPausadoContinuaAberto()).toBe(true);
    await expect(page.getByTestId(`extension-local-receipt-${receiptCancelado}`)).toBeVisible();

    await expect
      .poll(async () => {
        const { data: date } = await atores!.db
          .from("extension_operations")
          .select("status")
          .eq("id", receiptCancelado)
          .maybeSingle();
        return date?.status;
      })
      .toBe("preparing");

    const tabCancellation = await page.context().newPage();
    observe(tabCancellation, "cancelamento em outra aba");
    await tabCancellation.goto("/app/extensions");
    const operation = tabCancellation.getByTestId(`extension-operation-${receiptCancelado}`);
    await expect(operation).toContainText("Preparando", { timeout: 30_000 });
    const responseOfCancellation = tabCancellation.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`/api/v1/extensions/operations/${receiptCancelado}/cancel`),
    );
    await tabCancellation.getByTestId(`extension-operation-cancel-${receiptCancelado}`).click();
    const canceled = await responseOfCancellation;
    expect(canceled.status()).toBe(200);
    expect((await canceled.json()) as unknown).toMatchObject({
      data: { id: receiptCancelado, status: "cancelled" },
    });
    expect(receiver!.downloadPausadoContinuaAberto()).toBe(true);
    expect(receiver!.estatisticas().downloadPausadoFinalizado).toBe(false);
    await expect(operation).toContainText("Canceled");
    await expect(
      tabCancellation.getByText("Preparation canceled. This request won't install the extension."),
    ).toBeVisible();

    receiver!.liberarDownloadPausado();
    const conclusionTardia = await responseOfInstallation;
    expect(conclusionTardia.status()).toBe(200);
    expect((await conclusionTardia.json()) as unknown).toMatchObject({
      data: { id: receiptCancelado, status: "cancelled", installation_id: null },
    });
    await expect(page.getByTestId(`extension-local-receipt-${receiptCancelado}`)).toHaveCount(0);
    await expect.poll(() => countFacilities(catalog!.pacote.name)).toBe(0);
    await capturar(tabCancellation, testInfo, "recuperacao-cancelada.png");
    await tabCancellation.close();
  });

  await test.step("interrupted socket visibly fails and offers a retry", async () => {
    const order = page.waitForRequest(
      (request) =>
        request.method() === "POST" && request.url().endsWith("/api/v1/extensions/install"),
    );
    const responseOfInstallation = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/api/v1/extensions/install"),
    );
    await page
      .getByTestId(
        `extension-install-${catalog!.pacote.publisher}-${catalog!.pacoteAlterado.name}-${catalog!.pacote.version}`,
      )
      .click();
    receiptInterrupted = (await order).headers()["idempotency-key"] ?? "";
    expect(receiptInterrupted).toMatch(/^[0-9a-f-]{36}$/);
    await receiver!.esperarSocketInterrompido();
    const failure = await responseOfInstallation;
    expect(failure.status()).toBe(200);
    expect((await failure.json()) as unknown).toMatchObject({
      data: {
        id: receiptInterrupted,
        status: "failed",
        installation_id: null,
        error_code: "extension_download_failed",
      },
    });

    const operation = page.getByTestId(`extension-operation-${receiptInterrupted}`);
    await expect(operation).toContainText("Failed", { timeout: 30_000 });
    await expect(operation).toContainText("We couldn't download the extension package.");
    await expect(operation).toContainText("tente a instalação novamente");
    await expect(page.getByTestId(`extension-local-receipt-${receiptInterrupted}`)).toHaveCount(0);
    await expect(
      page.getByTestId(
        `extension-install-${catalog!.pacote.publisher}-${catalog!.pacoteAlterado.name}-${catalog!.pacote.version}`,
      ),
    ).toBeEnabled();
    await expect.poll(() => countFacilities(catalog!.pacoteAlterado.name)).toBe(0);
    expect(receiver!.estatisticas()).toMatchObject({
      downloadPausadoFinalizado: true,
      socketsInterrompidos: 1,
    });
    expect(receiver!.estatisticas().bytesInterrompidosEnviados).toBeGreaterThan(0);
    await capturar(page, testInfo, "recuperacao-interrompida.png");
  });

  const { data: operations, error: errorOperations } = await atores!.db
    .from("extension_operations")
    .select("id,status,error_code,installation_id")
    .in("id", [receiptCancelado, receiptInterrupted])
    .order("id");
  if (errorOperations) throw new Error(errorOperations.message);
  expect(operations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: receiptCancelado,
        status: "cancelled",
        installation_id: null,
      }),
      expect.objectContaining({
        id: receiptInterrupted,
        status: "failed",
        error_code: "extension_download_failed",
        installation_id: null,
      }),
    ]),
  );
  const recoveryEvidence = `${EVIDENCE}/recovery-http.json`;
  await writeFile(
    recoveryEvidence,
    `${JSON.stringify(
      {
        catalog_id: catalogId,
        cancelled_receipt: receiptCancelado,
        interrupted_receipt: receiptInterrupted,
        receiver: receiver!.estatisticas(),
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  await testInfo.attach("recovery-http", {
    path: recoveryEvidence,
    contentType: "application/json",
  });
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
