/**
 * Consome `media.derive_requested`: baixa a mídia persistida (Onda 0), gera o
 * derivado textual model-agnóstico (transcrição/visão/pdf) e grava em …
 */
import { generateText } from "ai";
import type pg from "pg";

import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";
import { provedorDaChamada } from "@/lib/ai/log-invocation";
import { visaoEmVigor } from "@/lib/ai/pontos/capacidade-em-vigor";
import { PONTO_TRANSCRICAO_DE_AUDIO, PONTO_VISAO_DE_IMAGEM } from "@/lib/ai/pontos/registro";
import { costCents, type TokenUsage } from "@/lib/agent-engine/edge/llm/pricing";
import { custoDoModeloForaDoMotor } from "@/lib/agent-engine/edge/llm/pricing-do-catalogo";
import {
  aplicarOrcamento,
  LlmBudgetExceededError,
  normalizarErro,
  tetoDeSaida,
  tetoDeSaidaDaOrganizacao,
} from "@/lib/agent-engine/edge/llm/run-model-call";
import { normalizarChaveDeOrcamento } from "@/lib/agent-engine/edge/llm/orcamento";
import { chaveDeOrcamentoDaInstalacao } from "@/lib/instalacao/comportamento";
import {
  resolveOrgLlmConfig,
  type LlmEdgeConfig,
  type OrgLlmConfig,
} from "@/lib/agent-engine/edge/llm/credentials";
import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { createPool } from "@/lib/agent-engine/db/pool";
import { env } from "@/lib/env";
import type { EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { deriveMediaText, type DeriveDeps } from "@/lib/messaging/media/derive";
import { isMediaPathInOrganization } from "@/lib/messaging/media/upload-validation";
import { MARCADOR_NAO_LIDA, TIPOS_DERIVAVEIS } from "@/lib/messaging/media/derivable";
import { deriveVideoText } from "@/lib/messaging/media/video-derive";
import {
  decidirTranscricao,
  type DecisaoDeTranscricao,
  type OrigemDaTranscricao,
} from "@/lib/messaging/media/escada-de-transcricao";
import { TranscriptionTooLargeError, type TranscriptionProvider } from "@/lib/messaging/media/transcription";
import { logger } from "@/lib/logger";
import { validarParProvedorModelo } from "@/lib/ai/par-provedor-modelo";
import { reagirAConclusaoDeDerivacao } from "@/lib/escalacao/handoff-tecnico";
import { createAdminClient } from "@/lib/supabase/admin";
import { motivoDaRecusaDeDestino } from "@/lib/automation/destinos-internos-autorizados";
import { DETALHE_TECNICO } from "@/lib/event-log/aviso-de-evento-morto";
import { MENSAGEM_REDIGIDA } from "@/lib/lgpd/cascata";
import { lerPessoalDaConversa } from "@/lib/contacts/contato-pessoal";
import { avaliarPedidosFalados } from "@/workers/media-derive-worker.pedidos";

export const MEDIA_DERIVE_CONSUMER_KEY = "media_derive_v1";
const DRAIN_MAX_ATTEMPTS = 5; // espelho de lib/event-log/drain.ts

// Lista compartilhada com o drain do turno — ver lib/messaging/media/derivable.ts.

// ponytail: singleton lazy — o drain só nos dá o admin client; resolveOrgLlmConfig
// exige pg.Pool direto.
let _pool: pg.Pool | null = null;
function derivePool(): pg.Pool {
  if (!_pool) _pool = createPool(process.env.SUPABASE_DB_URL ?? "");
  return _pool;
}

interface MessageRow {
  id: string;
  organization_id: string;
  /** A conversa da mensagem: é onde o handoff da #2210 deixa a sua marca. */
  conversation_id: string;
  type: string;
  media_mime: string | null;
  media_storage_path: string | null;
  media_derived_status: string | null;
  /**
   * Onde o motivo do `failed` mora: sem ele o operador vê o estado sem a causa.
   * É também o marcador da retenção (migration 0557, #1534):
   */
  metadata: Record<string, unknown> | null;
  /** Só a mensagem ENTRADA do cliente vira pedido (#2233) — ver o guard lá embaixo. */
  direction: string | null;
  /** Áudio do atendente não é pedido nenhum: `user` e `external_device` são gente. */
  sent_via: string | null;
  /** Quando a mensagem entrou, para `aConversaAgora` comparar com o handoff. */
  created_at: string | null;
}

/**
 * Os `sent_via` de quem é PESSOA (mesma lista da consulta da #2210: quem
 * responde do inbox ou do celular).
 */
const ENVIADO_POR_PESSOA: ReadonlySet<string> = new Set(["user", "external_device"]);

export async function deriveMessageMedia(row: EventRow): Promise<HandlerResult> {
  const consumer_key = MEDIA_DERIVE_CONSUMER_KEY;
  const messageId = (row.payload.message_id as string | undefined) ?? row.entity_id;
  if (!messageId) return { consumer_key, status: "skipped", detail: "no message_id" };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("messages")
    .select(
      "id, organization_id, conversation_id, type, media_mime, media_storage_path, media_derived_status, metadata, direction, sent_via, created_at",
    )
    .eq("id", messageId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (error) return { consumer_key, status: "error", detail: error.message };

  const msg = data as MessageRow | null;
  if (!msg) return { consumer_key, status: "skipped", detail: "no media" };

  // Desistir DE PROPÓSITO grava `skipped` (terminal em DERIVACAO_TERMINADA).
  const markSkipped = async (detail: string): Promise<HandlerResult> => {
    try {
      const { error } = await admin.from("messages")
        .update({ media_derived_status: "skipped" })
        .eq("id", msg.id).eq("organization_id", msg.organization_id);
      if (!error) return { consumer_key, status: "skipped", detail };
    } catch {
      // O dreno precisa tentar de novo; a causa externa não vai para o recibo.
    }
    return { consumer_key, status: "error", detail: "skip_status_update_failed" };
  };

  // A linha é da org do evento; o objeto apontado por ela ainda precisa ser.
  // O admin ignora a RLS do Storage:
  if (msg.media_storage_path && !isMediaPathInOrganization(msg.media_storage_path, row.organization_id)) {
    return markSkipped("invalid_media_path");
  }

  // A retenção já retirou esta mídia (migration 0557, #1534): não há o que
  // derivar e, principalmente, nada a baixar do provedor — o `media_storage_path` …
  if (msg.metadata?.media_status === "expired") return markSkipped("expired by retention");

  if (!msg.media_storage_path) return markSkipped("no media");
  if (msg.media_derived_status === "ready") return { consumer_key, status: "skipped", detail: "already derived" };

  // ⚠️ CONTATO PESSOAL (spec 21) NÃO É LEITURA DE IA — #3592.
  const donoDaMidia = await lerPessoalDaConversa(admin, {
    organizationId: msg.organization_id,
    conversationId: msg.conversation_id,
  });
  // Falha de leitura FECHA O GASTO em vez de abrir. Na entrada de mensagem a
  // mesma dúvida segue o fluxo (a mensagem já está gravada;
  if (donoDaMidia.erro) {
    logger.warn("[media-derive] leitura de is_personal falhou; a mídia não vai ao provedor", {
      organization_id: msg.organization_id,
      conversation_id: msg.conversation_id,
      detail: donoDaMidia.erro,
    });
    return { consumer_key, status: "error", detail: "personal_check_failed" };
  }
  if (donoDaMidia.pessoal) return markSkipped("contato pessoal");

  if (!TIPOS_DERIVAVEIS.has(msg.type)) return { consumer_key, status: "skipped", detail: `type ${msg.type}` };
  // Vídeo é opt-in (custo: ffmpeg + N chamadas de visão): só deriva se algum agente
  // publicado da org tem video_frames_enabled=true (flag da migration 0058).
  if (msg.type === "video") {
    const { data: flag } = await admin
      .from("ai_agent_versions")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("status", "published")
      .eq("video_frames_enabled", true)
      .limit(1)
      .maybeSingle();
    if (!flag) return markSkipped("video_frames_disabled");
  }

  /** O que o operador chama de "isto" — o aviso não pode falar em `msg.type`. */
  const rotuloDoTipo =
    ({ image: "imagem", audio: "áudio", document: "documento", video: "vídeo" } as Record<
      string,
      string
    >)[msg.type] ?? "mídia";

  // Grava o MARCADOR junto do `failed`, e é o que separa "o agente não sabe que
  // existe arquivo" de "o agente sabe que não conseguiu ler".
  const markFailed = async (motivo: string) => {
    return admin.from("messages")
      .update({
        media_derived_text: MARCADOR_NAO_LIDA,
        media_derived_status: "failed",
        metadata: { ...(msg.metadata ?? {}), media_derived_motivo: motivo },
      })
      .eq("id", msg.id).eq("organization_id", msg.organization_id)
      // A mesma guarda LGPD do caminho `ready` (#1991): `metadata` aqui é a
      // foto lida no começo, e a anonimização que acontecer no meio a zera —
      // regravá-la devolveria à linha redigida o que a cascata apagou.
      .filter("body", "isdistinct", MENSAGEM_REDIGIDA);
  };

  try {
    const dl = await admin.storage.from("whatsapp-media").download(msg.media_storage_path);
    if (dl.error || !dl.data) throw new Error(`storage_download_failed: ${dl.error?.message ?? "no_data"}`);
    const buffer = Buffer.from(await dl.data.arrayBuffer());

    // Credencial BYOK da org p/ visão (imagem).
    const llmCfg: LlmEdgeConfig = {
      anthropicApiKey: process.env.ANTHROPIC_API_KEY,
      openaiApiKey: process.env.OPENAI_API_KEY,
      // Sem esta linha, a instalação que escolheu OpenRouter no install.sh (a
      // primeira opção do menu) não tem chave nenhuma que este seam aceite …
      openrouterApiKey: process.env.OPENROUTER_API_KEY,
      cacheTtl: "1h",
    };

    // `visao_de_imagem` está no registro de pontos, sem `fixo`, e fora dos
    // pontos governados pela versão publicada — ou seja, a tela o oferece como …
    const bindingDaVisao = await lerBindingDoPonto(admin, row.organization_id, "visao_de_imagem");
    // A `base_url` do binding de visão, para descer até o factory do provedor.
    let baseUrlDaVisao: string | null = null;
    let llm: Awaited<ReturnType<typeof resolveOrgLlmConfig>> | null = null;
    // De onde veio o MODELO que vai sair (binding do ponto ou padrão da org) —
    // é metade do log estruturado da chamada (issue #2377).
    let origemDoModelo = "padrao";

    if (bindingDaVisao) {
      try {
        const comBinding = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id, {
          provider: bindingDaVisao.provider,
          credentialId: bindingDaVisao.credential_id,
        });
        llm = { ...comBinding, defaultModel: bindingDaVisao.model_id };
        origemDoModelo = "binding";
        // Só vale se a credencial do binding resolveu: no catch abaixo o worker
        // volta para o padrão da org, e aí o endpoint do padrão é o correto.
        baseUrlDaVisao = bindingDaVisao.base_url;
      } catch (err) {
        // Binding apontando para provedor sem chave não pode derrubar a
        // derivação inteira:
        logger.warn("[media-derive] binding de visão sem credencial utilizável; usando o padrão da org", {
          organization_id: row.organization_id,
          provider: bindingDaVisao.provider,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (!llm) {
      llm = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id);
    }

    // O comentário antigo — "a transcrição é SEMPRE do Whisper (api.openai.com),
    // então precisa de uma chave OpenAI" — era verdadeiro, e é justamente o …
    const precisaTranscricao = msg.type === "audio" || msg.type === "video";
    let conversa: Awaited<ReturnType<typeof resolveOrgLlmConfig>> | null = llm;
    if (precisaTranscricao && bindingDaVisao) {
      // O `llm` acima é o binding de VISÃO. O degrau 3 pede o modelo de
      // CONVERSA — o padrão da organização, resolvido sem override.
      try {
        conversa = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id);
      } catch {
        conversa = null;
      }
    }

    // Thunk, não valor: a credencial OpenAI só é LIDA se o serviço de
    // transcrição da instalação (degrau 1) não valer.
    const chaveOpenai = async (): Promise<string | null> => {
      if (llm.provider === "openai") return llm.apiKey;
      try {
        const oa = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id, {
          provider: "openai",
        });
        return oa.apiKey;
      } catch {
        return null; // sem credencial e sem chave da instalação: nenhum degrau OpenAI
      }
    };

    // A escada roda SEMPRE: `deps.transcriber` existe para todo tipo (vídeo
    // também transcreve), e antes da escada ele era montado sem condicional. …
    const decisao: DecisaoDeTranscricao = await decidirTranscricao({
      conversa:
        precisaTranscricao && conversa
          ? { provider: conversa.provider, apiKey: conversa.apiKey, modelId: conversa.defaultModel }
          : null,
      chaveOpenai,
      // Degrau 0: o Scribe que a organização escolheu no painel.
      elevenlabsEscolhido: async () => {
        if (!precisaTranscricao) return null;
        const binding = await lerBindingDoPonto(admin, row.organization_id, "transcricao_de_audio");
        if (binding?.provider !== "elevenlabs") return null;
        try {
          const el = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id, {
            provider: "elevenlabs",
            credentialId: binding.credential_id,
          });
          return { apiKey: el.apiKey, modelId: binding.model_id || "scribe_v1" };
        } catch (err) {
          logger.warn("[media-derive] ElevenLabs escolhido para transcrever, sem credencial utilizável; seguindo a escada", {
            organization_id: row.organization_id,
            error: err instanceof Error ? err.message : String(err),
          });
          return null;
        }
      },
    });
    logger.info("[media-derive] transcrição resolvida", {
      organization_id: row.organization_id,
      origem: decisao.origem,
      motivo: decisao.motivo,
    });

    // Antes: sem chave OpenAI o worker gravava um texto-marcador e seguia —
    // `media_derived_status` acabava em `ready` (ou ficava nulo, quando o …
    if (msg.type === "audio" && !decisao.transcriber) {
      await markFailed(decisao.motivo);
      await avisarMidiaNaoLida(
        msg.organization_id,
        rotuloDoTipo,
        decisao.motivo,
        "Add the organization's conversation provider key (AI Providers) or the OpenAI key that transcribes — after that the next voice note turns into text again.",
      );
      return { consumer_key, status: "ok", detail: `transcricao_indisponivel: ${decisao.origem}` };
    }

    // `resolveOrgLlmConfig` cai na chave da INSTALAÇÃO (`.env`) quando a
    // organização não tem credencial própria ativa e validada — é o último …
    const chaveEhDaInstalacao = llm.origemDaChave === "chave_da_instalacao";

    // O 5º argumento é a `base_url` do binding: o factory precisa dela para não
    // cair no endpoint padrão do provedor (ver o comentário lá em cima).
    const deps = buildDeriveDeps(llm, decisao, row.organization_id, admin, baseUrlDaVisao, chaveEhDaInstalacao, origemDoModelo);

    const text = await deriveMediaText(msg.type, buffer, msg.media_mime ?? "application/octet-stream", deps);

    // Um provedor que responde 200 sem nada fazia o worker gravar `ready` com
    // `media_derived_text=''`:
    if (msg.type === "audio" && !text.trim()) {
      const motivo =
        `the model returned an empty audio transcription (${decisao.origem}: ${decisao.motivo})`;
      await markFailed(motivo);
      await avisarMidiaNaoLida(
        msg.organization_id,
        rotuloDoTipo,
        motivo,
        "The provider responded without text. Check the model in AI Providers: if it accepts audio but returns empty, switch to another model with audio capability.",
      );
      return { consumer_key, status: "ok", detail: "transcricao_vazia" };
    }

    // A anonimização apaga o body (vira `'[mensagem anonimizada]'`) e zera a
    // mídia.
    const { data: gravados, error: erroDaGravacao } = await admin
      .from("messages")
      .update({ media_derived_text: text, media_derived_status: "ready" })
      .eq("id", msg.id)
      .eq("organization_id", msg.organization_id)
      .filter("body", "isdistinct", MENSAGEM_REDIGIDA)
      .select("id");
    if (erroDaGravacao) return { consumer_key, status: "error", detail: erroDaGravacao.message };
    if (!gravados || gravados.length === 0) {
      return { consumer_key, status: "skipped", detail: "message_redacted" };
    }
    // #2210 — o texto chegou. Se o turno já tiver rodado SEM ele e tiver
    // passado a conversa para humano por "não há transcrição de texto", é aqui …
    await reagirAConclusaoDeDerivacao(admin, {
      organizationId: msg.organization_id,
      conversationId: msg.conversation_id,
      messageId: msg.id,
      requestId: row.id,
    });
    // A cascata da onda 3 sobre a transcrição — a regra de hoje e, só onde ela
    // disse não, o Jev —, que é o que faz um "não quero mais receber" falado …
    if (
      msg.type === "audio" &&
      msg.direction === "inbound" &&
      !ENVIADO_POR_PESSOA.has(msg.sent_via ?? "") &&
      text.trim() !== ""
    ) {
      await avaliarPedidosFalados(admin, {
        organizationId: msg.organization_id,
        messageId: msg.id,
        conversationId: msg.conversation_id,
        transcricao: text,
        recebidaEm: msg.created_at ?? null,
      });
    }
    return { consumer_key, status: "ok" };
  } catch (err) {
    if (err instanceof TranscriptionTooLargeError) {
      const motivo = "the audio exceeds OpenRouter's 25 MB transcription limit and wasn't sent to the service";
      try {
        const { error } = await markFailed(motivo);
        if (error) return { consumer_key, status: "error", detail: "failed_status_update_failed" };
      } catch {
        return { consumer_key, status: "error", detail: "failed_status_update_failed" };
      }
      await avisarMidiaNaoLida(
        msg.organization_id, rotuloDoTipo, motivo,
        "Send a smaller audio, up to 25 MB, so the content can be transcribed.",
      );
      return { consumer_key, status: "skipped", detail: "transcription_audio_too_large" };
    }
    const detail = err instanceof Error ? err.message : String(err);
    if (row.attempts >= DRAIN_MAX_ATTEMPTS - 1) {
      logger.error("[media-derive] failed permanently", { message_id: msg.id, detail });
      await markFailed(
        `the derivation of ${rotuloDoTipo} failed on every attempt: ${detail.slice(0, 200)}`,
      );
      // As recusas que este worker já sabia explicar — modelo sem visão,
      // provedor indisponível, falta de chave da OpenAI para transcrever …
      await avisarMidiaNaoLida(
        msg.organization_id,
        rotuloDoTipo,
        "reading failed on every attempt, when opening the file or calling the AI provider",
        "The file's content didn't reach the agent. From the next message on it knows there was a file it couldn't read, and replies saying so instead of guessing what was in it.",
        detail.slice(0, 200),
      );
    }
    return { consumer_key, status: "error", detail };
  }
}

/** Lê o binding de um ponto. Fora do `gateway-binding.ts` de propósito: */
async function lerBindingDoPonto(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  purpose: string,
): Promise<{
  provider: string;
  model_id: string;
  credential_id: string | null;
  base_url: string | null;
} | null> {
  const { data, error } = await admin
    .from("ai_purpose_bindings")
    .select("provider, model_id, credential_id, base_url")
    .eq("organization_id", organizationId)
    .eq("purpose", purpose)
    .eq("is_enabled", true)
    .maybeSingle();
  if (error) {
    logger.warn("[media-derive] não consegui ler o binding do ponto", {
      organization_id: organizationId,
      purpose,
      error: error.message,
    });
    return null;
  }
  return (
    (data as {
      provider: string;
      model_id: string;
      credential_id: string | null;
      base_url: string | null;
    } | null) ?? null
  );
}

function buildDeriveDeps(
  llm: Pick<OrgLlmConfig, "provider" | "apiKey" | "defaultModel" | "orcamento" | "orcamentoIndisponivelPorque" | "origemDaChave" | "params">,
  decisao: DecisaoDeTranscricao,
  orgId: string,
  admin: ReturnType<typeof createAdminClient>,
  // Endpoint próprio do binding de visão, quando houver. `null` = usa o padrão
  // do provedor, que é o comportamento do turno do agente sem `baseUrl`.
  baseUrlDaVisao: string | null = null,
  chaveEhDaInstalacao = false,
  // De onde veio o MODELO (issue #2377): o log da recusa de par precisa dizer
  // se veio do binding do ponto ou do padrao da organizacao.
  origemDoModelo = "padrao",
): DeriveDeps {
  const registry = createDefaultRegistry();
  // Thunk, não consulta: nada vai ao banco até a visão ser de fato perguntada,
  // e num provedor direto `visaoEmVigor` nem pergunta.
  const catalogo = async (): Promise<boolean | null> => {
    const { data } = await admin
      .from("ai_models")
      .select("supports_vision")
      .eq("provider", llm.provider)
      .eq("model_id", llm.defaultModel ?? "")
      .is("deprecated_at", null)
      .maybeSingle();
    return data?.supports_vision ?? null;
  };
  // O gate de orçamento do seam, não uma cópia: mesmo veredito, mesmo item
  // `budget_exceeded` na Central, mesma linha `orcamento_esgotado` em …
  const barradoPeloTeto = async (d: {
    tipo: "imagem" | "áudio";
    oQueNaoSaiu: string;
    purpose: string;
    provider: string;
    model: string;
    origem: string;
  }): Promise<boolean> => {
    try {
      await aplicarOrcamento({
        db: derivePool(),
        organizationId: orgId,
        orcamentoDaConfig: llm.orcamento,
        orcamentoIndisponivelPorque: llm.orcamentoIndisponivelPorque,
        // A mesma chave efetiva do seam: a tela de admin vence, o `.env` é o piso.
        chave: chaveDeOrcamentoDaInstalacao(normalizarChaveDeOrcamento(env.AI_BUDGET_ENFORCEMENT)),
        // O teto do PLANO só vincula a chave da instalação (cobrança do revendedor §5).
        origemDaChave: llm.origemDaChave,
        purpose: d.purpose,
        provider: d.provider,
        model: d.model,
        origem: d.origem,
        input: { tenantId: orgId },
        log: logger,
      });
      return false;
    } catch (err) {
      if (!(err instanceof LlmBudgetExceededError)) throw err;
      await avisarMidiaNaoLida(
        orgId,
        d.tipo,
        `this month's AI spending limit was reached and the AI is set to stop at it, so ${d.oQueNaoSaiu} to the provider`,
        "While the limit applies, the AI doesn't reply either: conversations go to the human support queue.",
        undefined,
        "To fix it, raise the limit or turn off the stop in AI Usage › Budget.",
      );
      return true;
    }
  };
  const describeImage: DeriveDeps["describeImage"] = async (buffer, mime) => {
    // ⚠️ A resposta é resolvida AQUI, não na montagem das deps, porque num
    // roteador ela depende do catálogo e a consulta é assíncrona.
    const visao = await visaoEmVigor({
      provider: llm.provider,
      modelId: llm.defaultModel ?? "",
      catalogo,
    });
    const visionCapable = visao.enxerga;
    // Antes daqui, modelo sem visão devolvia "" e pronto: o cliente mandava a
    // foto do produto ou o comprovante, o agente respondia como se nada tivesse …
    if (!visionCapable) {
      // "não sei" e "não consegue" são estados diferentes, e o aviso precisa
      // dizer qual é.
      const motivo = visao.sabemos
        ? `the model ${llm.defaultModel ?? "configurado"} doesn't see images`
        : `I don't know whether the model ${llm.defaultModel ?? "configurado"} sees images, so I didn't risk sending the photo — choose a model from the catalog in AI Agent → Providers`;
      await avisarMidiaNaoLida(orgId, "imagem", motivo);
      return MARCADOR_NAO_LIDA;
    }
    // O endereço é escolhido por quem administra a instalação (o campo de
    // endereço do binding) e a chamada leva a chave do provedor no cabeçalho …
    if (baseUrlDaVisao && chaveEhDaInstalacao) {
      await avisarMidiaNaoLida(
        orgId,
        "imagem",
        "the AI address set for this company is only used with its own credential: add the company's key in AI Agent and Providers, or remove the custom address to go back to the installation's default provider",
      );
      return MARCADOR_NAO_LIDA;
    }
    if (baseUrlDaVisao) {
      const recusa = await motivoDaRecusaDeDestino(baseUrlDaVisao, "organizacao");
      if (recusa) {
        await avisarMidiaNaoLida(
          orgId,
          "imagem",
          "the address set for vision wasn't accepted as a destination, so I didn't send the image or the key there — check the provider's address in AI Agent and Providers; an address chosen by the company can't point to the server's internal network",
          undefined,
          recusa,
        );
        return MARCADOR_NAO_LIDA;
      }
    }
    const factory = registry[llm.provider];
    if (!factory) {
      await avisarMidiaNaoLida(orgId, "imagem", `the provider ${llm.provider} isn't available on this installation`);
      return MARCADOR_NAO_LIDA;
    }
    // Caminho especializado: era um dos que falhavam sozinhos enquanto o
    // atendimento de texto ia bem, porque o `default_model` resolvido aqui …
    const parDaVisao = validarParProvedorModelo(llm.provider, llm.defaultModel ?? "");
    if (!parDaVisao.valido) {
      logger.warn("ia: par provedor+modelo recusado antes da chamada", {
        organization_id: orgId,
        purpose: "visao_de_imagem",
        provider: llm.provider,
        model: llm.defaultModel ?? "",
        origem_da_configuracao: origemDoModelo,
        motivo: parDaVisao.motivo,
      });
      await avisarMidiaNaoLida(orgId, "imagem", parDaVisao.motivo);
      return MARCADOR_NAO_LIDA;
    }
    const modelo = llm.defaultModel ?? "";
    // A visão grava custo em `llm_calls` e soma no gasto do mês, mas chama o
    // provedor fora do `runModelCall` — então o "Parar a IA ao chegar no …
    if (
      await barradoPeloTeto({
        tipo: "imagem",
        oQueNaoSaiu: "the photo wasn't sent",
        purpose: PONTO_VISAO_DE_IMAGEM,
        provider: llm.provider,
        model: modelo,
        origem: origemDoModelo,
      })
    ) {
      return MARCADOR_NAO_LIDA;
    }
    const inicio = Date.now();
    let res: Awaited<ReturnType<typeof generateText>>;
    try {
      res = await generateText({
        model: factory(llm.apiKey, modelo, baseUrlDaVisao ?? undefined),
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "Objectively describe this image in 1-2 sentences, in English, so a sales agent understands what the customer sent." },
              // AI SDK v7: file part com mediaType (o antigo image part é deprecated).
              { type: "file", data: buffer, mediaType: mime.split(";")[0]! },
            ],
          },
        ],
        // Sem teto, a OpenRouter reserva o MÁXIMO do modelo contra o saldo da
        // chave e recusa com crédito baixo.
        maxOutputTokens: tetoDeSaida(tetoDeSaidaDaOrganizacao(llm.params), undefined),
      });
    } catch (err) {
      registrarChamadaDeMidia(admin, orgId, () =>
        linhaDeFalha(err, { purpose: PONTO_VISAO_DE_IMAGEM, provider: llm.provider, model: modelo, inicio }),
      );
      throw err;
    }
    registrarChamadaDeMidia(admin, orgId, () => {
      const latency_ms = Date.now() - inicio;
      const uso = {
        inputTokens: res.usage.inputTokens ?? 0,
        outputTokens: res.usage.outputTokens ?? 0,
        cacheReadTokens: res.usage.inputTokenDetails.cacheReadTokens ?? 0,
        cacheWriteTokens: res.usage.inputTokenDetails.cacheWriteTokens ?? 0,
      };
      const linhaCom = (cost_cents: number | null): ChamadaDeMidia => ({
        purpose: PONTO_VISAO_DE_IMAGEM,
        provider: llm.provider,
        model: modelo,
        input_tokens: uso.inputTokens,
        output_tokens: uso.outputTokens,
        cache_read_tokens: uso.cacheReadTokens,
        cache_write_tokens: uso.cacheWriteTokens,
        cost_cents,
        latency_ms,
      });
      // A mesma régua do seam: tabela estática primeiro; o catálogo da instalação só
      // quando ela não conhece o modelo — e depois de o texto já ter voltado.
      return custoComCatalogo(modelo, llm.provider, uso, linhaCom);
    });
    return res.text;
  };
  // Sem chave OpenAI não há como transcrever: devolver string vazia é honesto
  // (o derivado fica vazio e o marcador "[áudio]" continua valendo) e evita o …
  const semTranscricao: DeriveDeps["transcriber"] = {
    transcribe: async () => {
      // Mesma razão da visão: devolver "" fazia o agente responder ao áudio
      // como se ele não existisse.
      await avisarMidiaNaoLida(orgId, "áudio", "an OpenAI key is missing to transcribe");
      return MARCADOR_NAO_LIDA;
    },
  };
  // O endereço do serviço de transcrição vem do .env da instalação e a chamada
  // leva a chave no cabeçalho:
  const transcriberDeServico = (
    servico: NonNullable<DeriveDeps["transcriber"]>,
  ): DeriveDeps["transcriber"] => ({
    transcribe: async (audio, mime) => {
      const enderecoDoServico = env.TRANSCRIPTION_BASE_URL;
      const recusa = enderecoDoServico
        ? await motivoDaRecusaDeDestino(enderecoDoServico, "instalacao")
        : null;
      if (recusa) {
        await avisarMidiaNaoLida(
          orgId,
          "áudio",
          "the address set for transcription wasn't accepted as a destination, so I didn't send the audio or the key there — check TRANSCRIPTION_BASE_URL; if the service runs on the internal network, whoever administers the installation allows the address in Administration › Internal destinations",
          undefined,
          recusa,
        );
        return MARCADOR_NAO_LIDA;
      }
      return servico.transcribe(audio, mime);
    },
  });
  // As três chaves da transcrição vêm do `env` — a MESMA régua do app
  // (`lib/env.ts`), não do `process.env` cru:
  const comCusto = (servico: TranscriptionProvider): TranscriptionProvider =>
    comCustoRegistrado(servico, {
      admin,
      orgId,
      provider:
        decisao.origem === "servico_da_instalacao" && env.TRANSCRIPTION_BASE_URL
          ? "desconhecido"
          : decisao.anuncio.provider,
      model: decisao.anuncio.modelId ?? "desconhecido",
      origem: decisao.origem,
    });
  // O degrau 4 é o modelo de conversa da organização: chamada de LLM cobrada
  // por token, então passa pelo teto antes de o áudio sair, como a visão.
  const transcriberDoModelo = (servico: TranscriptionProvider): TranscriptionProvider => ({
    transcribe: async (audio, mime) => {
      if (
        await barradoPeloTeto({
          tipo: "áudio",
          oQueNaoSaiu: "the audio wasn't sent",
          purpose: PONTO_TRANSCRICAO_DE_AUDIO,
          provider: decisao.anuncio.provider,
          model: decisao.anuncio.modelId ?? "",
          origem: decisao.origem,
        })
      ) {
        return MARCADOR_NAO_LIDA;
      }
      return servico.transcribe(audio, mime);
    },
  });
  const transcriber: DeriveDeps["transcriber"] = !decisao.transcriber
    ? semTranscricao
    : decisao.origem === "servico_da_instalacao"
      ? transcriberDeServico(comCusto(decisao.transcriber))
      : decisao.origem === "modelo_da_organizacao"
        ? transcriberDoModelo(comCusto(decisao.transcriber))
        : comCusto(decisao.transcriber);
  return {
    transcriber,
    describeImage,
    extractPdf: extractPdfText,
    // Onda 3.1: vídeo → ffmpeg (áudio+frames) reusando transcrição e visão da org.
    deriveVideo: (buffer) => deriveVideoText(buffer, { transcriber, describeImage }),
  };
}

