import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, rm, writeFile } from "node:fs/promises";

import {
  esperarARevelacaoNasCargas,
  expect as expectBase,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type Request,
  type Response,
} from "./helpers/test";

import {
  criarAtoresDasExtensoes,
  criarCatalogoDeExtensoes,
  type AtoresDasExtensoes,
  type CatalogoDeExtensoes,
} from "./fixtures/catalogo-extensoes";

const expect = expectBase.configure({ timeout: 20_000 });

const EVIDENCE = "evidence/extensoes-integracao/e2e";
const EXPECTED_ORGANIZATION_HEADER = "X-Expected-Organization-Id";
const SCREENSHOTS = [
  { name: "extension-install-failure", path: `${EVIDENCE}/falha.png` },
  { name: "extensions-desktop", path: `${EVIDENCE}/desktop.png` },
  { name: "extensions-mobile-390", path: `${EVIDENCE}/mobile.png` },
  { name: "extension-guide", path: `${EVIDENCE}/guia.png` },
] as const;
const BROWSER_OBSERVATIONS = `${EVIDENCE}/browser-observations.json`;

test.use({ trace: "on" });

let atores: AtoresDasExtensoes | undefined;
let catalog: CatalogoDeExtensoes | undefined;
const contextsExtras: BrowserContext[] = [];

type ObservationsBrowser = {
  pageErrors: string[];
  consoleErrors: Array<{ page: string; text: string; url: string }>;
  httpRejections: Array<{
    step: string;
    method: string;
    status: number;
    url: string;
  }>;
  networkFailures: Array<{
    step: string;
    method: string;
    errorText: string;
    url: string;
  }>;
};

let observationsCurrent: ObservationsBrowser | undefined;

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

