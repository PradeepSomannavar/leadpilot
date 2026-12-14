import { describe, expect, it } from "vitest";

import {
  AGENT_TOOL_DEFS,
  nativeCallbackDefinition,
  SCHEDULE_FOLLOWUP_WITH_DEAL,
} from "@/lib/agent-engine/agent/inbound-turn";
import { schemaForProvider } from "@/lib/agent-engine/edge/llm/stable-prefix";

type Properties = { properties: Record<string, Record<string, unknown>> };

describe("the native return of those who had the catalog", () => {
  it("⭐ with crm_schedule_followup turned on, the native one takes the appointment phrase and the lead_id", async () => {
    const def = nativeCallbackDefinition(["crm_list_tags", "crm_schedule_followup"]);
    expect(def).toBe(SCHEDULE_FOLLOWUP_WITH_DEAL);
    expect(def.description).toContain("This is NOT an appointment at a set time:");
    expect(def.description).toContain("If the person CHOSE a time to be served, use the booking tool, if you have one; if you don't, say someone from the team will confirm the time and DON'T record it as a follow-up.");
    expect(def.description).toContain("someone from the team will confirm");
    expect(def.description).toContain("DON'T record");
    const schema = (await schemaForProvider(def.inputSchema, {
      semPadrao: false,
    })) as Properties;
    expect(schema.properties).toHaveProperty("lead_id");

    expect(schema.properties.lead_id).not.toHaveProperty("pattern");
  });

  it("the variant starts at the base: nothing the native said is lost", () => {
    expect(SCHEDULE_FOLLOWUP_WITH_DEAL.description.startsWith(AGENT_TOOL_DEFS.schedule_followup.description)).toBe(
      true,
    );
  });

  it.each([[[]], [["crm_list_tags"]]])("without the one in the catalog (%j), the base, without lead_id", async (ids) => {
    const def = nativeCallbackDefinition(ids);
    expect(def).toBe(AGENT_TOOL_DEFS.schedule_followup);
    const schema = (await schemaForProvider(def.inputSchema, {
      semPadrao: false,
    })) as Properties;
    expect(schema.properties).not.toHaveProperty("lead_id");
  });
});
