import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import fixture from "../fixtures/resend-da-organizacao.json";
import { test, expect, type Page } from "./helpers/test";
import {
  encerrarFilhosDaProvaDeEmail,
  executarFilhoDaProvaDeEmail,
} from "./helpers/filho-da-prova-de-email";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const RECEIVER = "http://127.0.0.1:3997";
const EVIDENCE = path.join(process.cwd(), "evidence/email-da-organizacao");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

type Creds = {
  password: string;
  org_id: string;
  users: { admin: { id: string; email: string } };
  admin_totp: { secret: string };
};
type Received = {
  metodo: string;
  caminho: string;
  authorization_sha256?: string;
  corpo?: Record<string, unknown>;
};

function databaseLocal() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!url || !service || !["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
    throw new Error("A prova de e-mail exige o Supabase local doCI.");
  }
  return createClient<Database>(url, service, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function signIn(page: Page, creds: Creds) {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.admin.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/);
  await page.waitForTimeout(msUntilNextTotpWindow() + 200);
  await page.locator('input[aria-label="Dígito 1"]').click();
  await page.keyboard.type(generateTotp(creds.admin_totp.secret), { delay: 40 });
  await page.waitForURL(/\/app\//);
}

async function switchValue(page: Page, orgId: string, name: string) {
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  const selector = page.getByTestId("tenant-switcher");
  await expect(selector).toBeInViewport();
  await selector.click();
  const destination = page.getByTestId(`tenant-switcher-item-${orgId}`);
  await expect(destination).toBeInViewport();
  await destination.click({ timeout: 5_000 });
  await page.waitForURL(/\/app\/inbox(?:\?|$)/);
  await expect(page.getByTestId("tenant-switcher")).toHaveAttribute(
    "aria-label",
    `Organização: ${name}`,
  );
  await expect(page.getByTestId("organization-transition")).toHaveCount(0);
}

async function openBrandByMenu(page: Page) {
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.locator('a[href="/app/settings/marca"]').click();
  await expect(page.locator("#org_resend_api_key")).toBeVisible();
}

async function connect(page: Page, key: string, from: string) {
  await page.locator("#org_resend_api_key").fill(key);
  await page.locator("#org_resend_from_email").fill(from);
  await page.getByRole("button", { name: "Connect Resend account", exact: true }).click();
}

async function receipts(): Promise<Received[]> {
  const r = await fetch(`${RECEIVER}/__duble/recebidos`, { signal: AbortSignal.timeout(5_000) });
  if (!r.ok) throw new Error("O receiver persistente não devolveu os recibos.");
  const body = (await r.json()) as { requisicoes: Received[] };
  return body.requisicoes;
}

test.afterEach(async () => {
  await encerrarFilhosDaProvaDeEmail();
});

test("admin connects and reloads without secret, checks DNS, sends via two accounts and disconnects", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const creds = JSON.parse(
    readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8"),
  ) as Creds;
  expect(
    Boolean(creds.admin_totp?.secret && creds.users.admin.id && creds.org_id),
    "seed de admin/MFA ausente",
  ).toBe(true);
  expect(process.env.RESEND_BASE_URL).toBe(RECEIVER);
  const db = databaseLocal();
  const original = await db
    .from("organizations")
    .select("display_name")
    .eq("id", creds.org_id)
    .single();
  if (original.error || !original.data?.display_name)
    throw new Error("Não foi possível confirmar o nome atual da organização original.");
  const nameOriginal = original.data.display_name;
  const suffix = randomUUID();
  const names = [
    `Empresa a sintética ${suffix.slice(0, 8)}`,
    `Empresa b sintética ${suffix.slice(0, 8)}`,
  ];
  const ids: string[] = [];
  const responses: Promise<void>[] = [];
  const bodies: string[] = [];
  const children: { pid: number; closed_before_cleanup: true }[] = [];
  const stages: string[] = [];
  const shots: { name: string; bytes: Buffer }[] = [];
  let evidence: Record<string, unknown> | null = null;
  let lastCipher = "";
  page.on("requestfinished", (request) => {
    if (new URL(request.url()).pathname === "/app/settings/marca") {
      responses.push(
        request
          .response()
          .then((response) => response?.text())
          .then((body) => {
            if (body !== undefined) bodies.push(body);
          })
          .catch(() => undefined),
      );
    }
  });
  const count = async (id: string) => {
    const r = await db
      .from("organization_resend_accounts")
      .select("organization_id", { count: "exact", head: true })
      .eq("organization_id", id);
    if (r.error || r.count === null) throw new Error("A contagem real da conta falhou.");
    return r.count;
  };
  const inSecret = async () => {
    await Promise.all(responses);
    expect(bodies.length > 0, "nenhuma resposta de tela foi observada").toBe(true);
    const all = [...bodies, await page.content()];
    for (const body of all) {
      for (const key of [...Object.values(fixture.errors), fixture.a.key, fixture.b.key]) {
        expect(body.includes(key), "uma chave apareceu no retorno da tela").toBe(false);
      }
      if (lastCipher)
        expect(
          body.includes(lastCipher.replace(/^\\x/, "")),
          "ciphertext apareceu no retorno da tela",
        ).toBe(false);
    }
    await expect(page.locator("#org_resend_api_key")).toHaveValue("");
  };
  const capture = async (name: string) => {
    shots.push({ name, bytes: await page.screenshot({ fullPage: true }) });
    stages.push(name);
  };
  const run = async (id: string, subject: string) => {
    const receipt = await executarFilhoDaProvaDeEmail(
      ["--import", "tsx", "scripts/provas/enviar-email-da-organizacao.ts"],
      { organization_id: id, recipient: `prova-${suffix}@destino.email-e2e.invalid`, subject },
    );
    children.push({ pid: receipt.pid, closed_before_cleanup: receipt.closed_before_cleanup });
    return receipt.result;
  };
  mkdirSync(EVIDENCE, { recursive: true });
  try {
    const pa = await db
      .from("platform_admins")
      .select("user_id", { count: "exact", head: true })
      .eq("user_id", creds.users.admin.id)
      .is("revoked_at", null);
    expect(
      pa.error === null && pa.count === 0,
      "o admin da prova não pode ser platform admin",
    ).toBe(true);
    for (const [index, name] of ["a", "b"].entries()) {
      const org = await db
        .from("organizations")
        .insert({
          slug: `e2e-email-resend-${name}-${suffix.slice(0, 8)}`,
          legal_name: names[index]!,
          display_name: names[index]!,
          onboarded_at: new Date().toISOString(),
          settings: {
            branding: {
              email_from_name: `Empresa ${name} sintética`,
              email_reply_to: `resposta@empresa-${name}.email-e2e.invalid`,
            },
          },
        })
        .select("id")
        .single();
      if (org.error || !org.data) throw new Error("Não foi possível criar organização própria.");
      ids.push(org.data.id);
      const member = await db
        .from("user_organizations")
        .insert({
          organization_id: org.data.id,
          user_id: creds.users.admin.id,
          role: "admin",
          accepted_at: new Date().toISOString(),
        });
      if (member.error) throw new Error("Não foi possível associar o admin à organização própria.");
    }
    await signIn(page, creds);
    await switchValue(page, ids[0]!, names[0]!);
    await openBrandByMenu(page);
    await expect(page.getByText("No Resend account connected.", { exact: true })).toBeVisible();
    expect(await count(ids[0]!)).toBe(0);

    const beforeInvalid = (await receipts()).filter((r) => r.caminho.startsWith("/domains")).length;
    await connect(page, fixture.a.key, `bad<sender@${fixture.a.domain}`);
    await expect(
      page.getByText("Use an email address like contact@yourcompany.com", { exact: true }),
    ).toBeVisible();
    expect((await receipts()).filter((r) => r.caminho.startsWith("/domains")).length).toBe(
      beforeInvalid,
    );
    expect(await count(ids[0]!)).toBe(0);
    const errors = [
      [
        fixture.errors.permission,
        "This key doesn't allow querying domains. Create a Full Access key in Resend and try again.",
      ],
      [
        fixture.errors.pending,
        `O domínio ${fixture.a.domain} ainda não está verificado na sua conta Resend. Verifique os registros dele no painel da Resend e tente de novo.`,
      ],
      [
        fixture.errors.disabled,
        "Sending is disabled for this domain in Resend. Enable it in the Resend dashboard and try again.",
      ],
      [
        fixture.errors.unavailable,
        "I couldn't query Resend right now. Try again in a moment.",
      ],
    ] as const;
    for (const [key, expected] of errors) {
      await connect(page, key, fixture.a.from);
      await expect(page.getByText(expected, { exact: true })).toBeVisible();
      expect(await count(ids[0]!)).toBe(0);
    }
    await page.locator("#org_resend_api_key").fill("");
    await capture("01-recusas-nao-gravam.png");

    await connect(page, fixture.a.key, fixture.a.from);
    await expect(
      page.getByText("Resend account connected. Automation emails go out through it now.", {
        exact: true,
      }),
    ).toBeVisible();
    await page.reload();
    await expect(page.locator("#org_resend_from_email")).toHaveValue(fixture.a.from);
    const account = await db
      .from("organization_resend_accounts")
      .select("*")
      .eq("organization_id", ids[0]!)
      .single();
    if (account.error || !account.data) throw new Error("A conta conectada não foi lida do banco.");
    expect(account.data.api_key_last4).toBe(fixture.a.key.slice(-4));
    lastCipher = account.data.api_key_ciphertext;
    const decrypted = decryptKey({
      ciphertext: byteaToBuffer(account.data.api_key_ciphertext),
      iv: byteaToBuffer(account.data.api_key_iv),
      tag: byteaToBuffer(account.data.api_key_tag),
    });
    expect(decrypted === fixture.a.key, "a cifra real não recupera a chave da conta").toBe(true);
    await inSecret();
    await capture("02-conectada-reload-sem-chave.png");

    await page.getByRole("button", { name: "Check", exact: true }).click();
    await expect(page.getByText("Domain verified in Resend", { exact: true })).toBeVisible();
    await expect(
      page.getByText(`outbound.${fixture.a.domain}`, { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText("Missing", { exact: true }).first()).toBeVisible();
    await capture("03-verificado-e-dns-ausente-distintos.png");
    const subjectLocal = `prova-email-${randomUUID()}`;
    expect(await run(ids[0]!, subjectLocal)).toMatchObject({
      ok: true,
      status: "success",
      via: "resend",
    });
    const post = (await receipts()).filter(
      (r) => r.metodo === "POST" && r.caminho === "/emails" && r.corpo?.subject === subjectLocal,
    );
    expect(post).toHaveLength(1);
    expect(post[0]).toMatchObject({
      authorization_sha256: sha(`Bearer ${fixture.a.key}`),
      corpo: {
        from: `Empresa a sintética <${fixture.a.from}>`,
        reply_to: "resposta@empresa-a.email-e2e.invalid",
      },
    });
    expect(
      Array.isArray(post[0]!.corpo!.to) ? post[0]!.corpo!.to : [post[0]!.corpo!.to],
    ).toEqual([`prova-${suffix}@destino.email-e2e.invalid`]);

    const bad = await db
      .from("organization_resend_accounts")
      .update({ api_key_ciphertext: "\\x00" })
      .eq("organization_id", ids[0]!);
    if (bad.error) throw new Error("Não foi possível preparar a cifra inválida própria.");
    await page.reload();
    await expect(page.locator("#org_resend_from_email")).toHaveValue(fixture.a.from);
    expect(await count(ids[0]!)).toBe(1);
    const subjectBad = `prova-email-${randomUUID()}`;
    expect(await run(ids[0]!, subjectBad)).toMatchObject({
      ok: false,
      status: "failed",
      error: "conta_de_email_indisponivel",
    });
    expect(
      (await receipts()).filter(
        (r) => r.metodo === "POST" && r.caminho === "/emails" && r.corpo?.subject === subjectBad,
      ),
    ).toHaveLength(0);
    const restore = await db
      .from("organization_resend_accounts")
      .update({ api_key_ciphertext: account.data.api_key_ciphertext })
      .eq("organization_id", ids[0]!);
    if (restore.error) throw new Error("Não foi possível restaurar a conta própria.");

    await switchValue(page, ids[1]!, names[1]!);
    await openBrandByMenu(page);
    await expect(page.getByText("No Resend account connected.", { exact: true })).toBeVisible();
    await expect(page.locator("#org_resend_from_email")).toHaveValue("");
    await connect(page, fixture.b.key, fixture.b.from);
    await expect(
      page.getByText("Resend account connected. Automation emails go out through it now.", {
        exact: true,
      }),
    ).toBeVisible();
    await page.reload();
    await expect(page.locator("#org_resend_from_email")).toHaveValue(fixture.b.from);
    expect(await count(ids[0]!)).toBe(1);
    expect(await count(ids[1]!)).toBe(1);
    await inSecret();
    const subjectB = `prova-email-${randomUUID()}`;
    expect(await run(ids[1]!, subjectB)).toMatchObject({
      ok: true,
      status: "success",
      via: "resend",
    });
    const postB = (await receipts()).filter(
      (r) => r.metodo === "POST" && r.caminho === "/emails" && r.corpo?.subject === subjectB,
    );
    expect(postB).toHaveLength(1);
    expect(postB[0]).toMatchObject({
      authorization_sha256: sha(`Bearer ${fixture.b.key}`),
      corpo: {
        from: `Empresa b sintética <${fixture.b.from}>`,
        reply_to: "resposta@empresa-b.email-e2e.invalid",
      },
    });
    expect(
      Array.isArray(postB[0]!.corpo!.to) ? postB[0]!.corpo!.to : [postB[0]!.corpo!.to],
    ).toEqual([`prova-${suffix}@destino.email-e2e.invalid`]);
    expect(post[0]!.authorization_sha256 === postB[0]!.authorization_sha256).toBe(false);
    await capture("05-outra-empresa-outro-remetente.png");
    await switchValue(page, ids[0]!, names[0]!);
    await openBrandByMenu(page);
    await expect(page.locator("#org_resend_from_email")).toHaveValue(fixture.a.from);
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    await expect(page.getByText("No Resend account connected.", { exact: true })).toBeVisible();
    await page.reload();
    expect(await count(ids[0]!)).toBe(0);
    expect(await count(ids[1]!)).toBe(1);
    await inSecret();
    await capture("06-desconectada-vizinha-preservada.png");
    await switchValue(page, creds.org_id, nameOriginal);
    evidence = {
      candidate_sha: process.env.CANDIDATO_SHA ?? null,
      checkout_sha: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      run_id: process.env.GITHUB_RUN_ID ?? null,
      observed_at: new Date().toISOString(),
      transport: "receiver HTTP sintético persistente3997; sem entrega paga/caixa postal",
      action_boundary: "execute real send_email + banco; sem cron/fila",
      organizations: [...ids],
      same_admin_two_tenants: true,
      pngs: stages,
      children,
      http: [...post, ...postB],
      invalid_cipher: {
        configured_rows: 1,
        action_status: "failed",
        error: "conta_de_email_indisponivel",
        outgoing_posts: 0,
      },
      response_bodies_checked: bodies.length,
    };
  } finally {
    await encerrarFilhosDaProvaDeEmail();
    await page.close();
    const cleanupFailed: string[] = [];
    for (const id of ids) {
      const removed = await db
        .from("organizations")
        .delete()
        .eq("id", id)
        .like("slug", "e2e-email-resend-%")
        .select("id");
      if (removed.error || !removed.data || removed.data.length !== 1) cleanupFailed.push(id);
    }
    if (cleanupFailed.length) throw new Error("Cleanup da organização própria falhou.");
  }
  for (const shot of shots) writeFileSync(path.join(EVIDENCE, shot.name), shot.bytes);
  writeFileSync(
    path.join(EVIDENCE, "recibo.json"),
    JSON.stringify(
      {
        ...evidence,
        cases_passed: 1,
        cleanup_organizations_removed: true,
        finished_at: new Date().toISOString(),
      },
      null,
      2,
    ) + "\n",
  );
});
