import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/ai/agents/:id/versions/:vid/test (admin) */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  testRunSchema,
  LIMITE_DO_HISTORICO_EM_MENSAGENS,
  LIMITE_DO_HISTORICO_EM_CARACTERES,
} from "@/lib/ai/agents/validation";
import { perguntaDoTeste, respostaDoTeste } from "@/lib/ai/agents/texto-do-teste";
import { avaliarRespostaDeTeste } from "@/lib/ai/agents/avaliar-resposta-de-teste";
import { ehFalhaDoBanco } from "@/lib/ai/agents/falha-do-banco";
import { testAgentVersion } from "@/lib/agent-engine/agent/sandbox";
import { codigo } from "@/lib/agent-engine/agent/recibo-do-traco";
import { requestTurnDeps } from "@/lib/agent-engine/agent/request-deps";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { LlmConteudoBloqueadoError } from "@/lib/agent-engine/edge/llm/conteudo-bloqueado";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A frase que a tela diz quando a falha é do PROVEDOR (chave recusada, modelo
 * fora de `enabled_models`, cota, endereço próprio sem chave) — ou quando não …
 */
const MENSAGEM_GENERICA =
  "We couldn't run the test. Check the agent's model, credential and materials.";

/**
 * Código de wire da falha de banco. Declarado em `lib/api/errors.ts`: `fail()`
 * aceita qualquer string, então só é contrato se estiver na lista.
 */
const MENSAGEM_BANCO_CODIGO = "preview_banco_indisponivel";

/**
 * A frase para quando o banco não atendeu. Ela precisa NEGAR a orientação da
 * genérica ("não é modelo nem credencial"), senão quem lê refaz o que já fez …
 */
const MENSAGEM_BANCO =
  "We couldn't run the test: the database didn't respond (unavailable or timed out). The agent's model and credential have nothing to do with this failure — try again in a moment. The exact reason is in the app log, under [ai.test].";

type Ctx = { params: Promise<{ id: string; vid: string }> };

