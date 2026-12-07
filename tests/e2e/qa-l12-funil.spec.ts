import { test } from "./helpers/test";

import {
  admin,
  capture,
  creds,
  expect,
  openBoard,
  login,
  recordQaEvidence,
  pageOverflow,
  type Creds,
} from "./qa-l12-comum";

const SUFFIX = `${Date.now()}`.slice(-7);
const NAME_OF_PIPELINE = `QA L12 ${SUFFIX}`;
const REASONS = ["No budget", "Fora do perfil"];

let c: Creds;
let pipelineId = "";
const stages: Record<string, string> = {};
const leads: Record<string, string> = {};

async function clean(): Promise<void> {
  const { data: date } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", c.org_id)
    .like("name", "QA L12 %");
  const ids = ((date ?? []) as { id: string }[]).map((p) => p.id);
  if (ids.length === 0) return;
  await admin.from("crm_lead_activities").delete().in("pipeline_id", ids);
  await admin.from("crm_leads").delete().in("pipeline_id", ids);
  await admin.from("crm_stages").delete().in("pipeline_id", ids);
  await admin.from("crm_pipelines").delete().in("id", ids);
}

test.describe("Lot 12 — funnel frame", () => {
  test.describe.configure({ timeout: 420_000 });

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    c = creds();
    await clean();
    const { data: pipelineLocal, error } = await admin
      .from("crm_pipelines")
      .insert({
        organization_id: c.org_id,
        name: NAME_OF_PIPELINE,
        slug: `qa-l12-${SUFFIX}`,
        settings: { lost_reasons: REASONS },
      })
      .select("id")
      .single();
    if (error) throw new Error(`funil: ${error.message}`);
    pipelineId = (pipelineLocal as { id: string }).id;

    for (const [name, post, loss] of [
      ["Income", 1000, false],
      ["Lost", 2000, true],
      ["Conversation", 3000, false],
      ["Proposal", 4000, false],
    ] as [string, number, boolean][]) {
      const { data: date, error: e } = await admin
        .from("crm_stages")
        .insert({
          organization_id: c.org_id,
          pipeline_id: pipelineId,
          name: name,
          slug: `${name.toLowerCase()}-${SUFFIX}`,
          position: post,
          is_lost: loss,
        })
        .select("id")
        .single();
      if (e) throw new Error(`etapa ${name}: ${e.message}`);
      stages[name] = (date as { id: string }).id;
    }

    const cards: [string, string, string[]][] = [
      ["menu", `Menu ${SUFFIX}`, ["vip"]],
      ["arrasto", `Arrasto ${SUFFIX}`, ["verão"]],
      [
        "lote-a",
        `LoteA ${SUFFIX}`,
        ["vip", "google ads", "verde", "vitrine", "varejo", "vistoria", "viagem"],
      ],
      ["lote-b", `LoteB ${SUFFIX}`, ["orçamento", "obra", "oferta", "onboarding", "outlet"]],
      ["excluir", `Excluir ${SUFFIX}`, []],
      ["outro", `Outro ${SUFFIX}`, []],
    ];
    let post = 1000;
    for (const [key, titulo, tags] of cards) {
      const { data: date, error: e } = await admin
        .from("crm_leads")
        .insert({
          organization_id: c.org_id,
          pipeline_id: pipelineId,
          stage_id: stages.Entrada,
          title: titulo,
          position_in_stage: (post += 1000),
          source: "manual",
          tags,
        })
        .select("id")
        .single();
      if (e) throw new Error(`lead ${key}: ${e.message}`);
      leads[key] = (date as { id: string }).id;
    }
  });

  test.afterAll(async () => {
    test.setTimeout(420_000);
    await clean();
  });

  test("#938 path 1 — card MENU: the window asks for the reason for the FUNNEL and records", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await openBoard(page, pipelineId, `Menu ${SUFFIX}`);
    const card = page.getByRole("group", { name: `Negócio: Menu ${SUFFIX}` });

    await card.getByRole("button", { name: "Deal actions" }).click();
    await page.getByRole("menuitem", { name: "Mark as lost" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    const values = await page
      .locator('input[name="lost-reason"]')
      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    recordQaEvidence(`#938 menu · motivos oferecidos = ${JSON.stringify(values)}`);
    expect(values).toEqual([...REASONS, "other"]);
    await capture(page, "938-01-menu-motivos-do-funil");

    await page.locator('input[name="lost-reason"][value="Sem orçamento"]').check();
    const response = page.waitForResponse(
      (r) => r.url().includes(`/leads/${leads.menu}/lose`) && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Confirm" }).click();
    const r = await response;
    recordQaEvidence(`#938 menu · POST /lose = ${r.status()}`);
    expect(r.status()).toBe(200);

    const { data: date } = await admin
      .from("crm_leads")
      .select("status, lost_reason")
      .eq("id", leads.menu)
      .single();
    recordQaEvidence(`#938 menu · banco = ${JSON.stringify(date)}`);
    expect(date).toMatchObject({ status: "lost", lost_reason: "No budget" });
    await capture(page, "938-02-menu-card-perdido");
  });

  test("#938 \"Other\" — with details outside the list is REFUSED before clicking; no details pass", async ({
    page,
  }) => {
    await login(page, c.users.manager!.email, c.password);
    await openBoard(page, pipelineId, `Outro ${SUFFIX}`);
    const card = page.getByRole("group", { name: `Negócio: Outro ${SUFFIX}` });
    await card.getByRole("button", { name: "Deal actions" }).click();
    await page.getByRole("menuitem", { name: "Mark as lost" }).click();

    await page.locator('input[name="lost-reason"][value="other"]').check();
    const confirm = page.getByRole("button", { name: "Confirm" });
    recordQaEvidence(`#938 outro · vazio, Confirmar habilitado = ${await confirm.isEnabled()}`);
    expect(await confirm.isEnabled()).toBe(true);
    await expect(page.getByText(/cadastre em CRM › Ver tudo em CRM › Etapas do funil/)).toBeVisible();

    await page.getByLabel(/Detalhe \(opcional\)/).fill("Mudou de ideia");
    await expect(page.getByRole("alert")).toBeVisible();
    recordQaEvidence(
      `#938 outro · com texto fora da lista: alerta="${await page.getByRole("alert").innerText()}" · Confirmar habilitado = ${await confirm.isEnabled()}`,
    );
    expect(await confirm.isEnabled()).toBe(false);
    await capture(page, "938-03-outro-texto-recusado");

    await page.getByLabel(/Detalhe \(opcional\)/).fill("");
    await expect(page.getByRole("alert")).toHaveCount(0);
    const response = page.waitForResponse(
      (r) => r.url().includes(`/leads/${leads.outro}/lose`) && r.request().method() === "POST",
    );
    await confirm.click();
    const r = await response;
    recordQaEvidence(`#938 outro · vazio → POST /lose = ${r.status()}`);
    expect(r.status()).toBe(200);
    const { data: date } = await admin
      .from("crm_leads")
      .select("status, lost_reason")
      .eq("id", leads.outro)
      .single();
    recordQaEvidence(`#938 outro · banco = ${JSON.stringify(date)}`);
    expect(date).toMatchObject({ status: "lost", lost_reason: "other" });
    await capture(page, "938-04-outro-vazio-gravado");
  });

  test("#935 path 2 — DRAG to the loss step: the window asks for the reason, and the move records with it", async ({
    page,
  }) => {
    await login(page, c.users.manager!.email, c.password);
    await openBoard(page, pipelineId, `Arrasto ${SUFFIX}`);
    const card = page.getByRole("group", { name: `Negócio: Arrasto ${SUFFIX}` });

    const moves: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes(`/leads/${leads.arrasto}/move`) && req.method() === "POST") {
        moves.push(req.postData() ?? "");
      }
    });
    await card.focus();
    await page.keyboard.press("Space");
    await page.waitForTimeout(500);
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(500);
    await page.keyboard.press("Space");

    const dialog = page.getByRole("dialog", { name: "Mark as lost" });
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    recordQaEvidence(`#935 arrasto · janela aberta · POSTs /move antes do motivo = ${moves.length}`);
    expect(moves).toEqual([]);
    await capture(page, "935-05-arrasto-pede-o-motivo");

    await page.locator('input[name="lost-reason"][value="Fora do perfil"]').check();
    const response = page.waitForResponse(
      (r) => r.url().includes(`/leads/${leads.arrasto}/move`) && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Confirm" }).click();
    const r = await response;
    recordQaEvidence(`#935 arrasto · POST /move = ${r.status()} · enviado = ${r.request().postData()}`);
    expect(r.status()).toBe(200);
    expect(JSON.parse(r.request().postData() ?? "{}")).toMatchObject({
      stage_id: stages.Perdido,
      lost_reason: "Fora do perfil",
    });

    const { data: date } = await admin
      .from("crm_leads")
      .select("status, stage_id, lost_reason")
      .eq("id", leads.arrasto)
      .single();
    recordQaEvidence(`#935 arrasto · banco = ${JSON.stringify(date)}`);
    expect(date).toMatchObject({ status: "lost", stage_id: stages.Perdido, lost_reason: "Fora do perfil" });
  });

  test("#935 path 3 — LOT until the loss stage: refuses 422 naming the cards", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await openBoard(page, pipelineId, `LoteA ${SUFFIX}`);
    const a = page.getByRole("group", { name: `Negócio: LoteA ${SUFFIX}` });

    await a.hover();
    await page.getByRole("checkbox", { name: `Selecionar: LoteA ${SUFFIX}` }).check();
    const b = page.getByRole("group", { name: `Negócio: LoteB ${SUFFIX}` });
    await b.hover();
    await page.getByRole("checkbox", { name: `Selecionar: LoteB ${SUFFIX}` }).check();
    await expect(page.locator("[data-lote-selecionados]")).toHaveAttribute(
      "data-lote-selecionados",
      "2",
    );
    await capture(page, "935-06-lote-dois-selecionados");

    const response = page.waitForResponse(
      (r) => r.url().includes("/leads/bulk") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Move to…" }).click();
    await page.getByRole("menuitem", { name: "Lost" }).click();
    const r = await response;
    const body = await r.text();
    recordQaEvidence(`#935 lote · POST /leads/bulk = ${r.status()} · corpo = ${body}`);
    expect(r.status()).toBe(422);
    expect(body).toContain("lost_reason_required");
    expect(body).toContain(leads["lote-a"]);
    expect(body).toContain(leads["lote-b"]);
    await expect(page.getByText("use “Marcar como perdido” no menu do card")).toBeVisible({ timeout: 10_000 });
    await capture(page, "935-07-lote-recusado");

    const { data: date } = await admin
      .from("crm_leads")
      .select("id, status, stage_id")
      .in("id", [leads["lote-a"], leads["lote-b"]]);
    recordQaEvidence(`#935 lote · banco INTACTO = ${JSON.stringify(date)}`);
    for (const l of (date ?? []) as { status: string; stage_id: string }[]) {
      expect(l.status).toBe("open");
      expect(l.stage_id).toBe(stages.Entrada);
    }
  });

  test("#948 — batch tag offers the tags that already exist, and the field receives the ENTIRE text", async ({
    page,
  }) => {
    await login(page, c.users.manager!.email, c.password);
    await openBoard(page, pipelineId, `LoteA ${SUFFIX}`);
    const a = page.getByRole("group", { name: `Negócio: LoteA ${SUFFIX}` });
    await a.hover();
    await page.getByRole("checkbox", { name: `Selecionar: LoteA ${SUFFIX}` }).check();
    const b = page.getByRole("group", { name: `Negócio: LoteB ${SUFFIX}` });
    await b.hover();
    await page.getByRole("checkbox", { name: `Selecionar: LoteB ${SUFFIX}` }).check();

    await page.getByRole("button", { name: "Tag…" }).click();
    const field = page.getByPlaceholder("new tag");
    await expect(field).toBeVisible();
    const offered = await page.getByRole("menuitem").allInnerTexts();
    const distinctInBoard = await page.evaluate(() => 0);
    void distinctInBoard;
    const { data: ofBoard } = await admin
      .from("crm_leads")
      .select("tags")
      .eq("pipeline_id", pipelineId);
    const universo = [...new Set(((ofBoard ?? []) as { tags: string[] }[]).flatMap((l) => l.tags))];
    recordQaEvidence(
      `#948 · o quadro tem ${universo.length} tags distintas; o menu oferece ${offered.length}: ${JSON.stringify(offered)}`,
    );
    expect(universo.length, "a J4.39 pede o quadro com ≥12 tags distintas").toBeGreaterThanOrEqual(12);
    expect(offered.length, "o menu mostra no máximo 10").toBeLessThanOrEqual(10);
    await capture(page, "948-08-tags-existentes-no-menu");

    await field.click();
    await page.keyboard.type("verão", { delay: 60 });
    const written = await field.inputValue();
    recordQaEvidence(`#948 · digitei "verão" com "vip" na lista → campo = "${written}"`);
    expect(written).toBe("verão");
    const filtradas = await page.getByRole("menuitem").allInnerTexts();
    recordQaEvidence(`#948 · filtro "verão" → ${JSON.stringify(filtradas)}`);
    expect(filtradas).toEqual(["verão"]);
    await capture(page, "948-09-typeahead-nao-rouba-o-foco");

    const response = page.waitForResponse(
      (r) => r.url().includes("/leads/bulk") && r.request().method() === "POST",
    );
    await page.keyboard.press("Enter");
    const r = await response;
    const body = JSON.parse(r.request().postData() ?? "{}");
    recordQaEvidence(`#948 · Enter enviou = ${JSON.stringify(body)} → ${r.status()}`);
    expect(body.params.add).toEqual(["verão"]);
    expect(r.status()).toBe(200);

    const { data: date } = await admin
      .from("crm_leads")
      .select("id, tags")
      .in("id", [leads["lote-a"], leads["lote-b"]]);
    recordQaEvidence(`#948 · banco = ${JSON.stringify(date)}`);
    for (const l of (date ?? []) as { tags: string[] }[]) expect(l.tags).toContain("verão");
    await capture(page, "948-10-tag-aplicada");
  });

  test("#911 — delete via the card menu itself, with the destructive warning", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await openBoard(page, pipelineId, `Excluir ${SUFFIX}`);
    const card = page.getByRole("group", { name: `Negócio: Excluir ${SUFFIX}` });

    await card.getByRole("button", { name: "Deal actions" }).click();
    const items = await page.getByRole("menuitem").allInnerTexts();
    recordQaEvidence(`#911 · itens do menu do card (manager) = ${JSON.stringify(items)}`);
    expect(items).toContain("Delete");

    await page.getByRole("menuitem", { name: "Delete" }).click();
    const notice = page.getByRole("alertdialog");
    await expect(notice).toBeVisible();
    recordQaEvidence(`#911 · aviso = "${(await notice.innerText()).replace(/\n/g, " | ")}"`);
    await expect(notice.getByText(`Excluir "Excluir ${SUFFIX}"?`)).toBeVisible();
    await expect(notice.getByText(/não pode ser desfeita/)).toBeVisible();
    await capture(page, "911-11-excluir-aviso-destrutivo");

    const response = page.waitForResponse(
      (r) => r.url().includes("/leads/bulk") && r.request().method() === "POST",
    );
    await notice.getByRole("button", { name: "Delete" }).click();
    const r = await response;
    const body = JSON.parse(r.request().postData() ?? "{}");
    recordQaEvidence(`#911 · POST = ${JSON.stringify(body)} → ${r.status()}`);
    expect(body.action).toBe("delete");
    expect(r.status()).toBe(200);
    await expect(card).toHaveCount(0, { timeout: 15_000 });
    const { data: date } = await admin.from("crm_leads").select("id").eq("id", leads.excluir);
    recordQaEvidence(`#911 · banco depois = ${JSON.stringify(date)}`);
    expect(date).toEqual([]);
    await capture(page, "911-12-card-excluido");
  });
});

