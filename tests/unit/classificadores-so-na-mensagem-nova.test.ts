import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { classificadoresDoTurno } from "@/lib/agent-engine/agent/classificadores-do-turno";
import {
  buildClassifierMessage,
  MENSAGENS_PARA_O_ESTAGIO,
} from "@/lib/agent-engine/agent/stage-classifier";
import type { LeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

const base = {
  jobKind: "inbound_turn" as string | null,
  estagioLigado: true,
  temQuemConfirmeOEstagio: true,
  manipulacaoLigada: true,
  ultimaMensagemDoCliente: "quanto custa o plano anual?",
};

describe("classificadoresDoTurno", () => {
  it("new message shift: both rotate", () => {
    expect(classificadoresDoTurno(base)).toEqual({ estagio: true, manipulacao: true });
  });

  it("the preview (without job) simulates new message and classifies", () => {
    expect(classificadoresDoTurno({ ...base, jobKind: null })).toEqual({ estagio: true, manipulacao: true });
  });

  it("follow-up and case response do not reclassify the message that her turn already classified", () => {
    for (const jobKind of ["followup_turn", "case_reply_turn"]) {
      expect(classificadoresDoTurno({ ...base, jobKind }), jobKind).toEqual({ estagio: false, manipulacao: false });
    }
  });

  it("internship without someone confirming it (update_lead_state with the Operator) is not paid", () => {
    expect(classificadoresDoTurno({ ...base, temQuemConfirmeOEstagio: false })).toEqual({
      estagio: false,
      manipulacao: true,
    });
  });

  it("empty message does not go to the handling classifier", () => {
    expect(classificadoresDoTurno({ ...base, ultimaMensagemDoCliente: "   " }).manipulacao).toBe(false);
  });

  it("knob and layer turned off continue sending", () => {
    expect(classificadoresDoTurno({ ...base, estagioLigado: false, manipulacaoLigada: false })).toEqual({
      estagio: false,
      manipulacao: false,
    });
  });
});

describe("the wiring in turn", () => {
  const source = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
  const start = source.indexOf("const [stageResultado, jailbreakVerdict, manipulacaoDoJev] = await Promise.all([");
  const array = source.slice(start, source.indexOf("perguntaAoJev,\n    ])", start));

  it("the Promise.all of classifiers exists where this test looks for", () => {
    expect(start).toBeGreaterThan(-1);
    expect(array).toContain("classifyStage(");
    expect(array).toContain("classifyJailbreak(");
  });

  it("each classifier is conditioned by the decision of `classificadoresDoTurno`", () => {
    const beforeStage = array.slice(0, array.indexOf("classifyStage("));
    const beforeManipulation = array.slice(array.indexOf("Promise.resolve(null),"), array.indexOf("classifyJailbreak("));
    expect(beforeStage).toMatch(/vaiClassificar\.estagio\s*\?\s*$/);
    expect(beforeManipulation).toMatch(/vaiClassificar\.manipulacao\s*\?\s*$/);
    expect(source).toMatch(/const vaiClassificar = classificadoresDoTurno\(\{/);
  });

  it("the stage classifier receives the summary of the current checkpoint", () => {
    expect(array).toMatch(/resumo: effectivePrevious\?\.rolling_summary \?\? null,/);
  });
});

function context(n: number, over: Partial<LeadContext> = {}): LeadContext {
  return {
    lead_id: "6f1c2b8e-1111-4111-8111-111111111111",
    contact: {
      name: "Maria",
      phone: "+5511987654321",
      email: "maria@exemplo.com",
      tags: ["vip"],
      is_blocked: false,
    },
    conversation_id: "6f1c2b8e-2222-4222-8222-222222222222",
    last_human_decision: null,
    messages: Array.from({ length: n }, (_, i) => ({
      direction: i % 2 === 0 ? ("inbound" as const) : ("outbound" as const),
      body: `mensagem ${i}`,
      sent_at: "2026-09-02T15:45:38-03:00",
      media_storage_path: null,
    })),
    ...over,
  };
}

describe("buildClassifierMessage", () => {
  it("does not load phone, email, ids or time stamps", () => {
    const text = buildClassifierMessage(context(4), "contacted");
    expect(text).not.toContain("+5511987654321");
    expect(text).not.toContain("maria@exemplo.com");
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(text).not.toContain("2026-09-02");
    expect(text).toContain("cliente: mensagem 0");
    expect(text).toContain("loja: mensagem 1");
  });

  it("read only the last messages — what came before comes in the summary", () => {
    const text = buildClassifierMessage(context(30), "qualifying", "Quer 3 licenças, decide com o sócio.");
    expect(text).toContain(`mensagem ${30 - MENSAGENS_PARA_O_ESTAGIO}`);
    expect(text).not.toContain(`mensagem ${30 - MENSAGENS_PARA_O_ESTAGIO - 1}\n`);
    expect(text).toContain("## Summary of what came before\nQuer 3 licenças, decide com o sócio.");
  });

  it("empty summary does not open section", () => {
    expect(buildClassifierMessage(context(2), "new", "  ")).not.toContain("Summary");
  });

  it("cuts long message (a PDF doesn't decide stage by size)", () => {
    const long = context(1);
    long.messages[0]!.body = "x".repeat(5000);
    const text = buildClassifierMessage(long, "new");
    expect(text.length).toBeLessThan(2500);
    expect(text).toContain("…");
  });

  it("takes the outcome of the last proposal, which separates gain/loss negotiation", () => {
    const text = buildClassifierMessage(
      context(2, {
        last_proposal: { status: "recusada", total_cents: 100, decision_reason: "achou caro", numero: 1, ano: 2026 },
      }),
      "negotiating",
    );
    expect(text).toContain("## Last proposal\nrecusada (motivo: achou caro)");
  });

  it("it is much smaller than the entire JSON before", () => {
    const ctx = context(20);
    expect(buildClassifierMessage(ctx, "contacted").length).toBeLessThan(JSON.stringify(ctx).length * 0.6);
  });
});
