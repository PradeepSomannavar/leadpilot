import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { funilDeEntrada } from "../../lib/leads/nascimento-do-lead";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/inbox-quem-manda");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let creds: Creds;
let conversationId = "";
let contactId = "";
const NAME_OF_CONTACT = `Quem Manda ${Date.now()}`;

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

async function silenceInDatabase(): Promise<string> {
  const { data: date, error } = await admin
    .from("conversations")
    .select("bot_silenced_until")
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw new Error(`leitura do silêncio falhou: ${error.message}`);
  return (date as { bot_silenced_until: string | null } | null)?.bot_silenced_until ?? "(null)";
}

test.describe("Inbox — who is in charge of this conversation", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;

    const { data: sessionExisting } = await admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", creds.org_id)
      .limit(1)
      .maybeSingle();
    let sessionId = (sessionExisting as { id: string } | null)?.id ?? null;
    if (!sessionId) {
      const { data: date, error } = await admin
        .from("channel_sessions")
        .insert({
          organization_id: creds.org_id,
          waha_session_name: `e2e-quem-manda-${Date.now()}`,
          webhook_secret_encrypted: "e2e",
        })
        .select("id")
        .single();
      if (error) throw new Error(`channel_sessions: ${error.message}`);
      sessionId = (date as { id: string }).id;
    }

    const { data: agent } = await admin
      .from("ai_agents")
      .select("id, published_version_id")
      .eq("organization_id", creds.org_id)
      .eq("is_default", true)
      .maybeSingle();
    const agentDefault = agent as { id: string; published_version_id: string | null } | null;
    if (!agentDefault) throw new Error("a org de teste não tem agente default");
    if (!agentDefault.published_version_id) {
      const { data: last } = await admin
        .from("ai_agent_versions")
        .select("version_number")
        .eq("agent_id", agentDefault.id)
        .order("version_number", { ascending: false })
        .limit(1)
        .maybeSingle();
      const next = ((last as { version_number: number } | null)?.version_number ?? 0) + 1;
      const { data: version, error: errorVersion } = await admin
        .from("ai_agent_versions")
        .insert({
          organization_id: creds.org_id,
          agent_id: agentDefault.id,
          version_number: next,
          system_prompt: "Atendimento automático do E2E.",
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          credential_id: null,
          channel_session_id: sessionId,
          status: "published",
          published_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      if (errorVersion) throw new Error(`ai_agent_versions: ${errorVersion.message}`);
      const { error: errorPtr } = await admin
        .from("ai_agents")
        .update({ published_version_id: (version as { id: string }).id })
        .eq("id", agentDefault.id);
      if (errorPtr) throw new Error(`published_version_id: ${errorPtr.message}`);
    }

    const { data: contact, error: errorContact } = await admin
      .from("contacts")
      .insert({
        organization_id: creds.org_id,
        display_name: NAME_OF_CONTACT,
        phone_number: `+55119${String(Date.now()).slice(-8)}`,
      })
      .select("id")
      .single();
    if (errorContact) throw new Error(`contacts: ${errorContact.message}`);
    contactId = (contact as { id: string }).id;

    const { data: conversation, error: errorConversation } = await admin
      .from("conversations")
      .insert({
        organization_id: creds.org_id,
        contact_id: contactId,
        channel_session_id: sessionId,
        status: "open",
        last_message_preview: "Oi, queria saber o preço",
        last_message_at: new Date().toISOString(),
        last_inbound_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (errorConversation) throw new Error(`conversations: ${errorConversation.message}`);
    conversationId = (conversation as { id: string }).id;

    const entrada = await funilDeEntrada(admin, creds.org_id);
    if ("erro" in entrada) {
      throw new Error(`a org de teste não tem funil de entrada com etapa aberta: ${entrada.erro}`);
    }
    const { pipelineId, stageId } = entrada;

    const { error: errorLead } = await admin.from("crm_leads").insert({
      organization_id: creds.org_id,
      contact_id: contactId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      title: `Negócio de ${NAME_OF_CONTACT}`,
    });
    if (errorLead) throw new Error(`crm_leads: ${errorLead.message}`);
  });

  test("the automatic responds, the person takes over, the automatic STOPs, and the return exists", async ({
    page,
  }) => {
    const attendant = creds.users.agent!;
    await login(page, attendant.email, creds.password);

    await page.goto(`/app/inbox/${conversationId}`);
    const command = page.getByTestId("comando-da-conversa");
    await expect(command).toBeVisible({ timeout: 30_000 });
    await expect(command).toContainText(/autom/i);
    await expect(page.getByTestId("badge-atendimento-humano")).toHaveCount(0);
    expect(await silenceInDatabase()).toBe("(null)");
    await capture(page, "1-automatico-no-comando");

    const { data: boundary, error: errorBoundary } = await admin.rpc("fn_service_boundary", {
      p_org: creds.org_id,
      p_conversation: conversationId,
    });
    if (errorBoundary || !boundary)
      throw new Error(`capturar atendimento: ${errorBoundary?.message ?? "ausente"}`);
    const { data: shifts, error: errorShifts } = await admin
      .from("job_queue")
      .insert(
        ["inbound_turn", "case_reply_turn"].map((kind) => ({
          organization_id: creds.org_id,
          contact_id: contactId,
          kind,
          status: kind === "inbound_turn" ? "running" : "pending",
          locked_by: kind === "inbound_turn" ? "e2e-turno-antes-da-tomada" : null,
          locked_at: kind === "inbound_turn" ? new Date().toISOString() : null,
          payload: {
            conversation_id: conversationId,
            contact_id: contactId,
            service_boundary: boundary,
          },
        })),
      )
      .select("id, status");
    if (errorShifts) throw new Error(`turnos já iniciados: ${errorShifts.message}`);
    expect(shifts).toHaveLength(2);
    expect(shifts!.map((t) => t.status).sort()).toEqual(["pending", "running"]);
    const idsOfShifts = shifts!.map((t) => t.id);
    async function commandOfShifts() {
      const { data: date, error } = await admin
        .from("job_queue")
        .select("id,status,locked_by,locked_at,last_error")
        .eq("organization_id", creds.org_id)
        .in("id", idsOfShifts)
        .order("id");
      if (error) throw new Error(`conferir comando: ${error.message}`);
      return date;
    }
    await page.getByRole("button", { name: /^Assumir$/i }).click();

    await expect(command).toContainText("E2E Agent", { timeout: 30_000 });
    await expect(command).not.toContainText(/^Atendente$/);
    await expect(page.getByTestId("badge-atendimento-humano")).toContainText(/assumiu/i);
    await capture(page, "2-pessoa-no-comando");

    await expect.poll(async () => silenceInDatabase(), { timeout: 30_000 }).toMatch(/infinity/);
    await expect
      .poll(async () => commandOfShifts(), { timeout: 30_000 })
      .toEqual(
        idsOfShifts.sort().map((id) => ({
          id,
          status: "failed",
          locked_by: null,
          locked_at: null,
          last_error: "conversation_command_taken",
        })),
      );

    await expect(page.getByText("Activity", { exact: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(/Assumiu a conversa/i).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(/Você\/time/).first()).toHaveCount(0);

    const returnValue = page.getByTestId("devolver-ao-automatico");
    await expect(returnValue).toBeVisible();
    await returnValue.click();

    await expect.poll(async () => silenceInDatabase(), { timeout: 30_000 }).toBe("(null)");
    await expect(command).toContainText(/autom/i, { timeout: 30_000 });
    await expect(page.getByTestId("badge-atendimento-humano")).toHaveCount(0);
    await capture(page, "3-devolvido-ao-automatico");
    expect(await commandOfShifts()).toEqual(
      idsOfShifts.map((id) => ({
        id,
        status: "failed",
        locked_by: null,
        locked_at: null,
        last_error: "conversation_command_taken",
      })),
    );
    const { error: errorCleanup } = await admin
      .from("job_queue")
      .delete()
      .eq("organization_id", creds.org_id)
      .in("id", idsOfShifts);
    if (errorCleanup) throw new Error(`limpar turnos fictícios: ${errorCleanup.message}`);
  });

  test("the conversation that the automatic escalated APPEARS in the Queue", async ({ page }) => {
    const escalada = await admin
      .from("conversations")
      .update({
        status: "pending",
        bot_silenced_until: "infinity",
        last_handoff_at: new Date().toISOString(),
        last_handoff_reason: "cliente pediu para falar com uma pessoa",
        assigned_to_user_id: null,
      })
      .eq("id", conversationId)
      .select("id, status")
      .maybeSingle();
    if (escalada.error) throw new Error(`escalar: ${escalada.error.message}`);
    expect((escalada.data as { status: string } | null)?.status).toBe("pending");

    await login(page, creds.users.agent!.email, creds.password);
    await page.goto("/app/inbox?filter=unassigned");

    const inQueue = page.getByText(NAME_OF_CONTACT, { exact: false }).first();
    await expect(inQueue).toBeVisible({ timeout: 30_000 });
    await capture(page, "4-escalada-aparece-na-fila");

    const tabQueue = page.getByRole("tab", { name: /Fila/i }).first();
    await expect(tabQueue).toContainText(/[1-9]/, { timeout: 30_000 });

    await inQueue.click();
    await expect(page.getByTestId("comando-da-conversa")).toContainText(/sem respons/i, {
      timeout: 30_000,
    });
  });
});
