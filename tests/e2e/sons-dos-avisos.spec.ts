import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { test, expect, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });

const EVIDENCE = path.join(process.cwd(), "evidence", "sons-dos-avisos");
fs.mkdirSync(EVIDENCE, { recursive: true });

const WAIT = 60_000;
const PASSWORD = `Local-${randomUUID()}!`;
const SUFFIX = randomUUID().slice(0, 8);

const users: Record<"manager" | "viewer", { id: string; email: string }> = {
  manager: { id: "", email: "" },
  viewer: { id: "", email: "" },
};
let orgId = "";

function wav(): Buffer {
  const amostras = 800;
  const b = Buffer.alloc(44 + amostras, 0x80);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(36 + amostras, 4);
  b.write("WAVE", 8, "ascii");
  b.write("fmt ", 12, "ascii");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36, "ascii");
  b.writeUInt32LE(amostras, 40);
  return b;
}

async function signIn(page: Page, who: keyof typeof users): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(users[who].email);
  await page.getByLabel(/senha/i).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: WAIT });
}

async function soundsRecorded(): Promise<Record<string, string>> {
  const { data: date, error } = await db.from("organizations").select("settings").eq("id", orgId).single();
  if (error) throw error;
  return ((date as { settings?: { sons_de_aviso?: Record<string, string> } }).settings?.sons_de_aviso ?? {});
}

async function filesInBucket(): Promise<string[]> {
  const { data: date, error } = await db.storage.from("org-sounds").list(orgId);
  if (error) throw error;
  return (date ?? []).map((o) => `${orgId}/${o.name}`);
}

test.beforeAll(async () => {
  for (const role of ["manager", "viewer"] as const) {
    const email = `sons-${role}-${SUFFIX}@invariant.test`;
    const { data: date, error } = await db.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (error || !date.user) throw error ?? new Error("usuário não nasceu");
    users[role] = { id: date.user.id, email };
  }
  const { data: org, error } = await db
    .from("organizations")
    .insert({ slug: `sons-${SUFFIX}`, legal_name: `Loja ${SUFFIX}`, display_name: `Loja ${SUFFIX}`, onboarded_at: new Date().toISOString() })
    .select("id")
    .single();
  if (error) throw error;
  orgId = (org as { id: string }).id;
  for (const role of ["manager", "viewer"] as const) {
    const { error: e } = await db.from("user_organizations").insert({
      organization_id: orgId, user_id: users[role].id, role: role, accepted_at: new Date().toISOString(),
    });
    if (e) throw e;
  }
});

test.afterAll(async () => {
  const restantes = orgId ? await filesInBucket().catch(() => []) : [];
  if (restantes.length) await db.storage.from("org-sounds").remove(restantes);
  if (orgId) await db.from("organizations").delete().eq("id", orgId);
  for (const u of Object.values(users)) if (u.id) await db.auth.admin.deleteUser(u.id);
});

test.describe.configure({ mode: "serial" });

