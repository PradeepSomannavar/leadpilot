
import { chromium, type Locator } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";

import { RISK_COLD_HOURS } from "@/lib/leads/risk-radar";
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
const PREFIX = "QA-W7";
const RUN = randomUUID().slice(0, 8);

const CRITERIA = [
  "E22.pre",
  "E22",
  "E22.consistencia",
  "E23",
  "E24.pre",
  "E24",
  "E25.prazo",
  "E26.ciclo",
  "E27.naosei",
];
const { record, fechar: close } = criarPlacar("WAVE 7", CRITERIA);

interface Case {
  leadId: string;
  titulo: string;
}

async function buildCases(): Promise<Record<string, Case>> {
  const spec = [
    { chave: "FRIO", horas: RISK_COLD_HOURS * 3, rotulo: "vai esfriar na travessia" },
    { chave: "CICLO", horas: RISK_COLD_HOURS * 3, rotulo: "para o ciclo de reativação" },
    { chave: "AMBOS", horas: RISK_COLD_HOURS * 3, rotulo: "esfriando E com proposta pendente" },
  ];
  const cases: Record<string, Case> = {};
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
        value_cents: 400_000,
        currency: "BRL",
        owner_kind: "user",
        owner_user_id: OWNER,
        owner_agent_id: null,
        position_in_stage: 5000,
        last_activity_at: new Date().toISOString(),
      } as never)
      .select("id")
      .single();
    if (error || !data) throw new Error(`criar ${s.chave}: ${error?.code} ${error?.message}`);
    cases[s.chave] = { leadId: (data as { id: string }).id, titulo };
  }
  return cases;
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
  return ids.length;
}

async function colorOfBorder(card: Locator): Promise<string> {
  return card.evaluate((el) => {
    const bar = el.querySelector('span[class*="w-0.5"][class*="left-0"]');
    if (!bar) return "(marcador não encontrado)";
    return getComputedStyle(bar).backgroundColor;
  });
}


