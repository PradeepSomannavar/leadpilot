
import type pg from 'pg';
import type { ModelMessage } from 'ai';

import { loadPublishedAgentConfig } from './agent-config';
import { getLeadContext } from '../edge/crm/get-lead-context';
import { organizationTimeZone } from './org-time-zone';
import type { CrmEdgeConfig } from '../edge/crm/mcp-client';
import { runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';

export interface DraftReplyInput {
  tenantId: string; // = organization_id
  leadId: string; // = contact_id
  conversationId: string;
  channelSessionId: string;
}

export type DraftReplyResult =
  | { ok: true; draft: string }
  | { ok: false; reason: 'no_agent' | 'blocked' | 'empty' | 'error' };

export async function generateDraftReply(
  db: pg.Pool,
  llmCfg: LlmEdgeConfig,
  crmCfg: CrmEdgeConfig,
  input: DraftReplyInput,
): Promise<DraftReplyResult> {

  const agent = await loadPublishedAgentConfig(db, input.tenantId, input.channelSessionId, input.leadId);
  if (agent === null) return { ok: false, reason: 'no_agent' };

  const ctx = await getLeadContext(
    db,
    crmCfg,
    {
      tenantId: input.tenantId,
      leadId: input.leadId,
      conversationId: input.conversationId,
      fuso: await organizationTimeZone(db, input.tenantId),
    },


    {
      historyLimit: agent.historyMessageWindow,
      maxTokens: agent.historyTokenWindow,
      verImagens: agent.imageVisionEnabled ?? true,
    },
  );


  if (!ctx.ok) return { ok: false, reason: 'error' };
  // Bloqueio/anonimização é decisão de conformidade: não sugerir resposta.
  if (ctx.context.contact.is_blocked || ctx.lgpd.isAnonymized) {
    return { ok: false, reason: 'blocked' };
  }


  const decisionLocal = ctx.context.last_human_decision;
  const blockDecision = decisionLocal
    ? decisionLocal.decision === 'dismissed'
      ? `

[SALESPERSON'S DECISION] They ALREADY DISCARDED this next action: "${decisionLocal.action}". DON'T suggest this action or a rewording of it. If it's the only path left, write a reply that moves the conversation forward another way.`
      : `

[SALESPERSON'S DECISION] They ALREADY APPROVED this next action: "${decisionLocal.action}". The suggestion must SUPPORT this action, not propose another in its place.`
    : '';

  const system =
    `${agent.systemPrompt}

[DRAFT MODE] Generate ONE ready reply for the human salesperson to send to the customer. Write as the salesperson (DON'T identify yourself as an assistant/AI, DON'T use a bot disclosure). Reply only with the message text, without quotes or comments.${blockDecision}`;

  const messages: ModelMessage[] = ctx.context.messages.map((m) => ({
    role: m.direction === 'inbound' ? 'user' : 'assistant',
    content: m.body,
  }));



  if (messages.length === 0) return { ok: false, reason: 'empty' };

  const { result } = await runModelCall(db, llmCfg, {
    tenantId: input.tenantId,
    leadId: input.leadId,
    jobId: null,
    purpose: 'draft_suggestion',
    system,
    messages,
    model: agent.model,
    llmOverride: { provider: agent.provider, credentialId: agent.credentialId },
    // SEM tools, SEM maxSteps → o SDK para no 1º step (default stepCountIs(1)):
    // result.text vem pronto, sem risco do modelo tentar chamar send_message.
  });

  const draft = (result.text ?? '').trim();
  if (!draft) return { ok: false, reason: 'empty' };
  return { ok: true, draft };
}
