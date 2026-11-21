/** ai-sentiment-worker — classifies the sentiment of inbound messages. */

import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";

import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { resolverAgenteDaConversa } from "@/lib/ai/agents/agente-da-conversa";
import { agenteAtende, precisaRecuperarLegado } from "@/lib/ai/agents/no-ar";
import { podeGastarComIa } from "@/lib/ai/budget/pode-gastar";
import { computeCost } from "@/lib/ai/cost";
import { avisarNaCentral, fecharAvisoDoJev } from "@/lib/ai/decisao/aviso";
import { MODELO_DO_JEV } from "@/lib/ai/decisao/cliente";
import { medirClima, type ClimaMedido } from "@/lib/ai/decisao/clima";
import { lerConfigDoJev } from "@/lib/ai/decisao/config";
import { falhasSeguidas } from "@/lib/ai/decisao/disjuntor";
import { CHAVES_DO_CLIMA, type MotorDoClima } from "@/lib/ai/decisao/metadados-do-clima";
import { avisarAEquipe, TAREFAS_DOS_PEDIDOS, type PedidosObservados } from "@/lib/ai/decisao/pedidos";
import { estadoEfetivoDaTarefa, TAREFA_DO_CLIMA } from "@/lib/ai/decisao/tarefas";
import { codigoDoErroDoJev } from "@/lib/ai/decisao/textos";
import { decidirElegibilidadeDaConversaViaSupabase } from "@/lib/ai/elegibilidade/consulta-supabase";
import {
  ttlDaAutorizacaoMs,
  type DecisaoDaConversa,
} from "@/lib/ai/elegibilidade/gate";
import { DEFAULT_CLASSIFIER_MODEL } from "@/lib/ai/gateway";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { logInvocation, type LogInvocationInput } from "@/lib/ai/log-invocation";
import { DEFAULT_SENTIMENT_THRESHOLD, SENTIMENT_SYSTEM_PROMPT } from "@/lib/ai/prompts/sentiment";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { MENSAGEM_REDIGIDA } from "@/lib/lgpd/cascata";
import { logger } from "@/lib/logger";
import { aiDispatchModeSchema } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { aConversaAgora, perguntarOsPedidosDoCliente } from "@/workers/ai-sentiment-worker.pedidos";

const SENTIMENT_MODEL = DEFAULT_CLASSIFIER_MODEL; // "anthropic/claude-haiku-4-5"
const CLASSIFY_TIMEOUT_MS = 5_000;

// As descrições NÃO são decoração: viram o JSON Schema da ferramenta que o
// provider manda ao modelo.
const sentimentSchema = z.object({
  sentiment_score: z
    .number()
    .min(0)
    .max(1)
    .describe("0 = very negative, 0.5 = neutral, 1 = very positive"),
  reasoning_short: z
    .string()
    .max(280)
    .describe("Short justification for the score, in AT MOST 100 characters"),
});

export interface SentimentResult {
  skipped: boolean;
  reason?: string;
  sentiment_score?: number;
}

