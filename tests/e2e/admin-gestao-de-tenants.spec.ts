import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import type { Page } from "@playwright/test";
import { esperarARevelacaoNasCargas, expect, test } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoDono } from "./helpers/login-admin";
import { afirmarDonoDoServidor } from "./utils/precondicao";

const { url, serviceRole } = credenciaisSupabaseDeTeste();
const db = createClient(url, serviceRole, { auth: { autoRefreshToken: false, persistSession: false } });

const EVIDENCE = path.join(process.cwd(), "evidence", "admin-gestao-de-tenants");
const SUFFIX = Date.now().toString(36);
const SLUG = `e2e-gestao-${SUFFIX}`;
const NAME = `Empresa Gestão ${SUFFIX}`;
const PASSWORD = `Senha-e2e-${SUFFIX}!`;
const EMAIL_WRONG = `digitado-errado-${SUFFIX}@exemplo.test`;
const EMAIL_RIGHT = `corrigido-${SUFFIX}@exemplo.test`;
const NAME_OF_PERSON = `Pessoa Gestão ${SUFFIX}`;

let orgId = "";
let memberId = "";

async function photo(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function signInHow(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  await afirmarDonoDoServidor(lerCreds().users.dono!.email);

  const { data: u, error: ue } = await db.auth.admin.createUser({
    email: EMAIL_WRONG,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: NAME_OF_PERSON },
  });
  if (ue || !u.user) throw new Error(`createUser: ${ue?.message}`);
  memberId = u.user.id;

  const { data: org, error: oe } = await db
    .from("organizations")
    .insert({ slug: SLUG, legal_name: `${NAME} LTDA`, display_name: NAME, onboarded_at: new Date().toISOString() })
    .select("id")
    .single();
  if (oe || !org) throw new Error(`organizations: ${oe?.message}`);
  orgId = org.id as string;

  const { error: me } = await db
    .from("user_organizations")
    .insert({ user_id: memberId, organization_id: orgId, role: "admin", accepted_at: new Date().toISOString() });
  if (me) throw new Error(`user_organizations: ${me.message}`);
});

test.afterAll(async () => {


  if (orgId) await db.from("organizations").delete().eq("id", orgId);
  if (memberId) await db.auth.admin.deleteUser(memberId).catch(() => undefined);
});