test("the manager changes the sound, the file that is not audio is rejected, and returns to the system file", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, "manager");
  await page.goto("/app/settings/notifications");

  const section = page.getByTestId("sons-dos-avisos");
  await expect(section).toBeVisible({ timeout: WAIT });
  await expect(section).toContainText("Stage that notifies");
  await expect(section).toContainText("Needs a person");
  await expect(page.getByTestId("som-pessoa-estado")).toHaveText("System sound");

  await page.getByTestId("som-pessoa-arquivo").setInputFiles({
    name: "nao-e-audio.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("isto não é áudio nenhum, só texto"),
  });
  await expect(page.getByText("The sound must be MP3, OGG, or WAV.")).toBeVisible({ timeout: WAIT });
  await expect(page.getByTestId("som-pessoa-estado")).toHaveText("System sound");
  expect(await soundsRecorded()).toEqual({});

  await page.getByTestId("som-pessoa-arquivo").setInputFiles({ name: "campainha.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(page.getByTestId("som-pessoa-estado")).toHaveText("Custom sound", { timeout: WAIT });
  const recorded = (await soundsRecorded()).pessoa;
  expect(recorded).toMatch(new RegExp(`^${orgId}/pessoa-[0-9a-f-]{36}\\.wav$`));
  expect(await filesInBucket()).toEqual([recorded]);
  await page.screenshot({ path: path.join(EVIDENCE, "01-som-personalizado.png"), fullPage: true });

  await page.getByTestId("som-pessoa").getByRole("button", { name: "Use the system one" }).click();
  await expect(page.getByTestId("som-pessoa-estado")).toHaveText("System sound", { timeout: WAIT });
  expect(await soundsRecorded()).toEqual({});
  expect(await filesInBucket()).toEqual([]);

  await page.getByTestId("som-pessoa-arquivo").setInputFiles({ name: "campainha.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(page.getByTestId("som-pessoa-estado")).toHaveText("Custom sound", { timeout: WAIT });
});

test("the viewer hears, but does not see how to change", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, "viewer");
  await page.goto("/app/settings/notifications");
  const row = page.getByTestId("som-pessoa");
  await expect(row).toBeVisible({ timeout: WAIT });
  await expect(page.getByTestId("som-pessoa-estado")).toHaveText("Custom sound");
  await expect(row.getByRole("button", { name: "Listen" })).toBeVisible();
  await expect(row.getByText("Change sound")).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Use the system one" })).toHaveCount(0);
  await page.screenshot({ path: path.join(EVIDENCE, "02-visualizadora.png"), fullPage: true });
});

test("with the website open, the NEW notice asking for people rings; the old one doesn't", async ({ page }) => {
  test.setTimeout(240_000);
  const { error: e0 } = await db.from("agent_inbox_items").insert({
    organization_id: orgId, kind: "handoff", severity: "warn", title: "Passagem antiga", ref_kind: "conversation", ref_id: randomUUID(),
  });
  if (e0) throw e0;

  await page.addInitScript(() => {
    const w = window as unknown as { __arquivos: string[]; __bipes: number };
    w.__arquivos = [];
    w.__bipes = 0;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      w.__arquivos.push(this.src);
      return Promise.resolve();
    };
    const Ctx = window.AudioContext;
    if (Ctx) {
      const original = Ctx.prototype.createOscillator;
      Ctx.prototype.createOscillator = function (this: AudioContext) {
        w.__bipes += 1;
        return original.call(this);
      };
    }
  });
  await signIn(page, "manager");
  await page.goto("/app/settings/notifications");
  await expect(page.getByTestId("alerts-bell")).toBeVisible({ timeout: WAIT });
  await page.waitForResponse((r) => r.url().includes("/api/v1/ai/inbox") && r.ok(), { timeout: WAIT }).catch(() => null);
  await page.waitForTimeout(2_000);
  const measure = () => page.evaluate(() => {
    const w = window as unknown as { __arquivos: string[]; __bipes: number };
    return { arquivos: [...w.__arquivos], bipes: w.__bipes };
  });
  expect(await measure(), "abrir a página com aviso antigo não toca nada").toEqual({ arquivos: [], bipes: 0 });

  const { error: e1 } = await db.from("agent_inbox_items").insert({
    organization_id: orgId, kind: "handoff", severity: "warn", title: "Passagem nova", ref_kind: "conversation", ref_id: randomUUID(),
  });
  if (e1) throw e1;
  await expect.poll(async () => (await measure()).arquivos.length, { timeout: 75_000, intervals: [2_000] }).toBe(1);
  const touched = (await measure()).arquivos[0]!;
  expect(touched, "toca o arquivo da organização, por URL assinada").toContain(`/org-sounds/${orgId}/pessoa-`);

  const { error: e2 } = await db.from("agent_inbox_items").insert({
    organization_id: orgId, kind: "other", severity: "info", title: "Negócio entrou em «Pedido confirmado»", ref_kind: "lead", ref_id: randomUUID(),
  });
  if (e2) throw e2;
  await expect.poll(async () => (await measure()).bipes, { timeout: 75_000, intervals: [2_000] }).toBeGreaterThan(0);
  expect((await measure()).arquivos, "o som da passagem não toca de novo").toHaveLength(1);
});

