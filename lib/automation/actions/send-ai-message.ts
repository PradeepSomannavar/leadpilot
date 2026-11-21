import { assertAgendaEffectSupabase } from "@/lib/agenda/efeito";
import { protecaoAgendaSupabase } from "@/lib/agenda/protecao-followup";
import {
  AgendaPuladoError,
  MOTIVO_DO_PULO,
  decidirNoEnvio,
  lerEscolhaNoEnvio,
  type EscolhaNoEnvio,
} from "@/lib/agenda/escolha-no-envio";
/** Ação `send_ai_message` — "Mensagem escrita pela IA". */
import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { serviceForAutomation } from "@/lib/atendimento/origem-automacao";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";
import type { ServiceBoundary } from "@/lib/atendimento/fronteira";
import { adiarAteAJanelaAbrir } from "@/lib/automation/janela-do-canal";
import { checkDailyLimit, espacarEnvio } from "@/lib/automation/throttle";
import { reportarEnvio, type MensagemEnviada } from "@/lib/automation/desfecho-do-envio";
import { dadosDoFormularioDoContexto } from "@/lib/automation/dados-do-formulario";
import { checarGuardasDeContato } from "@/lib/automation/guarda-do-contato";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { gerarAbordagemDeFormulario } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { autorizarContatoParaIA } from "@/lib/ai/elegibilidade/autorizacao";
import { decidirPreGoLiveDoCanalViaSupabase } from "@/lib/ai/elegibilidade/consulta-pre-go-live";
import { mensagemDeErro } from "@/lib/automation/actions/erro-legivel";
import {
  comercialExigeHumanoViaSupabase,
  restricaoComercialBarra,
  trechoComercialNaSaida,
} from "@/lib/escalacao/assunto-comercial";
import { triggerHandoff } from "@/lib/ai/handoff/orchestrator";

const TIPO = "send_ai_message";

/**
 * O cliente escreveu e ainda não foi respondido? É a mesma pergunta que o turno
 * do agente faz (`temMensagemDoClienteSemResposta`):
 */
