import { chromium, type Page } from "@playwright/test";
import fs from "node:fs";

const BASE = process.env.SONDA_BASE ?? "http://localhost:3001";
const EMAIL = process.env.SONDA_EMAIL ?? "qa-tw4@deskcomm.local";
const PASSWORD = process.env.SONDA_SENHA ?? "SenhaForte#2026tw4";
const OUTPUT = "evidence/tailwind-4";

const TOKENS = [
  "--color-bg", "--color-surface", "--color-surface-elevated", "--color-text",
  "--color-text-muted", "--color-border", "--color-accent", "--color-accent-500",
  "--color-error", "--radius-md", "--shadow-md", "--space-6", "--duration-fast",
];


const REVIVIDAS = [
  "bg-muted/40", "bg-muted/30", "bg-muted/50", "border-border/60",
  "bg-destructive/10", "border-destructive/30", "bg-primary/10",
  "text-muted-foreground/60", "text-muted-foreground/70", "bg-accent/50",
];

async function tokens(page: Page) {
  return page.evaluate((names) => {
    const cs = getComputedStyle(document.documentElement);
    const out: Record<string, string> = {};
    for (const n of names) out[n] = cs.getPropertyValue(n).trim();
    out["__body_bg"] = getComputedStyle(document.body).backgroundColor;
    out["__body_color"] = getComputedStyle(document.body).color;
    return out;
  }, TOKENS);
}


async function measurementsReais(page: Page) {
  return page.evaluate((revividas) => {
    const TRANSPARENT = /^transparent$|rgba\(0,\s*0,\s*0,\s*0\)/;
    const achados: Record<string, unknown> = {};

    for (const classValue of revividas) {
      const els = [...document.querySelectorAll<HTMLElement>("*")].filter((e) =>
        typeof e.className === "string" && e.className.split(/\s+/).includes(classValue),
      );
      const first = els[0];
      if (!first) continue;
      const cs = getComputedStyle(first);
      const target = classValue.startsWith("bg-")
        ? cs.backgroundColor
        : classValue.startsWith("border-")
          ? cs.borderTopColor
          : cs.color;
      achados[classValue] = {
        ocorrencias: els.length,
        valor: target,


        pinta: !TRANSPARENT.test(target),
        temAlfa: /\/\s*0?\.\d+\)|,\s*0?\.\d+\)/.test(target),
      };
    }

    const withoutColor = [...document.querySelectorAll<HTMLElement>("*")].find((e) => {
      if (typeof e.className !== "string") return false;
      const cs = e.className.split(/\s+/);
      if (!cs.includes("border")) return false;
      if (e === document.activeElement) return false;
      return !cs.some((c) => /^border-(?!\d|solid|dashed|dotted|none|t$|b$|l$|r$|[xy]$)/.test(c));
    });
    if (withoutColor) {
      achados["border (sem cor)"] = {
        ocorrencias: 1,
        valor: getComputedStyle(withoutColor).borderTopColor,
        corDoToken: getComputedStyle(document.documentElement)
          .getPropertyValue("--color-border").trim(),
      };
    }



    const arred = document.querySelector<HTMLElement>(".rounded-md");
    if (arred) achados["rounded-md"] = { valor: getComputedStyle(arred).borderTopLeftRadius };

    return achados;
  }, REVIVIDAS);
}

async function snapshot(page: Page, name: string, report: Record<string, unknown>) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(400);
  report[`${name}/claro`] = { url: page.url(), ...(await measurementsReais(page)) };
  await page.screenshot({ path: `${OUTPUT}/${name}-claro.png`, fullPage: true });

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await page.waitForTimeout(250);
  report[`${name}/escuro`] = { tokens: await tokens(page), ...(await measurementsReais(page)) };
  await page.screenshot({ path: `${OUTPUT}/${name}-escuro.png`, fullPage: true });
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  await page.waitForTimeout(150);
}

(async () => {
  fs.mkdirSync(OUTPUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const report: Record<string, unknown> = {};
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  report["tokens/claro"] = await tokens(page);
  await snapshot(page, "01-login", report);

  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }),
    page.click('button[type="submit"]'),
  ]);



  const STEPS = [
    ["02-onboarding-welcome", "/onboarding/welcome"],
    ["03-onboarding-funil", "/onboarding/funil"],
    ["04-onboarding-equipe", "/onboarding/invite-team"],
    ["05-onboarding-ia", "/onboarding/setup-ai"],
    ["06-onboarding-whatsapp", "/onboarding/connect-whatsapp"],
    ["07-conta", "/app/settings/profile"],
    ["08-seguranca", "/app/settings/security"],
    ["09-legal-privacidade", "/legal/privacy"],
  ] as const;

  for (const [name, route] of STEPS) {
    await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await snapshot(page, name, report);
  }

  report["erros-de-console"] = errors;
  fs.writeFileSync(`${OUTPUT}/medicoes.json`, JSON.stringify(report, null, 2));
  await browser.close();
  console.log(`ok — ${errors.length} erro(s) de console`);
})();
