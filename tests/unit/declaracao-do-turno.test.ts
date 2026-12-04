import { describe, expect, it } from "vitest";

import {
  DECLARACAO_INSTRUCTION,
  declaracaoDoTurnoSchema,
  promessasEmAberto,
  renderDeclaracaoParaHumano,
  type DeclaracaoDoTurno,
} from "@/lib/agent-engine/agent/declaracao";
import {
  CHECKPOINT_INSTRUCTION,
  parseCheckpointText,
} from "@/lib/agent-engine/agent/inbound-turn";
import { buildHandoffSummary } from "@/lib/agent-engine/agent/human-handoff";

describe("shift statement — the contract", () => {
  describe("absent ≠ empty (the distinction that justifies the field)", () => {
    it("checkpoint WITHOUT declaration leaves the field undefined — does not create an empty object", () => {
      const c = parseCheckpointText(
        '{"commitments":[],"objections":[],"next_action":null,"rolling_summary":"oi"}',
      );
      expect(c.declaracao).toBeUndefined();
    });

    it("nada_a_declarar:true is a PRESENT value — the evaluation was recorded", () => {
      const c = parseCheckpointText(
        '{"commitments":[],"objections":[],"next_action":null,"rolling_summary":"",' +
          '"declaracao":{"intencoes":[],"promessas":[],"nada_a_declarar":true}}',
      );
      expect(c.declaracao).toBeDefined();
      expect(c.declaracao?.nada_a_declarar).toBe(true);
    });

    it("the two states are NOT equal — it is the assertion that the nullable column exists to support", () => {
      const notDeclared = parseCheckpointText('{"rolling_summary":"x"}');
      const declaredEmpty = parseCheckpointText(
        '{"rolling_summary":"x","declaracao":{"nada_a_declarar":true}}',
      );
      expect(notDeclared.declaracao).not.toEqual(declaredEmpty.declaracao);
    });
  });

  describe("validation", () => {
    it("extra field is REJECTED — the model inventing structure becomes a teaching error, not a silent strip", () => {
      const r = declaracaoDoTurnoSchema.safeParse({
        intencoes: [],
        promessas: [],
        nada_a_declarar: true,
        crm_lead_id: "abc",
      });
      expect(r.success).toBe(false);
    });

    it("intention without evidence is rejected — without supporting excerpt, it is invention", () => {
      const r = declaracaoDoTurnoSchema.safeParse({
        intencoes: [{ o_que: "quer remarcar", evidencia: "" }],
      });
      expect(r.success).toBe(false);
    });

    it("promise without deadline is VALID — 'I'll get back to you as soon as I know' is a real promise", () => {
      const r = declaracaoDoTurnoSchema.safeParse({
        promessas: [{ o_que: "vou verificar e te aviso" }],
      });
      expect(r.success).toBe(true);
      expect(r.success && r.data.promessas[0]!.prazo).toBeNull();
    });

    it("checkpoint with malformed declaration fails the entire closure", () => {


      expect(() =>
        parseCheckpointText('{"rolling_summary":"x","declaracao":{"intencoes":"nao é lista"}}'),
      ).toThrow();
    });
  });

  describe("the instruction that the Conversator reads", () => {
    it("the statement goes into the closing statement — which the runtime ENFORCES", () => {

      expect(CHECKPOINT_INSTRUCTION).toContain(DECLARACAO_INSTRUCTION);
    });

    it("does not load system vocabulary — this is the defect that spec 16 exists to kill", () => {
      const proibidos = [
        "crm_",
        "lead_state",
        "lead_checkpoints",
        "tool",
        "webhook",
        "pipeline",
        "stage",
        "jsonb",
      ];
      const text = DECLARACAO_INSTRUCTION.toLowerCase();
      const achados = proibidos.filter((t) => text.includes(t));
      expect(achados, `vocabulário interno na instrução do Conversador: ${achados.join(", ")}`).toEqual([]);
    });
  });

  describe("the second reader — the human who takes over the conversation", () => {
    const declaration: DeclaracaoDoTurno = {
      intencoes: [{ o_que: "quer remarcar para a semana que vem", evidencia: "não vou poder terça" }],
      promessas: [
        { o_que: "confirmar o novo horário", prazo: "2026-08-07T14:00:00Z" },
        { o_que: "verificar se o convênio cobre", prazo: null },
      ],
      nada_a_declarar: false,
    };

    it("the handoff delivers what the person wants and what was promised — not the raw conversation", () => {
      const summary = buildHandoffSummary({
        commitments: [],
        objections: [],
        next_action: null,
        rolling_summary: "paciente da clínica",
        declaracao: declaration,
      });
      expect(summary).toContain("quer remarcar para a semana que vem");
      expect(summary).toContain("confirmar o novo horário");
    });

    it("promise WITH deadline shows the deadline attached — whoever assumes needs the 'until when'", () => {
      const summary = buildHandoffSummary({
        commitments: [],
        objections: [],
        next_action: null,
        rolling_summary: "",
        declaracao: declaration,
      });
      expect(summary).toContain("What they were promised: confirmar o novo horário (by 2026-08-07T14:00:00Z)");


      expect(summary).toContain("verificar se o convênio cobre");
      expect(summary).not.toContain("(by null)");

      expect(summary.match(/\(by /g)).toHaveLength(1);
    });

    it("the declaration comes BEFORE commitments/objections — this is what decides the next sentence", () => {
      const summary = buildHandoffSummary({
        commitments: ["enviar orçamento"],
        objections: ["achou caro"],
        next_action: null,
        rolling_summary: "",
        declaracao: declaration,
      });
      expect(summary.indexOf("quer remarcar")).toBeLessThan(summary.indexOf("Commitments:"));
    });

    it("without declaration, handoff degrades to today's summary — never breaks", () => {

      const summary = buildHandoffSummary({
        commitments: ["enviar orçamento"],
        objections: [],
        next_action: "ligar amanhã",
        rolling_summary: "conversa em andamento",
      });
      expect(summary).toContain("conversa em andamento");
      expect(summary).toContain("Commitments: enviar orçamento");
    });

    it("empty declaration does not print orphan header", () => {
      const empty: DeclaracaoDoTurno = { intencoes: [], promessas: [], nada_a_declarar: true };
      expect(renderDeclaracaoParaHumano(empty)).toBe("");
    });
  });

  describe("open promises — the single point of the calculation", () => {
    it("without a declaration, there is no promise to pay", () => {
      expect(promessasEmAberto(null)).toEqual([]);
    });

    it("declared promise is included in the list of those who have to fulfill it", () => {
      const d: DeclaracaoDoTurno = {
        intencoes: [],
        promessas: [{ o_que: "vou confirmar com a equipe", prazo: null }],
        nada_a_declarar: false,
      };
      expect(promessasEmAberto(d)).toHaveLength(1);
    });
  });
});