function observeErrors(page: Page, label: string, observations: ObservationsBrowser): void {
  page.on("pageerror", (error) =>
    observations.pageErrors.push(`${label}: pageerror: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() === "error") {
      observations.consoleErrors.push({
        page: label,
        text: message.text(),
        url: message.location().url,
      });
    }
  });
}

async function recordRefusalHttp(
  observations: ObservationsBrowser,
  step: string,
  response: Response,
  status: number,
  code: string,
): Promise<void> {
  expect(response.status()).toBe(status);
  expect((await response.json()) as unknown).toMatchObject({ error: { code } });
  observations.httpRejections.push({
    step,
    method: response.request().method(),
    status,
    url: response.url(),
  });
}

function recordFailureOfRede(
  observations: ObservationsBrowser,
  step: string,
  request: Request,
): void {
  const errorText = request.failure()?.errorText ?? "";
  expect(errorText).toContain("net::ERR_FAILED");
  observations.networkFailures.push({
    step,
    method: request.method(),
    errorText,
    url: request.url(),
  });
}

function errorsOfConsoleInesperados(observations: ObservationsBrowser) {
  return observations.consoleErrors.filter((error) => {
    const isKnownHttpRejection = observations.httpRejections.some(
      (rejection) =>
        rejection.url === error.url &&
        error.text.includes("Failed to load resource") &&
        error.text.includes(String(rejection.status)),
    );
    const isKnownNetworkFailure = observations.networkFailures.some(
      (failure) =>
        failure.url === error.url &&
        error.text.includes("Failed to load resource") &&
        error.text.includes("net::ERR_FAILED"),
    );
    return !isKnownHttpRejection && !isKnownNetworkFailure;
  });
}

async function pageAutenticada(
  browser: Browser,
  email: string,
  password: string,
  label: string,
  observations: ObservationsBrowser,
): Promise<Page> {
  const context = await browser.newContext();
  context.on("page", esperarARevelacaoNasCargas);
  contextsExtras.push(context);
  const page = await context.newPage();
  observeErrors(page, label, observations);
  await login(page, email, password);
  return page;
}

async function quantityOfOperations(actorId: string): Promise<number> {
  const { count, error } = await atores!.db
    .from("extension_operations")
    .select("id", { count: "exact", head: true })
    .eq("actor_id", actorId);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function proveRoleWithoutManagement(
  browser: Browser,
  user: { id: string; email: string },
  label: string,
  installationId: string,
  catalogId: string,
  observations: ObservationsBrowser,
): Promise<void> {
  const page = await pageAutenticada(browser, user.email, atores!.senha, label, observations);
  await page.goto("/app/extensions");
  await expect(page.getByTestId("extensions-manager")).toBeVisible();
  await expect(page.getByTestId(`extension-installed-${installationId}`)).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("extension-catalog-admission")).toHaveCount(0);
  await expect(page.getByTestId(`extension-save-${installationId}`)).toHaveCount(0);
  await page.getByRole("tab", { name: "Catalog" }).click();
  await expect(
    page.getByTestId(
      `extension-catalog-${catalog!.pacote.publisher}-${catalog!.pacote.name}-${catalog!.pacote.version}`,
    ),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByTestId(
      `extension-install-${catalog!.pacote.publisher}-${catalog!.pacote.name}-${catalog!.pacote.version}`,
    ),
  ).toHaveCount(0);

  const before = await quantityOfOperations(user.id);
  const admission = await page.request.post("/api/v1/extensions/catalogs", {
    headers: {
      "content-type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    data: catalog!.pacote.bytes,
  });
  expect(admission.status()).toBe(403);
  const installation = await page.request.post("/api/v1/extensions/install", {
    headers: { "Idempotency-Key": randomUUID() },
    data: {
      catalog_id: catalogId,
      publisher: catalog!.pacote.publisher,
      name: catalog!.pacote.name,
      version: catalog!.pacote.version,
    },
  });
  expect(installation.status()).toBe(403);
  const configuration = await page.request.put(
    `/api/v1/extensions/${installationId}/configuration`,
    {
      headers: {
        "Idempotency-Key": randomUUID(),
        [EXPECTED_ORGANIZATION_HEADER]: atores!.organizacaoA,
      },
      data: {
        expected_revision: 0,
        enabled: true,
        configuration: { density: "compact", show_description: false },
      },
    },
  );
  expect(configuration.status()).toBe(403);
  expect(await quantityOfOperations(user.id)).toBe(before);
}

async function withoutOverflowHorizontal(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    ),
  ).toBe(true);
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  await mkdir(EVIDENCE, { recursive: true });
  await Promise.all(SCREENSHOTS.map((screenshot) => rm(screenshot.path, { force: true })));
  atores = await criarAtoresDasExtensoes();
  catalog = await criarCatalogoDeExtensoes(atores.db, EVIDENCE);
});

test.afterAll(async () => {
  for (const context of contextsExtras) await context.close();
  await catalog?.limpar();
  await atores?.limpar();
});

test.afterEach(async ({}, testInfo) => {
  if (!observationsCurrent) return;
  await writeFile(BROWSER_OBSERVATIONS, `${JSON.stringify(observationsCurrent, null, 2)}\n`, "utf8");
  await testInfo.attach("browser-observations", {
    path: BROWSER_OBSERVATIONS,
    contentType: "application/json",
  });
  for (const screenshot of SCREENSHOTS) {
    try {
      await access(screenshot.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    await testInfo.attach(screenshot.name, {
      path: screenshot.path,
      contentType: "image/png",
    });
  }
});

test("post-build package crosses catalog, tenants, guide and Tasks with real recovery", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const observations: ObservationsBrowser = {
    pageErrors: [],
    consoleErrors: [],
    httpRejections: [],
    networkFailures: [],
  };
  observationsCurrent = observations;
  observeErrors(page, "owner", observations);

  let catalogId = "";
  let installationId = "";
  let staleGuide: Page | undefined;
  let managerPage: Page | undefined;
  const taskTitle = `Retorno da extensão ${randomUUID().slice(0, 8)}`;

  await test.step("admits the file exported by the CLI through the UI", async () => {
    expect(catalog!.manifestoMtimeMs).toBeGreaterThan(catalog!.buildMtimeMs);
    expect(catalog!.digestCatalogo).toMatch(/^[a-f0-9]{64}$/);
    expect(catalog!.publicadoEm).toBeTruthy();
    expect(catalog!.estaLigado()).toBe(true);

    await login(page, atores!.usuarios.owner.email, atores!.senha);
    await page.goto("/app/extensions");
    await switchOrganization(page, atores!.organizacaoA);
    await page.goto("/app/extensions");
    await expect(page.getByTestId("extension-catalog-admission")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("extension-catalog-file").setInputFiles(catalog!.catalogo);
    await expect(page.getByTestId("extension-catalog-submit")).toBeVisible();
    await page.getByTestId("extension-catalog-submit").click();
    await expect(page.getByText("Catalog admitted and available for installation.")).toBeVisible();
    await page.getByRole("tab", { name: "Catalog" }).click();
    await expect(
      page.getByTestId(
        `extension-catalog-${catalog!.pacote.publisher}-${catalog!.pacote.name}-${catalog!.pacote.version}`,
      ),
    ).toBeVisible();

    const { data: date, error } = await atores!.db
      .from("extension_catalogs")
      .select("id,digest,revision,admitted_at")
      .eq("origin", catalog!.origem)
      .single();
    if (error) throw new Error(error.message);
    catalogId = date.id as string;
    expect(date.digest).toBe(catalog!.digestCatalogo);
    expect(date.revision).toBe(catalog!.revisao);
    expect(new Date(date.admitted_at as string).getTime()).toBeGreaterThanOrEqual(
      new Date(catalog!.publicadoEm).getTime(),
    );
  });

  await test.step("real HTTP refuses a packet whose body has changed", async () => {
    await page
      .getByTestId(
        `extension-install-${catalog!.pacote.publisher}-${catalog!.pacoteAlterado.name}-${catalog!.pacote.version}`,
      )
      .click();

    const operation = page
      .locator('[data-testid^="extension-operation-"]')
      .filter({ hasText: catalog!.pacoteAlterado.name });
    await expect(operation).toContainText("Failed");
    await expect(operation).toContainText(/não corresponde|integridade/i);
    await page.screenshot({ path: `${EVIDENCE}/falha.png`, fullPage: true });

    const { count, error } = await atores!.db
      .from("extension_installations")
      .select("id", { count: "exact", head: true })
      .eq("publisher", catalog!.pacote.publisher)
      .eq("name", catalog!.pacoteAlterado.name);
    if (error) throw new Error(error.message);
    expect(count).toBe(0);

    const { data: receipt, error: receiptError } = await atores!.db
      .from("extension_operations")
      .select("status,error_code,installation_id")
      .eq("publisher", catalog!.pacote.publisher)
      .eq("name", catalog!.pacoteAlterado.name)
      .single();
    if (receiptError) throw new Error(receiptError.message);
    expect(receipt).toMatchObject({
      status: "failed",
      error_code: "extension_digest_mismatch",
      installation_id: null,
    });
  });

  await test.step("unavailable storage blocks request before POST", async () => {
    const keysBefore = await page.evaluate(() =>
      Object.keys(window.localStorage).filter((key) => key.startsWith("extensions:pending:v2:")),
    );
    let postsOfPackage = 0;
    const countPost = (request: Request) => {
      if (request.method() !== "POST" || !request.url().endsWith("/api/v1/extensions/install")) {
        return;
      }
      const body = request.postDataJSON() as { name?: string };
      if (body.name === catalog!.pacote.name) postsOfPackage += 1;
    };
    page.on("request", countPost);
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Object.defineProperty(window, "__extensionsOriginalStorageSetItem", {
        configurable: true,
        value: original,
      });
      Storage.prototype.setItem = function setItemWithFailureRestrita(key, value) {
        if (key.startsWith("extensions:pending:v2:")) {
          throw new DOMException("Falha de armazenamento injetada pelo E2E", "QuotaExceededError");
        }
        return original.call(this, key, value);
      };
    });

    await page
      .getByTestId(
        `extension-install-${catalog!.pacote.publisher}-${catalog!.pacote.name}-${catalog!.pacote.version}`,
      )
      .click();
    await expect(page.getByText("Requests are blocked in this browser")).toBeVisible();
    await expect(
      page.getByText(/Este navegador não conseguiu guardar o recibo/).first(),
    ).toBeVisible();
    expect(postsOfPackage).toBe(0);
    const keysAfter = await page.evaluate(() =>
      Object.keys(window.localStorage).filter((key) => key.startsWith("extensions:pending:v2:")),
    );
    expect(keysAfter).toEqual(keysBefore);
    const { count, error } = await atores!.db
      .from("extension_operations")
      .select("id", { count: "exact", head: true })
      .eq("publisher", catalog!.pacote.publisher)
      .eq("name", catalog!.pacote.name);
    if (error) throw new Error(error.message);
    expect(count).toBe(0);

    await page.evaluate(() => {
      const target = window as typeof window & {
        __extensionsOriginalStorageSetItem?: typeof Storage.prototype.setItem;
      };
      const original = target.__extensionsOriginalStorageSetItem;
      if (!original) throw new Error("O Storage original não foi preservado.");
      Storage.prototype.setItem = original;
      delete target.__extensionsOriginalStorageSetItem;
    });
    page.off("request", countPost);
    await page.reload();
    await page.getByRole("tab", { name: "Catalog" }).click();
    await expect(
      page.getByTestId(
        `extension-install-${catalog!.pacote.publisher}-${catalog!.pacote.name}-${catalog!.pacote.version}`,
      ),
    ).toBeEnabled({ timeout: 30_000 });
  });

  await test.step("loses app response after commit and reconciles same receipt", async () => {
    type ResponseOfInstallation = {
      data?: { id?: string; status?: string; installation_id?: string };
    };
    let responseRealJson = "";
    let receiptId = "";
    let postsOfPackage = 0;
    const countPostsOfPackage = (request: Request) => {
      if (request.method() !== "POST" || !request.url().endsWith("/api/v1/extensions/install")) {
        return;
      }
      const body = request.postDataJSON() as { name?: string };
      if (body.name === catalog!.pacote.name) postsOfPackage += 1;
    };
    page.context().on("request", countPostsOfPackage);
    await page.route("**/api/v1/extensions/install", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const body = route.request().postDataJSON() as { name?: string };
      if (body.name !== catalog!.pacote.name) return route.continue();
      receiptId = route.request().headers()["idempotency-key"] ?? "";
      const committed = await route.fetch();
      expect(committed.status()).toBe(200);
      responseRealJson = JSON.stringify(await committed.json());
      await route.abort("failed");
    });

    const failureDeliveredToBrowser = page.waitForEvent("requestfailed", {
      predicate: (request) =>
        request.method() === "POST" && request.url().endsWith("/api/v1/extensions/install"),
    });
    await page
      .getByTestId(
        `extension-install-${catalog!.pacote.publisher}-${catalog!.pacote.name}-${catalog!.pacote.version}`,
      )
      .click();
    recordFailureOfRede(
      observations,
      "resposta perdida depois do commit",
      await failureDeliveredToBrowser,
    );
    await expect(page.getByText(/A conexão caiu sem confirmação/)).toBeVisible();
    await expect.poll(() => receiptId).toMatch(/^[0-9a-f-]{36}$/);
    await expect.poll(() => responseRealJson).not.toBe("");
    const responseReal = JSON.parse(responseRealJson) as ResponseOfInstallation;
    expect(responseReal?.data?.status).toBe("completed");
    expect(responseReal?.data?.id).toBe(receiptId);
    await expect(page.getByTestId(`extension-local-receipt-${receiptId}`)).toBeVisible();
    const receiptPersistido = await page.evaluate(
      ({ actorId, organizationId, id }) => {
        const key = `extensions:pending:v2:${actorId}:${organizationId}:${id}`;
        const raw = window.localStorage.getItem(key);
        return raw ? { key, value: JSON.parse(raw) as unknown } : null;
      },
      {
        actorId: atores!.usuarios.owner.id,
        organizationId: atores!.organizacaoA,
        id: receiptId,
      },
    );
    expect(receiptPersistido).toMatchObject({
      key: `extensions:pending:v2:${atores!.usuarios.owner.id}:${atores!.organizacaoA}:${receiptId}`,
      value: { id: receiptId, kind: "install" },
    });
    await page.unroute("**/api/v1/extensions/install");

    const reconciliation = await page.context().newPage();
    observeErrors(reconciliation, "reconciliação do recibo", observations);
    await reconciliation.goto("/app/extensions");
    await expect(reconciliation.getByTestId(`extension-operation-${receiptId}`)).toContainText(
      "Completed",
      { timeout: 30_000 },
    );
    await expect(reconciliation.getByTestId(`extension-local-receipt-${receiptId}`)).toHaveCount(0);
    await page.bringToFront();
    await expect(page.getByTestId(`extension-local-receipt-${receiptId}`)).toHaveCount(0);
    await expect(page.getByText(/A conexão caiu sem confirmação/)).toHaveCount(0);
    expect(postsOfPackage).toBe(1);
    page.context().off("request", countPostsOfPackage);
    await reconciliation.close();

    await expect
      .poll(async () => {
        const { count, error } = await atores!.db
          .from("extension_installations")
          .select("id", { count: "exact", head: true })
          .eq("publisher", catalog!.pacote.publisher)
          .eq("name", catalog!.pacote.name);
        if (error) throw new Error(error.message);
        return count;
      })
      .toBe(1);

    const { data: installed, error: errorInstalled } = await atores!.db
      .from("extension_installations")
      .select("id,artifact_id,installed_at")
      .eq("publisher", catalog!.pacote.publisher)
      .eq("name", catalog!.pacote.name)
      .single();
    if (errorInstalled) throw new Error(errorInstalled.message);
    installationId = installed.id as string;
    expect(responseReal?.data?.installation_id).toBe(installationId);
    expect(new Date(installed.installed_at as string).getTime()).toBeGreaterThanOrEqual(
      new Date(catalog!.publicadoEm).getTime(),
    );

    const { data: artefato, error: errorArtefato } = await atores!.db
      .from("extension_artifacts")
      .select("sha256,byte_length,document")
      .eq("id", installed.artifact_id)
      .single();
    if (errorArtefato) throw new Error(errorArtefato.message);
    expect(artefato.sha256).toBe(catalog!.pacote.digest);
    expect(Buffer.byteLength(artefato.document as string, "utf8")).toBe(
      catalog!.pacote.bytes.byteLength,
    );
    expect(
      createHash("sha256")
        .update(artefato.document as string)
        .digest("hex"),
    ).toBe(catalog!.pacote.digest);

    await page.getByRole("tab", { name: "Installed" }).click();
    await expect(page.getByTestId(`extension-installed-${installationId}`)).toBeVisible();
  });

  await test.step("Unmanaged roles do not receive controls or create POST operations", async () => {
    await proveRoleWithoutManagement(
      browser,
      atores!.usuarios.agentA,
      "agent A",
      installationId,
      catalogId,
      observations,
    );
    await proveRoleWithoutManagement(
      browser,
      atores!.usuarios.viewerA,
      "viewer A",
      installationId,
      catalogId,
      observations,
    );
  });

  await test.step("configures compact, without description, active in A and measures desktop/mobile", async () => {
    const enabled = page.getByTestId(`extension-enabled-${installationId}`);
    const description = page.getByTestId(`extension-description-${installationId}`);
    await expect(enabled).toHaveAttribute("data-state", "unchecked");
    await enabled.click();
    await page.getByTestId(`extension-density-${installationId}`).click();
    await page.getByRole("option", { name: "Compact", exact: true }).click();
    await expect(description).toHaveAttribute("data-state", "checked");
    await description.click();
    await page.getByTestId(`extension-save-${installationId}`).click();
    await expect(page.getByText("Configuration saved.", { exact: true })).toBeVisible();

    await expect
      .poll(async () => {
        const { data: date } = await atores!.db
          .from("organization_extensions")
          .select("enabled,configuration,revision")
          .eq("organization_id", atores!.organizacaoA)
          .eq("installation_id", installationId)
          .maybeSingle();
        return date;
      })
      .toMatchObject({
        enabled: true,
        configuration: { density: "compact", show_description: false },
        revision: 1,
      });

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByTestId(`extension-save-${installationId}`)).toBeVisible();
    await withoutOverflowHorizontal(page);
    await page.screenshot({ path: `${EVIDENCE}/desktop.png`, fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId(`extension-installed-${installationId}`).scrollIntoViewIfNeeded();
    await expect(page.getByTestId(`extension-enabled-${installationId}`)).toBeVisible();
    await expect(page.getByTestId(`extension-save-${installationId}`)).toBeVisible();
    await withoutOverflowHorizontal(page);
    await page.screenshot({ path: `${EVIDENCE}/mobile.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step("an old tab from A does not record in B after changing organization", async () => {
    const tabSwitch = await page.context().newPage();
    observeErrors(tabSwitch, "troca concorrente", observations);
    await tabSwitch.goto("/app/extensions");
    await expect(tabSwitch.getByTestId(`extension-installed-${installationId}`)).toBeVisible({
      timeout: 30_000,
    });
    await switchOrganization(tabSwitch, atores!.organizacaoB);

    const description = page.getByTestId(`extension-description-${installationId}`);
    await expect(description).toHaveAttribute("data-state", "unchecked");
    await description.click();
    const responsePending = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        response.url().endsWith(`/api/v1/extensions/${installationId}/configuration`),
    );
    const recargaOfContext = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        response.url().endsWith("/api/v1/extensions") &&
        response.request().headers()[EXPECTED_ORGANIZATION_HEADER.toLowerCase()] ===
          atores!.organizacaoB &&
        response.status() === 200,
    );
    await page.getByTestId(`extension-save-${installationId}`).click();
    const responseLocal = await responsePending;
    expect(responseLocal.request().headers()[EXPECTED_ORGANIZATION_HEADER.toLowerCase()]).toBe(
      atores!.organizacaoA,
    );
    await recordRefusalHttp(
      observations,
      "salvamento da aba A depois da troca para B",
      responseLocal,
      409,
      "extension_context_changed",
    );
    await recargaOfContext;

    await expect(page.getByTestId("extensions-manager")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("tenant-switcher").click();
    await expect(
      page
        .getByTestId(`tenant-switcher-item-${atores!.organizacaoB}`)
        .getByText("✓", { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");

    const { count: bindingsB, error: errorBindingsB } = await atores!.db
      .from("organization_extensions")
      .select("installation_id", { count: "exact", head: true })
      .eq("organization_id", atores!.organizacaoB)
      .eq("installation_id", installationId);
    if (errorBindingsB) throw new Error(errorBindingsB.message);
    expect(bindingsB).toBe(0);

    const { data: binding, error: errorBinding } = await atores!.db
      .from("organization_extensions")
      .select("enabled,configuration,revision")
      .eq("organization_id", atores!.organizacaoA)
      .eq("installation_id", installationId)
      .single();
    if (errorBinding) throw new Error(errorBinding.message);
    expect(binding).toMatchObject({
      enabled: true,
      configuration: { density: "compact", show_description: false },
      revision: 1,
    });

    await switchOrganization(tabSwitch, atores!.organizacaoA);
    await tabSwitch.close();
    await page.reload();
    await expect(page.getByTestId(`extension-enabled-${installationId}`)).toHaveAttribute(
      "data-state",
      "checked",
    );
    await expect(page.getByTestId(`extension-description-${installationId}`)).toHaveAttribute(
      "data-state",
      "unchecked",
    );
  });

  await test.step("B does not receive a card or direct access", async () => {
    const adminB = await pageAutenticada(
      browser,
      atores!.usuarios.adminB.email,
      atores!.senha,
      "admin B",
      observations,
    );
    await adminB.goto("/app/crm");
    await expect(
      adminB.getByTestId(`extension-contribution-${installationId}-${catalog!.pacote.cardId}`),
    ).toHaveCount(0);
    const responseLocal = await adminB.request.get(`/api/v1/extensions/${installationId}`, {
      headers: { [EXPECTED_ORGANIZATION_HEADER]: atores!.organizacaoB },
    });
    expect(responseLocal.status()).toBe(404);
    expect((await responseLocal.json()) as unknown).toMatchObject({ error: { code: "extension_inactive" } });
    const refusalOfGuideB = adminB.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        response.url().endsWith(`/api/v1/extensions/${installationId}`),
    );
    await adminB.goto(
      `/app/extensions/${installationId}?card=${encodeURIComponent(catalog!.pacote.cardId)}`,
    );
    await recordRefusalHttp(
      observations,
      "guia direto sem vínculo em B",
      await refusalOfGuideB,
      404,
      "extension_inactive",
    );
    await expect(adminB.getByTestId("extension-guide-unavailable")).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      adminB.getByRole("heading", { name: "This guide isn't available", exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(adminB.getByText(/desativada nesta organização/i)).toBeVisible();

    const { data: date, error } = await atores!.db
      .from("organization_extensions")
      .select("organization_id")
      .eq("organization_id", atores!.organizacaoB)
      .eq("installation_id", installationId);
    if (error) throw new Error(error.message);
    expect(date).toEqual([]);

    const { data: receiptOf, error: errorReceipt } = await atores!.db
      .from("extension_operations")
      .select("id")
      .eq("organization_id", atores!.organizacaoA)
      .eq("kind", "configure")
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    if (errorReceipt) throw new Error(errorReceipt.message);
    const readingCruzada = await adminB.request.get(
      `/api/v1/extensions/operations/${receiptOf.id}`,
      { headers: { [EXPECTED_ORGANIZATION_HEADER]: atores!.organizacaoB } },
    );
    expect(readingCruzada.status()).toBe(404);
    expect((await readingCruzada.json()) as unknown).toMatchObject({
      error: { code: "extension_operation_not_found" },
    });
    await adminB.goto("/app/extensions");
    await expect(adminB.getByTestId(`extension-installed-${installationId}`)).toBeVisible({
      timeout: 30_000,
    });
    await expect(adminB.getByTestId(`extension-operation-${receiptOf.id}`)).toHaveCount(0);
  });

  await test.step("down catalog does not prevent local guide and task in A", async () => {
    await catalog!.desligar();
    expect(catalog!.estaLigado()).toBe(false);
    await expect(
      fetch(`${catalog!.origem}/packages/${catalog!.pacote.digest}.json`, {
        signal: AbortSignal.timeout(2_000),
      }),
    ).rejects.toThrow();

    await page.goto("/app/crm");
    const contribution = page.getByTestId(
      `extension-contribution-${installationId}-${catalog!.pacote.cardId}`,
    );
    await expect(contribution).toBeVisible();
    await expect(contribution.getByText(catalog!.pacote.cardTitle, { exact: true })).toBeVisible();
    await expect(
      contribution.getByText(catalog!.pacote.cardDescription, { exact: true }),
    ).toHaveCount(0);
    const padding = await contribution
      .locator(":scope > div")
      .first()
      .evaluate((element) => getComputedStyle(element).paddingTop, undefined, {
        timeout: 20_000,
      });
    expect(padding).toBe("12px");
    await contribution.click();
    await expect(page.getByTestId("extension-guide")).toBeVisible();
    await expect(page.getByTestId(`extension-guide-card-${catalog!.pacote.cardId}`)).toBeVisible();
    await page.screenshot({ path: `${EVIDENCE}/guia.png`, fullPage: true });

    staleGuide = await page.context().newPage();
    observeErrors(staleGuide, "guia antigo", observations);
    await staleGuide.goto(page.url());
    await expect(staleGuide.getByTestId("extension-guide")).toBeVisible();

    const openTasks = page.getByTestId(`extension-open-${catalog!.pacote.cardId}`);
    await expect(openTasks).toBeVisible();
    await openTasks.focus();
    await expect(openTasks).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForURL("**/app/tasks");
    await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "New task", exact: true }).click();
    await page.getByLabel("What needs to be done").fill(taskTitle);
    await page.getByLabel("Details").fill(`Criada pelo guia ${catalog!.pacote.title}`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(taskTitle, { exact: true })).toBeVisible();
    const rowLocal = page.locator("div.group", {
      has: page.getByText(taskTitle, { exact: true }),
    });
    await rowLocal.getByRole("checkbox", { name: "Mark as complete" }).click();
    await expect(page.getByText(taskTitle, { exact: true })).toHaveCount(0);

    await expect
      .poll(async () => {
        const { data: date } = await atores!.db
          .from("crm_tasks")
          .select("organization_id,status")
          .eq("title", taskTitle)
          .maybeSingle();
        return date;
      })
      .toEqual({ organization_id: atores!.organizacaoA, status: "done" });
    const { count: countB, error: errorB } = await atores!.db
      .from("crm_tasks")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", atores!.organizacaoB)
      .eq("title", taskTitle);
    if (errorB) throw new Error(errorB.message);
    expect(countB).toBe(0);
  });

  await test.step("deactivation closes old URL and tab; reactivation preserves configuration", async () => {
    managerPage = await page.context().newPage();
    observeErrors(managerPage, "gestão A", observations);
    await managerPage.goto("/app/extensions");
    const enabled = managerPage.getByTestId(`extension-enabled-${installationId}`);
    await expect(enabled).toHaveAttribute("data-state", "checked");
    await enabled.click();
    await managerPage.getByTestId(`extension-save-${installationId}`).click();
    await expect(managerPage.getByText("Configuration saved.", { exact: true })).toBeVisible();

    const direct = await managerPage.request.get(`/api/v1/extensions/${installationId}`, {
      headers: { [EXPECTED_ORGANIZATION_HEADER]: atores!.organizacaoA },
    });
    expect(direct.status()).toBe(404);
    expect((await direct.json()) as unknown).toMatchObject({ error: { code: "extension_inactive" } });
    const refusalOfActionOld = staleGuide!.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`/api/v1/extensions/${installationId}/open`),
    );
    const refusalOfRevalidationOld = staleGuide!.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        response.url().endsWith(`/api/v1/extensions/${installationId}`),
    );
    await staleGuide!.getByTestId(`extension-open-${catalog!.pacote.cardId}`).click();
    await recordRefusalHttp(
      observations,
      "ação da aba antiga depois da desativação",
      await refusalOfActionOld,
      404,
      "extension_inactive",
    );
    await recordRefusalHttp(
      observations,
      "revalidação da aba antiga depois da desativação",
      await refusalOfRevalidationOld,
      404,
      "extension_inactive",
    );
    await expect(staleGuide!.getByTestId("extension-guide-unavailable")).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      staleGuide!.getByRole("heading", { name: "This guide isn't available", exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(staleGuide!.getByText(/desativada nesta organização/i)).toBeVisible();
    expect(staleGuide!.url()).toContain(`/app/extensions/${installationId}`);

    await managerPage.reload();
    await expect(managerPage.getByTestId(`extension-density-${installationId}`)).toContainText(
      "Compact",
    );
    await expect(
      managerPage.getByTestId(`extension-description-${installationId}`),
    ).toHaveAttribute("data-state", "unchecked");
    await managerPage.getByTestId(`extension-enabled-${installationId}`).click();
    await managerPage.getByTestId(`extension-save-${installationId}`).click();
    await expect(managerPage.getByText("Configuration saved.", { exact: true })).toBeVisible();

    await expect
      .poll(async () => {
        const { data: date } = await atores!.db
          .from("organization_extensions")
          .select("enabled,configuration,revision")
          .eq("organization_id", atores!.organizacaoA)
          .eq("installation_id", installationId)
          .single();
        return date;
      })
      .toMatchObject({
        enabled: true,
        configuration: { density: "compact", show_description: false },
        revision: 3,
      });
  });

  await test.step("tenant switcher switches A/B and local use continues with catalog turned off", async () => {
    expect(managerPage).toBeTruthy();
    await managerPage!.bringToFront();
    await switchOrganization(managerPage!, atores!.organizacaoB);
    await managerPage!.goto("/app/crm");
    await expect(
      managerPage!.getByTestId(
        `extension-contribution-${installationId}-${catalog!.pacote.cardId}`,
      ),
    ).toHaveCount(0);
    expect(
      (
        await managerPage!.request.get(`/api/v1/extensions/${installationId}`, {
          headers: { [EXPECTED_ORGANIZATION_HEADER]: atores!.organizacaoB },
        })
      ).status(),
    ).toBe(404);

    await switchOrganization(managerPage!, atores!.organizacaoA);
    await managerPage!.goto("/app/crm");
    await expect(
      managerPage!.getByTestId(
        `extension-contribution-${installationId}-${catalog!.pacote.cardId}`,
      ),
    ).toBeVisible();
    expect(catalog!.estaLigado()).toBe(false);
    await withoutOverflowHorizontal(managerPage!);
  });

  await test.step("audit identifies actor, organization and actions in the bank and viewer", async () => {
    const { data: auditRows, error: auditError } = await atores!.db
      .from("api_audit_log")
      .select("id,organization_id,actor_user_id,action,resource_id,metadata")
      .eq("actor_user_id", atores!.usuarios.owner.id)
      .like("action", "extension.%");
    if (auditError) throw new Error(auditError.message);
    expect(auditRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "extension.catalog_admitted",
          actor_user_id: atores!.usuarios.owner.id,
          organization_id: null,
        }),
        expect.objectContaining({
          action: "extension.installed",
          actor_user_id: atores!.usuarios.owner.id,
          organization_id: null,
          resource_id: installationId,
        }),
        expect.objectContaining({
          action: "extension.configured",
          actor_user_id: atores!.usuarios.owner.id,
          organization_id: atores!.organizacaoA,
          resource_id: installationId,
        }),
        expect.objectContaining({
          action: "extension.deactivated",
          actor_user_id: atores!.usuarios.owner.id,
          organization_id: atores!.organizacaoA,
          resource_id: installationId,
        }),
      ]),
    );
    const configuredAudit = auditRows.find(
      (row) =>
        row.action === "extension.configured" &&
        row.organization_id === atores!.organizacaoA &&
        row.resource_id === installationId,
    );
    if (!configuredAudit)
      throw new Error("A auditoria configurada pela jornada não foi encontrada.");

    const { data: organization, error: organizationError } = await atores!.db
      .from("organizations")
      .select("display_name,slug")
      .eq("id", atores!.organizacaoA)
      .single();
    if (organizationError) throw new Error(organizationError.message);

    const auditPage = await page.context().newPage();
    auditPage.setDefaultTimeout(20_000);
    observeErrors(auditPage, "visualizador de auditoria", observations);
    const [tenantsLoaded, auditLoaded] = await Promise.all([
      auditPage.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/v1/admin/tenants", { timeout: 20_000 }),
      auditPage.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/v1/admin/audit", { timeout: 20_000 }),
      auditPage.goto("/admin/audit"),
    ]);
    expect(tenantsLoaded.status()).toBe(200);
    expect(auditLoaded.status()).toBe(200);
    await expect(auditPage.getByRole("heading", { name: "Audit Log", exact: true })).toBeVisible();

    const filterTenants = auditPage.getByRole("button", { name: "Tenants", exact: true });
    await filterTenants.click();
    await expect(filterTenants).toHaveAttribute("aria-expanded", "true");
    const dialogTenants = auditPage.getByRole("dialog");
    await expect(dialogTenants).toBeVisible();
    await expect(dialogTenants.getByPlaceholder("Search...")).toBeVisible();
    await dialogTenants.getByPlaceholder("Search...").fill(organization.display_name);
    await dialogTenants
      .getByRole("button", {
        name: `${organization.display_name} (${organization.slug})`,
        exact: true,
      })
      .click();
    await auditPage.keyboard.press("Escape");
    await expect(filterTenants).toHaveAttribute("aria-expanded", "false");

    const filterActions = auditPage.getByRole("button", { name: "Actions", exact: true });
    await filterActions.click();
    await expect(filterActions).toHaveAttribute("aria-expanded", "true");
    const dialogActions = auditPage.getByRole("dialog");
    await expect(dialogActions).toBeVisible();
    await expect(dialogActions.getByPlaceholder("Search...")).toBeVisible();
    await dialogActions.getByPlaceholder("Search...").fill("extension.configured");
    await dialogActions.getByRole("button", { name: "extension.configured", exact: true }).click();
    await auditPage.keyboard.press("Escape");
    await expect(filterActions).toHaveAttribute("aria-expanded", "false");
    const responseFiltered = auditPage.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        response.request().method() === "GET" &&
        url.pathname === "/api/v1/admin/audit" &&
        url.searchParams.get("tenant_ids") === atores!.organizacaoA &&
        url.searchParams.get("actions") === "extension.configured" &&
        url.searchParams.get("actor_user_id") === atores!.usuarios.owner.id &&
        response.status() === 200
      );
    });
    await auditPage.getByLabel("Filter by actor user ID").fill(atores!.usuarios.owner.id);
    await responseFiltered;
    await expect(auditPage.locator(`a[href="/admin/audit/${configuredAudit.id}"]`)).toBeVisible({
      timeout: 30_000,
    });
    await auditPage.close();
  });

  expect(observations.pageErrors).toEqual([]);
  expect(errorsOfConsoleInesperados(observations)).toEqual([]);
});
