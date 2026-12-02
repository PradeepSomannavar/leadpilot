import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const ROOT = path.resolve(__dirname, "../..");
const NAME_OF_FLOW = "Fluxo publicado por fora (QA visual)";

const GRAPH_IN_AR = {
  nodes: [
    { id: "n1", type: "trigger", label: "Começo publicado", position: { x: 0, y: 0 }, config: {} },
    {
      id: "n2",
      type: "wait",
      label: "Aguardar 10 min",
      position: { x: 260, y: 0 },
      config: { mode: "fixed", duration_ms: 600_000 },
    },
    {
      id: "n3",
      type: "end",
      label: "Fim publicado",
      position: { x: 520, y: 0 },
      config: { outcome: "converted" },
    },
  ],
  edges: [
    { id: "e1", source: "n1", target: "n2", priority: 0, condition: { type: "always" } },
    { id: "e2", source: "n2", target: "n3", priority: 0, condition: { type: "always" } },
  ],
};

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string } | undefined>;
}

function admin() {
  const c = credenciaisSupabaseDeTeste();
  return createClient(c.url, c.serviceRole, { auth: { persistSession: false } });
}

async function signIn(page: Page, creds: Creds) {
  const user = creds.users.manager!;
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

test("the flow published outside the constructor opens with the nodes that are in the air", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const creds = JSON.parse(
    fs.readFileSync(path.join(ROOT, ".e2e-creds.json"), "utf8"),
  ) as Creds;
  const db = admin();

  await db
    .from("followup_flow_pointers")
    .delete()
    .eq("organization_id", creds.org_id)
    .eq("name", NAME_OF_FLOW);

  const { data: pointer, error: errorPointer } = await db
    .from("followup_flow_pointers")
    .insert({
      organization_id: creds.org_id,
      name: NAME_OF_FLOW,
      status: "active",
      draft_graph: null,
      trigger_config: { kind: "manual" },
    } as never)
    .select("id")
    .single();
  if (errorPointer) throw new Error(`followup_flow_pointers: ${errorPointer.message}`);
  const pointerId = (pointer as { id: string }).id;

  const { data: version, error: errorVersion } = await db
    .from("followup_flow_versions")
    .insert({
      organization_id: creds.org_id,
      pointer_id: pointerId,
      graph: GRAPH_IN_AR,
    } as never)
    .select("id")
    .single();
  if (errorVersion) throw new Error(`followup_flow_versions: ${errorVersion.message}`);

  await db
    .from("followup_flow_pointers")
    .update({ active_version_id: (version as { id: string }).id } as never)
    .eq("id", pointerId);

  const { data: checked } = await db
    .from("followup_flow_pointers")
    .select("draft_graph, active_version_id")
    .eq("id", pointerId)
    .single();
  expect(
    (checked as { draft_graph: unknown }).draft_graph,
    "o rascunho não está nulo — o cenário do defeito não foi montado",
  ).toBeNull();

  await signIn(page, creds);
  await page.goto(`/app/ai/followups/${pointerId}`);
  await expect(page.getByTestId("flow-builder-shell")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByTestId("flow-canvas")).toBeVisible({ timeout: 20_000 });

  const cards = page.locator('[data-testid^="node-card-"]');
  await expect(
    cards.first(),
    "o construtor abriu VAZIO num fluxo que está publicado e rodando",
  ).toBeVisible({ timeout: 20_000 });
  expect(
    await cards.count(),
    "o canvas não desenhou os três nós da versão que está no ar",
  ).toBe(3);

  await expect(page.getByTestId("node-card-n1")).toContainText("Começo publicado");
  await expect(page.getByTestId("node-card-n3")).toContainText("Fim publicado");

  const area = await page
    .getByTestId("node-card-n2")
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.width * r.height;
    });
  expect(area, "o nó está no DOM mas não tem área na tela").toBeGreaterThan(1000);

  await page.screenshot({
    path: path.join(ROOT, "evidence/followup-publicado-abre-cheio.png"),
  });
});
