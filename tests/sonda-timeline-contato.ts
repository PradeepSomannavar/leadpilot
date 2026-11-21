import { chromium } from "@playwright/test";

import { BASE, EVIDENCE, login, shotPage } from "./qa-helpers";

const CONTATO_ID = "5b37994e-4ba0-46ff-99ca-7b8364a67909"; // Ana Souza LGPD E2E

async function main(): Promise<void> {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  const errosConsole: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errosConsole.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => errosConsole.push(`pageerror: ${e.message.slice(0, 300)}`));

  const capturas: { timeline: { status: number; corpo: string } | null } = { timeline: null };
  const estourados: string[] = [];
  page.on("response", async (r) => {
    if (r.status() === 429) estourados.push(r.url().replace(BASE, ""));
    if (!r.url().includes("/timeline")) return;
    capturas.timeline = {
      status: r.status(),
      corpo: (await r.text().catch(() => "")).slice(0, 600),
    };
  });

  await login(page, "admin");
  await page.goto(`${BASE}/app/contacts/${CONTATO_ID}`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Timeline" }).click();

  const painel = page.locator("main");
  await painel
    .locator("li")
    .or(painel.getByText("Nenhuma atividade registrada"))
    .first()
    .waitFor({ state: "visible", timeout: 15_000 });

  // O que o usuário realmente enxerga na área abaixo das abas.
  const textoVisivel = (await painel.innerText().catch(() => "")).slice(0, 400);
  // Escopado ao painel: o menu lateral também é lista, e contar `li` solto
  // inflaria o número com navegação — medida frouxa que eu mesmo reprovaria.
  const linhas = await painel.locator("li").count();

  await shotPage(page, "sonda-timeline-contato.png");

  console.info("=== RESPOSTA DA ROTA /timeline ===");
  console.info(capturas.timeline ? `HTTP ${capturas.timeline.status}\n${capturas.timeline.corpo}` : "NENHUMA CHAMADA À ROTA");
  console.info("\n=== QUEM LEVOU 429 ===");
  console.info(estourados.length ? estourados.join("\n") : "(nenhum)");
  console.info("\n=== ERROS DE CONSOLE ===");
  console.info(errosConsole.length ? errosConsole.join("\n") : "(nenhum)");
  console.info("\n=== ITENS <li> RENDERIZADOS ===");
  console.info(String(linhas));
  console.info("\n=== TEXTO VISÍVEL ===");
  console.info(textoVisivel);
  console.info(`\nprint: ${EVIDENCE}/sonda-timeline-contato.png`);

  await browser.close();
}

void main();
