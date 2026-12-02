import { chromium, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import { BASE, CREDS, carimbar, criarPlacar, login, mensagemDeSonda } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const ROW_OF_BASE = {
  quando: "25/07, medida pelo caminho de produção",
  desfecho: "acompanha ao vivo" as Outcome,
};



type Outcome =
  | "acompanha ao vivo"
  | "apareceu e foi desfeito"
  | "só recarregando"
  | "nem recarregando"
  | "indecidível";
const SEVERITY: Outcome[] = [
  "acompanha ao vivo",
  "apareceu e foi desfeito",
  "só recarregando",
  "nem recarregando",
  "indecidível",
];

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const ORG = CREDS.org_id as string;
const RUN = randomUUID().slice(0, 6);

interface Round {
  conversa: number | null;
  lista: number | null;
  entregue: boolean;

  sumiuDepois: boolean;

  recarregouCorrigiu: boolean | null;
}

async function round(page: Page, conversationId: string, contactId: string, sessionId: string, i: number): Promise<Round> {
  await page.goto(`${BASE}/app/inbox?id=${conversationId}`);
  await page.waitForTimeout(3500);

  const body = async (): Promise<string> =>
    ((await page.locator("body").innerText().catch(() => "")) ?? "").replace(/\s+/g, " ");

  const { data: beforeDerivado } = await admin
    .from("conversations")
    .select("last_message_preview,last_message_at,last_inbound_at,last_outbound_at,unread_count_for_assignee")
    .eq("id", conversationId)
    .single();

  const brand = `COSTURA${RUN}${i}`;
  const before = await body();
  if (before.includes(brand)) throw new Error("a marca já estava na tela antes da ação");

  const t0 = Date.now();
  const msg = await mensagemDeSonda(admin, {
    organizationId: ORG,
    conversationId: conversationId,
    contactId,
    channelSessionId: sessionId,
    direction: "inbound",
    body: `${brand} mensagem de costura`,
  });

  const listLoc = page.locator('button[aria-current="true"]').first();
  const list = async (): Promise<string> =>
    ((await listLoc.innerText({ timeout: 1500 }).catch(() => "")) ?? "").replace(/\s+/g, " ");

  if ((await listLoc.count()) === 0) {
    throw new Error(
      "[pré-condição] não encontrei o painel da LISTA de conversas — sem ele não há costura a medir, " +
        "e reportar 'a lista não acompanhou' seria acusar o produto pelo meu seletor",
    );
  }

  let inConversation: number | null = null;
  let inList: number | null = null;
  for (let t = 0; t < 15 && (inConversation === null || inList === null); t++) {
    await page.waitForTimeout(2000);
    const ms = Date.now() - t0;
    if (inConversation === null && (await body()).includes(brand)) inConversation = ms;
    if (inList === null && (await list()).includes(brand)) inList = ms;
  }

  let vanishedAfter = false;
  if (inList !== null && inConversation !== null) {
    await new Promise((r) => setTimeout(r, 10_000));
    vanishedAfter = !(await list()).includes(brand) || !(await body()).includes(brand);
  }

  let apoRecarga = "(não medido)";
  if (inList === null) {
    await page.reload();
    await page.waitForTimeout(4000);
    apoRecarga = (await list()).includes(brand) ? "SIM, depois de recarregar" : "NEM recarregando";
  }
  const textOfRow = (await list()).slice(0, 110);
  await msg.apaga();
  if (beforeDerivado) await admin.from("conversations").update(beforeDerivado as never).eq("id", conversationId);
  if (inList === null)
    console.info(`      (a linha dizia: "${textOfRow}") · corrige ao recarregar: ${apoRecarga}`);
  return {
    conversa: inConversation,
    lista: inList,
    entregue: inConversation !== null,
    sumiuDepois: vanishedAfter,
    recarregouCorrigiu: apoRecarga === "(não medido)" ? null : apoRecarga.startsWith("SIM"),
  };
}

async function main(): Promise<void> {
  carimbar([
    "tests/prova-inbox-costura.ts",
    "hooks/inbox/useMessagesRealtime.ts",
    "hooks/inbox/useConversationsRealtime.ts",
  ]);
  const RODADAS = Number(process.env.RODADAS ?? "4");

  const { data: convs } = await admin
    .from("conversations")
    .select("id,contact_id,channel_session_id")
    .eq("organization_id", ORG)
    .order("id")
    .limit(1);
  const c = (convs ?? [])[0] as { id: string; contact_id: string; channel_session_id: string };

  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(60_000);
  await login(page, "manager");

  const rs: Round[] = [];
  try {
  for (let i = 1; i <= RODADAS; i++) {
    const r = await round(page, c.id, c.contact_id, c.channel_session_id, i);
    const conv = r.conversa === null ? "NUNCA (30s)" : `${r.conversa}ms`;
    const lst = r.lista === null ? "NUNCA (30s)" : `${r.lista}ms`;
    const window =
      r.conversa !== null && r.lista !== null
        ? `${Math.abs(r.lista - r.conversa)}ms de discordância`
        : r.conversa !== null
          ? "discordância NÃO FECHOU em 30s"
          : "(a conversa nem recebeu — nada a comparar)";
    console.info(`  rodada ${i} · conversa=${conv.padEnd(12)} lista=${lst.padEnd(12)} · ${window}`);
    rs.push(r);
  }
  } finally {
    await browser.close();
  }

  const received = rs.filter((r) => r.conversa !== null).length;
  const listOk = rs.filter((r) => r.lista !== null).length;


  const { record, fechar: close } = criarPlacar("CENÁRIO 27 · a lista acompanha a conversa", ["C27.costura"]);
  const recarregou = rs.some((r) => r.recarregouCorrigiu === true);
  const undone = rs.some((r) => r.sumiuDepois);
  const outcomeMeasured: Outcome =
    undone
      ? "apareceu e foi desfeito"
      : received === 0
      ? "indecidível"
      : listOk === received
        ? "acompanha ao vivo"
        : recarregou
          ? "só recarregando"
          : "nem recarregando";
  const outcome: Outcome = (process.env.C27_SIMULA as Outcome) ?? outcomeMeasured;
  const piorou = SEVERITY.indexOf(outcome) > SEVERITY.indexOf(ROW_OF_BASE.desfecho);
  const improved = SEVERITY.indexOf(outcome) < SEVERITY.indexOf(ROW_OF_BASE.desfecho);
  const ideal = outcome === "acompanha ao vivo";
  record(
    "C27.costura",
    "a linha da conversa aberta reflete a mensagem que a thread já mostra",
    ideal && !piorou,
    outcome === "indecidível"
      ? "INDECIDÍVEL: nem a conversa recebeu a mensagem — sem isso não há costura a julgar"
      : improved
        ? `MELHOROU: desfecho "${outcome}" contra a linha de base "${ROW_OF_BASE.desfecho}" ` +
          `(${ROW_OF_BASE.quando}). SUBA A LINHA DE BASE — senão este critério para de detectar ` +
          `a próxima regressão.`
        : piorou
          ? `REGRESSÃO: desfecho "${outcome}" contra a linha de base "${ROW_OF_BASE.desfecho}" ` +
            `(${ROW_OF_BASE.quando}) — piorou nesta wave. A lista deixou de acompanhar a thread.`
          : ideal
            ? `a lista acompanhou a thread nas ${RODADAS} rodada(s), com discordância de ` +
              `${rs.map((r) => (r.lista !== null && r.conversa !== null ? Math.abs(r.lista - r.conversa) : -1)).join("/")}ms — ` +
              `medido pelo caminho de produção (o insert MAIS a RPC que mantém a coluna que a lista lê)`
            : `DEFEITO PREEXISTENTE, não regressão desta wave: desfecho "${outcome}", igual à ` +
              `linha de base de ${ROW_OF_BASE.quando}`,
    outcome === "indecidível"
      ? "INCONCLUSIVO"
      : improved
        ? "FALHA"
        : !piorou && !ideal
          ? "BLOQUEADO"
          : undefined,
  );

  if (close() > 0) process.exitCode = 1;
  process.exit(process.exitCode ?? 0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
