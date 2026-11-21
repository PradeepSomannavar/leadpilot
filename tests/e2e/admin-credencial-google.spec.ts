import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { expect, test } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoAdmin, loginComoDono } from "./helpers/login-admin";
import { afirmarDonoDoServidor } from "./utils/precondicao";

const CLIENT_ID_DE_TESTE = "000000000000-e2e370testecredencial.apps.googleusercontent.com";
const CLIENT_SECRET_DE_TESTE = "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ade";

const { url, serviceRole } = credenciaisSupabaseDeTeste();
const admin = createClient(url, serviceRole, { auth: { autoRefreshToken: false, persistSession: false } });

const EVIDENCIA = path.join(process.cwd(), "evidence", "admin-credencial-google");
function evidencia(nome: string): string {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  return path.join(EVIDENCIA, nome);
}

async function limparCredencial(): Promise<void> {
  const { error } = await admin.from("platform_google_oauth").delete().eq("id", 1);
  if (error) throw new Error(`limparCredencial: ${error.message}`);
}

test.describe("Credencial do Google da instalação, pela tela (#370)", () => {
  test.beforeAll(async () => {
    await afirmarDonoDoServidor(lerCreds().users.dono!.email);
  });

  test.afterAll(async () => {
    await limparCredencial();
  });

  test("(1) o dono cadastra pela tela, o segredo não volta, e o cartão da Agenda para de pedir SSH", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await limparCredencial();
    await loginComoDono(page, lerCreds());

    // ── Estado inicial: nada cadastrado, nada no .env (o CI não define
    // GOOGLE_CALENDAR_CLIENT_ID/_SECRET) ────────────────────────────────────
    await page.goto("/admin/google");
    await expect(page.getByRole("heading", { name: /google agenda desta instalação/i })).toBeVisible();
    await expect(page.locator("#client-id")).toHaveValue("");
    await expect(
      page.getByTestId("google-tem-no-ambiente"),
      "o .env não deveria ter credencial nesta instalação de teste",
    ).toHaveCount(0);
    await expect(page.getByText(/nunca configurado por aqui/i)).toBeVisible();
    await expect(page.getByTestId("google-salvar")).toBeDisabled();
    await page.screenshot({ path: evidencia("1-nao-cadastrada.png"), fullPage: true });

    // ── Cadastro pela tela ───────────────────────────────────────────────────
    await page.getByTestId("google-client-id").fill(CLIENT_ID_DE_TESTE);

    await page.getByTestId("google-client-secret").fill(`${CLIENT_SECRET_DE_TESTE}","redirect_uris`);
    await expect(page.getByTestId("google-secret-formato-ruim")).toBeVisible();
    await expect(
      page.getByTestId("google-salvar"),
      "Salvar ficou habilitado com um secret que tem aspa e vírgula",
    ).toBeDisabled();
    await page.screenshot({ path: evidencia("1b-colagem-recusada.png"), fullPage: true });

    // Corrigido para o valor limpo: o aviso some e o Salvar habilita.
    await page.getByTestId("google-client-secret").fill(CLIENT_SECRET_DE_TESTE);
    await expect(page.getByTestId("google-secret-formato-ruim")).toHaveCount(0);
    await expect(page.getByTestId("google-salvar")).toBeEnabled();
    await page.getByTestId("google-salvar").click();
    await expect(page.getByText(/credenciais do google salvas/i)).toBeVisible({ timeout: 15_000 });

    // ── A ASSERÇÃO CENTRAL: o segredo NÃO volta, nem recarregando ───────────
    await page.reload();
    await expect(page.getByText(/nunca configurado por aqui/i)).toHaveCount(0);
    await expect(page.locator("#client-id")).toHaveValue(CLIENT_ID_DE_TESTE);
    await expect(
      page.locator("#client-secret"),
      "o client_secret voltou preenchido — ele nunca deve ser devolvido pelo servidor",
    ).toHaveValue("");
    await expect(page.getByPlaceholder(/já cadastrada/i)).toBeVisible();
    await page.screenshot({ path: evidencia("2-cadastrada-segredo-nao-volta.png"), fullPage: true });

    const html = await page.content();
    expect(
      html.includes(CLIENT_SECRET_DE_TESTE),
      "o client_secret inteiro apareceu no HTML servido — ele nunca deve chegar ao navegador",
    ).toBe(false);

    // ── O efeito visível para quem atende: o cartão da Agenda para de pedir
    // SSH e passa a oferecer "Conectar Google" ──────────────────────────────
    await page.goto("/app/agenda");
    await page.waitForLoadState("networkidle");
    await expect(
      page.getByTestId("google-nao-configurado"),
      "o cartão da Agenda continuou dizendo que falta configurar, depois do cadastro pela tela",
    ).toHaveCount(0);
    await expect(page.getByTestId("conectar-google")).toHaveCount(1);
    await expect(page.getByTestId("conectar-google")).toBeVisible();
    await page.screenshot({ path: evidencia("3-cartao-da-agenda-oferece-conectar.png"), fullPage: true });
  });

  test("(2) administrador de ORGANIZAÇÃO não alcança /admin/google — cai no gate antes da página", async ({
    page,
  }) => {
    // Único caso com login fresco (papel outro): paga a janela do TOTP.
    test.setTimeout(90_000);
    await loginComoAdmin(page, lerCreds());

    await page.goto("/admin/google");
    await expect(page).toHaveURL(/\/admin\/forbidden/);
    await expect(page.getByRole("heading", { name: /acesso negado/i })).toBeVisible();
  });
});
