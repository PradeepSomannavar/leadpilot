import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Locator, Page } from "@playwright/test";

import { caixaNaFoto } from "./geometria";
import {
  alvoNoIdioma,
  commitDaFoto,
  idiomaDaCaptura,
  pastaDaSaida,
  textoDaInterface,
} from "./idioma";
import { abrirManifestoDaRodada } from "./manifesto";
import { exigirHttpLocal } from "./seguranca";
import { type Acao, type Alvo, Modulo, chaveDoPasso } from "./licao";

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OUTPUT = pastaDaSaida();
const PHOTOS = path.join(OUTPUT, "capturas");
const URL_BASE = exigirHttpLocal(process.env.CURSO_URL ?? "http://127.0.0.1:3460");
const WIDTH = 1440;
const HEIGHT = 900;

type Box = { x: number; y: number; w: number; h: number };
export type Captura = {
  foto: string;
  versao?: string;
  capturado_em?: string;
  idioma?: "pt-BR" | "es";
  commit_fonte?: string;
  destaques: Array<Box & { rotulo: string; tipo: string }>;
  clicar: Box | null;
};

type Root = Pick<
  Page,
  "getByTestId" | "getByRole" | "getByLabel" | "getByPlaceholder" | "getByText" | "locator"
>;

export function localizar(
  root: Root,
  a: Omit<Alvo, "dentro"> & { dentro?: Alvo["dentro"] },
): Locator {
  a = alvoNoIdioma(a);
  const base: Root = a.dentro ? localizar(root, a.dentro) : root;
  const exact = a.exato ?? false;
  const name = a.nome === undefined ? undefined : a.regex ? new RegExp(a.nome) : a.nome;
  let l: Locator;
  if (a.testid) l = base.getByTestId(a.testid);
  else if (a.role)
    l = base.getByRole(
      a.role as Parameters<Page["getByRole"]>[0],
      name === undefined ? {} : { name: name, exact },
    );
  else if (a.rotulo) l = base.getByLabel(a.rotulo, { exact });
  else if (a.placeholder) l = base.getByPlaceholder(a.placeholder, { exact });
  else if (a.texto) l = base.getByText(a.regex ? new RegExp(a.texto) : a.texto, { exact });
  else l = base.locator(a.css!);
  return a.n === undefined ? l : l.nth(a.n);
}

export async function medir(page: Page, a: Alvo): Promise<Box> {
  const l = localizar(page, a);
  await l.waitFor({ state: "visible", timeout: 8_000 });
  const b = await l.boundingBox();
  if (!b) throw new Error("sem caixa (fora da tela?)");
  return caixaNaFoto(b, WIDTH, HEIGHT);
}

export async function executar(page: Page, a: Acao) {
  if (a.acao === "press") {
    if (a.alvo) await localizar(page, a.alvo).press(a.tecla, { timeout: 8_000 });
    else await page.keyboard.press(a.tecla);
    return page.waitForTimeout(600);
  }
  if (a.acao === "esperar") return page.waitForTimeout(a.ms);
  if (a.acao === "aguardar")
    return localizar(page, a.alvo).waitFor({ state: "visible", timeout: 15_000 });
  if (a.acao === "rolar") return localizar(page, a.alvo).scrollIntoViewIfNeeded({ timeout: 8_000 });
  if (a.acao === "selecionar") {
    await localizar(page, a.alvo).selectOption(
      { label: textoDaInterface(a.opcao) },
      { timeout: 8_000 },
    );
    return page.waitForTimeout(600);
  }
  const l = localizar(page, a.alvo);
  if (a.acao === "click") await l.click({ timeout: 8_000 });
  else if (a.acao === "hover") await l.hover({ timeout: 8_000 });
  else await l.fill(textoDaInterface(a.valor), { timeout: 8_000 });
  await page.waitForTimeout(600);
}

export async function esperarCarregar(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(
    () =>
      ![
        ...document.querySelectorAll("[data-esqueleto], [aria-busy='true'], div.animate-pulse"),
      ].some((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden"),
    null,
    { timeout: 15_000 },
  );
}

export async function tirarFocoDeClique(page: Page) {
  await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return;
    if (el.matches("input, textarea, [contenteditable='true']")) return;
    if (el.closest("[role=menu], [role=dialog], [role=alertdialog], [role=listbox]")) return;
    el.blur();
  });
}

export const CSS_DE_FOTO = `*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important}
[data-sonner-toaster],nextjs-portal{display:none!important}`;

