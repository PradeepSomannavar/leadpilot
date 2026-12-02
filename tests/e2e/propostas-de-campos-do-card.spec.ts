import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { createClient } from "@supabase/supabase-js";
import pg from "pg";

import { credenciaisSupabaseDeTeste, destinoEhLocal } from "../../scripts/lib/env-de-teste";
import { vencePropostasDeCampo } from "../../lib/leads/proposta-de-campos-por-documento";
import { pgComoSupabase } from "../pg-como-supabase";
import { test, expect, type Locator, type Page } from "./helpers/test";

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string }>;
}

const file = join(process.cwd(), ".e2e-creds.json");
let creds: Creds;
let bearer: string;
let pipelineId: string;
let stageId: string;
function customerOfProof(url: string, key: string) {
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}
let admin: ReturnType<typeof customerOfProof>;
let pool: pg.Pool;
const fields = [
  { key: "medida", label: "Medida do documento", type: "number" },
  { key: "localizador", label: "Localizador do documento", type: "text" },
];

test.describe.configure({ timeout: 90_000 });

test.beforeAll(async () => {
  const environment = credenciaisSupabaseDeTeste();
  if (!destinoEhLocal(environment.url)) throw new Error("A prova exige Supabase local de teste.");
  if (!environment.dbUrl || !destinoEhLocal(environment.dbUrl)) throw new Error("A corrida exige Postgres local de teste.");
  if (!existsSync(file)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  creds = JSON.parse(readFileSync(file, "utf8")) as Creds;
  pool = new pg.Pool({ connectionString: environment.dbUrl, max: 3 });
  admin = customerOfProof(environment.url, environment.serviceRole);
  execFileSync("npx", ["tsx", "scripts/seed-e2e-agente-mcp.ts"], { stdio: "inherit" });
  bearer = (JSON.parse(readFileSync(".e2e-agente-mcp.json", "utf8")) as { bearer: string }).bearer;
  const stamp = Date.now();
  const { data: pipeline, error } = await admin.from("crm_pipelines").insert({
    organization_id: creds.org_id, name: `Propostas documento ${stamp}`,
    slug: `propostas-doc-${stamp}`, settings: { fields: fields },
  }).select("id").single();
  if (error) throw new Error(`Funil da prova: ${error.message}`);
  pipelineId = pipeline!.id as string;
  const { data: stage, error: stageError } = await admin.from("crm_stages").insert({
    organization_id: creds.org_id, pipeline_id: pipelineId,
    name: "Income", slug: "entrada", position: 1000,
  }).select("id").single();
  if (stageError) throw new Error(`Etapa da prova: ${stageError.message}`);
  stageId = stage!.id as string;
});

test.afterAll(async () => {
  if (!pipelineId) { await pool?.end(); return; }
  await admin.from("crm_leads").delete().eq("organization_id", creds.org_id).eq("pipeline_id", pipelineId);
  await admin.from("crm_stages").delete().eq("organization_id", creds.org_id).eq("pipeline_id", pipelineId);
  await admin.from("crm_pipelines").delete().eq("organization_id", creds.org_id).eq("id", pipelineId);
  await pool.end();
});

async function login(page: Page, role: "manager" | "viewer"): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users[role]!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/);
}

async function scenario(page: Page, value = "1,234") {
  const titulo = `Documento sintético ${Date.now()} ${Math.random().toString(36).slice(2, 6)}`;
  const { data: lead, error } = await admin.from("crm_leads").insert({
    organization_id: creds.org_id, pipeline_id: pipelineId, stage_id: stageId,
    title: titulo,
    custom_fields: { medida: 0, localizador: "ANTES" },
  }).select("id").single();
  if (error) throw new Error(`Negócio da prova: ${error.message}`);
  const leadId = lead!.id as string;
  const response = await page.request.post("/api/mcp", {
    headers: { authorization: `Bearer ${bearer}`, accept: "application/json, text/event-stream" },
    data: {
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "crm_propose_lead_fields_from_document", arguments: {
        lead_id: leadId,
        campos: [
          { campo: "medida", valor: value, trecho: `Medida no documento sintético: ${value}` },
          { campo: "localizador", valor: "NOVO123", trecho: "Localizador no documento sintético: NOVO123" },
        ],
      } },
    },
  });
  expect(response.status()).toBe(200);
  const text = await response.text();
  const dateLine = text.split("\n").find((l) => l.startsWith("data:"));
  const envelope = JSON.parse(dateLine ? dateLine.slice(5).trim() : text);
  expect(envelope.error).toBeUndefined();
  expect(envelope.result.isError).not.toBe(true);
  const result = JSON.parse(envelope.result.content[0].text) as {
    propostas_criadas: { id: string; campo: string; valorProposto: unknown }[];
  };
  expect(result.propostas_criadas).toHaveLength(2);
  const measurement = result.propostas_criadas.find((p) => p.campo === "medida")!;
  expect(measurement.valorProposto).toBe(1.234);
  await expect.poll(async () => {
    const { data: date } = await admin.from("crm_leads").select("custom_fields").eq("id", leadId).single();
    return date?.custom_fields;
  }).toEqual({ medida: 0, localizador: "ANTES" });
  return { leadId, titulo, medidaId: measurement.id };
}

