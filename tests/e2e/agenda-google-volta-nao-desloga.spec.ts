import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const RAIZ = path.resolve(__dirname, "../..");
const PORTA_DO_SITE_DE_FORA = 4599;

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
}

function lerCreds(): Creds {
  const p = path.join(RAIZ, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  return JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
}

async function entrar(page: Page, creds: Creds) {
  const usuario = creds.users.manager;
  if (!usuario) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(usuario.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

function subirSiteDeFora(destino: string): Promise<http.Server> {
  return new Promise((resolve) => {
    const servidor = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      // `location.href` numa navegação top-level, exatamente como o Google faz
      // ao devolver o usuário para o `redirect_uri`.
      res.end(`<!doctype html><meta charset="utf-8"><body>
        <a id="voltar" href="${destino}">voltar</a>
        <script>document.getElementById("voltar").click()</script>
      </body>`);
    });
    servidor.listen(PORTA_DO_SITE_DE_FORA, "127.0.0.1", () => resolve(servidor));
  });
}

test("voltar do consentimento não manda a pessoa para o /login", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const creds = lerCreds();
  await entrar(page, creds);

  // A sessão existe ANTES do salto — o controle positivo. Sem ele, um /login no
  // fim poderia significar "nunca esteve logado" em vez de "perdeu no salto".
  await page.goto("/app/agenda");
  await expect(page, "não cheguei logado na Agenda — o cenário não está montado").toHaveURL(
    /\/app\/agenda/,
    { timeout: 20_000 },
  );

  const base = (baseURL ?? "http://127.0.0.1:3001").replace(/\/$/, "");
  const destino = `${base}/api/v1/agenda/google/callback?state=invalido&code=invalido`;
  const servidor = await subirSiteDeFora(destino);

  try {
    await page.goto(`http://127.0.0.1:${PORTA_DO_SITE_DE_FORA}/`);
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
    await new Promise<void>((r) => servidor.close(() => r()));
  }
});
