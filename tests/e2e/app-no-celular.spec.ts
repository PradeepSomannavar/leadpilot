import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, expect, test, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const EVIDENCE = path.join(process.cwd(), "evidence", "app-no-celular-20261020");
mkdirSync(EVIDENCE, { recursive: true });

const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const PISODETOQUE = 44;

const session = `/tmp/e2e-sessao-app-no-celular-${process.pid}.json`;

test.describe.configure({ mode: "serial", timeout: 90_000 });
test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  locale: "pt-BR",
  serviceWorkers: "allow",
  storageState: session,
});

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: undefined,
  });
  context.on("page", esperarARevelacaoNasCargas);
  const page = await context.newPage();
  await loginComoAdmin(page, lerCreds());
  await context.storageState({ path: session });
  await context.close();
});

async function estouroHorizontal(page: Page): Promise<number> {
  return page.evaluate(() => {
    const main = document.querySelector<HTMLElement>("main");
    return Math.max(
      document.body.scrollWidth - document.documentElement.clientWidth,
      main ? main.scrollWidth - main.clientWidth : 0,
    );
  });
}

async function openAscreen(page: Page): Promise<void> {
  await page.goto("/app/settings/aplicativo");
  await expect(page.getByRole("heading", { name: "Mobile app" })).toBeVisible();
}

test("1. manifest, icons and iPhone icon exist before login", async ({ page }) => {
  const manifest = await (await page.request.get("/manifest.webmanifest")).json();
  expect(manifest.id).toBe("/app");
  expect(manifest.display).toBe("standalone");
  expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(manifest.theme_color).toBe(manifest.background_color);
  expect(manifest.icons[2].purpose).toBe("maskable");

  const sides: Array<[string, number]> = [
    ["/app-icon/192", 192],
    ["/app-icon/512", 512],
    ["/app-icon/maskable", 512],
    ["/app-icon/180", 180],
  ];
  for (const [pathLocal1, side] of sides) {
    const response = await page.request.get(pathLocal1, { maxRedirects: 0 });
    expect(response.status(), pathLocal1).toBe(200);
    const png = await response.body();
    expect(png.readUInt32BE(16), pathLocal1).toBe(side);
    expect(png.readUInt32BE(20), pathLocal1).toBe(side);
  }

  await page.goto("/login");
  const href = await page.locator('link[rel="apple-touch-icon"]').first().getAttribute("href");
  expect(new URL(href ?? "", "http://x").pathname).toBe("/app-icon/180");
});

test("2. service worker is born in every /app, without warnings allowed", async ({ page }) => {
  await page.goto("/app/inbox");
  expect(await page.evaluate(() => Notification.permission)).not.toBe("granted");
  const script = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? "");
  expect(script).toMatch(/\/notify-sw\.js$/);
});

test("3. without network, navigation drops to the neutral page and returns to the network", async ({ page, context: contextLocal1 }) => {
  await page.goto("/app/inbox");
  await expect(page.locator("[data-rodape-ocupado]")).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30_000 });

  await contextLocal1.setOffline(true);
  try {
    const response = await page.goto("/app/inbox");
    expect(response?.status()).toBe(503);
    await expect(page.getByRole("heading", { name: "Sem conexão" })).toBeVisible();
    await expect(page.locator("[data-rodape-ocupado]")).toHaveCount(0);
    await page.screenshot({ path: path.join(EVIDENCE, "offline.png") });
  } finally {
    await contextLocal1.setOffline(false);
  }
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("[data-rodape-ocupado]")).toBeVisible({ timeout: 30_000 });
});

test.describe("Android", () => {
  test.use({ userAgent: ANDROID });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.addEventListener(
        "beforeinstallprompt",
        (event) => {
          if (event.isTrusted) event.stopImmediatePropagation();
        },
        true,
      );
    });
  });

  test("4a. without browser request, teaches via the menu", async ({ page }) => {
    await openAscreen(page);
    await expect(page.getByTestId("app-android-menu")).toBeVisible();
    expect(await estouroHorizontal(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: path.join(EVIDENCE, "android-menu.png") });
  });

  test("4b. with the browser request, there is 44 px button that opens it", async ({ page }) => {
    await openAscreen(page);
    await expect(page.getByTestId("app-android-menu")).toBeVisible();
    await page.evaluate(() => {
      const windowLocal1 = window as unknown as { __pedidos: number };
      windowLocal1.__pedidos = 0;
      const event = new Event("beforeinstallprompt");
      Object.assign(event, {
        prompt: () => {
          windowLocal1.__pedidos += 1;
          return Promise.resolve();
        },
      });
      window.dispatchEvent(event);
    });
    const button = page.getByRole("button", { name: "Install app" });
    await expect(page.getByTestId("app-android-botao")).toBeVisible();
    await expect(button).toBeVisible();

    const measurement = await button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { altura: r.height, acerta: target !== null && (target === el || el.contains(target)) };
    });
    expect(measurement.altura).toBeGreaterThanOrEqual(PISODETOQUE);
    expect(measurement.acerta).toBe(true);
    expect(await estouroHorizontal(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: path.join(EVIDENCE, "android-botao.png") });

    await button.click();
    expect(await page.evaluate(() => (window as unknown as { __pedidos: number }).__pedidos)).toBe(1);
    await expect(page.getByTestId("app-android-menu")).toBeVisible();
  });

  test("4c. [P0] without secure connection (emulated), says there is no app and does not offer a button", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "isSecureContext", { get: () => false });
    });
    await openAscreen(page);
    await expect(page.getByTestId("app-sem-https")).toBeVisible();
    await expect(page.getByText("This installation doesn't have a mobile app.")).toBeVisible();
    await expect(page.getByRole("button", { name: /Instalar/ })).toHaveCount(0);
    expect(await estouroHorizontal(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: path.join(EVIDENCE, "sem-https.png") });
  });
});

test.describe("iPhone", () => {
  test.use({ userAgent: IPHONE });

  test("4d. step by step via Share, with iOS 16.4 warning", async ({ page }) => {
    await openAscreen(page);
    await expect(page.getByTestId("app-iphone")).toBeVisible();
    await expect(page.getByText(/iOS 16\.4 ou mais novo/)).toBeVisible();
    expect(await estouroHorizontal(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: path.join(EVIDENCE, "iphone.png") });
  });

  test("4e. opened by the icon (emulated), it says it is already the app", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "standalone", { get: () => true, configurable: true });
    });
    await openAscreen(page);
    await expect(page.getByTestId("app-instalado")).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE, "instalado.png") });
  });
});

test("6. the door: from Notifications you get to the screen", async ({ page }) => {
  await page.goto("/app/settings/notifications");
  await page.getByTestId("link-app-no-celular").click();
  await expect(page).toHaveURL(/\/app\/settings\/aplicativo$/);
  await expect(page.getByRole("heading", { name: "Mobile app" })).toBeVisible();
});
