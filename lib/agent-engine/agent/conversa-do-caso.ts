
import type pg from "pg";
import type { ModelMessage } from "ai";

import type { CaseChatAuthorKind } from "@/lib/ai/case-conversation/vocabulario";

import { runModelCall, type LlmEdgeConfig, type RunModelCallDeps } from "../edge/llm/run-model-call";
import type { ConversationPersona } from "./case-conversation/persona";

export interface PreviousTurn {
  author_kind: CaseChatAuthorKind;
  body: string;
}

export interface CaseConversationInput {
  tenantId: string;

  contactId: string;

  system: string;
  /** O bloco cercado de `montarBlocoDeDados`. */
  blocoDeDados: string;
  historico: PreviousTurn[];
  pergunta: string;
  persona: ConversationPersona;
}

export interface ConversationReply {
  texto: string;

  callId: string | null;

  agentId: string | null;
}


export function buildMessages(input: {
  blocoDeDados: string;
  historico: PreviousTurn[];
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

export async function replyAboutCase(
  db: pg.Pool,
  llmCfg: LlmEdgeConfig,
  input: CaseConversationInput,
  deps: RunModelCallDeps = {},
): Promise<ConversationReply> {


  const agent = input.persona.fonte === "agente_do_caso" ? input.persona.agente : null;

  const { result, callId } = await runModelCall(
    db,
    llmCfg,
    {
      tenantId: input.tenantId,
      leadId: input.contactId,
      jobId: null,


      agentId: agent === null ? null : agent.agentId,
      purpose: "case_chat",
      system: input.system,
      messages: buildMessages(input),
      model: agent === null ? undefined : agent.model,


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
