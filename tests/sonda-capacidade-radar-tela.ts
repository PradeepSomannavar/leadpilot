import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const BASE = process.env.E2E_PORT ? `http://127.0.0.1:${process.env.E2E_PORT}` : "http://127.0.0.1:3100";
const AGENT = "36ed74d7-3505-46ab-bc2b-9656626e118c";
const c = JSON.parse(readFileSync("/Users/rafaelmelgaco/DeskcommCRM/.e2e-creds.json", "utf8"));

async function main(): Promise<void> {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errors: string[] = [];
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });

  await p.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await p.click('input[type="email"]');
  await p.locator('input[type="email"]').pressSequentially(c.users.manager.email, { delay: 8 });
  await p.click('input[type="password"]');
  await p.locator('input[type="password"]').pressSequentially(c.password, { delay: 8 });
  await p.click('button[type="submit"]');
  await p.waitForURL(/\/app/, { timeout: 30000 });

  await p.goto(`${BASE}/app/ai/agents/${AGENT}`, { waitUntil: "networkidle" });
  await p.waitForTimeout(1500);


  const toggle = p.locator('[data-testid="toggle-avancado"]');
  if (await toggle.count()) {
    await toggle.first().click();
    await p.waitForTimeout(800);
  }

  const target = p.locator('[data-testid="capacidade-crm_list_at_risk_leads"]');
  await target.first().scrollIntoViewIfNeeded().catch(() => {});
  await p.waitForTimeout(300);

  const m = (await p.evaluate(`(() => {
    var el = document.querySelector('[data-testid="capacidade-crm_list_at_risk_leads"]');
    if (!el) return { presente: false };
    var r = el.getBoundingClientRect();
    var texto = el.innerText.replace(/\\s+/g, " ").trim();
    return {
      presente: true,
      texto: texto,
      // Medidas por ferramenta, nunca a olho.
      largura: Math.round(r.width),
      altura: Math.round(r.height),
      visivel: r.width > 0 && r.height > 0,
      dentro_da_viewport: r.left >= 0 && r.right <= window.innerWidth,
      scroll_horizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      // O gate de linguagem proíbe jargão para quem configura.
      jargao: ["mcp","api","payload","uuid","schema","query","lead","stage"].filter(function (j) {
        return new RegExp("\\\\b" + j + "s?\\\\b", "i").test(texto);
      }),
    };
  })()`)) as Record<string, unknown>;

  console.log(JSON.stringify({ ...m, erros_de_console: errors }, null, 2));

  await p.screenshot({ path: "evidence/passo4-capacidade-radar.png", fullPage: false });
  await b.close();

  const text = String(m.texto ?? "");
  const cases: Array<[string, boolean]> = [
    ["a capacidade está na tela", m.presente === true],
    ["o rótulo novo apareceu", text.includes("ficou sem próximo passo")],
    ["a explicação cita quem está esperando", text.includes("esperando sem que nada")],
    ["sem jargão para quem configura", (m.jargao as string[]).length === 0],
    ["sem scroll horizontal", m.scroll_horizontal === false],
    ["sem erro de console", errors.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of cases) {
    console.log(`${ok ? "  ok  " : "FALHA "} ${name}`);
    if (!ok) failures += 1;
  }
  console.log(failures === 0 ? "\nTODOS OS CASOS PASSARAM" : `\n${failures} CASO(S) FALHARAM`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
