import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const root = path.resolve(__dirname, "../..");
const PORTADOSITEDEFORA = 4599;

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  return JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
}

async function signIn(page: Page, credentialsLocal1: credentials) {
  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

function uploadSiteOfOut(destination: string): Promise<http.Server> {
  return new Promise((resolves) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><body>
        <a id="voltar" href="${destination}">voltar</a>
        <script>document.getElementById("voltar").click()</script>
      </body>`);
    });
    server.listen(PORTADOSITEDEFORA, "127.0.0.1", () => resolves(server));
  });
}

test("returning from consent does not send the person to /login", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);

  await page.goto("/app/agenda");
  await expect(page, "não cheguei logado na Agenda — o cenário não está montado").toHaveURL(
    /\/app\/agenda/,
    { timeout: 20_000 },
  );

  const base = (baseURL ?? "http://127.0.0.1:3001").replace(/\/$/, "");
  const destination = `${base}/api/v1/agenda/google/callback?state=invalido&code=invalido`;
  const server = await uploadSiteOfOut(destination);

  try {
    await page.goto(`http://127.0.0.1:${PORTADOSITEDEFORA}/`);
    await page.waitForURL(/\/(app\/agenda|login)/, { timeout: 30_000 });

    const url = page.url();
    expect(
      url,
      `depois de voltar de um site externo, a pessoa parou em ${url}. Ela ESTAVA logada ` +
        "(o controle acima provou) e o callback não destrói sessão nenhuma — o que " +
        "acontece é o cookie SameSite=Strict não viajar num salto iniciado de fora. " +
        "Para quem usa, isso se lê como 'o sistema me deslogou'.",
    ).not.toContain("/login");
    expect(url).toContain("/app/agenda");

    await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
