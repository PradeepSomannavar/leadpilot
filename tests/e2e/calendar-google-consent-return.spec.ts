import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "./helpers/test";

const CALLBACK = "/api/v1/agenda/google/callback";
const root = process.cwd();

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) {
    throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  }
  return JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
}

async function signIn(page: import("@playwright/test").Page, credentialsLocal1: credentials) {
  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

async function destinationOfBridge(response: { text(): Promise<string> }): Promise<string> {
  const body = await response.text();
  const m = /location\.replace\((["'])(.*?)\1\)/.exec(body);
  return m?.[2] ?? body;
}

test.describe("the return of Google's consent reaches the system", () => {
  test("the callback is no longer blocked by the proxy before it exists", async ({ request }) => {
    const r = await request.get(`${CALLBACK}?error=access_denied`, { maxRedirects: 0 });

    expect(
      r.status(),
      "o proxy voltou a barrar o callback: sem entrada em PUBLIC_PATHS o fluxo do " +
        "Google não completa em instalação nenhuma",
    ).not.toBe(401);

    expect(r.status()).toBe(200);
    expect(await destinationOfBridge(r)).toContain("/app/agenda?erro=conexao_cancelada");
  });

  test("the departure emits the bond, and the return with it is recognized", async ({ page, context }) => {
    const credentialsLocal1 = readcredentials();
    await signIn(page, credentialsLocal1);

    const ida = await page.request.get("/api/v1/agenda/google/connect", { maxRedirects: 0 });
    const destination = ida.headers()["location"] ?? "";

    test.skip(
      !destination.includes("accounts.google.com"),
      "esta instalação não tem credencial do Google cadastrada — nada a consentir",
    );

    const state = new URL(destination).searchParams.get("state");
    expect(state, "a ida não levou `state` — o resto da spec não mede nada sem ele").toBeTruthy();

    const bond = (await context.cookies()).find((c) => c.name === "crm_oauth_bind");
    expect(
      bond,
      "a ida não emitiu o cookie de vínculo; sem ele a volta não tem como ser reconhecida",
    ).toBeTruthy();
    expect(bond!.sameSite, "o vínculo precisa ser Lax — Strict não viaja na volta").toBe("Lax");
    expect(bond!.httpOnly).toBe(true);


    // dispensa-da-espera: this context only makes API requests; it never opens a page.
    const anonimo = await page.context().browser()!.newContext();
    await anonimo.addCookies([{ ...bond!, sameSite: "Lax" }]);
    const returns = await anonimo.request.get(`${CALLBACK}?code=codigo-de-teste&state=${state}`, {
      maxRedirects: 0,
    });

    expect(returns.status(), "a volta foi barrada — o conserto do proxy regrediu").not.toBe(401);
    const destinationOfReturns = await destinationOfBridge(returns);

    expect(
      destinationOfReturns,
      "o vínculo não foi reconhecido: ou ele não é lido, ou é conferido depois da " +
        "queima do nonce, ou a assinatura mudou de um lado só",
    ).not.toContain("retorno_nao_verificavel");

    await anonimo.close();
  });

  test("return WITHOUT the link is refused — the protection did not disappear along with the 401", async ({
    request,
  }) => {
    const r = await request.get(`${CALLBACK}?code=x&state=forjado`, { maxRedirects: 0 });
    expect(r.status()).toBe(200);
    expect(await destinationOfBridge(r)).toContain("erro=retorno_nao_verificavel");
  });
});
