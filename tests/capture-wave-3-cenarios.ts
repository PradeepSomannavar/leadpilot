
import { chromium, type Page } from "@playwright/test";
import * as fs from "node:fs";

import { createClient } from "@supabase/supabase-js";

import { createHash, randomUUID } from "node:crypto";
import pg from "pg";

import { emitVetoActivity } from "@/lib/leads/veto-activity";

import { BASE, CARD_ATTR, CREDS, EVIDENCE, carimbar, gotoBoard, login, loginAs, shotPage } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";


const hashCrop = (b: Buffer): string => createHash("sha1").update(b).digest("hex").slice(0, 12);

const envVars = carregarEnvLocal();
const admin = createClient(envVars.NEXT_PUBLIC_SUPABASE_URL!, envVars.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const TARGET = "Marina Costa — clareamento";

type State = "PASS" | "FALHA" | "BLOQUEADO";
const results: { n: string; nome: string; estado: State; detalhe: string }[] = [];
function record(n: string, name: string, ok: boolean, detail: string, state?: State): void {
  const e: State = state ?? (ok ? "PASS" : "FALHA");
  results.push({ n, nome: name, estado: e, detalhe: detail });
  console.info(`${e.padEnd(9)} [cenário ${n}] ${name} — ${detail}`);
}

async function evaluateSurface(
  page: Page,
  selector: string,
): Promise<{
  texto: string;
  temMotivoHumano: boolean;
  uuidsVisiveis: string[];
  temRotuloCru: boolean;

  blocosColapsados: number;
  atorDistinguivel: boolean;
}> {
  const dataLocal = await page.evaluate((sel: string) => {
    const candidates = Array.from(document.querySelectorAll(sel)) as HTMLElement[];
    const root = candidates.find((x) => x.offsetParent !== null) ?? candidates[0] ?? document.body;
    const text = root.innerText ?? "";


    const filled = root.querySelectorAll("[class*='bg-accent-soft']").length;
    const withAnel = root.querySelectorAll("[class*='ring-'][class*='border-accent']").length;
    return { texto: text, preenchidos: filled, comAnel: withAnel };
  }, selector);

  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
  return {
    texto: dataLocal.texto.replace(/\s+/g, " "),
    temMotivoHumano: /Movido de .+ para .+/i.test(dataLocal.texto),
    uuidsVisiveis: [...new Set(dataLocal.texto.match(uuid) ?? [])],
    blocosColapsados: (dataLocal.texto.match(/·\s*\d+\s+(ações|eventos|atividades)/gi) ?? []).length,
    temRotuloCru: /\b(stage_changed|ai_turn|note|lead_created)\b/.test(dataLocal.texto),
    atorDistinguivel: dataLocal.preenchidos > 0 || dataLocal.comAnel > 0,
  };
}

async function armCounterOfPulsos(page: Page, titulo: string): Promise<void> {
  await page.evaluate(
    ({ attr, alvo: target }: { attr: string; alvo: string }) => {
      (window as unknown as { __pulsos: number }).__pulsos = 0;
      document.addEventListener(
        "animationstart",
        (ev: Event) => {
          const targetEv = ev.target as Element | null;
          const card = targetEv?.closest?.(`[${attr}]`);
          if (card && (card.textContent ?? "").includes(target)) {
            (window as unknown as { __pulsos: number }).__pulsos++;
            const nameAnim = (ev as AnimationEvent).animationName;
            const elAnimado = targetEv as Element;
            const paiCard = card as HTMLElement;
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                const cs = getComputedStyle(elAnimado);
                (window as unknown as { __pulsoInfo: unknown }).__pulsoInfo = {
                  animacao: nameAnim,
                  sombra: cs.boxShadow,
                  fundo: cs.backgroundColor,
                  paiRecorta: getComputedStyle(paiCard).overflow,
                };
              });
            });
          }
        },
        true,
      );
    },
    { attr: CARD_ATTR, alvo: titulo },
  );
}

async function readPulsos(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __pulsos?: number }).__pulsos ?? 0);
}


async function twoMudancasRemotas(leadId: string, stages: string[], intervalMs: number): Promise<void> {
  const n1 = await admin.from("crm_leads").update({ stage_id: stages[0] } as never).eq("id", leadId);
  if (n1.error) throw new Error(`1a mudança: ${n1.error.message}`);
  await new Promise((r) => setTimeout(r, intervalMs));
  const n2 = await admin.from("crm_leads").update({ stage_id: stages[1] } as never).eq("id", leadId);
  if (n2.error) throw new Error(`2a mudança: ${n2.error.message}`);
}