test("allocation, gain and loss without history arrive from the bank and appear in the app", async ({ page }) => {
  test.setTimeout(180_000);
  const evidence = path.join(process.cwd(), "evidence", "atendimento-cercas");
  fs.mkdirSync(evidence, { recursive: true });
  async function insert(table: string, values: Record<string, unknown>): Promise<string> {
    const r = await db.from(table).insert(values).select("id").single();
    if (r.error) throw r.error;
    return r.data.id as string;
  }
  const pipeline = await insert("crm_pipelines", { organization_id: orgId, name: "Avisos sem histórico", slug: `avisos-${randomUUID().replaceAll("-", "")}` });
  const stages = {
    open: await insert("crm_stages", { organization_id: orgId, pipeline_id: pipeline, name: "Income", slug: "entrada", position: 1 }),
    won: await insert("crm_stages", { organization_id: orgId, pipeline_id: pipeline, name: "Won", slug: "ganho", position: 2, is_won: true }),
    lost: await insert("crm_stages", { organization_id: orgId, pipeline_id: pipeline, name: "Perda", slug: "perda", position: 3, is_lost: true }),
  };
  const created: string[] = [];
  await signIn(page, "manager");
  try {
    for (const [status, titulo] of [["open", "Lead assigned to you"], ["won", "Lead won"], ["lost", "Lead lost"]] as const) {
      const name = `Primeira mudança ${status} ${randomUUID().slice(0, 8)}`;
      const lead = await insert("crm_leads", {
        organization_id: orgId, pipeline_id: pipeline, stage_id: stages.open, title: name,
        owner_user_id: null, status: "open",
      });
      created.push(lead);
      await page.goto("about:blank");
      let channelAssinado = false;
      page.on("websocket", socket => {
        socket.on("framereceived", frame => {
          try {
            const msg = JSON.parse(String(frame.payload)) as unknown;
            const topic = Array.isArray(msg) ? msg[2] : (msg as { topic?: unknown }).topic;
            const event = Array.isArray(msg) ? msg[3] : (msg as { event?: unknown }).event;
            const payload = (Array.isArray(msg) ? msg[4] : (msg as { payload?: unknown }).payload) as { status?: string } | undefined;
            if (typeof topic === "string" && topic.includes(`alerts-leads-${orgId}`) && event === "phx_reply" && payload?.status === "ok") channelAssinado = true;
          } catch { /* a frame without JSON is not the expected confirmation */ }
        });
      });
      await page.goto(`/app/pipelines/${pipeline}`);
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: WAIT });
      await expect.poll(() => channelAssinado, { timeout: WAIT }).toBe(true);
      const query = page.waitForResponse(r => r.url().endsWith(`/leads/${lead}/eventos`) && r.request().method() === "GET");
      const change = await db.from("crm_leads").update({
        owner_user_id: users.manager.id, owner_kind: "user", stage_id: stages[status],
        ...(status === "lost" ? { lost_reason: "other" } : {}),
      }).eq("organization_id", orgId).eq("id", lead).select("updated_at,status,closed_at").single();
      expect(change.error).toBeNull();
      expect(change.data?.status).toBe(status);
      if (status === "open") expect(change.data?.closed_at).toBeNull();
      else expect(change.data?.closed_at).toEqual(expect.any(String));
      const response = await query;
      expect(response.status()).toBe(200);
      const body = await response.json() as { data: { eventos: { event_type: string; created_at: string }[] } };
      const expected = status === "open" ? "lead.assigned" : `lead.${status}`;
      expect(body.data.eventos.some(e => e.event_type === expected)).toBe(true);
      const notice = page.locator("[data-sonner-toast]").filter({ hasText: titulo }).filter({ hasText: name });
      await expect(notice).toBeVisible({ timeout: WAIT });
      await page.screenshot({ path: path.join(evidence, `aviso-${status}-sem-historico.png`), fullPage: true });
    }
  } finally {
    if (created.length) expect((await db.from("crm_leads").delete().eq("organization_id", orgId).in("id", created)).error).toBeNull();
    expect((await db.from("crm_stages").delete().eq("organization_id", orgId).eq("pipeline_id", pipeline)).error).toBeNull();
    expect((await db.from("crm_pipelines").delete().eq("organization_id", orgId).eq("id", pipeline)).error).toBeNull();
  }
});
