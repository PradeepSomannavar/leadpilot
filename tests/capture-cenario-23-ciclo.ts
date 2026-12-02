import { chromium, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { BASE, CARD_ATTR, CREDS, carimbar, criarPlacar, login } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const ORG = CREDS.org_id as string;
const PIPE = (CREDS.crm_vivo as { pipeline_id: string }).pipeline_id;
const OWNER = (CREDS.users as Record<string, { id: string }>).manager!.id;
const RUN = randomUUID().slice(0, 6);
const TITULO = `QA-C23 ${RUN}`;
const VIDEO_DIR = path.join(process.cwd(), "evidence", "video-c23");

async function query<T>(label: string, p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T | null> {
  const { data, error } = await p;
  if (error) throw new Error(`[consulta ${label}] ${error.message}`);
  return data;
}

async function pastDoRisk(): Promise<number> {
  const secret = env.INTERNAL_CRON_SECRET ?? env.INTERNAL_SECRET;
  const r = await fetch(`${BASE}/api/v1/cron/risk-watcher`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}` },
  });
  return r.status;
}

async function main(): Promise<void> {
  carimbar([
    "tests/capture-cenario-23-ciclo.ts",
    "components/kanban/ReactivationSlot.tsx",
    "app/api/v1/leads/[id]/reactivation/route.ts",
    "lib/leads/reactivation.ts",
    "lib/leads/risk-worker.ts",
  ]);

  const { record, fechar: close } = criarPlacar("CENÁRIO 23 · o ciclo", [
    "E1.esfria",
    "E2.propoe-com-prazo",
    "E3.humano-aceita",
    "E4.agente-envia",
    "E5.atividade-registrada",
    "E6.estado-volta",
    "E7.card-anda",
  ]);


  const { data: stages } = await admin
    .from("crm_stages")
    .select("id")
    .eq("pipeline_id", PIPE)
    .order("position")
    .limit(1);
  const stageId = ((stages ?? [])[0] as { id: string }).id;
  const { data: contacts } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", ORG)
    .order("id")
    .limit(1);
  const contactId = ((contacts ?? [])[0] as { id: string }).id;

  const stopped = new Date(Date.now() - 45 * 24 * 3_600_000).toISOString();
  const { data: created, error: errorLead } = await admin
    .from("crm_leads")
    .insert({
      organization_id: ORG,
      pipeline_id: PIPE,
      stage_id: stageId,
      contact_id: contactId,
      title: TITULO,
      owner_user_id: OWNER,
      owner_kind: "user",
      status: "open",
      position_in_stage: 500,
      last_activity_at: stopped,
    } as never)
    .select("id")
    .single();
  if (errorLead || !created) throw new Error(`criar lead: ${errorLead?.message}`);
  const leadId = (created as { id: string }).id;
  console.info(`[caso] ${TITULO} · lead ${leadId.slice(0, 8)} · parado desde ${stopped.slice(0, 10)}`);

  fs.mkdirSync(VIDEO_DIR, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: VIDEO_DIR, size: { width: 1440, height: 900 } },
  });
  const page: Page = await ctx.newPage();
  page.setDefaultTimeout(60_000);

  const card = () => page.locator(`[${CARD_ATTR}="${leadId}"]`).first();
  const textCard = async (): Promise<string> =>
    ((await card().innerText().catch(() => "")) ?? "").replace(/\s+/g, " ");

  try {
    await login(page, "manager");
    await page.goto(`${BASE}/app/pipelines/${PIPE}`);
    await page.waitForTimeout(2500);


    const status = await pastDoRisk();
    await page.reload();
    await page.waitForTimeout(2500);
    const { data: cooled } = await admin
      .from("crm_lead_activities")
      .select("type,reason")
      .eq("lead_id", leadId)
      .eq("type", "lead_cooled");
    const rowsFrias = ((cooled ?? []) as unknown[]).length;
    record(
      "E1.esfria",
      "o negócio parado é reconhecido como esfriado, pela passada do produto",
      rowsFrias > 0,
      status !== 200
        ? `INCONCLUSIVO: a passada do risco respondeu ${status} — sem ela rodar, "não esfriou" ` +
          `não distingue produto de ambiente`
        : rowsFrias > 0
          ? `a passada registrou ${rowsFrias} linha(s) de esfriamento na timeline`
          : `a passada rodou (200) e o negócio parado há 45 dias NÃO foi marcado como esfriado`,
      status !== 200 ? "INCONCLUSIVO" : undefined,
    );


    const txt2 = await textCard();
    const offered = /retomar contato/i.test(txt2);
    const showsDeadline = /·\s*(vencendo|\d+\s*(min|h|d))\b/i.test(txt2);
    record(
      "E2.propoe-com-prazo",
      "o card oferece retomar E mostra quanto tempo resta",
      offered && showsDeadline,
      !offered
        ? `o card não oferece retomada — texto: "${txt2.slice(0, 120)}"`
        : showsDeadline
          ? `oferta e prazo na mesma faixa: "${txt2.slice(0, 120)}"`
          : `oferece retomar SEM dizer quanto resta: "${txt2.slice(0, 120)}"`,
    );


    const button = card().getByRole("button", { name: /retomar/i }).first();
    const hasButton = (await button.count()) > 0;
    if (hasButton) {
      await button.click();
      await page.waitForTimeout(3000);
    }
    const proposal = await query<{ status: string }[]>(
      "proposta",
      admin
        .from("crm_lead_reactivations")
        .select("status")
        .eq("lead_id", leadId)
        .order("proposed_at", { ascending: false })
        .limit(1),
    );
    const stateProposal = (proposal ?? [])[0]?.status ?? "(nenhuma)";
    record(
      "E3.humano-aceita",
      "o clique do humano vira decisão registrada no servidor",
      stateProposal === "accepted",
      !hasButton
        ? "BLOQUEADO: não havia botão para clicar — o elo anterior não entregou a oferta"
        : `a proposta ficou "${stateProposal}" (esperado accepted)`,
      !hasButton ? "BLOQUEADO" : undefined,
    );

    await new Promise((r) => setTimeout(r, 5000));
    const jobs = await query<{ enabled: boolean; payload?: { source?: string } }[]>(
      "cron_jobs",
      admin
        .from("cron_jobs")
        .select("id,job_kind,next_run_at,enabled,payload")
        .eq("organization_id", ORG)
        .eq("contact_id", contactId)
        .eq("job_kind", "followup_turn")
        .order("next_run_at", { ascending: false })
        .limit(1),
    );
    const job = (jobs ?? [])[0];
    const comprometeu = job?.payload?.source === "reactivation";
    const continuesEnabled = job?.enabled === true;
    record(
      "E4.agente-envia",
      "o aceite vira envio do agente",
      false,
      `BLOQUEADO: não há worker consumindo cron_jobs neste ambiente (4 followup_turn já vencidos ` +
        `na fila, de aceites anteriores). Subir um consumiria fila de outra sessão. O que dá para ` +
        `provar é o COMPROMISSO: ${
          !comprometeu
            ? "NENHUMA linha de envio foi criada — nem o compromisso existe"
            : continuesEnabled
              ? "a linha de envio foi criada com source=reactivation e CONTINUA habilitada 5s depois"
              : "a linha de envio foi criada com source=reactivation e JÁ ESTAVA DESABILITADA 5s " +
                "depois — o compromisso nasceu e foi desligado, o que nenhum critério que lê no " +
                "instante zero enxergaria"
        }. ` +
        `Compromisso não é envio, e chamar isto de verde seria dar por entregue o único elo que ` +
        `fala com o cliente.`,
      "BLOQUEADO",
    );


    await card().click();
    await page.waitForTimeout(2000);
    const panel = page.locator('[role="dialog"], [data-state="open"]').last();
    const txtPanel = ((await panel.innerText().catch(() => "")) ?? "").replace(/\s+/g, " ");
    const { data: ativs } = await admin
      .from("crm_lead_activities")
      .select("type")
      .eq("lead_id", leadId)
      .eq("type", "reactivation_accepted");
    const registered = ((ativs ?? []) as unknown[]).length > 0;


    const appearsInTimeline = /retomad|reativa|retomar/i.test(txtPanel);
    record(
      "E5.atividade-registrada",
      "a decisão vira linha na timeline do negócio, visível",
      registered && appearsInTimeline,
      !registered
        ? "nenhuma atividade de retomada foi gravada"
        : appearsInTimeline
          ? "a decisão está gravada E aparece no dossiê"
          : `gravada no banco mas AUSENTE do dossiê — painel: "${txtPanel.slice(0, 140)}"`,
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1200);


    const status2 = await pastDoRisk();
    await page.reload();
    await page.waitForTimeout(2500);
    const state = await query<{ bucket: string }[]>(
      "estado de risco",
      admin.from("crm_lead_risk_states").select("bucket").eq("lead_id", leadId).limit(1),
    );
    const bucket = (state ?? [])[0]?.bucket ?? "(sem estado)";
    const leadNow = await query<{ last_activity_at: string | null }[]>(
      "última atividade",
      admin.from("crm_leads").select("last_activity_at").eq("id", leadId).limit(1),
    );
    const last = (leadNow ?? [])[0]?.last_activity_at ?? "(nula)";
    const shifts = await query<{ id: string }[]>(
      "turno do agente",
      admin.from("crm_lead_activities").select("id").eq("lead_id", leadId).eq("type", "ai_turn"),
    );
    const houveSend = (shifts ?? []).length > 0;
    record(
      "E6.estado-volta",
      "depois da retomada, a passada seguinte tira o negócio do risco",
      bucket === "em_dia",
      status2 !== 200
        ? `INCONCLUSIVO: a segunda passada respondeu ${status2}`
        : !houveSend
          ? `BLOQUEADO pelo mesmo elo do E4: o estado só volta quando o negócio recebe MOVIMENTO, e ` +
            `a lista positiva do gatilho não inclui reactivation_accepted — inclui ai_turn, que é o ` +
            `turno do agente. Sem worker não houve envio, sem envio não há ai_turn, e sem ai_turn a ` +
            `última atividade continua em ${String(last).slice(0, 10)} e o bucket em "${bucket}". ` +
            `Aceitar é AUTORIZAR; quem quebra o silêncio é o envio.`
          : `houve turno do agente e ainda assim o estado é "${bucket}" (esperado em_dia) · última ` +
            `atividade: ${last}`,
      status2 !== 200 ? "INCONCLUSIVO" : !houveSend ? "BLOQUEADO" : undefined,
    );


    const txt7 = await textCard();
    const stillOffers = /retomar contato/i.test(txt7);
    record(
      "E7.card-anda",
      "o card deixa de pedir decisão e volta ao normal (leitura declarada de 'anda')",
      !stillOffers,
      stillOffers
        ? `o card ainda oferece retomada depois de decidida: "${txt7.slice(0, 120)}"`
        : `a faixa de decisão saiu do card: "${txt7.slice(0, 120)}"`,
    );
  } finally {
    await ctx.close();
    await browser.close();
    const recorded = fs.readdirSync(VIDEO_DIR).filter((f) => f.endsWith(".webm")).sort().pop();
    if (recorded) {
      const destination = path.join(VIDEO_DIR, `cenario-23-ciclo-${RUN}.webm`);
      fs.renameSync(path.join(VIDEO_DIR, recorded), destination);
      console.info(`[vídeo] ${path.relative(process.cwd(), destination)}`);
    }
    await admin.from("crm_lead_activities").delete().eq("lead_id", leadId);
    await admin.from("crm_lead_reactivations").delete().eq("lead_id", leadId);
    await admin.from("crm_lead_risk_states").delete().eq("lead_id", leadId);
    await admin.from("crm_leads").delete().eq("id", leadId);
    console.info(`[limpeza] caso ${TITULO} removido`);
    if (close() > 0) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("❌ cenário 23 falhou:", err);
  process.exit(1);
});
