import { createClient } from "@supabase/supabase-js";

import { test, expect, type Page } from "./helpers/test";

import { readCredentials } from "./helpers/login-admin";
import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";

const creds = readCredentials();
const WAIT = 30_000;
const BATCH = Date.now().toString(36).toUpperCase();
const TARGET = `ZZZ Alvo do catalogo grande ${BATCH}`;

test.describe.configure({ mode: "serial", timeout: 180_000 });

async function cleanCatalogOfSpec(): Promise<void> {
  const { url, serviceRole } = testSupabaseCredentials();
  const db = createClient(url, serviceRole, { auth: { persistSession: false } });
  const { error } = await db.from("catalog_products").delete().like("codigo", "E2E-PAG-%");
  expect(error, "a limpeza dos produtos da spec falhou").toBeNull();
}
test.beforeAll(cleanCatalogOfSpec);
test.afterAll(cleanCatalogOfSpec);

async function signIn(page: Page): Promise<void> {
  const email = creds.users.manager?.email;
  expect(email, "sem `manager` no .e2e-creds.json — rode seed-e2e-credentials.ts").toBeTruthy();
  await page.goto("/login");
  await page.locator("#email").fill(email!);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: WAIT });
}

function spreadsheet(of: number, until: number, extra: string[] = []): Buffer {
  const rows = ["codigo,nome,preco"];
  for (let i = of; i <= until; i++) {
    const n = String(i).padStart(3, "0");
    rows.push(`E2E-PAG-${BATCH}-${n},Produto paginado ${BATCH} ${n},10`);
  }
  return Buffer.from([...rows, ...extra].join("\n") + "\n", "utf8");
}

async function importValue(page: Page, name: string, bytes: Buffer): Promise<void> {
  const response = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/v1/products/import"),
  );
  await page.getByTestId("arquivo-planilha").setInputFiles({ name: name, mimeType: "text/csv", buffer: bytes });
  expect((await response).status()).toBe(200);
}

async function search(page: Page, term: string): Promise<void> {
  await page.getByTestId("busca-produto").fill(term);
  await page.waitForURL((u) => (u.searchParams.get("busca") ?? "") === term.trim(), { timeout: WAIT });
}

test("manager finds product beyond the 500th and moves from page to page", async ({ page }, info) => {
  await signIn(page);
  await page.goto("/app/products");
  await expect(page.getByTestId("tela-produtos")).toBeVisible();

  await importValue(page, "lote-1.csv", spreadsheet(1, 499, [`E2E-PAG-${BATCH}-ALVO,${TARGET},99`]));
  const cinquenta = Array.from({ length: 50 }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return `E2E-PAG-${BATCH}-C${n},Cinquenta ${BATCH} ${n},10`;
  });
  await importValue(page, "lote-2.csv", spreadsheet(500, 529, cinquenta));

  await search(page, TARGET);
  await expect(page.getByTestId(`produto-E2E-PAG-${BATCH}-ALVO`)).toBeVisible({ timeout: WAIT });
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^1–1 de 1$/);
  await info.attach("01-alvo-encontrado", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  await search(page, `Produto paginado ${BATCH}`);
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^1–50 de 529$/, { timeout: WAIT });
  await page.getByTestId("proxima-pagina").click();
  await page.waitForURL((u) => u.searchParams.get("pagina") === "2", { timeout: WAIT });
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^51–100 de 529$/, { timeout: WAIT });
  await expect(page.getByTestId(`produto-E2E-PAG-${BATCH}-051`)).toBeVisible();
  await page.getByTestId("pagina-anterior").click();
  await page.waitForURL((u) => !u.searchParams.has("pagina"), { timeout: WAIT });
  await expect(page.getByTestId(`produto-E2E-PAG-${BATCH}-001`)).toBeVisible();

  await page.goto(`/app/products?busca=${encodeURIComponent(`Produto paginado ${BATCH}`)}&pagina=99`);
  await page.waitForURL((u) => u.searchParams.get("pagina") === "11", { timeout: WAIT });
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^501–529 de 529$/, { timeout: WAIT });
  await expect(page.getByTestId(`produto-E2E-PAG-${BATCH}-529`)).toBeVisible();

  await page.goto(`/app/products?busca=${encodeURIComponent(`Cinquenta ${BATCH}`)}&pagina=2`);
  await page.waitForURL((u) => !u.searchParams.has("pagina"), { timeout: WAIT });
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^1–50 de 50$/, { timeout: WAIT });

  await search(page, "P");
  await expect(page.getByTestId("produtos-busca-vazia")).toBeVisible({ timeout: WAIT });
  await expect(page.getByTestId("lista-produtos")).toHaveCount(0);

  await search(page, `paginado, ${BATCH} (529`);
  await expect(page.getByTestId(`produto-E2E-PAG-${BATCH}-529`)).toBeVisible({ timeout: WAIT });
  await info.attach("02-busca-com-virgula", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  const oneLetter = await page.request.get("/api/v1/products?busca=P");
  expect(oneLetter.status()).toBe(200);
  expect((await oneLetter.json()).data).toEqual([]);
  const right = await page.request.get(
    `/api/v1/products?busca=${encodeURIComponent(`paginado ${BATCH} 529`)}`,
  );
  const body = (await right.json()) as { data: Array<{ codigo: string }>; meta?: unknown };
  expect(body.meta).toBeUndefined();
  expect(body.data.map((p) => p.codigo)).toEqual([`E2E-PAG-${BATCH}-529`]);
});
