import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";

import { openCard, jevCredentials, resetJev } from "./helpers/jev";
import { readCredentials, loginAsAdmin, type E2eCredentials } from "./helpers/login-admin";

const BASE_OF_JEV = process.env.JEV_API_BASE_URL ?? "";
const KEY_OF_DOUBLE = "apikey_e2e_duble_do_jev_0123456789abcdef";
const FILE_OF_CALLS = path.join(os.tmpdir(), `duble-jev-followup-${process.pid}.json`);
const suffix = String(Date.now()).slice(-6);

const NOT_WHEEL_WITHOUT_FLOW =
  "Doesn't run right now: no published follow-up has the “Classify (AI)” step with two or more outputs. Jev only reads the client's reply where your usual AI chooses between outputs — publish a flow with that step in Follow-ups.";
const BY_THAT_ONLY_OBSERVE =
  "In this version, Jev only observes this task: the flow output is always chosen by your usual AI, and there is no way to let Jev decide. The chosen output changes the client's path through the flow, so first we measure, with real replies, how often the two agree.";
const AGREEMENT_EMPTY =
  "There are no messages measured by both yet. The comparison will appear here as soon as there are.";

const { url, serviceRole } = testSupabaseCredentials();
const admin = createClient(url, serviceRole, { auth: { persistSession: false } });

let double: ChildProcess | null = null;
let creds: E2eCredentials;
let orgId = "";
const published: string[] = [];

async function ok<T>(p: PromiseLike<{ error: { message: string } | null; data?: T }>, that: string): Promise<void> {
  const { error } = await p;
  if (error) throw new Error(`${that}: ${error.message}`);
}

function classifyBetweenExits(version: unknown): boolean {
  type Graph = { nodes?: Array<{ type?: string; config?: { classes?: unknown } }> };
  const inValue = (version as { graph?: Graph } | null)?.graph?.nodes;
  return (inValue ?? []).some((n) => n.type === "ai_classify" && Array.isArray(n.config?.classes) && n.config.classes.length >= 2);
}

function graphThatClassify(exits: readonly string[]): object {
  const P = { x: 0, y: 0 };
  return {
    nodes: [
      { id: "trigger-1", type: "trigger", label: "Start", position: P, config: {} },
      {
        id: "classify-1",
        type: "ai_classify",
        label: "Classify reply",
        position: P,
        config: { classes: [...exits], grace_timeout_ms: 86_400_000 },
      },
      ...exits.map((s) => ({ id: `end-${s}`, type: "end", label: s, position: P, config: { outcome: "converted" } })),
      { id: "end-sem-resposta", type: "end", label: "No response", position: P, config: { outcome: "exhausted" } },
      { id: "end-outros", type: "end", label: "Outros", position: P, config: { outcome: "exhausted" } },
    ],
    edges: [
      { id: "edge-inicio", source: "trigger-1", target: "classify-1", priority: 0, condition: { type: "always" } },
      ...exits.map((s) => ({
        id: `edge-${s}`,
        source: "classify-1",
        target: `end-${s}`,
        priority: 0,
        condition: { type: "class_match", value: s },
      })),
      {
        id: "edge-sem-resposta",
        source: "classify-1",
        target: "end-sem-resposta",
        priority: 0,
        condition: { type: "class_match", value: "no_reply" },
      },
      { id: "edge-outros", source: "classify-1", target: "end-outros", priority: 0, condition: { type: "always" } },
    ],
  };
}

async function publishFollowup(page: Page, name: string, exits: readonly string[]): Promise<void> {
  const created = await page.request.post("/api/v1/ai/followup-flows", { data: { name: name } });
  expect(created.status(), "o follow-up não foi criado").toBe(201);
  const { id } = ((await created.json()) as { data: { id: string } }).data;
  published.push(id);
  const recorded = await page.request.patch(`/api/v1/ai/followup-flows/${id}`, {
    data: { draft_graph: graphThatClassify(exits) },
  });
  expect(recorded.status(), "o rascunho não foi gravado").toBe(200);
  const publicou = await page.request.post(`/api/v1/ai/followup-flows/${id}/publish`, { data: {} });
  expect(publicou.status(), `o publicar recusou: ${await publicou.text()}`).toBe(200);
}

