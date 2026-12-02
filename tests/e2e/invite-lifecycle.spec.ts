import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, test, expect, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { waitForEmail, extractAuthConfirmLink, seguirLinkDeAcesso, uniqueEmail } from "./helpers/auth";

import { signInviteToken } from "../../lib/auth/invite-token";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

interface BaseCreds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
  admin_totp?: { factor_id: string; secret: string };
}
interface InviteCreds {
  org_id: string;
  invitee_email: string;
  invitee_id: string;
}

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const INVITE_PATH = path.join(process.cwd(), ".e2e-invite.json");

function load(): { base: BaseCreds; inv: InviteCreds } {
  if (!fs.existsSync(INVITE_PATH) || !fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-invite.ts"], { stdio: "inherit" });
  }
  return {
    base: JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as BaseCreds,
    inv: JSON.parse(fs.readFileSync(INVITE_PATH, "utf8")) as InviteCreds,
  };
}

const { base, inv } = load();

const svc = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);

async function membershipCount(): Promise<number> {
  const { count } = await svc
    .from("user_organizations")
    .select("id", { count: "exact", head: true })
    .eq("user_id", inv.invitee_id)
    .eq("organization_id", inv.org_id)
    .is("revoked_at", null);
  return count ?? 0;
}

async function membershipRole(): Promise<string | null> {
  const { data: date } = await svc
    .from("user_organizations")
    .select("role")
    .eq("user_id", inv.invitee_id)
    .eq("organization_id", inv.org_id)
    .is("revoked_at", null)
    .maybeSingle();
  return (date as { role: string } | null)?.role ?? null;
}

