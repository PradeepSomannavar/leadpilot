
import { chromium, type Locator, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import pg from "pg";

import { applyLeadStateUpdate } from "@/lib/agent-engine/agent/lead-state";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

import {
  BASE,
  CREDS,
  EVIDENCE,
  cardLocator,
  carimbar,
  gotoBoard,
  login,
  shotCard,
  shotPage,
} from "./qa-helpers";

const envVars = carregarEnvLocal();
const admin = createClient(envVars.NEXT_PUBLIC_SUPABASE_URL!, envVars.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const pool = new pg.Pool({ connectionString: envVars.SUPABASE_DB_URL });

const ORG = CREDS.org_id as string;
const PIPELINE = (CREDS.crm_vivo as { pipeline_id: string }).pipeline_id;
const STAGE = Object.values((CREDS.crm_vivo as { stage_ids: Record<string, string> }).stage_ids)[0]!;
const OWNER = (CREDS.users as Record<string, { id: string }>).manager!.id;


const PREFIX = "QA-W4";
const RUN = randomUUID().slice(0, 8);
const PHONE_BASE = 900_000_000 + (parseInt(RUN, 16) % 90_000_000);

type State = "PASS" | "FALHA" | "BLOQUEADO";
const results: { n: string; nome: string; estado: State; detalhe: string }[] = [];
function record(n: string, name: string, ok: boolean, detail: string, state?: State): void {
  const e: State = state ?? (ok ? "PASS" : "FALHA");
  results.push({ n, nome: name, estado: e, detalhe: detail });
  console.info(`${e.padEnd(9)} [cenário ${n}] ${name} — ${detail}`);
}

interface Case {
  contactId: string;

  leadIds: string[];
  titulos: string[];
  acao: string | null;
}

async function buildCases(): Promise<Record<string, Case>> {
  const spec: { chave: string; leads: number; acao: string | null }[] = [
    { chave: "A", leads: 1, acao: `Enviar o orçamento do protocolo (${RUN}/A)` },
    { chave: "C", leads: 1, acao: `Ligar para confirmar o horário (${RUN}/C)` },
    { chave: "D", leads: 2, acao: `Confirmar qual negócio seguir (${RUN}/D)` },
    { chave: "AND", leads: 1, acao: `Mandar o contrato versão UM (${RUN}/E)` },
    { chave: "N", leads: 1, acao: null },
  ];

  const cases: Record<string, Case> = {};
  for (const s of spec) {
    const contact = await insert("contacts", {
      organization_id: ORG,
      name: `${PREFIX} ${RUN} contato ${s.chave}`,
      display_name: `${PREFIX} ${RUN} contato ${s.chave}`,
      phone_number: `+5511${PHONE_BASE + s.chave.charCodeAt(0) - 65}`,
      source: "manual",
    });

    const leadIds: string[] = [];
    const titles: string[] = [];
    for (let i = 0; i < s.leads; i++) {
      const titulo = `${PREFIX} ${RUN} ${s.chave}${s.leads > 1 ? i + 1 : ""} — negócio de prova`;
      titles.push(titulo);
      leadIds.push(
        await insert("crm_leads", {
          organization_id: ORG,
          pipeline_id: PIPELINE,
          stage_id: STAGE,
          contact_id: contact,
          title: titulo,
          status: "open",
          source: "manual",
          value_cents: 100_000 + i * 50_000,
          currency: "BRL",

          owner_kind: "user",
          owner_user_id: OWNER,
          owner_agent_id: null,
          position_in_stage: 8000 + i,
          last_activity_at: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(),
        }),
      );
    }

    if (s.acao !== null || s.chave === "N") {
      await writeNextAction(contact, s.acao);
    }

    cases[s.chave] = { contactId: contact, leadIds, titulos: titles, acao: s.acao };
    console.info(
      `[caso ${s.chave}] contato ${contact.slice(0, 8)} · ${s.leads} lead(s) · ação=${s.acao ?? "(nenhuma)"}`,
    );
  }
  return cases;
}

async function writeNextAction(contactId: string, action: string | null): Promise<void> {
  const r = await applyLeadStateUpdate(pool, { tenantId: ORG, leadId: contactId }, { next_action: action });
  if (r.ok !== true) throw new Error(`escrever next_action: ${JSON.stringify(r).slice(0, 200)}`);
}

async function insert(table: string, row: Record<string, unknown>): Promise<string> {
  const { data, error } = await admin.from(table).insert(row as never).select("id").single();
  if (error || !data) throw new Error(`inserir ${table}: ${error?.code} ${error?.message}`);
  return (data as { id: string }).id;
}

async function clean(): Promise<{ leads: number; contatos: number }> {
  const target = `${PREFIX} %`;
  const leads = await pool.query<{ id: string }>(
    `select id from crm_leads where organization_id = $1 and title like $2`,
    [ORG, target],
  );
  const ids = leads.rows.map((r) => r.id);
  if (ids.length > 0) {
    await pool.query(`delete from crm_lead_activities where lead_id = any($1::uuid[])`, [ids]);
    await pool.query(`delete from crm_leads where id = any($1::uuid[])`, [ids]);
  }
  const contacts = await pool.query<{ id: string }>(
    `select id from contacts where organization_id = $1 and name like $2`,
    [ORG, target],
  );
  const cids = contacts.rows.map((r) => r.id);
  if (cids.length > 0) {
    await pool.query(`delete from lead_state where contact_id = any($1::uuid[])`, [cids]);
    await pool.query(`delete from contacts where id = any($1::uuid[])`, [cids]);
  }
  return { leads: ids.length, contatos: cids.length };
}

const APPROVE = /aprovar|aprovo|confirmar a[çc][ãa]o/i;


const IGNORAR = /ignorar|descartar|recusar|dispensar|n[ãa]o agora|^[✕×x]$/i;


async function nameAccessible(b: Locator): Promise<string> {
  const label = ((await b.getAttribute("aria-label")) ?? "").trim();
  if (label) return label;
  return ((await b.textContent()) ?? "").trim();
}


async function buttonsCard(card: Locator): Promise<string[]> {
  const buttons = card.getByRole("button");
  const n = await buttons.count();
  const names: string[] = [];
  for (let i = 0; i < n; i++) {
    names.push((await nameAccessible(buttons.nth(i))) || "(no name)");
  }
  return names;
}

async function clickButton(card: Locator, pattern: RegExp): Promise<string | null> {
  const buttons = card.getByRole("button");
  const n = await buttons.count();
  for (let i = 0; i < n; i++) {
    const b = buttons.nth(i);
    const name = await nameAccessible(b);
    if (pattern.test(name)) {
      await b.click();
      return name;
    }
  }
  return null;
}

async function rangeDoAgent(card: Locator): Promise<{ el: Locator; texto: string; altura: number }> {
  const el = card.locator(":scope > div").nth(1);
  if ((await el.count()) === 0) {
    throw new Error("[faixa] card sem a 2ª div direta — anatomia mudou; releia o contrato §5");
  }
  const box = await el.boundingBox();
  const height = box?.height ?? -1;
  if (height < 12 || height > 44) {
    const all = await card.locator(":scope > div").allTextContents();
    throw new Error(
      `[faixa] a 2ª div tem ${Math.round(height)}px — não é a faixa do agente (h-6 ≈ 24px).\n` +
        `Divs do card: ${all.map((t) => `"${t.replace(/\s+/g, " ").slice(0, 40)}"`).join(" | ")}`,
    );
  }
  return { el, texto: ((await el.innerText()) ?? "").replace(/\s+/g, " ").trim(), altura: height };
}


async function rowsOfTimeline(page: Page): Promise<string[]> {
  const text = await page.evaluate(() => {
    const panels = Array.from(document.querySelectorAll('[role="tabpanel"]')) as HTMLElement[];
    const visible = panels.find((p) => p.offsetParent !== null) ?? panels[0];
    return visible?.innerText ?? "";
  });
  return text
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

async function openTimeline(page: Page, contactId: string): Promise<void> {
  await page.goto(`${BASE}/app/contacts/${contactId}`);
  await page.waitForLoadState("networkidle").catch(() => null);
  const tab = page
    .getByRole("tab", { name: /timeline/i })
    .or(page.getByRole("button", { name: /^Timeline$/i }));
  if ((await tab.count()) > 0) await tab.first().click();
  await page
    .waitForFunction(() => {
      const panels = Array.from(document.querySelectorAll('[role="tabpanel"]')) as HTMLElement[];
      const v = panels.find((p) => p.offsetParent !== null) ?? panels[0];
      return (v?.innerText ?? "").trim().length > 0;
    }, { timeout: 20_000 })
    .catch(() => null);
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LABEL_RAW = /\b(next_action_approved|next_action_dismissed|stage_changed|ai_turn|note)\b/;

function rowsNew(before: string[], after: string[]): string[] {
  const count = new Map<string, number>();
  for (const l of before) count.set(l, (count.get(l) ?? 0) + 1);
  const newValue: string[] = [];
  for (const l of after) {
    const c = count.get(l) ?? 0;
    if (c > 0) count.set(l, c - 1);
    else newValue.push(l);
  }
  return newValue;
}


async function hasActorHuman(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const panels = Array.from(document.querySelectorAll('[role="tabpanel"]')) as HTMLElement[];
    const v = panels.find((p) => p.offsetParent !== null) ?? panels[0];
    if (!v) return false;
    return v.querySelectorAll("[class*='bg-accent-soft'], [class*='bg-accent']").length > 0;
  });
}

async function activitiesLead(leadId: string): Promise<{ type: string; actor_kind: string; reason: string | null }[]> {
  const r = await pool.query<{ type: string; actor_kind: string; reason: string | null }>(
    `select type, actor_kind, reason from crm_lead_activities where lead_id = $1 order by created_at`,
    [leadId],
  );
  return r.rows;
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });

  const suffix = carimbar([
    "tests/capture-wave-4-cenarios.ts",
    "components/kanban/KanbanCard.tsx",
    "components/kanban/KanbanBoard.tsx",
    "components/kanban/KanbanCardActions.tsx",
    "lib/kanban/card-state.ts",
    "hooks/kanban/useBoard.ts",
    "lib/leads/active-lead.ts",
    "lib/leads/activity-vocabulary.ts",
    "components/contacts/TimelineView.tsx",
  ]);
  const png = (name: string) => `wave-4-${name}${suffix}.png`;


  const go = await pool.query<{ com_acao: string; com_lead: string; no_board: string }>(
    `select
       (select count(*) from lead_state where organization_id = $1 and next_action is not null) com_acao,
       (select count(*) from crm_leads l join lead_state ls
          on ls.contact_id = l.contact_id and ls.organization_id = l.organization_id
        where l.organization_id = $1 and l.status = 'open' and ls.next_action is not null) com_lead,
       (select count(*) from crm_leads where organization_id = $1 and pipeline_id = $2
          and status = 'open' and contact_id is not null) no_board`,
    [ORG, PIPELINE],
  );
  const v = go.rows[0]!;
  record(
    "0",
    "DADO REAL: existe caso de demonstração para a próxima ação?",
    Number(v.com_lead) > 0,
    `${v.com_acao} contatos com next_action · ${v.com_lead} deles com negócio aberto · ` +
      `${v.no_board} cards do board têm contato. Interseção ${Number(v.com_lead) > 0 ? "existe" : "VAZIA"}.`,
    Number(v.com_lead) > 0 ? "PASS" : "BLOQUEADO",
  );

  const beforeOfCleanup = await clean();
  if (beforeOfCleanup.leads > 0 || beforeOfCleanup.contatos > 0) {
    console.info(
      `[limpeza inicial] removi sobra de rodada anterior: ${beforeOfCleanup.leads} lead(s), ${beforeOfCleanup.contatos} contato(s)`,
    );
  }

  const cases = await buildCases();
  const browser = await chromium.launch();

  try {
    const page = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ).newPage();
    page.setDefaultTimeout(60_000);
    page.setDefaultNavigationTimeout(60_000);

    const responses: { metodo: string; url: string; status: number }[] = [];
    page.on("response", (r) => {
      const req = r.request();
      if (req.method() !== "GET") responses.push({ metodo: req.method(), url: r.url(), status: r.status() });
    });

    await login(page, "manager");
    await gotoBoard(page);


    const { card: cardLocal } = await cardLocator(page, cases.A!.titulos[0]!);
    const range = await rangeDoAgent(cardLocal);
    const buttonsLocal = await buttonsCard(cardLocal);
    const showsAction = range.texto.includes(cases.A!.acao!);
    const hasApprove = buttonsLocal.some((b) => APPROVE.test(b));
    const hasIgnorar = buttonsLocal.some((b) => IGNORAR.test(b));

    record(
      "13.a.1",
      "a faixa do agente mostra a próxima ação proposta",
      showsAction,
      showsAction
        ? `faixa diz: "${range.texto}"`
        : `faixa diz "${range.texto}" — não contém a ação "${cases.A!.acao}"`,
    );
    record(
      "13.a.2",
      "os DOIS botões de decisão existem no card",
      hasApprove && hasIgnorar,
      `botões no card: ${buttonsLocal.length ? buttonsLocal.map((b) => `"${b}"`).join(", ") : "(nenhum)"} ` +
        `→ aprovar=${hasApprove} ignorar=${hasIgnorar}`,
    );
    await shotCard(page, cases.A!.titulos[0]!, png("13a-card-com-proposta"));

    const featureThere = showsAction && hasApprove && hasIgnorar;


    if (hasApprove) {
      await openTimeline(page, cases.A!.contactId);
      const timelineBefore = await rowsOfTimeline(page);
      await gotoBoard(page);

      const { card } = await cardLocator(page, cases.A!.titulos[0]!);
      const brand = responses.length;
      const clicado = await clickButton(card, APPROVE);
      if (!clicado) throw new Error("13.b: o botão de aprovar existia no 13.a e sumiu ao reabrir o board");
      await page.waitForTimeout(2500);

      await openTimeline(page, cases.A!.contactId);
      const timelineAfter = await rowsOfTimeline(page);
      const newValue = rowsNew(timelineBefore, timelineAfter);
      const textNew = newValue.join(" | ");
      const actorHuman = await hasActorHuman(page);
      const rowsLocal = await activitiesLead(cases.A!.leadIds[0]!);
      const approval = rowsLocal.find((r) => r.type === "next_action_approved");

      record(
        "13.b.1",
        "APROVAR faz nascer uma linha nova na timeline",
        newValue.length > 0 && /aprovad/i.test(textNew),
        newValue.length === 0
          ? "nenhuma linha nova — a timeline não mudou depois do clique"
          : `linhas novas: ${textNew.slice(0, 160)}`,
      );
      record(
        "13.b.2",
        "a linha é de HUMANO e tem motivo legível (sem uuid, sem rótulo cru)",
        actorHuman && !UUID.test(textNew) && !LABEL_RAW.test(textNew) && textNew.length > 0,
        `ator humano=${actorHuman} · uuid=${UUID.test(textNew)} · rótulo cru=${LABEL_RAW.test(textNew)}`,
      );
      record(
        "13.b.3",
        "no banco: atividade next_action_approved com actor_kind=user",
        approval?.actor_kind === "user",
        approval
          ? `type=${approval.type} actor_kind=${approval.actor_kind} reason="${approval.reason ?? "(null)"}"`
          : `nenhuma atividade de aprovação — tipos gravados: ${rowsLocal.map((r) => r.type).join(", ") || "(nenhum)"}`,
      );
      console.info(
        `[mecanismo] respostas não-GET durante o clique: ${responses
          .slice(brand)
          .map((r) => `${r.metodo} ${r.status}`)
          .join(", ") || "(nenhuma)"}`,
      );
      await shotPage(page, png("13b-timeline-aprovacao"), false);
    } else {
      record("13.b.1", "APROVAR faz nascer uma linha nova na timeline", false, "sem botão de aprovar", "BLOQUEADO");
      record("13.b.2", "a linha é de HUMANO e tem motivo legível", false, "sem botão de aprovar", "BLOQUEADO");
      record("13.b.3", "no banco: next_action_approved com actor_kind=user", false, "sem botão de aprovar", "BLOQUEADO");
    }


    if (hasIgnorar) {
      await openTimeline(page, cases.C!.contactId);
      const before = await rowsOfTimeline(page);
      await gotoBoard(page);

      const { card } = await cardLocator(page, cases.C!.titulos[0]!);
      const clicado = await clickButton(card, IGNORAR);
      if (!clicado) throw new Error("13.c: o botão de ignorar existia no 13.a e sumiu ao reabrir o board");
      await page.waitForTimeout(2500);

      await openTimeline(page, cases.C!.contactId);
      const newValue = rowsNew(before, await rowsOfTimeline(page));
      const textNew = newValue.join(" | ");
      const rowsC = await activitiesLead(cases.C!.leadIds[0]!);
      const refusal = rowsC.find((r) => r.type === "next_action_dismissed");

      record(
        "13.c.1",
        "IGNORAR também deixa registro na timeline — a recusa é sinal",
        newValue.length > 0 && /descartad|ignorad|recusad/i.test(textNew),
        newValue.length === 0
          ? "nada nasceu: o 'não' do humano sumiu, e o agente vai repropor o que já foi negado"
          : `linhas novas: ${textNew.slice(0, 160)}`,
      );
      record(
        "13.c.2",
        "no banco: next_action_dismissed com actor_kind=user",
        refusal?.actor_kind === "user",
        refusal
          ? `type=${refusal.type} actor_kind=${refusal.actor_kind} reason="${refusal.reason ?? "(null)"}"`
          : `nenhuma atividade de recusa — tipos gravados: ${rowsC.map((r) => r.type).join(", ") || "(nenhum)"}`,
      );
      await shotPage(page, png("13c-timeline-recusa"), false);
    } else {
      record("13.c.1", "IGNORAR também deixa registro na timeline", false, "sem botão de ignorar", "BLOQUEADO");
      record("13.c.2", "no banco: next_action_dismissed com actor_kind=user", false, "sem botão de ignorar", "BLOQUEADO");
    }


    await gotoBoard(page);
    const whereAppears: string[] = [];
    for (const [i, titulo] of cases.D!.titulos.entries()) {
      const { card } = await cardLocator(page, titulo);
      const rangeLocal = await rangeDoAgent(card);
      if (rangeLocal.texto.includes(cases.D!.acao!)) whereAppears.push(`${cases.D!.leadIds[i]!.slice(0, 8)} (${titulo.slice(-20)})`);
    }
    record(
      "13.d.1",
      "a próxima ação do CONTATO aparece em no máximo UM negócio",
      featureThere && whereAppears.length <= 1,
      featureThere
        ? `contato com 2 negócios abertos → a ação aparece em ${whereAppears.length} card(s)` +
          (whereAppears.length ? `: ${whereAppears.join(", ")}` : "") +
          (whereAppears.length > 1 ? " — o join por contact_id vazou para os dois" : "")
        : "o board não mostra proposta em card nenhum (13.a reprovou) — 'no máximo um' " +
          "seria verdade por AUSÊNCIA, não por acerto",
      featureThere ? undefined : "BLOQUEADO",
    );

    if (whereAppears.length === 1) {
      const idx = cases.D!.titulos.findIndex((t) => whereAppears[0]!.includes(t.slice(-20)));
      const { card } = await cardLocator(page, cases.D!.titulos[idx]!);
      await clickButton(card, APPROVE);
      await page.waitForTimeout(2500);
      const afetados: string[] = [];
      for (const leadId of cases.D!.leadIds) {
        const rows = await activitiesLead(leadId);
        if (rows.some((r) => r.type.startsWith("next_action_"))) afetados.push(leadId.slice(0, 8));
      }
      record(
        "13.d.2",
        "aprovar num negócio não executa pelo outro",
        afetados.length === 1,
        `negócios com atividade de próxima ação: ${afetados.length} (${afetados.join(", ") || "nenhum"})`,
      );
    } else {
      record(
        "13.d.2",
        "aprovar num negócio não executa pelo outro",
        false,
        `a ação apareceu em ${whereAppears.length} card(s) — sem alvo único, o teste não decide`,
        "BLOQUEADO",
      );
    }
    await shotPage(page, png("13d-um-contato-dois-negocios"), false);


    await gotoBoard(page);
    const actionNew = `Mandar o contrato versão DOIS (${RUN}/E)`;
    const { card: cardAnd } = await cardLocator(page, cases.E!.titulos[0]!);
    const rangeAndBefore = await rangeDoAgent(cardAnd);

    await writeNextAction(cases.E!.contactId, actionNew);
    const brandAnd = responses.length;
    const cliquei = (await clickButton(cardAnd, APPROVE)) !== null;
    await page.waitForTimeout(3000);

    const rowsAnd = await activitiesLead(cases.E!.leadIds[0]!);
    const performedOld = rowsAnd.some((r) => r.type === "next_action_approved");
    const stateAnd = await pool.query<{ next_action: string | null }>(
      `select next_action from lead_state where organization_id = $1 and contact_id = $2`,
      [ORG, cases.E!.contactId],
    );
    const conflict = responses.slice(brandAnd).filter((r) => r.status === 409);
    const rangeAndAfter = cliquei ? await rangeDoAgent(cardAnd) : rangeAndBefore;

    record(
      "13.e.1",
      "clique com autorização vencida NÃO executa a ação antiga",
      cliquei && !performedOld,
      cliquei
        ? `atividades gravadas: ${rowsAnd.map((r) => r.type).join(", ") || "(nenhuma)"} · ` +
          `lead_state.next_action = "${stateAnd.rows[0]?.next_action ?? "(null)"}"`
        : "não cliquei: sem botão de aprovar",
      cliquei ? undefined : "BLOQUEADO",
    );
    record(
      "13.e.2",
      "o servidor RECUSA com 409",
      conflict.length > 0,
      conflict.length > 0
        ? `409 em ${conflict.map((r) => r.url.replace(BASE, "")).join(", ")}`
        : `nenhum 409 — respostas: ${responses.slice(brandAnd).map((r) => `${r.status}`).join(", ") || "(nenhuma)"}`,
    );
    record(
      "13.e.3",
      "a tela passa a mostrar a ação NOVA",
      rangeAndAfter.texto.includes(actionNew),
      `faixa antes: "${rangeAndBefore.texto}" → depois: "${rangeAndAfter.texto}"`,
    );
    await shotCard(page, cases.E!.titulos[0]!, png("13e-autorizacao-vencida"));


    await gotoBoard(page);
    const { card: cardN } = await cardLocator(page, cases.N!.titulos[0]!);
    const textN = ((await cardN.innerText()) ?? "").replace(/\s+/g, " ");
    const rangeN = await rangeDoAgent(cardN);
    const buttonsN = await buttonsCard(cardN);


    const hasTitulo = textN.includes(`${PREFIX} ${RUN} N`);
    const hasValue = /R\$/.test(textN);
    const hasOwner = /E2E Manager|Manager/i.test(textN) || buttonsN.length > 0;
    const renderizou = hasTitulo && hasValue && hasOwner;
    record(
      "14.pre",
      "PERNA POSITIVA: o card renderizou conteúdo (título, valor, dono)",
      renderizou,
      `título=${hasTitulo} valor=${hasValue} dono=${hasOwner} · card diz: "${textN.slice(0, 90)}"`,
    );

    if (renderizou) {
      const hasTraco = /(^|\s)[—–-](\s|$)/.test(rangeN.texto);
      record(
        "14.a",
        "a faixa NÃO mostra travessão nem placeholder vazio",
        !hasTraco && !/null|undefined/i.test(rangeN.texto),
        `faixa: "${rangeN.texto || "(vazia)"}" (${Math.round(rangeN.altura)}px)`,
      );
      const STATES_ABSENCE = /[—–]|\bN\/?A\b|sem (pr[óo]xima )?a[çc][ãa]o|nenhuma a[çc][ãa]o|vazi[oa]/i;
      const heightIgual = Math.abs(rangeN.altura - range.altura) < 2;
      const hasStage = / em .+/.test(textN);
      record(
        "14.b",
        "faixa reservada NÃO AFIRMA ausência — e o card no estado normal não está vazio",
        !STATES_ABSENCE.test(rangeN.texto) && heightIgual && hasStage,
        `faixa: "${rangeN.texto || "(no text)"}" · ${Math.round(rangeN.altura)}px vs ` +
          `${Math.round(range.altura)}px no card com proposta (igual=${heightIgual}) · ` +
          `rodapé com estágio=${hasStage}`,
      );
      const withoutDecision =
        !buttonsN.some((b) => APPROVE.test(b)) &&
        !buttonsN.some((b) => IGNORAR.test(b) && b !== "(no name)");
      record(
        "14.c",
        "card sem proposta NÃO tem botões de decisão",
        featureThere && withoutDecision,
        featureThere
          ? `botões: ${buttonsN.map((b) => `"${b}"`).join(", ") || "(nenhum)"}`
          : "nenhum card tem botão de decisão hoje — a ausência aqui não distingue nada",
        featureThere ? undefined : "BLOQUEADO",
      );
    } else {
      for (const c of ["14.a", "14.b", "14.c"]) {
        record(c, "cenário 14", false, "perna positiva falhou — nada depois disto conta", "BLOQUEADO");
      }
    }
    await shotCard(page, cases.N!.titulos[0]!, png("14-card-sem-proposta"));
  } finally {
    await browser.close();
    const removed = await clean();
    console.info(`[limpeza] removi ${removed.leads} lead(s) e ${removed.contatos} contato(s) desta rodada`);
    await pool.end().catch(() => null);
  }

  const pass = results.filter((r) => r.estado === "PASS").length;
  const failure = results.filter((r) => r.estado === "FALHA").length;
  const bloq = results.filter((r) => r.estado === "BLOQUEADO").length;
  console.info(`\n=== WAVE 4: ${pass} verdes · ${failure} vermelhos · ${bloq} bloqueados ===`);
  for (const r of results.filter((x) => x.estado !== "PASS")) {
    console.info(`  ${r.estado} [${r.n}] ${r.nome}: ${r.detalhe}`);
  }
  if (failure > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("❌ Wave 4 falhou:", err);


  await clean().catch(() => null);
  await pool.end().catch(() => null);
  process.exit(1);
});