export async function processSentiment(event: EventRow): Promise<SentimentResult> {
  try {
    const messageId =
      (event.payload?.["message_id"] as string | undefined) ?? event.entity_id ?? null;
    const conversationId = (event.payload?.["conversation_id"] as string | undefined) ?? null;
    if (!messageId) {
      return { skipped: true, reason: "missing_message_id" };
    }

    const admin = createAdminClient();

    // Lido aqui, além de dentro do ponto (`chaveDaOrganizacao`, que com a
    // tarefa desligada não manda nada), porque o ESTADO do clima muda quem …
    const { data: org } = await admin
      .from("organizations")
      .select("settings, locale")
      .eq("id", event.organization_id)
      .maybeSingle();
    const daOrg = org as { settings?: unknown; locale?: string | null } | null;
    const configDoJev = lerConfigDoJev(daOrg?.settings);
    const climaDoJev = estadoEfetivoDaTarefa(configDoJev, TAREFA_DO_CLIMA);
    // Os pedidos do cliente não dependem do clima: rodam com ele pausado.
    const pedidosRodam = TAREFAS_DOS_PEDIDOS.some((t) => estadoEfetivoDaTarefa(configDoJev, t) !== "desligada");

    // ── Load message (programmatic org filter) ────────────────────────────
    const { data: message, error: msgErr } = await admin
      .from("messages")
      .select("id, body, direction, conversation_id, organization_id, metadata, created_at")
      .eq("id", messageId)
      .eq("organization_id", event.organization_id)
      .maybeSingle();

    if (msgErr || !message) {
      return { skipped: true, reason: "message_not_found" };
    }

    // ── Guard: inbound only ───────────────────────────────────────────────
    if (message.direction !== "inbound") {
      return { skipped: true, reason: "not_inbound" };
    }

    // Os pedidos do cliente também ficam de fora aqui: um pedido por ÁUDIO chega
    // com o corpo vazio, e a transcrição (que o turno lê) só é gravada depois …
    const body = (message.body ?? "").trim();
    if (!body) {
      return { skipped: true, reason: "empty_body" };
    }

    // Os efeitos deste worker são o handoff por sentimento (`ai.sentiment_alert`
    // → `triggerHandoff`) e os pedidos do cliente.
    const convIdParaGate = conversationId ?? (message.conversation_id as string | null);
    let elegib: DecisaoDaConversa | null = null;
    if (convIdParaGate) {
      try {
        elegib = await decidirElegibilidadeDaConversaViaSupabase(admin, {
          organizationId: event.organization_id,
          conversationId: convIdParaGate,
          agora: new Date(),
          ttlMs: ttlDaAutorizacaoMs(process.env),
        });
        if (elegib !== null && !elegib.permite) {
          return { skipped: true, reason: `nao_elegivel_para_ia:${elegib.motivo}` };
        }
      } catch {
        return { skipped: true, reason: "elegibilidade_indeterminada" };
      }
    }

    // A régua de equipe (`settings.crm.team_contact_tags`) significa
    // "atende, mas não repassa sozinho". Ela NÃO entra no `!permite`
    const contatoDaEquipe = elegib?.contatoDaEquipe === true;
    // Os pedidos do cliente também não se aplicam a quem É a equipe:
    const pedidosParaEsteContato = pedidosRodam && !contatoDaEquipe;

    // Antes, a resposta era "o primeiro da organização que atende", ordenado por
    // `is_default` e depois `created_at` — e a conversa que disparou o evento não …
    const { data: conversa } = await admin
      .from("conversations")
      .select("id, channel_session_id, active_ai_agent_id, contact_id, is_group")
      .eq("id", message.conversation_id)
      .eq("organization_id", event.organization_id)
      .maybeSingle();

    // As versões PUBLICADAS ligadas ao número em que a conversa acontece — é
    // quem de fato responde ao cliente por aquela sessão.
    let versoesPublicadasNaSessao: string[] | null = null;
    if (conversa?.channel_session_id) {
      const { data: versoes } = await admin
        .from("ai_agent_versions")
        .select("id, channel_session_id, status")
        .eq("organization_id", event.organization_id)
        .eq("channel_session_id", conversa.channel_session_id)
        .eq("status", "published");
      versoesPublicadasNaSessao = (versoes ?? []).map((v) => v.id as string);
    }

    const { data: candidatos } = await admin
      .from("ai_agents")
      .select(
        "id, config, kind, is_active, paused_at, published_version_id, archived_at, priority, created_at",
      )
      .eq("organization_id", event.organization_id)
      .is("archived_at", null);

    // Sem nenhum agente atendendo (todos pausados/despublicados), não há o que
    // passar de bot para humano:
    if (!(candidatos ?? []).some((c) => agenteAtende(c) || precisaRecuperarLegado(c))) {
      return { skipped: true, reason: "nenhum_agente_no_ar" };
    }

    // Três leituras e uma decifragem: fica atrás de tudo que pula sem ele.
    const resolvido = await resolverModeloDoPonto(
      "sentiment_classify",
      event.organization_id,
      SENTIMENT_MODEL,
      { naFaltaUsarOPadraoDaOrganizacao: true },
    );

    // Sem IA de linguagem e sem o Jev, não há quem meça nem o que perguntar.
    // Para contato da equipe, `pedidosParaEsteContato` já é `false`:
    if (!resolvido && climaDoJev === "desligada" && !pedidosParaEsteContato) {
      return { skipped: true, reason: "ai_gateway_key_missing" };
    }

    const { agente: agent, motivo: motivoDoAgente } = resolverAgenteDaConversa(
      candidatos ?? [],
      conversa
        ? {
            active_ai_agent_id: conversa.active_ai_agent_id as string | null,
            versoesPublicadasNaSessao,
          }
        : null,
    );

    // Sem agente resolvido, o padrão do PRODUTO — nunca o limiar do vizinho.
    const agentConfig = (agent?.config as Record<string, unknown> | null) ?? {};
    const threshold =
      typeof agentConfig["sentiment_threshold"] === "number"
        ? agentConfig["sentiment_threshold"]
        : DEFAULT_SENTIMENT_THRESHOLD;

    const comum = {
      organization_id: event.organization_id,
      // `null`, não `""` (issue #160): o worker roda mesmo sem agente ativo — lê
      // o agente só para o threshold e cai no default —, e string vazia numa …
      agent_id: agent?.id ?? null,
      conversation_id: conversationId ?? message.conversation_id ?? null,
      message_id: messageId,
      invocation_kind: "sentiment_classify",
    } satisfies Partial<LogInvocationInput>;

    // Este worker roda a cada mensagem recebida e não passa pelo seam do engine
    // nem pelo guard do caminho legado — os dois lugares onde o teto vinculava. …
    const orcamento = await podeGastarComIa(event.organization_id, "sentiment_classify");
    if (!orcamento.pode) {
      logger.info("[ai-sentiment-worker] clima não medido: teto de gasto de IA atingido", {
        organization_id: event.organization_id,
        message_id: messageId,
        gasto_cents: orcamento.gastoCents,
        teto_cents: orcamento.tetoCents,
      });
      return { skipped: true, reason: "orcamento_de_ia_estourado" };
    }

    // Numa chamada PRÓPRIA ao Jev, começada aqui e esperada só no fim
    // (`finally`):
    const pedidos: Promise<PedidosObservados | null> = pedidosParaEsteContato
      ? perguntarOsPedidosDoCliente(admin, {
          organizationId: event.organization_id,
          messageId,
          conversationId: conversa?.id ?? null,
          sessaoId: (conversa?.channel_session_id as string | null | undefined) ?? null,
          contactId: conversa?.contact_id ?? null,
          grupo: conversa?.is_group === true,
          iaPodeResponder: elegib?.permite === true,
          // O dreno descarta o turno do modo externo antes de tudo (spec 14), e
          // a regra de hoje não roda.
          atendimentoExterno:
            aiDispatchModeSchema.parse((daOrg?.settings as { ai_dispatch_mode?: unknown } | null | undefined)?.ai_dispatch_mode) ===
            "external",
          agentId: agent?.id ?? null,
          config: configDoJev,
          mensagem: body,
          idioma: normalizarIdioma(daOrg?.locale ?? null),
        })
      : Promise.resolve(null);
    // O clima desta mensagem chamou uma pessoa: o pedido de pessoa que o Jev
    // perceber nela não vira aviso — a conversa já está indo para a equipe.
    let climaChamouUmaPessoa = false;
    try {
      // O Jev ligado só para os pedidos, sem IA de linguagem: o clima não tem
      // quem o meça.
      if (!resolvido && climaDoJev === "desligada") {
        return { skipped: true, reason: "ai_gateway_key_missing" };
      }

      // Três desfechos, e o estado do clima (`./tarefas`) só pesa no primeiro:
      // - mediu:
      const clima: ClimaMedido | null = climaDoJev !== "desligada"
        ? await medirClima({ organizationId: event.organization_id, mensagem: body })
        : null;

      if (clima?.ok) {
        await fecharAvisoDoJev(admin, event.organization_id);
      }
      /**
       * A linha da medição do Jev sai DEPOIS da decisão, com a origem do que
       * aconteceu:
       */
      const registrarMedicaoDoJev = (decidiu: boolean): void => {
        if (!clima?.ok) return;
        logInvocation({
          ...comum,
          provider: "typesafe",
          model: `typesafe/${clima.modelo}`,
          origem_da_escolha: decidiu ? "jev" : "jev_observacao",
          prompt_tokens: clima.tokensDeEntrada,
          completion_tokens: clima.tokensDeSaida,
          latency_ms: clima.latenciaMs,
          // Fracionário, sem o `Math.ceil` de `computeCost`: a centavo por
          // chamada, o Jev custaria ~600x o preço real (D4).
          cost_cents: costCents(clima.modelo, {
            inputTokens: clima.tokensDeEntrada,
            outputTokens: clima.tokensDeSaida,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          }),
          finish_reason: null,
        });
      };

      const jevFalhouNaRede = clima !== null && !clima.ok && clima.tentouRede ? clima : null;
      /** `reservaMediu` é o que o corpo do aviso afirma — por isso só se sabe no fim. */
      const avisarSeExigeAcao = async (reservaMediu: boolean): Promise<void> => {
        if (!jevFalhouNaRede?.exigeAcao) return;
        await avisarNaCentral(admin, {
          organizationId: event.organization_id,
          idioma: normalizarIdioma(daOrg?.locale ?? null),
          motivo: jevFalhouNaRede.motivo,
          temReserva: reservaMediu,
        });
      };
      const registrarFalhaDoJev = (): void => {
        if (jevFalhouNaRede === null) return;
        logInvocation({
          ...comum,
          provider: "typesafe",
          model: `typesafe/${MODELO_DO_JEV}`,
          origem_da_escolha: "jev",
          prompt_tokens: 0,
          completion_tokens: 0,
          latency_ms: jevFalhouNaRede.latenciaMs,
          cost_cents: 0,
          finish_reason: "error",
          error_code: codigoDoErroDoJev(jevFalhouNaRede.motivo),
          error_payload: { motivo: jevFalhouNaRede.motivo },
        });
      };

      let decisao: { score: number; engine: MotorDoClima; latenciaMs: number };
      if (clima?.ok && (climaDoJev === "decidindo" || resolvido === null)) {
        decisao = { score: clima.score01, engine: "jev", latenciaMs: clima.latenciaMs };
      } else if (resolvido === null) {
        registrarFalhaDoJev();
        if (jevFalhouNaRede) {
          await avisarSeExigeAcao(false);
          // Sem IA de linguagem, a falha que "passa sozinha" (fora do ar, lento,
          // ilegível) deixa o clima sem medição do mesmo jeito — e enquanto ela …
          if (
            !jevFalhouNaRede.exigeAcao &&
            falhasSeguidas({ organizationId: event.organization_id, tarefa: TAREFA_DO_CLIMA.id }) >=
              FALHAS_SEGUIDAS_PARA_AVISAR_SEM_RESERVA
          ) {
            await avisarNaCentral(admin, {
              organizationId: event.organization_id,
              idioma: normalizarIdioma(daOrg?.locale ?? null),
              motivo: jevFalhouNaRede.motivo,
              temReserva: false,
              quedaSustentada: true,
            });
          }
          return { skipped: true, reason: "jev_falhou_sem_reserva" };
        }
        // O Jev está ligado aqui (desligado e sem IA de linguagem, o worker já saiu
        // lá em cima), então o motivo é o dele:
        return {
          skipped: true,
          reason: clima?.ok === false ? `jev_${clima.motivo}` : "ai_gateway_key_missing",
        };
      } else {
        // O Jev ligado, com chave, e sem resposta: quem mede é a reserva.
        const reserva = clima !== null && !clima.ok && clima.motivo !== "sem_credencial";
        const origem = reserva ? ({ origem_da_escolha: "reserva_do_jev" } as const) : {};
        const inicio = Date.now();
        let medido: Awaited<ReturnType<typeof classificarComLlm>> | null = null;
        let erroDaIa: unknown = null;
        try {
          medido = await classificarComLlm(resolvido.model, body);
        } catch (err) {
          erroDaIa = err;
          // A FALHA também vira linha em `llm_calls`. A 0128 fez isso para o seam do
          // agent-engine, e este worker não passa por lá — então, até aqui, escolher …
          logInvocation({
            ...comum,
            ...(clima?.ok ? ({ origem_da_escolha: "jev_cobriu" } as const) : {}),
            // O provedor EFETIVO do binding — sem ele, o palpite por barra
            // carimbaria `openrouter` num id de modelo de provedor personalizado …
            provider: resolvido.provider,
            model: resolvido.modelId,
            prompt_tokens: 0,
            completion_tokens: 0,
            latency_ms: Date.now() - inicio,
            cost_cents: 0,
            finish_reason: "error",
            error_payload: { message: err instanceof Error ? err.message : String(err) },
          });
        }
        if (medido !== null) {
          const latenciaMs = Date.now() - inicio;
          logInvocation({
            ...comum,
            ...origem,
            // O provedor EFETIVO do binding (issue #3098): o id do modelo pode
            // trazer barra sem ser da OpenRouter — o provedor personalizado da …
            provider: resolvido.provider,
            model: resolvido.modelId,
            prompt_tokens: medido.promptTokens,
            completion_tokens: medido.completionTokens,
            latency_ms: latenciaMs,
            cost_cents: await computeCost({
              model: resolvido.modelId,
              promptTokens: medido.promptTokens,
              completionTokens: medido.completionTokens,
            }),
            finish_reason: null,
          });
          decisao = { score: medido.score, engine: "llm", latenciaMs };
          await avisarSeExigeAcao(true);
        } else if (clima?.ok) {
          // Observação com a IA de sempre caída: o Jev já mediu, e a nota dele é a
          // única que existe.
          decisao = { score: clima.score01, engine: "jev", latenciaMs: clima.latenciaMs };
        } else {
          // Ninguém mediu. O `throw` mantém o desfecho de antes — quem decide o
          // retorno continua sendo o catch global, que nunca derruba o bot.
          registrarFalhaDoJev();
          await avisarSeExigeAcao(false);
          throw erroDaIa;
        }
      }

      registrarMedicaoDoJev(decisao.engine === "jev");

      // ── Merge sentiment into messages.metadata ────────────────────────────
      const existingMetadata = (message.metadata as Record<string, unknown> | null) ?? {};
      const updatedMetadata = {
        ...existingMetadata,
        [CHAVES_DO_CLIMA.nota]: decisao.score,
        sentiment_latency_ms: decisao.latenciaMs,
        [CHAVES_DO_CLIMA.motor]: decisao.engine,
        // O limiar COM O QUAL esta nota foi cortada (#2219): é o do agente da
        // conversa, e não o default.
        [CHAVES_DO_CLIMA.limiar]: threshold,
        ...(clima?.ok
          ? { [CHAVES_DO_CLIMA.notaDoJev]: clima.score01, [CHAVES_DO_CLIMA.modeloDoJev]: clima.modelo }
          : {}),
      };

      const { error: updateErr } = await admin
        .from("messages")
        .update({ metadata: updatedMetadata })
        .eq("id", messageId)
        .eq("organization_id", event.organization_id)
        // Mesma guarda LGPD do media-derive-worker (#1991): `updatedMetadata`
        // parte da foto lida antes da classificação, e a anonimização que rodar
        // nesse meio tempo zera `metadata` — regravá-la devolveria o dado
        // apagado, mais a nota derivada, a uma mensagem já redigida.
        .filter("body", "isdistinct", MENSAGEM_REDIGIDA);

      if (updateErr) {
        console.warn("[ai-sentiment-worker] metadata update failed", {
          message_id: messageId,
          error: updateErr.message,
        });
      }

      // #3534: o contato da equipe é medido e registrado, mas o alerta não sai
      // — é ele que dispara o handoff e o silêncio. O limiar não muda;
      if (decisao.score < threshold && !contatoDaEquipe) {
        const { error: emitErr } = await admin.rpc(
          "emit_event" as never,
          {
            p_event_type: "ai.sentiment_alert",
            p_entity_kind: "message",
            p_entity_id: messageId,
            p_payload: {
              message_id: messageId,
              conversation_id: conversationId ?? message.conversation_id ?? null,
              [CHAVES_DO_CLIMA.nota]: decisao.score,
              // Qual motor mediu: a passagem para humano marca "(percebido pelo
              // Jev)" na linha do tempo da equipe (D11).
              [CHAVES_DO_CLIMA.motor]: decisao.engine,
            },
            // `agent_id` e `motivo` viajam com o alerta porque o limiar é o número
            // que decidiu emiti-lo:
            p_metadata: {
              source: "ai-sentiment-worker",
              threshold,
              agent_id: agent?.id ?? null,
              agente_resolvido_por: motivoDoAgente,
            },
            p_organization_id: event.organization_id,
          } as never,
        );

        if (emitErr) {
          console.warn("[ai-sentiment-worker] ai.sentiment_alert emit failed", {
            message_id: messageId,
            error: emitErr.message,
          });
        } else {
          climaChamouUmaPessoa = true;
        }
      }

      return { skipped: false, sentiment_score: decisao.score };
    } finally {
      const observados = await pedidos;
      if (observados) {
        await avisarAEquipe(admin, observados, { chamouUmaPessoa: climaChamouUmaPessoa }, () =>
          aConversaAgora(
            admin,
            event.organization_id,
            observados.entrada.conversationId,
            (message.created_at as string | null | undefined) ?? null,
          ),
        );
      }
    }
  } catch (err) {
    // Global catch: NEVER throw — must not break the bot path.
    console.warn("[ai-sentiment-worker] sentiment_classify_failed", {
      event_id: event.id,
      error: err instanceof Error ? err.message : String(err),
    });
    return { skipped: true, reason: "classify_failed" };
  }
}

async function classificarComLlm(
  model: LanguageModel,
  body: string,
): Promise<{ score: number; promptTokens: number; completionTokens: number }> {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), CLASSIFY_TIMEOUT_MS);
  try {
    const generated = await generateObject({
      model,
      schema: sentimentSchema,
      system: SENTIMENT_SYSTEM_PROMPT,
      prompt: body,
      temperature: 0,
      // 80 era pequeno demais e nunca tinha sido exercitado (o worker morria
      // antes, na autenticação).
      maxOutputTokens: 256,
      abortSignal: abortController.signal,
    });
    const usage = generated.usage as
      | { inputTokens?: number; outputTokens?: number; promptTokens?: number; completionTokens?: number }
      | undefined;
    return {
      score: generated.object.sentiment_score,
      promptTokens: usage?.inputTokens ?? usage?.promptTokens ?? 0,
      completionTokens: usage?.outputTokens ?? usage?.completionTokens ?? 0,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/** Quantas falhas seguidas, sem IA de linguagem, fazem de um tropeço uma queda. */
const FALHAS_SEGUIDAS_PARA_AVISAR_SEM_RESERVA = 5;
