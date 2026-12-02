import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

import { esperarARevelacaoNasCargas, test, expect, type Page, type Locator } from "./helpers/test";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "logo-moldura-tema-escuro");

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
    return !c.users?.dono || !c.dono_totp?.secret || !c.org_id;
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

function chunk(type: string, date: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(date.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), date]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, crc]);
}

function pngSolido(side: number, color: [number, number, number], borderTransparent = false): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows: Buffer[] = [];
  for (let y = 0; y < side; y++) {
    const row = Buffer.alloc(1 + side * 4);
    for (let x = 0; x < side; x++) {
      row[1 + x * 4] = color[0];
      row[2 + x * 4] = color[1];
      row[3 + x * 4] = color[2];
      row[4 + x * 4] =
        borderTransparent && (x < 12 || y < 12 || x >= side - 12 || y >= side - 12) ? 0 : 255;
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

const PNG_BLUE_NAVY = pngSolido(64, [16, 24, 64]);


interface Box {
  readonly x: number;
  readonly y: number;
  readonly largura: number;
  readonly altura: number;
}

interface Frame {
  readonly tagDoPai: string;
  readonly classeDoPai: string;
  readonly fundo: string;
  readonly padding: readonly number[];
  readonly sombra: string;
  readonly raio: string;
  readonly caixaDoPai: Box;
  readonly caixaDoLogo: Box;
}

const px = (s: string): number => Number.parseFloat(s) || 0;

async function measureFrame(logo: Locator): Promise<Frame> {
  await expect(logo).toBeVisible({ timeout: 15_000 });
  const bruto = await logo.evaluate((el) => {
    const pai = el.parentElement as HTMLElement;
    const cs = getComputedStyle(pai);
    const rp = pai.getBoundingClientRect();
    const rl = el.getBoundingClientRect();
    return {
      tagDoPai: pai.tagName.toLowerCase(),
      classeDoPai: typeof pai.className === "string" ? pai.className : "",
      fundo: cs.backgroundColor,
      padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft],
      sombra: cs.boxShadow,
      raio: cs.borderRadius,
      caixaDoPai: { x: rp.x, y: rp.y, largura: rp.width, altura: rp.height },
      caixaDoLogo: { x: rl.x, y: rl.y, largura: rl.width, altura: rl.height },
    };
  });
  return { ...bruto, padding: bruto.padding.map(px) };
}

function channels(color: string): { r: number; g: number; b: number; a: number } | null {
  const m = color.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?/);
  if (!m) return null;
  return { r: +m[1]!, g: +m[2]!, b: +m[3]!, a: m[4] === undefined ? 1 : +m[4]! };
}

function backgroundELight(color: string): boolean {
  const c = channels(color);
  if (!c || c.a < 0.9) return false;
  return c.r >= 200 && c.g >= 200 && c.b >= 200;
}

function backgroundETransparent(color: string): boolean {
  const c = channels(color);
  return c !== null && c.a === 0;
}

async function themeOfPage(page: Page): Promise<string | null> {
  return page.evaluate(() => document.documentElement.getAttribute("data-theme"));
}

async function chooseThemeByScreen(page: Page, target: "dark" | "light"): Promise<void> {
  const button = page.getByRole("button", { name: /^Tema:/ });
  await expect(button, "o controle de tema não está na tela").toBeVisible({ timeout: 15_000 });
  for (let i = 0; i < 4; i++) {
    if ((await themeOfPage(page)) === target) return;
    await button.click();
    await page.waitForTimeout(150);
  }
  throw new Error(
    `o controle de tema não chegou em "${target}" em 4 cliques ` +
      `(data-theme=${await themeOfPage(page)})`,
  );
}

type Escopo = "instalacao" | "organizacao";

async function loginWithTotp(page: Page, email: string, secret: string): Promise<void> {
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
      throw new Error(`o desafio de MFA de ${email} não terminou em 60s (url=${page.url()})`);
    }
    await page.waitForTimeout(msUntilNextTotpWindow() + 200);
  }
  throw new Error(`MFA falhou depois de 2 tentativas para ${email} (url=${page.url()})`);
}

