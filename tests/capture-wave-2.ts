
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Page } from "@playwright/test";
import * as fs from "node:fs";

import { CARD_ATTR, EVIDENCE, gotoBoard, login, shotPage } from "./qa-helpers";

const USER = process.env.E2E_USER ?? "manager";
const BASELINE_VARIATION_PX = 38;

interface CardMeasurement {
  titulo: string;
  altura: number;
  largura: number;
  elementos: number;
}

async function measureCards(page: Page): Promise<CardMeasurement[]> {
  await page
    .locator(`[${CARD_ATTR}]`)
    .first()
    .waitFor({ state: "visible", timeout: 20_000 });

  const measurements = await page.evaluate((attr: string) => {
    const out: { titulo: string; altura: number; largura: number; elementos: number }[] = [];
    for (const card of Array.from(document.querySelectorAll(`[${attr}]`))) {
      const r = card.getBoundingClientRect();
      const h3 = card.querySelector("h3");

      let elements = 0;
      for (const child of Array.from(card.children)) {
        const fr = child.getBoundingClientRect();
        if (fr.width > 0 && fr.height > 0) elements++;
      }
      out.push({
        titulo: (h3?.textContent ?? card.textContent ?? "").trim().slice(0, 44),
        altura: Math.round(r.height),
        largura: Math.round(r.width),
        elementos: elements,
      });
    }
    return out;
  }, CARD_ATTR);

  if (measurements.length === 0) {
    throw new Error(`[gate] nenhum card [${CARD_ATTR}] no board — nada a medir`);
  }
  return measurements;
}


function reportAlturas(cards: CardMeasurement[]): string {
  const byHeight = new Map<number, string[]>();
  for (const c of cards) {
    byHeight.set(c.altura, [...(byHeight.get(c.altura) ?? []), c.titulo]);
  }
  return [...byHeight.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([h, titles]) => `    ${String(h).padStart(4)}px — ${titles.join(" · ")}`)
    .join("\n");
}

const BASELINE_WAVE_0: CardMeasurement[] = [
  { titulo: "Marina Costa — clareamento", altura: 116, largura: 302, elementos: 4 },
  { titulo: "Rogério Paiva — avaliação inicial", altura: 119, largura: 302, elementos: 4 },
  { titulo: "Clínica Vitalis — implantes", altura: 143, largura: 302, elementos: 5 },
  { titulo: "Família Andrade — 4 tratamentos", altura: 143, largura: 302, elementos: 5 },
  { titulo: "Bruno Tavares — protocolo superior", altura: 143, largura: 302, elementos: 5 },
  { titulo: "Caio Ribeiro — dor de dente", altura: 143, largura: 302, elementos: 5 },
  { titulo: "Patrícia Nunes — prótese fixa", altura: 143, largura: 302, elementos: 5 },
  { titulo: "Helena Marques — ortodontia adulto", altura: 145, largura: 302, elementos: 5 },
  { titulo: "Grupo Odonto Sul — contrato corporativo", altura: 154, largura: 302, elementos: 5 },
  { titulo: "Clínica Vitalis — pacote completo de implant", altura: 154, largura: 302, elementos: 5 },
];


function messageFailure(cards: CardMeasurement[]): string {
  const alturas = new Set(cards.map((c) => c.altura));
  const min = Math.min(...alturas);
  const max = Math.max(...alturas);
  return (
    `FALHA [gate altura] ${alturas.size} alturas distintas em ${cards.length} cards — esperado 1.\n` +
    `    variação ${max - min}px (min ${min}, max ${max}); linha de base da Wave 0 era ${BASELINE_VARIATION_PX}px\n` +
    reportAlturas(cards)
  );
}

