import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  org_id: string;
  password: string;
  users: Record<string, { email: string }>;
}

function readCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  let c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!c.users?.manager) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  return c;
}

const creds = readCreds();
const suffix = `${process.pid}`.slice(-6);

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 30_000 });
}

async function scenario(page: Page, name: string, value: string, trecho: string): Promise<string> {
  const created = await page.request.post("/api/v1/contacts", {
    data: { display_name: name, source: "manual" },
  });
  expect(created.status(), "não deu para criar o contato").toBe(201);
  const contactId = ((await created.json()) as { data: { contact: { id: string } } }).data.contact.id;

  const script = `
    import { createClient } from "@supabase/supabase-js";
    import { proporDadoDoContato } from "@/lib/contacts/proposta-de-dado";
    import { credenciaisSupabaseDeTeste } from "./lib/env-de-teste";
    const c = credenciaisSupabaseDeTeste();
    const db = createClient(c.url, c.serviceRole, { auth: { autoRefreshToken: false, persistSession: false } });
    async function main() {
      const r = await proporDadoDoContato(db, {
        organizationId: ${JSON.stringify(creds.org_id)},
        contactId: ${JSON.stringify(contactId)},
        campo: "email",
        valor: ${JSON.stringify(value)},
        trecho: ${JSON.stringify(trecho)},
      });
      if (!r.criada) throw new Error("proposta não criada: " + JSON.stringify(r));
      console.info("PROPOSTA_OK");
    }
    void main();
  `;
  const tmp = path.join(process.cwd(), "scripts", `zz-proposta-${suffix}.ts`);
  fs.writeFileSync(tmp, script);
  try {
    const saida = execFileSync("npx", ["tsx", tmp], { encoding: "utf8" });
    expect(saida, "a proposta precisa ter sido criada de verdade").toContain("PROPOSTA_OK");
  } finally {
    fs.unlinkSync(tmp);
  }
  return contactId;
}

test.describe("the data that the customer said awaits confirmation", () => {
  test("appears on the record with the excerpt, and CONFIRM records", async ({ page }) => {
    await login(page);
    const email = `disse.${suffix}@exemplo.com.br`;
    const contactId = await scenario(
      page,
      `Cliente Proposta ${suffix}`,
      email,
      `pode anotar meu email: ${email}`,
    );

    await page.goto(`/app/contacts/${contactId}`);

    await expect(page.getByText(/o assistente ouviu isto na conversa/i)).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(/nada foi salvo ainda/i)).toBeVisible();

    await expect(page.getByText(`pode anotar meu email: ${email}`)).toBeVisible();

    const fichaBefore = await page.request.get(`/api/v1/contacts/${contactId}`);
    const before = (await fichaBefore.json()) as { data: { email?: string | null } };
    expect(before.data.email, "a IA não pode ter gravado").toBeFalsy();

    await page.getByRole("button", { name: /está certo, salvar/i }).click();

    await expect(page.getByText(/o assistente ouviu isto na conversa/i)).toHaveCount(0, {
      timeout: 20_000,
    });

    await expect(
      page.locator("header").getByText(email),
      "o e-mail confirmado tem de aparecer na FICHA, não só na citação",
    ).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await expect(page.locator("header").getByText(email)).toBeVisible({ timeout: 20_000 });

    await page.screenshot({ path: "evidence/spec-17/proposta-confirmada.png", fullPage: true });
  });

  test("DISCARD removes the screen without recording", async ({ page }) => {
    await login(page);
    const email = `errado.${suffix}@exemplo.com.br`;
    const contactId = await scenario(
      page,
      `Cliente Descarte ${suffix}`,
      email,
      `acho que era ${email}, mas não tenho certeza`,
    );

    await page.goto(`/app/contacts/${contactId}`);
    await expect(page.getByText(/o assistente ouviu isto na conversa/i)).toBeVisible({
      timeout: 20_000,
    });

    await page.getByRole("button", { name: /descartar/i }).click();
    await expect(page.getByText(/o assistente ouviu isto na conversa/i)).toHaveCount(0, {
      timeout: 20_000,
    });

    await page.reload();
    const ficha = await page.request.get(`/api/v1/contacts/${contactId}`);
    const date = (await ficha.json()) as { data: { email?: string | null } };
    expect(date.data.email, "descartar não pode gravar").toBeFalsy();
  });
});