/** Fecha a linha do run — e RECLAMA se não conseguir. */
async function atualizarRun(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  runId: string,
  requestId: string,
  campos: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin
    .from("ai_agent_runs")
    .update(campos)
    .eq("organization_id", organizationId)
    .eq("id", runId);
  if (error) {
    logger.error("[ai.test] não foi possível fechar a linha do teste", {
      request_id: requestId,
      run_id: runId,
      organization_id: organizationId,
      status_pretendido: campos.status,
      error: error.message,
    });
  }
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id, vid } = await ctx.params;
  if (!UUID_RX.test(id) || !UUID_RX.test(vid)) {
    return fail("invalid_request", "invalid ids.", 400, { requestId });
  }

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_agents",
    role: "admin",
    scope: "config:write",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.idioma ?? "en");
  const { organizationId, actor } = authz;

  const teto = await tetoDeEscritaDoToken(authz, "ai_agents_test", requestId);
  if (teto) return teto;
  const authUserId = actor.type === "user" ? actor.id : null;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }
  /**
   * #4424 — o histórico do teste é recusado ANTES de qualquer trabalho, com uma
   * frase legível e 400 (o corpo está semanticamente errado, não malformado em …
   */
  const historicoPedido = (raw as { history?: unknown } | null)?.history;
  if (Array.isArray(historicoPedido)) {
    const caracteres = historicoPedido.reduce<number>((total, m) => {
      const corpo =
        m && typeof m === "object" && "body" in m && typeof m.body === "string"
          ? m.body.trim().length
          : 0;
      return total + corpo;
    }, 0);
    if (
      historicoPedido.length > LIMITE_DO_HISTORICO_EM_MENSAGENS ||
      caracteres > LIMITE_DO_HISTORICO_EM_CARACTERES
    ) {
      return fail(
        "invalid_request",
        t(
          "The conversation history went over the limit: up to 30 messages and 20,000 characters. Restart the conversation to continue.",
        ),
        400,
        { requestId },
      );
    }
  }
  const parsed = testRunSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const admin = createAdminClient();

  // #2237 — esta rota só precisa saber que a versão existe (na org e no
  // agente certos) e qual é o canal dela.
  const { data: version } = await admin
    .from("ai_agent_versions")
    .select(
      "id, channel_session_id",
    )
    .eq("id", vid)
    .eq("organization_id", organizationId)
    .eq("agent_id", id)
    .maybeSingle();

  if (!version) return fail("not_found", t("Version not found."), 404, { requestId });

  const startedAt = new Date();

  const { data: runRow, error: runErr } = await admin
    .from("ai_agent_runs")
    .insert({
      organization_id: organizationId,
      agent_id: id,
      agent_version_id: vid,
      conversation_id: null,
      contact_id: null,
      channel_session_id: version.channel_session_id,
      inbound_message_id: null,
      outbound_message_id: null,
      status: "running",
      is_dry_run: true,
      // #4426: a PERGUNTA entra no nascimento da linha. É o que a aba
      // "Execuções" não tinha:
      input_text: perguntaDoTeste(parsed.data.sample_message),
      started_at: startedAt.toISOString(),
    })
    .select("id")
    .single();

  if (runErr || !runRow) {
    return fail("internal_error", "Error starting test run.", 500, { requestId });
  }

  let resultPayload: Record<string, unknown>;

  try {
    const result = await testAgentVersion(getRequestPool(), requestTurnDeps(), {
      organizationId: organizationId,
      agentId: id,
      versionId: vid,
      runId: runRow.id,
      sampleMessage: parsed.data.sample_message,
      history: parsed.data.history,
      sampleContact: parsed.data.sample_contact,
      sampleTags: parsed.data.sample_tags,
      channelId: version.channel_session_id,
    });
    const finalText = result.candidates.map((c) => c.body).join("\n\n");
    // #2490 — mídia pendente é teste REPROVADO, mesmo com candidato na mão:
    const midiaPendente =
      result.midia.some((m) => m.falha !== undefined) ||
      // #4129 — o material da empresa entra na MESMA régua: dry-run com arquivo
      // não preparado é teste reprovado, nunca "aprovado com pendência".
      result.materiais.some((m) => m.falha !== undefined);
    resultPayload = {
      run_id: runRow.id,
      status: result.candidates.length && !midiaPendente ? "ok" : "blocked",
      latency_ms: Date.now() - startedAt.getTime(),
      final_text: finalText,
      tool_calls: result.proposals,
      ...result,
      // #4424 — o `erro` de cada ferramenta é texto livre do coletor; a tela
      // recebe o mesmo vocabulário fechado do leitor do traço (`codigo()`).
      ferramentas: (result.ferramentas ?? []).map((f) => ({ ...f, erro: codigo(f.erro) })),
      stub: process.env.INTERNAL_AGENT_RUN_STUB === "true",
      guardrails: avaliarRespostaDeTeste(finalText, result.midia),
    };
    // ⚠️ `completed`, não `"ok"`. O CHECK da coluna aceita
    // pending|running|completed|failed|aborted|handoff — `"ok"` é o vocabulário …
    await atualizarRun(admin, organizationId, runRow.id, requestId, {
      status: "completed",
      completed_at: new Date().toISOString(),
      latency_ms: Date.now() - startedAt.getTime(),
      // #4426: a RESPOSTA final, o MESMO texto que o painel mostrou ao vivo.
      // Antes ela só existia no corpo da resposta HTTP:
      output_text: respostaDoTeste(finalText),
      // `steps_count`, `tokens_in`, `tokens_out` e `cost_cents` seguem em zero
      // de propósito:
      tool_calls: JSON.parse(JSON.stringify(result.proposals)),
    });
  } catch (err) {
    // ⚠️ Este `catch` era vazio, e engolir o erro aqui é o que tornava o
    // problema INDIAGNOSTICÁVEL:
    const mensagem = err instanceof Error ? err.message : String(err);
    logger.error("[ai.test] o teste do agente falhou", {
      request_id: requestId,
      run_id: runRow.id,
      agent_id: id,
      version_id: vid,
      organization_id: organizationId,
      error: mensagem,
    });
    const falhaDoBanco = ehFalhaDoBanco(err);
    await atualizarRun(admin, organizationId, runRow.id, requestId, {
      status: "failed",
      completed_at: new Date().toISOString(),
      latency_ms: Date.now() - startedAt.getTime(),
      // O código guardado diz a NATUREZA da falha para quem for diagnosticar
      // depois;
      error_code: falhaDoBanco ? "preview_banco_indisponivel" : "preview_failed",
      // Guardado na linha para quem for diagnosticar depois. A tela NUNCA lê
      // este texto:
      error_message: mensagem.slice(0, 2000),
    });
    if (err instanceof LlmConteudoBloqueadoError) {
      // Recusa nossa, com texto próprio e sem detalhe interno — não é caso de
      // banco nem de credencial, e a frase já é a explicação.
      return fail("preview_failed", err.message, 422, { requestId });
    }
    if (falhaDoBanco) {
      // 502, não 422: não há nada para a pessoa corrigir na configuração do
      // agente — a dependência é que não atendeu.
      return fail(MENSAGEM_BANCO_CODIGO, t(MENSAGEM_BANCO), 502, { requestId });
    }
    return fail("preview_failed", t(MENSAGEM_GENERICA), 422, { requestId });
  }

  void audit({
    action: "ai_agent.tested",
    actorUserId: authUserId,
    actorApiTokenId: authz.apiTokenId ?? null,
    organizationId: organizationId,
    resourceType: "ai_agent_version",
    resourceId: vid,
    requestId,
    metadata: { run_id: runRow.id, dry_run: true },
  });

  return ok(resultPayload, { requestId });
}
