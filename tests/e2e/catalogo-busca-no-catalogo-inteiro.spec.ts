import { createClient } from "@supabase/supabase-js";

import { test, expect, type Page } from "./helpers/test";

import { lerCreds } from "./helpers/login-admin";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const creds = lerCreds();
const ESPERA = 30_000;
const LOTE = Date.now().toString(36).toUpperCase();
/** Ordena depois de tudo: é o produto que a tela antiga nunca alcançava. */
const ALVO = `ZZZ Alvo do catalogo grande ${LOTE}`;

test.describe.configure({ mode: "serial", timeout: 180_000 });

async function limparCatalogoDaSpec(): Promise<void> {
  const { url, serviceRole } = credenciaisSupabaseDeTeste();
  const db = createClient(url, serviceRole, { auth: { persistSession: false } });
  const { error } = await db.from("catalog_products").delete().like("codigo", "E2E-PAG-%");
  expect(error, "a limpeza dos produtos da spec falhou").toBeNull();
}
test.beforeAll(limparCatalogoDaSpec);
test.afterAll(limparCatalogoDaSpec);

async function entrar(page: Page): Promise<void> {
  const email = creds.users.manager?.email;
  expect(email, "sem `manager` no .e2e-creds.json — rode seed-e2e-credentials.ts").toBeTruthy();
  await page.goto("/login");
  await page.locator("#email").fill(email!);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: ESPERA });
}

function planilha(de: number, ate: number, extra: string[] = []): Buffer {
  const linhas = ["codigo,nome,preco"];
  for (let i = de; i <= ate; i++) {
    const n = String(i).padStart(3, "0");
    linhas.push(`E2E-PAG-${LOTE}-${n},Produto paginado ${LOTE} ${n},10`);
  }
  return Buffer.from([...linhas, ...extra].join("\n") + "\n", "utf8");
}

async function importar(page: Page, nome: string, bytes: Buffer): Promise<void> {
  const resposta = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/v1/products/import"),
  );
  await page.getByTestId("arquivo-planilha").setInputFiles({ name: nome, mimeType: "text/csv", buffer: bytes });
  expect((await resposta).status()).toBe(200);
}

async function buscar(page: Page, termo: string): Promise<void> {
  await page.getByTestId("busca-produto").fill(termo);
  // A busca vai à URL depois que a pessoa para de digitar.
  await page.waitForURL((u) => (u.searchParams.get("busca") ?? "") === termo.trim(), { timeout: ESPERA });
}

test("gerente encontra produto além do 500º e anda de página", async ({ page }, info) => {
  await entrar(page);
  await page.goto("/app/products");
  await expect(page.getByTestId("tela-produtos")).toBeVisible();

  // (1) 530 produtos pela tela, em dois arquivos.
  await importar(page, "lote-1.csv", planilha(1, 499, [`E2E-PAG-${LOTE}-ALVO,${ALVO},99`]));
  // Mais 50 com nome próprio: uma busca que dá EXATAMENTE uma página cheia.
  const cinquenta = Array.from({ length: 50 }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return `E2E-PAG-${LOTE}-C${n},Cinquenta ${LOTE} ${n},10`;
  });
  await importar(page, "lote-2.csv", planilha(500, 529, cinquenta));

  // (2) o produto que ordena depois do 500º aparece pela busca.
  await buscar(page, ALVO);
  await expect(page.getByTestId(`produto-E2E-PAG-${LOTE}-ALVO`)).toBeVisible({ timeout: ESPERA });
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^1–1 de 1$/);
  await info.attach("01-alvo-encontrado", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  // (3) sem busca: a contagem é do catálogo inteiro, e a página anda.
  await buscar(page, `Produto paginado ${LOTE}`);
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^1–50 de 529$/, { timeout: ESPERA });
  await page.getByTestId("proxima-pagina").click();
  await page.waitForURL((u) => u.searchParams.get("pagina") === "2", { timeout: ESPERA });
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^51–100 de 529$/, { timeout: ESPERA });
  await expect(page.getByTestId(`produto-E2E-PAG-${LOTE}-051`)).toBeVisible();
  await page.getByTestId("pagina-anterior").click();
  await page.waitForURL((u) => !u.searchParams.has("pagina"), { timeout: ESPERA });
  await expect(page.getByTestId(`produto-E2E-PAG-${LOTE}-001`)).toBeVisible();

  await page.goto(`/app/products?busca=${encodeURIComponent(`Produto paginado ${LOTE}`)}&pagina=99`);
  await page.waitForURL((u) => u.searchParams.get("pagina") === "11", { timeout: ESPERA });
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^501–529 de 529$/, { timeout: ESPERA });
  await expect(page.getByTestId(`produto-E2E-PAG-${LOTE}-529`)).toBeVisible();

  // (3c) página que começa EXATAMENTE no total: o PostgREST responde 206 com
  // lista vazia (não 416). Antes isso virava "51–50 de 50" sem saída.
  await page.goto(`/app/products?busca=${encodeURIComponent(`Cinquenta ${LOTE}`)}&pagina=2`);
  await page.waitForURL((u) => !u.searchParams.has("pagina"), { timeout: ESPERA });
  await expect(page.getByTestId("contagem-produtos")).toHaveText(/^1–50 de 50$/, { timeout: ESPERA });

  // (3d) termo abaixo do piso: a tela não lista nada (como a rota), em vez de
  // mostrar o catálogo inteiro com a letra na caixa.
  await buscar(page, "P");
  await expect(page.getByTestId("produtos-busca-vazia")).toBeVisible({ timeout: ESPERA });
  await expect(page.getByTestId("lista-produtos")).toHaveCount(0);

  // (4) vírgula e parêntese no termo: antes iam crus para o `.or()`.
  await buscar(page, `paginado, ${LOTE} (529`);
  await expect(page.getByTestId(`produto-E2E-PAG-${LOTE}-529`)).toBeVisible({ timeout: ESPERA });
  await info.attach("02-busca-com-virgula", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  const umaLetra = await page.request.get("/api/v1/products?busca=P");
  expect(umaLetra.status()).toBe(200);
  expect((await umaLetra.json()).data).toEqual([]);
  const certo = await page.request.get(
    `/api/v1/products?busca=${encodeURIComponent(`paginado ${LOTE} 529`)}`,
  );
  const corpo = (await certo.json()) as { data: Array<{ codigo: string }>; meta?: unknown };
  expect(corpo.meta).toBeUndefined();
  expect(corpo.data.map((p) => p.codigo)).toEqual([`E2E-PAG-${LOTE}-529`]);
});
