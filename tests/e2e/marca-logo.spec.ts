import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

import { esperarARevelacaoNasCargas, test, expect, type Page, type Browser, type Locator } from "./helpers/test";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { TAMANHO_MAXIMO_DO_LOGO } from "@/lib/branding/logo";
import { lerPng, montarPng, ruidoQuantizado } from "../helpers/png-sintetico";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence", "marca-logo");

interface E2ECreds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
  admin_totp?: { factor_id: string; secret: string };
  dono_totp?: { factor_id: string; secret: string };
}

function loadCreds(): E2ECreds {
  const precisaSemear = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
    return !c.users?.dono || !c.admin_totp?.secret || !c.dono_totp?.secret || !c.org_id;
  };
  if (precisaSemear()) {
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

function chunk(tipo: string, dados: Buffer): Buffer {
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const corpo = Buffer.concat([Buffer.from(tipo, "latin1"), dados]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tamanho, corpo, crc]);
}

/** Um PNG sólido de `lado`×`lado`, RGB, sem transparência. */
function pngSolido(lado: number, cor: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(lado, 0);
  ihdr.writeUInt32BE(lado, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor
  const linhas: Buffer[] = [];
  for (let y = 0; y < lado; y++) {
    const linha = Buffer.alloc(1 + lado * 3);
    for (let x = 0; x < lado; x++) {
      linha[1 + x * 3] = cor[0];
      linha[2 + x * 3] = cor[1];
      linha[3 + x * 3] = cor[2];
    }
    linhas.push(linha);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(linhas))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const PNG_DA_PLATAFORMA = pngSolido(48, [0x1d, 0x4e, 0xd8]);
const PNG_DA_ORGANIZACAO = pngSolido(48, [0xd8, 0x4e, 0x1d]);
/** Um SVG legítimo com script — o arquivo que o produto tem de recusar. */
const SVG_DISFARCADO = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><script>fetch("/x")</script><rect width="48" height="48"/></svg>',
  "utf8",
);

const CAIXA_DO_DESIGNER = { x: 416, y: 369, largura: 704, altura: 286 };
const FURO_DO_DESIGNER = { x: 100, y: 60, lado: 24 };

function pngDoDesigner(): Buffer {
  const [largura, altura] = [1536, 1024];
  const rgba = ruidoQuantizado(largura, altura, 0x1671);
  const c = CAIXA_DO_DESIGNER;
  const f = FURO_DO_DESIGNER;
  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      const [rx, ry] = [x - c.x, y - c.y];
      const noLogo = rx >= 0 && rx < c.largura && ry >= 0 && ry < c.altura;
      const noFuro = rx >= f.x && rx < f.x + f.lado && ry >= f.y && ry < f.y + f.lado;
      rgba[(y * largura + x) * 4 + 3] = noLogo && !noFuro ? 255 : 0;
    }
  }
  return Buffer.from(montarPng(largura, altura, rgba));
}

// ── Helpers de tela ─────────────────────────────────────────────────────────