async function upload(
  page: Page,
  escopo: Escopo,
  file: { nome: string; mime: string; bytes: Buffer },
  theme: "claro" | "escuro" = "claro",
): Promise<void> {
  await expect(
    page.locator(`[data-campo-de-logo='${escopo}'][data-hidratado]`),
    `o campo de logo da camada "${escopo}" não hidratou`,
  ).toBeVisible({ timeout: 15_000 });
  const entrada = theme === "escuro" ? `#logo-escuro-${escopo}` : `#logo-${escopo}`;
  const response = page.waitForResponse(
    (r) => r.url().includes("/api/v1/marca/logo") && r.request().method() === "POST",
  );
  await page.locator(entrada).setInputFiles({
    name: file.nome,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  expect((await response).ok()).toBe(true);
  await expect(page.getByText(/logo atualizado/i).last()).toBeVisible({ timeout: 15_000 });
}

async function removesLogoIfThere(page: Page, screen: string, escopo: Escopo): Promise<void> {
  await page.goto(screen);
  const field = page.locator(`[data-campo-de-logo='${escopo}'][data-hidratado]`);
  await expect(field).toBeVisible();
  for (const name of [/^remover logo escuro$/i, /^remover$/i]) {
    const removes = field.getByRole("button", { name: name });
    if ((await removes.count()) === 0) continue;
    const response = page.waitForResponse(
      (r) => r.url().includes("/api/v1/marca/logo") && r.request().method() === "DELETE",
    );
    await removes.click();
    expect((await response).ok()).toBe(true);
    await expect(removes).toHaveCount(0);
  }
}

function evidence(name: string): string {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  return path.join(EVIDENCE, name);
}

function write(name: string, dado: unknown): void {
  fs.writeFileSync(evidence(name), JSON.stringify(dado, null, 2) + "\n", "utf8");
}

function headerOfBar(page: Page): Locator {
  return page.locator("aside > div").first();
}

async function measureBox(target: Locator): Promise<Box> {
  await expect(target).toBeVisible({ timeout: 15_000 });
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, largura: r.width, altura: r.height };
  });
}


test.describe.configure({ mode: "serial" });

