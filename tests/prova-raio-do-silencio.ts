import { chromium, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import { BASE, CREDS, carimbar, login, mensagemDeSonda, shotPage } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const ORG = CREDS.org_id as string;
const RUN = randomUUID().slice(0, 6);
const PIPELINE_VIVO = "48c02b4a-0ca1-4bca-8ef0-206b6d240d23";

/** Vocabulário de degradação. Deliberadamente largo: o critério é "a tela diz
 *  ALGUMA coisa", não "a tela diz do meu jeito". */
const AVISO =
  /(offline|sem conex|desconect|reconect|desatualiz|atualiz(ando|e a p)|tempo real|ao vivo|pausad|erro de conex|stale|parad)/i;

interface Superficie {
  nome: string;
  abrir: (p: Page) => Promise<void>;
  gatilho: () => Promise<string>;
  desfazer: () => Promise<void>;
}

function ehQuadroDeDados(bruto: string): boolean {
  try {
    const q: unknown = JSON.parse(bruto);
    return Array.isArray(q) && q[3] === "postgres_changes";
  } catch {
    return false;
  }
}

async function texto(p: Page): Promise<string> {
  return ((await p.locator("body").innerText().catch(() => "")) ?? "").replace(/\s+/g, " ");
}

async function medir(sup: Superficie, engolir: boolean): Promise<Record<string, string>> {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(60_000);

  let engolidos = 0;
  let repassados = 0;
  let quadrosTotais = 0;
  await page.routeWebSocket(/realtime/i, (route) => {
    const servidor = route.connectToServer();
    route.onMessage((m) => servidor.send(m));
    servidor.onMessage((m) => {
      const s = String(m);
      quadrosTotais++;
      if (ehQuadroDeDados(s)) {
        if (engolir) {
          engolidos++;
          return;
        }
        repassados++;
      }
      route.send(m);
    });
  });

  await login(page, "manager");
  await sup.abrir(page);
  await page.waitForTimeout(4000);

  const antes = await texto(page);
  const statusAntes = (await page.locator("[data-realtime-status]").first().getAttribute("data-realtime-status").catch(() => null)) ?? "(não exposto)";
  const marca = await sup.gatilho();

  let quandoApareceu = -1;
  for (let t = 2; t <= 30; t += 2) {
    await page.waitForTimeout(2000);
    if ((await texto(page)).includes(marca)) {
      quandoApareceu = t;
      break;
    }
  }
  let recuperouNoFoco = "não testado";
  if (quandoApareceu < 0) {
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("blur"));
    });
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await page.waitForTimeout(6000);
    recuperouNoFoco = (await texto(page)).includes(marca) ? "SIM, ao voltar para a aba" : "não";
  }

  const depois = await texto(page);
  const statusDepois = (await page.locator("[data-realtime-status]").first().getAttribute("data-realtime-status").catch(() => null)) ?? "(não exposto)";
  const avisoNovo = (depois.match(AVISO) ?? [])[0] ?? "";
  const avisoJaEstava = AVISO.test(antes);

  await shotPage(page, `raio-${sup.nome}-${engolir ? "MORTO" : "controle"}.png`, false);
  await sup.desfazer();
  await browser.close();

  return {
    apareceu: quandoApareceu > 0 ? `sim, em ~${quandoApareceu}s` : "NÃO, em 30s",
    foco: recuperouNoFoco,
    aviso: avisoNovo && !avisoJaEstava ? `"${avisoNovo}"` : "NENHUM",
    status: statusAntes === statusDepois ? statusAntes : `${statusAntes}→${statusDepois}`,
    quadros:
      quadrosTotais === 0
        ? "PROXY FORA DO CAMINHO (0 quadros) — esta linha não mede nada"
        : engolir
          ? `${engolidos} engolido(s) de ${quadrosTotais}`
          : `${repassados} repassado(s) de ${quadrosTotais}`,
  };
}

