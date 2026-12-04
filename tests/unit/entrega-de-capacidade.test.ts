import { describe, expect, it } from "vitest";

import {
  CAPACIDADES_DE_OPERACAO,
  EQUIVALENTE_NO_OPERADOR,
  capacidadesEntreguesAoOperador,
  catalogoEntregueAoOperador,
} from "@/lib/agent-engine/agent/entrega-de-capacidade";
import { AGENT_TOOL_DEFS, buildOpeningMessage } from "@/lib/agent-engine/agent/inbound-turn";
import type { LeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";

describe("delivery of capacity to the Operator", () => {
  it("paper OFF: nothing comes out — it's the behavior of every self-hoster today", () => {


    expect(
      capacidadesEntreguesAoOperador({
        operadorLigado: false,
        ferramentasDoOperador: ["crm_move_lead_stage"],
      }),
    ).toEqual([]);
  });

  it("paper ON but WITHOUT the marked equivalent: nothing comes out — the rule that prevents the hole", () => {
    expect(
      capacidadesEntreguesAoOperador({ operadorLigado: true, ferramentasDoOperador: [] }),
    ).toEqual([]);
  });

  it("LINKED paper with the equivalent marked: the capacity changes owner", () => {
    const leave = capacidadesEntreguesAoOperador({
      operadorLigado: true,
      ferramentasDoOperador: ["crm_move_lead_stage"],
    });
    expect(leave).toContain("update_lead_state");
  });

  it("each capacity comes out on its own — marking one does not lead to the other along with it", () => {
    const leave = capacidadesEntreguesAoOperador({
      operadorLigado: true,
      ferramentasDoOperador: ["crm_move_lead_stage"],
    });


    expect(leave).not.toContain("schedule_followup");
  });

  it("either equivalent will do — the user does not have to guess which", () => {
    expect(
      capacidadesEntreguesAoOperador({
        operadorLigado: true,
        ferramentasDoOperador: ["crm_update_lead"],
      }),
    ).toContain("update_lead_state");
  });

  describe("what CANNOT be delivered (measured against the actual catalogue)", () => {
    it.each(["save_lead_note", "open_human_case", "provide_case_update"])(
      "%s stays with Conversador — there is no equivalent in the catalog",
      (native) => {


        expect(Object.keys(EQUIVALENTE_NO_OPERADOR)).not.toContain(native);
        expect(
          capacidadesEntreguesAoOperador({
            operadorLigado: true,
            ferramentasDoOperador: TOOL_CATALOG.map((t) => t.name),
          }),
          `${native} saiu do Conversador sem ter quem a faça`,
        ).not.toContain(native);
      },
    );

    it("request_human_handoff remains — and not for lack of equivalent", () => {
      expect(TOOL_CATALOG.map((t) => t.name)).toContain("crm_request_human_handoff");
      expect(Object.keys(EQUIVALENTE_NO_OPERADOR)).not.toContain("request_human_handoff");
    });
  });

  describe("the equivalence table is honest", () => {
    it("every native listed actually exists on Conversador", () => {


      for (const native of Object.keys(EQUIVALENTE_NO_OPERADOR)) {
        expect(Object.keys(AGENT_TOOL_DEFS), `${native} não é tool nativa`).toContain(native);
      }
    });

    it("every equivalent listed actually exists in the catalog", () => {


      const names = TOOL_CATALOG.map((t) => t.name);
      for (const [native, equivalentes] of Object.entries(EQUIVALENTE_NO_OPERADOR)) {
        for (const e of equivalentes) {
          expect(names, `equivalente de ${native} não existe no catálogo: ${e}`).toContain(e);
        }
      }
    });

    it("send_message is NEVER delivered — talking is from the Conversator, by definition", () => {
      expect(Object.keys(EQUIVALENTE_NO_OPERADOR)).not.toContain("send_message");
      expect(
        capacidadesEntreguesAoOperador({
          operadorLigado: true,
          ferramentasDoOperador: TOOL_CATALOG.map((t) => t.name),
        }),
      ).not.toContain("send_message");
    });
  });

  describe("the NAME disappears from the prompt — this is what the cure is", () => {
    const context: LeadContext = {
      lead_id: "11111111-1111-4111-8111-111111111111",
      contact: { name: "Ana", phone: null, email: null, tags: [], is_blocked: false },
      conversation_id: null,
      last_human_decision: null,
      messages: [],
    };

    function opening(delivered: string[]): string {
      return buildOpeningMessage(null, null, context, "—", false, delivered);
    }

    it("with the capacity delivered, the prompt no longer mentions the tool", () => {
      expect(opening(["update_lead_state"])).not.toContain("update_lead_state");
    });

    it("without delivery, the instruction is still there — nothing changes for those who didn't turn on the paper", () => {
      expect(opening([])).toContain("update_lead_state");
      expect(opening([])).toContain("save_lead_note");
    });

    it("Delivering one does not erase the instruction of the other", () => {
      const text = opening(["update_lead_state"]);
      expect(text).not.toContain("update_lead_state");
      expect(text).toContain("save_lead_note");
    });

    it("send_message always remains at the prompt — without it the turn does not speak", () => {
      expect(opening(["update_lead_state", "save_lead_note"])).toContain("send_message");
    });
  });

  describe("the CATALOG tools that carried the leak", () => {


    const CONVERSADOR = [
      "crm_list_pipelines",
      "crm_list_stages",
      "crm_list_tags",
      "crm_list_webhook_sources",
      "crm_list_automation_rules",
      "crm_list_automation_runs",
      "crm_list_team_members",
      "crm_list_message_templates",
    ];

    it("paper turned off: nothing comes out, not even the operating ones", () => {
      expect(
        catalogoEntregueAoOperador({
          operadorLigado: false,
          ferramentasDoOperador: CAPACIDADES_DE_OPERACAO,
          ferramentasDoConversador: CONVERSADOR,
        }),
      ).toEqual([]);
    });

    it("on but without the tool checked: it DOES NOT come out — the capacity is never orphaned", () => {
      expect(
        catalogoEntregueAoOperador({
          operadorLigado: true,
          ferramentasDoOperador: [],
          ferramentasDoConversador: CONVERSADOR,
        }),
      ).toEqual([]);
    });

    it("on and with them marked: the SEVEN leave the Conversador", () => {
      const leave = catalogoEntregueAoOperador({
        operadorLigado: true,
        ferramentasDoOperador: CAPACIDADES_DE_OPERACAO,
        ferramentasDoConversador: CONVERSADOR,
      });

      expect(leave).toContain("crm_list_automation_runs");
      expect(leave).toContain("crm_list_team_members");
    });

    it("the CONVERSATION context remains — removing the funnel/step/marker would make service worse", () => {
      const leave = catalogoEntregueAoOperador({
        operadorLigado: true,
        ferramentasDoOperador: [...CAPACIDADES_DE_OPERACAO, "crm_list_pipelines", "crm_list_stages"],
        ferramentasDoConversador: CONVERSADOR,
      });


      expect(leave).not.toContain("crm_list_pipelines");
      expect(leave).not.toContain("crm_list_stages");
      expect(leave).not.toContain("crm_list_tags");
    });

    it("the remaining toolset is EXACTLY what was measured at 10%", () => {
      const leave = catalogoEntregueAoOperador({
        operadorLigado: true,
        ferramentasDoOperador: CAPACIDADES_DE_OPERACAO,
        ferramentasDoConversador: CONVERSADOR,
      });
      const surplus = CONVERSADOR.filter((t) => !leave.includes(t));
      expect(surplus.sort()).toEqual(["crm_list_pipelines", "crm_list_stages", "crm_list_tags"]);
    });
  });
});
