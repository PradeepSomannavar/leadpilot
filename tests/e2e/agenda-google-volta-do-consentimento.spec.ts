import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "./helpers/test";

const CALLBACK = "/api/v1/agenda/google/callback";
const RAIZ = process.cwd();

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
}

function lerCreds(): Creds {
  const p = path.join(RAIZ, ".e2e-creds.json");
  if (!fs.existsSync(p)) {
    throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  }
  return JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
}

async function entrar(page: import("@playwright/test").Page, creds: Creds) {
  // `manager`, como nas specs irmãs: o `admin` do seed tem TOTP, e a tela de 2FA
  // não é o assunto aqui.
  const usuario = creds.users.manager;
  if (!usuario) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(usuario.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

async function destinoDaPonte(resposta: { text(): Promise<string> }): Promise<string> {
  const corpo = await resposta.text();
  const m = /location\.replace\((["'])(.*?)\1\)/.exec(corpo);
  return m?.[2] ?? corpo;
}

test.describe("a volta do consentimento do Google chega ao sistema", () => {
  test("o callback não é mais barrado pelo proxy antes de existir", async ({ request }) => {
    // Sem cookie NENHUM — é literalmente a condição da volta do Google, e era
    // aqui que o produto respondia 401 em toda instalação.
    const r = await request.get(`${CALLBACK}?error=access_denied`, { maxRedirects: 0 });

    expect(
      r.status(),
      "o proxy voltou a barrar o callback: sem entrada em PUBLIC_PATHS o fluxo do " +
        "Google não completa em instalação nenhuma",
    ).not.toBe(401);

    expect(r.status()).toBe(200);
    expect(await destinoDaPonte(r)).toContain("/app/agenda?erro=conexao_cancelada");
  });

  test("a ida emite o vínculo, e a volta com ele é reconhecida", async ({ page, context }) => {
    const creds = lerCreds();
    await entrar(page, creds);

    // A IDA, pela tela, como a pessoa faz.
    const ida = await page.request.get("/api/v1/agenda/google/connect", { maxRedirects: 0 });
    const destino = ida.headers()["location"] ?? "";

    // Instalação sem credencial do Google devolve para a Agenda com o aviso —
    // e aí não há consentimento a testar. Pular é honesto; fingir que passou não.
    test.skip(
      !destino.includes("accounts.google.com"),
      "esta instalação não tem credencial do Google cadastrada — nada a consentir",
    );

    const state = new URL(destino).searchParams.get("state");
    expect(state, "a ida não levou `state` — o resto da spec não mede nada sem ele").toBeTruthy();

    const vinculo = (await context.cookies()).find((c) => c.name === "crm_oauth_bind");
    expect(
      vinculo,
      "a ida não emitiu o cookie de vínculo; sem ele a volta não tem como ser reconhecida",
    ).toBeTruthy();
    expect(vinculo!.sameSite, "o vínculo precisa ser Lax — Strict não viaja na volta").toBe("Lax");
    expect(vinculo!.httpOnly).toBe(true);

    // A VOLTA, como o Google a faz: contexto novo, SEM sessão, só com o vínculo.
    // dispensa-da-espera: o contexto só faz request de API (`anonimo.request.get`), nunca abre página.
    const anonimo = await page.context().browser()!.newContext();
    await anonimo.addCookies([{ ...vinculo!, sameSite: "Lax" }]);
    const volta = await anonimo.request.get(`${CALLBACK}?code=codigo-de-teste&state=${state}`, {
      maxRedirects: 0,
    });

    expect(volta.status(), "a volta foi barrada — o conserto do proxy regrediu").not.toBe(401);
    const destinoDaVolta = await destinoDaPonte(volta);

    // O que NÃO pode aparecer: a mensagem de "não consigo verificar quem voltou".
    // Ela é o desfecho de vínculo ausente ou não-casando, e o vínculo está aqui.
    expect(
      destinoDaVolta,
      "o vínculo não foi reconhecido: ou ele não é lido, ou é conferido depois da " +
        "queima do nonce, ou a assinatura mudou de um lado só",
    ).not.toContain("retorno_nao_verificavel");

    await anonimo.close();
  });

  test("volta SEM o vínculo é recusada — a proteção não sumiu junto com o 401", async ({
    request,
  }) => {
    const r = await request.get(`${CALLBACK}?code=x&state=forjado`, { maxRedirects: 0 });
    // 200 e não 307: página-ponte. Ver o comentário do caso acima.
    expect(r.status()).toBe(200);
    expect(await destinoDaPonte(r)).toContain("erro=retorno_nao_verificavel");
  });
});
