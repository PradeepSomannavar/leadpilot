import { mkdirSync } from "node:fs";
import * as zlib from "node:zlib";

import { esperarARevelacaoNasCargas, test, expect, type Locator, type Page, type TestInfo } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const creds = lerCreds();
const WAIT = 30_000;
const CODE = `E2E-FOTO-${Date.now().toString(36)}`;
let productId: string | null = null;

test.describe.configure({ mode: "serial", timeout: 120_000 });


function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, date: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(date.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), date]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, crc]);
}

const SIDE = 48;

function pngSolido(color: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIDE, 0);
  ihdr.writeUInt32BE(SIDE, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.alloc(1 + SIDE * 3);
  for (let x = 0; x < SIDE; x++) row.set(color, 1 + x * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: SIDE }, () => row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}


async function signIn(page: Page, role: "manager" | "viewer" | "agent"): Promise<void> {
  const email = creds.users[role]?.email;
  expect(email, `sem \`${role}\` no .e2e-creds.json — rode seed-e2e-credentials.ts`).toBeTruthy();
  await page.goto("/login");
  await page.locator("#email").fill(email!);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: WAIT });
}

function nameInBucket(src: string): string {
  return new URL(src).pathname.split("/").pop() ?? "";
}

async function measureImage(img: Locator): Promise<{ nome: string; src: string; natural: number; w: number; h: number }> {
  await expect(img).toBeVisible();
  await img.evaluate(
    (el) =>
      new Promise<void>((resolves) => {
        const i = el as HTMLImageElement;
        if (i.complete) return resolves();
        i.addEventListener("load", () => resolves(), { once: true });
        i.addEventListener("error", () => resolves(), { once: true });
        setTimeout(() => resolves(), 10_000);
      }),
  );
  const m = await img.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { src: (el as HTMLImageElement).src, natural: (el as HTMLImageElement).naturalWidth, w: r.width, h: r.height };
  });
  return { ...m, nome: nameInBucket(m.src) };
}

const row = (page: Page) => page.getByTestId(`produto-${CODE}`);
const cover = (page: Page) => row(page).locator(":scope > div > img");
const panel = (page: Page) => page.getByTestId(`fotos-${CODE}`);

async function orderInScreen(page: Page): Promise<string[]> {
  const srcs = await panel(page).getByTestId("foto-do-produto").locator("img").evaluateAll((els) =>
    els.map((e) => (e as HTMLImageElement).src),
  );
  return srcs.map(nameInBucket);
}

async function evidence(page: Page, info: TestInfo, name: string): Promise<void> {
  await info.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
}

async function upload(page: Page, name: string, bytes: Buffer): Promise<number> {
  const response = page.waitForResponse(
    (r) => r.request().method() === "POST" && /\/api\/v1\/products\/[^/]+\/fotos$/.test(r.url()),
  );
  await panel(page).getByTestId("arquivo-foto").setInputFiles({ name: name, mimeType: "image/png", buffer: bytes });
  const r = await response;
  productId ??= r.url().match(/\/products\/([^/]+)\/fotos$/)?.[1] ?? null;
  return r.status();
}