test.describe("the logo frame in the dark theme", () => {
  test.setTimeout(120_000);

  const secret = (): string => {
    const s = creds.dono_totp?.secret;
    expect(s, "sem `dono_totp` no .e2e-creds.json — rode seed-e2e-credentials.ts").toBeTruthy();
    return s!;
  };

  test("(1) DARK theme + SHIPPED logo: sidebar paints light frame", async ({
    page,
  }) => {
    await loginWithTotp(page, creds.users.dono!.email, secret());

    await page.goto("/admin/marca");
    await upload(page, "instalacao", {
      nome: "logo-azul-marinho.png",
      mime: "image/png",
      bytes: PNG_BLUE_NAVY,
    });

    await page.goto("/app/inbox");
    await chooseThemeByScreen(page, "dark");
    expect(await themeOfPage(page), "o <html> não ficou no tema escuro").toBe("dark");

    const logo = page.locator("aside img").first();
    const m = await measureFrame(logo);
    write("1-barra-escuro.json", m);
    await page.screenshot({ path: evidence("1-barra-escuro.png") });

    expect(
      backgroundELight(m.fundo),
      `a moldura não foi pintada: o pai do <img> tem background-color=${m.fundo} ` +
        `(tag=${m.tagDoPai}, classe="${m.classeDoPai}")`,
    ).toBe(true);
    expect(
      m.padding.every((p) => p > 0),
      `a moldura não tem folga: padding=${m.padding}`,
    ).toBe(true);
    expect(m.sombra, "a moldura não tem sombra").not.toBe("none");

    expect(m.caixaDoPai.largura).toBeGreaterThan(m.caixaDoLogo.largura);
    expect(m.caixaDoPai.altura).toBeGreaterThan(m.caixaDoLogo.altura);
    expect(m.caixaDoPai.x).toBeLessThanOrEqual(m.caixaDoLogo.x);
    expect(m.caixaDoPai.y).toBeLessThanOrEqual(m.caixaDoLogo.y);
  });

  test("(2) CLEAR theme + logo SHIPPED: NO frame — classes are `dark:`", async ({
    page,
  }) => {
    await loginWithTotp(page, creds.users.dono!.email, secret());
    await page.goto("/app/inbox");
    await chooseThemeByScreen(page, "light");
    expect(await themeOfPage(page)).toBe("light");

    const m = await measureFrame(page.locator("aside img").first());
    write("2-barra-claro.json", m);
    await page.screenshot({ path: evidence("2-barra-claro.png") });

    expect(
      backgroundETransparent(m.fundo),
      `no tema claro o logo ganhou fundo pintado (${m.fundo}) — as classes deveriam ser só \`dark:\``,
    ).toBe(true);
    expect(m.padding, "no tema claro a moldura não pode ter folga").toEqual([0, 0, 0, 0]);
    expect(m.sombra, "no tema claro a moldura não pode ter sombra").toBe("none");
  });

  test("(3) the INPUT SCREEN repeats the two measurements, without any session", async ({ browser }) => {
    for (const theme of ["dark", "light"] as const) {
      const context = await browser.newContext();
      context.on("page", esperarARevelacaoNasCargas);
      try {
        const pageLocal = await context.newPage();
        await pageLocal.addInitScript((t) => window.localStorage.setItem("deskcomm-theme", t), theme);
        await pageLocal.goto("/login");
        expect(await themeOfPage(pageLocal), `a fachada não ficou em ${theme}`).toBe(theme);

        const m = await measureFrame(pageLocal.getByTestId("logo-da-fachada"));
        write(`3-fachada-${theme}.json`, m);
        await pageLocal.screenshot({ path: evidence(`3-fachada-${theme}.png`) });

        if (theme === "dark") {
          expect(
            backgroundELight(m.fundo),
            `a fachada no escuro desenhou o logo CRU (fundo=${m.fundo}) — o defeito ` +
              `volta inteiro na tela de primeira impressão`,
          ).toBe(true);
          expect(
            m.padding.every((p) => p > 0),
            `fachada escura sem folga: ${m.padding}`,
          ).toBe(true);
          expect(m.caixaDoPai.largura).toBeGreaterThan(m.caixaDoLogo.largura);
          expect(m.caixaDoPai.altura).toBeGreaterThan(m.caixaDoLogo.altura);
        } else {
          expect(
            backgroundETransparent(m.fundo),
            `a fachada no claro ganhou moldura (${m.fundo})`,
          ).toBe(true);
          expect(m.padding).toEqual([0, 0, 0, 0]);
        }
      } finally {
        await context.close();
      }
    }
  });

  test("(4) branded screen PREVIEW predicts what the app draws", async ({ page }) => {
    await loginWithTotp(page, creds.users.dono!.email, secret());
    await page.goto("/admin/marca");

    const dark = await measureFrame(page.locator("[data-previa-do-logo='escuro'] img"));
    const light = await measureFrame(page.locator("[data-previa-do-logo='claro'] img"));
    write("4-previa-escura.json", dark);
    write("4-previa-clara.json", light);
    await page.screenshot({ path: evidence("4-previa.png"), fullPage: true });

    expect(
      backgroundELight(dark.fundo),
      `a prévia da aparência ESCURA mostra o logo cru (fundo=${dark.fundo}) — ela deixa ` +
        `de prever o que o app desenha, e o operador aprova uma coisa e recebe outra`,
    ).toBe(true);
    expect(dark.padding.every((p) => p > 0)).toBe(true);
    expect(
      backgroundETransparent(light.fundo),
      `a prévia da aparência CLARA ganhou moldura (${light.fundo}) — o app não desenha isso`,
    ).toBe(true);
  });

  test("(5) THE BORDER: in the dark, the PRODUCT brand does not receive a frame", async ({ page }) => {
    await loginWithTotp(page, creds.users.dono!.email, secret());
    await removesLogoIfThere(page, "/admin/marca", "instalacao");

    await page.goto("/app/inbox");
    await chooseThemeByScreen(page, "dark");
    expect(await themeOfPage(page)).toBe("dark");

    const bar = page.locator("aside").first();
    await expect(
      bar.locator("img"),
      "ainda há um <img> na barra — o logo enviado não foi removido, e o caso mediria outra coisa",
    ).toHaveCount(0, { timeout: 15_000 });

    const brand = bar.getByRole("img", { name: "DeskcommCRM" });
    await expect(
      brand,
      "a barra não caiu no ramo `marcaDoProduto` — sem ele não há fronteira para medir",
    ).toBeVisible({ timeout: 15_000 });

    const chain = await brand.evaluate((el) => {
      const saida: { tag: string; classe: string; fundo: string; padding: string }[] = [];
      let inValue = el as HTMLElement | null;
      while (inValue && inValue.tagName.toLowerCase() !== "aside") {
        const cs = getComputedStyle(inValue);
        saida.push({
          tag: inValue.tagName.toLowerCase(),
          classe: typeof inValue.className === "string" ? inValue.className : "",
          fundo: cs.backgroundColor,
          padding: `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
        });
        inValue = inValue.parentElement;
      }
      return saida;
    });
    write("5-marca-do-produto-escuro.json", chain);
    await page.screenshot({ path: evidence("5-marca-do-produto-escuro.png") });

    const withFrame = chain.filter((n) => backgroundELight(n.fundo));
    expect(
      withFrame,
      `a marca do PRODUTO ganhou moldura clara no tema escuro — é o remédio dado a quem ` +
        `não tem a doença, e quebra o visual que já existia: ${JSON.stringify(withFrame)}`,
    ).toEqual([]);
  });

  test("(6) THE OWNER'S CONDITION: without a logo sent, the header does not change rectangle", async ({
    page,
  }) => {
    await loginWithTotp(page, creds.users.dono!.email, secret());
    await page.goto("/app/inbox");

    await chooseThemeByScreen(page, "light");
    const lightLocal = await measureBox(headerOfBar(page));
    await page.screenshot({ path: evidence("6-cabecalho-claro.png") });

    await chooseThemeByScreen(page, "dark");
    const darkLocal = await measureBox(headerOfBar(page));
    await page.screenshot({ path: evidence("6-cabecalho-escuro.png") });

    write("6-cabecalho-sem-logo.json", { claro: lightLocal, escuro: darkLocal });

    expect(
      darkLocal,
      `o cabeçalho da barra MUDOU de retângulo entre os temas numa instalação SEM logo ` +
        `enviado — claro=${JSON.stringify(lightLocal)} escuro=${JSON.stringify(darkLocal)}`,
    ).toEqual(lightLocal);
    expect(darkLocal.altura, "o cabeçalho deixou de ser `h-14` (56px)").toBe(56);
    expect(darkLocal.y, "o cabeçalho saiu do topo da barra").toBe(0);
  });

  test("(7) two logos: real theme change, facade and independent removal", async ({
    page,
    browser,
  }) => {
    await loginWithTotp(page, creds.users.dono!.email, secret());
    await removesLogoIfThere(page, "/app/settings/marca", "organizacao");
    await removesLogoIfThere(page, "/admin/marca", "instalacao");
    const light = { nome: "logo-claro.png", mime: "image/png", bytes: PNG_BLUE_NAVY };
    const dark = {
      nome: "logo-escuro.png",
      mime: "image/png",
      bytes: pngSolido(64, [255, 255, 255], true),
    };
    await upload(page, "instalacao", light);
    await upload(page, "instalacao", dark, "escuro");
    const previewLight = page.locator("[data-previa-do-logo='claro'] img");
    const previewDark = page.locator("[data-previa-do-logo='escuro'] img");
    await expect(previewDark).toBeVisible();
    const urlLight = await previewLight.getAttribute("src");
    const urlDark = await previewDark.getAttribute("src");
    expect(urlDark).toBeTruthy();
    expect(urlDark).not.toBe(urlLight);
    expect(backgroundETransparent((await measureFrame(previewDark)).fundo)).toBe(true);
    await page.screenshot({ path: evidence("7-duas-artes-previa.png"), fullPage: true });

    await page.goto("/app/inbox");
    for (const theme of ["dark", "light"] as const) {
      await chooseThemeByScreen(page, theme);
      const logo = page.locator("aside img:visible").first();
      await expect(logo).toHaveAttribute("src", (theme === "dark" ? urlDark : urlLight)!);
      expect(backgroundETransparent((await measureFrame(logo)).fundo)).toBe(true);
      await page.screenshot({ path: evidence(`7-barra-${theme}.png`) });
      const context = await browser.newContext();
      context.on("page", esperarARevelacaoNasCargas);
      try {
        const fachada = await context.newPage();
        await fachada.addInitScript((t) => localStorage.setItem("deskcomm-theme", t), theme);
        await fachada.goto("/login");
        const logoPublic = fachada.getByTestId(
          theme === "dark" ? "logo-escuro-da-fachada" : "logo-da-fachada",
        );
        await expect(logoPublic).toHaveAttribute("src", (theme === "dark" ? urlDark : urlLight)!);
        expect(backgroundETransparent((await measureFrame(logoPublic)).fundo)).toBe(true);
        await fachada.screenshot({ path: evidence(`7-login-${theme}.png`) });
      } finally {
        await context.close();
      }
    }
    await page.goto("/admin/marca");
    const response = page.waitForResponse(
      (r) => r.url().includes("tema=escuro") && r.request().method() === "DELETE",
    );
    await page.getByRole("button", { name: "Remove dark logo", exact: true }).click();
    expect((await response).ok()).toBe(true);
    await expect(page.locator("[data-previa-do-logo='escuro'] img")).toHaveAttribute(
      "src",
      urlLight!,
    );
    await expect
      .poll(
        async () => {
          const m = await measureFrame(page.locator("[data-previa-do-logo='escuro'] img"));
          return backgroundELight(m.fundo)
            ? "claro"
            : `${m.fundo} em <${m.tagDoPai} class="${m.classeDoPai}">`;
        },
        { message: "moldura branca atrás do logo claro na prévia escura", timeout: 5_000 },
      )
      .toBe("claro");
    await page.reload();
    await expect(page.locator("[data-previa-do-logo='claro'] img")).toHaveAttribute(
      "src",
      urlLight!,
    );
  });

  test.afterAll(async ({ browser }) => {
    const context = await browser.newContext();
    context.on("page", esperarARevelacaoNasCargas);
    try {
      const pageLocal = await context.newPage();
      await loginWithTotp(pageLocal, creds.users.dono!.email, secret());
      await removesLogoIfThere(pageLocal, "/admin/marca", "instalacao");
    } finally {
      await context.close();
    }
  });
});
