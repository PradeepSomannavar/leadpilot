import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { allTools } from "@/lib/mcp/tools";
import { catalogEntry } from "@/lib/mcp/tools/catalog";
import { ROLE_RANK, type Role } from "@/lib/auth/types";

const ROOT = join(__dirname, "..", "..");

const ROLE_OF_AGENT_PUBLISHED: Role = "ai_operator";

const INALCANCAVEIS_CONHECIDAS: ReadonlyArray<string> = [];

const WRITE_THAT_E_WORK_OF_ATTENDANT: ReadonlyArray<string> = [

  "crm_create_lead",

  "crm_retomar_lead",

  "crm_update_lead",
  "crm_propose_lead_fields_from_document",

  "crm_move_lead_stage",

  "crm_send_whatsapp_message",
  "crm_send_material",


  "crm_add_case_note",
  "crm_propose_contact_field",

  "crm_close_human_case",
  "crm_resume_ai_attendance",


  "crm_close_demand",

  "crm_propose_reactivation",

  "crm_assign_conversation",
  "crm_set_conversation_sector",


  "crm_manage_tags",
  "crm_draft_proposal",
  "crm_create_conversation_draft",
];

function reachableByAgent(requiresRole: Role): boolean {
  return ROLE_RANK[ROLE_OF_AGENT_PUBLISHED] >= ROLE_RANK[requiresRole];
}

describe("tool catalog — required role and real agent reach", () => {
  it("has at least one tool (vacuity guard)", () => {


    expect(allTools.length).toBeGreaterThan(0);
  });

  it("no ability is born unattainable BY ACCIDENT", () => {
    const acidentais = allTools
      .filter((t) => !reachableByAgent(t.requiresRole))
      .filter((t) => !catalogEntry(t.name)?.apenasHumano)
      .map((t) => t.name)
      .sort();
    expect(acidentais).toEqual([...INALCANCAVEIS_CONHECIDAS].sort());
  });

  it("capacity marked as person-operated is even beyond the agent's reach", () => {
    const mentirosas = allTools
      .filter((t) => catalogEntry(t.name)?.apenasHumano)
      .filter((t) => reachableByAgent(t.requiresRole))
      .map((t) => t.name);
    expect(mentirosas).toEqual([]);
  });

  it("writing that changes the house does not come within the reach of the agent by shortcut", () => {
    const frouxas = allTools
      .filter((t) => t.category === "write")
      .filter((t) => !WRITE_THAT_E_WORK_OF_ATTENDANT.includes(t.name))




      .filter((t) => ROLE_RANK[t.requiresRole] < ROLE_RANK.ai_operator)
      .map((t) => `${t.name} exige apenas '${t.requiresRole}'`);
    expect(frouxas).toEqual([]);
  });

  it("the two lists do not contain names that have already been removed from the catalog", () => {


    const names = new Set(allTools.map((t) => t.name));
    const orfas = [...WRITE_THAT_E_WORK_OF_ATTENDANT, ...INALCANCAVEIS_CONHECIDAS].filter(
      (n) => !names.has(n),
    );
    expect(orfas).toEqual([]);
  });

  it("Declared debt does not hide capacity already fixed", () => {
    const byName = new Map(allTools.map((t) => [t.name, t]));
    const alreadyResolved = INALCANCAVEIS_CONHECIDAS.filter((name) => {
      const t = byName.get(name);


      return t === undefined || reachableByAgent(t.requiresRole);
    });
    expect(alreadyResolved).toEqual([]);
  });

  it("the ephemeral token mint still records the role this test takes", () => {
    const source = readFileSync(join(ROOT, "lib/ai/runtime/mcp_token.ts"), "utf8");
    expect(source).toContain(`"role:${ROLE_OF_AGENT_PUBLISHED}"`);

    const runtime = readFileSync(join(ROOT, "lib/ai/runtime/agent.ts"), "utf8");
    expect(runtime).toContain(`\`agent_run:\${run.id}\``);
    expect(runtime).toContain(`"role:${ROLE_OF_AGENT_PUBLISHED}"`);
  });
});