export async function entrar(page: Page, role: string, urlBase = URL_BASE) {
  const accounts: Record<string, { email: string; senha: string }> = JSON.parse(
    readFileSync(path.join(ROOT, "saida", "contas.json"), "utf8"),
  );
  const c = accounts[role];
  if (!c) throw new Error(`curso/saida/contas.json não tem a conta "${role}"`);
  await page.goto(`${urlBase}/login`);
  await page.waitForLoadState("networkidle");
  for (const [sel, value] of [
    ['input[type="email"]', c.email],
    ['input[type="password"]', c.senha],
  ] as const) {
    const field = page.locator(sel);
    await field.focus();
    await field.pressSequentially(value, { delay: 15 });
  }
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
}

export function salvarManifestoDasLicoes(
  file: string,
  captures: Record<string, Captura>,
  failures: string[],
) {
  const previous: string[] = existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")).falhas ?? [])
    : [];
  const pendingJourneys = previous.filter((key) =>
    /^demo-[a-z0-9-]+--historia--[a-z0-9-]+$/.test(key),
  );
  writeFileSync(
    file,
    JSON.stringify(
      { largura: WIDTH, altura: HEIGHT, capturas: captures, falhas: [...pendingJourneys, ...failures] },
      null,
      2,
    ),
  );
}

