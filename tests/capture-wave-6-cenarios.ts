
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
const DONO = (CREDS.users as Record<string, { id: string }>).manager!.id;
const PREFIXO = "QA-W6";
const RUN = randomUUID().slice(0, 8);

const CRITERIOS = [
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
const { record, fechar } = criarPlacar("WAVE 6", CRITERIOS);

function vocabularioTemEdicaoHumana(): { tem: boolean; tipos: string[] } {
  const tipos = Object.keys(ACTIVITY_LABELS) as ActivityType[];
  const tem = tipos.some((t) => /field|campo|edit|updated|lead_updated/i.test(t));
  return { tem, tipos };
}

async function montarCaso(): Promise<{
  leadId: string;
  titulo: string;
  agenteId: string | null;
  leadComContato: string;
  tituloComContato: string;
}> {
  const titulo = `${PREFIXO} ${RUN} — dossiê`;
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
      owner_user_id: DONO,
      owner_agent_id: null,
      position_in_stage: 6000,
      last_activity_at: new Date().toISOString(),
    } as never)
    .select("id")
    .single();
  if (error || !lead) throw new Error(`criar lead: ${error?.code} ${error?.message}`);
  const leadId = (lead as { id: string }).id;

  const { data: agentes } = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", ORG)
    .limit(1);
  const agenteId = ((agentes ?? [])[0] as { id: string } | undefined)?.id ?? null;

  const base = Date.now();
  const linhas = [
    { type: "ai_turn", actor_kind: "ai", actor_agent_id: agenteId, reason: `${RUN} · a IA respondeu sobre prazo`, ms: 0 },
    { type: "ai_turn", actor_kind: "ai", actor_agent_id: agenteId, reason: `${RUN} · a IA respondeu sobre preço`, ms: 5_000 },
    { type: "ai_turn", actor_kind: "ai", actor_agent_id: agenteId, reason: `${RUN} · a IA confirmou o horário`, ms: 10_000 },
    { type: "note", actor_kind: "user", actor_agent_id: null, reason: `${RUN} · anotação do humano`, ms: 90_000 },
    { type: "note", actor_kind: "user", actor_agent_id: null, reason: `${RUN} · segunda anotação do time`, ms: 95_000 },
    { type: "note", actor_kind: "user", actor_agent_id: null, reason: `${RUN} · terceira anotação do time`, ms: 100_000 },
    { type: "note", actor_kind: "contact", actor_agent_id: null, reason: `${RUN} · o cliente perguntou o prazo`, ms: 180_000 },
    { type: "note", actor_kind: "contact", actor_agent_id: null, reason: `${RUN} · o cliente mandou o documento`, ms: 185_000 },
    { type: "note", actor_kind: "contact", actor_agent_id: null, reason: `${RUN} · o cliente confirmou o endereço`, ms: 190_000 },
  ];
  for (const l of linhas) {
    const { error: e2 } = await admin.from("crm_lead_activities").insert({
      organization_id: ORG,
      lead_id: leadId,
      source_module: "qa",
      type: l.type,
      actor_kind: l.actor_kind,
      actor_agent_id: l.actor_agent_id,
      performed_by_user_id: l.actor_kind === "user" ? DONO : null,
      contact_id: null,
      reason: l.reason,
      evidence: l.actor_kind === "ai" ? { run_ids: [randomUUID()] } : {},
      performed_at: new Date(base - 600_000 + l.ms).toISOString(),
    } as never);
    if (e2) throw new Error(`criar atividade: ${e2.code} ${e2.message}`);
  }
  // O IRMÃO COM CONTATO — mesmo conteúdo, e a única diferença é o eixo.
  const { data: contato, error: eC } = await admin
    .from("contacts")
    .insert({
      organization_id: ORG,
      name: `${PREFIXO} ${RUN} contato`,
      display_name: `${PREFIXO} ${RUN} contato`,
      phone_number: `+5511${900_000_000 + (parseInt(RUN, 16) % 90_000_000)}`,
      source: "manual",
    } as never)
    .select("id")
    .single();
  if (eC || !contato) throw new Error(`criar contato: ${eC?.code} ${eC?.message}`);
  const contactId = (contato as { id: string }).id;

  const tituloComContato = `${PREFIXO} ${RUN} — dossiê COM contato`;
  const { data: lead2, error: e3 } = await admin
    .from("crm_leads")
    .insert({
      organization_id: ORG,
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      contact_id: contactId,
      title: tituloComContato,
      status: "open",
      source: "manual",
      value_cents: 300_000,
      currency: "BRL",
      owner_kind: "user",
      owner_user_id: DONO,
      owner_agent_id: null,
      position_in_stage: 6001,
      last_activity_at: new Date().toISOString(),
    } as never)
    .select("id")
    .single();
  if (e3 || !lead2) throw new Error(`criar lead com contato: ${e3?.code} ${e3?.message}`);
  const leadComContato = (lead2 as { id: string }).id;

  for (const l of linhas) {
    const { error: e4 } = await admin.from("crm_lead_activities").insert({
      organization_id: ORG,
      lead_id: leadComContato,
      contact_id: contactId,
      source_module: "qa",
      type: l.type,
      actor_kind: l.actor_kind,
      actor_agent_id: l.actor_agent_id,
      performed_by_user_id: l.actor_kind === "user" ? DONO : null,
      reason: l.reason,
      evidence: l.actor_kind === "ai" ? { run_ids: [randomUUID()] } : {},
      performed_at: new Date(base - 600_000 + l.ms).toISOString(),
    } as never);
    if (e4) throw new Error(`atividade do irmão: ${e4.code} ${e4.message}`);
  }

  const tituloIrmao = `${PREFIXO} ${RUN} — IRMÃO do mesmo contato`;
  const { data: lead3, error: e5 } = await admin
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
      owner_user_id: DONO,
      owner_agent_id: null,
      position_in_stage: 6002,
      last_activity_at: new Date().toISOString(),
    } as never)
    .select("id")
    .single();
  if (e5 || !lead3) throw new Error(`criar irmão: ${e5?.code} ${e5?.message}`);
  const { error: e6 } = await admin.from("crm_lead_activities").insert({
    organization_id: ORG,
    lead_id: (lead3 as { id: string }).id,
    contact_id: contactId,
    source_module: "qa",
    type: "note",
    actor_kind: "user",
    performed_by_user_id: DONO,
    reason: `${RUN} · ISTO PERTENCE AO OUTRO NEGOCIO`,
    evidence: {},
    performed_at: new Date(base - 300_000).toISOString(),
  } as never);
  if (e6) throw new Error(`atividade do irmão: ${e6.code} ${e6.message}`);

  return { leadId, titulo, agenteId, leadComContato, tituloComContato };
}

