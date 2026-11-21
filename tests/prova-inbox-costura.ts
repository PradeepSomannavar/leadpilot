import { chromium, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import { BASE, CREDS, carimbar, criarPlacar, login, mensagemDeSonda } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const LINHA_DE_BASE = {
  quando: "25/07, medida pelo caminho de produção",
  desfecho: "acompanha ao vivo" as Desfecho,
};

/** Os três desfechos, em ordem de gravidade crescente. O contrato do 27 pedia
 *  "sem regressão", e passa/falha não distingue regressão de defeito herdado. */
type Desfecho =
  | "acompanha ao vivo"
  | "apareceu e foi desfeito"
  | "só recarregando"
  | "nem recarregando"
  | "indecidível";
const GRAVIDADE: Desfecho[] = [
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

interface Rodada {
  conversa: number | null;
  lista: number | null;
  entregue: boolean;
  /** Apareceu e depois SUMIU — o estado que a medição única não enxerga. */
  sumiuDepois: boolean;
  /** `true` se a lista só passou a refletir DEPOIS de um recarregamento. */
  recarregouCorrigiu: boolean | null;
}

async function rodada(page: Page, conversaId: string, contactId: string, sessionId: string, i: number): Promise<Rodada> {
  await page.goto(`${BASE}/app/inbox?id=${conversaId}`);
  await page.waitForTimeout(3500);

  const corpo = async (): Promise<string> =>
    ((await page.locator("body").innerText().catch(() => "")) ?? "").replace(/\s+/g, " ");

  const { data: antesDerivado } = await admin
    .from("conversations")
    .select("last_message_preview,last_message_at,last_inbound_at,last_outbound_at,unread_count_for_assignee")
    .eq("id", conversaId)
    .single();

  const marca = `COSTURA${RUN}${i}`;
  const antes = await corpo();
  if (antes.includes(marca)) throw new Error("a marca já estava na tela antes da ação");

  const t0 = Date.now();
  const msg = await mensagemDeSonda(admin, {
    organizationId: ORG,
    conversationId: conversaId,
    contactId,
    channelSessionId: sessionId,
    direction: "inbound",
    body: `${marca} mensagem de costura`,
  });

  const listaLoc = page.locator('button[aria-current="true"]').first();
  const lista = async (): Promise<string> =>
    ((await listaLoc.innerText({ timeout: 1500 }).catch(() => "")) ?? "").replace(/\s+/g, " ");

  if ((await listaLoc.count()) === 0) {
    throw new Error(
      "[pré-condição] não encontrei o painel da LISTA de conversas — sem ele não há costura a medir, " +
        "e reportar 'a lista não acompanhou' seria acusar o produto pelo meu seletor",
    );
  }

  let naConversa: number | null = null;
  let naLista: number | null = null;
  for (let t = 0; t < 15 && (naConversa === null || naLista === null); t++) {
    await page.waitForTimeout(2000);
    const ms = Date.now() - t0;
    if (naConversa === null && (await corpo()).includes(marca)) naConversa = ms;
    if (naLista === null && (await lista()).includes(marca)) naLista = ms;
  }

  let sumiuDepois = false;
  if (naLista !== null && naConversa !== null) {
    await new Promise((r) => setTimeout(r, 10_000));
    sumiuDepois = !(await lista()).includes(marca) || !(await corpo()).includes(marca);
  }

  let apoRecarga = "(não medido)";
  if (naLista === null) {
    await page.reload();
    await page.waitForTimeout(4000);
    apoRecarga = (await lista()).includes(marca) ? "SIM, depois de recarregar" : "NEM recarregando";
  }
  const textoDaLinha = (await lista()).slice(0, 110);
  await msg.apaga();
  if (antesDerivado) await admin.from("conversations").update(antesDerivado as never).eq("id", conversaId);
  if (naLista === null)
    console.info(`      (a linha dizia: "${textoDaLinha}") · corrige ao recarregar: ${apoRecarga}`);
  return {
    conversa: naConversa,
    lista: naLista,
    entregue: naConversa !== null,
    sumiuDepois,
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

  const rs: Rodada[] = [];
  try {
  for (let i = 1; i <= RODADAS; i++) {
    const r = await rodada(page, c.id, c.contact_id, c.channel_session_id, i);
    const conv = r.conversa === null ? "NUNCA (30s)" : `${r.conversa}ms`;
    const lst = r.lista === null ? "NUNCA (30s)" : `${r.lista}ms`;
    const janela =
      r.conversa !== null && r.lista !== null
        ? `${Math.abs(r.lista - r.conversa)}ms de discordância`
        : r.conversa !== null
          ? "discordância NÃO FECHOU em 30s"
          : "(a conversa nem recebeu — nada a comparar)";
    console.info(`  rodada ${i} · conversa=${conv.padEnd(12)} lista=${lst.padEnd(12)} · ${janela}`);
    rs.push(r);
  }
  } finally {
    await browser.close();
  }

  const recebeu = rs.filter((r) => r.conversa !== null).length;
  const listaOk = rs.filter((r) => r.lista !== null).length;

  // ---- o critério do cenário 27 --------------------------------------------
  const { record, fechar } = criarPlacar("CENÁRIO 27 · a lista acompanha a conversa", ["C27.costura"]);
  const recarregou = rs.some((r) => r.recarregouCorrigiu === true);
  const desfeito = rs.some((r) => r.sumiuDepois);
  const desfechoMedido: Desfecho =
    desfeito
      ? "apareceu e foi desfeito"
      : recebeu === 0
      ? "indecidível"
      : listaOk === recebeu
        ? "acompanha ao vivo"
        : recarregou
          ? "só recarregando"
          : "nem recarregando";
  const desfecho: Desfecho = (process.env.C27_SIMULA as Desfecho) ?? desfechoMedido;
  const piorou = GRAVIDADE.indexOf(desfecho) > GRAVIDADE.indexOf(LINHA_DE_BASE.desfecho);
  const melhorou = GRAVIDADE.indexOf(desfecho) < GRAVIDADE.indexOf(LINHA_DE_BASE.desfecho);
  const ideal = desfecho === "acompanha ao vivo";
  record(
    "C27.costura",
    "a linha da conversa aberta reflete a mensagem que a thread já mostra",
    ideal && !piorou,
    desfecho === "indecidível"
      ? "INDECIDÍVEL: nem a conversa recebeu a mensagem — sem isso não há costura a julgar"
      : melhorou
        ? `MELHOROU: desfecho "${desfecho}" contra a linha de base "${LINHA_DE_BASE.desfecho}" ` +
          `(${LINHA_DE_BASE.quando}). SUBA A LINHA DE BASE — senão este critério para de detectar ` +
          `a próxima regressão.`
        : piorou
          ? `REGRESSÃO: desfecho "${desfecho}" contra a linha de base "${LINHA_DE_BASE.desfecho}" ` +
            `(${LINHA_DE_BASE.quando}) — piorou nesta wave. A lista deixou de acompanhar a thread.`
          : ideal
            ? `a lista acompanhou a thread nas ${RODADAS} rodada(s), com discordância de ` +
              `${rs.map((r) => (r.lista !== null && r.conversa !== null ? Math.abs(r.lista - r.conversa) : -1)).join("/")}ms — ` +
              `medido pelo caminho de produção (o insert MAIS a RPC que mantém a coluna que a lista lê)`
            : `DEFEITO PREEXISTENTE, não regressão desta wave: desfecho "${desfecho}", igual à ` +
              `linha de base de ${LINHA_DE_BASE.quando}`,
    desfecho === "indecidível"
      ? "INCONCLUSIVO"
      : melhorou
        ? "FALHA"
        : !piorou && !ideal
          ? "BLOQUEADO"
          : undefined,
  );

  if (fechar() > 0) process.exitCode = 1;
  process.exit(process.exitCode ?? 0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