async function loginComTotp(page: Page, email: string, secret: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click({ timeout: 15_000 });
  await page.waitForURL(/\/login\/mfa/);

  const digito1 = page.locator('input[aria-label="Dígito 1"]');
  const recusa = page.locator("form").getByRole("alert");

  for (let tentativa = 0; tentativa < 2; tentativa++) {
    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await digito1.click({ timeout: 15_000 });
    await page.keyboard.type(generateTotp(secret), { delay: 40 });

    const desfecho = await Promise.race([
      page.waitForURL(/\/app\//, { timeout: 60_000 }).then(
        () => "entrou" as const,
        () => "sem-desfecho" as const,
      ),
      recusa.waitFor({ state: "visible", timeout: 60_000 }).then(
        () => "recusado" as const,
        () => "sem-desfecho" as const,
      ),
    ]);
    if (desfecho === "entrou") return;
    if (desfecho === "sem-desfecho") {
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

async function subir(page: Page, escopo: Escopo, arquivo: {
  nome: string;
  mime: string;
  bytes: Buffer;
}): Promise<void> {
  await expect(
    page.locator(`[data-campo-de-logo='${escopo}'][data-hidratado]`),
    `o campo de logo da camada "${escopo}" não hidratou — pôr o arquivo agora não dispara nada`,
  ).toBeVisible({ timeout: 15_000 });
  await page.locator(`#logo-${escopo}`).setInputFiles({
    name: arquivo.nome,
    mimeType: arquivo.mime,
    buffer: arquivo.bytes,
  });
}

async function removerLogoSeHouver(page: Page, tela: string, escopo: Escopo): Promise<void> {
  await page.goto(tela);
  const remover = page
    .locator(`[data-campo-de-logo='${escopo}']`)
    .getByRole("button", { name: /^remover$/i });
  if ((await remover.count()) === 0) return;
  await remover.click();
  await expect(page.getByText(/logo removido/i)).toBeVisible({ timeout: 15_000 });
}

/** O que um `<img>` do produto mostra, medido por ferramenta. */
interface LogoNaTela {
  readonly src: string;
  /** A altura pintada. Descritiva — quem prova download é `larguraNatural`. */
  readonly altura: number;
  /** A largura do BITMAP decodificado: 0 = o navegador não tem imagem. */
  readonly larguraNatural: number;
}

async function medirImagem(img: Locator): Promise<LogoNaTela> {
  await expect(img).toBeVisible();
  await img.evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        const imagem = el as HTMLImageElement;
        if (imagem.complete) return resolve();
        imagem.addEventListener("load", () => resolve(), { once: true });
        imagem.addEventListener("error", () => resolve(), { once: true });
        // Teto próprio: sem ele um download pendurado consumiria o timeout do
        // teste inteiro, e a reprovação sairia como "timed out" sem dizer o quê.
        setTimeout(() => resolve(), 10_000);
      }),
  );
  return img.evaluate((el) => ({
    src: (el as HTMLImageElement).src,
    altura: el.getBoundingClientRect().height,
    larguraNatural: (el as HTMLImageElement).naturalWidth,
  }));
}

async function logoDaBarra(page: Page): Promise<LogoNaTela | null> {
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
  return medirImagem(img);
}

/** O que prova que o logo BAIXOU, e não só que o `src` está escrito. */
function baixou(logo: LogoNaTela, onde: string): void {
  expect(
    logo.larguraNatural,
    `${onde}: o <img> tem src mas o bitmap veio vazio — o navegador não baixou do bucket público`,
  ).toBeGreaterThan(0);
}

async function aindaNaTelaDeMarca(page: Page, rota: RegExp, escopo: Escopo): Promise<void> {
  await expect(
    page,
    `a página não é mais ${rota} — url=${page.url()}. O toast de sucesso não desmente ` +
      `isto: ele mora no layout raiz e sobrevive à troca de rota.`,
  ).toHaveURL(rota, { timeout: 15_000 });
  await expect(
    page.locator(`[data-campo-de-logo='${escopo}']`),
    `a rota é ${rota} mas o campo de logo da camada "${escopo}" não está montado`,
  ).toBeAttached({ timeout: 15_000 });
}

interface Camada {
  /** A tela que edita ESTA camada. */
  readonly tela: string;
  /** A rota daquela tela, para a âncora provar que a medição seguinte é ali. */
  readonly rota: RegExp;
  /** O papel que alcança a tela: o `dono` é platform admin, o `admin` é do tenant. */
  readonly papel: "dono" | "admin";
  readonly arquivo: { nome: string; mime: string; bytes: Buffer };
}

const CAMADAS: Record<Escopo, Camada> = {
  instalacao: {
    tela: "/admin/marca",
    rota: /\/admin\/marca(\/|$)/,
    papel: "dono",
    arquivo: { nome: "logo-da-plataforma.png", mime: "image/png", bytes: PNG_DA_PLATAFORMA },
  },
  organizacao: {
    tela: "/app/settings/marca",
    rota: /\/app\/settings\/marca(\/|$)/,
    papel: "admin",
    arquivo: { nome: "logo-da-empresa.png", mime: "image/png", bytes: PNG_DA_ORGANIZACAO },
  },
};

