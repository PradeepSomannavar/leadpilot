import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

import { esperarARevelacaoNasCargas, test, expect, type Page, type Browser, type Locator } from "./helpers/test";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { TAMANHO_MAXIMO_DO_LOGO } from "@/lib/branding/logo";
import { lerPng, montarPng, ruidoQuantizado } from "../helpers/png-sintetico";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "marca-logo");

interface E2ECreds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
  admin_totp?: { factor_id: string; secret: string };
  dono_totp?: { factor_id: string; secret: string };
}

function loadCreds(): E2ECreds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
    return !c.users?.dono || !c.admin_totp?.secret || !c.dono_totp?.secret || !c.org_id;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  execFileSync("npx", ["tsx", "scripts/seed-e2e-system-update.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
}

const creds = loadCreds();

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, dateLocal: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(dateLocal.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), dateLocal]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, crc]);
}

function pngSolido(side: number, color: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows: Buffer[] = [];
  for (let y = 0; y < side; y++) {
    const row = Buffer.alloc(1 + side * 3);
    for (let x = 0; x < side; x++) {
      row[1 + x * 3] = color[0];
      row[2 + x * 3] = color[1];
      row[3 + x * 3] = color[2];
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const PNG_OF_PLATFORM = pngSolido(48, [0x1d, 0x4e, 0xd8]);
const PNG_OF_ORGANIZATION = pngSolido(48, [0xd8, 0x4e, 0x1d]);
const SVG_DISFARCADO = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><script>fetch("/x")</script><rect width="48" height="48"/></svg>',
  "utf8",
);

const BOX_OF_DESIGNER = { x: 416, y: 369, largura: 704, altura: 286 };
const FURO_OF_DESIGNER = { x: 100, y: 60, lado: 24 };

function pngOfDesigner(): Buffer {
  const [width, height] = [1536, 1024];
  const rgba = ruidoQuantizado(width, height, 0x1671);
  const c = BOX_OF_DESIGNER;
  const f = FURO_OF_DESIGNER;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [rx, ry] = [x - c.x, y - c.y];
      const inLogo = rx >= 0 && rx < c.largura && ry >= 0 && ry < c.altura;
      const inFuro = rx >= f.x && rx < f.x + f.lado && ry >= f.y && ry < f.y + f.lado;
      rgba[(y * width + x) * 4 + 3] = inLogo && !inFuro ? 255 : 0;
    }
  }
  return Buffer.from(montarPng(width, height, rgba));
}


async function loginComTotp(page: Page, email: string, secret: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click({ timeout: 15_000 });
  await page.waitForURL(/\/login\/mfa/);

  const digit1 = page.locator('input[aria-label="Dígito 1"]');
  const refusal = page.locator("form").getByRole("alert");

  for (let attempt = 0; attempt < 2; attempt++) {
    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await digit1.click({ timeout: 15_000 });
    await page.keyboard.type(generateTotp(secret), { delay: 40 });

    const outcome = await Promise.race([
      page.waitForURL(/\/app\//, { timeout: 60_000 }).then(
        () => "entrou" as const,
        () => "sem-desfecho" as const,
      ),
      refusal.waitFor({ state: "visible", timeout: 60_000 }).then(
        () => "recusado" as const,
        () => "sem-desfecho" as const,
      ),
    ]);
    if (outcome === "entrou") return;
    if (outcome === "sem-desfecho") {
      throw new Error(
        `o desafio de MFA de ${email} não terminou em 60s: a URL não virou /app/… ` +
          `e o formulário não recusou. url=${page.url()}`,
      );
    }
    await page.waitForTimeout(msUntilNextTotpWindow() + 200);
  }
  throw new Error(`MFA falhou depois de 2 tentativas para ${email} (url=${page.url()})`);
}

type Escopo = "instalacao" | "organizacao";

async function subir(page: Page, escopo: Escopo, file: {
  nome: string;
  mime: string;
  bytes: Buffer;
}): Promise<void> {
  await expect(
    page.locator(`[data-campo-de-logo='${escopo}'][data-hidratado]`),
    `o campo de logo da camada "${escopo}" não hidratou — pôr o arquivo agora não dispara nada`,
  ).toBeVisible({ timeout: 15_000 });
  await page.locator(`#logo-${escopo}`).setInputFiles({
    name: file.nome,
    mimeType: file.mime,
    buffer: file.bytes,
  });
}

