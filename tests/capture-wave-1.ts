
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import * as fs from "node:fs";

import { CREDS, EVIDENCE, cardLocator, gotoBoard, login, shotCard, shotPage } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";


const LEAD = "Marina Costa — clareamento";


const LEAD_AGENT_WITH_VERSION = "Rogério Paiva — avaliação inicial";
const LEAD_AGENT_WITHOUT_VERSION = "Caio Ribeiro — dor de dente";

const results: { n: number; nome: string; ok: boolean; detalhe: string }[] = [];
function record(n: number, name: string, ok: boolean, detail: string): void {
  results.push({ n, nome: name, ok, detalhe: detail });
  console.info(`${ok ? "PASS" : "FALHA"}  [cenário ${n}] ${name} — ${detail}`);
}


async function pickAgent(): Promise<{ id: string; name: string; version: number | null }> {
  const env = carregarEnvLocal();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await admin
    .from("ai_agents")
    .select("id,name,published_version_id,is_active")
    .eq("organization_id", CREDS.org_id)
    .is("archived_at", null)
    .eq("is_active", true)
    .order("priority", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw new Error(`ai_agents: ${error.message}`);
  const agent = (data ?? [])[0] as { id: string; name: string; published_version_id: string | null };
  if (!agent) throw new Error("nenhum agente ativo e não-arquivado na org — cenário 1 impossível");

  let version: number | null = null;
  if (agent.published_version_id) {
    const { data: v } = await admin
      .from("ai_agent_versions")
      .select("version_number")
      .eq("id", agent.published_version_id)
      .maybeSingle();
    version = (v as { version_number: number } | null)?.version_number ?? null;
  }
  return { id: agent.id, name: agent.name, version };
}


async function openOwnerMenu(page: Page, title: string): Promise<void> {
  const { card } = await cardLocator(page, title);
  await card.hover();
  const trigger = card.getByRole("button", { name: "Deal actions" });
  if ((await trigger.count()) === 0) {
    throw new Error(`[cenário] card "${title}" sem botão "Ações do negócio"`);
  }
  await trigger.click();
  const sub = page.getByRole("menuitem", { name: "Owner" });
  await sub.waitFor({ state: "visible", timeout: 10_000 });
  await sub.click();
}


async function ownerState(page: Page, title: string) {
  const { card } = await cardLocator(page, title);
  return card.evaluate((el: Element) => {
    const txt = el.textContent ?? "";
    const badge = el.querySelector("[aria-label^='Responsável:']");
    const avatar = badge?.querySelector("span[aria-hidden]");
    const cls = avatar?.className ?? "";
    return {
      semResponsavel: /Sem responsável/.test(txt),
      tooltip: badge?.getAttribute("title") ?? null,
      ariaLabel: badge?.getAttribute("aria-label") ?? null,
      iniciais: avatar?.textContent?.trim() ?? null,

      vazadoComAnel: /border/.test(cls) && /ring/.test(cls),
      preenchido: /bg-accent-soft/.test(cls),
      temEmoji: /\p{Extended_Pictographic}/u.test(txt),
      temBadgeAI: /\bAI\b/.test(txt),
    };
  });
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const agent = await pickAgent();
  console.info(
    `[setup] agente destino: "${agent.name}"${agent.version != null ? ` v${agent.version}` : " (sem versão publicada)"}`,
  );

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  await login(page, "manager");
  await gotoBoard(page);



  const withVersion = await ownerState(page, LEAD_AGENT_WITH_VERSION);
  record(
    1,
    `dono-agente do seed com versão publicada (${LEAD_AGENT_WITH_VERSION.slice(0, 20)}…)`,
    withVersion.vazadoComAnel && / · v\d+$/.test(withVersion.tooltip ?? "") && !withVersion.temEmoji && !withVersion.temBadgeAI,
    `vazadoComAnel=${withVersion.vazadoComAnel} tooltip="${withVersion.tooltip}" emoji=${withVersion.temEmoji} badgeAI=${withVersion.temBadgeAI}`,
  );
  await shotCard(page, LEAD_AGENT_WITH_VERSION, "wave-1-cenario-1-agente-com-versao.png");

  const withoutVersion = await ownerState(page, LEAD_AGENT_WITHOUT_VERSION);
  const tooltipWithoutVersion = withoutVersion.tooltip ?? "";
  record(
    1.2 as unknown as number,
    "agente SEM versão publicada: tooltip só com o nome, sem ' · v' pendurado nem 'undefined'",
    withoutVersion.vazadoComAnel &&
      !/ · v/.test(tooltipWithoutVersion) &&
      !/undefined|null|NaN/i.test(tooltipWithoutVersion) &&
      tooltipWithoutVersion.length > 0,
    `tooltip="${tooltipWithoutVersion}" vazadoComAnel=${withoutVersion.vazadoComAnel}`,
  );
  await shotCard(page, LEAD_AGENT_WITHOUT_VERSION, "wave-1-cenario-1-agente-sem-versao.png");

  const dims = await page.evaluate((titles: string[]) => {
    const out: ({ w: number; h: number; peso: string } | null)[] = [];
    const cards = Array.from(document.querySelectorAll("[data-rfd-draggable-id]"));
    for (const titulo of titles) {
      let find: { w: number; h: number; peso: string } | null = null;
      for (const card of cards) {
        if (!(card.textContent ?? "").includes(titulo)) continue;
        const av = card.querySelector("[aria-label^='Responsável:'] span[aria-hidden]");
        if (!av) break;
        const r = av.getBoundingClientRect();
        find = {
          w: Math.round(r.width),
          h: Math.round(r.height),
          peso: getComputedStyle(av).fontWeight,
        };
        break;
      }
      out.push(find);
    }
    return { agente: out[0]!, humano: out[1]! };
  }, [LEAD_AGENT_WITH_VERSION, "Clínica Vitalis — implantes"]);
  record(
    1.3 as unknown as number,
    "avatar do agente tem MESMO tamanho e peso do humano (§5)",
    !!dims.agente &&
      !!dims.humano &&
      dims.agente.w === dims.humano.w &&
      dims.agente.h === dims.humano.h &&
      dims.agente.peso === dims.humano.peso,
    `agente=${JSON.stringify(dims.agente)} humano=${JSON.stringify(dims.humano)}`,
  );

  const ownerFilter = page.getByRole("button", { name: /^Responsável:/ });
  await ownerFilter.click();
  const menuItems = await page.getByRole("menuitem").allTextContents();
  const hasHuman = menuItems.some((t) => /E2E (Admin|Manager|Agent)/.test(t));
  const hasAgent = menuItems.some((t) => t.includes(agent.name));
  record(
    2,
    "filtro lista agentes JUNTO dos humanos",
    hasHuman && hasAgent,
    `humano=${hasHuman} agente=${hasAgent} · itens: ${menuItems.join(" | ").slice(0, 170)}`,
  );

  const segregation = await page.evaluate((nameAgent: string) => {
    const items = Array.from(
      document.querySelectorAll('[role="menuitem"], [role="separator"]'),
    );
    let lastHuman = -1;
    let firstAgent = -1;
    items.forEach((el, i) => {
      const t = (el.textContent ?? "").trim();
      if (el.getAttribute("role") !== "menuitem") return;
      if (t === "Me") return;
      if (/E2E (Admin|Manager|Agent)/.test(t)) lastHuman = i;
      if (firstAgent === -1 && t.includes(nameAgent)) firstAgent = i;
    });
    if (lastHuman === -1 || firstAgent === -1) {
      return { medivel: false, separadoresEntre: -1, ordem: items.map((e) => (e.textContent ?? "").trim().slice(0, 18)) };
    }
    const start = Math.min(lastHuman, firstAgent);
    const end = Math.max(lastHuman, firstAgent);
    const separadoresBetween = items
      .slice(start + 1, end)
      .filter((e) => e.getAttribute("role") === "separator").length;
    return { medivel: true, separadoresEntre: separadoresBetween, ordem: [] as string[] };
  }, agent.name);
  record(
    2.2 as unknown as number,
    "sem separador segregando agentes dos humanos (a lista é MESMA de verdade)",
    segregation.medivel && segregation.separadoresEntre === 0,
    segregation.medivel
      ? `separadores entre o último humano e o primeiro agente: ${segregation.separadoresEntre}`
      : `não deu para medir — ordem do menu: ${segregation.ordem.join(" | ")}`,
  );
  await shotPage(page, "wave-1-cenario-2-filtro-aberto.png", false);

  await page.getByRole("menuitem").filter({ hasText: agent.name }).first().click();
  await page.waitForTimeout(1200);
  const visible = await page.locator("[data-rfd-draggable-id]").allTextContents();
  const hasRogerio = visible.some((t) => t.includes(LEAD_AGENT_WITH_VERSION));
  const hasCaio = visible.some((t) => t.includes(LEAD_AGENT_WITHOUT_VERSION));
  const hasHumanLead = visible.some((t) => t.includes("Grupo Odonto Sul"));
  record(
    2.1 as unknown as number,
    `filtrar por "${agent.name}" devolve SÓ os leads dele`,
    hasRogerio && !hasCaio && !hasHumanLead,
    `Rogério(Lia)=${hasRogerio} · Caio(OUTRO agente)=${hasCaio} · lead humano=${hasHumanLead}`,
  );
  await shotPage(page, "wave-1-cenario-2-filtrado-por-agente.png");


  await page.getByRole("button", { name: /^Responsável:/ }).click();
  await page.getByRole("menuitem", { name: "All" }).click();
  await page.waitForTimeout(800);


  await openOwnerMenu(page, LEAD);
  const agentItem = page.getByRole("menuitem").filter({ hasText: agent.name }).first();
  if ((await agentItem.count()) === 0) {
    throw new Error(`[cenário 1] agente "${agent.name}" não aparece no submenu Responsável`);
  }
  await agentItem.click();
  await page.waitForTimeout(1500);

  const s1 = await ownerState(page, LEAD);
  const tooltipExpected = agent.version != null ? `${agent.name} · v${agent.version}` : agent.name;
  record(
    1.1 as unknown as number,
    "atribuir a agente PELA UI: card vira avatar vazado com anel + tooltip certo",
    s1.vazadoComAnel &&
      !s1.semResponsavel &&
      !s1.temEmoji &&
      !s1.temBadgeAI &&
      s1.tooltip === tooltipExpected,
    `vazadoComAnel=${s1.vazadoComAnel} semResponsavel=${s1.semResponsavel} emoji=${s1.temEmoji} badgeAI=${s1.temBadgeAI} tooltip="${s1.tooltip}"`,
  );
  await shotCard(page, LEAD, "wave-1-cenario-1-card-agente.png");


  await openOwnerMenu(page, LEAD);
  const human = page.getByRole("menuitem").filter({ hasText: "E2E Manager" }).first();
  if ((await human.count()) === 0) throw new Error("[cenário 3] humano não listado no submenu");
  await human.click();
  await page.waitForTimeout(1500);
  await page.reload();
  await page.waitForLoadState("networkidle").catch(() => null);
  const s3 = await ownerState(page, LEAD);
  record(
    3,
    "transferência agente→humano persiste após reload",
    s3.preenchido && !s3.vazadoComAnel && !s3.semResponsavel,
    `preenchido=${s3.preenchido} vazadoComAnel=${s3.vazadoComAnel} aria="${s3.ariaLabel}"`,
  );
  await shotCard(page, LEAD, "wave-1-cenario-3-dono-humano.png");

  await openOwnerMenu(page, LEAD);
  await page.getByRole("menuitem").filter({ hasText: agent.name }).first().click();
  await page.waitForTimeout(1500);
  await page.reload();
  await page.waitForLoadState("networkidle").catch(() => null);
  const s3B = await ownerState(page, LEAD);
  record(
    3.1 as unknown as number,
    "transferência humano→agente persiste após reload",
    s3B.vazadoComAnel && !s3B.semResponsavel,
    `vazadoComAnel=${s3B.vazadoComAnel} tooltip="${s3B.tooltip}"`,
  );
  await shotCard(page, LEAD, "wave-1-cenario-3-dono-agente.png");


  const axe = await new AxeBuilder({ page }).analyze();
  const serious = axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  record(
    5 as unknown as number,
    "axe-core sem violação nova",
    serious.length === 0,
    serious.length === 0
      ? `${axe.violations.length} violação(ões) leve(s), 0 grave`
      : serious.map((v) => `${v.impact}:${v.id}(${v.nodes.length})`).join(", "),
  );
  await shotPage(page, "wave-1-board-com-agente.png");


  const viewerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const viewerPage = await viewerCtx.newPage();
  await login(viewerPage, "viewer");
  await gotoBoard(viewerPage);
  const { card: viewerCard } = await cardLocator(viewerPage, LEAD);
  await viewerCard.hover();
  const viewerTrigger = viewerCard.getByRole("button", { name: "Deal actions" });
  let submenuVisible = false;
  if ((await viewerTrigger.count()) > 0) {
    await viewerTrigger.click();
    submenuVisible = await viewerPage
      .getByRole("menuitem", { name: "Owner" })
      .isVisible()
      .catch(() => false);
  }
  record(
    4,
    "viewer NÃO consegue reatribuir",
    !submenuVisible,
    submenuVisible
      ? "submenu Responsável VISÍVEL para viewer — RBAC furado"
      : `menu ${(await viewerTrigger.count()) > 0 ? "abre, mas sem submenu Responsável" : "nem existe para viewer"}`,
  );
  await shotPage(viewerPage, "wave-1-cenario-4-viewer.png", false);
  await viewerCtx.close();


  await openOwnerMenu(page, LEAD);
  await page.getByRole("menuitem", { name: "No owner" }).click();
  await page.waitForTimeout(1500);
  const sEnd = await ownerState(page, LEAD);
  record(
    6 as unknown as number,
    'fixture restaurado para "Sem responsável" pela UI',
    sEnd.semResponsavel,
    `semResponsavel=${sEnd.semResponsavel}`,
  );

  await browser.close();

  const failures = results.filter((r) => !r.ok);
  console.info(`\n=== WAVE 1: ${results.length - failures.length}/${results.length} PASS ===`);
  if (failures.length) {
    for (const f of failures) console.info(`  FALHA [${f.n}] ${f.nome}: ${f.detalhe}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("❌ Wave 1 falhou:", err);
  process.exit(1);
});
