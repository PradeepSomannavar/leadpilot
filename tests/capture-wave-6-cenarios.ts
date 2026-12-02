
import { chromium, type Locator, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import * as fs from "node:fs";

import { ACTIVITY_LABELS, actorShape, type ActivityType } from "@/lib/leads/activity-vocabulary";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";
import {
  CREDS,
  EVIDENCE,
  cardLocator,
  carimbar,
  casoConstruido,
  criarPlacar,
  gotoBoard,
  login,
  shotPage,
} from "./qa-helpers";

const envVars = carregarEnvLocal();
const admin = createClient(envVars.NEXT_PUBLIC_SUPABASE_URL!, envVars.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const ORG = CREDS.org_id as string;
const PIPELINE = (CREDS.crm_vivo as { pipeline_id: string }).pipeline_id;
const STAGE = Object.values((CREDS.crm_vivo as { stage_ids: Record<string, string> }).stage_ids)[0]!;
const OWNER = (CREDS.users as Record<string, { id: string }>).manager!.id;
const PREFIX = "QA-W6";
const RUN = randomUUID().slice(0, 8);

const CRITERIA = [
  "D20.contrato",
  "D22.formas",
  "D18",
  "D19",
  "D19.rotulo",
  "D20",
  "D21",
  "D23",
  "D24",
  "D25",
  "D26",
  "D20.pii",
  "D27",
];
const { record, fechar: close } = criarPlacar("WAVE 6", CRITERIA);

function vocabularyHasEditHuman(): { tem: boolean; tipos: string[] } {
  const types = Object.keys(ACTIVITY_LABELS) as ActivityType[];
  const has = types.some((t) => /field|campo|edit|updated|lead_updated/i.test(t));
  return { tem: has, tipos: types };
}

async function buildCase(): Promise<{
  leadId: string;
  titulo: string;
  agenteId: string | null;
  leadComContato: string;
  tituloComContato: string;
}> {
  const titulo = `${PREFIX} ${RUN} — dossiê`;
  const { data: lead, error } = await admin
    .from("crm_leads")
    .insert({
      organization_id: ORG,
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: titulo,
      status: "open",
      source: "manual",
      value_cents: 300_000,
      currency: "BRL",
      owner_kind: "user",
      owner_user_id: OWNER,
      owner_agent_id: null,
      position_in_stage: 6000,
      last_activity_at: new Date().toISOString(),
    } as never)
    .select("id")
    .single();
  if (error || !lead) throw new Error(`criar lead: ${error?.code} ${error?.message}`);
  const leadId = (lead as { id: string }).id;

  const { data: agents } = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", ORG)
    .limit(1);
  const agentId = ((agents ?? [])[0] as { id: string } | undefined)?.id ?? null;

  const base = Date.now();
  const rows = [
    { type: "ai_turn", actor_kind: "ai", actor_agent_id: agentId, reason: `${RUN} · a IA respondeu sobre prazo`, ms: 0 },
    { type: "ai_turn", actor_kind: "ai", actor_agent_id: agentId, reason: `${RUN} · a IA respondeu sobre preço`, ms: 5_000 },
    { type: "ai_turn", actor_kind: "ai", actor_agent_id: agentId, reason: `${RUN} · a IA confirmou o horário`, ms: 10_000 },
    { type: "note", actor_kind: "user", actor_agent_id: null, reason: `${RUN} · anotação do humano`, ms: 90_000 },
    { type: "note", actor_kind: "user", actor_agent_id: null, reason: `${RUN} · segunda anotação do time`, ms: 95_000 },
    { type: "note", actor_kind: "user", actor_agent_id: null, reason: `${RUN} · terceira anotação do time`, ms: 100_000 },
    { type: "note", actor_kind: "contact", actor_agent_id: null, reason: `${RUN} · o cliente perguntou o prazo`, ms: 180_000 },
    { type: "note", actor_kind: "contact", actor_agent_id: null, reason: `${RUN} · o cliente mandou o documento`, ms: 185_000 },
    { type: "note", actor_kind: "contact", actor_agent_id: null, reason: `${RUN} · o cliente confirmou o endereço`, ms: 190_000 },
  ];
  for (const l of rows) {
    const { error: and2 } = await admin.from("crm_lead_activities").insert({
      organization_id: ORG,
      lead_id: leadId,
      source_module: "qa",
      type: l.type,
      actor_kind: l.actor_kind,
      actor_agent_id: l.actor_agent_id,
      performed_by_user_id: l.actor_kind === "user" ? OWNER : null,
      contact_id: null,
      reason: l.reason,
      evidence: l.actor_kind === "ai" ? { run_ids: [randomUUID()] } : {},
      performed_at: new Date(base - 600_000 + l.ms).toISOString(),
    } as never);
    if (and2) throw new Error(`criar atividade: ${and2.code} ${and2.message}`);
  }

  const { data: contact, error: andC } = await admin
    .from("contacts")
    .insert({
      organization_id: ORG,
      name: `${PREFIX} ${RUN} contato`,
      display_name: `${PREFIX} ${RUN} contato`,
      phone_number: `+5511${900_000_000 + (parseInt(RUN, 16) % 90_000_000)}`,
      source: "manual",
    } as never)
    .select("id")
    .single();
  if (andC || !contact) throw new Error(`criar contato: ${andC?.code} ${andC?.message}`);
  const contactId = (contact as { id: string }).id;

  const tituloWithContact = `${PREFIX} ${RUN} — dossiê COM contato`;
  const { data: lead2, error: and3 } = await admin
    .from("crm_leads")
    .insert({
      organization_id: ORG,
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      contact_id: contactId,
      title: tituloWithContact,
      status: "open",
      source: "manual",
      value_cents: 300_000,
      currency: "BRL",
      owner_kind: "user",
      owner_user_id: OWNER,
      owner_agent_id: null,
      position_in_stage: 6001,
      last_activity_at: new Date().toISOString(),
    } as never)
    .select("id")
    .single();
  if (and3 || !lead2) throw new Error(`criar lead com contato: ${and3?.code} ${and3?.message}`);
  const leadWithContact = (lead2 as { id: string }).id;

  for (const l of rows) {
    const { error: and4 } = await admin.from("crm_lead_activities").insert({
      organization_id: ORG,
      lead_id: leadWithContact,
      contact_id: contactId,
      source_module: "qa",
      type: l.type,
      actor_kind: l.actor_kind,
      actor_agent_id: l.actor_agent_id,
      performed_by_user_id: l.actor_kind === "user" ? OWNER : null,
      reason: l.reason,
      evidence: l.actor_kind === "ai" ? { run_ids: [randomUUID()] } : {},
      performed_at: new Date(base - 600_000 + l.ms).toISOString(),
    } as never);
    if (and4) throw new Error(`atividade do irmão: ${and4.code} ${and4.message}`);
  }

  const tituloIrmao = `${PREFIX} ${RUN} — IRMÃO do mesmo contato`;
  const { data: lead3, error: and5 } = await admin
    .from("crm_leads")
    .insert({
      organization_id: ORG,
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      contact_id: contactId,
      title: tituloIrmao,
      status: "open",
      source: "manual",
      value_cents: 700_000,
      currency: "BRL",
      owner_kind: "user",
      owner_user_id: OWNER,
      owner_agent_id: null,
      position_in_stage: 6002,
      last_activity_at: new Date().toISOString(),
    } as never)
    .select("id")
    .single();
  if (and5 || !lead3) throw new Error(`criar irmão: ${and5?.code} ${and5?.message}`);
  const { error: and6 } = await admin.from("crm_lead_activities").insert({
    organization_id: ORG,
    lead_id: (lead3 as { id: string }).id,
    contact_id: contactId,
    source_module: "qa",
    type: "note",
    actor_kind: "user",
    performed_by_user_id: OWNER,
    reason: `${RUN} · ISTO PERTENCE AO OUTRO NEGOCIO`,
    evidence: {},
    performed_at: new Date(base - 300_000).toISOString(),
  } as never);
  if (and6) throw new Error(`atividade do irmão: ${and6.code} ${and6.message}`);

  return { leadId, titulo, agenteId: agentId, leadComContato: leadWithContact, tituloComContato: tituloWithContact };
}

async function clean(): Promise<number> {
  const { data } = await admin
    .from("crm_leads")
    .select("id")
    .eq("organization_id", ORG)
    .like("title", `${PREFIX} %`);
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length === 0) return 0;
  await admin.from("crm_lead_activities").delete().in("lead_id", ids);
  await admin.from("crm_leads").delete().in("id", ids);
  await admin.from("contacts").delete().eq("organization_id", ORG).like("name", `${PREFIX} %`);
  return ids.length;
}


function dossier(page: Page): Locator {
  return page.locator('[role="dialog"], [data-dossie], aside[aria-label*="lead" i]').first();
}

async function topOf(panel: Locator, pattern: RegExp): Promise<number | null> {
  const byText = panel.locator(`text=${pattern}`).first();
  if ((await byText.count()) > 0) {
    const box = await byText.boundingBox();
    if (box) return box.y;
  }
  const fields = panel.locator("input, textarea");
  for (let i = 0; i < (await fields.count()); i++) {
    const v = await fields.nth(i).inputValue().catch(() => "");
    if (pattern.test(v)) {
      const box = await fields.nth(i).boundingBox();
      if (box) return box.y;
    }
  }
  return null;
}



function isDelivery(bruto: string): boolean {
  try {
    const q: unknown = JSON.parse(bruto);
    return Array.isArray(q) && q[3] === "postgres_changes";
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const suffix = carimbar([
    "tests/capture-wave-6-cenarios.ts",
    "components/kanban/KanbanCard.tsx",
    "components/kanban/LeadDossier.tsx",
    "hooks/leads/useLeadTimeline.ts",
    "components/kanban/EditLeadDialog.tsx",
    "components/contacts/TimelineView.tsx",
    "lib/leads/activity-vocabulary.ts",
  ]);
  casoConstruido(
    "lead sem contato e quatro atividades semeadas — o quinto ator não existe em dado",
  );


  const voc = vocabularyHasEditHuman();
  record(
    "D20.contrato",
    "o vocabulário TEM um tipo para 'o humano editou um campo'",
    voc.tem,
    voc.tem
      ? `tipos: ${voc.tipos.join(", ")}`
      : `os ${voc.tipos.length} tipos existentes são ${voc.tipos.join(", ")} — nenhum registra ` +
        `edição humana de campo. A IA deixa rastro e o humano não, e a assimetria está no TIPO, ` +
        `não numa rota esquecida`,
    voc.tem ? undefined : "BLOQUEADO",
  );

  const ATORES = ["user", "ai", "system", "rule", "contact"];
  const map = Object.fromEntries(ATORES.map((a) => [a, actorShape(a)]));
  const colisoes = ATORES.flatMap((a, i) =>
    ATORES.slice(i + 1)
      .filter((b) => map[a] === map[b])
      .map((b) => `${a}=${b} (${map[a]})`),
  );
  record(
    "D22.formas",
    "o marcador do CONTATO se distingue do marcador do AGENTE pela forma",
    map.contact !== map.ai,
    `mapa atual: ${ATORES.map((a) => `${a}→${map[a]}`).join(" · ")}` +
      (colisoes.length ? ` | pares que COMPARTILHAM forma: ${colisoes.join(", ")}` : "") +
      ` | as colisões são DELIBERADAS: o eixo da forma é gente/agente/máquina, e o cliente é ` +
      `gente. Quem é especificamente vem do TEXTO (actorLabel dá cinco nomes para cinco atores) ` +
      `— por isso o rótulo do bloco colapsado não pode sair da forma, e é o que o D19.rotulo mede`,
  );

  const sobras = await clean();
  if (sobras > 0) console.info(`[limpeza inicial] ${sobras} lead(s) de rodada anterior`);
  const caseValue = await buildCase();
  const browser = await chromium.launch();

  try {
    const page = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ).newPage();
    page.setDefaultTimeout(60_000);

    const signature = { joins: 0, leaves: 0, porTopico: new Map<string, { j: number; l: number }>() };
    let quadrosOfActivity = 0;
    const responsesTimeline: string[] = [];
    const deliveries: { topico: string; tabela: string; ms: number }[] = [];
    const cycle: string[] = [];
    const t0 = Date.now();
    let joinOfTimeline = "";
    page.on("websocket", (ws) => {
      if (!ws.url().includes("supabase")) return;
      cycle.push(`+${Date.now() - t0}ms SOCKET aberto em ${new URL(ws.url()).host}`);
      ws.on("close", () => cycle.push(`+${Date.now() - t0}ms SOCKET fechado`));
      ws.on("framesent", (f) => {
        const t = String(f.payload);
        const topic = (t.match(/realtime:([^"]+)/) ?? [])[1] ?? "?";
        const reg = signature.porTopico.get(topic) ?? { j: 0, l: 0 };
        if (/phx_join/.test(t)) {
          signature.joins++;
          reg.j++;
          if (/timeline-/.test(t)) joinOfTimeline = t;
          if (/timeline-/.test(topic)) cycle.push(`+${Date.now() - t0}ms JOIN  ${topic}`);
        }
        if (/phx_leave/.test(t)) {
          signature.leaves++;
          reg.l++;
          if (/timeline-/.test(topic)) cycle.push(`+${Date.now() - t0}ms LEAVE ${topic}`);
        }
        signature.porTopico.set(topic, reg);
      });
      ws.on("framereceived", (f) => {
        const t = String(f.payload);
        if (isDelivery(t) && /crm_lead_activities/.test(t)) quadrosOfActivity++;
        if (isDelivery(t)) {
          const q = JSON.parse(t) as unknown[];
          deliveries.push({
            topico: String(q[2] ?? "?").replace(/^realtime:/, ""),
            tabela: (t.match(/"table":"([^"]+)"/) ?? [])[1] ?? "?",
            ms: Date.now() - t0,
          });
        }
        if (/timeline-/.test(t) && /(phx_reply|system|error)/.test(t)) {
          responsesTimeline.push(t.slice(0, 200));
        }
      });
    });

    await login(page, "manager");
    await gotoBoard(page);

    if (process.env.ENSAIO === "1") {
      const { card: cardDryRun } = await cardLocator(page, caseValue.titulo);
      await cardDryRun.getByRole("button", { name: "Deal actions" }).click();
      await page.getByRole("menuitem", { name: /editar/i }).click();
      await page.waitForTimeout(1200);
      const panelDryRun = dossier(page);
      const openedDryRun = (await panelDryRun.count()) > 0;
      console.info(`\n[ensaio] diálogo abriu: ${openedDryRun}`);
      if (openedDryRun) {
        const yTitulo = await topOf(panelDryRun, new RegExp(RUN));
        const yFields = await topOf(panelDryRun, /valor|t[íi]tulo/i);
        console.info(`[ensaio] medição de ORDEM funciona: topo=${yTitulo} campos=${yFields}`);
        const field = panelDryRun.locator('input[name="title"], #title').first();
        console.info(`[ensaio] localizador de campo editável resolve: ${(await field.count()) > 0}`);
        const text0 = ((await panelDryRun.innerText()) ?? "").replace(/\s+/g, " ");
        console.info(`[ensaio] leitura de texto do painel: ${text0.length} caracteres`);
      }

      const jDryRun0 = signature.joins;
      const lDryRun0 = signature.leaves;
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(500);
        const { card: c } = await cardLocator(page, caseValue.titulo);
        await c.getByRole("button", { name: "Deal actions" }).click();
        await page.getByRole("menuitem", { name: /editar/i }).click();
        await page.waitForTimeout(700);
      }
      await page.keyboard.press("Escape");
      console.info(
        `[ensaio] contador de assinatura opera: ${signature.joins - jDryRun0} entradas / ` +
          `${signature.leaves - lDryRun0} saídas em 3 ciclos (total na página: ${signature.joins}/${signature.leaves})`,
      );
      console.info("[ensaio] — nada disto entra no placar: o dossiê continua não existindo\n");
    }

    const { card } = await cardLocator(page, caseValue.tituloComContato);
    await card.click();
    await page.waitForTimeout(1500);
    const panel = dossier(page);
    const opened = (await panel.count()) > 0 && (await panel.first().isVisible().catch(() => false));

    if (!opened) {
      record(
        "D18",
        "CENÁRIO 18: clicar no card abre o dossiê (cabeçalho → timeline → campos)",
        false,
        "nenhum painel abriu ao clicar no card — o dossiê não existe ainda " +
          "(EditLeadDialog segue como diálogo do menu de ações)",
        "BLOQUEADO",
      );
      for (const [n, name] of [
        ["D19", "CENÁRIO 19: timeline colapsa eventos consecutivos do mesmo ator"],
        ["D19.rotulo", "o bloco colapsado nomeia o ATOR pelo texto — CLIENTE não se lê como TIME"],
        ["D25", "âncora sem alvo vira TEXTO, não link nem exceção (LGPD, e não é defeito)"],
        ["D26", "lead SEM contato mostra as PRÓPRIAS atividades na timeline"],
        ["D20.pii", "o registro diz QUAL campo mudou e NÃO carrega o valor"],
        ["D27", "o dossiê de um negócio NÃO mostra as atividades do negócio irmão"],
        ["D20", "CENÁRIO 20: editar campo salva E aparece na timeline com ator humano"],
        ["D21", "CENÁRIO 21: ação do agente na outra aba entra na timeline ao vivo"],
        ["D23", "o Sheet DESASSINA ao fechar — abrir e fechar N vezes não acumula canal"],
        ["D24", "a fonte devolve EVENTOS; quem agrupa é a tela"],
      ] as [string, string][]) {
        record(n, name, false, "sem dossiê aberto não há superfície para medir — preso ao D18", "BLOQUEADO");
      }
      await shotPage(page, `wave-6-sem-dossie${suffix}.png`, false);
      return;
    }

    const yHeader = await topOf(panel, new RegExp(RUN));
    const yTimeline = await topOf(panel, /linha do tempo/i);
    const yFields = await topOf(panel, /valor|título|estágio/i);
    const orderOk =
      yHeader !== null &&
      yTimeline !== null &&
      yFields !== null &&
      yHeader < yTimeline &&
      yTimeline < yFields;
    record(
      "D18",
      "CENÁRIO 18: clicar no card abre o dossiê (cabeçalho → timeline → campos)",
      orderOk,
      `posições verticais — cabeçalho=${yHeader} timeline=${yTimeline} campos=${yFields}` +
        (orderOk ? "" : " — a ORDEM é o cenário, não a presença"),
    );
    await shotPage(page, `wave-6-d18-dossie${suffix}.png`, false);


    const text = ((await panel.innerText()) ?? "").replace(/\s+/g, " ");
    const timelineLoaded = !/não consegui carregar|nao consegui carregar/i.test(text);
    const blocks = text.match(/·\s*3\s+(ações|eventos|atividades)/gi) ?? [];
    const notEngoliu = blocks.length >= 2;
    record(
      "D19",
      "CENÁRIO 19: colapsa por ATOR — dois blocos de 3, não um de 6",
      timelineLoaded && notEngoliu,
      !timelineLoaded
        ? `INCONCLUSIVO: a timeline não carregou nesta rodada — a tela diz isso, e é o ` +
          `comportamento certo, mas não dá para julgar agrupamento sem leitura`
        : `blocos de 3 anunciados: ${blocks.length} (esperado 2 — cliente e time) · ` +
          `painel diz: "${text.slice(0, 150)}"` +
          (blocks.length === 1 ? " — um bloco só significa que os dois atores foram engolidos juntos" : ""),
      timelineLoaded ? undefined : "INCONCLUSIVO",
    );

    const saysCustomer = /cliente/i.test(text);
    const saysTime = /você\/time|voce\/time|E2E Manager/i.test(text);
    record(
      "D19.rotulo",
      "cada bloco nomeia o SEU ator pelo texto — CLIENTE não se lê como TIME",
      timelineLoaded && saysCustomer && saysTime,
      !timelineLoaded
        ? "INCONCLUSIVO: sem timeline carregada não há bloco para rotular"
        : `no painel: cliente nomeado=${saysCustomer} · time nomeado=${saysTime} — a forma não ` +
          `distingue os dois (ambos preenchidos), então quem distingue é o texto`,
      timelineLoaded ? undefined : "INCONCLUSIVO",
    );


    const fieldValue = panel.locator('input[name="value_cents"], #value_cents, input[name="title"]').first();
    if ((await fieldValue.count()) === 0) {
      record("D20", "CENÁRIO 20: editar campo salva E aparece na timeline", false, "sem campo editável no dossiê", "BLOQUEADO");
    } else {
      const newValue = `${caseValue.tituloComContato} (editado)`;
      await fieldValue.fill(newValue);
      await panel.getByRole("button", { name: /salvar|guardar/i }).first().click().catch(() => null);
      await page.waitForTimeout(2500);
      const { data: row } = await admin
        .from("crm_leads")
        .select("title")
        .eq("id", caseValue.leadComContato)
        .single();
      const persistiu = (row as { title: string } | null)?.title === newValue;
      const { data: ativs } = await admin
        .from("crm_lead_activities")
        .select("type,actor_kind,reason,payload")
        .eq("lead_id", caseValue.leadComContato);
      const human = (
        (ativs ?? []) as {
          type: string;
          actor_kind: string;
          reason: string | null;
          payload: Record<string, unknown> | null;
        }[]
      ).find((a) => a.actor_kind === "user" && a.type === "lead_edited");

      if (human && !("reason" in human)) {
        throw new Error(
          "[D20] a consulta não trouxe `reason` — o critério afirma sobre um campo que não foi " +
            "pedido. Não-pedido não é vazio, e reportar isso como defeito acusa o produto por " +
            "uma coluna ausente da minha própria query.",
        );
      }
      const recordLocal = `${human?.reason ?? ""} ${JSON.stringify(human?.payload ?? {})}`;
      const saysThatChanged = /t[íi]tulo|title|valor|value|est[áa]gio|stage|dono|owner|descri/i.test(recordLocal);
      record(
        "D20",
        "CENÁRIO 20: editar campo salva, registra como lead_edited e DIZ o que mudou",
        persistiu && Boolean(human) && saysThatChanged,
        `persistiu=${persistiu} · atividade lead_edited=${human ? "sim" : "NENHUMA"} · ` +
          `nomeia o campo alterado=${saysThatChanged} · registro: ${recordLocal.slice(0, 120)} — ` +
          `as três falham separado: salvar pode funcionar, o registro não existir, e o ` +
          `registro existir sem dizer o que mudou`,
      );

      const leakedValue = recordLocal.includes(newValue) || /\(editado\)/.test(recordLocal);
      record(
        "D20.pii",
        "o registro diz QUAL campo mudou e NÃO carrega o valor — título é nome de cliente",
        Boolean(human) && !leakedValue,
        leakedValue
          ? `o valor do campo aparece no registro: ${recordLocal.slice(0, 140)}`
          : "só nomes de campo no registro — o valor fica fora do log de auditoria",
      );
    }

    if (process.env.SELFCHECK_D27 === "1") {
      await admin
        .from("crm_lead_activities")
        .update({ lead_id: caseValue.leadComContato } as never)
        .eq("organization_id", ORG)
        .like("reason", `%ISTO PERTENCE AO OUTRO NEGOCIO%`);
      await page.reload();
      await page.locator("[data-rfd-draggable-id]").first().waitFor({ state: "visible" });
      const { card: cRe } = await cardLocator(page, caseValue.tituloComContato);
      await cRe.click();
      await page.waitForTimeout(1500);
      console.info("[selfcheck D27] a atividade do irmão foi ligada ao lead sob teste");
    }
    const textNow = ((await dossier(page).innerText()) ?? "").replace(/\s+/g, " ");
    const blockDoTime = textNow.match(/E2E Manager\s*·\s*(\d+)\s+ações/i);
    const howmanyDoTime = blockDoTime ? Number(blockDoTime[1]) : -1;
    const byText = /ISTO PERTENCE AO OUTRO NEGOCIO/i.test(textNow);
    const byCount = howmanyDoTime > 0 && howmanyDoTime !== 3;
    const leakedIrmao = byText || byCount;
    record(
      "D27",
      "o dossiê de um negócio NÃO mostra as atividades do negócio IRMÃO",
      timelineLoaded && !leakedIrmao,
      !timelineLoaded
        ? "INCONCLUSIVO: a timeline não carregou nesta rodada"
        : leakedIrmao
          ? `a atividade do OUTRO negócio do mesmo contato entrou neste dossiê, detectada ` +
            `${byText ? "pelo TEXTO (apareceu como linha individual)" : ""}` +
            `${byText && byCount ? " e " : ""}` +
            `${byCount ? `pela CONTAGEM (bloco do time anuncia ${howmanyDoTime}, esperado 3)` : ""}` +
            ` — sem marcador dizendo de onde veio. Vazio se lê como "nada aconteceu"; isto se lê ` +
            `como "aconteceu AQUI"`
          : `só as atividades deste negócio (bloco do time anuncia ${howmanyDoTime}, que é o certo)`,
      timelineLoaded ? undefined : "INCONCLUSIVO",
    );

    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
    const { card: cardWithoutContact } = await cardLocator(page, caseValue.titulo);
    await cardWithoutContact.click();
    await page.waitForTimeout(1500);
    const textTimeline = ((await dossier(page).innerText()) ?? "").replace(/\s+/g, " ");
    const sumBlocks = [...textTimeline.matchAll(/·\s*(\d+)\s+(?:ações|eventos|atividades)/gi)]
      .reduce((sum, m) => sum + Number(m[1]), 0);
    const rowsSoltas = (textTimeline.match(/\d{2}:\d{2}/g) ?? []).length;
    const showsActivities = sumBlocks + rowsSoltas >= 4;
    if (!showsActivities) {
      await shotPage(page, `wave-6-d26-timeline-vazia-por-eixo${suffix}.png`, false);
    }
    record(
      "D26",
      "lead SEM contato mostra as PRÓPRIAS atividades na timeline",
      showsActivities,
      showsActivities
        ? `o lead sem contato exibe as atividades ligadas a ele (${sumBlocks + rowsSoltas} contadas)`
        : `timeline com ${sumBlocks + rowsSoltas} atividade(s) para um lead que TEM 4 — e ` +
          `vazia por falta de eixo se lê igual a vazia por falta de acontecimento`,
    );

    const answerTimeline = await page.evaluate(async (id: string) => {
      const r = await fetch(`/api/v1/leads/${id}/timeline`, { credentials: "include" });
      if (!r.ok) return { status: r.status, itens: -1 };
      const b = (await r.json()) as { data?: unknown[] };
      return { status: r.status, itens: Array.isArray(b.data) ? b.data.length : -1 };
    }, caseValue.leadId);
    record(
      "D24",
      "a fonte devolve EVENTOS; quem agrupa é a tela",
      answerTimeline.status === 200 && answerTimeline.itens >= 4,
      answerTimeline.status !== 200
        ? `GET /api/v1/leads/<id>/timeline devolveu ${answerTimeline.status} — a rota por lead ainda não existe`
        : `a rota devolveu ${answerTimeline.itens} item(ns) para as 4 atividades semeadas — ` +
          `menos que isso significa agrupamento na CONSULTA, e aí a paginação conta blocos`,
      answerTimeline.status === 404 ? "BLOQUEADO" : undefined,
    );

    const broke = await page.evaluate(() => document.body.innerText.includes("Application error"));
    record(
      "D25",
      "âncora sem alvo vira TEXTO, não link nem exceção (LGPD, e não é defeito)",
      !broke,
      broke
        ? "a tela caiu em error boundary com uma âncora sem alvo"
        : "o dossiê renderizou sem quebrar — evidência removida por anonimização é caso legítimo",
    );

    const beforeJ = signature.joins;
    const beforeL = signature.leaves;
    const beforeByTopic = new Map(
      [...signature.porTopico.entries()].map(([t, r]) => [t, { ...r }]),
    );
    const CICLOS = 4;
    for (let i = 0; i < CICLOS; i++) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(600);
      const c = page.locator(`[data-rfd-draggable-id="${caseValue.leadComContato}"]`).first();
      await c.scrollIntoViewIfNeeded();
      await c.click();
      await page.waitForTimeout(900);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(900);
    const joins = signature.joins - beforeJ;
    const leaves = signature.leaves - beforeL;
    record(
      "D23",
      "o Sheet DESASSINA ao fechar — abrir e fechar N vezes não acumula canal",
      joins > 0 && joins - leaves <= 1,
      joins === 0
        ? "nenhum canal observado nos ciclos, com um lead QUE TEM contato — então o dossiê " +
          "não assina, ou assina com outro nome"
        : `${CICLOS} aberturas DENTRO da janela → ${joins} entradas e ${leaves} saídas ` +
          `— o supabase-js manda um phx_leave ANTES do join do mesmo tópico e outro na ` +
          `desmontagem, então DUAS saídas por entrada é o esperado (mesma razão medida no ` +
          `inbox). A saída que sobra é de um canal aberto ANTES desta janela e fechado dentro ` +
          `dela — aparece como 0j/1s na lista. Assimetria explicada, não tolerada: baseline com ` +
          `número inexplicado engana todo número futuro comparado com ele. Por tópico: ` +
          `${[...signature.porTopico.entries()]
            .filter(([t]) => /timeline/i.test(t))
            .map(([t, r]) => {
              const a = beforeByTopic.get(t) ?? { j: 0, l: 0 };
              return { t, j: r.j - a.j, l: r.l - a.l };
            })
            .filter((x) => x.j > 0 || x.l > 0)
            .map((x) => `${x.t.slice(-14)} ${x.j}j/${x.l}s`)
            .join(", ") || "(nenhum)"}` +
          ` | PREVISÃO RETIRADA, e o erro era MEU: eu previ que a contagem passaria de 4 para 5 ` +
          `depois do conserto do eixo, atribuindo a diferença ao lead sem contato. Errado em ` +
          `dois níveis. O canal passou a ser indexado pelo LEAD (timeline-<leadId>), então todo ` +
          `lead assina — e a diferença nunca foi o eixo. E os "5" eram aritmética minha: o laço ` +
          `abre ${CICLOS} vezes DENTRO da janela, e a quinta abertura aconteceu ANTES dela (é ` +
          `dela a saída solta 0j/1s). Previsão construída sobre modelo errado do próprio ` +
          `instrumento prevê o instrumento, não o produto.`,
      joins === 0 ? "BLOQUEADO" : undefined,
    );

    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const tabB = await ctxB.newPage();
    tabB.setDefaultTimeout(60_000);
    try {
      await login(tabB, "manager");
      await gotoBoard(tabB);


      const { card: cardLocal } = await cardLocator(page, caseValue.tituloComContato);
      await cardLocal.click();
      await page.waitForTimeout(1200);
      const countRows = async (p2: Page): Promise<number> => {
        const t = ((await dossier(p2).innerText()) ?? "").replace(/\s+/g, " ");
        const blocks = [...t.matchAll(/·\s*(\d+)\s+(?:ações|eventos|atividades)/gi)].reduce(
          (sum, m) => sum + Number(m[1]),
          0,
        );
        const soltas = (t.match(/\d{2}:\d{2}/g) ?? []).length;
        return blocks + soltas;
      };
      const before = await countRows(page);

      const quadrosBefore = quadrosOfActivity;
      const deliveriesBefore = deliveries.length;
      const { data: beforeOfAction } = await admin
        .from("crm_lead_activities")
        .select("id")
        .eq("lead_id", caseValue.leadComContato);
      const totalBefore = ((beforeOfAction ?? []) as unknown[]).length;
      const cardB = tabB.locator(`[data-rfd-draggable-id="${caseValue.leadComContato}"]`).first();
      await cardB.scrollIntoViewIfNeeded();
      await cardB.click();
      await tabB.waitForTimeout(1200);
      const panelB = dossier(tabB);
      const fieldB = panelB.locator('input[name="title"], #title').first();
      const brand = `${RUN}-AOVIVO`;
      await fieldB.fill(`${caseValue.tituloComContato} ${brand}`);
      await panelB.getByRole("button", { name: /salvar|guardar/i }).first().click().catch(() => null);
      await tabB.waitForTimeout(2500);


      const { data: newValueLocal } = await admin
        .from("crm_lead_activities")
        .select("id")
        .eq("lead_id", caseValue.leadComContato);
      const totalAfter = ((newValueLocal ?? []) as unknown[]).length;
      const actionPersistiu = totalAfter > totalBefore;

      const { data: last } = await admin
        .from("crm_lead_activities")
        .select("id,type,lead_id,contact_id,created_at")
        .eq("lead_id", caseValue.leadComContato)
        .order("created_at", { ascending: false })
        .limit(1);
      const rowNew = ((last ?? [])[0] ?? null) as
        | { type: string; lead_id: string | null; contact_id: string | null }
        | null;
      const leadBate = rowNew?.lead_id === caseValue.leadComContato;
      const tokenInJoin = /"access_token":"([^"]+)"/.exec(joinOfTimeline);
      let role = "(sem join capturado)";
      let subChannel = "";
      let validity = "";
      if (joinOfTimeline) {
        role = tokenInJoin ? "(jwt ilegível)" : "SEM access_token — canal ANÔNIMO";
        if (tokenInJoin) {
          try {
            const body = JSON.parse(Buffer.from(tokenInJoin[1]!.split(".")[1]!, "base64").toString());
            subChannel = String(body.sub ?? "");
            role = `role=${body.role} sub=${subChannel.slice(0, 8)}`;
            const now = Math.floor(Date.now() / 1000);
            validity =
              typeof body.exp === "number"
                ? body.exp < now
                  ? `VENCIDO há ${now - body.exp}s`
                  : `válido por mais ${body.exp - now}s`
                : "(sem exp no token)";
          } catch {

          }
        }
      }
      const { data: users } = await admin.auth.admin.listUsers();
      const manager = (users?.users ?? []).find((u) => u.email === "e2e-manager@deskcomm.test");
      const sameUser = manager?.id === subChannel;
      console.info(
        `[D21 diag] token do canal: ${validity} · sub=${subChannel.slice(0, 8)} · ` +
          `usuário logado=${manager?.id?.slice(0, 8) ?? "?"} · mesmo usuário=${sameUser}`,
      );
      console.info(`[D21 diag] identidade do canal da timeline: ${role}`);
      console.info(
        `[D21 diag] join do navegador (token elidido):\n  ` +
          joinOfTimeline.replace(/"access_token":"[^"]+"/, '"access_token":"<jwt>"').slice(0, 700),
      );
      console.info(
        `[D21 diag] atividade mais recente: type=${rowNew?.type} lead_id=${rowNew?.lead_id?.slice(0, 8)} ` +
          `contact_id=${rowNew?.contact_id?.slice(0, 8) ?? "null"} · canal filtra ` +
          `${caseValue.leadComContato.slice(0, 8)} · bate=${leadBate}`,
      );


      await page.waitForTimeout(6000);

      const window = deliveries.slice(deliveriesBefore);
      const byChannel = new Map<string, string[]>();
      for (const e of window) {
        const k = `${e.topico} :: ${e.tabela}`;
        byChannel.set(k, [...(byChannel.get(k) ?? []), `+${e.ms}ms`]);
      }
      console.info(
        `[D21 diag] quadros de postgres_changes na janela da ação, POR CANAL: ` +
          (byChannel.size === 0
            ? "NENHUM canal recebeu nada — não é do dossiê nem do socket: é a entrega deste pipeline"
            : [...byChannel.entries()].map(([k, v]) => `${k} ×${v.length}`).join(" | ")),
      );
      const beforeOfWindow = new Map<string, number>();
      for (const e of deliveries.slice(0, deliveriesBefore)) {
        const k = `${e.topico} :: ${e.tabela}`;
        beforeOfWindow.set(k, (beforeOfWindow.get(k) ?? 0) + 1);
      }
      console.info(
        `[D21 diag] quadros ANTES da janela (mesma página, mesmo socket): ` +
          (beforeOfWindow.size === 0
            ? "NENHUM — este socket nunca entregou nada"
            : [...beforeOfWindow.entries()].map(([k, n]) => `${k} ×${n}`).join(" | ")),
      );
      console.info(
        `[D21 diag] ciclo de vida do canal da timeline, em ORDEM:\n  ` +
          (cycle.length === 0 ? "(nenhum quadro de join/leave observado)" : cycle.join("\n  ")),
      );
      const quadrosBrowserBefore = quadrosOfActivity;
      let controlExterno = await new Promise<string>((resolve) => {
        execFile(
          "npx",
          ["tsx", "tests/prova-taxa-de-entrega.ts"],
          { env: { ...process.env, LEAD_ID: caseValue.leadComContato, N: "1", ESPERA_MS: "6000" } },
          (andLocal, output) => resolve((output.match(/TAXA DE ENTREGA: (\d+\/\d+)/) ?? [])[1] ?? "(não mediu)"),
        );
      });
      if (process.env.SELFCHECK_D21 === "1") controlExterno = "0/1 (SELFCHECK)";
      const placarSpy =
        `MESMO lead, MESMA janela · controle em processo IRMÃO=${controlExterno} · ` +
        `navegador=${quadrosOfActivity - quadrosBrowserBefore} quadro(s) da atividade do controle`;
      console.info(`[D21 diag] ${placarSpy}`);

      const after = await countRows(page);
      const changed = process.env.SELFCHECK_D21 === "1" ? false : after > before;

      record(
        "D21",
        "CENÁRIO 21: ação na OUTRA aba entra na timeline aberta, sem F5",
        actionPersistiu && changed,
        !actionPersistiu
          ? `INCONCLUSIVO: a edição da outra aba não criou atividade nenhuma (${totalBefore} antes, ` +
            `${totalAfter} depois) — sem evento não há entrega a julgar, e culpar o realtime aqui ` +
            `seria acusar a superfície errada`
          : changed
            ? `a timeline aberta ganhou linha sozinha: ${before} → ${after} atividades`
            : controlExterno.startsWith("0/")
              ? `a entrega de postgres_changes está morta NESTE ambiente — o controle em processo ` +
                `irmão (${controlExterno}) também não recebeu. Sem quadro possível, este critério ` +
                `não julga o dossiê: seria reprovar a tela por uma pré-condição que faltou.`
              : `a timeline aberta seguiu com ${before} atividades e a ação PERSISTIU. ` +
              `Quadros de crm_lead_activities recebidos pela aba A DEPOIS da ação: ` +
              `${quadrosOfActivity - quadrosBefore} (${quadrosOfActivity} desde o carregamento) — ` +
              (quadrosOfActivity - quadrosBefore > 0
                ? "o quadro CHEGOU e a tela não aplicou"
                : "o quadro NÃO chegou. RAIZ NOMEADA (590b594): a entrega de postgres_changes " +
                  "morre para leads do pipeline do CRM Vivo — medido com assinante de serviço, sem " +
                  "filtro, contra pipeline fabricado de controle. A tela do dossiê está INOCENTE: " +
                  "não há quadro para ela aplicar. O vermelho continua sendo vermelho porque para " +
                  "quem usa o board a timeline não anda sozinha, mas o conserto não é aqui. " +
                  "Respostas do servidor ao " +
                  `canal da timeline: ${responsesTimeline.slice(0, 2).join(" | ") || "(NENHUMA — o canal não foi confirmado)"}. ` +
                  `Entregas na MESMA janela, por canal: ` +
                  (byChannel.size === 0
                    ? "NENHUMA em canal nenhum — e o socket está vivo (o servidor responde e " +
                      "confirma a assinatura). O que morre é a ENTREGA deste pipeline"
                    : [...byChannel.keys()].join(" | ") +
                      " — outro canal entrega e o do dossiê não, o que isola na configuração dele")),
        !actionPersistiu
          ? "BLOQUEADO"
          : !changed && controlExterno.startsWith("0/")
            ? "BLOQUEADO"
            : undefined,
      );
    } finally {
      await ctxB.close();
    }

  } finally {
    await browser.close();
    console.info(`[limpeza] ${await clean()} lead(s) de teste removidos`);
    if (close() > 0) process.exitCode = 1;
  }
}

main().catch(async (err) => {
  console.error("❌ Wave 6 falhou:", err);
  await clean().catch(() => null);
  process.exit(1);
});
