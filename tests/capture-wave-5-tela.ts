
import { chromium, type Locator, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import pg from "pg";

import { CREDS, EVIDENCE, cardLocator, carimbar, casoConstruido, gotoBoard, login, shotCard, shotPage } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const envVars = carregarEnvLocal();
const admin = createClient(envVars.NEXT_PUBLIC_SUPABASE_URL!, envVars.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const pool = new pg.Pool({ connectionString: envVars.SUPABASE_DB_URL });

const ORG = CREDS.org_id as string;
const PIPELINE = (CREDS.crm_vivo as { pipeline_id: string }).pipeline_id;
const STAGE = Object.values((CREDS.crm_vivo as { stage_ids: Record<string, string> }).stage_ids)[0]!;
const OWNER = (CREDS.users as Record<string, { id: string }>).manager!.id;

const PREFIX = "QA-W5T";
const RUN = randomUUID().slice(0, 8);

type State = "PASS" | "FALHA" | "BLOQUEADO";
const results: { n: string; nome: string; estado: State; detalhe: string }[] = [];
function record(n: string, name: string, ok: boolean, detail: string, state?: State): void {
  const e: State = state ?? (ok ? "PASS" : "FALHA");
  results.push({ n, nome: name, estado: e, detalhe: detail });
  console.info(`${e.padEnd(9)} [${n}] ${name} — ${detail}`);
}

interface Target {
  chave: string;
  leadId: string;
  titulo: string;
}

async function buildAlvos(): Promise<Record<string, Target>> {
  const spec = [
    { chave: "COM", rotulo: "com score 72 e faixa morno persistida" },
    { chave: "ZERO", rotulo: "com score ZERO — sinal legítimo, não ausência" },
    { chave: "SEM", rotulo: "sem linha de score — o agente não sabe" },
    { chave: "AMBOS", rotulo: "score com os DOIS vocabulários de evidência" },
  ];
  const alvos: Record<string, Target> = {};
  for (const s of spec) {
    const titulo = `${PREFIX} ${RUN} ${s.chave} — ${s.rotulo}`;
    const { data, error } = await admin
      .from("crm_leads")
      .insert({
        organization_id: ORG,
        pipeline_id: PIPELINE,
        stage_id: STAGE,
        title: titulo,
        status: "open",
        source: "manual",
        value_cents: 500_000,
        currency: "BRL",
        owner_kind: "user",
        owner_user_id: OWNER,
        owner_agent_id: null,
        position_in_stage: 7000,


        last_activity_at: new Date().toISOString(),
      } as never)
      .select("id")
      .single();
    if (error || !data) throw new Error(`criar lead ${s.chave}: ${error?.code} ${error?.message}`);
    alvos[s.chave] = { chave: s.chave, leadId: (data as { id: string }).id, titulo };
  }

  const evidencias: string[] = [];
  for (const text of [
    "Cliente confirmou o orçamento por telefone",
    "Objeção de preço resolvida com desconto de 8%",
  ]) {
    const { data, error } = await admin
      .from("crm_lead_activities")
      .insert({
        organization_id: ORG,
        lead_id: alvos.COM!.leadId,
        type: "note",
        actor_kind: "user",
        performed_by_user_id: OWNER,
        source_module: "qa",
        reason: text,
      } as never)
      .select("id")
      .single();
    if (error || !data) throw new Error(`criar atividade de lastro: ${error?.code} ${error?.message}`);
    evidencias.push((data as { id: string }).id);
  }

  await pool.query(
    `insert into crm_lead_scores (lead_id, organization_id, ai_probability, ai_probability_reason,
                                  ai_probability_evidence, ai_probability_at, ai_probability_band)
     values ($1, $2, 72, 'dois compromissos assumidos e a objeção de preço resolvida', $3::jsonb, now(), 'morno')`,
    [
      alvos.COM!.leadId,
      ORG,
      JSON.stringify({
        factors: evidencias.map((id, i) => ({
          pontos: [20, 15][i] ?? 10,
          frase: ["Cliente confirmou o orçamento por telefone", "Objeção de preço resolvida com desconto de 8%"][i] ?? "fato",
          ancora: { kind: "activity", id },
        })),
      }),
    ],
  );
  await pool.query(
    `insert into crm_lead_scores (lead_id, organization_id, ai_probability, ai_probability_reason,
                                  ai_probability_evidence, ai_probability_at, ai_probability_band)
     values ($1, $2, 0, 'contato pediu para não ser procurado de novo', $3::jsonb, now(), 'frio')`,
    [
      alvos.ZERO!.leadId,
      ORG,
      JSON.stringify({
        factors: [{ pontos: -30, frase: "Contato pediu para não ser procurado", ancora: { kind: "activity", id: evidencias[0] } }],
      }),
    ],
  );
  await pool.query(
    `insert into crm_lead_scores (lead_id, organization_id, ai_probability, ai_probability_reason,
                                  ai_probability_evidence, ai_probability_at, ai_probability_band)
     values ($1, $2, 72, 'os mesmos dois fatos, agora na chave que a tela lê', $3::jsonb, now(), 'morno')`,
    [
      alvos.AMBOS!.leadId,
      ORG,
      JSON.stringify({
        factors: [
          { pontos: 20, frase: "Cliente confirmou o orçamento por telefone", ancora: { kind: "activity", id: evidencias[0] } },
          { pontos: 15, frase: "Objeção de preço resolvida com desconto de 8%", ancora: { kind: "activity", id: evidencias[1] } },
        ],
      }),
    ],
  );


  return alvos;
}

async function clean(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from crm_leads where organization_id = $1 and title like $2`,
    [ORG, `${PREFIX} %`],
  );
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return 0;
  await pool.query(`delete from crm_lead_scores where lead_id = any($1::uuid[])`, [ids]);
  await pool.query(`delete from crm_lead_activities where lead_id = any($1::uuid[])`, [ids]);
  await pool.query(`delete from crm_leads where id = any($1::uuid[])`, [ids]);
  return ids.length;
}


async function rangeDoAgent(card: Locator): Promise<{ el: Locator; texto: string }> {
  const el = card.locator(":scope > div").nth(1);
  const box = await el.boundingBox();
  const height = box?.height ?? -1;
  if (height < 12 || height > 44) {
    const all = await card.locator(":scope > div").allTextContents();
    throw new Error(
      `[faixa] a 2ª div tem ${Math.round(height)}px — não é a faixa do agente.\n` +
        `Divs: ${all.map((t) => `"${t.replace(/\s+/g, " ").slice(0, 40)}"`).join(" | ")}`,
    );
  }
  return { el, texto: ((await el.innerText()) ?? "").replace(/\s+/g, " ").trim() };
}


async function reveladoBy(
  page: Page,
  card: Locator,
  trigger: "hover" | "clique",
): Promise<string> {
  const medidor = card.locator("[class*='rounded-full'], [role='meter']").first();
  const target = (await medidor.count()) > 0 ? medidor : card;
  await page.mouse.move(0, 0);
  await page
    .waitForFunction(
      () => document.querySelectorAll('[role="tooltip"], [data-radix-popper-content-wrapper]').length === 0,
      { timeout: 5_000 },
    )
    .catch(() => null);
  await target.scrollIntoViewIfNeeded();
  if (trigger === "hover") await target.hover();
  else await target.click();
  await page.waitForTimeout(1200);


  const camadas = await page
    .locator('[role="tooltip"], [data-radix-popper-content-wrapper], [role="dialog"]')
    .allInnerTexts();
  return [...new Set(camadas.map((t) => t.replace(/\s+/g, " ").trim()))].join(" | ");
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const suffix = carimbar([
    "tests/capture-wave-5-tela.ts",
    "components/kanban/KanbanCard.tsx",
    "lib/kanban/card-state.ts",
    "lib/kanban/score-band.ts",
    "hooks/kanban/useBoard.ts",
    "app/api/v1/pipelines/[id]/board/route.ts",
  ]);
  casoConstruido(
    "três leads irmãos criados aqui, com score gravado à mão — o dado real não tem o par zero/ausente",
  );

  const sobras = await clean();
  if (sobras > 0) console.info(`[limpeza inicial] ${sobras} lead(s) de rodada anterior removidos`);
  const alvos = await buildAlvos();
  const browser = await chromium.launch();

  try {
    const page = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ).newPage();
    page.setDefaultTimeout(60_000);
    await login(page, "manager");
    await gotoBoard(page);


    const contaminados: string[] = [];
    for (const a of Object.values(alvos)) {
      const { card } = await cardLocator(page, a.titulo);
      const range = await rangeDoAgent(card);
      if (/Propõe:/i.test(range.texto) || /Sem resposta/i.test(range.texto)) {
        contaminados.push(`${a.chave}: "${range.texto}"`);
      }
    }
    const alvosClean = contaminados.length === 0;
    record(
      "T15.pre",
      "PRECEDÊNCIA: nenhum alvo está aguardando decisão nem esfriando",
      alvosClean,
      alvosClean
        ? "os três alvos estão no estado normal — o slot está livre para o medidor"
        : `alvo(s) em estado de precedência maior: ${contaminados.join(" · ")} — ` +
          `medir o medidor aqui reprovaria o produto por um ACERTO dele`,
    );

    const { card: cardWith } = await cardLocator(page, alvos.COM!.titulo);
    const rangeWith = await rangeDoAgent(cardWith);
    const showsNumber = /\b72\s*%/.test(rangeWith.texto);
    const hasMedidor = (await cardWith.locator("[style*='width']").count()) > 0;

    record(
      "T15.a",
      "CENÁRIO 15: o card mostra medidor + número",
      alvosClean && showsNumber && hasMedidor,
      `faixa do card com score 72: "${rangeWith.texto || "(vazia)"}" ` +
        `(número=${showsNumber} medidor=${hasMedidor})`,
      alvosClean ? undefined : "BLOQUEADO",
    );



    const displays = showsNumber && hasMedidor;


    const textWith = ((await cardWith.innerText()) ?? "").replace(/\s+/g, " ");
    const showsPersistida = /morno/i.test(textWith);
    const showsDerivada = /quente/i.test(textWith);
    record(
      "T15.b",
      "a faixa exibida é a PERSISTIDA, não recalculada do número",
      displays && showsPersistida && !showsDerivada,
      displays
        ? `score 72 com faixa "morno" gravada (a régua crua diria "quente"): ` +
          `tela mostra morno=${showsPersistida} quente=${showsDerivada}` +
          (showsDerivada ? " — a UI está derivando, e a histerese morre na exibição" : "")
        : "sem exibição de score não há faixa para comparar",
      displays ? undefined : "BLOQUEADO",
    );


    const { card: cardZero } = await cardLocator(page, alvos.ZERO!.titulo);
    const { card: cardWithout } = await cardLocator(page, alvos.SEM!.titulo);
    const rangeZero = await rangeDoAgent(cardZero);
    const rangeWithout = await rangeDoAgent(cardWithout);
    const zeroShows = /\b0\s*%/.test(rangeZero.texto);
    const different = rangeZero.texto !== rangeWithout.texto;
    record(
      "T15.c",
      "ZERO e AUSENTE são visualmente diferentes",
      displays && zeroShows && different,
      `score 0: "${rangeZero.texto || "(vazia)"}" · sem score: "${rangeWithout.texto || "(vazia)"}" ` +
        `→ zero visível=${zeroShows} distintos=${different}` +
        (!different && displays ? " — `score || traço` mata o zero legítimo" : ""),
      displays ? undefined : "BLOQUEADO",
    );


    const byHover = displays ? await reveladoBy(page, cardWith, "hover") : "";
    const revealsReason = /objeção de preço resolvida/i.test(byHover);
    record(
      "T15.d",
      "o porquê está a UM gesto",
      displays && revealsReason,
      displays ? `revelado no hover: "${byHover.slice(0, 130) || "(nada)"}"` : "sem medidor não há o que revelar",
      displays ? undefined : "BLOQUEADO",
    );

    const withoutLastro = /Sem evidências registradas/i.test(byHover);
    const { card: cardAmbos } = await cardLocator(page, alvos.AMBOS!.titulo);
    const rangeAmbos = await rangeDoAgent(cardAmbos);
    const ambosRenderizou = /\b72\s*%/.test(rangeAmbos.texto);
    const byHoverAmbos = displays && ambosRenderizou ? await reveladoBy(page, cardAmbos, "hover") : "";
    const ambosShows = /desconto de 8%/i.test(byHoverAmbos);
    record(
      "T15.d2",
      "as evidências GRAVADAS aparecem — as duas, sem cota e sem invenção",
      displays && !withoutLastro,
      displays
        ? `lead com o lastro canônico: ${withoutLastro ? '"Sem evidências registradas"' : "evidências na tela"} · ` +
          `lead de controle (faixa="${rangeAmbos.texto}"): ` +
          `${!ambosRenderizou ? "INCONCLUSIVO — o card do controle nem mostrou score" : ambosShows ? "evidências na tela" : "nada"}` +
          (withoutLastro && ambosShows
            ? " — DIVERGÊNCIA DE VOCABULÁRIO DE VOLTA: há lastro que o banco aceita e a tela não lê"
            : "")
        : "sem medidor não há o que revelar",
      displays ? undefined : "BLOQUEADO",
    );


    await page.reload();
    await page.locator("[data-rfd-draggable-id]").first().waitFor({ state: "visible" });
    const { card: cardWith2 } = await cardLocator(page, alvos.COM!.titulo);
    const byClick = displays ? await reveladoBy(page, cardWith2, "clique") : "";


    let byFocus = "";
    if (displays && byClick.length === 0) {
      const focus = cardWith2.locator("[tabindex], button, [role='meter']").first();
      if ((await focus.count()) > 0) {
        await focus.focus().catch(() => null);
        await page.waitForTimeout(900);
        byFocus = (
          await page
            .locator('[role="tooltip"], [data-radix-popper-content-wrapper], [role="dialog"]')
            .allInnerTexts()
        )
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      }
    }
    record(
      "T15.e",
      "quem usa TOQUE também alcança o porquê (clique revela o mesmo)",
      displays && (/objeção de preço resolvida/i.test(byClick) || /objeção de preço resolvida/i.test(byFocus)),
      displays
        ? `clique: "${byClick.slice(0, 90) || "(nada)"}" · foco por teclado: "${byFocus.slice(0, 90) || "(nada)"}"` +
          (byClick.length === 0 && byFocus.length === 0
            ? " — quem não tem mouse não alcança o porquê"
            : "")
        : "sem medidor não há o que revelar",
      displays ? undefined : "BLOQUEADO",
    );


    record(
      "T17",
      "CENÁRIO 17: lead sem sinal NÃO inventa score — com o par ao lado",
      displays && !/\d+\s*%/.test(rangeWithout.texto),
      displays
        ? `ao lado de um card que mostra 72%, o card sem score diz "${rangeWithout.texto || "(vazio)"}"`
        : "VERDE VAZIO se medido agora: nenhum card mostra score, então 'não inventa' é verdade por ausência",
      displays ? undefined : "BLOQUEADO",
    );

    await shotCard(page, alvos.COM!.titulo, `wave-5-tela-com-score${suffix}.png`);
    await shotPage(page, `wave-5-tela-par-com-e-sem-score${suffix}.png`, false);
  } finally {
    await browser.close();
    const n = await clean();
    console.info(`[limpeza] ${n} lead(s) de teste removidos`);
    await pool.end().catch(() => null);
  }

  const pass = results.filter((r) => r.estado === "PASS").length;
  const failure = results.filter((r) => r.estado === "FALHA").length;
  const bloq = results.filter((r) => r.estado === "BLOQUEADO").length;
  console.info(`\n=== WAVE 5 / TELA: ${pass} verdes · ${failure} vermelhos · ${bloq} bloqueados ===`);
  for (const r of results.filter((x) => x.estado !== "PASS")) {
    console.info(`  ${r.estado} [${r.n}] ${r.nome}: ${r.detalhe}`);
  }
  if (failure > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("❌ Wave 5 / tela falhou:", err);
  await clean().catch(() => null);
  await pool.end().catch(() => null);
  process.exit(1);
});