test("manager rises, refuses non-image, reorders and removes photos across the screen", async ({ page }, info) => {
  await signIn(page, "manager");
  await page.goto("/app/products");
  await expect(page.getByTestId("tela-produtos")).toBeVisible();

  await page.getByTestId("novo-produto").click();
  await expect(page.getByTestId("form-produto")).toBeVisible();
  await page.getByTestId("produto-codigo").fill(CODE);
  await page.getByLabel(/^Nome$/).fill("Camiseta com foto");
  await page.getByTestId("produto-preco").fill("59,90");
  await page.getByTestId("salvar-produto").click();
  await expect(page.getByText(/produto cadastrado/i)).toBeVisible({ timeout: 15_000 });
  await expect(row(page)).toBeVisible({ timeout: 15_000 });
  await expect(cover(page)).toHaveCount(0);

  const button = page.getByTestId(`abrir-fotos-${CODE}`);
  await expect(button).toHaveText("Fotos (0)");
  await expect(async () => {
    if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
    await expect(panel(page)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });

  expect(await upload(page, "nao-sou-foto.png", Buffer.from("isto é texto, não imagem\n", "utf8"))).toBe(415);
  await expect(page.getByText("The photo must be JPG or PNG.")).toBeVisible();
  await expect(panel(page).getByTestId("foto-do-produto")).toHaveCount(0);
  await expect(button).toHaveText("Fotos (0)");
  await evidence(page, info, "01-texto-recusado");

  expect(await upload(page, "vermelha.png", pngSolido([0xd8, 0x1d, 0x1d]))).toBe(200);
  await expect(button).toHaveText("Fotos (1)", { timeout: 15_000 });
  const cover1 = await measureImage(cover(page));
  expect(cover1.natural, "a capa não baixou — URL assinada do bucket privado falhou").toBe(SIDE);
  expect(Math.round(cover1.w)).toBe(40);
  expect(Math.round(cover1.h)).toBe(40);

  expect(await upload(page, "azul.png", pngSolido([0x1d, 0x4e, 0xd8]))).toBe(200);
  await expect(button).toHaveText("Fotos (2)", { timeout: 15_000 });
  await expect(panel(page).getByTestId("foto-do-produto")).toHaveCount(2);
  const [a, b] = await orderInScreen(page);
  expect(a).toBe(cover1.nome);
  expect(b).toMatch(/^[0-9a-f-]{36}\.png$/);
  expect(b).not.toBe(a);
  for (const img of await panel(page).getByTestId("foto-do-produto").locator("img").all()) {
    expect((await measureImage(img)).natural).toBe(SIDE);
  }
  const first = panel(page).getByTestId("foto-do-produto").first();
  await expect(first.getByRole("button", { name: "Move photo left" })).toBeDisabled();
  await evidence(page, info, "02-duas-fotos");

  await first.getByRole("button", { name: "Move photo right" }).click();
  await expect(page.getByText("Photo order saved")).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => orderInScreen(page), { timeout: 15_000 }).toEqual([b, a]);
  await expect.poll(async () => (await measureImage(cover(page))).nome, { timeout: 15_000 }).toBe(b);
  await evidence(page, info, "03-reordenada");

  const urlOfRemoved = await panel(page).getByTestId("foto-do-produto").first().locator("img").getAttribute("src");
  expect(urlOfRemoved).toBeTruthy();
  expect((await page.request.get(urlOfRemoved!)).ok(), "controle: a URL assinada baixava antes").toBe(true);

  await panel(page).getByTestId("remover-foto").first().click();
  await expect(page.getByText("Photo removed")).toBeVisible({ timeout: 15_000 });
  await expect(button).toHaveText("Fotos (1)", { timeout: 15_000 });
  await expect.poll(() => orderInScreen(page), { timeout: 15_000 }).toEqual([a]);
  expect((await measureImage(cover(page))).nome).toBe(a);
  expect((await page.request.get(urlOfRemoved!)).ok(), "a foto removida continua no bucket").toBe(false);
  await evidence(page, info, "04-removida");
});

for (const role of ["viewer", "agent"] as const) {
  test(`${role} sees the cover, but not the photo editing port`, async ({ page }, info) => {
    await signIn(page, role);
    await page.goto("/app/products");
    await expect(row(page)).toBeVisible({ timeout: 15_000 });

    const c = await measureImage(cover(page));
    expect(c.natural).toBe(SIDE);
    await expect(page.getByTestId(`abrir-fotos-${CODE}`)).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);
    await evidence(page, info, `05-${role}`);
  });
}