async function clienteEsperaResposta(ctx: ActionCtx, conversationId: string): Promise<boolean> {
  try {
    const { data, error } = await ctx.admin
      .from("messages")
      .select("direction")
      .eq("organization_id", ctx.organizationId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return true;
    return (data as { direction?: string } | null)?.direction === "inbound";
  } catch {
    return true;
  }
}

/** #3813 — o pulo por compromisso é `skipped` COM MOTIVO, não falha. */
function puloPorAgenda(err: unknown): ActionResultDetail | null {
  if (!(err instanceof AgendaPuladoError)) return null;
  return {
    type: TIPO,
    status: "skipped",
    detail: { reason: MOTIVO_DO_PULO, appointment_id: err.protection.appointment_id },
  };
}

async function postponeUntil(ctx: ActionCtx, config: Record<string, unknown>): Promise<string | null> {
  const escolha = lerEscolhaNoEnvio(config);
  const contato = checarGuardasDeContato(ctx);
  // A GUARDA VEM ANTES DA ESPERA (#4365) — a irmã `send_whatsapp_message` tem o
  // mesmo conserto e o mesmo motivo:
  if (!contato.ok) return null;
  const protection = (await protecaoAgendaSupabase(ctx.admin, ctx.organizationId, [contato.contact.id])).get(contato.contact.id)!;
  if (protection.motivo === "leitura_indisponivel") throw new Error("agenda_read_failed");
  // #3813 — `enviar`/`nao_enviar` não adiam o evento; só o padrão adia.
  const decisao = decidirNoEnvio(protection, escolha);
  if (decisao.acao === "adiar") return decisao.reavaliar_em;
  if (decisao.acao === "pular") ctx.anotarPuloPelaAgenda?.(decisao.appointment_id);
  const sessionId = typeof config.channel_session_id === "string" ? config.channel_session_id : null;
  if (!sessionId) return null;
  const foraDaJanela = await adiarAteAJanelaAbrir(ctx.admin, ctx.organizationId, sessionId);
  if (foraDaJanela) return foraDaJanela;
  const daily = await checkDailyLimit(ctx.admin, ctx.organizationId, sessionId);
  return daily.allowed ? null : (daily.retry_at ?? null);
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const sessionId = typeof config.channel_session_id === "string" ? config.channel_session_id : null;
  const agentId = typeof config.agent_id === "string" ? config.agent_id : null;
  const instrucao = typeof config.instruction === "string" ? config.instruction.trim() : "";
  if (!sessionId || !agentId || !instrucao) {
    return { type: TIPO, status: "failed", error: "missing_config" };
  }

  // Guardas compartilhadas com send_whatsapp_message — ver guarda-do-contato.ts
  // (esta ação nasceu sem o gate de consentimento que a irmã recebeu em …
  const guarda = checarGuardasDeContato(ctx);
  if (!guarda.ok) return { type: TIPO, status: "skipped", detail: { reason: guarda.reason } };
  const contact = guarda.contact;

  // #3813 — a escolha do passo da regra, no MESMO objeto para a guarda daqui e
  // para a do handler de envio (escolha que vale só na primeira é desfeita pela …
  const escolha: EscolhaNoEnvio = lerEscolhaNoEnvio(config);
  const contextoDeEnvio = { organizationId: ctx.organizationId, contactId: contact.id, escolhaNoEnvio: escolha };

  // Esta ação abre um primeiro contato e por isso ainda não tem conversa para
  // passar pelo gate comum.
  try {
    const acesso = await decidirPreGoLiveDoCanalViaSupabase(ctx.admin, {
      organizationId: ctx.organizationId,
      channelSessionId: sessionId,
      contactPhoneNumber: contact.phone_number,
    });
    if (!acesso.permite) {
      return { type: TIPO, status: "skipped", detail: { reason: acesso.motivo } };
    }
  } catch (err) {
    return {
      type: TIPO,
      status: "skipped",
      detail: {
        reason: "elegibilidade_indeterminada",
        error: mensagemDeErro(err, 160),
      },
    };
  }

  // ─── O texto ───────────────────────────────────────────────────────────────
  //
  let pool;
  try {
    pool = getRequestPool();
  } catch {
    // `SUPABASE_DB_URL` ausente. É config da instalação, não erro deste lead —
    // a frase precisa dizer isso para quem lê a aba Atividade.
    return { type: TIPO, status: "failed", error: "ia_indisponivel", detail: { reason: "ia_indisponivel" } };
  }

  const { dados, origem, origemDaAbordagem } = await dadosDoFormularioDoContexto(ctx);

  let boundary: ServiceBoundary;
  try { boundary = await serviceForAutomation(ctx, contact.id, sessionId); }
  catch (error) { return { type: TIPO, status: "failed", error: mensagemDeErro(error) }; }
  // Decisão de pular congelada na primeira avaliação do evento (ver send-whatsapp.ts).
  if (ctx.puloCongeladoPelaAgenda) {
    return {
      type: TIPO,
      status: "skipped",
      detail: { reason: MOTIVO_DO_PULO, appointment_id: ctx.puloCongeladoPelaAgenda.appointment_id },
    };
  }
  let texto: string;
  try {
    await assertAgendaEffectSupabase(ctx.admin, contextoDeEnvio);
    const gerado = await gerarAbordagemDeFormulario(pool, llmEdgeConfigFromEnv(env), {
      tenantId: ctx.organizationId,
      agentId,
      leadId: contact.id,
      instrucao,
      origem,
      dados,
      origemDaAbordagem,
    });
    if (!gerado.ok) {
      return { type: TIPO, status: "failed", error: gerado.reason, detail: { reason: gerado.reason } };
    }
    texto = gerado.texto;
  } catch (err) {
    // #3813 — pulo por compromisso (escolha `nao_enviar`) antes da causa genérica.
    const pulo = puloPorAgenda(err);
    if (pulo) return pulo;
    // Teto de gasto atingido, credencial inválida, provider fora.
    const causa = mensagemDeErro(err);
    logger.error("[automation.send_ai_message] a IA não conseguiu escrever", {
      organizationId: ctx.organizationId,
      ruleId: ctx.ruleId,
      agentId,
      causa,
    });
    return { type: TIPO, status: "failed", error: causa };
  }

  // ─── O envio ───────────────────────────────────────────────────────────────
  try {
    const conversationId = boundary.conversation_id;
    await assertServiceBoundarySupabase(ctx.admin, boundary);
    // ELEGIBILIDADE: a IA vai FALAR com este contato agora, por decisão de uma
    // regra de automação (tipicamente o `lead.created` de um formulário).
    await autorizarContatoParaIA(ctx.admin, {
      organizationId: ctx.organizationId,
      contactId: contact.id,
      reason: `automacao:${ctx.ruleId}`,
    });

    // Esta ação escreve com IA e entrega por `sendMessageHandler` sem atravessar
    // a cadeia `before_send`.
    const barra = (corpo: string) =>
      restricaoComercialBarra(
        corpo,
        () => comercialExigeHumanoViaSupabase(ctx.admin, ctx.organizationId),
        (mensagem, contexto) =>
          logger.warn(`[automation.send_ai_message] ${mensagem}`, {
            organizationId: ctx.organizationId,
            ruleId: ctx.ruleId,
            ...contexto,
          }),
      );
    let vetoAnterior: { texto_barrado: string; trecho: string | null } | null = null;
    if (await barra(texto)) {
      // `message.received` também dispara automação: ali o cliente PERGUNTOU, e
      // reescrever sem passar à equipe o deixaria sem resposta e sem ninguém …
      if (await clienteEsperaResposta(ctx, conversationId)) {
        logger.info("[automation.send_ai_message] mensagem não enviada — restrição comercial, cliente esperando resposta", {
          organizationId: ctx.organizationId,
          ruleId: ctx.ruleId,
          conversationId,
        });
        const lead = ctx.context.lead as { id?: string } | undefined;
        const passagem = await triggerHandoff({
          serviceBoundary: boundary,
          conversationId,
          organizationId: ctx.organizationId,
          reason: "restricao_comercial",
          origem: "runtime_nativo",
          motivoTexto: "Commercial reply blocked; amounts and negotiation are exclusive to the team.",
          leadId: lead?.id ?? null,
          metadata: { source: "automation_rule", acao: TIPO, rule_id: ctx.ruleId },
        });
        // O motivo diz o que ACONTECEU: se o orquestrador recusou a passagem, a
        // mensagem também não saiu e ninguém foi avisado por esta execução.
        return {
          type: TIPO,
          status: "skipped",
          detail: passagem.triggered
            ? { reason: "commercial_requires_human", conversation_id: conversationId, passagem_para_a_equipe: true }
            : {
                reason: "commercial_requires_human_sem_passagem",
                conversation_id: conversationId,
                passagem_para_a_equipe: false,
              },
        };
      }
      const primeira = { texto, trecho: trechoComercialNaSaida(texto) };
      logger.info("[automation.send_ai_message] texto barrado pela restrição comercial — escrevendo de novo", {
        organizationId: ctx.organizationId,
        ruleId: ctx.ruleId,
        conversationId,
      });
      let gerado: Awaited<ReturnType<typeof gerarAbordagemDeFormulario>>;
      try {
        gerado = await gerarAbordagemDeFormulario(pool, llmEdgeConfigFromEnv(env), {
          tenantId: ctx.organizationId,
          agentId,
          leadId: contact.id,
          instrucao,
          origem,
          dados,
          origemDaAbordagem,
          tentativaBarrada: primeira,
        });
      } catch (err) {
        const pulo = puloPorAgenda(err);
        if (pulo) return pulo;
        return { type: TIPO, status: "failed", error: mensagemDeErro(err) };
      }
      if (!gerado.ok) {
        return { type: TIPO, status: "failed", error: gerado.reason, detail: { reason: gerado.reason } };
      }
      if (await barra(gerado.texto)) {
        return {
          type: TIPO,
          status: "skipped",
          detail: {
            reason: "commercial_requires_human_duas_tentativas",
            conversation_id: conversationId,
            textos_barrados: [primeira.texto, gerado.texto],
            trecho: trechoComercialNaSaida(gerado.texto),
          },
        };
      }
      vetoAnterior = { texto_barrado: primeira.texto, trecho: primeira.trecho };
      texto = gerado.texto;
    }

    await espacarEnvio(sessionId);
    const message = await sendMessageHandler(
      ctx.admin,
      {
        organization_id: ctx.organizationId,
        serviceBoundary: boundary,
        proactiveContext: contextoDeEnvio,
        // Disparada por regra, ESCRITA pela IA: o carimbo segue a autoria (#652).
        actor: {
          type: "webhook_source",
          id: ctx.ruleId,
          textoEscritoPelaIA: true,
          agent_id: agentId,
        },
        requestId: `rule:${ctx.ruleId}`,
      },
      { conversation_id: conversationId, type: "text", body: texto } as Parameters<
        typeof sendMessageHandler
      >[2],
    );
    const desfecho = await reportarEnvio(
      ctx,
      TIPO,
      message as unknown as MensagemEnviada,
      conversationId,
    );
    // O texto gerado entra no detalhe: sem ele, quem lê a Atividade não tem como
    // saber SE a instrução que escreveu produziu a mensagem que queria — e …
    desfecho.detail = {
      ...(desfecho.detail ?? {}),
      texto_gerado: texto,
      ...(vetoAnterior !== null ? { veto_anterior: vetoAnterior } : {}),
    };
    return desfecho;
  } catch (err) {
    const pulo = puloPorAgenda(err);
    if (pulo) return pulo;
    return {
      type: TIPO,
      status: "failed",
      error: mensagemDeErro(err),
    };
  }
}

registerAction({ type: TIPO, postponeUntil, execute });