async function withoutSortInOrganization(page: Page): Promise<void> {
  const active = await admin
    .from("followup_flow_pointers")
    .select("id, versao:followup_flow_versions!followup_flow_pointers_active_version_id_fkey(graph)")
    .eq("organization_id", orgId)
    .eq("status", "active");
  if (active.error) throw new Error(`ler os follow-ups ativos: ${active.error.message}`);
  for (const f of (active.data ?? []) as Array<{ id: string; versao: unknown }>) {
    if (!classifyBetweenExits(f.versao)) continue;
    const r = await page.request.post(`/api/v1/ai/followup-flows/${f.id}/disable`, { data: {} });
    expect(r.status(), `desativar o follow-up ${f.id}`).toBe(200);
  }

  const live = await admin
    .from("followup_enrollments")
    .select("id, status, versao:followup_flow_versions(graph)")
    .eq("organization_id", orgId)
    .not("status", "in", "(completed,cancelled,dead)");
  if (live.error) throw new Error(`ler as inscrições vivas: ${live.error.message}`);
  for (const e of (live.data ?? []) as Array<{ id: string; status: string; versao: unknown }>) {
    if (!classifyBetweenExits(e.versao)) continue;
    const r = await page.request.post(`/api/v1/ai/followups/enrollments/${e.id}/cancel`, { data: {} });
    expect(r.status(), `cancelar a inscrição ${e.id} (status ${e.status})`).toBe(200);
  }
}