/** A linha de `llm_calls` de uma chamada deste worker, sem a organização. */
interface ChamadaDeMidia {
  purpose: typeof PONTO_VISAO_DE_IMAGEM | typeof PONTO_TRANSCRICAO_DE_AUDIO;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  /** null = preço desconhecido; 0 diria "grátis" à tela de uso e ao teto. */
  cost_cents: number | null;
  latency_ms: number;
  /**
   * Na transcrição, o degrau da escada que ouviu o áudio. É o que separa a
   * ausência de custo informado por serviço (degraus 1 a 3) do preço de LLM …
   */
  origem_da_escolha?: OrigemDaTranscricao;
  /** Ausente = `ok`. */
  status?: "erro";
  error_code?: string;
  error_message?: string;
  http_status?: number | null;
}

/**
 * A linha de uma chamada que SAIU e falhou no provedor. Sem ela a tabela que
 * explica ficava vazia justo no caso que precisa de explicação (a mesma lição …
 */
function linhaDeFalha(
  err: unknown,
  d: {
    purpose: ChamadaDeMidia["purpose"];
    provider: string;
    model: string;
    inicio: number;
    origem?: OrigemDaTranscricao;
  },
): ChamadaDeMidia {
  return {
    purpose: d.purpose,
    provider: d.provider,
    model: d.model,
    ...(d.origem ? { origem_da_escolha: d.origem } : {}),
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_cents: null,
    latency_ms: Date.now() - d.inicio,
    status: "erro",
    ...normalizarErro(err),
  };
}