async function main() {
  const { chromium } = await import("@playwright/test");
  const filter = process.argv[2];
  const onlyLesson = process.argv[3];
  const files = readdirSync(path.join(ROOT, "licoes")).filter(
    (f) => f.endsWith(".json") && (!filter || f === `${filter}.json`),
  );
  const modules = files.map((f) =>
    Modulo.parse(JSON.parse(readFileSync(path.join(ROOT, "licoes", f), "utf8"))),
  );
  mkdirSync(PHOTOS, { recursive: true });

  const language = idiomaDaCaptura();
  const captureFile = path.join(OUTPUT, "capturas.json");
  const selected = modules.flatMap((m) =>
    m.licoes
      .filter((l) => !onlyLesson || l.id === onlyLesson)
      .flatMap((l) => l.passos.map((p) => chaveDoPasso(m.id, l.id, p.id))),
  );
  if (!selected.length) throw new Error("filtro sem lições");
  abrirManifestoDaRodada(captureFile, selected);
  const browser = await chromium.launch({
    channel: process.env.CURSO_BROWSER_CHANNEL || undefined,
    args: [`--lang=${language}`],
    env: {
      ...process.env,
      LANG: language === "es" ? "es_ES.UTF-8" : "pt_BR.UTF-8",
      LANGUAGE: language === "es" ? "es" : "pt_BR",
    },
  });
  const failures: string[] = [];
  const sessions = new Map<string, string>();

  for (const mod of modules) {
    for (const lesson of mod.licoes.filter((l) => !onlyLesson || l.id === onlyLesson)) {
      const register = abrirManifestoDaRodada(
        captureFile,
        lesson.passos.map((p) => chaveDoPasso(mod.id, lesson.id, p.id)),
      );
      if (process.env.CURSO_ANTES_DA_LICAO)
        execSync(process.env.CURSO_ANTES_DA_LICAO, { stdio: "inherit" });
      if (!sessions.has(lesson.papel)) {
        const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT } });
        const p = await ctx.newPage();
        await entrar(p, lesson.papel);
        const selector = p.getByTestId("seletor-de-idioma");
        await selector.waitFor({ state: "visible", timeout: 15_000 });
        if ((await selector.innerText()).trim() !== (language === "es" ? "ES" : "PT")) {
          throw new Error(
            "a conta não está no idioma pedido para as fotos; prepare novamente a bancada",
          );
        }
        const file = path.join(OUTPUT, `.sessao-${lesson.papel}.json`);
        await ctx.storageState({ path: file });
        sessions.set(lesson.papel, file);
        await ctx.close();
      }
      const ctx = await browser.newContext({
        viewport: { width: WIDTH, height: HEIGHT },
        deviceScaleFactor: 1.5,
        storageState: sessions.get(lesson.papel),
        locale: language,
        timezoneId: "America/Sao_Paulo",
      });
      const page = await ctx.newPage();
      const blockNotifications = mod.id === "app-no-celular" || mod.id === "notificacoes";
      if (blockNotifications) {
        const cdp = await ctx.newCDPSession(page);
        const { targetInfo } = await cdp.send("Target.getTargetInfo");
        await cdp.send("Browser.setPermission", {
          permission: { name: "notifications" },
          setting: "denied",
          origin: new URL(URL_BASE).origin,
          browserContextId: targetInfo.browserContextId,
        });
      }
      try {
        for (const step of lesson.passos) {
          const key = chaveDoPasso(mod.id, lesson.id, step.id);
          try {
            await register(key, async () => {
              if (step.rota) {
                await page.goto(URL_BASE + step.rota);
                await page.waitForLoadState("networkidle");
                if (
                  blockNotifications &&
                  (await page.evaluate(() => Notification.permission)) !== "denied"
                ) {
                  throw new Error(
                    "a permissão real do navegador não reproduz o bloqueio ensinado nesta aula",
                  );
                }
              }
              await page.addStyleTag({ content: CSS_DE_FOTO });
              for (const a of step.antes) await executar(page, a);
              await esperarCarregar(page);
              const targets = [
                ...step.destaques.map((d) => d.alvo),
                ...(step.clicar ? [step.clicar] : []),
              ];
              let measurements: Pick<Captura, "destaques" | "clicar"> | undefined;
              for (let attempt = 0; attempt < 3; attempt++) {
                for (const target of targets)
                  await localizar(page, target).scrollIntoViewIfNeeded({ timeout: 8_000 });
                if (step.antes.at(-1)?.acao !== "hover") await page.mouse.move(0, HEIGHT - 1);
                await esperarCarregar(page);
                await tirarFocoDeClique(page);
                await page.waitForTimeout(400);
                try {
                  const highlights = [];
                  for (const d of step.destaques) {
                    highlights.push({
                      ...(await medir(page, d.alvo)),
                      rotulo: d.rotulo,
                      tipo: d.tipo,
                    });
                  }
                  measurements = {
                    destaques: highlights,
                    clicar: step.clicar ? await medir(page, step.clicar) : null,
                  };
                  break;
                } catch (error) {
                  if (
                    !(error instanceof Error) ||
                    !error.message.startsWith("alvo fora da foto") ||
                    attempt === 2
                  )
                    throw error;
                }
              }
              if (!measurements) throw new Error("não foi possível enquadrar os alvos da foto");
              const photo = `capturas/${key}.jpg`;
              await page.screenshot({ path: path.join(OUTPUT, photo), type: "jpeg", quality: 72 });
              return {
                foto: photo,
                ...measurements,
                ...(process.env.CURSO_VERSAO_FOTOS
                  ? { versao: process.env.CURSO_VERSAO_FOTOS.replace(/^v/, "") }
                  : {}),
                capturado_em: new Date().toISOString(),
                idioma: language,
                commit_fonte: commitDaFoto(),
              };
            });
            console.info(`ok   ${mod.id}/${key}`);
          } catch (e) {
            const msg = e instanceof Error ? e.message.split("\n")[0] : String(e);
            failures.push(`${mod.id}/${key}: ${msg}`);
            console.info(`FALHA ${mod.id}/${key}: ${msg}`);
            await page
              .screenshot({
                path: path.join(OUTPUT, `falha-${key}.jpg`),
                type: "jpeg",
                quality: 60,
              })
              .catch(() => {});
          }
        }
      } finally {
        if (mod.id === "api-tokens" && lesson.id === "criar-um-token") {
          try {
            await page.goto(URL_BASE + "/app/settings/api-tokens");
            await esperarCarregar(page);
            await page
              .getByRole("cell", { name: "Agenda online do site", exact: true })
              .waitFor({ state: "visible", timeout: 8_000 });
            const revoke = page
              .getByRole("row", { name: textoDaInterface("Prontuário eletrônico da clínica") })
              .getByRole("button", { name: textoDaInterface("Revoke"), exact: true });
            if (await revoke.count()) {
              await revoke.click();
              await revoke.waitFor({ state: "detached", timeout: 8_000 });
            }
            const manifest = JSON.parse(readFileSync(captureFile, "utf8"));
            manifest.falhas = manifest.falhas.filter((f: string) => !f.startsWith("api-tokens:"));
            writeFileSync(captureFile, JSON.stringify(manifest, null, 2));
          } catch {
            const error =
              "api-tokens: não foi possível revogar a chave fotografada — não publique as fotos desta rodada";
            failures.push(error);
            abrirManifestoDaRodada(captureFile, [error]);
          }
        }
        await ctx.close();
      }
    }
  }
  await browser.close();
  const finalManifest = JSON.parse(readFileSync(captureFile, "utf8"));
  console.info(
    `\n${Object.keys(finalManifest.capturas).length} fotos, ${failures.length} falhas nesta rodada`,
  );
  if (failures.length) process.exit(1);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)
) {
  main().catch((e) => {
    console.error(
      e instanceof Error ? e.message.split("\n")[0] : "Falha na captura; confira a bancada local.",
    );
    process.exit(1);
  });
}
