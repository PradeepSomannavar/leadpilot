import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

const THRESHOLD_MIN = 5;

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
  elegibilidade?: { channel_session_id: string; credential_id: string };
}

let creds: Creds;

function seedBase(): void {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  const current = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!current.elegibilidade) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-elegibilidade.ts"], { stdio: "inherit" });
  }
  creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!creds.elegibilidade) {
    throw new Error("bloco `elegibilidade` ausente após seed — veja a saída de seed-e2e-elegibilidade.ts");
  }
}

function internalSecret(): string {
  const s = carregarEnvLocal().INTERNAL_SECRET?.trim();
  if (!s) throw new Error("INTERNAL_SECRET ausente no ambiente (.env.e2e / .env.local)");
  return s;
}

function helper<T = unknown>(...args: string[]): T {
  const stdout = execFileSync("npx", ["tsx", "scripts/e2e-elegibilidade-helpers.ts", ...args], {
    encoding: "utf8",
  });
  const last = stdout.trim().split("\n").filter(Boolean).pop();
  if (!last) throw new Error(`helper ${args[0]} não imprimiu JSON`);
  return JSON.parse(last) as T;
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto(`${APP_URL}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

function graphMinimum(): unknown {
  const post = (y: number) => ({ x: 0, y });
  return {
    nodes: [
      { id: "t1", type: "trigger", label: "Start", position: post(0), config: {} },
      { id: "w1", type: "wait", label: "Wait", position: post(120), config: { mode: "fixed", duration_ms: 300_000 } },
      {
        id: "a1",
        type: "action",
        label: "Message",
        position: post(240),
        config: { mode: "ai_message", prompt_hint: "Pergunte com simpatia se ainda há interesse." },
      },
      { id: "end1", type: "end", label: "End", position: post(360), config: { outcome: "exhausted" } },
    ],
    edges: [
      { id: "edge1", source: "t1", target: "w1", priority: 0, condition: { type: "always" } },
      { id: "edge2", source: "w1", target: "a1", priority: 0, condition: { type: "always" } },
      { id: "edge3", source: "a1", target: "end1", priority: 0, condition: { type: "always" } },
    ],
  };
}

async function publishFlowOfSilence(page: Page): Promise<string> {
  const create = await page.request.post(`${APP_URL}/api/v1/ai/followup-flows`, {
    data: { name: `E2E Silêncio Elegibilidade ${Date.now()}` },
  });
  expect(create.status(), await create.text()).toBe(201);
  const pointerId = ((await create.json()) as { data: { id: string } }).data.id;

  const patch = await page.request.patch(`${APP_URL}/api/v1/ai/followup-flows/${pointerId}`, {
    data: {
      draft_graph: graphMinimum(),
      trigger_config: { kind: "silence", params: { threshold_minutes: THRESHOLD_MIN } },
    },
  });
  expect(patch.status(), await patch.text()).toBe(200);

  const publish = await page.request.post(`${APP_URL}/api/v1/ai/followup-flows/${pointerId}/publish`);
  expect(publish.status(), await publish.text()).toBe(200);
  return pointerId;
}

async function runCronOfFollowup(): Promise<void> {
  const res = await fetch(`${APP_URL}/api/v1/cron/followup-flow-worker`, {
    method: "POST",
    headers: { Authorization: `Bearer ${internalSecret()}` },
  });
  expect(res.ok, `cron followup-flow-worker: ${res.status}`).toBeTruthy();
}

test.describe("J20.12 — automatic follow-up respects the gate", () => {
  test.describe.configure({ timeout: 240_000 });
  test.use({ actionTimeout: 15_000 });

  test.beforeAll(() => {
    seedBase();
  });

  test("authorized muffler → winds; muffler NOT authorized → does not wind", async ({ page }) => {
    let pointerId = "";
    let agentId = "";
    let authorizedId = "";
    let withoutAuthorizationId = "";

    try {
      await login(page, creds.users.manager!.email);

      pointerId = await publishFlowOfSilence(page);
      agentId = helper<{ agentId: string }>("publish-agent", pointerId).agentId;

      const a = helper<{ contactId: string }>("seed-silent-contact", "1", String(THRESHOLD_MIN));
      const b = helper<{ contactId: string }>("seed-silent-contact", "0", String(THRESHOLD_MIN));
      authorizedId = a.contactId;
      withoutAuthorizationId = b.contactId;

      for (let i = 0; i < 3; i++) {
        await runCronOfFollowup();
        await page.waitForTimeout(800);
      }

      await expect
        .poll(() => helper<{ id: string } | null>("enrollment-for-contact", authorizedId), {
          timeout: 20_000,
          message: "contato silencioso AUTORIZADO tem de ser enrolado pela varredura",
        })
        .not.toBeNull();

      expect(
        helper<{ id: string } | null>("enrollment-for-contact", withoutAuthorizationId),
        "contato silencioso NÃO autorizado, no canal com gate: a varredura NÃO enrola",
      ).toBeNull();
    } finally {
      for (const id of [authorizedId, withoutAuthorizationId]) {
        if (id) {
          try {
            helper("cleanup-contact", id);
          } catch (e) {
            console.error("[cleanup] contato falhou:", e);
          }
        }
      }
      if (pointerId) {
        try {
          helper("cleanup-flow", pointerId);
        } catch (e) {
          console.error("[cleanup] cleanup-flow falhou:", e);
        }
      }
      if (agentId) {
        try {
          helper("archive-agent", agentId);
        } catch (e) {
          console.error("[cleanup] archive-agent falhou:", e);
        }
      }
    }
  });
});