async function removesLogoIfThere(page: Page, screen: string, escopo: Escopo): Promise<void> {
  await page.goto(screen);
  const removes = page
    .locator(`[data-campo-de-logo='${escopo}']`)
    .getByRole("button", { name: /^remover$/i });
  if ((await removes.count()) === 0) return;
  await removes.click();
  await expect(page.getByText(/logo removido/i)).toBeVisible({ timeout: 15_000 });
}

interface LogoInScreen {
  readonly src: string;
  readonly altura: number;
  readonly larguraNatural: number;
}

async function measureImage(img: Locator): Promise<LogoInScreen> {
  await expect(img).toBeVisible();
  await img.evaluate(
    (el) =>
      new Promise<void>((resolves) => {
        const image = el as HTMLImageElement;
        if (image.complete) return resolves();
        image.addEventListener("load", () => resolves(), { once: true });
        image.addEventListener("error", () => resolves(), { once: true });
        setTimeout(() => resolves(), 10_000);
      }),
  );
  return img.evaluate((el) => ({
    src: (el as HTMLImageElement).src,
    altura: el.getBoundingClientRect().height,
    larguraNatural: (el as HTMLImageElement).naturalWidth,
  }));
}

async function logoDaBarra(page: Page): Promise<LogoInScreen | null> {
  await expect(
    page,
    `saiu de /app — ${page.url()}. A barra não sumiu: a PÁGINA é outra ` +
      `(redirect de auth, onboarding, suspensão, 403 ou o gate de MFA).`,
  ).toHaveURL(/\/app(\/|$)/, { timeout: 15_000 });

  const casca = page.locator("aside").first();
  await expect(
    casca,
    `a casca do app não montou em /app — ${page.url()}. Sem <aside> não há o que medir.`,
  ).toBeAttached({ timeout: 15_000 });

  const img = casca.locator("img").first();
  try {
    await expect(img).toBeAttached({ timeout: 5_000 });
  } catch {
    return null;
  }
  return measureImage(img);
}

function downloaded(logo: LogoInScreen, where: string): void {
  expect(
    logo.larguraNatural,
    `${where}: o <img> tem src mas o bitmap veio vazio — o navegador não baixou do bucket público`,
  ).toBeGreaterThan(0);
}

async function aindaNaTelaDeMarca(page: Page, route: RegExp, escopo: Escopo): Promise<void> {
  await expect(
    page,
    `a página não é mais ${route} — url=${page.url()}. O toast de sucesso não desmente ` +
      `isto: ele mora no layout raiz e sobrevive à troca de rota.`,
  ).toHaveURL(route, { timeout: 15_000 });
  await expect(
    page.locator(`[data-campo-de-logo='${escopo}']`),
    `a rota é ${route} mas o campo de logo da camada "${escopo}" não está montado`,
  ).toBeAttached({ timeout: 15_000 });
}

interface Layer {
  readonly tela: string;
  readonly rota: RegExp;
  readonly papel: "dono" | "admin";
  readonly arquivo: { nome: string; mime: string; bytes: Buffer };
}

const CAMADAS: Record<Escopo, Layer> = {
  instalacao: {
    tela: "/admin/marca",
    rota: /\/admin\/marca(\/|$)/,
    papel: "dono",
    arquivo: { nome: "logo-da-plataforma.png", mime: "image/png", bytes: PNG_OF_PLATFORM },
  },
  organizacao: {
    tela: "/app/settings/marca",
    rota: /\/app\/settings\/marca(\/|$)/,
    papel: "admin",
    arquivo: { nome: "logo-da-empresa.png", mime: "image/png", bytes: PNG_OF_ORGANIZATION },
  },
};

function credentialOfLayer(escopo: Escopo): { email: string; secret: string } {
  const { papel: role } = CAMADAS[escopo];
  const email = role === "dono" ? creds.users.dono?.email : creds.users.admin?.email;
  const secret = (role === "dono" ? creds.dono_totp : creds.admin_totp)?.secret;
  expect(
    email,
    `sem \`${role}\` em \`users\` do .e2e-creds.json — rode seed-e2e-credentials.ts`,
  ).toBeTruthy();
  expect(
    secret,
    `sem \`${role}_totp\` no .e2e-creds.json — rode seed-e2e-credentials.ts`,
  ).toBeTruthy();
  return { email: email!, secret: secret! };
}

