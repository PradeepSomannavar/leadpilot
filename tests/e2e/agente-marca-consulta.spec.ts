import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect } from "./helpers/test";

import { irParaASemanaDoCompromisso } from "./helpers/agenda-semana-integra";

const APPURL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDSPATH = path.join(process.cwd(), ".e2e-creds.json");
const AGENTEPATH = path.join(process.cwd(), ".e2e-agente-mcp.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "calendario");

interface credentials {
  password: string;
  users: Record<string, { email: string }>;
  agenda?: {
    tipo_slug: string;
    tipo_nome: string;
    contato_id: string;
    contato_nome: string;
    dono_user_id: string;
  };
}
interface TokenDoagent {
  organization_id: string;
  token_id: string;
  bearer: string;
}

function credentialsLocal1(): Required<credentials> {
  if (!fs.existsSync(CREDSPATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  let c = JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
  return c as Required<credentials>;
}

function tokenDoagent(): TokenDoagent {
  execFileSync("npx", ["tsx", "scripts/seed-e2e-agente-mcp.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(AGENTEPATH, "utf8")) as TokenDoagent;
}

async function agentCalls(
  bearer: string,
  tool: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${APPURL}/api/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Math.floor(Math.random() * 1e6),
      method: "tools/call",
      params: { name: tool, arguments: args },
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`MCP ${tool} → HTTP ${res.status}: ${text.slice(0, 400)}`);
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  const json = JSON.parse(line ? line.slice(5).trim() : text);
  if (json.error) throw new Error(`MCP ${tool} → ${JSON.stringify(json.error)}`);
  const content = json.result?.content?.[0]?.text;
  return content ? (JSON.parse(content) as Record<string, unknown>) : {};
}

const credentialsLocal2 = credentialsLocal1();

test.describe("the agent makes an appointment", () => {
  const marked: string[] = [];
  let bearer = "";

  test.beforeAll(() => {
    bearer = tokenDoagent().bearer;
    fs.mkdirSync(EVIDENCE, { recursive: true });
  });

  test.afterAll(async () => {
    for (const id of marked) {
      await agentCalls(bearer, "crm_cancel_appointment", {
        appointment_id: id,
        reason: "limpeza do teste automatizado",
      }).catch(() => undefined);
    }
  });

  test("HALF 1: the agent consults, makes an appointment, and the line is born", async () => {
    const free = (await agentCalls(bearer, "crm_find_free_slots", {
      event_type_slug: credentialsLocal2.agenda.tipo_slug,
      dias_a_frente: 14,
    })) as {
      horarios: { inicio: string; fim: string }[];
      publicou_horarios: boolean;
      fuso_suposto: boolean;
    };

    expect(free.publicou_horarios, "o atendente do seed não tem jornada publicada").toBe(true);
    expect(free.fuso_suposto, "o seed deveria ter semeado o fuso explícito").toBe(false);
    expect(free.horarios.length, "nenhum horário livre nos próximos 14 dias").toBeGreaterThan(0);

    const chosen = free.horarios[0]!;
    const branddo = (await agentCalls(bearer, "crm_book_appointment", {
      event_type_slug: credentialsLocal2.agenda.tipo_slug,
      starts_at: chosen.inicio,
      contact_id: credentialsLocal2.agenda.contato_id,
    })) as { marcado: boolean; motivo?: string; mensagem?: string; compromisso?: { id: string } };

    expect(
      branddo.marcado,
      `o agente não conseguiu marcar: ${branddo.motivo ?? "?"} — ${branddo.mensagem ?? ""}`,
    ).toBe(true);
    const id = branddo.compromisso!.id;
    marked.push(id);

    const list = (await agentCalls(bearer, "crm_list_appointments", {
      contact_id: credentialsLocal2.agenda.contato_id,
    })) as { compromissos: { id: string; situacao: string }[] };
    const find = list.compromissos.find((c) => c.id === id);
    expect(find, "o compromisso marcado não aparece na listagem do próprio contato").toBeDefined();
  });

  test("HALF 1b: agent DOES NOT book during busy times — via the real route", async () => {
    const free = (await agentCalls(bearer, "crm_find_free_slots", {
      event_type_slug: credentialsLocal2.agenda.tipo_slug,
      dias_a_frente: 14,
    })) as { horarios: { inicio: string }[] };
    const target = free.horarios[0]!.inicio;

    const first = (await agentCalls(bearer, "crm_book_appointment", {
      event_type_slug: credentialsLocal2.agenda.tipo_slug,
      starts_at: target,
      contact_id: credentialsLocal2.agenda.contato_id,
    })) as { marcado: boolean; compromisso?: { id: string } };
    expect(first.marcado).toBe(true);
    marked.push(first.compromisso!.id);

    const second = (await agentCalls(bearer, "crm_book_appointment", {
      event_type_slug: credentialsLocal2.agenda.tipo_slug,
      starts_at: target,
      contact_id: credentialsLocal2.agenda.contato_id,
    })) as { marcado: boolean; motivo?: string; mensagem?: string };

    expect(second.marcado, "o produto aceitou DOIS compromissos no mesmo horário").toBe(false);
    expect(second.mensagem, "a recusa não diz o que fazer em seguida").toMatch(
      /crm_find_free_slots|outro horário|ofereça/i,
    );
  });

  test("HALF 2: the appointment appears in the Calendar, on the screen", async ({ page }) => {
    const free = (await agentCalls(bearer, "crm_find_free_slots", {
      event_type_slug: credentialsLocal2.agenda.tipo_slug,
      dias_a_frente: 14,
    })) as { horarios: { inicio: string }[] };

    const branddo = (await agentCalls(bearer, "crm_book_appointment", {
      event_type_slug: credentialsLocal2.agenda.tipo_slug,
      starts_at: free.horarios[0]!.inicio,
      contact_id: credentialsLocal2.agenda.contato_id,
    })) as { marcado: boolean; compromisso?: { id: string } };
    expect(branddo.marcado).toBe(true);
    marked.push(branddo.compromisso!.id);

    const user = credentialsLocal2.users.manager;
    if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
    await page.goto(`${APPURL}/login`);
    await page.getByLabel(/e-?mail/i).fill(user.email);
    await page.getByLabel(/senha/i).fill(credentialsLocal2.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });

    await page.goto(`${APPURL}/app/agenda`);

    await irParaASemanaDoCompromisso(page, free.horarios[0]!.inicio);

    await expect(page.getByText(credentialsLocal2.agenda.contato_nome).first()).toBeVisible({ timeout: 15_000 });

    await page.screenshot({ path: path.join(EVIDENCE, "agente-marca-consulta.png"), fullPage: true });
  });
});