function isCobertor(background: string): boolean {
  if (!background || /transparent/i.test(background)) return false;
  const m = background.match(/rgba?\(([^)]+)\)/);
  if (!m) return false;
  const parts = m[1]!.split(",").map((x) => parseFloat(x.trim()));
  const alfa = parts.length >= 4 ? parts[3]! : 1;
  return alfa > 0.4;
}


async function columnOf(page: Page, titulo: string): Promise<string | null> {
  return page.evaluate(
    ({ attr, alvo: target }: { attr: string; alvo: string }) => {
      for (const c of Array.from(document.querySelectorAll(`[${attr}]`))) {
        if ((c.textContent ?? "").includes(target)) {
          return c.closest("[data-rfd-droppable-id]")?.getAttribute("data-rfd-droppable-id") ?? "?";
        }
      }
      return null;
    },
    { attr: CARD_ATTR, alvo: titulo },
  );
}


async function moveByKeyboard(page: Page, titulo: string): Promise<boolean> {
  const before = await columnOf(page, titulo);
  for (const direction of ["ArrowRight", "ArrowLeft"]) {
    const card = page.locator(`[${CARD_ATTR}]`).filter({ hasText: titulo }).first();
    await card.scrollIntoViewIfNeeded();
    await card.focus();
    await page.keyboard.press("Space");
    await page.waitForTimeout(400);
    await page.keyboard.press(direction);
    await page.waitForTimeout(400);
    await page.keyboard.press("Space");
    await page.waitForTimeout(1200);
    if ((await columnOf(page, titulo)) !== before) return true;
  }


  return false;
}

