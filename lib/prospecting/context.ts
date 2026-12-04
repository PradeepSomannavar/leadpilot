import type { Queryable } from "@/lib/agent-engine/queue/queue";
import { ROTULOS_DAS_OFERTAS, campaignConfigSchema } from "./schema";

/** Trusted operator criteria; scraped websites never become system instructions. */
export async function prospectingConversationContext(
  db: Queryable,
  org: string,
  conversationId: string,
) {
  const { rows } = await db.query<{
    config: unknown;
    briefing: unknown;
    exit_offered_at: Date | null;
  }>(
    "select c.config, p.data->'briefing' as briefing, p.exit_offered_at from prospecting_candidates p join prospecting_campaigns c on c.organization_id=p.organization_id and c.id=p.campaign_id where p.organization_id=$1 and p.conversation_id=$2 and p.status in ('sending','sent') order by p.attempted_at desc nulls last limit 1",
    [org, conversationId],
  );
  const config = rows[0]?.config;
  const frozen = rows[0]?.briefing;
  const parsed = campaignConfigSchema.safeParse(
    config && typeof config === "object" && frozen && typeof frozen === "object"
      ? { ...config, ...frozen }
      : config,
  );
  if (!parsed.success) return "";
  const c = parsed.data;
  const row = rows[0];
  let phraseOutput = "";
  if (
    row &&
    c.exit_offer === "second_message" &&
    row.exit_offered_at === null
  ) {
    phraseOutput =
      "\n\nBefore the message that carries the opt-out instruction, don't present a service, price or proposal: introduce yourself and ask for permission. The system adds the opt-out instruction on its own; don't write it.";
  }
  const onlySite = c.ofertas.length === 1 && c.ofertas[0] === "site";
  const rowOfOffers = onlySite
    ? ""
    : `
What this campaign sells, in order: ${c.ofertas.map((o) => ROTULOS_DAS_OFERTAS[o]).join("; ")}.`;
  return `

This conversation came from a prospecting campaign. Goal defined by the operator: ${c.instruction}
Qualification criteria to confirm with the person: ${c.qualification}${rowOfOffers}
Talk naturally, one question at a time. A company on the campaign's list isn't a qualified customer yet. Record what the person confirms, without making up need, budget or interest. Only after confirming the criteria, use the available tools to move the deal from the pipeline ${c.pipeline_id} to the stage ${c.qualified_stage_id}. Explain the evidence in the record. If information is missing, keep qualifying. Respect refusals, opt-out and human intervention; don't promise terms outside the agent's policy.${phraseOutput}`;
}