/** A credencial do papel que alcança a camada — e o erro diz QUAL credencial falta. */
function credencialDaCamada(escopo: Escopo): { email: string; secret: string } {
  const { papel } = CAMADAS[escopo];
  const email = papel === "dono" ? creds.users.dono?.email : creds.users.admin?.email;
  const secret = (papel === "dono" ? creds.dono_totp : creds.admin_totp)?.secret;
  expect(
    email,
    `sem \`${papel}\` em \`users\` do .e2e-creds.json — rode seed-e2e-credentials.ts`,
  ).toBeTruthy();
  expect(
    secret,
    `sem \`${papel}_totp\` no .e2e-creds.json — rode seed-e2e-credentials.ts`,
  ).toBeTruthy();
  return { email: email!, secret: secret! };
}

async function entrarNaCamada(page: Page, escopo: Escopo): Promise<void> {
  const { email, secret } = credencialDaCamada(escopo);
  await loginComTotp(page, email, secret);
}

async function subirLogoDaCamada(page: Page, escopo: Escopo): Promise<void> {
  const camada = CAMADAS[escopo];
  await page.goto(camada.tela);
  await expect(
    page.locator(`[data-campo-de-logo='${escopo}'][data-hidratado]`),
    `o campo de logo da camada "${escopo}" não apareceu em ${camada.tela}`,
  ).toBeVisible({ timeout: 15_000 });
  await subir(page, escopo, camada.arquivo);
  await expect(page.getByText(/logo atualizado/i)).toBeVisible({ timeout: 15_000 });
  // A âncora da issue #274 fecha a subida: o toast mora no layout raiz e sobrevive
  // à troca de rota, então ele sozinho não prova em que tela a medição acontece.
  await aindaNaTelaDeMarca(page, camada.rota, escopo);
}

async function barraMostraLogoDe(
  page: Page,
  caminhoNoBucket: string,
  onde: string,
): Promise<LogoNaTela> {
  await expect(
    page.locator("aside").first().locator("img").first(),
    `${onde}: a barra lateral não passou a mostrar o logo da camada — esperava um src ` +
      `com "brand-logos/${caminhoNoBucket}" e há outro (ou nenhum)`,
  ).toHaveAttribute("src", new RegExp(`brand-logos/${caminhoNoBucket}`), { timeout: 15_000 });
  const logo = await logoDaBarra(page);
  expect(logo, `${onde}: a barra tem o src certo no HTML mas nenhum <img> medível`).not.toBeNull();
  baixou(logo!, onde);
  return logo!;
}

async function logoDoLogin(browser: Browser): Promise<LogoNaTela | null> {
  // Contexto NOVO e sem sessão: é o estado de quem acabou de receber o endereço.
  const contexto = await browser.newContext();
  contexto.on("page", esperarARevelacaoNasCargas);
  try {
    const pagina = await contexto.newPage();
    await pagina.goto("/login");
    const img = pagina.getByTestId("logo-da-fachada");
    try {
      await expect(img).toBeAttached({ timeout: 5_000 });
    } catch {
      return null;
    }
    return await medirImagem(img);
  } finally {
    await contexto.close();
  }
}

const PREFIXO_PUBLICO = "/storage/v1/object/public/brand-logos/";

function evidencia(nome: string): string {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  return path.join(EVIDENCIA, nome);
}