/**
 * Grava em `llm_calls` uma chamada que JÁ saiu — visão, transcrição e os frames
 * de vídeo, que passam pelas mesmas deps —, deu certo ou falhou.
 */
function registrarChamadaDeMidia(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  montar: () => ChamadaDeMidia | Promise<ChamadaDeMidia>,
): void {
  const avisoDeMontagem = (err: unknown) => {
    logger.warn("[media-derive] não consegui montar a linha de custo", {
      organization_id: orgId,
      error: err instanceof Error ? err.message : String(err),
    });
  };
  const gravar = (linha: ChamadaDeMidia) => {
    try {
      void Promise.resolve(
        admin.from("llm_calls").insert({
          organization_id: orgId,
          status: "ok",
          ...linha,
          provider: provedorDaChamada(linha.provider, linha.model),
        }),
      ).then(
        ({ error }) => {
          if (error) {
            logger.warn("[media-derive] o banco recusou a linha de custo", {
              organization_id: orgId,
              purpose: linha.purpose,
              error: error.message,
            });
          }
        },
        (err: unknown) => {
          logger.warn("[media-derive] não consegui gravar a linha de custo", {
            organization_id: orgId,
            purpose: linha.purpose,
            error: err instanceof Error ? err.message : String(err),
          });
        },
      );
    } catch (err) {
      avisoDeMontagem(err);
    }
  };
  let montada: ChamadaDeMidia | Promise<ChamadaDeMidia>;
  try {
    montada = montar();
  } catch (err) {
    avisoDeMontagem(err);
    return;
  }
  // Linha síncrona grava NA HORA, como sempre; só a que espera o catálogo vai
  // para a cadeia que ninguém espera — o texto da mídia nunca depende dela.
  if (montada instanceof Promise) void montada.then(gravar, avisoDeMontagem);
  else gravar(montada);
}