test.describe("Jev — the response to the follow-up, on the screen", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeAll(async () => {
    let target: URL;
    try {
      target = new URL(BASE_OF_JEV);
    } catch {
      throw new Error("JEV_API_BASE_URL ausente no ambiente do teste. Rode `pnpm e2e:env`.");
    }
    expect(target.hostname, "o Jev da suíte tem de apontar para o dublê local").toBe("127.0.0.1");

    fs.rmSync(FILE_OF_CALLS, { force: true });
    double = spawn(process.execPath, ["scripts/duble-jev-e2e.mjs"], {
      env: {
        ...process.env,
        DUBLE_JEV_PORTA: target.port,
        DUBLE_JEV_HOST: target.hostname,
        DUBLE_JEV_CHAVE: KEY_OF_DOUBLE,
        DUBLE_JEV_ARQUIVO: FILE_OF_CALLS,
      },
      stdio: "inherit",
    });
    await expect
      .poll(
        async () => {
          try {
            const r = await fetch(`${BASE_OF_JEV}/__duble/saude`);
            return ((await r.json()) as { arquivo?: string }).arquivo ?? null;
          } catch {
            return null;
          }
        },
        { timeout: 15_000, message: "o dublê do Jev não subiu (porta ocupada?)" },
      )
      .toBe(FILE_OF_CALLS);
    creds = readCredentials();
  });

  test.afterAll(async () => {
    double?.kill("SIGTERM");
    fs.rmSync(FILE_OF_CALLS, { force: true });
    if (published.length > 0) {
      await ok(
        admin.from("followup_flow_pointers").update({ status: "disabled" } as never).in("id", published),
        "desativar os follow-ups da spec",
      );
    }
    if (orgId) await resetJev(orgId);
  });

  test("[P1] the follow-up task only runs with a Classify with two outputs — and then it just observes, without the decide button", async ({
    page,
  }) => {
    creds = await loginAsAdmin(page, creds);
    orgId = jevCredentials().orgId;
    await resetJev(orgId);
    await ok(
      admin.from("jev_observacoes").delete().eq("organization_id", orgId).eq("tarefa", "followup"),
      "limpar as observações da tarefa do follow-up",
    );
    await withoutSortInOrganization(page);

    await test.step("the stunt key, tested, and Jev connected with the acceptance", async () => {
      const created = await page.request.post("/api/v1/ai/credentials", {
        data: { provider: "typesafe", label: "Jev do follow-up", api_key: KEY_OF_DOUBLE },
      });
      expect(created.status(), "a chave não foi cadastrada").toBe(201);
      await expect(async () => {
        const r = await page.request.get("/api/v1/ai/jev");
        expect(((await r.json()) as { data: { chave: { validada: boolean } } }).data.chave.validada).toBe(true);
      }).toPass({ timeout: 30_000, intervals: [1_000, 2_000] });
      const called = await page.request.patch("/api/v1/ai/jev", { data: { ligado: true, aceite_lgpd: true } });
      expect(called.status(), "o Jev não ligou").toBe(200);
    });

    async function waitNotWheel(): Promise<void> {
      const card = await openCard(page);
      await expect(card).toHaveAttribute("data-estado", /^(observando|sozinho)$/);
      const row = card.getByTestId("jev-tarefa-followup");
      await expect(row).toContainText("Read the follow-up reply");
      await expect(row).toHaveAttribute("data-estado", "observando");
      await expect(row.getByText("Doesn't run", { exact: true })).toBeVisible();
      await expect(row).not.toContainText("Only observes");
      await expect(card.getByTestId("jev-sem-fluxo-followup")).toContainText(NOT_WHEEL_WITHOUT_FLOW);
      await expect(
        card.getByTestId("jev-sem-fluxo-followup").getByRole("link", { name: "Open follow-ups" }),
      ).toHaveAttribute("href", "/app/ai/followups");
      await expect(card.getByTestId("jev-so-observa-followup")).toHaveCount(0);
      await expect(card.getByTestId("jev-concordancia-followup")).toHaveCount(0);
      await expect(row.getByRole("button", { name: "Pause this task" })).toBeVisible();
      await expect(row.getByRole("button", { name: "Let Jev decide" })).toHaveCount(0);
    }

    await test.step("no follow-up with Classify: 'Doesn't run', why and the door to Follow-ups", async () => {
      await waitNotWheel();
      await page.screenshot({ path: "evidence/jev/followup-nao-roda.png", fullPage: true });
    });

    await test.step("control: a Sort from a published output does not take the task out of 'Does not run'", async () => {
      await publishFollowup(page, `Jev follow-up uma saída ${suffix}`, ["quer"]);
      await waitNotWheel();
    });

    await test.step("with a Classification of two outputs published: 'Just observe', why, and without deciding", async () => {
      await publishFollowup(page, `Jev follow-up duas saídas ${suffix}`, ["quer", "nao_quer"]);
      const card = await openCard(page);
      const row = card.getByTestId("jev-tarefa-followup");
      await expect(row).toHaveAttribute("data-estado", "observando");
      await expect(row.getByText("Only observes", { exact: true })).toBeVisible();
      await expect(row).not.toContainText("Doesn't run");
      await expect(card.getByTestId("jev-sem-fluxo-followup")).toHaveCount(0);
      await expect(card.getByTestId("jev-so-observa-followup")).toHaveText(BY_THAT_ONLY_OBSERVE);
      await expect(card.getByTestId("jev-nova-followup")).toHaveText(
        "Started on its own, only observing: nothing changes for the client.",
      );
      await expect(card.getByTestId("jev-concordancia-followup")).toHaveText(AGREEMENT_EMPTY);
      await expect(row.getByRole("button", { name: "Pause this task" })).toBeVisible();
      await expect(row.getByRole("button", { name: "Let Jev decide" })).toHaveCount(0);
      await page.screenshot({ path: "evidence/jev/followup-so-observa.png", fullPage: true });
    });
  });
});