async function range(card: Locator): Promise<string> {
  const el = card.locator(":scope > div").nth(1);
  return ((await el.innerText()) ?? "").replace(/\s+/g, " ").trim();
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const suffix = carimbar([
    "tests/capture-wave-7-cenarios.ts",
    "lib/leads/risk-radar.ts",
    "lib/kanban/card-state.ts",
    "components/kanban/KanbanCard.tsx",
    "hooks/kanban/useBoard.ts",
  ]);
  casoConstruido("três leads criados aqui e envelhecidos por escrita — a travessia do limiar não acontece sozinha em minutos");

  await clean();
  const cases = await buildCases();
  const browser = await chromium.launch();

  try {
    const page = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ).newPage();
    page.setDefaultTimeout(60_000);
    await login(page, "manager");
    await gotoBoard(page);


    const { card: cardCold } = await cardLocator(page, cases.FRIO!.titulo);
    const colorBefore = await colorOfBorder(cardCold);
    const rangeBefore = await range(cardCold);

    await admin
      .from("crm_leads")
      .update({
        last_activity_at: new Date(Date.now() - RISK_COLD_HOURS * 4 * 3_600_000).toISOString(),
      } as never)
      .eq("id", cases.FRIO!.leadId);
    await page.waitForTimeout(8000);

    const colorAfter = await colorOfBorder(cardCold);
    const rangeAfter = await range(cardCold);
    const changedWithoutReload = colorAfter !== colorBefore || rangeAfter !== rangeBefore;



    const { data: states } = await admin
      .from("crm_lead_activities")
      .select("id,type")
      .eq("lead_id", cases.FRIO!.leadId);
    const travessiaRegistered = ((states ?? []) as { type: string }[]).some((a) =>
      /cool|esfri|risk|reengaj/i.test(a.type),
    );
    record(
      "E22.pre",
      "a travessia do limiar vira ESCRITA (sem escrita não há evento para entregar)",
      travessiaRegistered,
      travessiaRegistered
        ? "há atividade de risco registrada para o lead que atravessou"
        : "nenhuma atividade de risco — esfriar segue sendo evento de TEMPO recalculado na " +
          "leitura, e sem escrita nenhum realtime tem o que entregar",
      travessiaRegistered ? undefined : "BLOQUEADO",
    );
    record(
      "E22",
      "CENÁRIO 22: o card passa a Esfriando SEM reload",
      travessiaRegistered && changedWithoutReload,
      `borda "${colorBefore}" → "${colorAfter}" · faixa "${rangeBefore}" → "${rangeAfter}"` +
        (travessiaRegistered ? "" : " — preso ao E22.pre"),
      travessiaRegistered ? undefined : "BLOQUEADO",
    );
    await shotPage(page, `wave-7-e22-travessia${suffix}.png`, false);

    await page.reload();
    await page.locator("[data-rfd-draggable-id]").first().waitFor({ state: "visible" });
    const { card: coldRecarregado } = await cardLocator(page, cases.FRIO!.titulo);
    const rangeRecarregada = await range(coldRecarregado);
    const colorRecarregada = await colorOfBorder(coldRecarregado);

    let rangeConvergiu = rangeRecarregada;
    for (let i = 0; i < 6 && rangeConvergiu === ""; i++) {
      await page.waitForTimeout(3000);
      rangeConvergiu = await range(coldRecarregado);
    }
    const isWindow = rangeRecarregada === "" && rangeConvergiu !== "";
    const stateObservavel = rangeConvergiu !== "";
    record(
      "E22.consistencia",
      "quando o estado É observável, as duas leituras concordam",
      stateObservavel && rangeRecarregada === rangeAfter && colorRecarregada === colorAfter,
      (stateObservavel
        ? ""
        : "INCONCLUSIVO — o estado não apareceu em NENHUMA das leituras, então concordar não " +
          "significa concordar sobre o estado. ") +
      `ao vivo: faixa "${rangeAfter}" · logo após recarregar: "${rangeRecarregada}" · ` +
        `depois de esperar até 18s: "${rangeConvergiu}" (borda ${colorRecarregada})` +
        (rangeRecarregada === rangeAfter
          ? ""
          : isWindow
            ? " — é JANELA: a classificação de risco vem de uma SEGUNDA consulta e, enquanto ela " +
              "não chega, o card AFIRMA que o negócio está saudável em vez de dizer que não sabe. " +
              "Desconhecido virando normal, que é a afirmação que este épico existe para impedir"
            : " — é PERMANENTE nesta janela de observação: a faixa não apareceu nem depois de 18s"),
      stateObservavel ? undefined : "INCONCLUSIVO",
    );

    record(
      "E27.naosei",
      "enquanto o risco é DESCONHECIDO, o card não afirma que está saudável",
      rangeRecarregada !== "" || !stateObservavel,
      rangeRecarregada === "" && stateObservavel
        ? `logo após recarregar a faixa está vazia e a borda "${colorRecarregada}" — o mesmo que um ` +
          `negócio em dia. O estado era ESFRIANDO (apareceu ${rangeConvergiu ? "depois" : "nunca"}), ` +
          `e no intervalo a tela afirmou saúde em vez de representar o desconhecido`
        : "o card distingue desconhecido de saudável",
    );

    await admin
      .from("crm_leads")
      .update({
        last_activity_at: new Date(Date.now() - RISK_COLD_HOURS * 4 * 3_600_000).toISOString(),
      } as never)
      .eq("id", cases.AMBOS!.leadId);
    await page.reload();
    await page.locator("[data-rfd-draggable-id]").first().waitFor({ state: "visible" });
    const { card: cardAmbos } = await cardLocator(page, cases.AMBOS!.titulo);
    const rangeOnlyCold = await range(cardAmbos);
    console.info(`[diag E24] card inteiro: "${((await cardAmbos.innerText()) ?? "").replace(/\s+/g, " ")}"`);
    const wouldDisplayCooling = /sem resposta/i.test(rangeOnlyCold);
    record(
      "E24.pre",
      "PERNA POSITIVA: este lead EXIBE esfriando quando não há proposta",
      wouldDisplayCooling,
      wouldDisplayCooling
        ? `a faixa mostra "${rangeOnlyCold}"`
        : `a faixa mostra "${rangeOnlyCold}" — sem o estado de esfriando visível, "mostra só ` +
          `Aguardando você" seria verdade por AUSÊNCIA e não por precedência`,
    );

    record(
      "E24",
      "CENÁRIO 24: esfriando + proposta pendente mostra SÓ Aguardando você",
      false,
      "a montar quando a proposta de reativação existir: exige next_action no mesmo lead " +
        "esfriando, e a asserção é a faixa mostrar a proposta E não mostrar o texto de esfriamento",
      "BLOQUEADO",
    );


    record(
      "E23",
      "CENÁRIO 23: aceitar reativação → agente envia → atividade → card volta ao normal",
      false,
      "a montar quando a reativação existir. Observáveis já escolhidos, e nenhum é texto: " +
        "contagem de atividades do lead (+1), coluna do card (andou) e a faixa deixando de " +
        "mostrar esfriamento — três independentes, porque o ciclo pode falhar em qualquer elo",
      "BLOQUEADO",
    );

    const { data: beforeClock } = await admin
      .from("crm_leads")
      .select("last_activity_at")
      .eq("id", cases.CICLO!.leadId)
      .single();
    await admin
      .from("crm_leads")
      .update({
        last_activity_at: new Date(Date.now() - RISK_COLD_HOURS * 4 * 3_600_000).toISOString(),
      } as never)
      .eq("id", cases.CICLO!.leadId);
    await admin.from("crm_lead_activities").insert({
      organization_id: ORG,
      lead_id: cases.CICLO!.leadId,
      source_module: "qa",
      type: "note",
      actor_kind: "system",
      reason: `${RUN} · faz de conta que esta atividade diz "este negócio esfriou"`,
      evidence: {},
      performed_at: new Date().toISOString(),
    } as never);
    const { data: afterClock } = await admin
      .from("crm_leads")
      .select("last_activity_at")
      .eq("id", cases.CICLO!.leadId)
      .single();
    const clockBefore = (beforeClock as { last_activity_at: string } | null)?.last_activity_at;
    const clockAfter = (afterClock as { last_activity_at: string } | null)?.last_activity_at;
    const hoursOfSilence = clockAfter
      ? (Date.now() - new Date(clockAfter).getTime()) / 3_600_000
      : -1;
    const continuesCold = hoursOfSilence >= RISK_COLD_HOURS;
    record(
      "E26.ciclo",
      "emitir a atividade do esfriamento NÃO ressuscita o relógio do silêncio",
      continuesCold,
      continuesCold
        ? `o lead seguiu com ${hoursOfSilence.toFixed(1)}h de silêncio depois da atividade`
        : `o relógio voltou para ${hoursOfSilence.toFixed(1)}h de silêncio — o lead estava frio ` +
          `há ${(RISK_COLD_HOURS * 4).toFixed(0)}h e a atividade o devolveu a "em dia" NO MESMO ` +
          `INSTANTE. O produtor do estado apaga o próprio estado, e o sintoma futuro seria "o ` +
          `esfriamento não gruda", mandando investigar o classificador em vez do GATILHO ` +
          `(trg_update_last_activity_at, AFTER INSERT sem cláusula WHEN)`,
    );
    void clockBefore;


    record(
      "E25.prazo",
      "proposta de reativação sem decisão VENCE e vira item de caixa",
      false,
      "a montar. O card parado COM UM BOTÃO EM CIMA simula atenção e adia a intervenção " +
        "humana — pior que não propor nada, porque parece que alguém está cuidando. " +
        "Observáveis: o item de caixa existe E o botão sumiu do card, medidos juntos; " +
        "um sozinho não distingue 'venceu' de 'nunca existiu'",
      "BLOQUEADO",
    );
  } finally {
    await browser.close();
    console.info(`[limpeza] ${await clean()} lead(s) de teste removidos`);
    if (close() > 0) process.exitCode = 1;
  }
}

main().catch(async (err) => {
  console.error("❌ Wave 7 falhou:", err);
  await clean().catch(() => null);
  process.exit(1);
});