/**
 * O custo de uma chamada de mídia cobrada por token, pela MESMA régua do seam
 * (`run-model-call.ts`): a tabela estática do motor primeiro;
 */
function custoComCatalogo(
  model: string,
  provider: string,
  uso: TokenUsage,
  linhaCom: (cost_cents: number | null) => ChamadaDeMidia,
): ChamadaDeMidia | Promise<ChamadaDeMidia> {
  const doMotor = costCents(model, uso);
  if (doMotor !== null) return linhaCom(doMotor);
  return custoDoModeloForaDoMotor(derivePool(), { model, provider, usage: uso, log: logger }).then(linhaCom);
}

/**
 * Embrulha o provedor que de fato chama o serviço pago. As recusas (sem chave,
 * destino não aceito, teto de gasto) ficam FORA deste embrulho, então não …
 */
function comCustoRegistrado(
  servico: TranscriptionProvider,
  ctx: {
    admin: ReturnType<typeof createAdminClient>;
    orgId: string;
    provider: string;
    model: string;
    origem: OrigemDaTranscricao;
  },
): TranscriptionProvider {
  return {
    transcribe: async (audio, mime) => {
      const inicio = Date.now();
      let texto: string;
      let uso: TokenUsage | null = null;
      let custoInformado: number | null | undefined;
      try {
        if (servico.transcribeMedindo) {
          ({ texto, uso, custoCents: custoInformado } = await servico.transcribeMedindo(audio, mime));
        } else {
          texto = await servico.transcribe(audio, mime);
        }
      } catch (err) {
        // Limite recusado antes do fetch não é chamada paga nem falha da API.
        if (err instanceof TranscriptionTooLargeError) throw err;
        registrarChamadaDeMidia(ctx.admin, ctx.orgId, () =>
          linhaDeFalha(err, {
            purpose: PONTO_TRANSCRICAO_DE_AUDIO,
            provider: ctx.provider,
            model: ctx.model,
            inicio,
            origem: ctx.origem,
          }),
        );
        throw err;
      }
      registrarChamadaDeMidia(ctx.admin, ctx.orgId, () => {
        const latency_ms = Date.now() - inicio;
        const linhaCom = (cost_cents: number | null): ChamadaDeMidia => ({
          purpose: PONTO_TRANSCRICAO_DE_AUDIO,
          provider: ctx.provider,
          model: ctx.model,
          origem_da_escolha: ctx.origem,
          input_tokens: uso?.inputTokens ?? 0,
          output_tokens: uso?.outputTokens ?? 0,
          cache_read_tokens: uso?.cacheReadTokens ?? 0,
          cache_write_tokens: uso?.cacheWriteTokens ?? 0,
          cost_cents,
          latency_ms,
        });
        // Custo informado pelo serviço (USD da OpenRouter, duração cobrada pela
        // OpenAI) vence; o modelo de conversa (degrau 4) vai pela régua do seam.
        if (custoInformado !== undefined) return linhaCom(custoInformado);
        return uso ? custoComCatalogo(ctx.model, ctx.provider, uso, linhaCom) : linhaCom(null);
      });
      return texto;
    },
  };
}