async function resetInvitee(): Promise<void> {
  await svc.from("user_organizations").delete().eq("user_id", inv.invitee_id).eq("organization_id", inv.org_id);
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(base.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function loginAdminTotp(page: Page): Promise<void> {
  const secret = base.admin_totp!.secret;
  await page.goto("/login");
  await page.locator("#email").fill(base.users.admin!.email);
  await page.locator("#password").fill(base.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (msUntilNextTotpWindow() < 4_000) await page.waitForTimeout(msUntilNextTotpWindow() + 300);
    await page.locator('input[aria-label="Dígito 1"]').click();
    await page.keyboard.type(generateTotp(secret), { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 30_000 });
      return;
    } catch {
      if (/\/app\//.test(page.url())) return;
      if (!/\/login\/mfa/.test(page.url())) throw new Error(`MFA em estado inesperado: ${page.url()}`);
      await page.waitForTimeout(msUntilNextTotpWindow() + 300);
    }
  }
  throw new Error("admin MFA falhou após 3 tentativas");
}

async function issueInvite(page: Page, email: string, role: string): Promise<{ acceptUrl: string; failed: Array<{ email: string; reason: string }> }> {
  const res = await page.request.post("/api/v1/team/invite", {
    data: { invitations: [{ email, role }] },
  });
  expect(res.status(), await res.text()).toBe(201);
  const json = (await res.json()) as { data: { sent: Array<{ email: string; accept_url: string }>; failed: Array<{ email: string; reason: string }> } };
  return { acceptUrl: json.data.sent[0]?.accept_url ?? "", failed: json.data.failed };
}

function tokenOf(acceptUrl: string): string {
  return acceptUrl.split("/team/accept-invite/")[1] ?? "";
}

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.describe("invitation lifecycle (end-to-end + adversarial)", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(600_000);
    await resetInvitee();

    const ctx = await browser.newContext();
    ctx.on("page", esperarARevelacaoNasCargas);
    const page = await ctx.newPage();
    await page.goto("/login");
    await page.locator("#email").fill(base.users.agent!.email);
    await page.locator("#password").fill(base.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/app\//, { timeout: 150_000 }).catch(() => {});
    for (const r of ["/app/inbox", "/app/kanban", "/app/contacts", "/app/settings/billing", "/app/settings/api-tokens"]) {
      await page.goto(r).catch(() => {});
    }
    await page.request
      .post("/api/v1/team/invite", { data: { invitations: [{ email: "warm@deskcomm.test", role: "agent" }] } })
      .catch(() => {});
    await page.goto("/team/accept-invite/warmup").catch(() => {});
    await ctx.close();

    const mctx = await browser.newContext();
    mctx.on("page", esperarARevelacaoNasCargas);
    const mp = await mctx.newPage();
    await mp.goto("/login");
    await mp.locator("#email").fill(base.users.admin!.email);
    await mp.locator("#password").fill(base.password);
    await mp.getByRole("button", { name: "Log in", exact: true }).click();
    await mp.waitForURL(/\/login\/mfa/, { timeout: 150_000 }).catch(() => {});
    await mctx.close();
  });

  test("1. happy cycle: invite → accept → become an agent → go to inbox", async ({ browser }) => {
    const adminCtx = await browser.newContext();
    adminCtx.on("page", esperarARevelacaoNasCargas);
    const adminPage = await adminCtx.newPage();
    await loginAdminTotp(adminPage);
    const { acceptUrl, failed } = await issueInvite(adminPage, inv.invitee_email, "agent");
    expect(failed).toEqual([]);
    expect(acceptUrl).toContain("/team/accept-invite/");
    await adminCtx.close();

    expect(await membershipCount()).toBe(0);

    const inviteeCtx = await browser.newContext();
    inviteeCtx.on("page", esperarARevelacaoNasCargas);
    const page = await inviteeCtx.newPage();
    await page.goto("/login");
    await page.locator("#email").fill(inv.invitee_email);
    await page.locator("#password").fill(base.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect
      .poll(async () => (await inviteeCtx.cookies()).some((c) => c.name.startsWith("sb-deskcomm-auth")), {
        timeout: 40_000,
      })
      .toBe(true);
    await page.goto(tokenPath(acceptUrl));
    await expect(page.getByRole("heading", { name: /Aceitar convite/i })).toBeVisible();
    await page.getByRole("button", { name: /Aceitar convite/i }).click();
    await page.waitForURL(/\/app\/inbox/);

    expect(await membershipCount()).toBe(1);
    expect(await membershipRole()).toBe("agent");
    await inviteeCtx.close();
  });

  test("2. post-acceptance scope: agent sees inbox/kanban, blocked in billing/api-tokens", async ({ page }) => {
    await login(page, inv.invitee_email);

    await page.goto("/app/settings/billing");
    await page.waitForURL(/\/403/);
    await expect(page.getByRole("heading", { name: /403/ })).toBeVisible();

    await page.goto("/app/settings/api-tokens");
    await page.waitForURL(/\/403/);

    await page.goto("/app/inbox");
    await expect(page.getByText("Select a conversation", { exact: true })).toBeVisible();

    await page.goto("/app/kanban");
    await expect(page.getByRole("heading", { name: "Pipelines" })).toBeVisible();
  });

  test("3. post-accept permission: agent CANNOT invite (403)", async ({ page }) => {
    await login(page, inv.invitee_email);
    const res = await page.request.post("/api/v1/team/invite", {
      data: { invitations: [{ email: "outro.invite@deskcomm.test", role: "agent" }] },
    });
    expect(res.status()).toBe(403);
  });

  test("4. token reuse: accepting 2x is idempotent (no duplicate membership)", async ({ browser }) => {
    const token = signInviteToken({
      invite_id: randomUUID(),
      email: inv.invitee_email,
      organization_id: inv.org_id,
      role: "agent",
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const ctx = await browser.newContext();
    ctx.on("page", esperarARevelacaoNasCargas);
    const page = await ctx.newPage();
    await login(page, inv.invitee_email);
    await page.goto(`/team/accept-invite/${token}`);
    await page.getByRole("button", { name: /Aceitar convite/i }).click();
    await page.waitForURL(/\/app\/inbox/);
    await page.goto(`/team/accept-invite/${token}`);
    await page.getByRole("button", { name: /Aceitar convite/i }).click();
    await page.waitForURL(/\/app\/inbox/);
    expect(await membershipCount()).toBe(1);
    await ctx.close();
  });

  test("5. already_member: reinvite someone who is already a member → failed already_member", async ({ browser }) => {
    const ctx = await browser.newContext();
    ctx.on("page", esperarARevelacaoNasCargas);
    const page = await ctx.newPage();
    await loginAdminTotp(page);
    const { failed } = await issueInvite(page, inv.invitee_email, "agent");
    expect(failed.some((f) => f.email === inv.invitee_email && f.reason === "already_member")).toBe(true);
    await ctx.close();
  });

  test("6. Expired token → Invalid or expired invitation", async ({ page }) => {
    const expired = signInviteToken({
      invite_id: randomUUID(),
      email: inv.invitee_email,
      organization_id: inv.org_id,
      role: "agent",
      exp: Math.floor(Date.now() / 1000) - 60,
    });
    await page.goto(`/team/accept-invite/${expired}`);
    await expect(page.getByRole("heading", { name: /inválido ou expirado/i })).toBeVisible();
  });

  test("7. tampered token (broken HMAC) → invalid", async ({ page }) => {
    const valid = signInviteToken({
      invite_id: randomUUID(),
      email: inv.invitee_email,
      organization_id: inv.org_id,
      role: "agent",
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const flipped = valid.slice(0, -1) + (valid.slice(-1) === "A" ? "B" : "A");
    await page.goto(`/team/accept-invite/${flipped}`);
    await expect(page.getByRole("heading", { name: /inválido ou expirado/i })).toBeVisible();
  });

  test("8. email does not match: logged in with another account → mismatch", async ({ page }) => {
    const valid = signInviteToken({
      invite_id: randomUUID(),
      email: inv.invitee_email,
      organization_id: inv.org_id,
      role: "agent",
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    await login(page, base.users.agent!.email);
    await page.goto(`/team/accept-invite/${valid}`);
    await expect(page.getByRole("heading", { name: /não corresponde/i })).toBeVisible();
  });

  test("9. unauthenticated → Login CTA, not opt-in form", async ({ page }) => {
    const valid = signInviteToken({
      invite_id: randomUUID(),
      email: inv.invitee_email,
      organization_id: inv.org_id,
      role: "agent",
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    await page.goto(`/team/accept-invite/${valid}`);
    await expect(page.getByRole("heading", { name: /Você foi convidado/i })).toBeVisible();
    await expect(page.getByRole("link", { name: "Already have an account? Sign in", exact: true })).toBeVisible();
  });

  test("10. without counting → the path exists and carries the invitation along with it", async ({ page }) => {
    const valid = signInviteToken({
      invite_id: randomUUID(),
      email: inv.invitee_email,
      organization_id: inv.org_id,
      role: "agent",
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    await page.goto(`/team/accept-invite/${valid}`);
    await page.getByRole("link", { name: "Create my account", exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`/signup\\?invite=${encodeURIComponent(valid)}`));
    await page.getByRole("link", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(`/team/accept-invite/${valid}`)}`);
    await expect(page.getByLabel("Email")).toHaveValue(inv.invitee_email);
    await page.getByRole("link", { name: "Create account", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/signup\\?invite=${encodeURIComponent(valid)}`));
    await expect(page.getByLabel("Email")).toHaveValue(inv.invitee_email);
  });

  test("11. signup with invitation does not ask for company, and blocks the email", async ({ page }) => {
    const valid = signInviteToken({
      invite_id: randomUUID(),
      email: inv.invitee_email,
      organization_id: inv.org_id,
      role: "agent",
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    await page.goto(`/signup?invite=${encodeURIComponent(valid)}`);
    await expect(page.getByLabel("Company name")).toHaveCount(0);
    const email = page.getByLabel("Email");
    await expect(email).toHaveValue(inv.invitee_email);
    await expect(email).toHaveAttribute("readonly", /.*/);
  });

  test("12. Expired invitation on signup notifies you, instead of opening a new company", async ({ page }) => {
    const expiredLocal = signInviteToken({
      invite_id: randomUUID(),
      email: inv.invitee_email,
      organization_id: inv.org_id,
      role: "agent",
      exp: Math.floor(Date.now() / 1000) - 60,
    });

    await page.goto(`/signup?invite=${encodeURIComponent(expiredLocal)}`);
    await expect(page.getByRole("alert").first()).toContainText(/expirou|não é mais válido/i);
    await expect(page.getByLabel("Company name")).toBeVisible();
  });

  const FRESH_EMAIL = `convite.pendente.${randomUUID().slice(0, 8)}@deskcomm.test`;

  test.beforeAll(async () => {
    const { error } = await svc.auth.admin.createUser({
      email: FRESH_EMAIL,
      password: base.password,
      email_confirm: true,
    });
    if (error && !/already/i.test(error.message)) throw error;
  });

  test("13. pending invitation appears in the Members tab, with status and who invited", async ({
    browser,
  }) => {
    const ctx = await browser.newContext();
    ctx.on("page", esperarARevelacaoNasCargas);
    const page = await ctx.newPage();
    await loginAdminTotp(page);
    const { acceptUrl } = await issueInvite(page, FRESH_EMAIL, "agent");
    expect(acceptUrl).toContain("/team/accept-invite/");

    await page.goto("/app/team");
    const row = page.getByRole("row", { name: new RegExp(FRESH_EMAIL, "i") });
    await expect(row).toBeVisible();
    await expect(row.getByText("Pending", { exact: true })).toBeVisible();
    await expect(row.getByText(/Não saiu/i)).toBeVisible();
    await expect(row.getByRole("button", { name: /Copiar link/i }).first()).toBeVisible();
    await ctx.close();
  });

  test("14. admin resends via line menu", async ({ browser }) => {
    const ctx = await browser.newContext();
    ctx.on("page", esperarARevelacaoNasCargas);
    const page = await ctx.newPage();
    await loginAdminTotp(page);
    await page.goto("/app/team");
    const row = page.getByRole("row", { name: new RegExp(FRESH_EMAIL, "i") });
    await row.getByRole("button", { name: /Ações/i }).click();
    await page.getByRole("menuitem", { name: /Reenviar/i }).click();
    await expect(page.getByText(/Convite reenviado/i)).toBeVisible();

    const { data: date } = await svc
      .from("team_invites")
      .select("resend_count")
      .eq("organization_id", inv.org_id)
      .eq("email", FRESH_EMAIL)
      .single();
    expect((date as { resend_count: number }).resend_count).toBeGreaterThanOrEqual(1);
    await ctx.close();
  });

  test("15. admin revokes; the token ceases to be valid even within the deadline", async ({ browser }) => {
    const adminCtx = await browser.newContext();
    adminCtx.on("page", esperarARevelacaoNasCargas);
    const adminPage = await adminCtx.newPage();
    await loginAdminTotp(adminPage);

    const listRes = await adminPage.request.get("/api/v1/team/invites");
    const list = (await listRes.json()) as {
      data: Array<{ email: string; accept_url: string | null }>;
    };
    const linkBefore = list.data.find((i) => i.email === FRESH_EMAIL)?.accept_url ?? "";
    expect(linkBefore).toContain("/team/accept-invite/");

    await adminPage.goto("/app/team");
    const row = adminPage.getByRole("row", { name: new RegExp(FRESH_EMAIL, "i") });
    await row.getByRole("button", { name: /Ações/i }).click();
    await adminPage.getByRole("menuitem", { name: /Revogar/i }).click();
    await adminPage.getByRole("button", { name: /^Revogar$/ }).click();
    await expect(adminPage.getByText(/Convite revogado/i)).toBeVisible();

    const { data: date } = await svc
      .from("team_invites")
      .select("revoked_at")
      .eq("organization_id", inv.org_id)
      .eq("email", FRESH_EMAIL)
      .single();
    expect((date as { revoked_at: string | null }).revoked_at).not.toBeNull();
    await adminCtx.close();

    const inviteeCtx = await browser.newContext();
    inviteeCtx.on("page", esperarARevelacaoNasCargas);
    const ip = await inviteeCtx.newPage();
    await ip.goto("/login");
    await ip.locator("#email").fill(FRESH_EMAIL);
    await ip.locator("#password").fill(base.password);
    await ip.getByRole("button", { name: "Log in", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await inviteeCtx.cookies()).some((c) => c.name.startsWith("sb-deskcomm-auth")),
        { timeout: 40_000 },
      )
      .toBe(true);
    await ip.goto(new URL(linkBefore).pathname);
    await ip.getByRole("button", { name: /Aceitar convite/i }).click();

    await expect(
      ip.locator('p[role="alert"]'),
      "a tela não disse nada ao convidado: o aceite foi recusado em silêncio",
    ).toContainText(/revogado|vencido|não foi possível/i);

    await expect(ip).toHaveURL(/\/team\/accept-invite\//);
    expect(
      (
        await svc
          .from("user_organizations")
          .select("user_id")
          .eq("organization_id", inv.org_id)
          .eq("user_id", (await svc.auth.admin.listUsers()).data.users.find(
            (u) => (u.email ?? "").toLowerCase() === FRESH_EMAIL.toLowerCase(),
          )?.id ?? "00000000-0000-4000-8000-000000000000")
      ).data ?? [],
      "o convite revogado criou vínculo mesmo assim",
    ).toEqual([]);
    await inviteeCtx.close();
  });
});

function tokenPath(acceptUrl: string): string {
  const t = tokenOf(acceptUrl);
  return `/team/accept-invite/${t}`;
}


test("new invitation: toggle registration/login, confirm in Mailpit and only join the invited team", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const email = uniqueEmail("convite-lote");
  const password = "SenhaForte!123";
  const before = await svc.auth.admin.listUsers({ page: 1, perPage: 1000 });
  expect(before.error).toBeNull();
  expect(before.data.users.some((u) => u.email === email)).toBe(false);
  const adminCtx = await browser.newContext();
  adminCtx.on("page", esperarARevelacaoNasCargas);
  const adminPage = await adminCtx.newPage();
  const ctx = await browser.newContext();
  ctx.on("page", esperarARevelacaoNasCargas);
  const page = await ctx.newPage();
  let userId: string | undefined;
  try {
    await loginAdminTotp(adminPage);
    const { acceptUrl, failed } = await issueInvite(adminPage, email, "agent");
    expect(failed).toEqual([]);
    const token = tokenOf(acceptUrl);
    expect(Boolean(token)).toBe(true);
    const adulterado = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    await page.goto(`/login?next=${encodeURIComponent(`/team/accept-invite/${adulterado}`)}&email=${encodeURIComponent(email)}`);
    await expect(page.getByLabel("Email")).toHaveValue("");

    await page.goto(`/team/accept-invite/${token}`);
    await page.getByRole("link", { name: "Create my account", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/signup" && url.searchParams.get("invite") === token);
    await expect(page.getByLabel("Company name")).toHaveCount(0);
    await expect(page.getByLabel("Email")).toHaveValue(email);
    fs.mkdirSync("evidence/lote-bugfixes-01a178b3", { recursive: true });
    await page.screenshot({ path: "evidence/lote-bugfixes-01a178b3/convite-01-cadastro.png" });
    await page.getByRole("link", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("next") === `/team/accept-invite/${token}`);
    await expect(page.getByLabel("Email")).toHaveValue(email);
    expect(new URL(page.url()).searchParams.get("next") === `/team/accept-invite/${token}`).toBe(true);
    await page.screenshot({ path: "evidence/lote-bugfixes-01a178b3/convite-02-login-preenchido.png" });
    await page.getByRole("link", { name: "Create account", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/signup" && url.searchParams.get("invite") === token);
    expect(new URL(page.url()).searchParams.get("invite") === token).toBe(true);
    await page.getByLabel("Your name").fill("Pessoa convidada sintética");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await expect(page.getByText("Confirm your email")).toBeVisible();
    await page.screenshot({ path: "evidence/lote-bugfixes-01a178b3/convite-03-confirmar-email.png" });

    const html = await waitForEmail(email, "Confirm your email");
    const link = extractAuthConfirmLink(html, baseURL!);
    expect(Boolean(new URL(link).searchParams.get("token_hash"))).toBe(true);
    await seguirLinkDeAcesso(page, link);
    await expect(page).toHaveURL(/\/app\//);
    const after = await svc.auth.admin.listUsers({ page: 1, perPage: 1000 });
    expect(after.error).toBeNull();
    const user = after.data.users.find((u) => u.email === email);
    expect(Boolean(user?.email_confirmed_at)).toBe(true);
    userId = user!.id;
    const links = await svc.from("user_organizations").select("organization_id,role").eq("user_id", userId).is("revoked_at", null);
    expect(links.error).toBeNull();
    expect(links.data).toEqual([{ organization_id: inv.org_id, role: "agent" }]);
    const invitation = await svc.from("team_invites").select("accepted_at,accepted_by").eq("organization_id", inv.org_id).eq("email", email).single();
    expect(invitation.error).toBeNull();
    expect(Boolean(invitation.data?.accepted_at)).toBe(true);
    expect(invitation.data?.accepted_by).toBe(userId);
    expect((await page.request.get("/api/v1/contacts?limit=1")).status()).toBe(200);
    await page.screenshot({ path: "evidence/lote-bugfixes-01a178b3/convite-04-equipe-certa.png" });
  } finally {
    if (!userId) {
      const created = await svc.auth.admin.listUsers({ page: 1, perPage: 1000 });
      userId = created.data.users.find((u) => u.email === email)?.id;
    }
    expect((await svc.from("team_invites").delete().eq("organization_id", inv.org_id).eq("email", email)).error).toBeNull();
    if (userId) expect((await svc.auth.admin.deleteUser(userId)).error).toBeNull();
    await ctx.close();
    await adminCtx.close();
  }
});
