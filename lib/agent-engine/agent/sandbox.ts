import type pg from "pg";
import { loadAgentVersionConfig } from "./agent-config";
import { runAgentPreview, type InboundTurnDeps } from "./inbound-turn";
import { newPreviewResult, scenarioContext } from "./preview";
import type { LeadContextMessage } from "../edge/crm/get-lead-context";
import { trimTranscriptToBudget } from "./compaction";


export interface TesteHistoryMessage {
  direction: "inbound" | "outbound";
  body: string;
}

export async function testAgentVersion(
  pool: pg.Pool,
  deps: InboundTurnDeps,
  input: {
    organizationId: string;
    agentId: string;
    versionId: string;
    runId: string;
    sampleMessage: string;

    history?: TesteHistoryMessage[];
    sampleContact?: { name?: string; phone?: string };

    sampleTags?: string[];
    channelId: string | null;
  },
) {
  const agent = await loadAgentVersionConfig(
    pool,
    input.organizationId,
    input.agentId,
    input.versionId,
  );
  if (!agent) throw new Error("preview_version_unavailable");
  const result = newPreviewResult();


  const now = deps.clock?.() ?? new Date();
  const previous: LeadContextMessage[] = (input.history ?? []).map((m, i, all) => ({
    direction: m.direction,
    body: m.body,

    sent_at: new Date(now.getTime() - (all.length - i) * 60_000).toISOString(),
  }));
  const newMessage: LeadContextMessage = {
    direction: "inbound",
    body: input.sampleMessage,
    sent_at: now.toISOString(),
  };
  const windowOfMessages = Math.max(1, agent.historyMessageWindow);
  const inWindow = [...previous, newMessage].slice(-windowOfMessages);
  const budgeted = trimTranscriptToBudget(inWindow, agent.historyTokenWindow);
  const messagesOfContext = budgeted.length > 0 ? budgeted : [newMessage];

  const context = scenarioContext(messagesOfContext, input.sampleContact);
  await runAgentPreview(deps, pool, {
    kind: "sandbox",
    organizationId: input.organizationId,
    runId: input.runId,
    agent,
    context,
    contactId: null,
    channelId: input.channelId,
    tags: input.sampleTags,
    result,
  });
  return result;
}