// Mora em lib/messaging/media/derivable.ts (sem import nenhum) porque o balão
// da inbox também precisa dele para não exibir o aviso como transcrição.
export { MARCADOR_NAO_LIDA };

/** Abre UM aviso na Central por organização enquanto o problema durar. */
/**
 * O título e o corpo do aviso `midia_nao_lida`. Primeiro o que houve e o que
 * fazer, em português;
 */
export function textoDoAvisoDeMidiaNaoLida(aviso: {
  tipo: string;
  motivo: string;
  consequencia: string;
  detalheTecnico?: string;
  /** Quando a saída não é modelo nem chave (ex.: o teto de gasto), o padrão mandaria o operador ao lugar errado. */
  paraResolver?: string;
}): { title: string; body: string } {
  return {
    title: `The agent couldn't read ${aviso.tipo} that the customer sent`,
    body:
      `Motivo: ${aviso.motivo}. ${aviso.consequencia} ` +
      (aviso.paraResolver ??
        `To fix it, adjust that point's model in AI Agent → Providers, or add the needed key in Credentials.`) +
      (aviso.detalheTecnico ? ` ${DETALHE_TECNICO} ${aviso.detalheTecnico}` : ""),
  };
}

async function avisarMidiaNaoLida(
  organizationId: string,
  tipo: string,
  motivo: string,
  /**
   * O que aconteceu com o atendimento. O padrão vale para as recusas, que
   * entregam o marcador ao agente; a falha permanente não entrega nada.
   */
  consequencia = "Meanwhile, the agent replies saying it couldn't open the file.",
  /** A frase crua do provedor ou do armazenamento, quando houver — vai no fim, rotulada. */
  detalheTecnico?: string,
  paraResolver?: string,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: jaAberto } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "midia_nao_lida")
      .eq("status", "open")
      .limit(1)
      .maybeSingle();
    if (jaAberto) return;

    // `warn`, não `warning`: o CHECK de `agent_inbox_items.severity` aceita
    // info|warn|critical.
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: organizationId,
      kind: "midia_nao_lida",
      severity: "warn",
      ...textoDoAvisoDeMidiaNaoLida({ tipo, motivo, consequencia, detalheTecnico, paraResolver }),
    });
    // E o retorno é CONFERIDO. O supabase-js devolve `{ error }` em vez de
    // lançar, então o `catch` abaixo era inalcançável para erro de banco:
    if (error && error.code !== "23505") {
      logger.warn("[media-derive] o banco recusou o aviso de mídia não lida", {
        organization_id: organizationId,
        error: error.message,
      });
    }
  } catch (err) {
    logger.warn("[media-derive] não consegui abrir o aviso de mídia não lida", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
