import * as http from "node:http";
import type { AddressInfo } from "node:net";

import { test, expect } from "./helpers/test";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

function uploadSiteOfOut(destination: string): Promise<http.Server> {
  return new Promise((resolves) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><body>
        <a id="voltar" href="${destination}">voltar</a>
        <script>document.getElementById("voltar").click()</script>
      </body>`);
    });
    server.listen(0, "127.0.0.1", () => resolves(server));
  });
}

test("returning from social network authorization does not send it to /login and shows the outcome", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await loginAsAdmin(page, readCredentials());

  await page.goto("/app/connections?aba=sociais");
  await expect(page, "não cheguei logado em Conexões — o cenário não está montado").toHaveURL(
    /\/app\/connections/,
    { timeout: 20_000 },
  );

  const base = (baseURL ?? "http://localhost:3001").replace(/\/$/, "");
  const destination = `${base}/auth/social-return?connected=facebook&connect_token=SEGREDO`;
  const server = await uploadSiteOfOut(destination);
  const port = (server.address() as AddressInfo).port;

  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForURL(/\/(app\/connections|login)/, { timeout: 30_000 });

    const url = page.url();
    expect(
      url,
      `depois de voltar de um site externo, a pessoa parou em ${url}. Ela ESTAVA logada ` +
        "(o controle acima provou): o cookie SameSite=Strict não viajou no salto iniciado de fora.",
    ).not.toContain("/login");
    expect(url).toContain("/app/connections");
    expect(url).toContain("aba=sociais");
    expect(url, "a ponte refletiu o connect_token na URL").not.toContain("SEGREDO");

    await expect(page.getByText(/Autorização concluída/)).toBeVisible({ timeout: 20_000 });
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