test("correct the email, see the notice in the Center, edit, refuse deletion due to charges and delete — via the screen", async ({ browser }) => {
  test.setTimeout(300_000);

  const ctxAdmin = await browser.newContext();
  ctxAdmin.on("page", esperarARevelacaoNasCargas);
  const admin = await ctxAdmin.newPage();
  await loginComoDono(admin, lerCreds());


  await admin.goto(`/admin/tenants/${orgId}`);
  await expect(admin.getByRole("heading", { level: 1, name: NAME })).toBeVisible();
  await expect(admin.getByTestId("membro-email")).toHaveText(EMAIL_WRONG);

  await expect(admin.getByRole("button", { name: "Delete tenant" })).toHaveCount(0);
  await expect(admin.getByText("To delete a tenant, suspend it first.")).toBeVisible();
  await photo(admin, "01-ativo");


  await admin.getByRole("button", { name: "Change email" }).click();
  await admin.locator("#novo-email").fill(EMAIL_RIGHT);
  await admin.getByRole("button", { name: "Save email" }).click();
  await expect(admin.getByTestId("membro-email")).toHaveText(EMAIL_RIGHT);
  await photo(admin, "02-email-corrigido");


  const ctxNew = await browser.newContext();
  ctxNew.on("page", esperarARevelacaoNasCargas);
  const newValue = await ctxNew.newPage();
  await signInHow(newValue, EMAIL_RIGHT);
  await newValue.waitForURL(/\/app/, { timeout: 45_000 });
  const ctxOld = await browser.newContext();
  ctxOld.on("page", esperarARevelacaoNasCargas);
  const old = await ctxOld.newPage();
  await signInHow(old, EMAIL_WRONG);
  await expect(old).toHaveURL(/\/login/);
  await ctxOld.close();


  await newValue.goto("/app/ai/inbox");
  const notice = newValue.getByTestId("inbox-item").filter({ hasText: "foi trocado pelo administrador da plataforma" });
  await expect(notice).toHaveCount(1, { timeout: 15_000 });
  await expect(notice).toContainText(NAME_OF_PERSON);
  expect(await notice.innerText()).not.toContain("@");
  await expect(notice.getByRole("link", { name: "Open the team" })).toHaveAttribute("href", "/app/team");
  await photo(newValue, "03-central-avisa");


  const nameNew = `${NAME} Renomeada`;
  await admin.getByRole("button", { name: "Edit details" }).click();
  await admin.locator("#display_name").fill(nameNew);
  await admin.getByRole("button", { name: "Save", exact: true }).click();
  await expect(admin.getByRole("heading", { level: 1, name: nameNew })).toBeVisible({ timeout: 15_000 });
  const { data: recorded } = await db.from("organizations").select("display_name").eq("id", orgId).single();
  expect(recorded?.display_name).toBe(nameNew);
  await photo(admin, "04-dados-editados");

  const byBilling = await db
    .from("organizations")
    .update({
      status: "suspended",
      suspended_kind: "cobranca",
      suspended_at: new Date().toISOString(),
      suspended_reason: "Cobrança em aberto — teste e2e",
    })
    .eq("id", orgId);
  if (byBilling.error) throw byBilling.error;
  await admin.reload();


  await expect(admin.getByTestId("tipo-da-suspensao")).toHaveText("Suspended for non-payment", { timeout: 15_000 });
  await expect(admin.getByRole("button", { name: "Reactivate tenant" })).toHaveCount(0);
  await expect(admin.getByRole("button", { name: "Delete tenant" })).toHaveCount(0);
  await expect(
    admin.getByText("Suspended for non-payment: it can't be deleted while there's a pending charge."),
  ).toBeVisible();
  const refusal = await admin.request.post(`/api/v1/admin/tenants/${orgId}/delete`, {
    data: { confirmacao: SLUG, motivo: "Tentativa de excluir com cobrança pendente" },
  });
  expect(refusal.status()).toBe(409);
  expect(((await refusal.json()) as { error: { code: string } }).error.code).toBe("exclusao_com_cobranca_pendente");
  expect((await db.from("organizations").select("id").eq("id", orgId)).data ?? []).toHaveLength(1);
  await photo(admin, "05-cobranca-nao-exclui");


  const devolta = await db
    .from("organizations")
    .update({ status: "active", suspended_kind: null, suspended_at: null, suspended_reason: null })
    .eq("id", orgId);
  if (devolta.error) throw devolta.error;
  await admin.reload();
  await admin.getByRole("button", { name: "Suspend tenant" }).click();
  await admin.locator("#suspend-reason").fill("Encerramento do contrato — teste e2e");
  await admin.getByRole("button", { name: "Confirm suspension" }).click();
  await expect(admin.getByRole("dialog")).toHaveCount(0);
  await admin.getByRole("button", { name: "Delete tenant" }).click();
  const deleteValue = admin.getByRole("button", { name: "Delete permanently" });
  await expect(admin.getByText("Esta ação é irreversível.", { exact: false })).toBeVisible();
  await admin.locator("#delete-reason").fill("Contrato encerrado a pedido do cliente");
  await admin.locator("#delete-confirm").fill("slug-errado");
  await expect(deleteValue).toBeDisabled();
  await admin.locator("#delete-confirm").fill(SLUG);
  await photo(admin, "06-confirmacao-da-exclusao");
  await expect(deleteValue).toBeEnabled();
  await deleteValue.click();
  await admin.waitForURL(/\/admin\/tenants$/, { timeout: 60_000 });
  await photo(admin, "07-lista-depois");

  const { data: surplus } = await db.from("organizations").select("id").eq("id", orgId);
  expect(surplus ?? []).toHaveLength(0);
  const { data: lapide } = await db
    .from("api_audit_log")
    .select("action")
    .eq("resource_id", orgId)
    .eq("action", "organization.deleted");
  expect(lapide ?? []).toHaveLength(1);

  const { data: login } = await db.auth.admin.getUserById(memberId);
  expect(login?.user ?? null).toBeNull();

  await Promise.all([ctxAdmin.close(), ctxNew.close()]);
});