async function amostrarPulso(
  page: Page,
  titulo: string,
  durationMs: number,
): Promise<{
  amostras: string[];
  transicoes: number;
  episodios: number;
  assentou: boolean;
  terminouLimpo: boolean;
}> {
  const amostras: string[] = [];
  const end = Date.now() + durationMs;
  while (Date.now() < end) {
    const signature = await page.evaluate(
      ({ attr, alvo: target }: { attr: string; alvo: string }) => {
        for (const card of Array.from(document.querySelectorAll(`[${attr}]`))) {
          if (!(card.textContent ?? "").includes(target)) continue;
          const cs = getComputedStyle(card);

          return [
            `anim:${cs.animationName}`,
            `sombra:${cs.boxShadow.slice(0, 60)}`,
            `fundo:${cs.backgroundColor}`,
            `contorno:${cs.outlineWidth}/${cs.outlineColor}`,
            `classe:${card.className.replace(/\s+/g, " ").slice(-70)}`,
          ].join("|");
        }
        return "AUSENTE";
      },
      { attr: CARD_ATTR, alvo: titulo },
    );
    amostras.push(signature);
    await page.waitForTimeout(150);
  }
  let transitions = 0;
  for (let i = 1; i < amostras.length; i++) {
    if (amostras[i] !== amostras[i - 1]) transitions++;
  }
  const repouso = amostras[0];
  let episodios = 0;
  let inside = false;
  for (const a of amostras) {
    if (a !== repouso && !inside) {
      episodios++;
      inside = true;
    } else if (a === repouso) {
      inside = false;
    }
  }
  const cauda = amostras.slice(-4);
  const assentou = cauda.every((a) => a === repouso);
  return {
    amostras,
    transicoes: transitions,
    episodios,
    assentou,
    terminouLimpo: amostras[amostras.length - 1] === repouso,
  };
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });

  const suffixStamp = carimbar([
    "tests/capture-wave-3-cenarios.ts",
    "app/globals.css",
    "components/kanban/KanbanCard.tsx",
    "components/kanban/KanbanBoard.tsx",
    "components/contacts/TimelineView.tsx",
    "components/inbox/CRMSidePanel.tsx",
    "hooks/kanban/useBoard.ts",
    "lib/leads/activity-vocabulary.ts",
  ]);

  const browser = await chromium.launch();



  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const tab = await ctx.newPage();
  const tabB = await ctxB.newPage();

  const channelB = { joins: 0, comToken: 0, papel: "(nenhum join)", quadros: 0, replies: 0 };

  const errorsCustomer: string[] = [];
  tabB.on("console", (m) => {
    if (m.type() === "error") errorsCustomer.push(`console: ${m.text().slice(0, 120)}`);
  });
  tabB.on("pageerror", (e) => errorsCustomer.push(`exceção: ${String(e.message).slice(0, 120)}`));
  tabB.on("requestfailed", (r) =>
    errorsCustomer.push(`requisição falhou: ${r.url().slice(0, 90)} (${r.failure()?.errorText ?? "?"})`),
  );
  tabB.on("websocket", (ws) => {
    if (!ws.url().includes("supabase")) return;
    ws.on("framesent", (f) => {
      const t = String(f.payload);
      if (!/phx_join/.test(t) || !/kanban/i.test(t)) return;
      channelB.joins++;
      const tok = (t.match(/"access_token":"([^"]+)"/) ?? [])[1];
      if (tok) {
        channelB.comToken++;
        try {
          const body = JSON.parse(Buffer.from(tok.split(".")[1]!, "base64").toString());
          channelB.papel = `role=${body.role} sub=${String(body.sub ?? "-").slice(0, 8)}`;
        } catch {
          channelB.papel = "(jwt ilegível)";
        }
      } else {
        channelB.papel = "SEM access_token — canal anônimo";
      }
    });
    ws.on("framereceived", (f) => {
      const t = String(f.payload);
      if (/"postgres_changes"/.test(t) && /"type"\s*:\s*"(INSERT|UPDATE|DELETE)"/.test(t)) channelB.quadros++;
      if (/phx_reply/.test(t) && /kanban/i.test(t)) channelB.replies++;
    });
  });
  const diagnosisChannel = async (): Promise<string> => {
    const status = await tabB
      .locator("[data-realtime-status]")
      .first()
      .getAttribute("data-realtime-status")
      .catch(() => null);
    return (
      `[diagnóstico da aba B] status=${status ?? "(ausente)"} · joins=${channelB.joins} ` +
      `(com token: ${channelB.comToken}, ${channelB.papel}) · respostas=${channelB.replies} · ` +
      `quadros de mudança recebidos=${channelB.quadros} · erros do cliente: ` +
      (errorsCustomer.length === 0
        ? "nenhum"
        : `${errorsCustomer.length} → ${errorsCustomer.slice(0, 3).join(" | ")}`)
    );
  };

  const responsesToken: { status: number; cacheControl: string | null }[] = [];
  for (const pg of [tab, tabB]) {
    pg.on("response", (r) => {
      if (r.url().includes("/api/v1/auth/realtime-token")) {
        responsesToken.push({
          status: r.status(),
          cacheControl: r.headers()["cache-control"] ?? null,
        });
      }
    });
  }

  await login(tab, "manager");
  await gotoBoard(tab);
  await login(tabB, "manager");
  await gotoBoard(tabB);



  const B_TENANT = CREDS.tenant_b as {
    email: string;
    password: string;
    totp: { secret: string };
    pipeline_id: string;
  };
  const ctxC = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const tabC = await ctxC.newPage();
  await loginAs(tabC, {
    email: B_TENANT.email,
    password: B_TENANT.password,
    totpSecret: B_TENANT.totp.secret,
    rotulo: "outro tenant",
  });
  await tabC.goto(`${BASE}/app/pipelines/${B_TENANT.pipeline_id}`);
  await tabC
    .locator(`[${CARD_ATTR}]`)
    .first()
    .waitFor({ state: "visible", timeout: 60_000 });
  console.info(`[aba C] board do outro tenant carregado (${await tabC.locator(`[${CARD_ATTR}]`).count()} card)`);


  const rowBase = await amostrarPulso(tabB, TARGET, 1500);
  console.info(`[base] estado de repouso: "${rowBase.amostras[0]}" (${rowBase.transicoes} transições em repouso)`);

  const columnBeforeB = await tabB.evaluate(
    ({ attr, alvo: target }: { attr: string; alvo: string }) => {
      for (const c of Array.from(document.querySelectorAll(`[${attr}]`))) {
        if ((c.textContent ?? "").includes(target)) {
          return c.closest("[data-rfd-droppable-id]")?.getAttribute("data-rfd-droppable-id") ?? "?";
        }
      }
      return null;
    },
    { attr: CARD_ATTR, alvo: TARGET },
  );

  const columnBefore = await columnOf(tab, TARGET);


  await armCounterOfPulsos(tabB, TARGET);
  const actionHappened = await moveByKeyboard(tab, TARGET);
  const columnAfter = await columnOf(tab, TARGET);
  const { data: rowTarget } = await admin
    .from("crm_leads")
    .select("stage_id")
    .eq("organization_id", CREDS.org_id)
    .ilike("title", `%${TARGET}%`)
    .maybeSingle();
  const stageInDatabase = (rowTarget as { stage_id: string } | null)?.stage_id ?? null;
  const persistiu = stageInDatabase !== null && stageInDatabase !== columnBefore;
  record(
    "12.a",
    "a AÇÃO aconteceu — e PERSISTIU (a tela da aba que agiu é o próprio otimismo)",
    actionHappened && persistiu,
    !actionHappened
      ? `o card NÃO saiu do lugar na aba A (segue em "${columnBefore}") — o arrasto não ` +
        `engatou; nada do que vem depois é conclusivo`
      : persistiu
        ? `tela "${columnBefore}" → "${columnAfter}" e o BANCO confirma "${stageInDatabase}"`
        : `a tela da aba A mostra "${columnAfter}", mas o BANCO segue em "${stageInDatabase}" — ` +
          `a mutação não persistiu, então não há evento para entregar e nada depois disto ` +
          `acusa o realtime`,
  );

  const samplingInformative = await amostrarPulso(tabB, TARGET, 6000);
  const pulsosAfterEvent = await readPulsos(tabB);


  await tabB.evaluate(() => {
    (window as unknown as { __pulsos: number }).__pulsos = 0;
  });
  await tabB.waitForTimeout(4000);
  const pulsosTardios = await readPulsos(tabB);

  const columnAfterB = await tabB.evaluate(
    ({ attr, alvo: target }: { attr: string; alvo: string }) => {
      for (const c of Array.from(document.querySelectorAll(`[${attr}]`))) {
        if ((c.textContent ?? "").includes(target)) {
          return c.closest("[data-rfd-droppable-id]")?.getAttribute("data-rfd-droppable-id") ?? "?";
        }
      }
      return null;
    },
    { attr: CARD_ATTR, alvo: TARGET },
  );
  const eventArrived = !!columnAfterB && columnAfterB !== columnBeforeB;
  const diag =
    eventArrived && process.env.DIAG !== "1" ? "" : ` | ${await diagnosisChannel()}`;
  record(
    "12.0",
    "pré-condição: o evento CHEGOU na aba B sem reload",
    eventArrived,
    (eventArrived
      ? `card mudou de coluna na aba B (${columnBeforeB?.slice(0, 8)} → ${columnAfterB?.slice(0, 8)})`
      : `o card NÃO mudou de coluna na aba B — sem gatilho, o cenário 12 é INCONCLUSIVO, ` +
        `não reprovado.`) + diag,
  );

  const pulsou = pulsosAfterEvent >= 1;
  record(
    "12",
    "o card pulsa quando a mudança vem de FORA",
    eventArrived && pulsou,
    eventArrived
      ? `${pulsosAfterEvent} início(s) de animação após a chegada remota ` +
        `(amostragem, instrumento superado, viu ${samplingInformative.transicoes} — informativo)`
      : "gatilho não chegou nesta rodada — inconclusivo",
  );
  record(
    "12.1",
    "pulsa e CESSA (não fica reanimando sozinho)",
    pulsou && pulsosTardios === 0,
    `${pulsosAfterEvent} início(s) na chegada · ${pulsosTardios} novo(s) início(s) na janela seguinte` +
      (pulsosTardios > 0 ? " — está reanimando sozinho" : " — cessou"),
  );
  await shotPage(tabB, `wave-3-c12-apos-pulso${suffixStamp}.png`, false);

  await armCounterOfPulsos(tab, TARGET);
  await moveByKeyboard(tab, TARGET);
  await tab.waitForTimeout(3000);
  const pulsosLocais = await readPulsos(tab);
  record(
    "12.c",
    "ação LOCAL não pulsa (o pulso anuncia o que vem de FORA)",
    pulsou && pulsosLocais === 0,
    !pulsou
      ? "inconclusivo: nada pulsou nesta rodada nem por evento remoto — silêncio local não prova nada"
      : pulsosLocais === 0
        ? "nenhum início de animação na aba que agiu"
        : `${pulsosLocais} pulso(s) na própria aba — ruído com cara de novidade`,
  );



  const leadTarget = await admin
    .from("crm_leads")
    .select("id,stage_id")
    .eq("pipeline_id", CREDS.crm_vivo.pipeline_id)
    .ilike("title", `${TARGET.slice(0, 18)}%`)
    .maybeSingle();
  if (leadTarget.error || !leadTarget.data) {
    record("12.d", "duas mudanças remotas produzem dois pulsos", false, "lead alvo não encontrado para o gatilho duplo");
  } else {
    const stagesResponse = await admin
      .from("crm_stages")
      .select("id")
      .eq("pipeline_id", CREDS.crm_vivo.pipeline_id)
      .eq("is_archived", false)
      .order("position")
      .limit(3);
    const ids = ((stagesResponse.data ?? []) as { id: string }[]).map((x) => x.id);
    const current = (leadTarget.data as { id: string; stage_id: string }).stage_id;
    const destinations = ids.filter((x) => x !== current).slice(0, 2);

    await armCounterOfPulsos(tabB, TARGET);

    const cardB = tabB.locator(`[${CARD_ATTR}]`).filter({ hasText: TARGET }).first();


    const overlayWasborn = cardB
      .locator("[data-pulse]")
      .first()
      .waitFor({ state: "attached", timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    await twoMudancasRemotas((leadTarget.data as { id: string }).id, destinations, 500);
    let duringPix = "";
    let afterPix = "";
    try {
      const wasborn = await overlayWasborn;
      if (!wasborn) throw new Error("overlay não nasceu");
      duringPix = hashCrop(await cardB.screenshot());
    } catch {
      duringPix = "(overlay não nasceu na janela)";
    }
    await tabB.waitForTimeout(5000);
    try {
      afterPix = hashCrop(await cardB.screenshot());
    } catch {
      afterPix = "(não capturado)";
    }
    const ovDuring = (await tabB.evaluate(
      () =>
        (window as unknown as {
          __pulsoInfo?: { animacao: string; sombra: string; fundo: string; paiRecorta: string };
        }).__pulsoInfo ?? null,
    )) as { animacao: string; sombra: string; fundo: string; paiRecorta: string } | null;
    const pulsosRemotos = await readPulsos(tabB);
    record(
      "12.d",
      "DUAS mudanças remotas seguidas produzem DOIS pulsos",
      pulsosRemotos >= 2,
      pulsosRemotos >= 2
        ? `${pulsosRemotos} inícios de animação — a segunda chegada foi anunciada`
        : `${pulsosRemotos} início(s) de animação para 2 mudanças — a segunda foi ENGOLIDA: chegou coisa de fora e a tela não disse nada`,
    );

    const pixelChanged =
      duringPix !== afterPix &&
      !duringPix.startsWith("(") &&
      !afterPix.startsWith("(");
    const cobertor = isCobertor(ovDuring?.fundo ?? "");
    record(
      "12.d.visivel",
      "o aviso é VISTO (o pixel do card muda durante o pulso) e não é cobertor",
      pixelChanged && !cobertor,
      `pixel durante=${duringPix} · depois=${afterPix} · mudou=${pixelChanged}` +
        ` · animação="${ovDuring?.animacao ?? "-"}" (informativo, não decide)` +
        ` · fundo="${ovDuring?.fundo ?? "-"}" (cobertor=${cobertor})`,
    );
    await shotPage(tabB, `wave-3-c12d-duas-chegadas${suffixStamp}.png`, false);
  }

  const ctxRM = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const tabRM = await ctxRM.newPage();
  await login(tabRM, "manager");
  await gotoBoard(tabRM);
  const repousoRM = await amostrarPulso(tabRM, TARGET, 1200);
  const columnRMBefore = await columnOf(tabRM, TARGET);
  await armCounterOfPulsos(tabRM, TARGET);
  const targetRM = await admin
    .from("crm_leads")
    .select("id,stage_id")
    .eq("pipeline_id", CREDS.crm_vivo.pipeline_id)
    .ilike("title", `${TARGET.slice(0, 18)}%`)
    .maybeSingle();
  const stagesRM = await admin
    .from("crm_stages")
    .select("id")
    .eq("pipeline_id", CREDS.crm_vivo.pipeline_id)
    .eq("is_archived", false)
    .order("position")
    .limit(3);
  const destinationRM = ((stagesRM.data ?? []) as { id: string }[])
    .map((x) => x.id)
    .find((x) => x !== (targetRM.data as { stage_id: string } | null)?.stage_id);
  if (targetRM.data && destinationRM) {
    const mv = await admin
      .from("crm_leads")
      .update({ stage_id: destinationRM } as never)
      .eq("id", (targetRM.data as { id: string }).id);
    if (mv.error) throw new Error(`gatilho rm: ${mv.error.message}`);
  }
  const duringRM = await amostrarPulso(tabRM, TARGET, 6000);
  const columnRMAfter = await columnOf(tabRM, TARGET);
  const pulsosRM = await readPulsos(tabRM);



  const animouWithRM = pulsosRM > 0;
  const stateReadable = !!columnRMAfter && columnRMAfter !== columnRMBefore;
  record(
    "12.rm",
    "com movimento reduzido: sem animação E o estado continua legível",
    !animouWithRM && stateReadable,
    pulsou
      ? `animou=${animouWithRM} · mudança perceptível sem animação=${stateReadable}`
      : "sem pulso implementado, este critério ainda não distingue nada",
    pulsou ? undefined : "BLOQUEADO",
  );
  console.info(`  [rm] repouso="${repousoRM.amostras[0]?.slice(0, 28)}" transições=${duringRM.transicoes}`);
  await shotPage(tabRM, `wave-3-c12rm-movimento-reduzido${suffixStamp}.png`, false);
  await ctxRM.close();


  const leakedCard = (await tabC.locator(`[${CARD_ATTR}]`).allTextContents()).some((t) =>
    t.includes(TARGET),
  );
  record(
    "9-neg",
    "outro tenant NÃO enxerga o lead da org A",
    !leakedCard,
    leakedCard ? "VAZOU — lead de outra org no board do tenant B" : "board do outro tenant só com dados dele",
  );



  const cardC = ((await tabC.locator(`[${CARD_ATTR}]`).first().textContent()) ?? "").slice(0, 40);
  const pulsoC = await amostrarPulso(tabC, cardC.trim().slice(0, 20), 3000);
  record(
    "12-neg",
    "card do outro tenant NÃO pulsa por evento alheio",
    pulsou && pulsoC.transicoes === 0,
    !pulsou
      ? "inconclusivo: o pulso não funcionou nem no tenant certo — silêncio alheio não prova filtro"
      : `${pulsoC.transicoes} transição(ões) no board do outro tenant`,
  );
  await shotPage(tabC, `wave-3-c12-outro-tenant${suffixStamp}.png`, false);


  const ok200 = responsesToken.filter((r) => r.status === 200);
  const withoutInStore = ok200.filter((r) => !/no-store/i.test(r.cacheControl ?? ""));
  record(
    "token",
    "resposta do token do canal chega com cache-control: no-store",
    ok200.length > 0 && withoutInStore.length === 0,
    ok200.length === 0
      ? `nenhuma resposta 200 de /auth/realtime-token observada (${responsesToken.length} resposta(s) no total: ${responsesToken.map((r) => r.status).join(", ") || "nenhuma"})`
      : withoutInStore.length === 0
        ? `${ok200.length} resposta(s) 200, todas com "${ok200[0]!.cacheControl}"`
        : `${withoutInStore.length} de ${ok200.length} resposta(s) 200 SEM no-store — cache-control recebido: "${withoutInStore[0]!.cacheControl}"`,
  );

  const target10 = await (async () => {
    const r = await admin
      .from("crm_leads")
      .select("id,title,contact_id")
      .eq("pipeline_id", CREDS.crm_vivo.pipeline_id)
      .not("contact_id", "is", null)
      .limit(5);
    if (r.error) throw new Error(`leads com contato: ${r.error.message}`);
    return ((r.data ?? []) as { title: string; contact_id: string }[])[0] ?? null;
  })();

  if (!target10) {
    record("10", "atividade de mudança de estágio na timeline", false, "nenhum lead do board tem contato — a timeline do contato não teria como mostrar");
  } else {
    const tituloShort = target10.title.slice(0, 28);
    const moved = await moveByKeyboard(tab, tituloShort);
    record(
      "10.a",
      "a AÇÃO aconteceu (card com contato mudou de estágio)",
      moved,
      moved ? `"${tituloShort}" mudou de coluna` : `"${tituloShort}" não saiu do lugar em nenhuma direção`,
    );

    await tab.goto(`${BASE}/app/contacts/${target10.contact_id}`);
    await tab.waitForLoadState("networkidle").catch(() => null);


    const tabTimeline = tab.getByRole("tab", { name: /timeline/i }).or(
      tab.getByRole("button", { name: /^Timeline$/i }),
    ).first();
    if ((await tabTimeline.count()) > 0) {
      await tabTimeline.click();
    }
    await tab
      .locator('[role="tabpanel"]:visible')
      .filter({ hasText: /./ })
      .first()
      .waitFor({ state: "visible", timeout: 30_000 })
      .catch(() => null);
    await tab.waitForFunction(
      () => {
        const p = Array.from(document.querySelectorAll('[role="tabpanel"]')).find(
          (x) => (x as HTMLElement).offsetParent !== null,
        );
        return !!p && (p.textContent ?? "").trim().length > 0;
      },
      undefined,
      { timeout: 30_000 },
    ).catch(() => null);
    const sup = await evaluateSurface(tab, '[role="tabpanel"]');

    const surfaceHasContent = sup.texto.trim().length > 0;
    record(
      "10.pre",
      "a superfície da timeline tem conteúdo para avaliar",
      surfaceHasContent,
      surfaceHasContent
        ? `${sup.texto.length} caracteres no painel visível`
        : "painel vazio — os critérios seguintes seriam verdes por ausência, não por acerto",
    );
    record(
      "10.a-texto",
      "TimelineView: o motivo humano aparece literalmente",
      sup.temMotivoHumano,
      sup.temMotivoHumano
        ? "texto 'Movido de X para Y' presente na linha"
        : `motivo humano AUSENTE — a tela mostra: "${sup.texto.slice(0, 110)}"`,
    );
    record(
      "10.b-uuid",
      "TimelineView: NENHUM uuid visível para o usuário",
      surfaceHasContent && sup.blocosColapsados === 0 && sup.uuidsVisiveis.length === 0,
      sup.blocosColapsados > 0
        ? `INVÁLIDO: a superfície tem ${sup.blocosColapsados} bloco(s) colapsado(s) — ausência ` +
          `observada é indistinguível de ocultação. Expanda antes de afirmar que não há uuid.`
        : sup.uuidsVisiveis.length === 0
        ? "nenhum identificador cru na tela"
        : `${sup.uuidsVisiveis.length} uuid(s) no rosto do usuário, ex.: ${sup.uuidsVisiveis[0]}`,
    );
    record(
      "10.c-ator",
      "TimelineView: o ator é distinguível (disco preenchido = humano, anel = agente)",
      sup.atorDistinguivel,
      sup.atorDistinguivel ? "marca de ator presente" : "nenhuma marca geométrica de ator na timeline",
    );
    record(
      "10.d-rotulo",
      "TimelineView: rótulo em pt-BR, não o identificador cru",
      surfaceHasContent && sup.blocosColapsados === 0 && !sup.temRotuloCru,
      sup.blocosColapsados > 0
        ? `INVÁLIDO: ${sup.blocosColapsados} bloco(s) colapsado(s) — um rótulo cru dentro de um ` +
          `bloco fechado passaria nesta asserção`
        : sup.temRotuloCru
          ? "tipo cru visível (ex.: stage_changed) em vez de rótulo humano"
          : "rótulos humanos",
    );
    await shotPage(tab, `wave-3-c10-timeline-contato${suffixStamp}.png`, false);
  }

  const conversationId = (CREDS.lgpd as { conversation_id?: string } | undefined)?.conversation_id;
  if (!conversationId) {
    record("10-inbox", "painel do inbox: superfície avaliada", false, "sem conversa de referência no .e2e-creds.json");
  } else {
    await tab.goto(`${BASE}/app/inbox`);
    await tab.waitForLoadState("networkidle").catch(() => null);



    const itemConversation = tab
      .getByRole("button", { name: /Ana Souza/i })
      .or(tab.getByText(/Ana Souza LGPD E2E/i))
      .first();
    if ((await itemConversation.count()) > 0) {
      await itemConversation.click().catch(() => null);
      await tab.waitForTimeout(2500);
    }

    const panel = await evaluateSurface(tab, "aside");
    const isPlaceholder = /Selecione uma conversa/i.test(panel.texto);
    const hasContent = panel.texto.trim().length > 0 && !isPlaceholder;
    record(
      "10-inbox.pre",
      "painel do inbox mostra a superfície real (não o texto de convite)",
      hasContent,
      isPlaceholder
        ? 'painel exibe "Selecione uma conversa…" — a conversa não foi selecionada; os critérios abaixo seriam verdes por ausência'
        : `${panel.texto.length} caracteres de conteúdo real`,
    );
    record(
      "10-inbox.texto",
      "painel do inbox: motivo humano literal",
      hasContent && panel.temMotivoHumano,
      panel.temMotivoHumano
        ? "texto 'Movido de X para Y' presente"
        : `motivo humano ausente — painel diz: "${panel.texto.slice(0, 110)}"`,
    );
    record(
      "10-inbox.uuid",
      "painel do inbox: nenhum uuid visível",
      hasContent && panel.uuidsVisiveis.length === 0,
      panel.uuidsVisiveis.length === 0 ? "sem identificador cru" : `uuid na tela: ${panel.uuidsVisiveis[0]}`,
    );
    record(
      "10-inbox.rotulo",
      "painel do inbox: rótulo em pt-BR",
      hasContent && panel.blocosColapsados === 0 && !panel.temRotuloCru,
      panel.temRotuloCru ? "tipo cru visível" : "rótulos humanos",
    );
    await shotPage(tab, `wave-3-c10-painel-inbox${suffixStamp}.png`, false);

    await tab.route(/\/rest\/v1\/crm_leads|\/api\/v1\/.*(leads|crm)/, (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"falha simulada"}' }),
    );
    await tab.reload();
    await tab.waitForLoadState("networkidle").catch(() => null);
    const itemOfNew = tab.getByText(/Ana Souza LGPD E2E/i).first();
    if ((await itemOfNew.count()) > 0) {
      await itemOfNew.click().catch(() => null);
      await tab.waitForTimeout(3000);
    }
    const withFailure = ((await tab.locator("aside").last().innerText()) ?? "").replace(/\s+/g, " ");
    const mentiu = /Sem leads|Sem atividade/i.test(withFailure);
    const warned = /falha|erro|não foi possível|nao foi possivel|tentar de novo/i.test(withFailure);
    record(
      "10-inbox.falha",
      "leitura que FALHA aparece como falha, não como 'Sem leads'",
      warned && !mentiu,
      mentiu
        ? 'com a leitura falhando, o painel afirma "Sem leads/Sem atividade" — erro disfarçado de fato sobre o negócio'
        : warned
          ? "painel sinaliza falha de leitura"
          : `painel não diz nada: "${withFailure.slice(0, 100)}"`,
    );
    await shotPage(tab, `wave-3-c10-painel-falha-de-leitura${suffixStamp}.png`, false);
    await tab.unroute(/\/rest\/v1\/crm_leads|\/api\/v1\/.*(leads|crm)/).catch(() => null);
  }

  const pool = new pg.Pool({ connectionString: envVars.SUPABASE_DB_URL });
  const traceId = randomUUID();
  try {
    const target = await pool.query(
      `select l.organization_id, l.contact_id
         from crm_leads l
        where l.contact_id is not null and l.status = 'open'
          and l.organization_id = $1
        limit 1`,
      [CREDS.org_id],
    );
    const row = target.rows[0] as { organization_id: string; contact_id: string } | undefined;
    if (!row) {
      record("11", "veto NOVO aparece na timeline", false, "sem lead aberto com contato para emitir o veto");
    } else {
      const r = await emitVetoActivity({
        pool,
        organizationId: row.organization_id,
        contactId: row.contact_id,
        traceId,
        gate: "pacing",
        code: "warmup_cap",
      });

      await tab.goto(`${BASE}/app/contacts/${row.contact_id}`);
      await tab.waitForLoadState("networkidle").catch(() => null);
      const tabTl = tab.getByRole("tab", { name: /timeline/i }).first();
      if ((await tabTl.count()) > 0) await tabTl.click();
      await tab
        .waitForFunction(
          () => {
            const p = Array.from(document.querySelectorAll('[role="tabpanel"]')).find(
              (x) => (x as HTMLElement).offsetParent !== null,
            );
            return !!p && (p.textContent ?? "").trim().length > 0;
          },
          undefined,
          { timeout: 30_000 },
        )
        .catch(() => null);

      const sup = await evaluateSurface(tab, '[role="tabpanel"]');
      const announcesVeto = /bloquead|não envi|nao envi/i.test(sup.texto);
      const hasReason = /ritmo|limite|aquecimento|warmup/i.test(sup.texto);
      record(
        "11",
        "a decisão de NÃO enviar aparece na timeline, com motivo legível",
        (r.routed as boolean) && announcesVeto && hasReason && sup.uuidsVisiveis.length === 0,
        `roteado=${r.routed} · anuncia o bloqueio=${announcesVeto} · motivo legível=${hasReason} · uuid visível=${sup.uuidsVisiveis.length}` +
          (announcesVeto ? "" : ` · tela: "${sup.texto.slice(0, 110)}"`),
      );
      await shotPage(tab, `wave-3-c11-timeline-veto${suffixStamp}.png`, false);
    }
  } finally {

    await pool
      .query(`delete from crm_lead_activities where type = 'send_vetoed' and source_id = $1`, [traceId])
      .catch(() => null);
    await pool.end().catch(() => null);
  }

  await browser.close();

  const verdes = results.filter((x) => x.estado === "PASS");
  const failures = results.filter((x) => x.estado === "FALHA");
  const blocked = results.filter((x) => x.estado === "BLOQUEADO");
  console.info(
    `\n=== WAVE 3: ${verdes.length} verdes · ${failures.length} vermelhos · ${blocked.length} bloqueado(s) ===`,
  );
  for (const f of failures) console.info(`  FALHA     [${f.n}] ${f.nome}: ${f.detalhe}`);
  for (const b of blocked) console.info(`  BLOQUEADO [${b.n}] ${b.nome}: ${b.detalhe}`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error("❌ Cenários 10-12 falharam:", err);
  process.exit(1);
});