async function limpar(): Promise<number> {
  const { data } = await admin
    .from("crm_leads")
    .select("id")
    .eq("organization_id", ORG)
    .like("title", `${PREFIXO} %`);
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length === 0) return 0;
  await admin.from("crm_lead_activities").delete().in("lead_id", ids);
  await admin.from("crm_leads").delete().in("id", ids);
  await admin.from("contacts").delete().eq("organization_id", ORG).like("name", `${PREFIXO} %`);
  return ids.length;
}

/** O painel do dossiê, seja qual for o invólucro que a implementação escolher. */
function dossie(page: Page): Locator {
  return page.locator('[role="dialog"], [data-dossie], aside[aria-label*="lead" i]').first();
}

async function topoDe(painel: Locator, padrao: RegExp): Promise<number | null> {
  const porTexto = painel.locator(`text=${padrao}`).first();
  if ((await porTexto.count()) > 0) {
    const box = await porTexto.boundingBox();
    if (box) return box.y;
  }
  const campos = painel.locator("input, textarea");
  for (let i = 0; i < (await campos.count()); i++) {
    const v = await campos.nth(i).inputValue().catch(() => "");
    if (padrao.test(v)) {
      const box = await campos.nth(i).boundingBox();
      if (box) return box.y;
    }
  }
  return null;
}

/** Entrega de verdade num quadro do Phoenix: `[join_ref, ref, topic, event, payload]`.
 *  O recibo de inscrição carrega as mesmas palavras no corpo — só a POSIÇÃO separa. */
