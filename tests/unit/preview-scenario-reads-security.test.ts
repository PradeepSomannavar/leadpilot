import { describe, expect, it } from "vitest";

import { SCENARIO_READS } from "@/lib/agent-engine/agent/preview";
import { allTools } from "@/lib/mcp/tools";

describe("preview security: scenario readings cannot be written", () => {
  it("every scenario reading exists and remains a read-only tool", () => {
    const catalog = new Map(allTools.map((tool) => [tool.name, tool]));

    for (const name of SCENARIO_READS) {
      const toolLocal = catalog.get(name);
      expect(toolLocal, `SCENARIO_READS contém ferramenta inexistente: ${name}`).toBeDefined();
      expect(toolLocal?.category, `${name} não pode ganhar efeito de escrita na prévia`).toBe("read");
    }
  });

  it("the agenda chain starts with the registered service types tool", () => {
    expect(SCENARIO_READS.has("crm_list_event_types")).toBe(true);
    expect(SCENARIO_READS.has("crm_list_appointment_types")).toBe(false);
  });

  it("allows reading and cataloging of external data in test mode", () => {
    expect(SCENARIO_READS.has("crm_describe_external_data")).toBe(true);
    expect(SCENARIO_READS.has("crm_query_external_data")).toBe(true);
  });

  it("consult the organization's catalog and collection in test mode, without contact", () => {


    expect(SCENARIO_READS.has("crm_search_products")).toBe(true);
    expect(SCENARIO_READS.has("crm_search_knowledge")).toBe(true);
  });

  it("contact data continues to require real contact in test mode", () => {
    expect(SCENARIO_READS.has("crm_get_contact")).toBe(false);
    expect(SCENARIO_READS.has("crm_search_contacts")).toBe(false);
    expect(SCENARIO_READS.has("crm_get_lead")).toBe(false);
    expect(SCENARIO_READS.has("crm_list_leads")).toBe(false);
  });
});