/** Mede só a apresentação; trocar src no navegador não grava arquivos no banco. */
async function provarTamanhosNaFachada(browser: Browser): Promise<void> {
  for (const tema of ["light", "dark"] as const) {
    for (const larguraDaTela of [360, 1280]) {
      const contexto = await browser.newContext({
        viewport: { width: larguraDaTela, height: 900 },
        colorScheme: tema,
      });
      contexto.on("page", esperarARevelacaoNasCargas);
      try {
        await contexto.addInitScript(
          (valor) => localStorage.setItem("deskcomm-theme", valor),
          tema,
        );
        const pagina = await contexto.newPage();
        await pagina.goto("/login");
        const img = pagina.getByTestId("logo-da-fachada");
        await expect(img).toBeVisible();
        for (const [largura, altura] of [
          [368, 182],
          [256, 256],
          [640, 80],
          [64, 512],
          [32, 16],
        ]) {
          const medida = await img.evaluate(
            async (elemento, tamanho) => {
              const canvas = document.createElement("canvas");
              canvas.width = tamanho.largura;
              canvas.height = tamanho.altura;
              const pincel = canvas.getContext("2d")!;
              pincel.fillStyle = "#276ba4";
              pincel.fillRect(0, 0, canvas.width, canvas.height);
              const imagem = elemento as HTMLImageElement;
              imagem.src = canvas.toDataURL("image/png");
              await imagem.decode();
              const caixa = imagem.getBoundingClientRect();
              return { largura: caixa.width, altura: caixa.height };
            },
            { largura: largura!, altura: altura! },
          );
          const escala = Math.min(1, 192 / largura!, 80 / altura!);
          expect(
            medida.largura,
            `${tema}/${larguraDaTela}: largura de ${largura}×${altura}`,
          ).toBeCloseTo(largura! * escala, 1);
          expect(
            medida.altura,
            `${tema}/${larguraDaTela}: altura de ${largura}×${altura}`,
          ).toBeCloseTo(altura! * escala, 1);
          expect(
            await pagina.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          ).toBe(true);
        }
        await pagina.screenshot({ path: evidencia(`tamanho-logo-${tema}-${larguraDaTela}.png`) });
      } finally {
        await contexto.close();
      }
    }
  }
}

// ── A spec ──────────────────────────────────────────────────────────────────