async function main(): Promise<void> {


  if (process.env.DEMO === "1") {
    console.info("=== como o gate reprova (dados reais da linha de base da Wave 0) ===");
    console.info(messageFailure(BASELINE_WAVE_0));
    return;
  }

  fs.mkdirSync(EVIDENCE, { recursive: true });
  const browser = await chromium.launch();
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();

  await login(page, USER);
  await gotoBoard(page);

  if (process.env.SELFCHECK === "1") {
    await page.addStyleTag({
      content: `[${CARD_ATTR}]:first-of-type { padding-bottom: 40px !important; }`,
    });
    await page.waitForTimeout(300);
    const cardsFalsos = await measureCards(page);
    const alturasFalsas = new Set(cardsFalsos.map((c) => c.altura));
    const reprovou = alturasFalsas.size > 1;
    console.info(
      reprovou
        ? `PASS  [autoteste] o gate REPROVA quando as alturas divergem — ${alturasFalsas.size} alturas distintas detectadas:\n${reportAlturas(cardsFalsos)}`
        : `FALHA [autoteste] inflei um card e o gate NÃO percebeu — o instrumento está cego`,
    );
    await browser.close();
    process.exit(reprovou ? 0 : 1);
  }

  await shotPage(page, "wave-2-board-depois.png");

  const cards = await measureCards(page);
  const alturas = new Set(cards.map((c) => c.altura));
  const min = Math.min(...alturas);

  console.info(`[medida] ${cards.length} cards no board`);
  console.info(reportAlturas(cards));

  const heightConstante = alturas.size === 1;
  console.info(
    heightConstante
      ? `PASS  [gate altura] altura constante: ${min}px em ${cards.length} cards (linha de base era ${BASELINE_VARIATION_PX}px de variação)`
      : messageFailure(cards),
  );



  const aboveDoBudget = cards.filter((c) => c.elementos > 5);
  console.info(
    aboveDoBudget.length === 0
      ? `PASS  [gate elementos] nenhum card acima de 5 elementos (máx observado: ${Math.max(...cards.map((c) => c.elementos))})`
      : `FALHA [gate elementos] ${aboveDoBudget.length} card(s) acima de 5:\n` +
          aboveDoBudget.map((c) => `    ${c.elementos} elementos — ${c.titulo}`).join("\n"),
  );



  const edges = [
    { nome: "título de 123 caracteres", chave: "Clínica Vitalis — pacote completo" },
    { nome: "valor nulo", chave: "Rogério Paiva" },
    { nome: "8 tags", chave: "Família Andrade" },
  ];
  const widthPattern = cards[0]!.largura;
  const quebras: string[] = [];
  for (const b of edges) {
    const c = cards.find((x) => x.titulo.includes(b.chave.slice(0, 22)));
    if (!c) {
      quebras.push(`${b.nome}: card não encontrado no board`);
      continue;
    }
    if (c.altura !== min) quebras.push(`${b.nome}: altura ${c.altura}px ≠ ${min}px dos demais`);
    if (c.largura !== widthPattern) {
      quebras.push(`${b.nome}: largura ${c.largura}px ≠ ${widthPattern}px dos demais`);
    }
  }
  console.info(
    quebras.length === 0
      ? `PASS  [cenário 7] título de 123 chars, valor nulo e 8 tags não quebram o layout (todos ${min}×${widthPattern}px)`
      : `FALHA [cenário 7] ${quebras.length} quebra(s):\n${quebras.map((q) => `    ${q}`).join("\n")}`,
  );


  const axe = await new AxeBuilder({ page }).analyze();
  const serious = axe.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  const nested = axe.violations.find((v) => v.id === "nested-interactive");
  console.info(
    serious.length === 0
      ? `PASS  [axe] zero violação serious/critical (nested-interactive: ${nested ? `${nested.nodes.length} nós` : "ZERADO, era 11"})`
      : `FALHA [axe] ${serious.length} violação(ões) grave(s): ` +
          serious.map((v) => `${v.impact}:${v.id}(${v.nodes.length} nós)`).join(", "),
  );

  await browser.close();
  if (!heightConstante || aboveDoBudget.length > 0 || quebras.length > 0 || serious.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("❌ Gate da Wave 2 falhou:", err);
  process.exit(1);
});