test("presentation turned off does not appear to the manager, and the route refuses", async ({ page }) => {
  await signIn(page, "manager");
  await page.goto("/app/products");
  await expect(row(page)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId(`editar-${CODE}`).click();
  await expect(page.getByTestId("salvar-edicao")).toBeVisible();
  await expect(row(page).getByTestId("abrir-apresentacao-ia")).toHaveCount(0);
  expect(productId).toBeTruthy();
  const refusal = await page.request.get(`/api/v1/products/${productId}/ai-presentation`);
  expect(refusal.status()).toBe(422);
  expect((await refusal.json()).error.code).toBe("module_disabled");
});

test("admin turns on catalog presentation in Settings", async ({ page }) => {
  await loginComoAdmin(page, creds);
  await page.goto("/app/settings/tenant");
  await page.getByTestId("catalogo-apresentacao-ligada").check();
  const saved = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith("/api/v1/settings/catalogo"));
  await page.getByTestId("catalogo-salvar").click();
  expect((await saved).status()).toBe(200);
  await page.reload();
  await expect(page.getByTestId("catalogo-apresentacao-ligada")).toBeChecked();
});

test("manager creates the first presentation, persists and does not overwrite with old revision", async ({ page }, info) => {
  await signIn(page, "manager");
  await page.goto("/app/products");
  await expect(row(page)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId(`editar-${CODE}`).click();
  const open = row(page).getByTestId("abrir-apresentacao-ia");
  await expect(async () => {
    if ((await open.getAttribute("aria-expanded")) !== "true") await open.click();
    await expect(row(page).getByTestId("painel-apresentacao-ia")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  const presentation = row(page).getByTestId("painel-apresentacao-ia");
  await expect(presentation.getByTestId("apresentacao-texto")).toBeVisible();
  expect(productId).toBeTruthy();
  const path = `/api/v1/products/${productId}/ai-presentation`;
  const initial = await page.request.get(path);
  expect(initial.status()).toBe(200);
  expect((await initial.json()).data.updated_at).toBeNull();

  await presentation.getByTestId("apresentacao-texto").fill("Apresentação sintética pela tela");
  await presentation.getByTestId("apresentacao-usar-fotos").uncheck();
  await presentation.getByTestId("apresentacao-ativa").check();
  await expect(presentation.getByTestId("preview-apresentacao")).toContainText("Apresentação sintética pela tela");
  const firstSave = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith(path));
  await presentation.getByTestId("salvar-apresentacao-ia").click();
  expect((await firstSave).status(), "primeiro save com expected_updated_at:null deve criar").toBe(200);
  await expect(page.getByText("Introduction saved", { exact: true })).toBeVisible();
  const saves = (await (await page.request.get(path)).json()).data;
  expect(saves.updated_at).toEqual(expect.any(String));
  expect(saves.text_content).toBe("Apresentação sintética pela tela");

  const obsolete = await page.request.patch(path, { data: {
    enabled: true, kind: "text", title: null, text_content: "Não pode sobrescrever",
    use_catalog_photos: false, show_price: false, expected_updated_at: null,
  } });
  expect(obsolete.status()).toBe(409);
  expect((await (await page.request.get(path)).json()).data.text_content).toBe(saves.text_content);

  await page.reload();
  await page.getByTestId(`editar-${CODE}`).click();
  await row(page).getByTestId("abrir-apresentacao-ia").click();
  await expect(row(page).getByTestId("apresentacao-texto")).toHaveValue(saves.text_content);
  await expect(row(page).getByTestId("apresentacao-ativa")).toBeChecked();
  mkdirSync("evidence/catalogo-apresentacoes", { recursive: true });
  await page.screenshot({ path: "evidence/catalogo-apresentacoes/primeiro-save-persistido.png", fullPage: true });
  await evidence(page, info, "06-apresentacao-inicial-persistida");
});

test.afterAll(async ({ browser }, info) => {
  if (!productId) return;
  const page = await browser.newPage({ baseURL: info.project.use.baseURL });
  esperarARevelacaoNasCargas(page);
  await signIn(page, "manager");
  expect((await page.request.delete(`/api/v1/products/${productId}`)).ok()).toBe(true);
  await page.close();
});