test.describe("o logo subido pela tela chega à tela", () => {
  test.setTimeout(180_000);

  test("o CSS personalizado salvo na tela aparece no login e pode ser removido", async ({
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

    const visitante = await browser.newContext();
    visitante.on("page", esperarARevelacaoNasCargas);
    try {
      const paginaLogin = await visitante.newPage();
      await paginaLogin.goto("/login");
      await expect
        .poll(() =>
          paginaLogin.locator("#marca-css-personalizado").evaluate((element) => element.textContent ?? ""),
        )
        .toContain(":root:root .text-muted-foreground");
      await expect
        .poll(() =>
          paginaLogin.locator(".text-muted-foreground").first().evaluate((element) =>
            getComputedStyle(element).color,
          ),
        )
        .toBe("rgb(1, 2, 3)");
    } finally {
      await visitante.close();
      await page.goto("/admin/marca");
      await page.locator("#custom_css").fill("");
      await page.getByRole("button", { name: "Save CSS", exact: true }).click();
      await expect(page.getByText("Custom CSS saved.")).toBeVisible({ timeout: 15_000 });
    }
  });

  test("o nome trocado em /admin/marca chega ao login e à aba de quem não entrou", async ({
    page,
    browser,
  }) => {
    const secret = creds.dono_totp?.secret;
    expect(secret, "sem `dono_totp` no .e2e-creds.json — rode seed-e2e-credentials.ts").toBeTruthy();
    const nome = `Marca E2E ${Date.now().toString(36)}`;
    const hidratado = page.locator("[data-campo-de-logo='instalacao'][data-hidratado]");

    await loginComTotp(page, creds.users.dono!.email, secret!);
    await page.goto("/admin/marca");
    await expect(hidratado, "o formulário de marca não hidratou").toBeVisible({ timeout: 15_000 });
    const anterior = await page.locator("#app_name").inputValue();

    try {
      await page.locator("#app_name").fill(nome);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Brand saved.")).toBeVisible({ timeout: 15_000 });

      const visitante = await browser.newContext();
      visitante.on("page", esperarARevelacaoNasCargas);
      try {
        const login = await visitante.newPage();
        await login.goto("/login");
        await expect(login).toHaveTitle(`Entrar · ${nome}`);
        await expect(login.getByText(nome, { exact: true }).first()).toBeVisible();
      } finally {
        await visitante.close();
      }
    } finally {
      // O nome volta pela TELA, nunca por SQL: quem invalida o memo da marca é
      // o código do produto (`invalidarMarcaDaInstalacao`).
      await page.goto("/admin/marca");
      await expect(hidratado).toBeVisible({ timeout: 15_000 });
      await page.locator("#app_name").fill(anterior);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Brand saved.")).toBeVisible({ timeout: 15_000 });
    }
  });

  test("(1) o dono do servidor sobe o logo e ele aparece na barra lateral", async ({ page }) => {
    const secret = creds.dono_totp?.secret;
    expect(secret, "sem `dono_totp` no .e2e-creds.json — rode seed-e2e-credentials.ts").toBeTruthy();
    await loginComTotp(page, creds.users.dono!.email, secret!);

    await page.goto("/admin/marca");
    await expect(page.locator("#logo-instalacao")).toBeVisible();
    await subir(page, "instalacao", {
      nome: "logo-da-plataforma.png",
      mime: "image/png",
      bytes: PNG_DA_PLATAFORMA,
    });
    await expect(page.getByText(/logo atualizado/i)).toBeVisible({ timeout: 15_000 });

    await aindaNaTelaDeMarca(page, /\/admin\/marca(\/|$)/, "instalacao");
    await expect(page.locator("[data-previa-do-logo='claro'] img")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator("[data-previa-do-logo='escuro'] img")).toBeVisible({
      timeout: 15_000,
    });
    await page.screenshot({ path: evidencia("1-admin-marca-previa.png"), fullPage: true });

    await page.goto("/app/inbox");
    const barra = await logoDaBarra(page);
    expect(barra, "nenhuma <img> na barra lateral depois do upload").not.toBeNull();
    expect(barra!.src).toContain(`${PREFIXO_PUBLICO}platform/`);
    baixou(barra!, "barra lateral do dono");
    await page.screenshot({ path: evidencia("2-sidebar-do-dono.png") });

    // ── A NOTA DO TETO DE TROCAS (issue #306) ────────────────────────────────
    // Este caso NÃO limpa o que subiu, e nenhum outro limpa: a limpeza é a do
    // `afterAll` no fim do arquivo.
    //
    // O motivo é MEDIDO, não estilo: o produto cobra 10 trocas de logo por usuário
    // a cada 5 min (`app/api/v1/marca/logo/route.ts` — o teto do POST e o do
    // DELETE são o mesmo, então REMOVER conta tanto quanto subir). Com subida +
    // limpeza por caso, a conta do `dono` (casos 1, 2, 3, 5 e 6) fechava a PRIMEIRA
    // tentativa em DEZ operações — o teto inteiro. A retentativa do caso (6) é a
    // 11ª, e é ela que voltou 429 ("Muitas trocas de logo seguidas"): o toast de
    // erro tomou o lugar do de sucesso, e o caso morreu esperando 15s por um toast
    // que o produto tinha razão em não dar. MEDIDO no trace do run 35095930532,
    // caso (6): `POST /api/v1/marca/logo → 429`.
    //
    // Sem a limpeza por caso as contas ficam em 7 (`dono`) e 5 (`admin`) — 8 e 6 no
    // pior caso, com o `afterAll` ainda tendo o que limpar. Isso deixa margem para
    // uma retentativa, e o teto CONTINUA valendo: quem somar operações aqui precisa
    // caber nele.
    //
    // Nada depende da sobra: cada caso monta a própria precondição, e o `afterAll`
    // limpa as duas camadas para as specs seguintes do mesmo banco.
  });

  test("(2) quem NÃO entrou vê o logo do dono na tela de acesso — a P0", async ({
    page,
    browser,
  }) => {
    await entrarNaCamada(page, "instalacao");
    await subirLogoDaCamada(page, "instalacao");

    await provarTamanhosNaFachada(browser);

    const fachada = await logoDoLogin(browser);
    expect(fachada, "a tela de acesso não renderizou logo nenhum").not.toBeNull();
    expect(fachada!.src).toContain(`${PREFIXO_PUBLICO}platform/`);
    // A P0 é ver o logo, não ter o endereço dele escrito: é aqui que um bucket
    // privado apareceria, e é a única tela onde ninguém está logado para ver.
    baixou(fachada!, "tela de acesso");

    const contexto = await browser.newContext();
    contexto.on("page", esperarARevelacaoNasCargas);
    const pagina = await contexto.newPage();
    await pagina.goto("/login");
    await pagina.screenshot({ path: evidencia("3-login-deslogado.png"), fullPage: true });
    await contexto.close();

    // Sem `limparCamada` aqui: o teto de trocas por usuário do produto — ver a
    // NOTA DO TETO no caso (1).
  });

  test("(3) o logo da EMPRESA troca a barra dela e NÃO vaza para a tela de acesso", async ({
    page,
    browser,
  }) => {
    const ctxInstalacao = await browser.newContext();
    ctxInstalacao.on("page", esperarARevelacaoNasCargas);
    const paginaInstalacao = await ctxInstalacao.newPage();
    try {
      await entrarNaCamada(paginaInstalacao, "instalacao");
      await subirLogoDaCamada(paginaInstalacao, "instalacao");

      await entrarNaCamada(page, "organizacao");
      await subirLogoDaCamada(page, "organizacao");

      await page.goto("/app/inbox");
      const barra = await barraMostraLogoDe(page, `${creds.org_id}/`, "barra lateral da empresa");
      expect(barra.src, "a barra lateral mostrou outro logo, não o da empresa").toContain(
        `${PREFIXO_PUBLICO}${creds.org_id}/`,
      );
      await page.screenshot({ path: evidencia("4-sidebar-da-empresa.png") });

      const noLogin = await logoDoLogin(browser);
      expect(noLogin, "a tela de acesso ficou sem logo depois do upload da empresa").not.toBeNull();
      expect(noLogin!.src).toContain(`${PREFIXO_PUBLICO}platform/`);
      expect(noLogin!.src).not.toContain(`${PREFIXO_PUBLICO}${creds.org_id}/`);

      // Sem `limparCamada` aqui: o teto de trocas por usuário do produto — ver a
      // NOTA DO TETO no caso (1).
    } finally {
      await ctxInstalacao.close();
    }
  });

  test("(4) SVG renomeado para .png é recusado pelos BYTES, com a razão dita", async ({ page }) => {
    await entrarNaCamada(page, "organizacao");
    await subirLogoDaCamada(page, "organizacao");

    await page.goto("/app/inbox");
    const antes = await barraMostraLogoDe(page, `${creds.org_id}/`, "precondição do caso (4)");
    expect(antes.src, "a barra lateral mostrou outro logo, não o da empresa").toContain(
      `${PREFIXO_PUBLICO}${creds.org_id}/`,
    );

    await page.goto("/app/settings/marca");
    await subir(page, "organizacao", {
      // Nome E `Content-Type` mentem — os dois campos que o atacante escolhe.
      nome: "logo.png",
      mime: "image/png",
      bytes: SVG_DISFARCADO,
    });
    const recusa = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: /SVG não é aceito como logo/i });
    await expect(recusa).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: evidencia("5-svg-recusado.png"), fullPage: true });

    await page.goto("/app/inbox");
    const depois = await logoDaBarra(page);
    expect(
      depois,
      `a barra ficou sem logo depois de uma recusa (a recusa não escreve nada — ` +
        `se isto reprovar, o logo sumiu por outro caminho)`,
    ).not.toBeNull();
    expect(depois!.src, "a recusa trocou o logo por outro").toBe(antes.src);

    // Sem `limparCamada` aqui: o teto de trocas por usuário do produto — ver a
    // NOTA DO TETO no caso (1).
  });

  test("(5) remover devolve o logo da camada de baixo", async ({ page, browser }) => {
    const ctxInstalacao = await browser.newContext();
    ctxInstalacao.on("page", esperarARevelacaoNasCargas);
    const paginaInstalacao = await ctxInstalacao.newPage();
    try {
      await entrarNaCamada(paginaInstalacao, "instalacao");
      await subirLogoDaCamada(paginaInstalacao, "instalacao");

      await entrarNaCamada(page, "organizacao");
      await subirLogoDaCamada(page, "organizacao");

      await page.goto("/app/inbox");
      await barraMostraLogoDe(page, `${creds.org_id}/`, "precondição do caso (5)");

      await page.goto("/app/settings/marca");
      const remover = page.locator("[data-campo-de-logo='organizacao']").getByRole("button", {
        name: /^remover$/i,
      });
      await expect(
        remover,
        "precondição: a empresa precisa entrar neste caso COM logo próprio — " +
          "quem o subiu foi este caso, três passos acima",
      ).toBeVisible();
      await remover.click();
      await expect(page.getByText(/logo removido/i)).toBeVisible({ timeout: 15_000 });

      await page.goto("/app/inbox");
      const barra = await barraMostraLogoDe(
        page,
        "platform/",
        "barra lateral depois de remover o logo da empresa",
      );
      expect(barra.src, "a barra lateral não voltou para o logo da instalação").toContain(
        `${PREFIXO_PUBLICO}platform/`,
      );
      await page.screenshot({ path: evidencia("6-volta-ao-da-instalacao.png") });

      // Sem `limparCamada` aqui: o teto de trocas por usuário do produto — ver a
      // NOTA DO TETO no caso (1). (A camada de CIMA este caso removeu como AÇÃO
      // dele, não como limpeza — é o que ele mede.)
    } finally {
      await ctxInstalacao.close();
    }
  });

  test("(6) o dono remove o logo da instalação e a fachada volta ao que era", async ({
    page,
    browser,
  }) => {
    await entrarNaCamada(page, "instalacao");
    await removerLogoSeHouver(page, "/admin/marca", "instalacao");
    const fachadaAntes = await logoDoLogin(browser);
    await subirLogoDaCamada(page, "instalacao");

    const comLogo = await logoDoLogin(browser);
    expect(comLogo, "a fachada não mostrou o logo depois de o dono subi-lo").not.toBeNull();
    expect(comLogo!.src).toContain(`${PREFIXO_PUBLICO}platform/`);
    baixou(comLogo!, "tela de acesso depois de o dono subir o logo");

    // A remoção é a AÇÃO deste caso, não a restauração — quem garante a
    // restauração num estouro no meio é o `afterAll` abaixo.
    await page.goto("/admin/marca");
    const remover = page.locator("[data-campo-de-logo='instalacao']").getByRole("button", {
      name: /^remover$/i,
    });
    await expect(
      remover,
      "precondição: a instalação precisa entrar neste caso COM logo próprio — " +
        "quem o subiu foi este caso, dois passos acima",
    ).toBeVisible();
    await remover.click();
    await expect(page.getByText(/logo removido/i)).toBeVisible({ timeout: 15_000 });

    const noLogin = await logoDoLogin(browser);
    if (fachadaAntes === null) {
      // `null` (nenhuma imagem): o que NÃO pode sobrar é o arquivo desta spec.
      expect(
        noLogin === null || !noLogin.src.includes(PREFIXO_PUBLICO),
        "a fachada ficou com o logo do bucket depois de o dono removê-lo",
      ).toBe(true);
    } else {
      // Havia algo antes (o `APP_LOGO_URL` do `.env`, se houver): a fachada tem de
      // voltar EXATAMENTE àquele endereço.
      expect(
        noLogin?.src,
        `a fachada não voltou ao estado de partida — antes era ${fachadaAntes.src}`,
      ).toBe(fachadaAntes.src);
    }
  });

  test("(7) logo acima do teto é recortado e reduzido no navegador, e o que chega cabe", async ({
    page,
  }) => {
    const original = pngDoDesigner();
    expect(original.length, "a precondição: o arquivo passa do teto ANTES do ajuste").toBeGreaterThan(
      TAMANHO_MAXIMO_DO_LOGO,
    );

    await entrarNaCamada(page, "organizacao");
    await page.goto(CAMADAS.organizacao.tela);
    const resposta = page.waitForResponse(
      (r) => r.url().includes("/api/v1/marca/logo") && r.request().method() === "POST",
      { timeout: 30_000 },
    );
    await subir(page, "organizacao", {
      nome: "logo-do-designer.png",
      mime: "image/png",
      bytes: original,
    });
    const post = await resposta;
    expect(post.status(), "o servidor recusou o que o navegador ajustou").toBe(200);
    await expect(page.getByText(/logo atualizado/i)).toBeVisible({ timeout: 15_000 });

    const { data } = (await post.json()) as { data: { logo_url: string } };
    const gravado = await page.request.get(data.logo_url);
    expect(gravado.ok(), `o arquivo gravado não baixou: ${data.logo_url}`).toBe(true);
    const bytes = await gravado.body();
    expect(bytes.length, "o que chegou ao bucket passa do teto").toBeLessThanOrEqual(
      TAMANHO_MAXIMO_DO_LOGO,
    );

    const png = lerPng(bytes);
    expect([704, 640, 512], `largura gravada ${png.largura}`).toContain(png.largura);
    expect(
      Math.abs(png.largura / png.altura - CAIXA_DO_DESIGNER.largura / CAIXA_DO_DESIGNER.altura),
      `${png.largura}×${png.altura} não tem a proporção da caixa útil — o recorte não aconteceu`,
    ).toBeLessThan(0.02);

    // PNG continua PNG COM transparência: o furo dentro do logo não virou fundo.
    const escala = png.largura / CAIXA_DO_DESIGNER.largura;
    const cx = Math.round((FURO_DO_DESIGNER.x + FURO_DO_DESIGNER.lado / 2) * escala);
    const cy = Math.round((FURO_DO_DESIGNER.y + FURO_DO_DESIGNER.lado / 2) * escala);
    expect(png.rgba[(cy * png.largura + cx) * 4 + 3], "o furo do logo perdeu a transparência").toBe(0);

    // Sem `limparCamada` aqui: o teto de trocas por usuário do produto — ver a
    // NOTA DO TETO no caso (1).
  });

  test("o ícone enviado pela tela identifica também o aplicativo instalado", async ({ page }) => {
    await entrarNaCamada(page, "instalacao");
    await page.goto("/admin/marca");
    await expect(page.locator("[data-campo-de-logo='instalacao'][data-hidratado]")).toBeVisible({
      timeout: 15_000,
    });
    const campo = page.locator("[data-campo-do-icone-da-aba]");
    await expect(
      campo.getByText("App and browser icon", { exact: true }),
    ).toBeVisible();
    try {
      await campo
        .locator("input[type=file]")
        .setInputFiles({
          name: "icone-do-app.png",
          mimeType: "image/png",
          buffer: PNG_DA_PLATAFORMA,
        });
      await expect(page.getByText("Tab icon updated.", { exact: true })).toBeVisible({
        timeout: 15_000,
      });
      await expect(campo.locator("[data-previa-do-icone='arquivo'] img")).toBeVisible();
      const manifest = await (await page.request.get("/manifest.webmanifest")).json();
      for (const [indice, lado] of [192, 512].entries()) {
        expect(manifest.icons[indice].src).toContain("?v=platform%2F");
        const resposta = await page.request.get(manifest.icons[indice].src);
        expect(resposta.status()).toBe(200);
        const png = await resposta.body();
        expect(png.readUInt32BE(16)).toBe(lado);
        expect(png.readUInt32BE(20)).toBe(lado);
        const imagem = lerPng(png);
        const centro = 4 * (Math.floor(lado / 2) * lado + Math.floor(lado / 2));
        expect([...imagem.rgba.subarray(centro, centro + 3)]).toEqual([0x1d, 0x4e, 0xd8]);
      }
      await page.screenshot({ path: path.join(EVIDENCIA, "icone-app-pela-tela.png") });
    } finally {
      const remover = campo.getByRole("button", { name: "Remove icon", exact: true });
      if (await remover.count()) {
        await remover.click();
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
    const contexto = await browser.newContext();
    contexto.on("page", esperarARevelacaoNasCargas);
    try {
      const pagina = await contexto.newPage();
      await loginComTotp(pagina, creds.users.dono!.email, creds.dono_totp!.secret);
      await pagina.goto("/admin/marca");
      const cssPersonalizado = pagina.locator("#custom_css");
      if ((await cssPersonalizado.inputValue()) !== "") {
        await cssPersonalizado.fill("");
        await pagina.getByRole("button", { name: "Save CSS", exact: true }).click();
        await expect(pagina.getByText("Custom CSS saved.")).toBeVisible({ timeout: 15_000 });
      }
      await removerLogoSeHouver(pagina, "/app/settings/marca", "organizacao");
      await removerLogoSeHouver(pagina, "/admin/marca", "instalacao");
    } finally {
      await contexto.close();
    }
  });
});