function ehEntrega(bruto: string): boolean {
  try {
    const q: unknown = JSON.parse(bruto);
    return Array.isArray(q) && q[3] === "postgres_changes";
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const sufixo = carimbar([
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

  // ---- 20.contrato: verificável sem abrir a tela ---------------------------
  const voc = vocabularioTemEdicaoHumana();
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
  const mapa = Object.fromEntries(ATORES.map((a) => [a, actorShape(a)]));
  const colisoes = ATORES.flatMap((a, i) =>
    ATORES.slice(i + 1)
      .filter((b) => mapa[a] === mapa[b])
      .map((b) => `${a}=${b} (${mapa[a]})`),
  );
  record(
    "D22.formas",
    "o marcador do CONTATO se distingue do marcador do AGENTE pela forma",
    mapa.contact !== mapa.ai,
    `mapa atual: ${ATORES.map((a) => `${a}→${mapa[a]}`).join(" · ")}` +
      (colisoes.length ? ` | pares que COMPARTILHAM forma: ${colisoes.join(", ")}` : "") +
      ` | as colisões são DELIBERADAS: o eixo da forma é gente/agente/máquina, e o cliente é ` +
      `gente. Quem é especificamente vem do TEXTO (actorLabel dá cinco nomes para cinco atores) ` +
      `— por isso o rótulo do bloco colapsado não pode sair da forma, e é o que o D19.rotulo mede`,
  );

  const sobras = await limpar();
  if (sobras > 0) console.info(`[limpeza inicial] ${sobras} lead(s) de rodada anterior`);
  const caso = await montarCaso();
  const browser = await chromium.launch();

  try {
    const page = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ).newPage();
    page.setDefaultTimeout(60_000);

    const assinatura = { joins: 0, leaves: 0, porTopico: new Map<string, { j: number; l: number }>() };
    let quadrosDeAtividade = 0;
    const respostasTimeline: string[] = [];
    const entregas: { topico: string; tabela: string; ms: number }[] = [];
    const ciclo: string[] = [];
    const t0 = Date.now();
    let joinDaTimeline = "";
    page.on("websocket", (ws) => {
      if (!ws.url().includes("supabase")) return;
      ciclo.push(`+${Date.now() - t0}ms SOCKET aberto em ${new URL(ws.url()).host}`);
      ws.on("close", () => ciclo.push(`+${Date.now() - t0}ms SOCKET fechado`));
      ws.on("framesent", (f) => {
        const t = String(f.payload);
        const topico = (t.match(/realtime:([^"]+)/) ?? [])[1] ?? "?";
        const reg = assinatura.porTopico.get(topico) ?? { j: 0, l: 0 };
        if (/phx_join/.test(t)) {
          assinatura.joins++;
          reg.j++;
          if (/timeline-/.test(t)) joinDaTimeline = t;
          if (/timeline-/.test(topico)) ciclo.push(`+${Date.now() - t0}ms JOIN  ${topico}`);
        }
        if (/phx_leave/.test(t)) {
          assinatura.leaves++;
          reg.l++;
          if (/timeline-/.test(topico)) ciclo.push(`+${Date.now() - t0}ms LEAVE ${topico}`);
        }
        assinatura.porTopico.set(topico, reg);
      });
      ws.on("framereceived", (f) => {
        const t = String(f.payload);
        if (ehEntrega(t) && /crm_lead_activities/.test(t)) quadrosDeAtividade++;
        if (ehEntrega(t)) {
          const q = JSON.parse(t) as unknown[];
          entregas.push({
            topico: String(q[2] ?? "?").replace(/^realtime:/, ""),
            tabela: (t.match(/"table":"([^"]+)"/) ?? [])[1] ?? "?",
            ms: Date.now() - t0,
          });
        }
        if (/timeline-/.test(t) && /(phx_reply|system|error)/.test(t)) {
          respostasTimeline.push(t.slice(0, 200));
        }
      });
    });

    await login(page, "manager");
    await gotoBoard(page);

    if (process.env.ENSAIO === "1") {
      const { card: cardEnsaio } = await cardLocator(page, caso.titulo);
      await cardEnsaio.getByRole("button", { name: "Deal actions" }).click();
      await page.getByRole("menuitem", { name: /editar/i }).click();
      await page.waitForTimeout(1200);
      const painelEnsaio = dossie(page);
      const abriuEnsaio = (await painelEnsaio.count()) > 0;
      console.info(`\n[ensaio] diálogo abriu: ${abriuEnsaio}`);
      if (abriuEnsaio) {
        const yTitulo = await topoDe(painelEnsaio, new RegExp(RUN));
        const yCampos = await topoDe(painelEnsaio, /valor|t[íi]tulo/i);
        console.info(`[ensaio] medição de ORDEM funciona: topo=${yTitulo} campos=${yCampos}`);
        const campo = painelEnsaio.locator('input[name="title"], #title').first();
        console.info(`[ensaio] localizador de campo editável resolve: ${(await campo.count()) > 0}`);
        const texto0 = ((await painelEnsaio.innerText()) ?? "").replace(/\s+/g, " ");
        console.info(`[ensaio] leitura de texto do painel: ${texto0.length} caracteres`);
      }
      // O contador de assinatura, exercitado com abre/fecha REAIS.
      const jEnsaio0 = assinatura.joins;
      const lEnsaio0 = assinatura.leaves;
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(500);
        const { card: c } = await cardLocator(page, caso.titulo);
        await c.getByRole("button", { name: "Deal actions" }).click();
        await page.getByRole("menuitem", { name: /editar/i }).click();
        await page.waitForTimeout(700);
      }
      await page.keyboard.press("Escape");
      console.info(
        `[ensaio] contador de assinatura opera: ${assinatura.joins - jEnsaio0} entradas / ` +
          `${assinatura.leaves - lEnsaio0} saídas em 3 ciclos (total na página: ${assinatura.joins}/${assinatura.leaves})`,
      );
      console.info("[ensaio] — nada disto entra no placar: o dossiê continua não existindo\n");
    }

    const { card } = await cardLocator(page, caso.tituloComContato);
    await card.click();
    await page.waitForTimeout(1500);
    const painel = dossie(page);
    const abriu = (await painel.count()) > 0 && (await painel.first().isVisible().catch(() => false));

    if (!abriu) {
      record(
        "D18",
        "CENÁRIO 18: clicar no card abre o dossiê (cabeçalho → timeline → campos)",
        false,
        "nenhum painel abriu ao clicar no card — o dossiê não existe ainda " +
          "(EditLeadDialog segue como diálogo do menu de ações)",
        "BLOQUEADO",
      );
      for (const [n, nome] of [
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
        record(n, nome, false, "sem dossiê aberto não há superfície para medir — preso ao D18", "BLOQUEADO");
      }
      await shotPage(page, `wave-6-sem-dossie${sufixo}.png`, false);
      return;
    }

    const yCabecalho = await topoDe(painel, new RegExp(RUN));
    const yTimeline = await topoDe(painel, /linha do tempo/i);
    const yCampos = await topoDe(painel, /valor|título|estágio/i);
    const ordemOk =
      yCabecalho !== null &&
      yTimeline !== null &&
      yCampos !== null &&
      yCabecalho < yTimeline &&
      yTimeline < yCampos;
    record(
      "D18",
      "CENÁRIO 18: clicar no card abre o dossiê (cabeçalho → timeline → campos)",
      ordemOk,
      `posições verticais — cabeçalho=${yCabecalho} timeline=${yTimeline} campos=${yCampos}` +
        (ordemOk ? "" : " — a ORDEM é o cenário, não a presença"),
    );
    await shotPage(page, `wave-6-d18-dossie${sufixo}.png`, false);

    // ---- 19: colapso com vizinho de outro ator ------------------------------
    const texto = ((await painel.innerText()) ?? "").replace(/\s+/g, " ");
    const timelineCarregou = !/não consegui carregar|nao consegui carregar/i.test(texto);
    const blocos = texto.match(/·\s*3\s+(ações|eventos|atividades)/gi) ?? [];
    const naoEngoliu = blocos.length >= 2;
    record(
      "D19",
      "CENÁRIO 19: colapsa por ATOR — dois blocos de 3, não um de 6",
      timelineCarregou && naoEngoliu,
      !timelineCarregou
        ? `INCONCLUSIVO: a timeline não carregou nesta rodada — a tela diz isso, e é o ` +
          `comportamento certo, mas não dá para julgar agrupamento sem leitura`
        : `blocos de 3 anunciados: ${blocos.length} (esperado 2 — cliente e time) · ` +
          `painel diz: "${texto.slice(0, 150)}"` +
          (blocos.length === 1 ? " — um bloco só significa que os dois atores foram engolidos juntos" : ""),
      timelineCarregou ? undefined : "INCONCLUSIVO",
    );

    const dizCliente = /cliente/i.test(texto);
    const dizTime = /você\/time|voce\/time|E2E Manager/i.test(texto);
    record(
      "D19.rotulo",
      "cada bloco nomeia o SEU ator pelo texto — CLIENTE não se lê como TIME",
      timelineCarregou && dizCliente && dizTime,
      !timelineCarregou
        ? "INCONCLUSIVO: sem timeline carregada não há bloco para rotular"
        : `no painel: cliente nomeado=${dizCliente} · time nomeado=${dizTime} — a forma não ` +
          `distingue os dois (ambos preenchidos), então quem distingue é o texto`,
      timelineCarregou ? undefined : "INCONCLUSIVO",
    );

    // ---- 20: as duas metades, medidas separado -----------------------------
    const campoValor = painel.locator('input[name="value_cents"], #value_cents, input[name="title"]').first();
    if ((await campoValor.count()) === 0) {
      record("D20", "CENÁRIO 20: editar campo salva E aparece na timeline", false, "sem campo editável no dossiê", "BLOQUEADO");
    } else {
      const novo = `${caso.tituloComContato} (editado)`;
      await campoValor.fill(novo);
      await painel.getByRole("button", { name: /salvar|guardar/i }).first().click().catch(() => null);
      await page.waitForTimeout(2500);
      const { data: linha } = await admin
        .from("crm_leads")
        .select("title")
        .eq("id", caso.leadComContato)
        .single();
      const persistiu = (linha as { title: string } | null)?.title === novo;
      const { data: ativs } = await admin
        .from("crm_lead_activities")
        .select("type,actor_kind,reason,payload")
        .eq("lead_id", caso.leadComContato);
      const humana = (
        (ativs ?? []) as {
          type: string;
          actor_kind: string;
          reason: string | null;
          payload: Record<string, unknown> | null;
        }[]
      ).find((a) => a.actor_kind === "user" && a.type === "lead_edited");

      if (humana && !("reason" in humana)) {
        throw new Error(
          "[D20] a consulta não trouxe `reason` — o critério afirma sobre um campo que não foi " +
            "pedido. Não-pedido não é vazio, e reportar isso como defeito acusa o produto por " +
            "uma coluna ausente da minha própria query.",
        );
      }
      const registro = `${humana?.reason ?? ""} ${JSON.stringify(humana?.payload ?? {})}`;
      const dizOQueMudou = /t[íi]tulo|title|valor|value|est[áa]gio|stage|dono|owner|descri/i.test(registro);
      record(
        "D20",
        "CENÁRIO 20: editar campo salva, registra como lead_edited e DIZ o que mudou",
        persistiu && Boolean(humana) && dizOQueMudou,
        `persistiu=${persistiu} · atividade lead_edited=${humana ? "sim" : "NENHUMA"} · ` +
          `nomeia o campo alterado=${dizOQueMudou} · registro: ${registro.slice(0, 120)} — ` +
          `as três falham separado: salvar pode funcionar, o registro não existir, e o ` +
          `registro existir sem dizer o que mudou`,
      );

      const vazouValor = registro.includes(novo) || /\(editado\)/.test(registro);
      record(
        "D20.pii",
        "o registro diz QUAL campo mudou e NÃO carrega o valor — título é nome de cliente",
        Boolean(humana) && !vazouValor,
        vazouValor
          ? `o valor do campo aparece no registro: ${registro.slice(0, 140)}`
          : "só nomes de campo no registro — o valor fica fora do log de auditoria",
      );
    }

    if (process.env.SELFCHECK_D27 === "1") {
      await admin
        .from("crm_lead_activities")
        .update({ lead_id: caso.leadComContato } as never)
        .eq("organization_id", ORG)
        .like("reason", `%ISTO PERTENCE AO OUTRO NEGOCIO%`);
      await page.reload();
      await page.locator("[data-rfd-draggable-id]").first().waitFor({ state: "visible" });
      const { card: cRe } = await cardLocator(page, caso.tituloComContato);
      await cRe.click();
      await page.waitForTimeout(1500);
      console.info("[selfcheck D27] a atividade do irmão foi ligada ao lead sob teste");
    }
    const textoAgora = ((await dossie(page).innerText()) ?? "").replace(/\s+/g, " ");
    const blocoDoTime = textoAgora.match(/E2E Manager\s*·\s*(\d+)\s+ações/i);
    const quantasDoTime = blocoDoTime ? Number(blocoDoTime[1]) : -1;
    const porTexto = /ISTO PERTENCE AO OUTRO NEGOCIO/i.test(textoAgora);
    const porContagem = quantasDoTime > 0 && quantasDoTime !== 3;
    const vazouIrmao = porTexto || porContagem;
    record(
      "D27",
      "o dossiê de um negócio NÃO mostra as atividades do negócio IRMÃO",
      timelineCarregou && !vazouIrmao,
      !timelineCarregou
        ? "INCONCLUSIVO: a timeline não carregou nesta rodada"
        : vazouIrmao
          ? `a atividade do OUTRO negócio do mesmo contato entrou neste dossiê, detectada ` +
            `${porTexto ? "pelo TEXTO (apareceu como linha individual)" : ""}` +
            `${porTexto && porContagem ? " e " : ""}` +
            `${porContagem ? `pela CONTAGEM (bloco do time anuncia ${quantasDoTime}, esperado 3)` : ""}` +
            ` — sem marcador dizendo de onde veio. Vazio se lê como "nada aconteceu"; isto se lê ` +
            `como "aconteceu AQUI"`
          : `só as atividades deste negócio (bloco do time anuncia ${quantasDoTime}, que é o certo)`,
      timelineCarregou ? undefined : "INCONCLUSIVO",
    );

    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
    const { card: cardSemContato } = await cardLocator(page, caso.titulo);
    await cardSemContato.click();
    await page.waitForTimeout(1500);
    const textoTimeline = ((await dossie(page).innerText()) ?? "").replace(/\s+/g, " ");
    const somaBlocos = [...textoTimeline.matchAll(/·\s*(\d+)\s+(?:ações|eventos|atividades)/gi)]
      .reduce((soma, m) => soma + Number(m[1]), 0);
    const linhasSoltas = (textoTimeline.match(/\d{2}:\d{2}/g) ?? []).length;
    const mostraAsAtividades = somaBlocos + linhasSoltas >= 4;
    if (!mostraAsAtividades) {
      await shotPage(page, `wave-6-d26-timeline-vazia-por-eixo${sufixo}.png`, false);
    }
    record(
      "D26",
      "lead SEM contato mostra as PRÓPRIAS atividades na timeline",
      mostraAsAtividades,
      mostraAsAtividades
        ? `o lead sem contato exibe as atividades ligadas a ele (${somaBlocos + linhasSoltas} contadas)`
        : `timeline com ${somaBlocos + linhasSoltas} atividade(s) para um lead que TEM 4 — e ` +
          `vazia por falta de eixo se lê igual a vazia por falta de acontecimento`,
    );

    const respostaTimeline = await page.evaluate(async (id: string) => {
      const r = await fetch(`/api/v1/leads/${id}/timeline`, { credentials: "include" });
      if (!r.ok) return { status: r.status, itens: -1 };
      const b = (await r.json()) as { data?: unknown[] };
      return { status: r.status, itens: Array.isArray(b.data) ? b.data.length : -1 };
    }, caso.leadId);
    record(
      "D24",
      "a fonte devolve EVENTOS; quem agrupa é a tela",
      respostaTimeline.status === 200 && respostaTimeline.itens >= 4,
      respostaTimeline.status !== 200
        ? `GET /api/v1/leads/<id>/timeline devolveu ${respostaTimeline.status} — a rota por lead ainda não existe`
        : `a rota devolveu ${respostaTimeline.itens} item(ns) para as 4 atividades semeadas — ` +
          `menos que isso significa agrupamento na CONSULTA, e aí a paginação conta blocos`,
      respostaTimeline.status === 404 ? "BLOQUEADO" : undefined,
    );

    const quebrou = await page.evaluate(() => document.body.innerText.includes("Application error"));
    record(
      "D25",
      "âncora sem alvo vira TEXTO, não link nem exceção (LGPD, e não é defeito)",
      !quebrou,
      quebrou
        ? "a tela caiu em error boundary com uma âncora sem alvo"
        : "o dossiê renderizou sem quebrar — evidência removida por anonimização é caso legítimo",
    );

    const antesJ = assinatura.joins;
    const antesL = assinatura.leaves;
    const antesPorTopico = new Map(
      [...assinatura.porTopico.entries()].map(([t, r]) => [t, { ...r }]),
    );
    const CICLOS = 4;
    for (let i = 0; i < CICLOS; i++) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(600);
      const c = page.locator(`[data-rfd-draggable-id="${caso.leadComContato}"]`).first();
      await c.scrollIntoViewIfNeeded();
      await c.click();
      await page.waitForTimeout(900);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(900);
    const joins = assinatura.joins - antesJ;
    const leaves = assinatura.leaves - antesL;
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
          `${[...assinatura.porTopico.entries()]
            .filter(([t]) => /timeline/i.test(t))
            .map(([t, r]) => {
              const a = antesPorTopico.get(t) ?? { j: 0, l: 0 };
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
    const abaB = await ctxB.newPage();
    abaB.setDefaultTimeout(60_000);
    try {
      await login(abaB, "manager");
      await gotoBoard(abaB);

      // A aba A precisa estar com o dossiê ABERTO — é a condição do cenário.
      const { card: cardA } = await cardLocator(page, caso.tituloComContato);
      await cardA.click();
      await page.waitForTimeout(1200);
      const contarLinhas = async (p2: Page): Promise<number> => {
        const t = ((await dossie(p2).innerText()) ?? "").replace(/\s+/g, " ");
        const blocos = [...t.matchAll(/·\s*(\d+)\s+(?:ações|eventos|atividades)/gi)].reduce(
          (soma, m) => soma + Number(m[1]),
          0,
        );
        const soltas = (t.match(/\d{2}:\d{2}/g) ?? []).length;
        return blocos + soltas;
      };
      const antesA = await contarLinhas(page);

      const quadrosAntes = quadrosDeAtividade;
      const entregasAntes = entregas.length;
      const { data: antesDaAcao } = await admin
        .from("crm_lead_activities")
        .select("id")
        .eq("lead_id", caso.leadComContato);
      const totalAntes = ((antesDaAcao ?? []) as unknown[]).length;
      const cardB = abaB.locator(`[data-rfd-draggable-id="${caso.leadComContato}"]`).first();
      await cardB.scrollIntoViewIfNeeded();
      await cardB.click();
      await abaB.waitForTimeout(1200);
      const painelB = dossie(abaB);
      const campoB = painelB.locator('input[name="title"], #title').first();
      const marca = `${RUN}-AOVIVO`;
      await campoB.fill(`${caso.tituloComContato} ${marca}`);
      await painelB.getByRole("button", { name: /salvar|guardar/i }).first().click().catch(() => null);
      await abaB.waitForTimeout(2500);

      // (a) A AÇÃO ACONTECEU? Confirmado no banco, não na tela de quem agiu.
      const { data: novas } = await admin
        .from("crm_lead_activities")
        .select("id")
        .eq("lead_id", caso.leadComContato);
      const totalDepois = ((novas ?? []) as unknown[]).length;
      const acaoPersistiu = totalDepois > totalAntes;

      const { data: ultima } = await admin
        .from("crm_lead_activities")
        .select("id,type,lead_id,contact_id,created_at")
        .eq("lead_id", caso.leadComContato)
        .order("created_at", { ascending: false })
        .limit(1);
      const linhaNova = ((ultima ?? [])[0] ?? null) as
        | { type: string; lead_id: string | null; contact_id: string | null }
        | null;
      const leadBate = linhaNova?.lead_id === caso.leadComContato;
      const tokenNoJoin = /"access_token":"([^"]+)"/.exec(joinDaTimeline);
      let papel = "(sem join capturado)";
      let subDoCanal = "";
      let validade = "";
      if (joinDaTimeline) {
        papel = tokenNoJoin ? "(jwt ilegível)" : "SEM access_token — canal ANÔNIMO";
        if (tokenNoJoin) {
          try {
            const corpo = JSON.parse(Buffer.from(tokenNoJoin[1]!.split(".")[1]!, "base64").toString());
            subDoCanal = String(corpo.sub ?? "");
            papel = `role=${corpo.role} sub=${subDoCanal.slice(0, 8)}`;
            const agora = Math.floor(Date.now() / 1000);
            validade =
              typeof corpo.exp === "number"
                ? corpo.exp < agora
                  ? `VENCIDO há ${agora - corpo.exp}s`
                  : `válido por mais ${corpo.exp - agora}s`
                : "(sem exp no token)";
          } catch {
            /* mantém ilegível */
          }
        }
      }
      const { data: usuarios } = await admin.auth.admin.listUsers();
      const manager = (usuarios?.users ?? []).find((u) => u.email === "e2e-manager@deskcomm.test");
      const mesmoUsuario = manager?.id === subDoCanal;
      console.info(
        `[D21 diag] token do canal: ${validade} · sub=${subDoCanal.slice(0, 8)} · ` +
          `usuário logado=${manager?.id?.slice(0, 8) ?? "?"} · mesmo usuário=${mesmoUsuario}`,
      );
      console.info(`[D21 diag] identidade do canal da timeline: ${papel}`);
      console.info(
        `[D21 diag] join do navegador (token elidido):\n  ` +
          joinDaTimeline.replace(/"access_token":"[^"]+"/, '"access_token":"<jwt>"').slice(0, 700),
      );
      console.info(
        `[D21 diag] atividade mais recente: type=${linhaNova?.type} lead_id=${linhaNova?.lead_id?.slice(0, 8)} ` +
          `contact_id=${linhaNova?.contact_id?.slice(0, 8) ?? "null"} · canal filtra ` +
          `${caso.leadComContato.slice(0, 8)} · bate=${leadBate}`,
      );

      // (c) A ABA A recebeu, SEM F5?
      await page.waitForTimeout(6000);

      const janela = entregas.slice(entregasAntes);
      const porCanal = new Map<string, string[]>();
      for (const e of janela) {
        const k = `${e.topico} :: ${e.tabela}`;
        porCanal.set(k, [...(porCanal.get(k) ?? []), `+${e.ms}ms`]);
      }
      console.info(
        `[D21 diag] quadros de postgres_changes na janela da ação, POR CANAL: ` +
          (porCanal.size === 0
            ? "NENHUM canal recebeu nada — não é do dossiê nem do socket: é a entrega deste pipeline"
            : [...porCanal.entries()].map(([k, v]) => `${k} ×${v.length}`).join(" | ")),
      );
      const antesDaJanela = new Map<string, number>();
      for (const e of entregas.slice(0, entregasAntes)) {
        const k = `${e.topico} :: ${e.tabela}`;
        antesDaJanela.set(k, (antesDaJanela.get(k) ?? 0) + 1);
      }
      console.info(
        `[D21 diag] quadros ANTES da janela (mesma página, mesmo socket): ` +
          (antesDaJanela.size === 0
            ? "NENHUM — este socket nunca entregou nada"
            : [...antesDaJanela.entries()].map(([k, n]) => `${k} ×${n}`).join(" | ")),
      );
      console.info(
        `[D21 diag] ciclo de vida do canal da timeline, em ORDEM:\n  ` +
          (ciclo.length === 0 ? "(nenhum quadro de join/leave observado)" : ciclo.join("\n  ")),
      );
      const quadrosNavegadorAntes = quadrosDeAtividade;
      let controleExterno = await new Promise<string>((resolve) => {
        execFile(
          "npx",
          ["tsx", "tests/prova-taxa-de-entrega.ts"],
          { env: { ...process.env, LEAD_ID: caso.leadComContato, N: "1", ESPERA_MS: "6000" } },
          (_e, saida) => resolve((saida.match(/TAXA DE ENTREGA: (\d+\/\d+)/) ?? [])[1] ?? "(não mediu)"),
        );
      });
      if (process.env.SELFCHECK_D21 === "1") controleExterno = "0/1 (SELFCHECK)";
      const placarDoEspiao =
        `MESMO lead, MESMA janela · controle em processo IRMÃO=${controleExterno} · ` +
        `navegador=${quadrosDeAtividade - quadrosNavegadorAntes} quadro(s) da atividade do controle`;
      console.info(`[D21 diag] ${placarDoEspiao}`);

      const depoisA = await contarLinhas(page);
      const mudou = process.env.SELFCHECK_D21 === "1" ? false : depoisA > antesA;

      record(
        "D21",
        "CENÁRIO 21: ação na OUTRA aba entra na timeline aberta, sem F5",
        acaoPersistiu && mudou,
        !acaoPersistiu
          ? `INCONCLUSIVO: a edição da outra aba não criou atividade nenhuma (${totalAntes} antes, ` +
            `${totalDepois} depois) — sem evento não há entrega a julgar, e culpar o realtime aqui ` +
            `seria acusar a superfície errada`
          : mudou
            ? `a timeline aberta ganhou linha sozinha: ${antesA} → ${depoisA} atividades`
            : controleExterno.startsWith("0/")
              ? `a entrega de postgres_changes está morta NESTE ambiente — o controle em processo ` +
                `irmão (${controleExterno}) também não recebeu. Sem quadro possível, este critério ` +
                `não julga o dossiê: seria reprovar a tela por uma pré-condição que faltou.`
              : `a timeline aberta seguiu com ${antesA} atividades e a ação PERSISTIU. ` +
              `Quadros de crm_lead_activities recebidos pela aba A DEPOIS da ação: ` +
              `${quadrosDeAtividade - quadrosAntes} (${quadrosDeAtividade} desde o carregamento) — ` +
              (quadrosDeAtividade - quadrosAntes > 0
                ? "o quadro CHEGOU e a tela não aplicou"
                : "o quadro NÃO chegou. RAIZ NOMEADA (590b594): a entrega de postgres_changes " +
                  "morre para leads do pipeline do CRM Vivo — medido com assinante de serviço, sem " +
                  "filtro, contra pipeline fabricado de controle. A tela do dossiê está INOCENTE: " +
                  "não há quadro para ela aplicar. O vermelho continua sendo vermelho porque para " +
                  "quem usa o board a timeline não anda sozinha, mas o conserto não é aqui. " +
                  "Respostas do servidor ao " +
                  `canal da timeline: ${respostasTimeline.slice(0, 2).join(" | ") || "(NENHUMA — o canal não foi confirmado)"}. ` +
                  `Entregas na MESMA janela, por canal: ` +
                  (porCanal.size === 0
                    ? "NENHUMA em canal nenhum — e o socket está vivo (o servidor responde e " +
                      "confirma a assinatura). O que morre é a ENTREGA deste pipeline"
                    : [...porCanal.keys()].join(" | ") +
                      " — outro canal entrega e o do dossiê não, o que isola na configuração dele")),
        !acaoPersistiu
          ? "BLOQUEADO"
          : !mudou && controleExterno.startsWith("0/")
            ? "BLOQUEADO"
            : undefined,
      );
    } finally {
      await ctxB.close();
    }

  } finally {
    await browser.close();
    console.info(`[limpeza] ${await limpar()} lead(s) de teste removidos`);
    if (fechar() > 0) process.exitCode = 1;
  }
}

main().catch(async (err) => {
  console.error("❌ Wave 6 falhou:", err);
  await limpar().catch(() => null);
  process.exit(1);
});
