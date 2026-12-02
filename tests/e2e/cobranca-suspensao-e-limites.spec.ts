import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { esperarARevelacaoNasCargas, test, expect, type BrowserContext, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });
const password = `Local-${randomUUID()}!`;
const suffix = randomUUID().slice(0, 8);
const EVIDENCE = "evidence/cobranca-planos-e-limites";
const KEY = "MODULO_COBRANCA";
const NAME_OF_PLAN = `Básico E2E ${suffix}`;

async function insert(table: string, value: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(value).select("id").single();
  if (error) throw error;
  return date.id as string;
}

async function createPerson(label: string): Promise<{ id: string; email: string }> {
  const email = `cob-${label}-${suffix}@invariant.test`;
  const { data: date, error } = await db.auth.admin.createUser({ email, password: password, email_confirm: true });
  if (error || !date.user) throw error ?? new Error(`não criou ${label}`);
  return { id: date.user.id, email };
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60_000 });
}

async function stateOfOrg(id: string): Promise<{ status: string; suspended_kind: string | null }> {
  const { data: date, error } = await db.from("organizations").select("status, suspended_kind").eq("id", id).single();
  if (error) throw error;
  return date as { status: string; suspended_kind: string | null };
}

async function suspendByBilling(org: string, actor: string): Promise<void> {
  const r = await db.rpc("fn_suspender_organizacao", {
    p_org: org, p_kind: "cobranca", p_motivo: "e2e: falta de pagamento", p_ator: actor,
  });
  if (r.error) throw r.error;
  expect(r.data).toEqual({ changed: true });
}

