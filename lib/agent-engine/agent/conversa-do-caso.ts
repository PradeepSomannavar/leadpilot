/** CONVERSAR COM O CASO — o emissor da consulta interna da equipe à IA. */
import type pg from "pg";
import type { ModelMessage } from "ai";

import type { CaseChatAuthorKind } from "@/lib/ai/conversa-do-caso/vocabulario";

import { runModelCall, type LlmEdgeConfig, type RunModelCallDeps } from "../edge/llm/run-model-call";
import type { PersonaDaConversa } from "./conversa-do-caso/persona";

export interface TurnoAnterior {
  author_kind: CaseChatAuthorKind;
  body: string;
}

export interface ConversaDoCasoInput {
  tenantId: string;
  /** Vai para `llm_calls.lead_id` — é o contato do caso, resolvido do banco. */
  contactId: string;
  /** `system` já montado por `montarSystem` (prefixo estável do cache). */
  system: string;
  /** O bloco cercado de `montarBlocoDeDados`. */
  blocoDeDados: string;
  historico: TurnoAnterior[];
  pergunta: string;
  persona: PersonaDaConversa;
}

export interface RespostaDaConversa {
  texto: string;
  /** `llm_calls.id` — o vínculo da linha da resposta com a tela de Execuções. */
  callId: string | null;
  /** Quem respondeu de fato; `null` = persona padrão da organização. */
  agentId: string | null;
}

/** Os `messages` do chat — e a separação de papéis é o ponto. */
export function montarMensagens(input: {
  blocoDeDados: string;
  historico: TurnoAnterior[];
  pergunta: string;
}): ModelMessage[] {
  return [
    { role: "user", content: input.blocoDeDados },
    ...input.historico.map(
      (m): ModelMessage => ({
        role: m.author_kind === "human" ? "user" : "assistant",
        content: m.body,
      }),
    ),
    { role: "user", content: input.pergunta },
  ];
}

export async function responderSobreOCaso(
  db: pg.Pool,
  llmCfg: LlmEdgeConfig,
  input: ConversaDoCasoInput,
  deps: RunModelCallDeps = {},
): Promise<RespostaDaConversa> {
  // `null` quando a persona do caso não pôde ser usada — e aí os TRÊS campos de
  // provedor saem `undefined` juntos.
  const agent = input.persona.fonte === "agente_do_caso" ? input.persona.agente : null;

  const { result, callId } = await runModelCall(
    db,
    llmCfg,
    {
      tenantId: input.tenantId,
      leadId: input.contactId,
      jobId: null,
      // Gravar `agentId` é decisão medida: a aba "Execuções" do agente filtra
      // `llm_calls.agent_id`, então as consultas da equipe aparecem ali junto …
      agentId: agent === null ? null : agent.agentId,
      purpose: "case_chat",
      system: input.system,
      messages: montarMensagens(input),
      model: agent === null ? undefined : agent.model,
      // NO MESMO OBJETO do `purpose`, e é isso que a varredura de herança
      // exige.
      llmOverride:
        agent === null ? undefined : { provider: agent.provider, credentialId: agent.credentialId },
      // SEM `tools` e SEM `maxSteps` — ver o cabeçalho.
    },
    deps,
  );

  return {
    texto: (result.text ?? "").trim(),
    callId: callId ?? null,
    agentId: agent === null ? null : agent.agentId,
  };
}
