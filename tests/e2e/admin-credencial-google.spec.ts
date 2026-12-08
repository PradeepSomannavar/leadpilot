import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "./helpers/test";

import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin, loginAsOwner } from "./helpers/login-admin";
import { assertServerOwner } from "./utils/precondicao";

const CLIENT_ID_OF_TESTE = "000000000000-e2e370testecredencial.apps.googleusercontent.com";
const CLIENT_SECRET_OF_TESTE = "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ade";

const { url, serviceRole } = testSupabaseCredentials();
const admin = createClient(url, serviceRole, { auth: { autoRefreshToken: false, persistSession: false } });

const EVIDENCE = path.join(process.cwd(), "evidence", "admin-google-credential");
function evidence(name: string): string {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  return path.join(EVIDENCE, name);
}

async function cleanCredential(): Promise<void> {
  const { error } = await admin.from("platform_google_oauth").delete().eq("id", 1);
  if (error) throw new Error(`limparCredencial: ${error.message}`);
}

test.describe("Installation Google credential, on the screen (#370)", () => {
  test.beforeAll(async () => {
    await assertServerOwner(readCredentials().users.dono!.email);
  });

  test.afterAll(async () => {
    await cleanCredential();
  });

  test("(1) the owner registers via the screen, the secret does not return, and the Agenda card stops asking for SSH", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await cleanCredential();
    await loginAsOwner(page, readCredentials());



    await page.goto("/admin/google");
    await expect(page.getByRole("heading", { name: /google agenda desta instalação/i })).toBeVisible();
    await expect(page.locator("#client-id")).toHaveValue("");
    await expect(
      page.getByTestId("google-tem-no-ambiente"),
      "o .env não deveria ter credencial nesta instalação de teste",
    ).toHaveCount(0);
    await expect(page.getByText(/nunca configurado por aqui/i)).toBeVisible();
    await expect(page.getByTestId("google-salvar")).toBeDisabled();
    await page.screenshot({ path: evidence("1-nao-cadastrada.png"), fullPage: true });


    await page.getByTestId("google-client-id").fill(CLIENT_ID_OF_TESTE);

    await page.getByTestId("google-client-secret").fill(`${CLIENT_SECRET_OF_TESTE}","redirect_uris`);
    await expect(page.getByTestId("google-secret-formato-ruim")).toBeVisible();
    await expect(
      page.getByTestId("google-salvar"),
      "Salvar ficou habilitado com um secret que tem aspa e vírgula",
    ).toBeDisabled();
    await page.screenshot({ path: evidence("1b-colagem-recusada.png"), fullPage: true });


    await page.getByTestId("google-client-secret").fill(CLIENT_SECRET_OF_TESTE);
    await expect(page.getByTestId("google-secret-formato-ruim")).toHaveCount(0);
    await expect(page.getByTestId("google-salvar")).toBeEnabled();
    await page.getByTestId("google-salvar").click();
    await expect(page.getByText(/credenciais do google salvas/i)).toBeVisible({ timeout: 15_000 });


    await page.reload();
    await expect(page.getByText(/nunca configurado por aqui/i)).toHaveCount(0);
    await expect(page.locator("#client-id")).toHaveValue(CLIENT_ID_OF_TESTE);
    await expect(
      page.locator("#client-secret"),
      "o client_secret voltou preenchido — ele nunca deve ser devolvido pelo servidor",
    ).toHaveValue("");
    await expect(page.getByPlaceholder(/já cadastrada/i)).toBeVisible();
    await page.screenshot({ path: evidence("2-cadastrada-segredo-nao-volta.png"), fullPage: true });

    const html = await page.content();
    expect(
      html.includes(CLIENT_SECRET_OF_TESTE),
      "o client_secret inteiro apareceu no HTML servido — ele nunca deve chegar ao navegador",
    ).toBe(false);



    await page.goto("/app/agenda");
    await page.waitForLoadState("networkidle");
    await expect(
      page.getByTestId("google-nao-configurado"),
      "o cartão da Agenda continuou dizendo que falta configurar, depois do cadastro pela tela",
    ).toHaveCount(0);
    await expect(page.getByTestId("conectar-google")).toHaveCount(1);
    await expect(page.getByTestId("conectar-google")).toBeVisible();
    await page.screenshot({ path: evidence("3-cartao-da-agenda-oferece-conectar.png"), fullPage: true });
  });

  test("(2) ORGANIZATION administrator does not reach /admin/google — falls to the gate before the page", async ({
    page,
  }) => {

    test.setTimeout(90_000);
    await loginAsAdmin(page, readCredentials());

    await page.goto("/admin/google");
    await expect(page).toHaveURL(/\/admin\/forbidden/);
    await expect(page.getByRole("heading", { name: /acesso negado/i })).toBeVisible();
  });
});