async function open(page: Page, titulo: string): Promise<Locator> {
  await page.goto(`/app/pipelines/${pipelineId}`);
  const card = page.getByRole("group", { name: `Negócio: ${titulo}` });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: titulo, exact: true }).click();
  const dialog = page.getByRole("dialog");
  const section = dialog.getByRole("button", { name: /Dados do negócio/ });
  if (await section.getAttribute("aria-expanded") === "false") await section.click();
  await expect(dialog.locator('[data-peca="revisao-do-documento"]')).toBeVisible();
  return dialog;
}

async function recorded(leadId: string): Promise<unknown> {
  const { data: date, error } = await admin.from("crm_leads").select("custom_fields")
    .eq("organization_id", creds.org_id).eq("id", leadId).single();
  if (error) throw new Error(error.message);
  return date!.custom_fields;
}

test("manager checks origin, saves the number shown and discards the other field", async ({ page }) => {
  await login(page, "manager");
  const c = await scenario(page);
  const dialog = await open(page, c.titulo);
  const number = dialog.locator('[data-proposta="medida"]');
  const fieldOfCard = dialog.getByRole("spinbutton", { name: "Medida do documento", exact: true });
  await expect(fieldOfCard).toHaveValue("0");
  await expect(number).toContainText("Medida no documento sintético: 1,234");
  await expect(number.getByRole("textbox", { name: "Corrigir Medida do documento" })).toHaveValue("1.234");
  await page.screenshot({ path: "evidence/propostas-3476/01-revisao-sintetica.png", fullPage: true });
  await number.getByRole("button", { name: "That's correct, save", exact: true }).click();
  await expect(number).toHaveCount(0);
  await expect.poll(() => recorded(c.leadId)).toEqual({ medida: 1.234, localizador: "ANTES" });
  await expect(fieldOfCard).toHaveValue("1.234");
  await dialog.locator('[data-proposta="localizador"]').getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog.locator('[data-peca="revisao-do-documento"]')).toHaveCount(0);
  await expect.poll(() => recorded(c.leadId)).toEqual({ medida: 1.234, localizador: "ANTES" });
  await fieldOfCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "evidence/propostas-3476/02-decidida-sintetica.png", fullPage: true });
});

test("entered correction is confirmed by the actual form", async ({ page }) => {
  await login(page, "manager");
  const c = await scenario(page);
  const dialog = await open(page, c.titulo);
  const number = dialog.locator('[data-proposta="medida"]');
  await number.getByRole("textbox", { name: "Corrigir Medida do documento" }).fill("9,876");
  await number.getByRole("button", { name: "That's correct, save", exact: true }).click();
  await expect.poll(() => recorded(c.leadId)).toEqual({ medida: 9.876, localizador: "ANTES" });
});

test("viewer reads the proposal, without action on the screen or authorization to decide", async ({ page }) => {
  await login(page, "viewer");
  const c = await scenario(page);
  const dialog = await open(page, c.titulo);
  const review = dialog.locator('[data-peca="revisao-do-documento"]');
  await expect(review).toContainText("NOVO123");
  await expect(review.getByRole("button", { name: "That's correct, save", exact: true })).toHaveCount(0);
  const r = await page.request.post(`/api/v1/leads/${c.leadId}/field-proposals/${c.medidaId}`, {
    data: { decision: "accept" },
  });
  expect(r.status()).toBe(403);
  await expect.poll(() => recorded(c.leadId)).toEqual({ medida: 0, localizador: "ANTES" });
  await page.screenshot({ path: "evidence/propostas-3476/03-leitura-sintetica.png", fullPage: true });
});

