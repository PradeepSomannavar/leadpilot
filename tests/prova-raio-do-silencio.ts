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
const PIPELINE_ALIVE = "48c02b4a-0ca1-4bca-8ef0-206b6d240d23";



const NOTICE =
  /(offline|sem conex|desconect|reconect|desatualiz|atualiz(ando|e a p)|tempo real|ao vivo|pausad|erro de conex|stale|parad)/i;

interface Surface {
  nome: string;
  abrir: (p: Page) => Promise<void>;
  gatilho: () => Promise<string>;
  desfazer: () => Promise<void>;
}

function isBoardOfData(bruto: string): boolean {
  try {
    const q: unknown = JSON.parse(bruto);
    return Array.isArray(q) && q[3] === "postgres_changes";
  } catch {
    return false;
  }
}

async function text(p: Page): Promise<string> {
  return ((await p.locator("body").innerText().catch(() => "")) ?? "").replace(/\s+/g, " ");
}

async function measure(sup: Surface, engolir: boolean): Promise<Record<string, string>> {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(60_000);

  let engolidos = 0;
  let passedOn = 0;
  let quadrosTotals = 0;
  await page.routeWebSocket(/realtime/i, (route) => {
    const server = route.connectToServer();
    route.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      const s = String(m);
      quadrosTotals++;
      if (isBoardOfData(s)) {
        if (engolir) {
          engolidos++;
          return;
        }
        passedOn++;
      }
      route.send(m);
    });
  });

  await login(page, "manager");
  await sup.abrir(page);
  await page.waitForTimeout(4000);

  const before = await text(page);
  const statusBefore = (await page.locator("[data-realtime-status]").first().getAttribute("data-realtime-status").catch(() => null)) ?? "(não exposto)";
  const brand = await sup.gatilho();

  let whenAppeared = -1;
  for (let t = 2; t <= 30; t += 2) {
    await page.waitForTimeout(2000);
    if ((await text(page)).includes(brand)) {
      whenAppeared = t;
      break;
    }
  }
  let recoveredInFocus = "não testado";
  if (whenAppeared < 0) {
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
    recoveredInFocus = (await text(page)).includes(brand) ? "SIM, ao voltar para a aba" : "não";
  }

  const after = await text(page);
  const statusAfter = (await page.locator("[data-realtime-status]").first().getAttribute("data-realtime-status").catch(() => null)) ?? "(não exposto)";
  const noticeNew = (after.match(NOTICE) ?? [])[0] ?? "";
  const noticeAlreadyEstava = NOTICE.test(before);

  await shotPage(page, `raio-${sup.nome}-${engolir ? "MORTO" : "controle"}.png`, false);
  await sup.desfazer();
  await browser.close();

  return {
    apareceu: whenAppeared > 0 ? `sim, em ~${whenAppeared}s` : "NÃO, em 30s",
    foco: recoveredInFocus,
    aviso: noticeNew && !noticeAlreadyEstava ? `"${noticeNew}"` : "NENHUM",
    status: statusBefore === statusAfter ? statusBefore : `${statusBefore}→${statusAfter}`,
    quadros:
      quadrosTotals === 0
        ? "PROXY FORA DO CAMINHO (0 quadros) — esta linha não mede nada"
        : engolir
          ? `${engolidos} engolido(s) de ${quadrosTotals}`
          : `${passedOn} repassado(s) de ${quadrosTotals}`,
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
    .eq("pipeline_id", PIPELINE_ALIVE)
    .order("id")
    .limit(1);
  const lead = (leads ?? [])[0] as { id: string; title: string };
  const { data: convs } = await admin
    .from("conversations")
    .select("id,channel_session_id,contact_id")
    .eq("organization_id", ORG)
    .order("id")
    .limit(1);
  const conversation = (convs ?? [])[0] as { id: string; channel_session_id: string; contact_id: string };


  let plantada: Awaited<ReturnType<typeof mensagemDeSonda>> | null = null;
  const surfaces: Surface[] = [
    {
      nome: "board",
      abrir: async (p) => {
        await p.goto(`${BASE}/app/pipelines/${PIPELINE_ALIVE}`);
      },
      gatilho: async () => {
        const brand = `RAIO${RUN}`;
        const { error } = await admin
          .from("crm_leads")
          .update({ title: `${lead.title} ${brand}` })
          .eq("id", lead.id);
        if (error) throw new Error(`gatilho board: ${error.message}`);
        return brand;
      },
      desfazer: async () => {
        await admin.from("crm_leads").update({ title: lead.title }).eq("id", lead.id);
      },
    },
    {
      nome: "dossie",
      abrir: async (p) => {
        await p.goto(`${BASE}/app/pipelines/${PIPELINE_ALIVE}`);
        await p.waitForTimeout(2500);
        await p.locator(`[data-rfd-draggable-id="${lead.id}"]`).first().click();
        await p.waitForTimeout(1500);
      },
      gatilho: async () => {
        const brand = `RAIO${RUN}`;
        const { error } = await admin.from("crm_lead_activities").insert({
          organization_id: ORG,
          lead_id: lead.id,
          source_module: "qa",
          type: "note",
          actor_kind: "system",
          reason: `nota do raio ${brand}`,
          evidence: {},
          performed_at: new Date().toISOString(),
        } as never);
        if (error) throw new Error(`gatilho dossiê: ${error.message}`);
        return brand;
      },
      desfazer: async () => {
        await admin.from("crm_lead_activities").delete().like("reason", `nota do raio RAIO${RUN}%`);
      },
    },
    {
      nome: "inbox",
      abrir: async (p) => {
        await p.goto(`${BASE}/app/inbox?id=${conversation.id}`);
        await p.waitForTimeout(2500);
      },
      gatilho: async () => {
        const brand = `RAIO${RUN}`;
        plantada = await mensagemDeSonda(admin, {
          organizationId: ORG,
          conversationId: conversation.id,
          contactId: conversation.contact_id,
          channelSessionId: conversation.channel_session_id,
          direction: "inbound",


          body: `${brand} mensagem do raio`,
        });
        return brand;
      },
      desfazer: async () => {
        await plantada?.apaga();
        plantada = null;
      },
    },
  ];

  const rows: string[] = [];
  const only = process.env.SUPERFICIE;
  const conditions: boolean[] =
    process.env.CONDICAO === "morta" ? [true] : process.env.CONDICAO === "viva" ? [false] : [false, true];
  const REPEAT = Number(process.env.REPETIR ?? "1");
  for (const sup of surfaces.filter((x) => !only || x.nome === only)) {
    for (const engolir of conditions) {
      for (let r = 0; r < REPEAT; r++) {
      const r = await measure(sup, engolir);
      const label = `${sup.nome.padEnd(7)} ${engolir ? "ENTREGA MORTA" : "controle vivo "}`;
      const row =
        `${label} · mudou sozinha: ${r.apareceu!.padEnd(14)} · volta ao focar: ${r.foco!.padEnd(24)} · avisa: ${r.aviso!.padEnd(8)} · ` +
        `status exposto: ${r.status} · ${r.quadros}`;
      console.info(`  ${row}`);
      rows.push(row);
      }
    }
  }

  console.info(`\n=== RAIO DO SILÊNCIO ===\n  ${rows.join("\n  ")}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
