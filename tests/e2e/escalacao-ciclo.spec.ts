import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/ia-360-w3");

const DECISAO_OF_PERSON =
  "Aprovei 15% de desconto para as 200 unidades, com entrega em 5 dias uteis.";
const NOTA_OF_ATTENDANT = "Cliente confirmou o CNPJ por telefone.";

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
  escalacao: {
    conversation_id: string;
    contact_id: string;
    contact_name: string;
    lead_id: string | null;
    case_id: string;
    case_title: string;
    attendant_user_id: string;
  };
}

function loadEnv(): Record<string, string> {
  return carregarEnvLocal();
}

const env = loadEnv();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let creds: Creds;

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

function blockOfOpeningOfShift(orgId: string, contactId: string): string {
  const script = [
    `import pg from 'pg';`,
    `import { latestCheckpoint, ritualBlocks } from './lib/agent-engine/agent/inbound-turn';`,
    `const pool = new pg.Pool({ connectionString: process.env.SUPABASE_DB_URL });`,
    `const cp = await latestCheckpoint(pool, process.argv[2], process.argv[3]);`,
    `const blocos = ritualBlocks(cp, null, { contato: {}, mensagens: [] }, '(sem notas)');`,
    `process.stdout.write(blocos.join('\\n'));`,
    `await pool.end();`,
  ].join("\n");
  const file = path.join(process.cwd(), ".e2e-abertura-turno.mts");
  fs.writeFileSync(file, script);
  try {
    return execFileSync(
      "pnpm",
      [
        "exec",
        "tsx",
        file,
        orgId,
        contactId,
      ],
      { encoding: "utf8", cwd: process.cwd() },
    );
  } finally {
    fs.unlinkSync(file);
  }
}

test.describe("IA 360 W3 — the agent stops, the person continues, the agent resumes knowing", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeAll(() => {
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;

    if (!creds.escalacao) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-escalacao.ts"], { stdio: "inherit" });
      creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    }
    if (!creds.escalacao) {
      throw new Error(
        "bloco `escalacao` ausente em .e2e-creds.json mesmo depois de semear — " +
          "veja a saída de scripts/seed-e2e-escalacao.ts acima",
      );
    }
  });

  test("complete cycle: call → person's decision → return → the agent returns quoting", async ({
    page,
  }) => {
    const e = creds.escalacao;
    await login(page, creds.users.agent!.email, creds.password);

    await page.goto("/app/ai/cases");
    const called = page.getByText(e.case_title, { exact: false }).first();
    await expect(called, "o chamado aberto pelo agente tem de aparecer na tela").toBeVisible({
      timeout: 30_000,
    });
    await capture(page, "01-chamado-na-fila");

    await called.click();
    await page.getByRole("radio", { name: /Concluí/ }).click();
    const field = page.locator("textarea").first();
    await expect(field).toBeVisible({ timeout: 15_000 });
    await field.fill(DECISAO_OF_PERSON);
    await page.getByRole("button", { name: /^Enviar$/ }).click();

    await expect
      .poll(
        async () => {
          const { data: date } = await admin
            .from("agent_cases")
            .select("status")
            .eq("id", e.case_id)
            .maybeSingle();
          return (date as { status: string } | null)?.status ?? null;
        },
        { timeout: 30_000, message: "a decisão da pessoa tem de fechar o chamado" },
      )
      .toBe("resolved");
    await capture(page, "02-decisao-registrada");

    await admin.from("conversation_notes").insert({
      organization_id: creds.org_id,
      conversation_id: e.conversation_id,
      body: NOTA_OF_ATTENDANT,
      created_by_user_id: e.attendant_user_id,
      created_by_name: "E2E Agent",
    });

    await page.goto(`/app/inbox/${e.conversation_id}`);
    await expect(
      page.getByTestId("badge-atendimento-humano"),
      "conversa com o robô calado não pode ter a mesma cara de uma conversa normal",
    ).toBeVisible({ timeout: 30_000 });
    const buttonReturn = page.getByTestId("devolver-ao-automatico");
    await expect(
      buttonReturn,
      "a rota de devolver existia desde a IA-06 e nenhuma tela a chamava",
    ).toBeVisible();
    await capture(page, "03-automatico-pausado-com-porta-de-volta");

    await buttonReturn.click();

    await expect
      .poll(
        async () => {
          const { data: conv } = await admin
            .from("conversations")
            .select("bot_silenced_until, assignee_kind, assigned_to_user_id")
            .eq("id", e.conversation_id)
            .maybeSingle();
          const { data: contact } = await admin
            .from("contacts")
            .select("force_human")
            .eq("id", e.contact_id)
            .maybeSingle();
          return {
            silenciada: (conv as { bot_silenced_until: string | null } | null)?.bot_silenced_until,
            dono: (conv as { assigned_to_user_id: string | null } | null)?.assigned_to_user_id,
            kind: (conv as { assignee_kind: string | null } | null)?.assignee_kind,
            forcado: (contact as { force_human: boolean } | null)?.force_human,
          };
        },
        {
          timeout: 30_000,
          message:
            "soltar só o silêncio deixa o agente morto: force_human veta todo envio e o turno é NO-OP",
        },
      )
      .toEqual({ silenciada: null, dono: null, kind: "ai", forcado: false });

    await expect(page.getByTestId("badge-atendimento-humano")).toHaveCount(0, { timeout: 20_000 });
    await capture(page, "04-devolvido-ao-automatico");

    if (e.lead_id) {
      const { data: activities } = await admin
        .from("crm_lead_activities")
        .select("type")
        .eq("organization_id", creds.org_id)
        .eq("lead_id", e.lead_id);
      const types = ((activities ?? []) as Array<{ type: string }>).map((a) => a.type).sort();

      expect(types, "a passagem tem duas pontas e as duas são vida do negócio").toEqual([
        "handoff_resolved",
        "handoff_triggered",
      ]);
    }

    const opening = blockOfOpeningOfShift(creds.org_id, e.contact_id);
    fs.mkdirSync(EVIDENCE, { recursive: true });
    fs.writeFileSync(path.join(EVIDENCE, "05-abertura-do-turno.txt"), opening);

    expect(
      opening,
      "se a decisão da pessoa não está na abertura do turno, o agente volta cego — isso é roteamento, não continuidade",
    ).toContain(DECISAO_OF_PERSON);
    expect(opening, "a nota interna também é rastro do que a pessoa fez").toContain(
      NOTA_OF_ATTENDANT,
    );
    expect(
      opening,
      "acrescentar o que a pessoa fez não pode apagar o histórico da conversa",
    ).toContain("Cliente quer 200 unidades");
  });
});