function dayFromHere(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

test("the owner creates the plan, the limits are valid on the screen, and the deadline and turning off the key releases the suspension", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(20_000);
  mkdirSync(EVIDENCE, { recursive: true });
  const people: string[] = [];
  const orgs: string[] = [];
  const contexts: BrowserContext[] = [];
  let planId: string | null = null;
  let failureOfScenario: unknown;
  const keyBefore = await db.from("platform_config").select("valor, eh_segredo, semeado_do_env").eq("chave", KEY).maybeSingle();
  if (keyBefore.error) throw keyBefore.error;

  try {
    const owner = await createPerson("dono");
    const adminB = await createPerson("admin-b");
    const repealed = await createPerson("revogado");
    people.push(owner.id, adminB.id, repealed.id);

    const now = new Date().toISOString();
    const orgB = await insert("organizations", {
      slug: `cob-b-${suffix}`, display_name: `Pagante B ${suffix}`, legal_name: "Pagante B", onboarded_at: now,
    });
    const orgOfOwner = await insert("organizations", {
      slug: `cob-dono-${suffix}`, display_name: `Casa do dono ${suffix}`, legal_name: "Casa do dono", onboarded_at: now,
    });
    orgs.push(orgB, orgOfOwner);
    const links = await db.from("user_organizations").insert([
      { organization_id: orgB, user_id: adminB.id, role: "admin", accepted_at: now },
      { organization_id: orgB, user_id: repealed.id, role: "agent", accepted_at: now, revoked_at: now },
      { organization_id: orgOfOwner, user_id: owner.id, role: "admin", accepted_at: now },
    ]);
    if (links.error) throw links.error;
    const admins = await db.from("platform_admins").insert({
      user_id: owner.id, granted_by: owner.id, scope: "full", mfa_required: false, reason: "E2E cobrança",
    });
    if (admins.error) throw admins.error;
    const call = await db.from("platform_config").upsert(
      { chave: KEY, valor: "ligado", eh_segredo: false, semeado_do_env: false },
      { onConflict: "chave" },
    );
    if (call.error) throw call.error;

    await signIn(page, owner.email);
    await page.goto("/admin/dashboard");
    await page.getByRole("link", { name: "Billing" }).first().click();
    await page.waitForURL("**/admin/cobranca");
    await page.getByRole("tab", { name: "Plans" }).click();
    await page.getByLabel("Plan name").fill(NAME_OF_PLAN);
    await page.getByLabel("Preço (BRL)").fill("49,90");
    await page.getByLabel("Free trial days").fill("5");
    await page.getByLabel("Maximum people").fill("1");
    await page.getByLabel("Maximum connected numbers").fill("1");
    await page.getByRole("button", { name: "Save plan" }).click();
    await expect(page.getByText(NAME_OF_PLAN)).toBeVisible();
    const plan = await db.from("cobranca_planos").select("id, preco_cents, max_assentos, max_canais, trial_dias").eq("nome", NAME_OF_PLAN).single();
    if (plan.error) throw plan.error;
    planId = plan.data.id as string;
    expect(plan.data).toMatchObject({ preco_cents: 4990, max_assentos: 1, max_canais: 1, trial_dias: 5 });
    expect(await page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: `${EVIDENCE}/admin-cobranca-planos.png`, fullPage: true });

    await page.goto(`/admin/tenants/${orgB}`);
    await page.locator("#plano-da-empresa").selectOption({ label: NAME_OF_PLAN });
    await page.getByRole("button", { name: "Assign plan" }).click();
    await expect(page.getByText("Free trial", { exact: true })).toBeVisible();
    const signature = await db.from("cobranca_assinaturas").select("estado, plano_id").eq("organization_id", orgB).single();
    if (signature.error) throw signature.error;
    expect(signature.data).toEqual({ estado: "trial", plano_id: planId });
    await page.screenshot({ path: `${EVIDENCE}/tenant-card-cobranca.png`, fullPage: true });

    const ctxB = await browser.newContext();
    ctxB.on("page", esperarARevelacaoNasCargas);
    contexts.push(ctxB);
    const pB = await ctxB.newPage();
    pB.setDefaultTimeout(20_000);
    await signIn(pB, adminB.email);
    await pB.goto("/app/team/invite");
    await expect(pB.getByText(/Seu teste grátis termina em 5 dias\./)).toBeVisible();
    await pB.locator("#emails").fill(`nova-${suffix}@invariant.test`);
    await pB.getByRole("button", { name: "Send invites" }).click();
    await expect(pB.getByTestId("convite-limite-do-plano")).toContainText("Seu plano permite 1 pessoa e a vaga está ocupada.");
    const invitations = await db.from("team_invites").select("id", { count: "exact", head: true }).eq("organization_id", orgB);
    if (invitations.error) throw invitations.error;
    expect(invitations.count).toBe(0);
    await pB.screenshot({ path: `${EVIDENCE}/convite-recusado-pelo-plano.png`, fullPage: true });

    const reactivate = await pB.request.post(`/api/v1/team/${repealed.id}/reactivate`);
    expect(reactivate.status(), await reactivate.text()).toBe(409);
    const body = (await reactivate.json()) as { error: { code: string; details: unknown } };
    expect(body.error.code).toBe("plan_limit_reached");
    expect(body.error.details).toEqual({ recurso: "assentos", limite: 1 });
    const followsRepealed = await db.from("user_organizations").select("revoked_at")
      .eq("organization_id", orgB).eq("user_id", repealed.id).single();
    expect(followsRepealed.data?.revoked_at).not.toBeNull();

    await pB.goto("/app/settings/billing");
    await expect(pB.getByText(/^Teste grátis até /)).toBeVisible();
    await expect(pB.locator('[data-uso="assentos"]')).toHaveText("1 de 1");
    await pB.screenshot({ path: `${EVIDENCE}/billing-teste-gratis.png`, fullPage: true });

    await suspendByBilling(orgB, owner.id);
    expect(await stateOfOrg(orgB)).toEqual({ status: "suspended", suspended_kind: "cobranca" });
    await page.goto(`/admin/tenants/${orgB}`);
    await expect(page.getByRole("status").filter({ hasText: "Suspended for non-payment" })).toBeVisible();
    await expect(page.getByTestId("tipo-da-suspensao")).toHaveText("Suspended for non-payment");
    await expect(page.getByRole("button", { name: "Reactivate tenant" })).toHaveCount(0);
    await page.locator("#prazo-ate").fill(dayFromHere(10));
    await page.getByRole("button", { name: "Give extension" }).click();
    await expect.poll(async () => (await stateOfOrg(orgB)).status).toBe("active");
    const deadline = await db.from("cobranca_assinaturas").select("prazo_extra_ate").eq("organization_id", orgB).single();
    if (deadline.error) throw deadline.error;
    expect(deadline.data?.prazo_extra_ate).not.toBeNull();

    await suspendByBilling(orgB, owner.id);
    await page.goto("/admin/sistema");
    const switchValue = page.getByRole("switch", { name: "Billing your customers" });
    await expect(switchValue).toHaveAttribute("aria-checked", "true");
    const suspended = await db.from("organizations").select("id", { count: "exact", head: true })
      .eq("status", "suspended").eq("suspended_kind", "cobranca");
    if (suspended.error) throw suspended.error;
    expect(suspended.count).toBeGreaterThanOrEqual(1);
    await expect(page.getByText(`serão liberadas ao desligar: ${suspended.count}`)).toBeVisible();
    await page.screenshot({ path: `${EVIDENCE}/sistema-desligar-libera.png`, fullPage: true });
    await switchValue.click();
    await expect
      .poll(async () => (await db.from("platform_config").select("valor").eq("chave", KEY).single()).data?.valor)
      .toBe("desligado");
    expect((await stateOfOrg(orgB)).status).toBe("active");
    await page.goto("/admin/dashboard");
    await expect(page.getByRole("link", { name: "Billing" })).toHaveCount(0);
    expect((await page.goto("/admin/cobranca"))?.status()).toBe(404);
  } catch (errorLocal) {
    failureOfScenario = errorLocal;
    throw errorLocal;
  } finally {
    try {
      const fechamentos = await Promise.allSettled(contexts.map((c) => c.close()));
      const failures = fechamentos.filter((r) => r.status === "rejected");
      if (failures.length) throw new AggregateError(failures.map((r) => r.reason), "falha ao fechar contextos");
      const returns = keyBefore.data
        ? await db.from("platform_config").upsert(
            {
              chave: KEY, valor: keyBefore.data.valor,
              eh_segredo: keyBefore.data.eh_segredo, semeado_do_env: keyBefore.data.semeado_do_env,
            },
            { onConflict: "chave" },
          )
        : await db.from("platform_config").delete().eq("chave", KEY);
      if (returns.error) throw returns.error;
      for (const org of orgs) {
        const r = await db.from("organizations").delete().eq("id", org);
        if (r.error) throw r.error;
      }
      const plans = await db.from("cobranca_planos").delete().eq("nome", NAME_OF_PLAN);
      if (plans.error) throw plans.error;
      const pa = await db.from("platform_admins").delete().in("user_id", people);
      if (pa.error) throw pa.error;
      for (const id of people) {
        const r = await db.auth.admin.deleteUser(id);
        if (r.error) throw r.error;
      }
    } catch (errorOfCleanup) {
      test.info().annotations.push({ type: "cleanup", description: `limpeza incompleta: orgs ${orgs.join(",")}, plano ${planId ?? "-"}` });
      if (!failureOfScenario) throw errorOfCleanup;
    }
  }
});