test("old review receives 409 after someone else decides and preserves the card", async ({ page }) => {
  await login(page, "manager");
  const c = await scenario(page);
  const dialog = await open(page, c.titulo);
  const r = await page.request.post(`/api/v1/leads/${c.leadId}/field-proposals/${c.medidaId}`, {
    data: { decision: "dismiss" },
  });
  expect(r.status()).toBe(200);
  await dialog.locator('[data-proposta="medida"]').getByRole("button", { name: "That's correct, save", exact: true }).click();
  await expect(dialog).toContainText("This suggestion has already been decided.");
  await expect.poll(() => recorded(c.leadId)).toEqual({ medida: 0, localizador: "ANTES" });
});

async function waitOrdersBlocked(quantity: number, lock: pg.PoolClient): Promise<void> {
  const { rows: connection } = await lock.query<{ pid: number }>("select pg_backend_pid() as pid");
  const pid = connection[0]!.pid;
  await expect.poll(async () => {
    const { rows } = await pool.query<{ total: string }>(`with recursive bloqueados(pid) as (
      select a.pid from pg_stat_activity a where $1=any(pg_blocking_pids(a.pid))
      union
      select a.pid from pg_stat_activity a
        join bloqueados b on b.pid=any(pg_blocking_pids(a.pid))
    )
    select count(*)::text as total from pg_stat_activity a
      join bloqueados b on b.pid=a.pid
      where a.wait_event_type='Lock' and a.query ilike '%lead_field_proposals%'`, [pid]);
    return Number(rows[0]!.total);
  }, { timeout: 20_000 }).toBeGreaterThanOrEqual(quantity);
}

test("two decisions that read pending dispute the same line: only one writes", async ({ page }) => {
  await login(page, "manager");
  const c = await scenario(page);
  const lock = await pool.connect();
  let responses: Promise<Awaited<ReturnType<typeof page.request.post>>[]> | undefined;
  try {
    await lock.query("begin");
    await lock.query("select id from public.lead_field_proposals where id=$1 for update", [c.medidaId]);
    responses = Promise.all(["accept", "dismiss"].map((decision) =>
      page.request.post(`/api/v1/leads/${c.leadId}/field-proposals/${c.medidaId}`, { data: { decision } })));
    await waitOrdersBlocked(2, lock);
    await lock.query("commit");
    const received = await responses;
    expect(received.map((r) => r.status()).sort()).toEqual([200, 409]);
    const { data: date } = await admin.from("lead_field_proposals").select("status").eq("id", c.medidaId).single();
    expect(await recorded(c.leadId)).toEqual({
      medida: date!.status === "accepted" ? 1.234 : 0, localizador: "ANTES",
    });
  } finally {
    await lock.query("rollback");
    lock.release();
    await responses?.catch(() => undefined);
  }
});

test("expiration expires between read and write commit", async ({ page }) => {
  await login(page, "manager");
  const c = await scenario(page);
  const lock = await pool.connect();
  let responseLocal: ReturnType<typeof page.request.post> | undefined;
  try {
    await lock.query("begin");
    await lock.query(`update public.lead_field_proposals set
      proposed_at=now()-interval '8 days', expires_at=now()-interval '1 day' where id=$1`, [c.medidaId]);
    const transport = pgComoSupabase({ query: lock.query.bind(lock) } as pg.Pool);
    expect((await vencePropostasDeCampo(transport, creds.org_id, new Date())).vencidas).toBe(1);
    responseLocal = page.request.post(`/api/v1/leads/${c.leadId}/field-proposals/${c.medidaId}`, {
      data: { decision: "accept" },
    });
    await waitOrdersBlocked(1, lock);
    await lock.query("commit");
    expect((await responseLocal).status()).toBe(409);
    expect(await recorded(c.leadId)).toEqual({ medida: 0, localizador: "ANTES" });
    const { data: date } = await admin.from("lead_field_proposals").select("status").eq("id", c.medidaId).single();
    expect(date!.status).toBe("expired");
  } finally {
    await lock.query("rollback");
    lock.release();
    await responseLocal?.catch(() => undefined);
  }
});
