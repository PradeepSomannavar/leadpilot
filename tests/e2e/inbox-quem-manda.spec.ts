import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { funilDeEntrada } from "../../lib/leads/nascimento-do-lead";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence/inbox-quem-manda");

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
let conversaId = "";
let contatoId = "";
const NOME_DO_CONTATO = `Quem Manda ${Date.now()}`;

async function login(page: Page, email: string, senha: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

/** O valor CRU da coluna — `infinity` não é data, é literal do Postgres. */
async function silencioNoBanco(): Promise<string> {
  const { data, error } = await admin
    .from("conversations")
    .select("bot_silenced_until")
    .eq("id", conversaId)
    .maybeSingle();
  if (error) throw new Error(`leitura do silêncio falhou: ${error.message}`);
  return (data as { bot_silenced_until: string | null } | null)?.bot_silenced_until ?? "(null)";
}

test.describe("Inbox — quem manda nesta conversa", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;

    const { data: sessaoExistente } = await admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", creds.org_id)
      .limit(1)
      .maybeSingle();
    let sessaoId = (sessaoExistente as { id: string } | null)?.id ?? null;
    if (!sessaoId) {
      const { data, error } = await admin
        .from("channel_sessions")
        .insert({
          organization_id: creds.org_id,
          waha_session_name: `e2e-quem-manda-${Date.now()}`,
          webhook_secret_encrypted: "e2e",
        })
        .select("id")
        .single();
      if (error) throw new Error(`channel_sessions: ${error.message}`);
      sessaoId = (data as { id: string }).id;
    }

    const { data: agente } = await admin
      .from("ai_agents")
      .select("id, published_version_id")
      .eq("organization_id", creds.org_id)
      .eq("is_default", true)
      .maybeSingle();
    const agenteDefault = agente as { id: string; published_version_id: string | null } | null;
    if (!agenteDefault) throw new Error("a org de teste não tem agente default");
    if (!agenteDefault.published_version_id) {
      // `version_number` é único por agente: numerar a partir do que já existe,
      // senão um rascunho deixado por outra spec faz colidir em vez de publicar.
      const { data: ultima } = await admin
        .from("ai_agent_versions")
        .select("version_number")
        .eq("agent_id", agenteDefault.id)
        .order("version_number", { ascending: false })
        .limit(1)
        .maybeSingle();
      const proximo = ((ultima as { version_number: number } | null)?.version_number ?? 0) + 1;
      const { data: versao, error: erroVersao } = await admin
        .from("ai_agent_versions")
        .insert({
          organization_id: creds.org_id,
          agent_id: agenteDefault.id,
          version_number: proximo,
          system_prompt: "Atendimento automático do E2E.",
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          // Nulo = a chave da instalação; a coluna é nullable de propósito.
          credential_id: null,
          channel_session_id: sessaoId,
          status: "published",
          published_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      if (erroVersao) throw new Error(`ai_agent_versions: ${erroVersao.message}`);
      const { error: erroPtr } = await admin
        .from("ai_agents")
        .update({ published_version_id: (versao as { id: string }).id })
        .eq("id", agenteDefault.id);
      if (erroPtr) throw new Error(`published_version_id: ${erroPtr.message}`);
    }

    const { data: contato, error: erroContato } = await admin
      .from("contacts")
      .insert({
        organization_id: creds.org_id,
        display_name: NOME_DO_CONTATO,
        // E.164 com o `+`: `contacts_phone_e164_format` exige `^\+\d{8,15}$`.
        phone_number: `+55119${String(Date.now()).slice(-8)}`,
      })
      .select("id")
      .single();
    if (erroContato) throw new Error(`contacts: ${erroContato.message}`);
    contatoId = (contato as { id: string }).id;

    // O ESTADO DE PARTIDA é o normal: aberta, sem dono, sem silêncio — que é
    // exatamente o que a ingestão do WhatsApp cria e o que o automático atende.
    const { data: conversa, error: erroConversa } = await admin
      .from("conversations")
      .insert({
        organization_id: creds.org_id,
        contact_id: contatoId,
        channel_session_id: sessaoId,
        status: "open",
        last_message_preview: "Oi, queria saber o preço",
        last_message_at: new Date().toISOString(),
        last_inbound_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (erroConversa) throw new Error(`conversations: ${erroConversa.message}`);
    conversaId = (conversa as { id: string }).id;

    const entrada = await funilDeEntrada(admin, creds.org_id);
    if ("erro" in entrada) {
      throw new Error(`a org de teste não tem funil de entrada com etapa aberta: ${entrada.erro}`);
    }
    const { pipelineId, stageId } = entrada;

    const { error: erroLead } = await admin.from("crm_leads").insert({
      organization_id: creds.org_id,
      contact_id: contatoId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      title: `Negócio de ${NOME_DO_CONTATO}`,
    });
    if (erroLead) throw new Error(`crm_leads: ${erroLead.message}`);
  });

  test("o automático atende, a pessoa assume, o automático PARA, e a volta existe", async ({
    page,
  }) => {
    const atendente = creds.users.agent!;
    await login(page, atendente.email, creds.password);

    await page.goto(`/app/inbox/${conversaId}`);
    const comando = page.getByTestId("comando-da-conversa");
    await expect(comando).toBeVisible({ timeout: 30_000 });
    await expect(comando).toContainText(/autom/i);
    await expect(page.getByTestId("badge-atendimento-humano")).toHaveCount(0);
    expect(await silencioNoBanco()).toBe("(null)");
    await captura(page, "1-automatico-no-comando");

    const { data: fronteira, error: erroFronteira } = await admin.rpc("fn_service_boundary", {
      p_org: creds.org_id,
      p_conversation: conversaId,
    });
    if (erroFronteira || !fronteira)
      throw new Error(`capturar atendimento: ${erroFronteira?.message ?? "ausente"}`);
    const { data: turnos, error: erroTurnos } = await admin
      .from("job_queue")
      .insert(
        ["inbound_turn", "case_reply_turn"].map((kind) => ({
          organization_id: creds.org_id,
          contact_id: contatoId,
          kind,
          status: kind === "inbound_turn" ? "running" : "pending",
          locked_by: kind === "inbound_turn" ? "e2e-turno-antes-da-tomada" : null,
          locked_at: kind === "inbound_turn" ? new Date().toISOString() : null,
          payload: {
            conversation_id: conversaId,
            contact_id: contatoId,
            service_boundary: fronteira,
          },
        })),
      )
      .select("id, status");
    if (erroTurnos) throw new Error(`turnos já iniciados: ${erroTurnos.message}`);
    expect(turnos).toHaveLength(2);
    expect(turnos!.map((t) => t.status).sort()).toEqual(["pending", "running"]);
    const idsDosTurnos = turnos!.map((t) => t.id);
    async function comandoDosTurnos() {
      const { data, error } = await admin
        .from("job_queue")
        .select("id,status,locked_by,locked_at,last_error")
        .eq("organization_id", creds.org_id)
        .in("id", idsDosTurnos)
        .order("id");
      if (error) throw new Error(`conferir comando: ${error.message}`);
      return data;
    }
    await page.getByRole("button", { name: /^Assumir$/i }).click();

    await expect(comando).toContainText("E2E Agent", { timeout: 30_000 });
    // …e recusa o genérico. Sem esta metade, um dia em que o nome voltasse null e
    // a tela caísse no fallback passaria despercebido.
    await expect(comando).not.toContainText(/^Atendente$/);
    await expect(page.getByTestId("badge-atendimento-humano")).toContainText(/assumiu/i);
    await captura(page, "2-pessoa-no-comando");

    await expect.poll(async () => silencioNoBanco(), { timeout: 30_000 }).toMatch(/infinity/);
    await expect
      .poll(async () => comandoDosTurnos(), { timeout: 30_000 })
      .toEqual(
        idsDosTurnos.sort().map((id) => ({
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
    // E com o NOME de quem agiu, não "Você/time" — é a diferença entre saber que
    // uma pessoa mexeu e saber QUAL pessoa.
    await expect(page.getByText(/Você\/time/).first()).toHaveCount(0);

    const voltar = page.getByTestId("devolver-ao-automatico");
    await expect(voltar).toBeVisible();
    await voltar.click();

    await expect.poll(async () => silencioNoBanco(), { timeout: 30_000 }).toBe("(null)");
    await expect(comando).toContainText(/autom/i, { timeout: 30_000 });
    await expect(page.getByTestId("badge-atendimento-humano")).toHaveCount(0);
    await captura(page, "3-devolvido-ao-automatico");
    // Voltar ao automático autoriza um próximo turno; não revive o comando antigo.
    expect(await comandoDosTurnos()).toEqual(
      idsDosTurnos.map((id) => ({
        id,
        status: "failed",
        locked_by: null,
        locked_at: null,
        last_error: "conversation_command_taken",
      })),
    );
    const { error: erroLimpeza } = await admin
      .from("job_queue")
      .delete()
      .eq("organization_id", creds.org_id)
      .in("id", idsDosTurnos);
    if (erroLimpeza) throw new Error(`limpar turnos fictícios: ${erroLimpeza.message}`);
  });

  test("a conversa que o automático escalou APARECE na Fila", async ({ page }) => {
    const escalada = await admin
      .from("conversations")
      .update({
        status: "pending",
        bot_silenced_until: "infinity",
        last_handoff_at: new Date().toISOString(),
        last_handoff_reason: "cliente pediu para falar com uma pessoa",
        assigned_to_user_id: null,
      })
      .eq("id", conversaId)
      .select("id, status")
      .maybeSingle();
    if (escalada.error) throw new Error(`escalar: ${escalada.error.message}`);
    expect((escalada.data as { status: string } | null)?.status).toBe("pending");

    await login(page, creds.users.agent!.email, creds.password);
    await page.goto("/app/inbox?filter=unassigned");

    // A conversa está na lista da Fila, pelo nome do contato.
    const naFila = page.getByText(NOME_DO_CONTATO, { exact: false }).first();
    await expect(naFila).toBeVisible({ timeout: 30_000 });
    await captura(page, "4-escalada-aparece-na-fila");

    // E o BADGE da aba a conta — badge que não bate com a lista manda o atendente
    // procurar um trabalho que a aba não mostra (ou o contrário, que é este caso).
    const abaFila = page.getByRole("tab", { name: /Fila/i }).first();
    await expect(abaFila).toContainText(/[1-9]/, { timeout: 30_000 });

    // Abrindo, a tela diz que ninguém está no comando — nem pessoa, nem automático.
    await naFila.click();
    await expect(page.getByTestId("comando-da-conversa")).toContainText(/sem respons/i, {
      timeout: 30_000,
    });
  });
});