async function signInInLayer(page: Page, escopo: Escopo): Promise<void> {
  const { email, secret } = credentialOfLayer(escopo);
  await loginComTotp(page, email, secret);
}

async function subirLogoDaCamada(page: Page, escopo: Escopo): Promise<void> {
  const layer = CAMADAS[escopo];
  await page.goto(layer.tela);
  await expect(
    page.locator(`[data-campo-de-logo='${escopo}'][data-hidratado]`),
    `o campo de logo da camada "${escopo}" não apareceu em ${layer.tela}`,
  ).toBeVisible({ timeout: 15_000 });
  await subir(page, escopo, layer.arquivo);
  await expect(page.getByText(/logo atualizado/i)).toBeVisible({ timeout: 15_000 });
  await aindaNaTelaDeMarca(page, layer.rota, escopo);
}

async function barraMostraLogoDe(
  page: Page,
  pathInBucket: string,
  where: string,
): Promise<LogoInScreen> {
  await expect(
    page.locator("aside").first().locator("img").first(),
    `${where}: a barra lateral não passou a mostrar o logo da camada — esperava um src ` +
      `com "brand-logos/${pathInBucket}" e há outro (ou nenhum)`,
  ).toHaveAttribute("src", new RegExp(`brand-logos/${pathInBucket}`), { timeout: 15_000 });
  const logo = await logoDaBarra(page);
  expect(logo, `${where}: a barra tem o src certo no HTML mas nenhum <img> medível`).not.toBeNull();
  downloaded(logo!, where);
  return logo!;
}

async function logoOfLogin(browser: Browser): Promise<LogoInScreen | null> {
  const context = await browser.newContext();
  context.on("page", esperarARevelacaoNasCargas);
  try {
    const pageLocal = await context.newPage();
    await pageLocal.goto("/login");
    const img = pageLocal.getByTestId("logo-da-fachada");
    try {
      await expect(img).toBeAttached({ timeout: 5_000 });
    } catch {
      return null;
    }
    return await measureImage(img);
  } finally {
    await context.close();
  }
}

const PREFIX_PUBLIC = "/storage/v1/object/public/brand-logos/";

function evidence(name: string): string {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  return path.join(EVIDENCE, name);
}

async function proveTamanhosInFachada(browser: Browser): Promise<void> {
  for (const theme of ["light", "dark"] as const) {
    for (const widthOfScreen of [360, 1280]) {
      const context = await browser.newContext({
        viewport: { width: widthOfScreen, height: 900 },
        colorScheme: theme,
      });
      context.on("page", esperarARevelacaoNasCargas);
      try {
        await context.addInitScript(
          (value) => localStorage.setItem("deskcomm-theme", value),
          theme,
        );
        const pageLocal = await context.newPage();
        await pageLocal.goto("/login");
        const img = pageLocal.getByTestId("logo-da-fachada");
        await expect(img).toBeVisible();
        for (const [width, height] of [
          [368, 182],
          [256, 256],
          [640, 80],
          [64, 512],
          [32, 16],
        ]) {
          const measurement = await img.evaluate(
            async (elementLocal, size) => {
              const canvas = document.createElement("canvas");
              canvas.width = size.largura;
              canvas.height = size.altura;
              const pincel = canvas.getContext("2d")!;
              pincel.fillStyle = "#276ba4";
              pincel.fillRect(0, 0, canvas.width, canvas.height);
              const image = elementLocal as HTMLImageElement;
              image.src = canvas.toDataURL("image/png");
              await image.decode();
              const box = image.getBoundingClientRect();
              return { largura: box.width, altura: box.height };
            },
            { largura: width!, altura: height! },
          );
          const scale = Math.min(1, 192 / width!, 80 / height!);
          expect(
            measurement.largura,
            `${theme}/${widthOfScreen}: largura de ${width}×${height}`,
          ).toBeCloseTo(width! * scale, 1);
          expect(
            measurement.altura,
            `${theme}/${widthOfScreen}: altura de ${width}×${height}`,
          ).toBeCloseTo(height! * scale, 1);
          expect(
            await pageLocal.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          ).toBe(true);
        }
        await pageLocal.screenshot({ path: evidence(`tamanho-logo-${theme}-${widthOfScreen}.png`) });
      } finally {
        await context.close();
      }
    }
  }
}