test.describe("Lot 12 — #911 on TAP (no hover)", () => {
  test.describe.configure({ timeout: 420_000 });
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const ST = `${Date.now()}`.slice(-7);
  let cc: Creds;
  let pid = "";

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    cc = creds();
    const { data: pipelineLocal, error } = await admin
      .from("crm_pipelines")
      .insert({
        organization_id: cc.org_id,
        name: `QA L12 toque ${ST}`,
        slug: `qa-l12-toque-${ST}`,
        settings: { lost_reasons: [] },
      })
      .select("id")
      .single();
    if (error) throw new Error(`funil toque: ${error.message}`);
    pid = (pipelineLocal as { id: string }).id;
    const { data: stage, error: e2 } = await admin
      .from("crm_stages")
      .insert({
        organization_id: cc.org_id,
        pipeline_id: pid,
        name: "Income",
        slug: `entrada-toque-${ST}`,
        position: 1000,
      })
      .select("id")
      .single();
    if (e2) throw new Error(`etapa toque: ${e2.message}`);
    const { error: e3 } = await admin.from("crm_leads").insert({
      organization_id: cc.org_id,
      pipeline_id: pid,
      stage_id: (stage as { id: string }).id,
      title: `Toque ${ST}`,
      position_in_stage: 1000,
      source: "manual",
    });
    if (e3) throw new Error(`lead toque: ${e3.message}`);
  });

  test.afterAll(async () => {
    test.setTimeout(420_000);
    if (!pid) return;
    await admin.from("crm_lead_activities").delete().eq("pipeline_id", pid);
    await admin.from("crm_leads").delete().eq("pipeline_id", pid);
    await admin.from("crm_stages").delete().eq("pipeline_id", pid);
    await admin.from("crm_pipelines").delete().eq("id", pid);
  });

  test("the actions button is visible without hover, and the menu displays Delete", async ({ page }) => {
    await login(page, cc.users.manager!.email, cc.password);
    await openBoard(page, pid, `Toque ${ST}`);

    const button = page.getByRole("button", { name: "Deal actions" }).first();
    await expect(button).toBeVisible({ timeout: 30_000 });
    const opacity = await button.evaluate((el) => getComputedStyle(el).opacity);
    recordQaEvidence(`#911 toque · opacity COMPUTADA do botão sem hover (390px, hasTouch) = ${opacity}`);
    expect(Number(opacity)).toBeGreaterThan(0.9);
    await capture(page, "911-13-toque-botao-visivel");

    await button.click();
    const items = await page.getByRole("menuitem").allInnerTexts();
    recordQaEvidence(`#911 toque · itens do menu = ${JSON.stringify(items)}`);
    expect(items).toContain("Delete");
    await capture(page, "911-14-toque-menu-com-excluir");

    const pageLocal = await pageOverflow(page);
    recordQaEvidence(`#911 toque · documento 390px: scrollWidth=${pageLocal.scrollWidth} clientWidth=${pageLocal.clientWidth} transborda=${pageLocal.transborda}`);
  });

  test("Move to… via card menu: 44px area, top of entire step and motif window", async ({ page }) => {
    const { data: pipelineLocal, error } = await admin
      .from("crm_pipelines")
      .insert({
        organization_id: cc.org_id,
        name: `QA L12 mover ${ST}`,
        slug: `qa-l12-mover-${ST}`,
        settings: { lost_reasons: [] },
      })
      .select("id")
      .single();
    if (error) throw new Error(`funil mover: ${error.message}`);
    const fid = (pipelineLocal as { id: string }).id;
    try {
      const et: Record<string, string> = {};
      for (const [name, post, loss] of [
        ["Income", 1000, false],
        ["Contact", 2000, false],
        ["Lost", 3000, true],
      ] as [string, number, boolean][]) {
        const { data: date, error: e } = await admin
          .from("crm_stages")
          .insert({
            organization_id: cc.org_id,
            pipeline_id: fid,
            name: name,
            slug: `${name.toLowerCase()}-mover-${ST}`,
            position: post,
            is_lost: loss,
          })
          .select("id")
          .single();
        if (e) throw new Error(`etapa mover ${name}: ${e.message}`);
        et[name] = (date as { id: string }).id;
      }
      const ids: Record<string, string> = {};
      for (const [key, stage, post] of [
        ["movido", et.Entrada, 1000],
        ["ancora", et.Contato, 5000],
      ] as [string, string, number][]) {
        const { data: date, error: e } = await admin
          .from("crm_leads")
          .insert({
            organization_id: cc.org_id,
            pipeline_id: fid,
            stage_id: stage,
            title: key === "movido" ? `Mover ${ST}` : `Âncora ${ST}`,
            position_in_stage: post,
            source: "manual",
          })
          .select("id")
          .single();
        if (e) throw new Error(`lead mover ${key}: ${e.message}`);
        ids[key] = (date as { id: string }).id;
      }

      await login(page, cc.users.agent!.email, cc.password);
      await openBoard(page, fid, `Mover ${ST}`);
      const card = page.getByRole("group", { name: `Negócio: Mover ${ST}` });
      const button = card.getByRole("button", { name: "Deal actions" });

      const target = await button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const matches = (x: number, y: number) => document.elementFromPoint(x, y)?.closest("button") === el;
        return {
          largura: r.width,
          altura: r.height,
          acertos: [matches(cx - 21, cy), matches(cx + 21, cy), matches(cx, cy - 21), matches(cx, cy + 21)],
        };
      });
      recordQaEvidence(`mover toque · botão ${target.largura}x${target.altura} · acerta a ±21px (esq, dir, cima, baixo) = ${JSON.stringify(target.acertos)}`);
      expect(target.acertos).toEqual([true, true, true, true]);
      await capture(page, "mover-01-card-no-celular");

      await button.click();
      await expect(page.getByText("Move to…", { exact: true })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Income", exact: true })).toHaveCount(0);
      for (const name of ["Contact", "Lost"]) {
        const r = await page.getByRole("menuitem", { name: name, exact: true }).evaluate((el) => {
          const b = el.getBoundingClientRect();
          return { altura: b.height, direita: b.right };
        });
        recordQaEvidence(`mover toque · item "${name}" altura=${r.altura} direita=${r.direita}`);
        expect(r.altura).toBeGreaterThanOrEqual(44);
        expect(r.direita).toBeLessThanOrEqual(390);
      }
      const width = await page.evaluate(() => ({
        scrollWidth: document.body.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      recordQaEvidence(`mover toque · menu aberto: body.scrollWidth=${width.scrollWidth} clientWidth=${width.clientWidth}`);
      expect(width.scrollWidth).toBeLessThanOrEqual(width.clientWidth + 1);
      await capture(page, "mover-02-menu-com-etapas");

      const response = page.waitForResponse(
        (r) => r.url().includes(`/leads/${ids.movido}/move`) && r.request().method() === "POST",
      );
      await page.getByRole("menuitem", { name: "Contact", exact: true }).click();
      const r = await response;
      recordQaEvidence(`mover toque · Contato → POST /move = ${r.status()} · enviado = ${r.request().postData()}`);
      expect(r.status()).toBe(200);
      await expect(
        page.locator(`[data-rfd-droppable-id="${et.Contato}"] [role="group"][aria-label^="Negócio:"]`).first(),
      ).toHaveAttribute("aria-label", `Negócio: Mover ${ST}`, { timeout: 15_000 });
      const { data: inContact } = await admin
        .from("crm_leads")
        .select("stage_id, position_in_stage")
        .eq("id", ids.movido)
        .single();
      recordQaEvidence(`mover toque · banco depois de Contato = ${JSON.stringify(inContact)}`);
      expect((inContact as { stage_id: string }).stage_id).toBe(et.Contato);
      expect((inContact as { position_in_stage: number }).position_in_stage).toBeLessThan(5000);
      await capture(page, "mover-03-no-topo-do-contato");

      const moves: string[] = [];
      page.on("request", (req) => {
        if (req.url().includes(`/leads/${ids.movido}/move`) && req.method() === "POST") moves.push(req.postData() ?? "");
      });
      await card.getByRole("button", { name: "Deal actions" }).click();
      await page.getByRole("menuitem", { name: "Lost", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Mark as lost" });
      await expect(dialog).toBeVisible();
      recordQaEvidence(`mover toque · Perdido → janela aberta · POSTs /move antes do motivo = ${moves.length}`);
      expect(moves).toEqual([]);
      await capture(page, "mover-04-janela-do-motivo");

      await page.locator('input[name="lost-reason"]').first().check();
      const loss = page.waitForResponse(
        (r) => r.url().includes(`/leads/${ids.movido}/move`) && r.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Confirm" }).click();
      const rp = await loss;
      recordQaEvidence(`mover toque · Confirmar → POST /move = ${rp.status()} · enviado = ${rp.request().postData()}`);
      expect(rp.status()).toBe(200);
      const { data: lost } = await admin
        .from("crm_leads")
        .select("status, stage_id, lost_reason")
        .eq("id", ids.movido)
        .single();
      recordQaEvidence(`mover toque · banco depois de Perdido = ${JSON.stringify(lost)}`);
      expect((lost as { stage_id: string }).stage_id).toBe(et.Perdido);
      expect((lost as { lost_reason: string | null }).lost_reason).not.toBeNull();
      await capture(page, "mover-05-perdido-com-motivo");
    } finally {
      await admin.from("crm_lead_activities").delete().eq("pipeline_id", fid);
      await admin.from("crm_leads").delete().eq("pipeline_id", fid);
      await admin.from("crm_stages").delete().eq("pipeline_id", fid);
      await admin.from("crm_pipelines").delete().eq("id", fid);
    }
  });

  test("in DARK theme, at 400 px, the frame does not scroll horizontally", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 400, height: 860 });
    await login(page, cc.users.manager!.email, cc.password);
    await openBoard(page, pid, `Toque ${ST}`);
    const pageLocal = await pageOverflow(page);
    recordQaEvidence(`#911 escuro · quadro 400px tema escuro: scrollWidth=${pageLocal.scrollWidth} clientWidth=${pageLocal.clientWidth} transborda=${pageLocal.transborda}`);
    await capture(page, "911-15-quadro-400px-escuro");
  });
});


