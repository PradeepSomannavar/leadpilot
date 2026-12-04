import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
}

function loadCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

function envLocal(): Record<string, string> {
  return carregarEnvLocal();
}

const NOTICE =
  /(offline|sem conex|desconect|reconect|desatualiz|atualiz(ando|e a p)|tempo real|ao vivo|pausad|erro de conex|sem sinal|parad)/i;

function isDelivery(bruto: string): boolean {
  try {
    const q: unknown = JSON.parse(bruto);
    return Array.isArray(q) && q[3] === "postgres_changes";
  } catch {
    return false;
  }
}

test.describe("silent real-time degradation", () => {
  test("with the delivery dead, the screen warns that it may be out of date", async ({ page }) => {
    test.setTimeout(150_000);
    test.fail(
      process.env.CERCA_CRUA !== "1",
      "LACUNA CONHECIDA, não regressão: nenhuma superfície avisa quando a entrega " +
        "de postgres_changes morre. O único estado publicado descreve a ASSINATURA " +
        "e diz 'subscribed' com a entrega morta. Falta um refetch de segurança que " +
        "sirva de detector. Quando existir, este teste passa e vira vermelho aqui — " +
        "é a catraca: alguém tem de remover este test.fail conscientemente.",
    );

    const creds = loadCreds();
    const env = envLocal();
    const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    let engolidos = 0;
    let quadrosTotals = 0;
    await page.routeWebSocket(/realtime/i, (route) => {
      const server = route.connectToServer();
      route.onMessage((m) => server.send(m));
      server.onMessage((m) => {
        quadrosTotals++;
        if (isDelivery(String(m))) {
          engolidos++;
          return;
        }
        route.send(m);
      });
    });

    await page.goto("/login");
    await page.getByLabel(/e-?mail/i).fill(creds.users.manager!.email);
    await page.getByLabel(/senha/i).fill(creds.password);
    await page.getByRole("button", { name: /^(entrar|acessar)$/i }).click();
    await page.waitForURL(/\/app\//, { timeout: 30_000 });

    const { data: pipes } = await admin
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", creds.org_id)
      .order("created_at")
      .limit(1);
    const pipelineId = ((pipes ?? [])[0] as { id: string }).id;
    await page.goto(`/app/pipelines/${pipelineId}`);
    await page.waitForTimeout(4000);

    const { data: leads } = await admin
      .from("crm_leads")
      .select("id,title")
      .eq("pipeline_id", pipelineId)
      .order("id")
      .limit(1);
    const lead = (leads ?? [])[0] as { id: string; title: string };

    const brand = `CERCA${Date.now() % 100000}`;
    await admin.from("crm_leads").update({ title: `${lead.title} ${brand}` }).eq("id", lead.id);
    await page.waitForTimeout(12_000);
    const text = ((await page.locator("body").innerText()) ?? "").replace(/\s+/g, " ");
    await admin.from("crm_leads").update({ title: lead.title }).eq("id", lead.id);

    expect(
      engolidos,
      `nenhum quadro de dados foi engolido (${quadrosTotals} quadros no total): a entrega ` +
        `não chegou a ser morta, então esta execução não exercita a degradação`,
    ).toBeGreaterThan(0);

    expect(text, "a mudança apareceu mesmo com a entrega morta — há outro caminho vivo").not.toContain(brand);

    expect(text, "a tela não diz nada sobre estar possivelmente desatualizada").toMatch(NOTICE);
  });
});