test.describe("the logo moved up the screen reaches the screen", () => {
  test.setTimeout(180_000);

  test("custom CSS saved on screen appears at login and can be removed", async ({
    page,
    browser,
  }) => {
    const secret = creds.dono_totp?.secret;
    expect(secret, "sem `dono_totp` no .e2e-creds.json — rode seed-e2e-credentials.ts").toBeTruthy();
    await loginComTotp(page, creds.users.dono!.email, secret!);
    await page.goto("/admin/marca");

    const editor = page.locator("#custom_css");
    await expect(editor).toBeVisible();
    await editor.fill(".text-muted-foreground { color: rgb(1, 2, 3); }");
    await page.getByRole("button", { name: "Save CSS", exact: true }).click();
    await expect(page.getByText("Custom CSS saved.")).toBeVisible({ timeout: 15_000 });

    const visitor = await browser.newContext();
    visitor.on("page", esperarARevelacaoNasCargas);
    try {
      const pageLogin = await visitor.newPage();
      await pageLogin.goto("/login");
      await expect
        .poll(() =>
          pageLogin.locator("#marca-css-personalizado").evaluate((element) => element.textContent ?? ""),
        )
        .toContain(":root:root .text-muted-foreground");
      await expect
        .poll(() =>
          pageLogin.locator(".text-muted-foreground").first().evaluate((element) =>
            getComputedStyle(element).color,
          ),
        )
        .toBe("rgb(1, 2, 3)");
    } finally {
      await visitor.close();
      await page.goto("/admin/marca");
      await page.locator("#custom_css").fill("");
      await page.getByRole("button", { name: "Save CSS", exact: true }).click();
      await expect(page.getByText("Custom CSS saved.")).toBeVisible({ timeout: 15_000 });
    }
  });

  test("the name changed in /admin/marca reaches the login and the tab for those who did not enter", async ({
    page,
    browser,
  }) => {
    const secret = creds.dono_totp?.secret;
    expect(secret, "sem `dono_totp` no .e2e-creds.json — rode seed-e2e-credentials.ts").toBeTruthy();
    const name = `Marca E2E ${Date.now().toString(36)}`;
    const hidratado = page.locator("[data-campo-de-logo='instalacao'][data-hidratado]");

    await loginComTotp(page, creds.users.dono!.email, secret!);
    await page.goto("/admin/marca");
    await expect(hidratado, "o formulário de marca não hidratou").toBeVisible({ timeout: 15_000 });
    const previous = await page.locator("#app_name").inputValue();

    try {
      await page.locator("#app_name").fill(name);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Brand saved.")).toBeVisible({ timeout: 15_000 });

      const visitor = await browser.newContext();
      visitor.on("page", esperarARevelacaoNasCargas);
      try {
        const login = await visitor.newPage();
        await login.goto("/login");
        await expect(login).toHaveTitle(`Entrar · ${name}`);
        await expect(login.getByText(name, { exact: true }).first()).toBeVisible();
      } finally {
        await visitor.close();
      }
    } finally {
      await page.goto("/admin/marca");
      await expect(hidratado).toBeVisible({ timeout: 15_000 });
      await page.locator("#app_name").fill(previous);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Brand saved.")).toBeVisible({ timeout: 15_000 });
    }
  });

  test("(1) the server owner uploads the logo and it appears in the sidebar", async ({ page }) => {
    const secret = creds.dono_totp?.secret;
    expect(secret, "sem `dono_totp` no .e2e-creds.json — rode seed-e2e-credentials.ts").toBeTruthy();
    await loginComTotp(page, creds.users.dono!.email, secret!);

    await page.goto("/admin/marca");
    await expect(page.locator("#logo-instalacao")).toBeVisible();
    await subir(page, "instalacao", {
      nome: "logo-da-plataforma.png",
      mime: "image/png",
      bytes: PNG_OF_PLATFORM,
    });
    await expect(page.getByText(/logo atualizado/i)).toBeVisible({ timeout: 15_000 });

    await aindaNaTelaDeMarca(page, /\/admin\/marca(\/|$)/, "instalacao");
    await expect(page.locator("[data-previa-do-logo='claro'] img")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator("[data-previa-do-logo='escuro'] img")).toBeVisible({
      timeout: 15_000,
    });
    await page.screenshot({ path: evidence("1-admin-marca-previa.png"), fullPage: true });

    await page.goto("/app/inbox");
    const bar = await logoDaBarra(page);
    expect(bar, "nenhuma <img> na barra lateral depois do upload").not.toBeNull();
    expect(bar!.src).toContain(`${PREFIX_PUBLIC}platform/`);
    downloaded(bar!, "barra lateral do dono");
    await page.screenshot({ path: evidence("2-sidebar-do-dono.png") });




    //









    //




    //


  });

  test("(2) whoever did NOT enter sees the owner's logo on the access screen — P0", async ({
    page,
    browser,
  }) => {
    await signInInLayer(page, "instalacao");
    await subirLogoDaCamada(page, "instalacao");

    await proveTamanhosInFachada(browser);

    const fachada = await logoOfLogin(browser);
    expect(fachada, "a tela de acesso não renderizou logo nenhum").not.toBeNull();
    expect(fachada!.src).toContain(`${PREFIX_PUBLIC}platform/`);
    downloaded(fachada!, "tela de acesso");

    const context = await browser.newContext();
    context.on("page", esperarARevelacaoNasCargas);
    const pageLocal = await context.newPage();
    await pageLocal.goto("/login");
    await pageLocal.screenshot({ path: evidence("3-login-deslogado.png"), fullPage: true });
    await context.close();



  });

  test("(3) the COMPANY logo changes its bar and DOES NOT leak onto the access screen", async ({
    page,
    browser,
  }) => {
    const ctxInstallation = await browser.newContext();
    ctxInstallation.on("page", esperarARevelacaoNasCargas);
    const pageInstallation = await ctxInstallation.newPage();
    try {
      await signInInLayer(pageInstallation, "instalacao");
      await subirLogoDaCamada(pageInstallation, "instalacao");

      await signInInLayer(page, "organizacao");
      await subirLogoDaCamada(page, "organizacao");

      await page.goto("/app/inbox");
      const bar = await barraMostraLogoDe(page, `${creds.org_id}/`, "barra lateral da empresa");
      expect(bar.src, "a barra lateral mostrou outro logo, não o da empresa").toContain(
        `${PREFIX_PUBLIC}${creds.org_id}/`,
      );
      await page.screenshot({ path: evidence("4-sidebar-da-empresa.png") });

      const inLogin = await logoOfLogin(browser);
      expect(inLogin, "a tela de acesso ficou sem logo depois do upload da empresa").not.toBeNull();
      expect(inLogin!.src).toContain(`${PREFIX_PUBLIC}platform/`);
      expect(inLogin!.src).not.toContain(`${PREFIX_PUBLIC}${creds.org_id}/`);



    } finally {
      await ctxInstallation.close();
    }
  });

  test("(4) SVG renamed to .png is rejected by BYTES, with reason stated", async ({ page }) => {
    await signInInLayer(page, "organizacao");
    await subirLogoDaCamada(page, "organizacao");

    await page.goto("/app/inbox");
    const before = await barraMostraLogoDe(page, `${creds.org_id}/`, "precondição do caso (4)");
    expect(before.src, "a barra lateral mostrou outro logo, não o da empresa").toContain(
      `${PREFIX_PUBLIC}${creds.org_id}/`,
    );

    await page.goto("/app/settings/marca");
    await subir(page, "organizacao", {
      nome: "logo.png",
      mime: "image/png",
      bytes: SVG_DISFARCADO,
    });
    const refusal = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: /SVG não é aceito como logo/i });
    await expect(refusal).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: evidence("5-svg-recusado.png"), fullPage: true });

    await page.goto("/app/inbox");
    const after = await logoDaBarra(page);
    expect(
      after,
      `a barra ficou sem logo depois de uma recusa (a recusa não escreve nada — ` +
        `se isto reprovar, o logo sumiu por outro caminho)`,
    ).not.toBeNull();
    expect(after!.src, "a recusa trocou o logo por outro").toBe(before.src);



  });

  test("(5) remove returns the logo on the bottom layer", async ({ page, browser }) => {
    const ctxInstallation = await browser.newContext();
    ctxInstallation.on("page", esperarARevelacaoNasCargas);
    const pageInstallation = await ctxInstallation.newPage();
    try {
      await signInInLayer(pageInstallation, "instalacao");
      await subirLogoDaCamada(pageInstallation, "instalacao");

      await signInInLayer(page, "organizacao");
      await subirLogoDaCamada(page, "organizacao");

      await page.goto("/app/inbox");
      await barraMostraLogoDe(page, `${creds.org_id}/`, "precondição do caso (5)");

      await page.goto("/app/settings/marca");
      const removes = page.locator("[data-campo-de-logo='organizacao']").getByRole("button", {
        name: /^remover$/i,
      });
      await expect(
        removes,
        "precondição: a empresa precisa entrar neste caso COM logo próprio — " +
          "quem o subiu foi este caso, três passos acima",
      ).toBeVisible();
      await removes.click();
      await expect(page.getByText(/logo removido/i)).toBeVisible({ timeout: 15_000 });

      await page.goto("/app/inbox");
      const bar = await barraMostraLogoDe(
        page,
        "platform/",
        "barra lateral depois de remover o logo da empresa",
      );
      expect(bar.src, "a barra lateral não voltou para o logo da instalação").toContain(
        `${PREFIX_PUBLIC}platform/`,
      );
      await page.screenshot({ path: evidence("6-volta-ao-da-instalacao.png") });




    } finally {
      await ctxInstallation.close();
    }
  });

  test("(6) the owner removes the facility's logo and the facade returns to what it was", async ({
    page,
    browser,
  }) => {
    await signInInLayer(page, "instalacao");
    await removesLogoIfThere(page, "/admin/marca", "instalacao");
    const fachadaBefore = await logoOfLogin(browser);
    await subirLogoDaCamada(page, "instalacao");

    const withLogo = await logoOfLogin(browser);
    expect(withLogo, "a fachada não mostrou o logo depois de o dono subi-lo").not.toBeNull();
    expect(withLogo!.src).toContain(`${PREFIX_PUBLIC}platform/`);
    downloaded(withLogo!, "tela de acesso depois de o dono subir o logo");

    await page.goto("/admin/marca");
    const removes = page.locator("[data-campo-de-logo='instalacao']").getByRole("button", {
      name: /^remover$/i,
    });
    await expect(
      removes,
      "precondição: a instalação precisa entrar neste caso COM logo próprio — " +
        "quem o subiu foi este caso, dois passos acima",
    ).toBeVisible();
    await removes.click();
    await expect(page.getByText(/logo removido/i)).toBeVisible({ timeout: 15_000 });

    const inLogin = await logoOfLogin(browser);
    if (fachadaBefore === null) {
      expect(
        inLogin === null || !inLogin.src.includes(PREFIX_PUBLIC),
        "a fachada ficou com o logo do bucket depois de o dono removê-lo",
      ).toBe(true);
    } else {
      expect(
        inLogin?.src,
        `a fachada não voltou ao estado de partida — antes era ${fachadaBefore.src}`,
      ).toBe(fachadaBefore.src);
    }
  });

  test("(7) just above the ceiling is cut and reduced in the browser, and what arrives fits", async ({
    page,
  }) => {
    const original = pngOfDesigner();
    expect(original.length, "a precondição: o arquivo passa do teto ANTES do ajuste").toBeGreaterThan(
      TAMANHO_MAXIMO_DO_LOGO,
    );

    await signInInLayer(page, "organizacao");
    await page.goto(CAMADAS.organizacao.tela);
    const response = page.waitForResponse(
      (r) => r.url().includes("/api/v1/marca/logo") && r.request().method() === "POST",
      { timeout: 30_000 },
    );
    await subir(page, "organizacao", {
      nome: "logo-do-designer.png",
      mime: "image/png",
      bytes: original,
    });
    const post = await response;
    expect(post.status(), "o servidor recusou o que o navegador ajustou").toBe(200);
    await expect(page.getByText(/logo atualizado/i)).toBeVisible({ timeout: 15_000 });

    const { data: date } = (await post.json()) as { data: { logo_url: string } };
    const recorded = await page.request.get(date.logo_url);
    expect(recorded.ok(), `o arquivo gravado não baixou: ${date.logo_url}`).toBe(true);
    const bytes = await recorded.body();
    expect(bytes.length, "o que chegou ao bucket passa do teto").toBeLessThanOrEqual(
      TAMANHO_MAXIMO_DO_LOGO,
    );

    const png = lerPng(bytes);
    expect([704, 640, 512], `largura gravada ${png.largura}`).toContain(png.largura);
    expect(
      Math.abs(png.largura / png.altura - BOX_OF_DESIGNER.largura / BOX_OF_DESIGNER.altura),
      `${png.largura}×${png.altura} não tem a proporção da caixa útil — o recorte não aconteceu`,
    ).toBeLessThan(0.02);

    const scale = png.largura / BOX_OF_DESIGNER.largura;
    const cx = Math.round((FURO_OF_DESIGNER.x + FURO_OF_DESIGNER.lado / 2) * scale);
    const cy = Math.round((FURO_OF_DESIGNER.y + FURO_OF_DESIGNER.lado / 2) * scale);
    expect(png.rgba[(cy * png.largura + cx) * 4 + 3], "o furo do logo perdeu a transparência").toBe(0);



  });

  test("the icon sent by the screen also identifies the installed application", async ({ page }) => {
    await signInInLayer(page, "instalacao");
    await page.goto("/admin/marca");
    await expect(page.locator("[data-campo-de-logo='instalacao'][data-hidratado]")).toBeVisible({
      timeout: 15_000,
    });
    const field = page.locator("[data-campo-do-icone-da-aba]");
    await expect(
      field.getByText("App and browser icon", { exact: true }),
    ).toBeVisible();
    try {
      await field
        .locator("input[type=file]")
        .setInputFiles({
          name: "icone-do-app.png",
          mimeType: "image/png",
          buffer: PNG_OF_PLATFORM,
        });
      await expect(page.getByText("Tab icon updated.", { exact: true })).toBeVisible({
        timeout: 15_000,
      });
      await expect(field.locator("[data-previa-do-icone='arquivo'] img")).toBeVisible();
      const manifest = await (await page.request.get("/manifest.webmanifest")).json();
      for (const [index, side] of [192, 512].entries()) {
        expect(manifest.icons[index].src).toContain("?v=platform%2F");
        const response = await page.request.get(manifest.icons[index].src);
        expect(response.status()).toBe(200);
        const png = await response.body();
        expect(png.readUInt32BE(16)).toBe(side);
        expect(png.readUInt32BE(20)).toBe(side);
        const image = lerPng(png);
        const centro = 4 * (Math.floor(side / 2) * side + Math.floor(side / 2));
        expect([...image.rgba.subarray(centro, centro + 3)]).toEqual([0x1d, 0x4e, 0xd8]);
      }
      await page.screenshot({ path: path.join(EVIDENCE, "icone-app-pela-tela.png") });
    } finally {
      const removes = field.getByRole("button", { name: "Remove icon", exact: true });
      if (await removes.count()) {
        await removes.click();
        await expect(page.getByText("Tab icon removed.", { exact: true })).toBeVisible({
          timeout: 15_000,
        });
      }
    }
    const manifest = await (await page.request.get("/manifest.webmanifest")).json();
    expect(manifest.icons[0].src).toBe("/app-icon/192");
  });

  test.afterAll(async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext();
    context.on("page", esperarARevelacaoNasCargas);
    try {
      const pageLocal = await context.newPage();
      await loginComTotp(pageLocal, creds.users.dono!.email, creds.dono_totp!.secret);
      await pageLocal.goto("/admin/marca");
      const cssCustom = pageLocal.locator("#custom_css");
      if ((await cssCustom.inputValue()) !== "") {
        await cssCustom.fill("");
        await pageLocal.getByRole("button", { name: "Save CSS", exact: true }).click();
        await expect(pageLocal.getByText("Custom CSS saved.")).toBeVisible({ timeout: 15_000 });
      }
      await removesLogoIfThere(pageLocal, "/app/settings/marca", "organizacao");
      await removesLogoIfThere(pageLocal, "/admin/marca", "instalacao");
    } finally {
      await context.close();
    }
  });
});
