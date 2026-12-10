import { chromium, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const BEFORE = process.env.SONDA_ANTES ?? "http://localhost:3002"; // Tailwind 3
const AFTER = process.env.SONDA_DEPOIS ?? "http://localhost:3001"; // Tailwind 4
const EMAIL = process.env.SONDA_EMAIL ?? "qa-tw4@deskcomm.local";
const PASSWORD = process.env.SONDA_SENHA ?? "SenhaForte#2026tw4";
const ROOT = "evidence/tailwind-4";

const SCREENS: Array<[string, string]> = [
  ["01-login", "/login"],
  ["02-onboarding-welcome", "/onboarding/welcome"],
  ["03-onboarding-funil", "/onboarding/funil"],
  ["04-onboarding-equipe", "/onboarding/invite-team"],
  ["05-onboarding-ia", "/onboarding/setup-ai"],
  ["06-onboarding-whatsapp", "/onboarding/connect-whatsapp"],
  ["09-legal-privacidade", "/legal/privacy"],
];


const PROPS = [
  "backgroundColor", "color", "borderTopColor", "borderTopWidth",
  "borderTopLeftRadius", "paddingTop", "paddingLeft", "marginTop",
  "marginBottom", "boxShadow", "outlineStyle", "outlineWidth", "flexShrink",
];

type Snapshot = Record<string, Record<string, string>>;

async function snapshotOfScreen(page: Page): Promise<Snapshot> {
  return page.evaluate((props) => {
    const output: Record<string, Record<string, string>> = {};
    const stack: Array<[Element, string]> = [[document.body, "body"]];
    while (stack.length) {
      const item = stack.pop();
      if (!item) break;
      const el = item[0];
      const pathLocal = item[1];
      const cs = getComputedStyle(el);
      const reg: Record<string, string> = {};
      for (const p of props) reg[p] = cs[p as keyof CSSStyleDeclaration] as string;
      output[pathLocal] = reg;
      const children = el.children;
      for (let i = children.length - 1; i >= 0; i--) {
        const f = children[i];
        if (!f) continue;
        stack.push([f, `${pathLocal}>${f.tagName.toLowerCase()}:${i}`]);
      }
    }
    return output;
  }, PROPS);
}

async function open(page: Page, base: string, route: string) {
  await page.goto(`${base}${route}`, { waitUntil: "domcontentloaded" }).catch(() => {});
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(500);
}

async function signIn(page: Page, base: string) {
  await page.goto(`${base}/login`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }),
    page.click('button[type="submit"]'),
  ]);
}

function comparePng(a: string, b: string): { antes: string; depois: string; iguais: boolean } {
  const ba = fs.readFileSync(a);
  const bb = fs.readFileSync(b);
  const dim = (buf: Buffer) => `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
  const hash = (buf: Buffer) => crypto.createHash("sha256").update(buf).digest("hex");
  return { antes: dim(ba), depois: dim(bb), iguais: hash(ba) === hash(bb) };
}

(async () => {
  for (const d of ["before", "after"]) fs.mkdirSync(path.join(ROOT, d), { recursive: true });

  const browser = await chromium.launch();
  const report: Record<string, unknown> = {};

  for (const theme of ["claro", "escuro"] as const) {
    const retratos: Record<string, Record<string, Snapshot>> = { antes: {}, depois: {} };

    for (const side of ["antes", "depois"] as const) {
      const base = side === "antes" ? BEFORE : AFTER;
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await signIn(page, base);
      for (const pair of SCREENS) {
        const name = pair[0];
        const route = pair[1];
        await open(page, base, route);
        if (theme === "escuro") {
          await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
          await page.waitForTimeout(300);
        }
        retratos[side]![name] = await snapshotOfScreen(page);
        await page.screenshot({
          path: path.join(ROOT, side === "antes" ? "before" : "after", `${name}-${theme}.png`),
          fullPage: true,
        });
      }
      await page.close();
    }


    for (const pair of SCREENS) {
      const name = pair[0];
      const a = retratos["antes"]![name]!;
      const d = retratos["depois"]![name]!;
      const mudancas: Record<string, Record<string, string>> = {};
      let elementsComparados = 0;
      for (const pathLocal of Object.keys(a)) {
        const ea = a[pathLocal];
        const ed = d[pathLocal];
        if (!ea || !ed) continue;
        elementsComparados++;
        for (const p of PROPS) {
          if (ea[p] !== ed[p]) {
            mudancas[p] ??= {};
            const key = `${ea[p]} → ${ed[p]}`;
            mudancas[p]![key] = String((Number(mudancas[p]![key] ?? 0) || 0) + 1);
          }
        }
      }
      const png = comparePng(
        path.join(ROOT, "before", `${name}-${theme}.png`),
        path.join(ROOT, "after", `${name}-${theme}.png`),
      );
      report[`${name}/${theme}`] = {
        elementosComparados: elementsComparados,
        soNoAntes: Object.keys(a).length - elementsComparados,
        tamanho: `${png.antes} → ${png.depois}`,
        pixelIdentico: png.iguais,
        mudancas,
      };
    }
  }

  fs.writeFileSync(path.join(ROOT, "antes-depois.json"), JSON.stringify(report, null, 2));
  await browser.close();
  console.log("ok");
})();
