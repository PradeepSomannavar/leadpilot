
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { CARD_ATTR, CREDS, carimbar, escolherAlvo, gotoBoard, login } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});


function claims(jwt: string | undefined): { role?: string; sub?: string; exp?: number } | null {
  if (!jwt) return null;
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64").toString());
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  carimbar([
    "tests/prova-canal-board.ts",
    "hooks/realtime/useRealtimeChannel.ts",
    "hooks/kanban/useBoard.ts",
    "app/api/v1/auth/realtime-token/route.ts",
  ]);

  const browser = await chromium.launch();
  const page = await browser
    .newContext({ viewport: { width: 1440, height: 900 } })
    .then((c) => c.newPage());
  page.setDefaultTimeout(60_000);


  let tokenStatus = 0;
  let tokenMs = -1;
  let tokenBody = "";
  const start: Record<string, number> = {};
  page.on("request", (r) => {
    if (r.url().includes("realtime-token")) start[r.url()] = Date.now();
  });
  page.on("response", async (r) => {
    if (!r.url().includes("realtime-token")) return;
    tokenStatus = r.status();
    tokenMs = Date.now() - (start[r.url()] ?? Date.now());
    tokenBody = await r.text().catch(() => "");
  });


  const joins: { canal: string; comToken: boolean; claims: ReturnType<typeof claims> }[] = [];
  const replies: string[] = [];
  let quadrosOfChange = 0;
  page.on("websocket", (ws) => {
    if (!ws.url().includes("supabase")) return;
    ws.on("framesent", (f) => {
      const s = String(f.payload);
      if (!/phx_join/.test(s)) return;
      const channel = (s.match(/realtime:([^"]+)/) ?? [])[1] ?? "?";
      const tok = (s.match(/"access_token":"([^"]+)"/) ?? [])[1];
      joins.push({ canal: channel.slice(0, 50), comToken: Boolean(tok), claims: claims(tok) });
      if (/kanban/i.test(channel)) {
        console.info(`\n[join do kanban] ${s.slice(0, 700)}`);
      }
    });
    ws.on("framereceived", (f) => {
      const s = String(f.payload);
      if (/"postgres_changes"/.test(s) && /"type"\s*:\s*"(INSERT|UPDATE|DELETE)"/.test(s)) {
        quadrosOfChange++;
        const id = (s.match(/"id":\s*"([0-9a-f-]{36})"/) ?? [])[1] ?? "?";
        const stage = (s.match(/"stage_id":\s*"([0-9a-f-]{36})"/) ?? [])[1] ?? "?";
        console.info(`  [quadro] UPDATE lead=${id.slice(0, 8)} stage=${stage.slice(0, 8)}`);
      }
      if (/phx_reply/.test(s) && /"status":"(ok|error)"/.test(s)) replies.push(s.slice(0, 160));
      if (/kanban/i.test(s) && /phx_reply|system|error/.test(s)) {
        console.info(`[resposta ao kanban] ${s.slice(0, 500)}`);
      }
    });
  });

  await login(page, "manager");
  await gotoBoard(page);
  await page.waitForTimeout(4000);

  const c = claims(((JSON.parse(tokenBody || "{}") as { data?: { access_token?: string } }).data ?? {}).access_token);
  const now = Math.floor(Date.now() / 1000);

  console.info("\n=== ELO 1 — o endpoint do token ===");
  console.info(`  status=${tokenStatus} · ${tokenMs}ms (o hook desiste em 1500ms e segue ANÔNIMO)`);
  console.info("\n=== ELO 2 — o token VALE? (200 não é 'token bom') ===");
  console.info(
    c
      ? `  role=${c.role} · sub=${c.sub?.slice(0, 8) ?? "(nenhum)"} · expira em ${(c.exp ?? 0) - now}s`
      : "  (nenhum token no corpo da resposta)",
  );

  const statusInScreen = await page
    .locator("[data-realtime-status]")
    .first()
    .getAttribute("data-realtime-status")
    .catch(() => null);

  console.info("\n=== ELO 3 — os joins do socket ===");
  console.info(`  a TELA declara: data-realtime-status=${statusInScreen ?? "(atributo ausente)"}`);
  for (const j of joins) {
    console.info(
      `  ${j.comToken ? "COM token" : "SEM token"} ${j.canal}` +
        (j.claims ? ` (role=${j.claims.role} sub=${j.claims.sub?.slice(0, 8) ?? "-"})` : ""),
    );
  }
  if (joins.length === 0) console.info("  (nenhum join — o socket não abriu)");
  for (const r of replies.slice(0, 3)) console.info(`  resposta: ${r}`);

  const { data: leads } = await admin
    .from("crm_leads")
    .select("id,title,stage_id")
    .eq("organization_id", CREDS.org_id)
    .eq("pipeline_id", (CREDS.crm_vivo as { pipeline_id: string }).pipeline_id)
    .eq("status", "open")
    .order("id")
    .limit(1);
  const target = escolherAlvo(
    (leads ?? []) as { id: string; title: string; stage_id: string }[],
    (l) => l.id,
    "lead do board para o gatilho",
  );
  const { data: stages } = await admin
    .from("crm_stages")
    .select("id")
    .eq("pipeline_id", (CREDS.crm_vivo as { pipeline_id: string }).pipeline_id)
    .order("id");
  const destination = ((stages ?? []) as { id: string }[]).find((e) => e.id !== target.stage_id);
  const other = destination ? { stage_id: destination.id } : undefined;
  if (!other) {
    console.info("\n[elo 4] sem lead aberto ou sem segundo estágio no pipeline — não dá para disparar");
  } else {
    const before = quadrosOfChange;
    const cardsBefore = await page.locator(`[${CARD_ATTR}]`).count();
    await admin.from("crm_leads").update({ stage_id: other.stage_id } as never).eq("id", target.id);
    await page.waitForTimeout(8000);
    console.info("\n=== ELO 4 — a entrega ===");
    console.info(`  quadros de mudança após o UPDATE: ${quadrosOfChange - before}`);
    console.info(`  cards na tela: ${cardsBefore} → ${await page.locator(`[${CARD_ATTR}]`).count()}`);


    const columnAfter = await page.evaluate((id: string) => {
      const card = document.querySelector(`[data-rfd-draggable-id="${id}"]`);
      const col = card?.closest("[data-rfd-droppable-id]");
      return col?.getAttribute("data-rfd-droppable-id") ?? "(card não encontrado)";
    }, target.id);
    console.info(`  coluna do alvo na TELA depois do UPDATE: ${columnAfter.slice(0, 8)}`);
    console.info(`  esperado (o novo stage_id): ${other.stage_id.slice(0, 8)}`);
    console.info(
      columnAfter === other.stage_id
        ? "  ==> o card ANDOU: quadro chegou E a UI aplicou"
        : "  ==> o card NÃO andou: se o quadro chegou, o defeito está em quem APLICA a mudança",
    );
    await admin.from("crm_leads").update({ stage_id: target.stage_id } as never).eq("id", target.id);
    console.info(`  [restaurado] "${target.title.slice(0, 40)}" voltou ao estágio original`);
  }

  await browser.close();

  const boardJoin = joins.find((j) => /board|lead|kanban|pipeline/i.test(j.canal));
  console.info("\n=== VEREDITO POR ELO ===");
  console.info(`  1. endpoint do token .... ${tokenStatus === 200 ? `ok (${tokenMs}ms)` : `FALHA (${tokenStatus})`}`);
  console.info(`  2. token válido ......... ${c?.role === "authenticated" && (c.exp ?? 0) > now ? "ok" : "FALHA"}`);
  console.info(
    `  3. join com identidade .. ${boardJoin ? (boardJoin.comToken ? `ok (role=${boardJoin.claims?.role})` : "FALHA — canal ANÔNIMO") : "não achei o canal do board"}`,
  );
  console.info(
    `  3.5 status na tela ...... ${statusInScreen ?? "(ausente)"} — "subscribed" sozinho NÃO prova autenticado`,
  );
  console.info(`  4. entrega .............. ${quadrosOfChange > 0 ? "ok" : "FALHA — zero quadros"}`);
}

main().catch((err) => {
  console.error("❌ prova do canal do board falhou:", err);
  process.exit(1);
});