async function main(): Promise<void> {
  carimbar([
    "tests/prova-raio-do-silencio.ts",
    "hooks/realtime/useRealtimeChannel.ts",
    "hooks/kanban/useBoard.ts",
    "hooks/leads/useLeadTimeline.ts",
    "hooks/inbox/useConversationsRealtime.ts",
    "hooks/inbox/useMessagesRealtime.ts",
  ]);

  const { data: leads } = await admin
    .from("crm_leads")
    .select("id,title")
    .eq("pipeline_id", PIPELINE_VIVO)
    .order("id")
    .limit(1);
  const lead = (leads ?? [])[0] as { id: string; title: string };
  const { data: convs } = await admin
    .from("conversations")
    .select("id,channel_session_id,contact_id")
    .eq("organization_id", ORG)
    .order("id")
    .limit(1);
  const conversa = (convs ?? [])[0] as { id: string; channel_session_id: string; contact_id: string };

  // O que a superfície de inbox plantou, para o `desfazer` apagar pelo ID.
  let plantada: Awaited<ReturnType<typeof mensagemDeSonda>> | null = null;
  const superficies: Superficie[] = [
    {
      nome: "board",
      abrir: async (p) => {
        await p.goto(`${BASE}/app/pipelines/${PIPELINE_VIVO}`);
      },
      gatilho: async () => {
        const marca = `RAIO${RUN}`;
        const { error } = await admin
          .from("crm_leads")
          .update({ title: `${lead.title} ${marca}` })
          .eq("id", lead.id);
        if (error) throw new Error(`gatilho board: ${error.message}`);
        return marca;
      },
      desfazer: async () => {
        await admin.from("crm_leads").update({ title: lead.title }).eq("id", lead.id);
      },
    },
    {
      nome: "dossie",
      abrir: async (p) => {
        await p.goto(`${BASE}/app/pipelines/${PIPELINE_VIVO}`);
        await p.waitForTimeout(2500);
        await p.locator(`[data-rfd-draggable-id="${lead.id}"]`).first().click();
        await p.waitForTimeout(1500);
      },
      gatilho: async () => {
        const marca = `RAIO${RUN}`;
        const { error } = await admin.from("crm_lead_activities").insert({
          organization_id: ORG,
          lead_id: lead.id,
          source_module: "qa",
          type: "note",
          actor_kind: "system",
          reason: `nota do raio ${marca}`,
          evidence: {},
          performed_at: new Date().toISOString(),
        } as never);
        if (error) throw new Error(`gatilho dossiê: ${error.message}`);
        return marca;
      },
      desfazer: async () => {
        await admin.from("crm_lead_activities").delete().like("reason", `nota do raio RAIO${RUN}%`);
      },
    },
    {
      nome: "inbox",
      abrir: async (p) => {
        await p.goto(`${BASE}/app/inbox?id=${conversa.id}`);
        await p.waitForTimeout(2500);
      },
      gatilho: async () => {
        const marca = `RAIO${RUN}`;
        plantada = await mensagemDeSonda(admin, {
          organizationId: ORG,
          conversationId: conversa.id,
          contactId: conversa.contact_id,
          channelSessionId: conversa.channel_session_id,
          direction: "inbound",
          // A marca no COMEÇO: a lista mostra prévia truncada, e marca no fim
          // seria cortada pela apresentação — falso vermelho por forma.
          body: `${marca} mensagem do raio`,
        });
        return marca;
      },
      desfazer: async () => {
        await plantada?.apaga();
        plantada = null;
      },
    },
  ];

  const linhas: string[] = [];
  const so = process.env.SUPERFICIE;
  const condicoes: boolean[] =
    process.env.CONDICAO === "morta" ? [true] : process.env.CONDICAO === "viva" ? [false] : [false, true];
  const REPETIR = Number(process.env.REPETIR ?? "1");
  for (const sup of superficies.filter((x) => !so || x.nome === so)) {
    for (const engolir of condicoes) {
      for (let r = 0; r < REPETIR; r++) {
      const r = await medir(sup, engolir);
      const rotulo = `${sup.nome.padEnd(7)} ${engolir ? "ENTREGA MORTA" : "controle vivo "}`;
      const linha =
        `${rotulo} · mudou sozinha: ${r.apareceu!.padEnd(14)} · volta ao focar: ${r.foco!.padEnd(24)} · avisa: ${r.aviso!.padEnd(8)} · ` +
        `status exposto: ${r.status} · ${r.quadros}`;
      console.info(`  ${linha}`);
      linhas.push(linha);
      }
    }
  }

  console.info(`\n=== RAIO DO SILÊNCIO ===\n  ${linhas.join("\n  ")}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