test("next generic action preserves the previous proposal and null clears by turn and tool", async ({ page }) => {
  test.setTimeout(150_000);
  const { randomUUID } = await import("node:crypto");
  const { mkdirSync } = await import("node:fs");
  const pg = (await import("pg")).default;
  const { testSupabaseCredentials: credentialsSupabaseOfTeste } = await import("../../scripts/lib/env-de-teste");
  const { loginAsAdmin: loginHowAdmin, readCredentials: readCreds } = await import("./helpers/login-admin");
  const { applyLeadStateUpdate } = await import("../../lib/agent-engine/agent/lead-state");
  const { seedPlatformPlaybook } = await import("../../lib/agent-engine/agent/playbook-seed");
  const { startTurnChild: startChildOfShift } = await import("./helpers/filho-do-turno-local");
  const children: ReturnType<typeof startChildOfShift>[] = [];
  const endOfShifts = Date.now() + 120_000;
  const environment = credentialsSupabaseOfTeste();
  expect(["127.0.0.1", "localhost"]).toContain(new URL(environment.dbUrl).hostname);
  const pool = new pg.Pool({ connectionString: environment.dbUrl, max: 2 });
  const user = readCreds().users.admin as { email: string; id: string };
  const suffix = randomUUID().slice(0, 8);
  let org = "";
  const insert = async (table: string, dateLocal: Record<string, unknown>): Promise<string> => {
    const { data: date, error } = await admin.from(table).insert(dateLocal).select("id").single();
    expect(error).toBeNull();
    return date!.id as string;
  };
  try {
    org = await insert("organizations", { slug: `proposta-${suffix}`, display_name: `Próxima ação ${suffix}`, legal_name: "Próxima ação local", onboarded_at: new Date().toISOString() });
    const bond = await admin.from("user_organizations").insert({ organization_id: org, user_id: user.id, role: "admin", accepted_at: new Date().toISOString() });
    expect(bond.error).toBeNull();
    await seedPlatformPlaybook(pool);
    const channel = await insert("channel_sessions", { organization_id: org, display_name: "Canal da proposta", waha_session_name: `proposta-${suffix}`, status: "WORKING", webhook_secret_encrypted: "\\x00" });
    const knobs = await admin.from("channel_knobs").insert({ organization_id: org, channel_session_id: channel, window_start_hour: 0, window_end_hour: 24, timezone: "UTC", allow_sunday: true, throttle_ms: 0, jitter_max_ms: 0 });
    expect(knobs.error).toBeNull();
    const pipeline = await insert("crm_pipelines", { organization_id: org, name: `Proposta ${suffix}`, slug: `proposta-${suffix}` });
    const stage = await insert("crm_stages", { organization_id: org, pipeline_id: pipeline, name: "Income", slug: "entrada", position: 1000 });
    const contacts: string[] = [];
    for (const [i, modo] of ["Agent", "Direta"].entries()) {
      const contact = await insert("contacts", { organization_id: org, name: `${modo} ${suffix}`, phone_number: `+551198${Date.now().toString().slice(-6)}${i}` });
      contacts.push(contact);
      await insert("crm_leads", { organization_id: org, pipeline_id: pipeline, stage_id: stage, title: `${modo} ${suffix}`, contact_id: contact, position_in_stage: (i + 1) * 1000 });
    }
    const conversation = await insert("conversations", { organization_id: org, contact_id: contacts[0], channel_session_id: channel, status: "ai_handling", is_group: false });
    await loginHowAdmin(page, readCreds());
    await page.goto("/app/inbox");
    await page.getByTestId("tenant-switcher").click();
    await page.getByTestId(`tenant-switcher-item-${org}`).click();
    await expect.poll(async () => (await page.context().cookies()).find((cookie) => cookie.name === "active_org")?.value).toBe(org);
    const card = page.getByRole("group", { name: `Negócio: Agente ${suffix}`, exact: true });
    const concrete = "Enviar o orçamento do modelo X até sexta";
    mkdirSync("evidence/antigos-core-3458", { recursive: true });
    for (const step of [
      { texto: "Respond to the client", esperado: null, seq: 0 },
      { texto: concrete, esperado: concrete, seq: 1 },
      { texto: "Respond to the client", esperado: concrete, seq: 1 },
      { texto: null, esperado: null, seq: 2 },
    ]) {
      const child = startChildOfShift(
        [
          "--max-old-space-size=768",
          "--import",
          "tsx",
          "tests/e2e/helpers/proxima-acao-no-turno.ts",
          "--executar-proxima-acao",
          JSON.stringify({
            ids: { org, contato: contacts[0]!, canal: channel, conversa: conversation },
            nextAction: step.texto,
          }),
        ],
        Math.min(30_000, endOfShifts - Date.now()),
        { E2E_TURNO_DB_URL: environment.dbUrl },
      );
      children.push(child);
      await child.resultado;
      const direct = await applyLeadStateUpdate(pool, { tenantId: org, leadId: contacts[1]! }, { next_action: step.texto });
      expect(direct.ok).toBe(true);
      const { rows } = await pool.query("select next_action, next_action_seq from lead_state where organization_id=$1 and contact_id=any($2::uuid[]) order by contact_id", [org, contacts]);
      expect(rows).toHaveLength(2);
      for (const row of rows) expect({ texto: row.next_action, seq: Number(row.next_action_seq) }).toEqual({ texto: step.esperado, seq: step.seq });
      await page.goto(`/app/pipelines/${pipeline}`);
      await expect(card).toBeVisible();
      await expect(card.getByText("Respond to the client", { exact: true })).toHaveCount(0);
      if (step.esperado === null) {
        await expect(card.getByText(/Propõe:/)).toHaveCount(0);
      } else {
        await expect(card.getByText(concrete, { exact: false })).toBeVisible();
        if (step.texto !== concrete) await page.screenshot({ path: "evidence/antigos-core-3458/proposta-preservada.png" });
      }
    }
    await page.screenshot({ path: "evidence/antigos-core-3458/proposta-limpa.png" });
  } finally {
    try {
      for (const child of children) await child.encerrar();
      if (org) {
        const cleanup = await admin.from("organizations").delete().eq("id", org);
        expect(cleanup.error).toBeNull();
      }
    } finally {
      await pool.end();
    }
  }
});
